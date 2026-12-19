package main

import (
	"context"
	"errors"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// peopleStore is the part of store.Store the people handlers use.
type peopleStore interface {
	ListHRProfiles(ctx context.Context, teamID string) ([]*store.HRProfile, error)
	GetHRProfile(ctx context.Context, teamID, userID string) (*store.HRProfile, error)
	PutHRProfile(ctx context.Context, p *store.HRProfile) error
}

// withPeople answers 503 when the people store is not configured.
func (p *Plugin) withPeople(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.people == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

func (p *Plugin) handleListPeople(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	list, err := p.people.ListHRProfiles(r.Context(), teamID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if list == nil {
		list = []*store.HRProfile{}
	}
	writeJSON(w, http.StatusOK, struct {
		Profiles []*store.HRProfile `json:"profiles"`
		CanAdmin bool               `json:"can_admin"`
	}{list, p.isTeamAdmin(requestUser(r), teamID)})
}

func (p *Plugin) handlePutPerson(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	teamID, target := vars["team_id"], vars["user_id"]
	if !p.teamAccess(w, r, teamID) || !validPathID(w, target, "user") {
		return
	}
	var body struct {
		Title        string `json:"title"`
		DepartmentID string `json:"department_id"`
		ManagerID    string `json:"manager_id"`
		Phone        string `json:"phone"`
		Location     string `json:"location"`
		StartDate    string `json:"start_date"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	if !p.requireTeamUser(w, teamID, target, "user") || !p.requireTeamUser(w, teamID, body.ManagerID, "manager") {
		return
	}
	me := requestUser(r)
	admin := p.isTeamAdmin(me, teamID)
	if me != target && !admin {
		writeError(w, http.StatusForbidden, "forbidden")
		return
	}
	if !admin {
		cur, err := p.people.GetHRProfile(r.Context(), teamID, target)
		if errors.Is(err, store.ErrNotFound) || (err == nil && cur == nil) {
			cur, err = &store.HRProfile{}, nil
		}
		if err != nil {
			p.writeStoreError(w, err)
			return
		}
		if body.DepartmentID != cur.DepartmentID || body.ManagerID != cur.ManagerID || body.StartDate != cur.StartDate {
			writeError(w, http.StatusForbidden, "only a team admin can change department, manager or start date")
			return
		}
	}
	prof := &store.HRProfile{
		TeamID: teamID, UserID: target, Title: body.Title, DepartmentID: body.DepartmentID,
		ManagerID: body.ManagerID, Phone: body.Phone, Location: body.Location, StartDate: body.StartDate,
	}
	if err := p.people.PutHRProfile(r.Context(), prof); err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, prof)
}
