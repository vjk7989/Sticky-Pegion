package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"slices"
	"sort"
	"strconv"

	"github.com/gorilla/mux"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// issueStore is the part of store.Store the issue handlers use.
type issueStore interface {
	CreateIssue(ctx context.Context, i *store.Issue) error
	GetIssue(ctx context.Context, id string) (*store.Issue, error)
	GetIssueByKey(ctx context.Context, teamID, key string) (*store.Issue, error)
	ListIssues(ctx context.Context, projectID string, f store.IssueFilter) ([]*store.Issue, error)
	PatchIssue(ctx context.Context, id string, patch store.IssuePatch) (*store.Issue, error)
	DeleteIssue(ctx context.Context, id string) error
}

// withIssues answers 503 when the issue store is not configured.
func (p *Plugin) withIssues(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.issues == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

func (p *Plugin) handleCreateIssue(w http.ResponseWriter, r *http.Request) {
	proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])
	if proj == nil {
		return
	}
	var body struct {
		Title       string    `json:"title"`
		Description string    `json:"description"`
		StatusID    string    `json:"status_id"`
		Priority    int       `json:"priority"`
		AssigneeID  string    `json:"assignee_id"`
		ParentID    string    `json:"parent_id"`
		SortOrder   float64   `json:"sort_order"`
		MilestoneID string    `json:"milestone_id"`
		ComponentID string    `json:"component_id"`
		LabelIDs    []*string `json:"label_ids"` // pointers so a null element is detectable
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	issue := &store.Issue{
		ProjectID:   proj.ID,
		Title:       body.Title,
		Description: body.Description,
		StatusID:    body.StatusID,
		Priority:    body.Priority,
		AssigneeID:  body.AssigneeID,
		ParentID:    body.ParentID,
		SortOrder:   body.SortOrder,
		MilestoneID: body.MilestoneID,
		ComponentID: body.ComponentID,
		CreatedBy:   requestUser(r),
	}
	if body.LabelIDs != nil {
		ids, ok := derefLabelIDs(body.LabelIDs)
		if !ok {
			writeError(w, http.StatusBadRequest, "label_ids must be an array of strings")
			return
		}
		issue.LabelIDs = ids
	}
	if err := p.issues.CreateIssue(r.Context(), issue); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToTeam("issue_created", proj.TeamID, map[string]any{"issue": issue})
	p.recordActivity(r, issue, proj.TeamID, "created", nil, issue.AssigneeID)
	p.syncIssueRefs(r.Context(), issue, proj.TeamID)
	p.ghPushAsync(issue.ProjectID, issue.ID)
	writeJSON(w, http.StatusCreated, issue)
}

// decodeBody reads a size-capped JSON body with no trailing data; strict also
// rejects unknown fields. It writes the error (413 too large, else 400) and
// reports whether decoding succeeded.
func decodeBody(w http.ResponseWriter, r *http.Request, v any, strict bool) bool {
	return decodeBodyLimit(w, r, v, strict, maxBodyBytes)
}

// decodeBodyLimit is decodeBody with an explicit size cap in bytes.
func decodeBodyLimit(w http.ResponseWriter, r *http.Request, v any, strict bool, limit int64) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, limit))
	if strict {
		dec.DisallowUnknownFields()
	}
	err := dec.Decode(v)
	if err == nil {
		// Anything after the first value (other than io.EOF) is trailing data.
		if err = dec.Decode(&struct{}{}); err == io.EOF {
			return true
		}
		if err == nil {
			err = errors.New("trailing data")
		}
	}
	var tooBig *http.MaxBytesError
	if errors.As(err, &tooBig) {
		writeError(w, http.StatusRequestEntityTooLarge, "request body too large")
	} else {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
	}
	return false
}

func (p *Plugin) handleListIssues(w http.ResponseWriter, r *http.Request) {
	proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])
	if proj == nil {
		return
	}
	q := r.URL.Query()
	var f store.IssueFilter
	// An absent parameter does not filter; a present empty one filters on "".
	opt := func(name string) *string {
		if !q.Has(name) {
			return nil
		}
		v := q.Get(name)
		return &v
	}
	f.StatusID, f.AssigneeID, f.ParentID = opt("status_id"), opt("assignee_id"), opt("parent_id")
	for name, dst := range map[string]*int{"page": &f.Page, "per_page": &f.PerPage} {
		if !q.Has(name) {
			continue
		}
		n, err := strconv.Atoi(q.Get(name))
		if err != nil || n < 0 {
			writeError(w, http.StatusBadRequest, "invalid "+name)
			return
		}
		*dst = n
	}
	issues, err := p.issues.ListIssues(r.Context(), proj.ID, f)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if issues == nil {
		issues = []*store.Issue{}
	}
	writeJSON(w, http.StatusOK, issues)
}

// issueAccess loads the issue, then its project, then checks team membership
// (404 missing, 403 non-member). It writes the error and returns nil on failure.
func (p *Plugin) issueAccess(w http.ResponseWriter, r *http.Request) (*store.Issue, *store.Project) {
	issueID := mux.Vars(r)["issue_id"]
	if !model.IsValidId(issueID) {
		writeError(w, http.StatusBadRequest, "invalid issue id")
		return nil, nil
	}
	issue, err := p.issues.GetIssue(r.Context(), issueID)
	if err == nil && issue == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil, nil
	}
	proj := p.projectAccess(w, r, issue.ProjectID)
	if proj == nil {
		return nil, nil
	}
	return issue, proj
}

func (p *Plugin) handleGetIssue(w http.ResponseWriter, r *http.Request) {
	if issue, _ := p.issueAccess(w, r); issue != nil {
		writeJSON(w, http.StatusOK, issue)
	}
}

func (p *Plugin) handleGetIssueByKey(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	issue, err := p.issues.GetIssueByKey(r.Context(), teamID, mux.Vars(r)["key"])
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, issue)
}

func (p *Plugin) handlePatchIssue(w http.ResponseWriter, r *http.Request) {
	issue, proj := p.issueAccess(w, r)
	if issue == nil {
		return
	}
	// A pointer so a JSON null (which leaves it nil) is rejected like other non-objects.
	var body *struct {
		Title       *string         `json:"title"`
		Description *string         `json:"description"`
		StatusID    *string         `json:"status_id"`
		AssigneeID  *string         `json:"assignee_id"`
		ParentID    *string         `json:"parent_id"`
		Priority    *int            `json:"priority"`
		SortOrder   *float64        `json:"sort_order"`
		MilestoneID *string         `json:"milestone_id"`
		ComponentID *string         `json:"component_id"`
		DueDate     *string         `json:"due_date"`
		SprintID    *string         `json:"sprint_id"`
		LabelIDs    json.RawMessage `json:"label_ids"` // raw so null can be told from absent
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	if body == nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	patch := store.IssuePatch{Title: body.Title, Description: body.Description, StatusID: body.StatusID, AssigneeID: body.AssigneeID,
		ParentID: body.ParentID, Priority: body.Priority, SortOrder: body.SortOrder, MilestoneID: body.MilestoneID, ComponentID: body.ComponentID, DueDate: body.DueDate, SprintID: body.SprintID}
	if body.LabelIDs != nil {
		// Absent leaves labels alone, [] clears them, null is rejected.
		var raw []*string
		ids, ok := []string(nil), false
		if !bytes.Equal(bytes.TrimSpace(body.LabelIDs), []byte("null")) && json.Unmarshal(body.LabelIDs, &raw) == nil {
			ids, ok = derefLabelIDs(raw)
		}
		if !ok {
			writeError(w, http.StatusBadRequest, "label_ids must be an array of strings")
			return
		}
		patch.LabelIDs = &ids
	}
	updated, err := p.issues.PatchIssue(r.Context(), issue.ID, patch)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	// An unchanged update_at means the patch was a no-op: nothing to announce.
	// An empty diff (update_at moved but nothing visible changed, e.g. the same
	// title re-sent) is also not announced; sort order and parent are not part
	// of the diff but are real changes.
	diff := issueDiff(issue, updated)
	if updated.UpdateAt != issue.UpdateAt && (len(diff) > 0 || updated.SortOrder != issue.SortOrder || updated.ParentID != issue.ParentID) {
		p.publishToTeam("issue_updated", proj.TeamID, map[string]any{"issue": updated})
		p.recordActivity(r, updated, proj.TeamID, "updated", diff, updated.AssigneeID, issue.AssigneeID)
		if updated.Title != issue.Title || updated.Description != issue.Description {
			p.syncIssueRefs(r.Context(), updated, proj.TeamID)
		}
		if updated.Title != issue.Title || updated.Description != issue.Description || updated.StatusID != issue.StatusID {
			p.ghPushAsync(updated.ProjectID, updated.ID)
		}
	}
	writeJSON(w, http.StatusOK, updated)
}

func (p *Plugin) handleDeleteIssue(w http.ResponseWriter, r *http.Request) {
	issue, proj := p.issueAccess(w, r)
	if issue == nil {
		return
	}
	if err := p.issues.DeleteIssue(r.Context(), issue.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToTeam("issue_deleted", proj.TeamID, map[string]any{"issue_id": issue.ID, "project_id": issue.ProjectID})
	p.recordActivity(r, issue, proj.TeamID, "deleted", nil, issue.AssigneeID)
	p.deleteIssueRefs(r.Context(), issue.ID)
	if p.github != nil {
		if err := p.github.DeleteGithubLink(r.Context(), issue.ID); err != nil {
			p.API.LogError("github: link removal failed", "issue_id", issue.ID, "err", err.Error())
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

// activityStore records issue activity and the inbox items it produces.
type activityStore interface {
	AddActivity(ctx context.Context, act *store.Activity, recipients []string) ([]*store.InboxItem, error)
}

// issueDiff lists the changed fields as {field: {from, to}}. A changed
// description is recorded as true, without its text.
func issueDiff(old, cur *store.Issue) map[string]any {
	d := map[string]any{}
	pair := func(from, to any) map[string]any { return map[string]any{"from": from, "to": to} }
	if old.Title != cur.Title {
		d["title"] = pair(old.Title, cur.Title)
	}
	if old.StatusID != cur.StatusID {
		d["status_id"] = pair(old.StatusID, cur.StatusID)
	}
	if old.Priority != cur.Priority {
		d["priority"] = pair(old.Priority, cur.Priority)
	}
	if old.AssigneeID != cur.AssigneeID {
		d["assignee_id"] = pair(old.AssigneeID, cur.AssigneeID)
	}
	if old.MilestoneID != cur.MilestoneID {
		d["milestone_id"] = pair(old.MilestoneID, cur.MilestoneID)
	}
	if old.ComponentID != cur.ComponentID {
		d["component_id"] = pair(old.ComponentID, cur.ComponentID)
	}
	if old.SprintID != cur.SprintID {
		d["sprint_id"] = pair(old.SprintID, cur.SprintID)
	}
	if old.DueDate != cur.DueDate {
		d["due_date"] = pair(old.DueDate, cur.DueDate)
	}
	if from, to := sortedIDs(old.LabelIDs), sortedIDs(cur.LabelIDs); !slices.Equal(from, to) {
		d["label_ids"] = pair(from, to)
	}
	if old.Description != cur.Description {
		d["description"] = true
	}
	return d
}

// recordActivity stores one activity row and notifies the recipients. Failures
// are logged and never change the HTTP response.
func (p *Plugin) recordActivity(r *http.Request, issue *store.Issue, teamID, kind string, changes map[string]any, recipients ...string) {
	defer p.recoverHook("recordActivity")
	if p.activity == nil {
		return
	}
	raw := json.RawMessage(`{}`)
	if len(changes) > 0 {
		b, err := json.Marshal(changes)
		if err != nil {
			p.API.LogError("workbench: encode activity changes failed", "issue_id", issue.ID, "error", err.Error())
			return
		}
		raw = b
	}
	var rcpt []string
	seen := map[string]bool{"": true}
	for _, id := range recipients {
		if !seen[id] {
			seen[id] = true
			rcpt = append(rcpt, id)
		}
	}
	act := &store.Activity{IssueID: issue.ID, TeamID: teamID, ActorID: requestUser(r), Kind: kind, Changes: raw}
	items, err := p.activity.AddActivity(r.Context(), act, rcpt)
	if err != nil {
		p.API.LogError("workbench: record activity failed", "issue_id", issue.ID, "error", err.Error())
		return
	}
	for _, it := range items {
		p.publishToUser("inbox_item", it.UserID, map[string]any{"item": it})
	}
}

// syncIssueRefs replaces the issue's outgoing refs with the issue keys found in
// its title and description, leaving out the issue itself.
func (p *Plugin) syncIssueRefs(ctx context.Context, issue *store.Issue, teamID string) {
	defer p.recoverHook("syncIssueRefs")
	if p.refs == nil {
		return
	}
	var ids []string
	if keys := store.ParseIssueKeys(issue.Title + "\n" + issue.Description); len(keys) > 0 {
		resolved, err := p.refs.ResolveIssueKeys(ctx, teamID, keys)
		if err != nil {
			p.API.LogError("workbench: resolve issue keys failed", "issue_id", issue.ID, "error", err.Error())
			return
		}
		for _, k := range keys {
			if id, ok := resolved[k]; ok && id != issue.ID {
				ids = append(ids, id)
			}
		}
	}
	if err := p.refs.ReplaceRefs(ctx, "issue", issue.ID, teamID, "", ids); err != nil {
		p.API.LogError("workbench: replace issue refs failed", "issue_id", issue.ID, "error", err.Error())
	}
}

// deleteIssueRefs drops the issue's outgoing refs; failures are logged only.
func (p *Plugin) deleteIssueRefs(ctx context.Context, issueID string) {
	defer p.recoverHook("deleteIssueRefs")
	if p.refs == nil {
		return
	}
	if err := p.refs.DeleteRefsBySource(ctx, "issue", issueID); err != nil {
		p.API.LogError("workbench: delete issue refs failed", "issue_id", issueID, "error", err.Error())
	}
}

// sortedIDs returns a sorted copy, never nil, so it compares as a set and
// encodes as [].
func sortedIDs(in []string) []string {
	out := append([]string{}, in...)
	sort.Strings(out)
	return out
}

// derefLabelIDs turns decoded label ids into strings; ok is false when any
// element was null. The result is never nil.
func derefLabelIDs(in []*string) ([]string, bool) {
	out := make([]string, 0, len(in))
	for _, s := range in {
		if s == nil {
			return nil, false
		}
		out = append(out, *s)
	}
	return out, true
}
