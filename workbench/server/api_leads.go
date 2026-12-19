package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// leadStore is the part of store.Store the lead handlers use.
type leadStore interface {
	ListLeads(ctx context.Context, teamID string) ([]*store.Lead, error)
	GetLead(ctx context.Context, id string) (*store.Lead, error)
	CreateLead(ctx context.Context, l *store.Lead) error
	PatchLead(ctx context.Context, id string, p store.LeadPatch) (*store.Lead, error)
	DeleteLead(ctx context.Context, id string) error
}

// withLeads answers 503 when the lead store is not configured.
func (p *Plugin) withLeads(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.leads == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// leadAccess validates the id, loads the lead, then checks the user is in its
// team. It writes the error and returns nil on failure.
func (p *Plugin) leadAccess(w http.ResponseWriter, r *http.Request, id string) *store.Lead {
	if !validPathID(w, id, "lead") {
		return nil
	}
	l, err := p.leads.GetLead(r.Context(), id)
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

func (p *Plugin) handleListLeads(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	list, err := p.leads.ListLeads(r.Context(), teamID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if list == nil {
		list = []*store.Lead{}
	}
	writeJSON(w, http.StatusOK, list)
}

func (p *Plugin) handleCreateLead(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	var body struct {
		Title      string `json:"title"`
		FunnelID   string `json:"funnel_id"`
		StageID    string `json:"stage_id"`
		CustomerID string `json:"customer_id"`
		OwnerID    string `json:"owner_id"`
		Status     string `json:"status"`
	}
	if !decodeBodyLimit(w, r, &body, true, 64<<10) {
		return
	}
	owner := body.OwnerID
	if owner == "" {
		owner = requestUser(r)
	}
	if !p.requireTeamUser(w, teamID, owner, "owner") {
		return
	}
	status := body.Status
	if status == "" {
		status = "open"
	}
	l := &store.Lead{
		TeamID: teamID, FunnelID: body.FunnelID, StageID: body.StageID, CustomerID: body.CustomerID,
		Title: body.Title, OwnerID: owner, Status: status, CreatedBy: requestUser(r),
	}
	if err := p.leads.CreateLead(r.Context(), l); err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, l)
}

func (p *Plugin) handlePatchLead(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["lead_id"]
	cur := p.leadAccess(w, r, id)
	if cur == nil {
		return
	}
	var body struct {
		Title      *string `json:"title"`
		StageID    *string `json:"stage_id"`
		CustomerID *string `json:"customer_id"`
		OwnerID    *string `json:"owner_id"`
		Status     *string `json:"status"`
	}
	if !decodeBodyLimit(w, r, &body, true, 64<<10) {
		return
	}
	if body.OwnerID != nil {
		if *body.OwnerID == "" {
			writeError(w, http.StatusBadRequest, "owner_id must not be empty")
			return
		}
		if !p.requireTeamUser(w, cur.TeamID, *body.OwnerID, "owner") {
			return
		}
	}
	l, err := p.leads.PatchLead(r.Context(), id, store.LeadPatch{
		Title: body.Title, StageID: body.StageID, CustomerID: body.CustomerID, OwnerID: body.OwnerID, Status: body.Status,
	})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, l)
}

func (p *Plugin) handleDeleteLead(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["lead_id"]
	if p.leadAccess(w, r, id) == nil {
		return
	}
	if err := p.leads.DeleteLead(r.Context(), id); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
