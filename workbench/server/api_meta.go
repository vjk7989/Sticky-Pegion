package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// metaStore is the part of store.Store the label, milestone and component
// handlers use.
type metaStore interface {
	CreateLabel(ctx context.Context, l *store.Label) error
	ListLabels(ctx context.Context, teamID string) ([]*store.Label, error)
	GetLabel(ctx context.Context, id string) (*store.Label, error)
	PatchLabel(ctx context.Context, id string, p store.LabelPatch) (*store.Label, error)
	DeleteLabel(ctx context.Context, id string) ([]string, error)

	CreateMilestone(ctx context.Context, m *store.Milestone) error
	ListMilestones(ctx context.Context, projectID string) ([]*store.Milestone, error)
	GetMilestone(ctx context.Context, id string) (*store.Milestone, error)
	PatchMilestone(ctx context.Context, id string, p store.MilestonePatch) (*store.Milestone, error)
	DeleteMilestone(ctx context.Context, id string) ([]string, error)

	CreateComponent(ctx context.Context, c *store.Component) error
	ListComponents(ctx context.Context, projectID string) ([]*store.Component, error)
	GetComponent(ctx context.Context, id string) (*store.Component, error)
	PatchComponent(ctx context.Context, id string, p store.ComponentPatch) (*store.Component, error)
	DeleteComponent(ctx context.Context, id string) ([]string, error)
}

// withMeta answers 503 when the meta store is not configured.
func (p *Plugin) withMeta(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.meta == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// validPathID writes 400 and reports false when the path variable is not an id.
func validPathID(w http.ResponseWriter, id, what string) bool {
	if !model.IsValidId(id) {
		writeError(w, http.StatusBadRequest, "invalid "+what+" id")
		return false
	}
	return true
}

// ---- labels ----

func (p *Plugin) handleListLabels(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	out, err := p.meta.ListLabels(r.Context(), teamID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if out == nil {
		out = []*store.Label{}
	}
	writeJSON(w, http.StatusOK, out)
}

func (p *Plugin) handleCreateLabel(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	var body struct {
		Name  string `json:"name"`
		Color string `json:"color"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	l := &store.Label{TeamID: teamID, Name: body.Name, Color: body.Color, CreatedBy: requestUser(r)}
	if err := p.meta.CreateLabel(r.Context(), l); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToTeam("label_created", teamID, map[string]any{"label": l})
	writeJSON(w, http.StatusCreated, l)
}

// labelAccess loads the label, then checks the user is in its team.
func (p *Plugin) labelAccess(w http.ResponseWriter, r *http.Request) *store.Label {
	id := mux.Vars(r)["label_id"]
	if !validPathID(w, id, "label") {
		return nil
	}
	l, err := p.meta.GetLabel(r.Context(), id)
	if err == nil && l == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if !p.teamAccess(w, r, l.TeamID) {
		return nil
	}
	return l
}

func (p *Plugin) handlePatchLabel(w http.ResponseWriter, r *http.Request) {
	l := p.labelAccess(w, r)
	if l == nil {
		return
	}
	var body struct {
		Name  *string `json:"name"`
		Color *string `json:"color"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	updated, err := p.meta.PatchLabel(r.Context(), l.ID, store.LabelPatch{Name: body.Name, Color: body.Color})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if updated.UpdateAt != l.UpdateAt { // a no-op patch announces nothing
		p.publishToTeam("label_updated", l.TeamID, map[string]any{"label": updated})
	}
	writeJSON(w, http.StatusOK, updated)
}

func (p *Plugin) handleDeleteLabel(w http.ResponseWriter, r *http.Request) {
	l := p.labelAccess(w, r)
	if l == nil {
		return
	}
	// The affected issue ids are not broadcast: clients cascade from the event.
	if _, err := p.meta.DeleteLabel(r.Context(), l.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToTeam("label_deleted", l.TeamID, map[string]any{"label_id": l.ID, "team_id": l.TeamID})
	w.WriteHeader(http.StatusNoContent)
}

// ---- milestones ----

func (p *Plugin) handleCreateMilestone(w http.ResponseWriter, r *http.Request) {
	proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])
	if proj == nil {
		return
	}
	var body struct {
		Name     string `json:"name"`
		StartAt  int64  `json:"start_at"`
		TargetAt int64  `json:"target_at"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	m := &store.Milestone{ProjectID: proj.ID, Name: body.Name, StartAt: body.StartAt, TargetAt: body.TargetAt, CreatedBy: requestUser(r)}
	if err := p.meta.CreateMilestone(r.Context(), m); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToTeam("milestone_created", proj.TeamID, map[string]any{"milestone": m})
	writeJSON(w, http.StatusCreated, m)
}

func (p *Plugin) handlePatchMilestone(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["milestone_id"]
	m, proj := p.milestoneAccess(w, r, id)
	if m == nil {
		return
	}
	var body struct {
		Name     *string `json:"name"`
		StartAt  *int64  `json:"start_at"`
		TargetAt *int64  `json:"target_at"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	updated, err := p.meta.PatchMilestone(r.Context(), m.ID, store.MilestonePatch{Name: body.Name, StartAt: body.StartAt, TargetAt: body.TargetAt})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if updated.UpdateAt != m.UpdateAt {
		p.publishToTeam("milestone_updated", proj.TeamID, map[string]any{"milestone": updated})
	}
	writeJSON(w, http.StatusOK, updated)
}

func (p *Plugin) handleDeleteMilestone(w http.ResponseWriter, r *http.Request) {
	m, proj := p.milestoneAccess(w, r, mux.Vars(r)["milestone_id"])
	if m == nil {
		return
	}
	if _, err := p.meta.DeleteMilestone(r.Context(), m.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToTeam("milestone_deleted", proj.TeamID, map[string]any{"milestone_id": m.ID, "project_id": m.ProjectID})
	w.WriteHeader(http.StatusNoContent)
}

func (p *Plugin) milestoneAccess(w http.ResponseWriter, r *http.Request, id string) (*store.Milestone, *store.Project) {
	if !validPathID(w, id, "milestone") {
		return nil, nil
	}
	m, err := p.meta.GetMilestone(r.Context(), id)
	if err == nil && m == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil, nil
	}
	proj := p.projectAccess(w, r, m.ProjectID)
	if proj == nil {
		return nil, nil
	}
	return m, proj
}

// ---- components ----

func (p *Plugin) handleCreateComponent(w http.ResponseWriter, r *http.Request) {
	proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])
	if proj == nil {
		return
	}
	var body struct {
		Name string `json:"name"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	c := &store.Component{ProjectID: proj.ID, Name: body.Name, CreatedBy: requestUser(r)}
	if err := p.meta.CreateComponent(r.Context(), c); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToTeam("component_created", proj.TeamID, map[string]any{"component": c})
	writeJSON(w, http.StatusCreated, c)
}

func (p *Plugin) componentAccess(w http.ResponseWriter, r *http.Request, id string) (*store.Component, *store.Project) {
	if !validPathID(w, id, "component") {
		return nil, nil
	}
	c, err := p.meta.GetComponent(r.Context(), id)
	if err == nil && c == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil, nil
	}
	proj := p.projectAccess(w, r, c.ProjectID)
	if proj == nil {
		return nil, nil
	}
	return c, proj
}

func (p *Plugin) handlePatchComponent(w http.ResponseWriter, r *http.Request) {
	c, proj := p.componentAccess(w, r, mux.Vars(r)["component_id"])
	if c == nil {
		return
	}
	var body struct {
		Name *string `json:"name"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	updated, err := p.meta.PatchComponent(r.Context(), c.ID, store.ComponentPatch{Name: body.Name})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if updated.UpdateAt != c.UpdateAt {
		p.publishToTeam("component_updated", proj.TeamID, map[string]any{"component": updated})
	}
	writeJSON(w, http.StatusOK, updated)
}

func (p *Plugin) handleDeleteComponent(w http.ResponseWriter, r *http.Request) {
	c, proj := p.componentAccess(w, r, mux.Vars(r)["component_id"])
	if c == nil {
		return
	}
	if _, err := p.meta.DeleteComponent(r.Context(), c.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToTeam("component_deleted", proj.TeamID, map[string]any{"component_id": c.ID, "project_id": c.ProjectID})
	w.WriteHeader(http.StatusNoContent)
}
