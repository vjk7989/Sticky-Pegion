package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// vacancyStore is the part of store.Store the vacancy handlers use.
type vacancyStore interface {
	ListVacancies(ctx context.Context, teamID string) ([]*store.Vacancy, error)
	GetVacancy(ctx context.Context, id string) (*store.Vacancy, error)
	CreateVacancy(ctx context.Context, v *store.Vacancy) error
	PutVacancy(ctx context.Context, id string, in *store.Vacancy) (*store.Vacancy, error)
	DeleteVacancy(ctx context.Context, id string) error
}

// withVacancies answers 503 when the vacancy store is not configured.
func (p *Plugin) withVacancies(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.vacancies == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// vacancyAccess validates the id, loads the vacancy, then checks the user is in
// its team. It writes the error and returns nil on failure.
func (p *Plugin) vacancyAccess(w http.ResponseWriter, r *http.Request, id string) *store.Vacancy {
	if !validPathID(w, id, "vacancy") {
		return nil
	}
	v, err := p.vacancies.GetVacancy(r.Context(), id)
	if err == nil && v == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if !p.teamAccess(w, r, v.TeamID) {
		return nil
	}
	return v
}

type vacancyBody struct {
	Title           string `json:"title"`
	DepartmentID    string `json:"department_id"`
	HiringManagerID string `json:"hiring_manager_id"`
	Status          string `json:"status"`
	Stages          []struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"stages"`
}

func (b vacancyBody) vacancy() *store.Vacancy {
	st := make([]*store.VacancyStage, 0, len(b.Stages))
	for _, s := range b.Stages {
		st = append(st, &store.VacancyStage{ID: s.ID, Name: s.Name})
	}
	return &store.Vacancy{Title: b.Title, DepartmentID: b.DepartmentID, HiringManagerID: b.HiringManagerID, Status: b.Status, Stages: st}
}

func (p *Plugin) handleListVacancies(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	list, err := p.vacancies.ListVacancies(r.Context(), teamID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if list == nil {
		list = []*store.Vacancy{}
	}
	writeJSON(w, http.StatusOK, list)
}

func (p *Plugin) handleCreateVacancy(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	var body vacancyBody
	if !decodeBodyLimit(w, r, &body, true, 64<<10) {
		return
	}
	if !p.requireTeamUser(w, teamID, body.HiringManagerID, "hiring_manager") {
		return
	}
	v := body.vacancy()
	v.TeamID, v.CreatedBy = teamID, requestUser(r)
	if err := p.vacancies.CreateVacancy(r.Context(), v); err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, v)
}

func (p *Plugin) handlePutVacancy(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["vacancy_id"]
	cur := p.vacancyAccess(w, r, id)
	if cur == nil {
		return
	}
	var body vacancyBody
	if !decodeBodyLimit(w, r, &body, true, 64<<10) {
		return
	}
	if !p.requireTeamUser(w, cur.TeamID, body.HiringManagerID, "hiring_manager") {
		return
	}
	v, err := p.vacancies.PutVacancy(r.Context(), id, body.vacancy())
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (p *Plugin) handleDeleteVacancy(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["vacancy_id"]
	if p.vacancyAccess(w, r, id) == nil {
		return
	}
	if err := p.vacancies.DeleteVacancy(r.Context(), id); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
