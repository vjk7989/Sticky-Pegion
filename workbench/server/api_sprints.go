package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// sprintStore is the part of store.Store the sprint routes and the sprint check use.
type sprintStore interface {
	GetSprints(ctx context.Context, projectID string) (*store.Sprints, error)
	EnableSprints(ctx context.Context, projectID, userID string, lengthWeeks int, firstDay, timezone string, now int64) error
	SetSprintLength(ctx context.Context, projectID string, lengthWeeks int, now int64) error
	DisableSprints(ctx context.Context, projectID string, now int64) error
	RollSprints(ctx context.Context, projectID string, now int64) (bool, error)
	DueSprintProjects(ctx context.Context, now int64) ([]*store.Project, error)
}

// sprintAdmin answers 503 when no sprint store is configured, checks the
// project as projectAccess does, then requires a team admin. It writes the
// error and returns nil on failure.
func (p *Plugin) sprintAdmin(w http.ResponseWriter, r *http.Request) *store.Project {
	if p.sprints == nil {
		writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
		return nil
	}
	proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])
	if proj == nil || !p.requireTeamAdmin(w, r, proj.TeamID) {
		return nil
	}
	return proj
}

func (p *Plugin) publishSprintsChanged(proj *store.Project) {
	p.publishToTeam("sprints_changed", proj.TeamID, map[string]any{"project_id": proj.ID})
}

// writeSprints announces a successful change, then answers with the new state.
// The event goes first so a failed read does not drop it.
func (p *Plugin) writeSprints(w http.ResponseWriter, r *http.Request, status int, proj *store.Project) {
	p.publishSprintsChanged(proj)
	sprints, err := p.sprints.GetSprints(r.Context(), proj.ID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, status, sprints)
}

func (p *Plugin) handleEnableSprints(w http.ResponseWriter, r *http.Request) {
	proj := p.sprintAdmin(w, r)
	if proj == nil {
		return
	}
	var body struct {
		LengthWeeks int    `json:"length_weeks"`
		FirstDay    string `json:"first_day"`
		Timezone    string `json:"timezone"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	if err := p.sprints.EnableSprints(r.Context(), proj.ID, requestUser(r), body.LengthWeeks, body.FirstDay, body.Timezone, model.GetMillis()); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.writeSprints(w, r, http.StatusCreated, proj)
}

func (p *Plugin) handlePatchSprints(w http.ResponseWriter, r *http.Request) {
	proj := p.sprintAdmin(w, r)
	if proj == nil {
		return
	}
	// A pointer so a JSON null is rejected like other non-objects.
	var body *struct {
		LengthWeeks int `json:"length_weeks"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	if body == nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return
	}
	if err := p.sprints.SetSprintLength(r.Context(), proj.ID, body.LengthWeeks, model.GetMillis()); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.writeSprints(w, r, http.StatusOK, proj)
}

func (p *Plugin) handleDisableSprints(w http.ResponseWriter, r *http.Request) {
	proj := p.sprintAdmin(w, r)
	if proj == nil {
		return
	}
	if err := p.sprints.DisableSprints(r.Context(), proj.ID, model.GetMillis()); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishSprintsChanged(proj)
	w.WriteHeader(http.StatusNoContent)
}
