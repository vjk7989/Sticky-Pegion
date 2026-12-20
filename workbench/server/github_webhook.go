package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gorilla/mux"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// handleGithubWebhook receives GitHub "issues" events. It is mounted outside
// /api/v1 and is authenticated only by the per-connection HMAC signature.
func (p *Plugin) handleGithubWebhook(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	if p.github == nil || p.issues == nil || p.store == nil {
		writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
		return
	}
	id := mux.Vars(r)["project_id"]
	if !model.IsValidId(id) {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	repo, err := p.github.GetGithubRepo(r.Context(), id)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	if err != nil {
		p.API.LogError("github: webhook repo lookup failed", "project_id", id, "err", err.Error())
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	if err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeError(w, http.StatusRequestEntityTooLarge, "request too large")
			return
		}
		writeError(w, http.StatusBadRequest, "invalid body")
		return
	}
	hexSig, ok := strings.CutPrefix(r.Header.Get("X-Hub-Signature-256"), "sha256=")
	sig, decErr := hex.DecodeString(hexSig)
	if !ok || len(hexSig) != 64 || decErr != nil {
		writeError(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	secret, err := p.ghOpen(id, "secret", repo.SecretEnc)
	if err != nil {
		p.API.LogError("github: webhook secret unavailable", "project_id", id, "err", err.Error())
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	mac := hmac.New(sha256.New, secret)
	mac.Write(body)
	if !hmac.Equal(sig, mac.Sum(nil)) {
		writeError(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	if r.Header.Get("X-GitHub-Event") == "issues" {
		p.ghInbound(r.Context(), repo, body)
	}
	w.WriteHeader(http.StatusOK)
}

// ghInbound applies one verified issues event. Failures are logged only.
func (p *Plugin) ghInbound(ctx context.Context, repo *store.GithubRepo, body []byte) {
	defer p.recoverHook("githubInbound")
	var ev struct {
		Action     string  `json:"action"`
		Issue      ghIssue `json:"issue"`
		Repository struct {
			FullName string `json:"full_name"`
		} `json:"repository"`
	}
	if err := json.Unmarshal(body, &ev); err != nil {
		p.API.LogWarn("github: webhook payload unreadable", "project_id", repo.ProjectID)
		return
	}
	if !strings.EqualFold(ev.Repository.FullName, repo.Owner+"/"+repo.Repo) || len(ev.Issue.PullRequest) > 0 || ev.Issue.Number <= 0 {
		return
	}
	defer p.ghLock(repo.ProjectID)()
	switch ev.Action {
	case "deleted", "transferred":
		if err := p.github.DeleteGithubLinkByNumber(ctx, repo.ProjectID, ev.Issue.Number); err != nil {
			p.API.LogError("github: drop link failed", "project_id", repo.ProjectID, "err", err.Error())
		}
	case "opened", "edited", "closed", "reopened":
		if err := p.ghApplyIssue(ctx, repo, ev.Issue); err != nil {
			p.API.LogError("github: inbound issue failed", "project_id", repo.ProjectID, "number", ev.Issue.Number, "err", err.Error())
		}
	}
}

// ghMapStatus picks the status id for a GitHub state, or "" to keep the
// current one. cur is the issue's current status id ("" for a new issue).
func ghMapStatus(statuses []*store.Status, cur string, is ghIssue) string {
	curCat := ""
	for _, s := range statuses {
		if s.ID == cur {
			curCat = s.Category
		}
	}
	first := func(cats ...string) string {
		for _, c := range cats {
			for _, s := range statuses {
				if s.Category == c {
					return s.ID
				}
			}
		}
		return ""
	}
	done := curCat == "completed" || curCat == "canceled"
	if is.State == "closed" {
		if done {
			return ""
		}
		if is.StateReason == "not_planned" {
			return first("canceled")
		}
		return first("completed")
	}
	if cur != "" && !done {
		return ""
	}
	return first("unstarted", "backlog", "started")
}

func (p *Plugin) ghApplyIssue(ctx context.Context, repo *store.GithubRepo, is ghIssue) error {
	ts, err := time.Parse(time.RFC3339, is.UpdatedAt)
	if err != nil {
		return errors.New("bad updated_at")
	}
	ms := ts.UnixMilli()
	title := strings.TrimSpace(is.Title)
	desc := ""
	if is.Body != nil {
		desc = *is.Body
	}
	proj, err := p.store.GetProject(ctx, repo.ProjectID)
	if err != nil || proj == nil {
		return errors.New("project unavailable")
	}
	statuses, err := p.store.ListStatuses(ctx, repo.ProjectID)
	if err != nil {
		return errors.New("statuses unavailable")
	}
	link, err := p.github.GetGithubLinkByNumber(ctx, repo.ProjectID, is.Number)
	if errors.Is(err, store.ErrNotFound) {
		return p.ghCreateFromGithub(ctx, repo, proj.TeamID, statuses, is, title, desc, ms)
	}
	if err != nil {
		return err
	}
	if ms <= link.GHUpdatedAt {
		return nil // echo of our own push or an older event
	}
	issue, err := p.issues.GetIssue(ctx, link.IssueID)
	if errors.Is(err, store.ErrNotFound) {
		return p.github.DeleteGithubLink(ctx, link.IssueID)
	}
	if err != nil {
		return err
	}
	var patch store.IssuePatch
	changed := false
	if title != "" && title != issue.Title {
		patch.Title, changed = &title, true
	}
	if desc != issue.Description {
		patch.Description, changed = &desc, true
	}
	if sid := ghMapStatus(statuses, issue.StatusID, is); sid != "" && sid != issue.StatusID {
		patch.StatusID, changed = &sid, true
	}
	if changed {
		updated, err := p.issues.PatchIssue(ctx, issue.ID, patch)
		if err != nil {
			return err
		}
		p.publishToTeam("issue_updated", proj.TeamID, map[string]any{"issue": updated})
		if updated.Title != issue.Title || updated.Description != issue.Description {
			p.syncIssueRefs(ctx, updated, proj.TeamID)
		}
	}
	return p.github.SetGithubLinkUpdatedAt(ctx, issue.ID, ms)
}

func (p *Plugin) ghCreateFromGithub(ctx context.Context, repo *store.GithubRepo, teamID string, statuses []*store.Status, is ghIssue, title, desc string, ms int64) error {
	if title == "" {
		return errors.New("empty title")
	}
	sid := ghMapStatus(statuses, "", is)
	if sid == "" && len(statuses) > 0 {
		sid = statuses[0].ID
	}
	issue := &store.Issue{ProjectID: repo.ProjectID, Title: title, Description: desc, StatusID: sid, CreatedBy: repo.ConnectedBy}
	if err := p.issues.CreateIssue(ctx, issue); err != nil {
		return err
	}
	if err := p.github.CreateGithubLink(ctx, &store.GithubLink{IssueID: issue.ID, ProjectID: repo.ProjectID, Number: is.Number, GHUpdatedAt: ms}); err != nil {
		if derr := p.issues.DeleteIssue(ctx, issue.ID); derr != nil {
			p.API.LogError("github: rollback of new issue failed", "project_id", repo.ProjectID, "err", derr.Error())
		}
		return err
	}
	p.publishToTeam("issue_created", teamID, map[string]any{"issue": issue})
	p.syncIssueRefs(ctx, issue, teamID)
	return nil
}
