package main

import (
	"context"
	"net/http"
	"strconv"
	"strings"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// docExtraStore is the part of store.Store the doc version, comment, star,
// backlink and search handlers use.
type docExtraStore interface {
	ListVersions(ctx context.Context, docID string) ([]*store.DocVersion, error)
	GetVersion(ctx context.Context, docID, versionID string) (*store.DocVersion, error)
	CreateComment(ctx context.Context, docID, userID, message string) (*store.DocComment, error)
	ListComments(ctx context.Context, docID string) ([]*store.DocComment, error)
	GetComment(ctx context.Context, id string) (*store.DocComment, error)
	PatchComment(ctx context.Context, id, message string) (*store.DocComment, string, bool, error)
	DeleteComment(ctx context.Context, id string) (*store.DocComment, error)
	StarDoc(ctx context.Context, userID, docID string) error
	UnstarDoc(ctx context.Context, userID, docID string) error
	ListDocBacklinks(ctx context.Context, docID string) ([]*store.DocMeta, error)
	SearchDocs(ctx context.Context, teamID, q string, page, perPage int) ([]*store.DocMeta, error)
}

// withDocExtras answers 503 when the store is not configured.
func (p *Plugin) withDocExtras(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.docExtras == nil || p.docs == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

func (p *Plugin) handleListVersions(w http.ResponseWriter, r *http.Request) {
	d := p.docAccess(w, r)
	if d == nil {
		return
	}
	vs, err := p.docExtras.ListVersions(r.Context(), d.ID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if vs == nil {
		vs = []*store.DocVersion{}
	}
	writeJSON(w, http.StatusOK, vs)
}

func (p *Plugin) handleGetVersion(w http.ResponseWriter, r *http.Request) {
	d := p.docAccess(w, r)
	if d == nil {
		return
	}
	vid := mux.Vars(r)["version_id"]
	if !validPathID(w, vid, "version") {
		return
	}
	v, err := p.docExtras.GetVersion(r.Context(), d.ID, vid)
	if err == nil && v == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (p *Plugin) handleListDocComments(w http.ResponseWriter, r *http.Request) {
	d := p.docAccess(w, r)
	if d == nil {
		return
	}
	cs, err := p.docExtras.ListComments(r.Context(), d.ID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if cs == nil {
		cs = []*store.DocComment{}
	}
	writeJSON(w, http.StatusOK, cs)
}

func (p *Plugin) handleCreateDocComment(w http.ResponseWriter, r *http.Request) {
	d := p.docAccess(w, r)
	if d == nil {
		return
	}
	var body struct {
		Message string `json:"message"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	c, err := p.docExtras.CreateComment(r.Context(), d.ID, requestUser(r), body.Message)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToTeam("doc_comment_created", d.TeamID, map[string]any{"comment": c})
	p.notifyMentions(r, d, c.Message, parseMentions(c.Message))
	writeJSON(w, http.StatusCreated, c)
}

// commentAccess loads the comment, checks team access through its doc, and
// then that the caller wrote it (403 otherwise). It returns the comment and doc.
func (p *Plugin) commentAccess(w http.ResponseWriter, r *http.Request) (*store.DocComment, *store.Doc) {
	id := mux.Vars(r)["comment_id"]
	if !validPathID(w, id, "comment") {
		return nil, nil
	}
	c, err := p.docExtras.GetComment(r.Context(), id)
	if err == nil && c == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil, nil
	}
	r = mux.SetURLVars(r, map[string]string{"doc_id": c.DocID})
	d := p.docAccess(w, r)
	if d == nil {
		return nil, nil
	}
	if c.UserID != requestUser(r) {
		writeError(w, http.StatusForbidden, "forbidden")
		return nil, nil
	}
	return c, d
}

func (p *Plugin) handlePatchDocComment(w http.ResponseWriter, r *http.Request) {
	c, d := p.commentAccess(w, r)
	if c == nil {
		return
	}
	var body struct {
		Message string `json:"message"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	updated, prev, changed, err := p.docExtras.PatchComment(r.Context(), c.ID, body.Message)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if changed { // a patch that wrote nothing announces nothing
		p.publishToTeam("doc_comment_updated", d.TeamID, map[string]any{"comment": updated})
		p.notifyMentions(r, d, updated.Message, newMentions(updated.Message, prev))
	}
	writeJSON(w, http.StatusOK, updated)
}

func (p *Plugin) handleDeleteDocComment(w http.ResponseWriter, r *http.Request) {
	c, d := p.commentAccess(w, r)
	if c == nil {
		return
	}
	if _, err := p.docExtras.DeleteComment(r.Context(), c.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToTeam("doc_comment_deleted", d.TeamID, map[string]any{"doc_id": d.ID, "comment_id": c.ID})
	w.WriteHeader(http.StatusNoContent)
}

func (p *Plugin) handleStarDoc(w http.ResponseWriter, r *http.Request) {
	d := p.docAccess(w, r)
	if d == nil {
		return
	}
	if err := p.docExtras.StarDoc(r.Context(), requestUser(r), d.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (p *Plugin) handleUnstarDoc(w http.ResponseWriter, r *http.Request) {
	d := p.docAccess(w, r)
	if d == nil {
		return
	}
	if err := p.docExtras.UnstarDoc(r.Context(), requestUser(r), d.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (p *Plugin) handleDocBacklinks(w http.ResponseWriter, r *http.Request) {
	d := p.docAccess(w, r)
	if d == nil {
		return
	}
	metas, err := p.docExtras.ListDocBacklinks(r.Context(), d.ID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	type backlink struct {
		DocID       string `json:"doc_id"`
		Title       string `json:"title"`
		TeamspaceID string `json:"teamspace_id"`
	}
	out := make([]backlink, 0, len(metas))
	for _, m := range metas {
		out = append(out, backlink{DocID: m.ID, Title: m.Title, TeamspaceID: m.TeamspaceID})
	}
	writeJSON(w, http.StatusOK, out)
}

// handleSearchDocs serves GET /teams/{team_id}/docs/search?q=&page=&per_page=.
func (p *Plugin) handleSearchDocs(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	query := r.URL.Query()
	q := strings.TrimSpace(query.Get("q"))
	if q == "" {
		writeError(w, http.StatusBadRequest, "q is required")
		return
	}
	var page, perPage int
	for name, dst := range map[string]*int{"page": &page, "per_page": &perPage} {
		if !query.Has(name) {
			continue
		}
		n, err := strconv.Atoi(query.Get(name))
		if err != nil || n < 0 {
			writeError(w, http.StatusBadRequest, "invalid "+name)
			return
		}
		*dst = n
	}
	docs, err := p.docExtras.SearchDocs(r.Context(), teamID, q, page, perPage)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if docs == nil {
		docs = []*store.DocMeta{}
	}
	writeJSON(w, http.StatusOK, docs)
}
