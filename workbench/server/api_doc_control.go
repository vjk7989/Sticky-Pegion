package main

import (
	"context"
	"net/http"
	"slices"

	"github.com/gorilla/mux"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	maxDocControlBodyBytes = 32 << 10
	maxDocApprovers        = 20
	teamMemberPageSize     = 200
)

// docControlStore is the part of store.Store the controlled document handlers use.
type docControlStore interface {
	SubmitDocRelease(ctx context.Context, in store.DocReleaseInput) (*store.DocRelease, error)
	ListDocReleases(ctx context.Context, docID, userID string) ([]*store.DocRelease, error)
	GetDocRelease(ctx context.Context, id, userID string) (*store.DocReleaseDetail, error)
	ListDocReaders(ctx context.Context, releaseID string) ([]store.DocSignoff, error)
	SignDocRelease(ctx context.Context, id, userID, decision, note string) (*store.DocRelease, error)
	CloseDocRelease(ctx context.Context, id, userID, expected string) (*store.DocRelease, error)
}

// withDocControl answers 503 when the doc stores are not configured.
func (p *Plugin) withDocControl(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.docControl == nil || p.docs == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// releaseAccess loads the release, then checks the user is in its team. It
// writes the error and returns nil on failure.
func (p *Plugin) releaseAccess(w http.ResponseWriter, r *http.Request) *store.DocReleaseDetail {
	id := mux.Vars(r)["release_id"]
	if !validPathID(w, id, "release") {
		return nil
	}
	d, err := p.docControl.GetDocRelease(r.Context(), id, requestUser(r))
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if !p.teamAccess(w, r, d.Release.TeamID) {
		return nil
	}
	return d
}

// eachTeamMemberPage calls fn with the active, non-bot members of each page of
// the team. Paging ends on the raw page size, so filtering cannot cut it short.
func (p *Plugin) eachTeamMemberPage(teamID string, fn func([]*model.User)) error {
	for page := 0; ; page++ {
		users, appErr := p.API.GetUsersInTeam(teamID, page, teamMemberPageSize)
		if appErr != nil {
			return appErr
		}
		raw := len(users)
		fn(slices.DeleteFunc(users, func(u *model.User) bool { return u.DeleteAt != 0 || u.IsBot }))
		if raw < teamMemberPageSize {
			return nil
		}
	}
}

// addUsernames fills names with the username of every id it does not hold yet.
func (p *Plugin) addUsernames(names map[string]string, ids []string) error {
	ids = slices.DeleteFunc(slices.Compact(slices.Sorted(slices.Values(ids))), func(id string) bool {
		_, known := names[id]
		return id == "" || known
	})
	if len(ids) == 0 {
		return nil
	}
	users, appErr := p.API.GetUsersByIds(ids)
	if appErr != nil {
		return appErr
	}
	for _, u := range users {
		names[u.Id] = u.Username
	}
	return nil
}

func (p *Plugin) writeMemberError(w http.ResponseWriter, err error) {
	p.API.LogError("workbench: user lookup failed", "error", err.Error())
	writeError(w, http.StatusInternalServerError, "internal error")
}

func (p *Plugin) handleListDocReleases(w http.ResponseWriter, r *http.Request) {
	d := p.docAccess(w, r)
	if d == nil {
		return
	}
	releases, err := p.docControl.ListDocReleases(r.Context(), d.ID, requestUser(r))
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"releases": releases, "can_admin": p.isTeamAdmin(requestUser(r), d.TeamID)})
}

func (p *Plugin) handleSubmitDocRelease(w http.ResponseWriter, r *http.Request) {
	d := p.docAccess(w, r)
	if d == nil {
		return
	}
	var body struct {
		Version     int64    `json:"version"`
		ChangeNote  string   `json:"change_note"`
		ApproverIDs []string `json:"approver_ids"`
	}
	if !decodeBodyLimit(w, r, &body, true, maxDocControlBodyBytes) {
		return
	}
	// The limits come first: the list is about to be looked up.
	approvers := slices.Compact(slices.Sorted(slices.Values(body.ApproverIDs)))
	if len(approvers) < 1 || len(approvers) > maxDocApprovers {
		writeError(w, http.StatusBadRequest, "approver_ids must hold 1-20 people")
		return
	}
	if slices.ContainsFunc(approvers, func(id string) bool { return !model.IsValidId(id) }) {
		writeError(w, http.StatusBadRequest, "approver_ids must be valid ids")
		return
	}
	users, appErr := p.API.GetUsersByIds(approvers)
	if appErr != nil {
		p.writeMemberError(w, appErr)
		return
	}
	if len(users) != len(approvers) || slices.ContainsFunc(users, func(u *model.User) bool {
		return u.DeleteAt != 0 || u.IsBot || !p.API.HasPermissionToTeam(u.Id, d.TeamID, model.PermissionViewTeam)
	}) {
		writeError(w, http.StatusBadRequest, "approver_ids must be active members of this team")
		return
	}
	release, err := p.docControl.SubmitDocRelease(r.Context(), store.DocReleaseInput{
		DocID:       d.ID,
		UserID:      requestUser(r),
		Version:     body.Version,
		ChangeNote:  body.ChangeNote,
		ApproverIDs: approvers,
	})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.notifyDocUsers(r.Context(), d.ID, d.TeamID, requestUser(r), "Approval requested", approvers)
	writeJSON(w, http.StatusCreated, release)
}

func (p *Plugin) handleGetDocRelease(w http.ResponseWriter, r *http.Request) {
	d := p.releaseAccess(w, r)
	if d == nil {
		return
	}
	ids := []string{d.Release.SubmittedBy, d.Release.ClosedBy}
	for _, s := range d.Signoffs {
		ids = append(ids, s.UserID)
	}
	names := map[string]string{}
	if err := p.addUsernames(names, ids); err != nil {
		p.writeMemberError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, struct {
		*store.DocReleaseDetail
		Usernames map[string]string `json:"usernames"`
	}{d, names})
}

func (p *Plugin) handleListDocReaders(w http.ResponseWriter, r *http.Request) {
	d := p.releaseAccess(w, r)
	if d == nil {
		return
	}
	confirmed, err := p.docControl.ListDocReaders(r.Context(), d.Release.ID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	read := map[string]bool{}
	ids := make([]string, 0, len(confirmed))
	for _, s := range confirmed {
		read[s.UserID] = true
		ids = append(ids, s.UserID)
	}
	names, missing, total := map[string]string{}, []string{}, 0
	// An old version is not compared with today's team.
	if d.Release.Status == "effective" {
		err = p.eachTeamMemberPage(d.Release.TeamID, func(users []*model.User) {
			for _, u := range users {
				// A rename during paging can return a member twice.
				if _, seen := names[u.Id]; !seen && !read[u.Id] {
					missing = append(missing, u.Id)
				}
				// Every member is in missing or confirmed, so all names are used.
				names[u.Id] = u.Username
			}
		})
		if err != nil {
			p.writeMemberError(w, err)
			return
		}
		total = len(names)
	}
	if err := p.addUsernames(names, ids); err != nil {
		p.writeMemberError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"total": total, "missing": missing, "confirmed": confirmed, "usernames": names})
}

func (p *Plugin) handleSignDocRelease(w http.ResponseWriter, r *http.Request) {
	d := p.releaseAccess(w, r)
	if d == nil {
		return
	}
	var body struct {
		Decision string `json:"decision"`
		Note     string `json:"note"`
	}
	if !decodeBodyLimit(w, r, &body, true, maxDocControlBodyBytes) {
		return
	}
	release, err := p.docControl.SignDocRelease(r.Context(), d.Release.ID, requestUser(r), body.Decision, body.Note)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	switch {
	case release.Status == "rejected":
		p.notifyDocUsers(r.Context(), release.DocID, release.TeamID, requestUser(r), "Release rejected", []string{release.SubmittedBy})
	// A reading confirmation also returns an effective release.
	case release.Status == "effective" && body.Decision == "approve":
		p.notifyTeamToReadAsync(release, requestUser(r))
	}
	writeJSON(w, http.StatusOK, release)
}

func (p *Plugin) handleCloseDocRelease(w http.ResponseWriter, r *http.Request) {
	d := p.releaseAccess(w, r)
	if d == nil {
		return
	}
	userID, status := requestUser(r), d.Release.Status
	switch status {
	case "review":
		if userID != d.Release.SubmittedBy && !p.isTeamAdmin(userID, d.Release.TeamID) {
			writeError(w, http.StatusForbidden, "forbidden")
			return
		}
	case "effective":
		if !p.isTeamAdmin(userID, d.Release.TeamID) {
			writeError(w, http.StatusForbidden, "forbidden")
			return
		}
	default:
		writeError(w, http.StatusConflict, "release is "+status)
		return
	}
	release, err := p.docControl.CloseDocRelease(r.Context(), d.Release.ID, userID, status)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, release)
}
