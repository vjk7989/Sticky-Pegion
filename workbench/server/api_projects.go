package main

import (
	"context"
	"errors"
	"net/http"
	"strings"

	"github.com/gorilla/mux"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// projectStore is the part of store.Store the project handlers use.
type projectStore interface {
	CreateProject(ctx context.Context, p *store.Project) error
	GetProject(ctx context.Context, id string) (*store.Project, error)
	ListProjectsByTeam(ctx context.Context, teamID string) ([]*store.Project, error)
	ListStatuses(ctx context.Context, projectID string) ([]*store.Status, error)
}

const maxBodyBytes = 64 << 10

// writeStoreError maps store errors to client-safe responses. ErrInvalid
// carries only a field message, never SQL text.
func (p *Plugin) writeStoreError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrInvalid):
		writeError(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, store.ErrConflict):
		writeError(w, http.StatusConflict, err.Error())
	case errors.Is(err, store.ErrRetry):
		writeError(w, http.StatusConflict, "please retry")
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, "not found")
	default:
		p.API.LogError("workbench: store error", "error", err.Error())
		writeError(w, http.StatusInternalServerError, "internal error")
	}
}

func requestUser(r *http.Request) string {
	return strings.TrimSpace(r.Header.Get("Mattermost-User-ID"))
}

// teamAccess answers 503 when no store is configured and the permError status
// when the user is not a member; it reports whether the handler may continue.
func (p *Plugin) teamAccess(w http.ResponseWriter, r *http.Request, teamID string) bool {
	if p.store == nil {
		writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
		return false
	}
	if err := p.requireTeamMember(requestUser(r), teamID); err != nil {
		pe := err.(*permError) // requireTeamMember returns only *permError
		writeError(w, pe.status, pe.msg)
		return false
	}
	return true
}

func (p *Plugin) handleCreateProject(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	var body struct {
		Identifier  string `json:"identifier"`
		Name        string `json:"name"`
		Description string `json:"description"`
	}
	if !decodeBody(w, r, &body, false) {
		return
	}
	proj := &store.Project{
		TeamID:      teamID,
		Identifier:  body.Identifier,
		Name:        body.Name,
		Description: body.Description,
		CreatedBy:   requestUser(r),
	}
	if err := p.store.CreateProject(r.Context(), proj); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToTeam("project_created", teamID, map[string]any{"project": proj})
	writeJSON(w, http.StatusCreated, proj)
}

func (p *Plugin) handleListProjects(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	projects, err := p.store.ListProjectsByTeam(r.Context(), teamID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if projects == nil {
		projects = []*store.Project{}
	}
	writeJSON(w, http.StatusOK, projects)
}

// handleGetProject loads the project, then checks team membership. A missing
// project is 404 and a project in a team the user is not in is 403, so project
// ids are not secret; they are random 26-char ids and reveal nothing else.
func (p *Plugin) handleGetProject(w http.ResponseWriter, r *http.Request) {
	proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])
	if proj == nil {
		return
	}
	statuses, err := p.store.ListStatuses(r.Context(), proj.ID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	milestones, components := []*store.Milestone{}, []*store.Component{}
	if p.meta != nil {
		if milestones, err = p.meta.ListMilestones(r.Context(), proj.ID); err == nil {
			components, err = p.meta.ListComponents(r.Context(), proj.ID)
		}
		if err != nil {
			p.writeStoreError(w, err)
			return
		}
		if milestones == nil {
			milestones = []*store.Milestone{}
		}
		if components == nil {
			components = []*store.Component{}
		}
	}
	body := map[string]any{"project": proj, "statuses": statuses, "milestones": milestones, "components": components}
	if p.sprints != nil {
		sprints, err := p.sprints.GetSprints(r.Context(), proj.ID)
		if err != nil {
			p.writeStoreError(w, err)
			return
		}
		body["sprints"] = sprints
	}
	writeJSON(w, http.StatusOK, body)
}

// projectAccess loads the project and checks the user is in its team. It
// writes the error response and returns nil on any failure.
func (p *Plugin) projectAccess(w http.ResponseWriter, r *http.Request, projectID string) *store.Project {
	if !model.IsValidId(projectID) {
		writeError(w, http.StatusBadRequest, "invalid project id")
		return nil
	}
	if p.store == nil {
		writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
		return nil
	}
	proj, err := p.store.GetProject(r.Context(), projectID)
	if err == nil && proj == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if !p.teamAccess(w, r, proj.TeamID) {
		return nil
	}
	return proj
}
