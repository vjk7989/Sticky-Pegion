package main

import (
	"context"
	"net/http"
	"strconv"
	"strings"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// searchStore is the part of store.Store the issue search handler uses.
type searchStore interface {
	SearchIssues(ctx context.Context, teamID, q string, page, perPage int) ([]*store.Issue, error)
}

// handleSearchIssues serves GET /teams/{team_id}/issues/search?q=&page=&per_page=.
func (p *Plugin) handleSearchIssues(w http.ResponseWriter, r *http.Request) {
	if p.search == nil {
		writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
		return
	}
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
	issues, err := p.search.SearchIssues(r.Context(), teamID, q, page, perPage)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if issues == nil {
		issues = []*store.Issue{}
	}
	writeJSON(w, http.StatusOK, issues)
}
