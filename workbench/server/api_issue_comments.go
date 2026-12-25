package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

type issueCommentStore interface {
	CreateIssueComment(ctx context.Context, issueID, userID, message string) (*store.IssueComment, error)
	ListIssueComments(ctx context.Context, issueID string) ([]*store.IssueComment, error)
	IssueCommentAuthors(ctx context.Context, issueID string) ([]string, error)
	GetIssueComment(ctx context.Context, id string) (*store.IssueComment, error)
	PatchIssueComment(ctx context.Context, id, message string) (*store.IssueComment, string, bool, error)
	DeleteIssueComment(ctx context.Context, id string) (*store.IssueComment, error)
	AddCommentNotices(ctx context.Context, commentID string, recipients []string) ([]*store.InboxItem, error)
}

// withIssueComments answers 503 when the issue or comment store is not configured.
func (p *Plugin) withIssueComments(h http.HandlerFunc) http.HandlerFunc {
	return p.withIssues(func(w http.ResponseWriter, r *http.Request) {
		if p.issueComments == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	})
}

// publishIssueDetail tells the team that the comments, files or links of an
// issue changed. The event carries no text; open panels refetch.
func (p *Plugin) publishIssueDetail(teamID, issueID string) {
	p.publishToTeam("issue_detail_changed", teamID, map[string]any{"issue_id": issueID})
}

func (p *Plugin) handleListIssueComments(w http.ResponseWriter, r *http.Request) {
	issue, _ := p.issueAccess(w, r)
	if issue == nil {
		return
	}
	cs, err := p.issueComments.ListIssueComments(r.Context(), issue.ID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if cs == nil {
		cs = []*store.IssueComment{}
	}
	writeJSON(w, http.StatusOK, cs)
}

func (p *Plugin) handleCreateIssueComment(w http.ResponseWriter, r *http.Request) {
	issue, proj := p.issueAccess(w, r)
	if issue == nil {
		return
	}
	var body struct {
		Message string `json:"message"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	c, err := p.issueComments.CreateIssueComment(r.Context(), issue.ID, requestUser(r), body.Message)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishIssueDetail(proj.TeamID, issue.ID)
	p.notifyNewIssueComment(r, c, issue, proj.TeamID)
	writeJSON(w, http.StatusCreated, c)
}

// issueCommentAccess loads the comment, then checks team access through its
// issue. It writes the error and returns nils on failure.
func (p *Plugin) issueCommentAccess(w http.ResponseWriter, r *http.Request) (*store.IssueComment, *store.Issue, *store.Project) {
	id := mux.Vars(r)["comment_id"]
	if !validPathID(w, id, "comment") {
		return nil, nil, nil
	}
	c, err := p.issueComments.GetIssueComment(r.Context(), id)
	if err == nil && c == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil, nil, nil
	}
	issue, proj := p.issueAccess(w, mux.SetURLVars(r, map[string]string{"issue_id": c.IssueID}))
	if issue == nil {
		return nil, nil, nil
	}
	return c, issue, proj
}

func (p *Plugin) handlePatchIssueComment(w http.ResponseWriter, r *http.Request) {
	c, issue, proj := p.issueCommentAccess(w, r)
	if c == nil {
		return
	}
	if c.UserID != requestUser(r) {
		writeError(w, http.StatusForbidden, "forbidden")
		return
	}
	var body struct {
		Message string `json:"message"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	updated, prev, changed, err := p.issueComments.PatchIssueComment(r.Context(), c.ID, body.Message)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if changed { // a patch that wrote nothing announces nothing
		p.publishIssueDetail(proj.TeamID, issue.ID)
		p.notifyIssueComment(r, updated.ID, proj.TeamID, newMentions(updated.Message, prev), nil)
	}
	writeJSON(w, http.StatusOK, updated)
}

func (p *Plugin) handleDeleteIssueComment(w http.ResponseWriter, r *http.Request) {
	c, issue, proj := p.issueCommentAccess(w, r)
	if c == nil {
		return
	}
	if user := requestUser(r); c.UserID != user && !p.isTeamAdmin(user, proj.TeamID) {
		writeError(w, http.StatusForbidden, "forbidden")
		return
	}
	if _, err := p.issueComments.DeleteIssueComment(r.Context(), c.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishIssueDetail(proj.TeamID, issue.ID)
	w.WriteHeader(http.StatusNoContent)
}
