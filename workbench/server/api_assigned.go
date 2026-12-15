package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// assignedStore is the part of store.Store the assigned-issues handler uses.
type assignedStore interface {
	ListAssignedIssues(ctx context.Context, teamID, userID string) ([]*store.AssignedIssue, error)
}

// handleAssignedIssues serves GET /teams/{team_id}/issues/assigned: the
// caller's open issues in the team, each with its key (ADR-039).
func (p *Plugin) handleAssignedIssues(w http.ResponseWriter, r *http.Request) {
	if p.assigned == nil {
		writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
		return
	}
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	out, err := p.assigned.ListAssignedIssues(r.Context(), teamID, requestUser(r))
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if out == nil {
		out = []*store.AssignedIssue{}
	}
	writeJSON(w, http.StatusOK, out)
}
