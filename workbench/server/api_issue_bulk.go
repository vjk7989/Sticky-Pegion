package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

type issueBulkStore interface {
	BulkPatchIssues(ctx context.Context, projectID string, ids []string, p store.BulkIssuePatch) ([]*store.BulkIssueChange, error)
	AddActivities(ctx context.Context, acts []*store.Activity, recipients [][]string, snippets map[string]string) ([]*store.InboxItem, error)
}

// withIssueBulk answers 503 when the bulk store is not configured.
func (p *Plugin) withIssueBulk(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.issueBulk == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

func (p *Plugin) handleBulkIssues(w http.ResponseWriter, r *http.Request) {
	proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])
	if proj == nil {
		return
	}
	var body struct {
		IssueIDs       []string `json:"issue_ids"`
		StatusID       *string  `json:"status_id"`
		Priority       *int     `json:"priority"`
		AssigneeID     *string  `json:"assignee_id"`
		MilestoneID    *string  `json:"milestone_id"`
		ComponentID    *string  `json:"component_id"`
		DueDate        *string  `json:"due_date"`
		SprintID       *string  `json:"sprint_id"`
		AddLabelIDs    []string `json:"add_label_ids"`
		RemoveLabelIDs []string `json:"remove_label_ids"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	changes, err := p.issueBulk.BulkPatchIssues(r.Context(), proj.ID, body.IssueIDs, store.BulkIssuePatch{
		StatusID: body.StatusID, Priority: body.Priority, AssigneeID: body.AssigneeID, MilestoneID: body.MilestoneID,
		ComponentID: body.ComponentID, DueDate: body.DueDate, SprintID: body.SprintID, AddLabelIDs: body.AddLabelIDs, RemoveLabelIDs: body.RemoveLabelIDs,
	})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	issues := make([]*store.Issue, 0, len(changes))
	var changed []*store.BulkIssueChange
	var push []string
	for _, c := range changes {
		issues = append(issues, c.After)
		if !c.Changed || len(issueDiff(c.Before, c.After)) == 0 {
			continue
		}
		changed = append(changed, c)
		p.publishToTeam("issue_updated", proj.TeamID, map[string]any{"issue": c.After})
		if c.Before.StatusID != c.After.StatusID {
			push = append(push, c.After.ID)
		}
	}
	p.recordBulkActivity(r, changed, proj.TeamID)
	p.ghPushManyAsync(proj.ID, push)
	writeJSON(w, http.StatusOK, map[string]any{"issues": issues})
}

// recordBulkActivity stores one activity row per changed issue and one notice
// per person, on the first issue that concerns them. Failures are logged and
// never change the HTTP response.
func (p *Plugin) recordBulkActivity(r *http.Request, changed []*store.BulkIssueChange, teamID string) {
	defer p.recoverHook("recordBulkActivity")
	if len(changed) == 0 {
		return
	}
	actor := requestUser(r)
	acts := make([]*store.Activity, len(changed))
	recipients := make([][]string, len(changed))
	count := map[string]int{}
	for n, c := range changed {
		raw, err := json.Marshal(issueDiff(c.Before, c.After))
		if err != nil {
			p.API.LogError("workbench: encode activity changes failed", "issue_id", c.After.ID, "error", err.Error())
			return
		}
		acts[n] = &store.Activity{IssueID: c.After.ID, TeamID: teamID, ActorID: actor, Kind: "updated", Changes: raw}
		seen := map[string]bool{"": true, actor: true}
		for _, id := range []string{c.After.AssigneeID, c.Before.AssigneeID} {
			if seen[id] {
				continue
			}
			seen[id] = true
			if count[id] == 0 {
				recipients[n] = append(recipients[n], id)
			}
			count[id]++
		}
	}
	snippets := map[string]string{}
	for id, n := range count {
		switch {
		case n == 2:
			snippets[id] = "and 1 more issue"
		case n > 2:
			snippets[id] = fmt.Sprintf("and %d more issues", n-1)
		}
	}
	items, err := p.issueBulk.AddActivities(r.Context(), acts, recipients, snippets)
	if err != nil {
		p.API.LogError("workbench: record bulk activity failed", "error", err.Error())
		return
	}
	for _, it := range items {
		p.publishToUser("inbox_item", it.UserID, map[string]any{"item": it})
	}
}
