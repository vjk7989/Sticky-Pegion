package main

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// ghPushAsync mirrors an issue to the project's connected GitHub repository.
// It never blocks the caller and never retries.
func (p *Plugin) ghPushAsync(projectID, issueID string) {
	if p.github == nil {
		return
	}
	go func() {
		defer p.recoverHook("githubPush")
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		p.ghPush(ctx, projectID, issueID)
	}()
}

// ghBulkPause spaces the pushes of a bulk edit.
const ghBulkPause = time.Second

// ghPushManyAsync mirrors the issues one at a time on one goroutine, each with
// its own time limit, so none times out waiting for the project lock.
func (p *Plugin) ghPushManyAsync(projectID string, issueIDs []string) {
	if p.github == nil || len(issueIDs) == 0 {
		return
	}
	pause := p.ghPause
	if pause == 0 {
		pause = ghBulkPause
	}
	push := func(issueID string) {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		p.ghPush(ctx, projectID, issueID)
	}
	go func() {
		defer p.recoverHook("githubPushMany")
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if _, err := p.github.GetGithubRepo(ctx, projectID); err != nil {
			if !errors.Is(err, store.ErrNotFound) {
				p.API.LogError("github: push failed", "project_id", projectID, "err", err.Error())
			}
			return
		}
		for n, id := range issueIDs {
			if n > 0 {
				time.Sleep(pause)
			}
			push(id)
		}
	}()
}

// ghIssueState maps a status category to a GitHub issue state and reason.
func ghIssueState(category string) (state, reason string) {
	switch category {
	case "completed":
		return "closed", "completed"
	case "canceled":
		return "closed", "not_planned"
	}
	return "open", ""
}

func (p *Plugin) ghPush(ctx context.Context, projectID, issueID string) {
	repo, err := p.github.GetGithubRepo(ctx, projectID)
	if errors.Is(err, store.ErrNotFound) {
		return
	}
	if err != nil {
		p.API.LogError("github: push failed", "project_id", projectID, "err", err.Error())
		return
	}
	defer p.ghLock(projectID)()

	if p.issues == nil || p.store == nil {
		return
	}
	issue, err := p.issues.GetIssue(ctx, issueID)
	if err != nil || issue == nil || issue.DeleteAt != 0 {
		return
	}
	category := ""
	if statuses, err := p.store.ListStatuses(ctx, projectID); err == nil {
		for _, s := range statuses {
			if s.ID == issue.StatusID {
				category = s.Category
				break
			}
		}
	}
	state, reason := ghIssueState(category)

	token, err := p.ghOpen(projectID, "token", repo.TokenEnc)
	if err != nil {
		p.API.LogError("github: push failed", "project_id", projectID, "err", err.Error())
		return
	}
	c := newGHClient(p.githubBase, string(token))

	link, err := p.github.GetGithubLinkByIssue(ctx, issueID)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		p.API.LogError("github: push failed", "project_id", projectID, "err", err.Error())
		return
	}
	var resp ghIssue
	if err == nil {
		resp, err = c.updateIssue(ctx, repo.Owner, repo.Repo, link.Number, issue.Title, issue.Description, state, reason)
		if err != nil {
			p.ghPushFailed(ctx, projectID, issueID, err)
			return
		}
	} else {
		resp, err = c.createIssue(ctx, repo.Owner, repo.Repo, issue.Title, issue.Description)
		if err != nil {
			p.ghPushFailed(ctx, projectID, issueID, err)
			return
		}
		link = &store.GithubLink{IssueID: issueID, ProjectID: projectID, Number: resp.Number, GHUpdatedAt: ghMillis(resp.UpdatedAt)}
		if err := p.github.CreateGithubLink(ctx, link); err != nil {
			p.API.LogError("github: link failed", "project_id", projectID, "err", err.Error())
			return
		}
		if state == "closed" {
			resp, err = c.updateIssue(ctx, repo.Owner, repo.Repo, resp.Number, issue.Title, issue.Description, state, reason)
			if err != nil {
				p.ghPushFailed(ctx, projectID, issueID, err)
				return
			}
		}
	}
	if ts := ghMillis(resp.UpdatedAt); ts > 0 {
		if err := p.github.SetGithubLinkUpdatedAt(ctx, issueID, ts); err != nil {
			p.API.LogError("github: watermark failed", "project_id", projectID, "err", err.Error())
		}
	}
	if repo.LastError != "" {
		if err := p.github.SetGithubRepoError(ctx, projectID, ""); err != nil {
			p.API.LogError("github: clear error failed", "project_id", projectID, "err", err.Error())
		}
	}
}

func ghMillis(s string) int64 {
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		return 0
	}
	return t.UnixMilli()
}

// ghPushFailed records a connection problem on the repo row, or drops the push.
// Logged text comes from ghError, which never holds the token.
func (p *Plugin) ghPushFailed(ctx context.Context, projectID, issueID string, err error) {
	status, limited := ghStatus(err)
	code := ""
	switch {
	case limited:
	case status == http.StatusUnauthorized:
		code = "unauthorized"
	case status == http.StatusNotFound:
		code = "not_found"
	case status == http.StatusForbidden:
		code = "forbidden"
	case status == http.StatusGone:
		if derr := p.github.DeleteGithubLink(ctx, issueID); derr != nil {
			p.API.LogError("github: link removal failed", "project_id", projectID, "err", derr.Error())
		}
	}
	if code != "" {
		if serr := p.github.SetGithubRepoError(ctx, projectID, code); serr != nil {
			p.API.LogError("github: record error failed", "project_id", projectID, "err", serr.Error())
		}
	}
	p.API.LogWarn("github: push dropped", "project_id", projectID, "err", err.Error())
}
