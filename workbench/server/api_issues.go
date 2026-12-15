package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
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
		Title       string  `json:"title"`
		Description string  `json:"description"`
		StatusID    string  `json:"status_id"`
		Priority    int     `json:"priority"`
		AssigneeID  string  `json:"assignee_id"`
		ParentID    string  `json:"parent_id"`
		SortOrder   float64 `json:"sort_order"`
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
		CreatedBy:   requestUser(r),
	}
	if err := p.issues.CreateIssue(r.Context(), issue); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToTeam("issue_created", proj.TeamID, map[string]any{"issue": issue})
	writeJSON(w, http.StatusCreated, issue)
}

// decodeBody reads a size-capped JSON body with no trailing data; strict also
// rejects unknown fields. It writes the error (413 too large, else 400) and
// reports whether decoding succeeded.
func decodeBody(w http.ResponseWriter, r *http.Request, v any, strict bool) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBodyBytes))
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
		Title       *string  `json:"title"`
		Description *string  `json:"description"`
		StatusID    *string  `json:"status_id"`
		AssigneeID  *string  `json:"assignee_id"`
		ParentID    *string  `json:"parent_id"`
		Priority    *int     `json:"priority"`
		SortOrder   *float64 `json:"sort_order"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	if body == nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	updated, err := p.issues.PatchIssue(r.Context(), issue.ID, store.IssuePatch(*body))
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	// An unchanged update_at means the patch was a no-op: nothing to announce.
	if updated.UpdateAt != issue.UpdateAt {
		p.publishToTeam("issue_updated", proj.TeamID, map[string]any{"issue": updated})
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
	w.WriteHeader(http.StatusNoContent)
}
