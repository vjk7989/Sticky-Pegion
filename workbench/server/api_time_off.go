package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// timeOffStore is the part of store.Store the time-off handlers use.
type timeOffStore interface {
	ListTimeOff(ctx context.Context, teamID, from, to string) ([]*store.TimeOff, error)
	GetTimeOff(ctx context.Context, id string) (*store.TimeOff, error)
	CreateTimeOff(ctx context.Context, t *store.TimeOff) error
	PatchTimeOff(ctx context.Context, id string, p store.TimeOffPatch) (*store.TimeOff, error)
	DeleteTimeOff(ctx context.Context, id string) error
}

// withTimeOff answers 503 when the time-off store is not configured.
func (p *Plugin) withTimeOff(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.timeOff == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// timeOffAccess validates the id, loads the entry, checks team membership, then
// requires the requester to own the entry or manage the team. It writes the
// error and returns nil on failure.
func (p *Plugin) timeOffAccess(w http.ResponseWriter, r *http.Request, id string) *store.TimeOff {
	if !validPathID(w, id, "time off") {
		return nil
	}
	t, err := p.timeOff.GetTimeOff(r.Context(), id)
	if err == nil && t == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if !p.teamAccess(w, r, t.TeamID) {
		return nil
	}
	if me := requestUser(r); t.UserID != me && !p.isTeamAdmin(me, t.TeamID) {
		writeError(w, http.StatusForbidden, "forbidden")
		return nil
	}
	return t
}

func (p *Plugin) handleListTimeOff(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	from, to := r.URL.Query().Get("from"), r.URL.Query().Get("to")
	if from == "" || to == "" {
		writeError(w, http.StatusBadRequest, "from and to are required")
		return
	}
	list, err := p.timeOff.ListTimeOff(r.Context(), teamID, from, to)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if list == nil {
		list = []*store.TimeOff{}
	}
	writeJSON(w, http.StatusOK, list)
}

func (p *Plugin) handleCreateTimeOff(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	var body struct {
		UserID    string `json:"user_id"`
		Kind      string `json:"kind"`
		StartDate string `json:"start_date"`
		EndDate   string `json:"end_date"`
		Note      string `json:"note"`
	}
	if !decodeBodyLimit(w, r, &body, true, 16<<10) {
		return
	}
	me := requestUser(r)
	if body.UserID == "" {
		body.UserID = me
	}
	if body.UserID != me && !p.isTeamAdmin(me, teamID) {
		writeError(w, http.StatusForbidden, "forbidden")
		return
	}
	if !p.requireTeamUser(w, teamID, body.UserID, "user") {
		return
	}
	t := &store.TimeOff{TeamID: teamID, UserID: body.UserID, Kind: body.Kind, StartDate: body.StartDate, EndDate: body.EndDate, Note: body.Note, CreatedBy: me}
	if err := p.timeOff.CreateTimeOff(r.Context(), t); err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, t)
}

func (p *Plugin) handlePatchTimeOff(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["time_off_id"]
	if p.timeOffAccess(w, r, id) == nil {
		return
	}
	var body struct {
		Kind      *string `json:"kind"`
		StartDate *string `json:"start_date"`
		EndDate   *string `json:"end_date"`
		Note      *string `json:"note"`
	}
	if !decodeBodyLimit(w, r, &body, true, 16<<10) {
		return
	}
	t, err := p.timeOff.PatchTimeOff(r.Context(), id, store.TimeOffPatch{Kind: body.Kind, StartDate: body.StartDate, EndDate: body.EndDate, Note: body.Note})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, t)
}

func (p *Plugin) handleDeleteTimeOff(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["time_off_id"]
	if p.timeOffAccess(w, r, id) == nil {
		return
	}
	if err := p.timeOff.DeleteTimeOff(r.Context(), id); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
