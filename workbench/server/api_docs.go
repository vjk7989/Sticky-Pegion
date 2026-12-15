package main

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// maxDocBodyBytes caps doc bodies: 1 MiB of content plus room for the rest.
const maxDocBodyBytes = 1<<20 + 64<<10

// docStore is the part of store.Store the teamspace and doc handlers use.
type docStore interface {
	ListTeamDocs(ctx context.Context, teamID, userID string) (*store.DocNav, error)
	CreateTeamspace(ctx context.Context, t *store.Teamspace) error
	GetTeamspace(ctx context.Context, id string) (*store.Teamspace, error)
	PatchTeamspace(ctx context.Context, id string, p store.TeamspacePatch) (*store.Teamspace, bool, error)
	DeleteTeamspace(ctx context.Context, id string) error
	CreateDoc(ctx context.Context, d *store.Doc) error
	GetDoc(ctx context.Context, id string) (*store.Doc, error)
	PatchDoc(ctx context.Context, id, actorID string, p store.DocPatch) (*store.Doc, string, bool, error)
	DeleteDoc(ctx context.Context, id string) ([]string, error)
}

// withDocs answers 503 when the doc store is not configured.
func (p *Plugin) withDocs(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.docs == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// teamspaceAccess loads the teamspace, then checks the user is in its team.
// It writes the error and returns nil on failure.
func (p *Plugin) teamspaceAccess(w http.ResponseWriter, r *http.Request) *store.Teamspace {
	id := mux.Vars(r)["teamspace_id"]
	if !validPathID(w, id, "teamspace") {
		return nil
	}
	ts, err := p.docs.GetTeamspace(r.Context(), id)
	if err == nil && ts == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if !p.teamAccess(w, r, ts.TeamID) {
		return nil
	}
	return ts
}

// docAccess loads the doc, then checks the user is in its team.
func (p *Plugin) docAccess(w http.ResponseWriter, r *http.Request) *store.Doc {
	id := mux.Vars(r)["doc_id"]
	if !validPathID(w, id, "doc") {
		return nil
	}
	d, err := p.docs.GetDoc(r.Context(), id)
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

func (p *Plugin) handleListDocs(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	nav, err := p.docs.ListTeamDocs(r.Context(), teamID, requestUser(r))
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, nav)
}

func (p *Plugin) handleCreateTeamspace(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	var body struct {
		Name        string `json:"name"`
		Description string `json:"description"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	ts := &store.Teamspace{TeamID: teamID, Name: body.Name, Description: body.Description, CreatedBy: requestUser(r)}
	if err := p.docs.CreateTeamspace(r.Context(), ts); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToTeam("teamspace_created", teamID, map[string]any{"teamspace": ts})
	writeJSON(w, http.StatusCreated, ts)
}

func (p *Plugin) handlePatchTeamspace(w http.ResponseWriter, r *http.Request) {
	ts := p.teamspaceAccess(w, r)
	if ts == nil {
		return
	}
	var body struct {
		Name        *string `json:"name"`
		Description *string `json:"description"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	updated, changed, err := p.docs.PatchTeamspace(r.Context(), ts.ID, store.TeamspacePatch{Name: body.Name, Description: body.Description})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if changed { // a patch that wrote nothing announces nothing
		p.publishToTeam("teamspace_updated", ts.TeamID, map[string]any{"teamspace": updated})
	}
	writeJSON(w, http.StatusOK, updated)
}

func (p *Plugin) handleDeleteTeamspace(w http.ResponseWriter, r *http.Request) {
	ts := p.teamspaceAccess(w, r)
	if ts == nil {
		return
	}
	if err := p.docs.DeleteTeamspace(r.Context(), ts.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToTeam("teamspace_deleted", ts.TeamID, map[string]any{"teamspace_id": ts.ID})
	w.WriteHeader(http.StatusNoContent)
}

func (p *Plugin) handleCreateDoc(w http.ResponseWriter, r *http.Request) {
	ts := p.teamspaceAccess(w, r)
	if ts == nil {
		return
	}
	var body struct {
		Title      string          `json:"title"`
		ParentID   string          `json:"parent_id"`
		Content    json.RawMessage `json:"content"`
		IsTemplate bool            `json:"is_template"`
	}
	if !decodeBodyLimit(w, r, &body, true, maxDocBodyBytes) {
		return
	}
	d := &store.Doc{
		DocMeta: store.DocMeta{TeamspaceID: ts.ID, ParentID: body.ParentID, Title: body.Title, IsTemplate: body.IsTemplate, CreatedBy: requestUser(r)},
		Content: body.Content,
	}
	if err := p.docs.CreateDoc(r.Context(), d); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToTeam("doc_created", ts.TeamID, map[string]any{"doc": d.DocMeta})
	p.onDocSaved(r, d, "")
	writeJSON(w, http.StatusCreated, d)
}

func (p *Plugin) handleGetDoc(w http.ResponseWriter, r *http.Request) {
	if d := p.docAccess(w, r); d != nil {
		writeJSON(w, http.StatusOK, d)
	}
}

func (p *Plugin) handlePatchDoc(w http.ResponseWriter, r *http.Request) {
	d := p.docAccess(w, r)
	if d == nil {
		return
	}
	var body struct {
		BaseVersion *int64          `json:"base_version"`
		Title       *string         `json:"title"`
		Content     json.RawMessage `json:"content"` // plain, so a JSON null reaches the store and is rejected
		IsTemplate  *bool           `json:"is_template"`
		ParentID    *string         `json:"parent_id"`
		SortOrder   *float64        `json:"sort_order"`
	}
	if !decodeBodyLimit(w, r, &body, true, maxDocBodyBytes) {
		return
	}
	patch := store.DocPatch{
		Title: body.Title, IsTemplate: body.IsTemplate, ParentID: body.ParentID,
		SortOrder: body.SortOrder, BaseVersion: body.BaseVersion,
	}
	if len(body.Content) > 0 { // absent leaves the content alone; null is 4 bytes and is rejected
		patch.Content = &body.Content
	}
	updated, oldRef, changed, err := p.docs.PatchDoc(r.Context(), d.ID, requestUser(r), patch)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if changed { // a patch that wrote nothing announces nothing
		p.publishToTeam("doc_updated", d.TeamID, map[string]any{"doc": updated.DocMeta})
	}
	if changed && body.Content != nil {
		p.onDocSaved(r, updated, oldRef)
	}
	writeJSON(w, http.StatusOK, updated)
}

func (p *Plugin) handleDeleteDoc(w http.ResponseWriter, r *http.Request) {
	d := p.docAccess(w, r)
	if d == nil {
		return
	}
	ids, err := p.docs.DeleteDoc(r.Context(), d.ID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if ids == nil {
		ids = []string{}
	}
	p.publishToTeam("doc_deleted", d.TeamID, map[string]any{"teamspace_id": d.TeamspaceID, "ids": ids})
	writeJSON(w, http.StatusOK, map[string]any{"deleted_ids": ids})
}
