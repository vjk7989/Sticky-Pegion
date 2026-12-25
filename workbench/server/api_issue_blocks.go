package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

type issueBlockStore interface {
	ListIssueBlocks(ctx context.Context, issueID string) (*store.IssueBlocks, error)
	AddIssueBlock(ctx context.Context, issueID, blockedByID, userID string) (bool, error)
	RemoveIssueBlock(ctx context.Context, issueID, blockedByID string) error
}

// withIssueBlocks answers 503 when the issue or link store is not configured.
func (p *Plugin) withIssueBlocks(h http.HandlerFunc) http.HandlerFunc {
	return p.withIssues(func(w http.ResponseWriter, r *http.Request) {
		if p.issueBlocks == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	})
}

// writeIssueBlocks answers with both link lists of the issue.
func (p *Plugin) writeIssueBlocks(w http.ResponseWriter, r *http.Request, status int, issueID string) {
	blocks, err := p.issueBlocks.ListIssueBlocks(r.Context(), issueID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, status, blocks)
}

func (p *Plugin) handleListIssueBlocks(w http.ResponseWriter, r *http.Request) {
	issue, _ := p.issueAccess(w, r)
	if issue == nil {
		return
	}
	p.writeIssueBlocks(w, r, http.StatusOK, issue.ID)
}

func (p *Plugin) handleAddIssueBlock(w http.ResponseWriter, r *http.Request) {
	issue, proj := p.issueAccess(w, r)
	if issue == nil {
		return
	}
	var body struct {
		BlockedByID string `json:"blocked_by_id"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	added, err := p.issueBlocks.AddIssueBlock(r.Context(), issue.ID, body.BlockedByID, requestUser(r))
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if added { // an existing link announces nothing
		p.publishIssueDetail(proj.TeamID, issue.ID)
		p.publishIssueDetail(proj.TeamID, body.BlockedByID)
	}
	p.writeIssueBlocks(w, r, http.StatusCreated, issue.ID)
}

func (p *Plugin) handleRemoveIssueBlock(w http.ResponseWriter, r *http.Request) {
	issue, proj := p.issueAccess(w, r)
	if issue == nil {
		return
	}
	blockedByID := mux.Vars(r)["blocked_by_id"]
	if !validPathID(w, blockedByID, "issue") {
		return
	}
	if err := p.issueBlocks.RemoveIssueBlock(r.Context(), issue.ID, blockedByID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishIssueDetail(proj.TeamID, issue.ID)
	p.publishIssueDetail(proj.TeamID, blockedByID)
	w.WriteHeader(http.StatusNoContent)
}
