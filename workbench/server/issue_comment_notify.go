package main

import (
	"net/http"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// notifyNewIssueComment tells the people mentioned in a new comment, the issue's
// assignee and everyone who has commented on it.
func (p *Plugin) notifyNewIssueComment(r *http.Request, c *store.IssueComment, issue *store.Issue, teamID string) {
	defer p.recoverHook("notifyNewIssueComment")
	ids, err := p.issueComments.IssueCommentAuthors(r.Context(), issue.ID)
	if err != nil {
		p.API.LogError("workbench: get issue comment authors failed", "issue_id", issue.ID, "error", err.Error())
	}
	if issue.AssigneeID != "" {
		ids = append(ids, issue.AssigneeID)
	}
	p.notifyIssueComment(r, c.ID, teamID, parseMentions(c.Message), ids)
}

// notifyIssueComment adds an inbox item about a comment for each active,
// non-bot team member among the mentioned names and the user ids, and publishes
// it. The store skips the writer and anyone already told. The comment is already
// stored, so failures are only logged.
func (p *Plugin) notifyIssueComment(r *http.Request, commentID, teamID string, names, ids []string) {
	defer p.recoverHook("notifyIssueComment")
	var users []*model.User
	if len(names) > 0 {
		found, appErr := p.API.GetUsersByUsernames(names)
		if appErr != nil {
			p.API.LogError("workbench: get mentioned users failed", "comment_id", commentID, "error", appErr.Error())
		}
		users = append(users, found...)
	}
	if len(ids) > 0 {
		found, appErr := p.API.GetUsersByIds(ids)
		if appErr != nil {
			p.API.LogError("workbench: get comment recipients failed", "comment_id", commentID, "error", appErr.Error())
		}
		users = append(users, found...)
	}
	var recipients []string
	for _, u := range users {
		if u == nil || u.DeleteAt > 0 || u.IsBot || !p.API.HasPermissionToTeam(u.Id, teamID, model.PermissionViewTeam) {
			continue
		}
		recipients = append(recipients, u.Id)
	}
	if len(recipients) == 0 {
		return
	}
	items, err := p.issueComments.AddCommentNotices(r.Context(), commentID, recipients)
	if err != nil {
		p.API.LogError("workbench: add comment inbox items failed", "comment_id", commentID, "error", err.Error())
		return
	}
	for _, it := range items {
		p.publishToUser("inbox_item", it.UserID, map[string]any{"item": it})
	}
}
