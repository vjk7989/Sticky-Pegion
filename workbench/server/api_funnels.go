package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// funnelStore is the part of store.Store the funnel handlers use.
type funnelStore interface {
	ListFunnels(ctx context.Context, teamID string) ([]*store.Funnel, error)
	GetFunnel(ctx context.Context, id string) (*store.Funnel, error)
	CreateFunnel(ctx context.Context, f *store.Funnel) error
	PutFunnel(ctx context.Context, id, name string, stages []*store.FunnelStage) (*store.Funnel, error)
	DeleteFunnel(ctx context.Context, id string) error
}

// withFunnels answers 503 when the funnel store is not configured.
func (p *Plugin) withFunnels(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.funnels == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// funnelAccess validates the id, loads the funnel, then checks the user is in
// its team. It writes the error and returns nil on failure.
func (p *Plugin) funnelAccess(w http.ResponseWriter, r *http.Request, id string) *store.Funnel {
	if !validPathID(w, id, "funnel") {
		return nil
	}
	f, err := p.funnels.GetFunnel(r.Context(), id)
	if err == nil && f == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if !p.teamAccess(w, r, f.TeamID) {
		return nil
	}
	return f
}

type funnelBody struct {
	Name   string `json:"name"`
	Stages []struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"stages"`
}

func (b funnelBody) stages() []*store.FunnelStage {
	out := make([]*store.FunnelStage, 0, len(b.Stages))
	for _, s := range b.Stages {
		out = append(out, &store.FunnelStage{ID: s.ID, Name: s.Name})
	}
	return out
}

func (p *Plugin) handleListFunnels(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	list, err := p.funnels.ListFunnels(r.Context(), teamID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if list == nil {
		list = []*store.Funnel{}
	}
	writeJSON(w, http.StatusOK, list)
}

func (p *Plugin) handleCreateFunnel(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	var body funnelBody
	if !decodeBodyLimit(w, r, &body, true, 64<<10) {
		return
	}
	f := &store.Funnel{TeamID: teamID, Name: body.Name, Stages: body.stages(), CreatedBy: requestUser(r)}
	if err := p.funnels.CreateFunnel(r.Context(), f); err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, f)
}

func (p *Plugin) handlePutFunnel(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["funnel_id"]
	if p.funnelAccess(w, r, id) == nil {
		return
	}
	var body funnelBody
	if !decodeBodyLimit(w, r, &body, true, 64<<10) {
		return
	}
	f, err := p.funnels.PutFunnel(r.Context(), id, body.Name, body.stages())
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, f)
}

func (p *Plugin) handleDeleteFunnel(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["funnel_id"]
	if p.funnelAccess(w, r, id) == nil {
		return
	}
	if err := p.funnels.DeleteFunnel(r.Context(), id); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
