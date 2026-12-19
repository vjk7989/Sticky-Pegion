package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// applicationStore is the part of store.Store the application handlers use.
type applicationStore interface {
	ListApplications(ctx context.Context, teamID string) ([]*store.Application, error)
	GetApplication(ctx context.Context, id string) (*store.Application, error)
	CreateApplication(ctx context.Context, a *store.Application) error
	PatchApplication(ctx context.Context, id string, p store.ApplicationPatch) (*store.Application, error)
	DeleteApplication(ctx context.Context, id string) error
}

// withApplications answers 503 when the application store is not configured.
func (p *Plugin) withApplications(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.applications == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// applicationAccess validates the id, loads the application, then checks the
// user is in its team. It writes the error and returns nil on failure.
func (p *Plugin) applicationAccess(w http.ResponseWriter, r *http.Request, id string) *store.Application {
	if !validPathID(w, id, "application") {
		return nil
	}
	a, err := p.applications.GetApplication(r.Context(), id)
	if err == nil && a == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if !p.teamAccess(w, r, a.TeamID) {
		return nil
	}
	return a
}

func (p *Plugin) handleListApplications(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	list, err := p.applications.ListApplications(r.Context(), teamID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if list == nil {
		list = []*store.Application{}
	}
	writeJSON(w, http.StatusOK, list)
}

func (p *Plugin) handleCreateApplication(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	var body struct {
		VacancyID   string `json:"vacancy_id"`
		CandidateID string `json:"candidate_id"`
		StageID     string `json:"stage_id"`
		Status      string `json:"status"`
	}
	if !decodeBodyLimit(w, r, &body, true, 64<<10) {
		return
	}
	a := &store.Application{
		TeamID: teamID, VacancyID: body.VacancyID, CandidateID: body.CandidateID,
		StageID: body.StageID, Status: body.Status, CreatedBy: requestUser(r),
	}
	if err := p.applications.CreateApplication(r.Context(), a); err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, a)
}

func (p *Plugin) handlePatchApplication(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["application_id"]
	if p.applicationAccess(w, r, id) == nil {
		return
	}
	var body struct {
		StageID *string `json:"stage_id"`
		Status  *string `json:"status"`
	}
	if !decodeBodyLimit(w, r, &body, true, 64<<10) {
		return
	}
	a, err := p.applications.PatchApplication(r.Context(), id, store.ApplicationPatch{StageID: body.StageID, Status: body.Status})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, a)
}

func (p *Plugin) handleDeleteApplication(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["application_id"]
	if p.applicationAccess(w, r, id) == nil {
		return
	}
	if err := p.applications.DeleteApplication(r.Context(), id); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
