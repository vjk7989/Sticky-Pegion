package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// departmentStore is the part of store.Store the department handlers use.
type departmentStore interface {
	ListDepartments(ctx context.Context, teamID string) ([]*store.Department, error)
	GetDepartment(ctx context.Context, id string) (*store.Department, error)
	CreateDepartment(ctx context.Context, d *store.Department) error
	PatchDepartment(ctx context.Context, id string, p store.DepartmentPatch) (*store.Department, error)
	DeleteDepartment(ctx context.Context, id string) error
}

// withDepartments answers 503 when the department store is not configured.
func (p *Plugin) withDepartments(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.departments == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// departmentAccess validates the id, loads the department, then checks the
// user is in its team. It writes the error and returns nil on failure.
func (p *Plugin) departmentAccess(w http.ResponseWriter, r *http.Request, id string) *store.Department {
	if !validPathID(w, id, "department") {
		return nil
	}
	d, err := p.departments.GetDepartment(r.Context(), id)
	if err == nil && d == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if !p.teamAccess(w, r, d.TeamID) {
		return nil
	}
	return d
}

// requireTeamUser writes 400 unless userID is empty or a member of the team.
func (p *Plugin) requireTeamUser(w http.ResponseWriter, teamID, userID, what string) bool {
	if userID == "" {
		return true
	}
	if !model.IsValidId(userID) || !p.API.HasPermissionToTeam(userID, teamID, model.PermissionViewTeam) {
		writeError(w, http.StatusBadRequest, what+" is not a team member")
		return false
	}
	return true
}

// requireTeamAdmin writes 403 unless the requester manages the team.
func (p *Plugin) requireTeamAdmin(w http.ResponseWriter, r *http.Request, teamID string) bool {
	if !p.isTeamAdmin(requestUser(r), teamID) {
		writeError(w, http.StatusForbidden, "forbidden")
		return false
	}
	return true
}

func (p *Plugin) handleListDepartments(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	list, err := p.departments.ListDepartments(r.Context(), teamID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if list == nil {
		list = []*store.Department{}
	}
	writeJSON(w, http.StatusOK, list)
}

func (p *Plugin) handleCreateDepartment(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) || !p.requireTeamAdmin(w, r, teamID) {
		return
	}
	var body struct {
		Name       string `json:"name"`
		ParentID   string `json:"parent_id"`
		HeadUserID string `json:"head_user_id"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	if !p.requireTeamUser(w, teamID, body.HeadUserID, "head") {
		return
	}
	d := &store.Department{TeamID: teamID, ParentID: body.ParentID, Name: body.Name, HeadUserID: body.HeadUserID}
	if err := p.departments.CreateDepartment(r.Context(), d); err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, d)
}

func (p *Plugin) handlePatchDepartment(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["department_id"]
	d := p.departmentAccess(w, r, id)
	if d == nil || !p.requireTeamAdmin(w, r, d.TeamID) {
		return
	}
	var body struct {
		Name       *string `json:"name"`
		ParentID   *string `json:"parent_id"`
		HeadUserID *string `json:"head_user_id"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	if body.HeadUserID != nil && !p.requireTeamUser(w, d.TeamID, *body.HeadUserID, "head") {
		return
	}
	out, err := p.departments.PatchDepartment(r.Context(), id, store.DepartmentPatch{Name: body.Name, ParentID: body.ParentID, HeadUserID: body.HeadUserID})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (p *Plugin) handleDeleteDepartment(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["department_id"]
	d := p.departmentAccess(w, r, id)
	if d == nil || !p.requireTeamAdmin(w, r, d.TeamID) {
		return
	}
	if err := p.departments.DeleteDepartment(r.Context(), id); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
