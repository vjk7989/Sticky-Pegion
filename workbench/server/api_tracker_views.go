package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// trackerViewStore holds a project's issue templates and saved views.
type trackerViewStore interface {
	ListIssueTemplates(ctx context.Context, projectID string) ([]*store.IssueTemplate, error)
	GetIssueTemplate(ctx context.Context, id string) (*store.IssueTemplate, error)
	CreateIssueTemplate(ctx context.Context, t *store.IssueTemplate) error
	PatchIssueTemplate(ctx context.Context, id string, p store.IssueTemplatePatch) (*store.IssueTemplate, error)
	DeleteIssueTemplate(ctx context.Context, id string) error
	ListTrackerViews(ctx context.Context, projectID, userID string) ([]*store.TrackerView, error)
	GetTrackerView(ctx context.Context, id, userID string) (*store.TrackerView, error)
	CreateTrackerView(ctx context.Context, v *store.TrackerView) error
	DeleteTrackerView(ctx context.Context, id string) error
}

// withTrackerViews answers 503 when the template and view store is not configured.
func (p *Plugin) withTrackerViews(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.trackerViews == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

func (p *Plugin) handleListIssueTemplates(w http.ResponseWriter, r *http.Request) {
	proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])
	if proj == nil {
		return
	}
	templates, err := p.trackerViews.ListIssueTemplates(r.Context(), proj.ID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, templates)
}

func (p *Plugin) handleCreateIssueTemplate(w http.ResponseWriter, r *http.Request) {
	proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])
	if proj == nil {
		return
	}
	var body struct {
		Name        string   `json:"name"`
		Title       string   `json:"title"`
		Description string   `json:"description"`
		Priority    int      `json:"priority"`
		LabelIDs    []string `json:"label_ids"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	t := &store.IssueTemplate{ProjectID: proj.ID, Name: body.Name, Title: body.Title, Description: body.Description,
		Priority: body.Priority, LabelIDs: body.LabelIDs, CreatedBy: requestUser(r)}
	if err := p.trackerViews.CreateIssueTemplate(r.Context(), t); err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, t)
}

// issueTemplateAccess loads the template, then checks its project as issueAccess
// does. It writes the error and returns nil on failure.
func (p *Plugin) issueTemplateAccess(w http.ResponseWriter, r *http.Request) *store.IssueTemplate {
	id := mux.Vars(r)["template_id"]
	if !validPathID(w, id, "template") {
		return nil
	}
	t, err := p.trackerViews.GetIssueTemplate(r.Context(), id)
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if p.projectAccess(w, r, t.ProjectID) == nil {
		return nil
	}
	return t
}

func (p *Plugin) handlePatchIssueTemplate(w http.ResponseWriter, r *http.Request) {
	t := p.issueTemplateAccess(w, r)
	if t == nil {
		return
	}
	// A pointer so a JSON null is rejected like other non-objects.
	var body *struct {
		Name        *string   `json:"name"`
		Title       *string   `json:"title"`
		Description *string   `json:"description"`
		Priority    *int      `json:"priority"`
		LabelIDs    *[]string `json:"label_ids"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	if body == nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	updated, err := p.trackerViews.PatchIssueTemplate(r.Context(), t.ID, store.IssueTemplatePatch(*body))
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (p *Plugin) handleDeleteIssueTemplate(w http.ResponseWriter, r *http.Request) {
	t := p.issueTemplateAccess(w, r)
	if t == nil {
		return
	}
	if err := p.trackerViews.DeleteIssueTemplate(r.Context(), t.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (p *Plugin) handleListTrackerViews(w http.ResponseWriter, r *http.Request) {
	proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])
	if proj == nil {
		return
	}
	views, err := p.trackerViews.ListTrackerViews(r.Context(), proj.ID, requestUser(r))
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, views)
}

func (p *Plugin) handleCreateTrackerView(w http.ResponseWriter, r *http.Request) {
	proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])
	if proj == nil {
		return
	}
	var body struct {
		Name   string `json:"name"`
		Query  string `json:"query"`
		View   string `json:"view"`
		Shared bool   `json:"shared"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	v := &store.TrackerView{ProjectID: proj.ID, UserID: requestUser(r), Name: body.Name, Query: body.Query, View: body.View, Shared: body.Shared}
	if err := p.trackerViews.CreateTrackerView(r.Context(), v); err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, v)
}

// handleDeleteTrackerView lets the owner delete a view, and a team admin a
// shared one. Someone else's private view is not found.
func (p *Plugin) handleDeleteTrackerView(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["view_id"]
	if !validPathID(w, id, "view") {
		return
	}
	v, err := p.trackerViews.GetTrackerView(r.Context(), id, requestUser(r))
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	proj := p.projectAccess(w, r, v.ProjectID)
	if proj == nil {
		return
	}
	// The store only returns someone else's view when it is shared.
	if v.UserID != requestUser(r) && !p.isTeamAdmin(requestUser(r), proj.TeamID) {
		writeError(w, http.StatusForbidden, "forbidden")
		return
	}
	if err := p.trackerViews.DeleteTrackerView(r.Context(), v.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
