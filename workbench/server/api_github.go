package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"unicode"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// githubStore is the slice of the store the GitHub sync uses.
type githubStore interface {
	CreateGithubRepo(ctx context.Context, r *store.GithubRepo) error
	GetGithubRepo(ctx context.Context, projectID string) (*store.GithubRepo, error)
	DeleteGithubRepo(ctx context.Context, projectID string) error
	SetGithubRepoError(ctx context.Context, projectID, code string) error
	GetGithubLinkByIssue(ctx context.Context, issueID string) (*store.GithubLink, error)
	GetGithubLinkByNumber(ctx context.Context, projectID string, number int64) (*store.GithubLink, error)
	CreateGithubLink(ctx context.Context, l *store.GithubLink) error
	SetGithubLinkUpdatedAt(ctx context.Context, issueID string, ts int64) error
	DeleteGithubLink(ctx context.Context, issueID string) error
	DeleteGithubLinkByNumber(ctx context.Context, projectID string, number int64) error
}

var ghRepoRe = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})/[A-Za-z0-9._-]{1,100}$`)

// ghLock serialises connect, disconnect and sync work for one project.
func (p *Plugin) ghLock(projectID string) func() {
	v, _ := p.ghMu.LoadOrStore(projectID, &sync.Mutex{})
	m := v.(*sync.Mutex)
	m.Lock()
	return m.Unlock
}

func validGHToken(t string) bool {
	if t == "" || len(t) > 255 {
		return false
	}
	for _, c := range t {
		if unicode.IsSpace(c) || unicode.IsControl(c) {
			return false
		}
	}
	return true
}

// ghAPIError answers a failed GitHub call. It logs only the project id and the
// ghError text, which never holds the token.
func (p *Plugin) ghAPIError(w http.ResponseWriter, projectID string, err error) {
	p.API.LogError("github: request failed", "project_id", projectID, "err", err.Error())
	status, limited := ghStatus(err)
	var op string
	var ge *ghError
	if errors.As(err, &ge) {
		op = ge.op
	}
	switch {
	case limited:
		writeError(w, http.StatusServiceUnavailable, "GitHub rate limit, try again later")
	case status == http.StatusUnauthorized:
		writeError(w, http.StatusBadRequest, "GitHub rejected the token")
	case status == http.StatusNotFound:
		writeError(w, http.StatusBadRequest, "repository not found or token has no access")
	case status == http.StatusForbidden:
		writeError(w, http.StatusBadRequest, "token lacks Issues or Webhooks permission")
	case status == http.StatusUnprocessableEntity && op == "createHook":
		writeError(w, http.StatusConflict, "a webhook for this project already exists in the repository")
	case status == 0:
		writeError(w, http.StatusBadGateway, "GitHub is unreachable")
	default:
		writeError(w, http.StatusBadGateway, "GitHub request failed")
	}
}

func (p *Plugin) ghSiteURL() string {
	if sc := p.API.GetConfig(); sc != nil && sc.ServiceSettings.SiteURL != nil {
		return *sc.ServiceSettings.SiteURL
	}
	return ""
}

// ghAdminAccess runs the shared checks of the routes that need a team admin
// and the GitHub store. It returns the project id, or "" after answering.
func (p *Plugin) ghAdminAccess(w http.ResponseWriter, r *http.Request) string {
	id := mux.Vars(r)["project_id"]
	proj := p.projectAccess(w, r, id)
	if proj == nil {
		return ""
	}
	if !p.isTeamAdmin(requestUser(r), proj.TeamID) {
		writeError(w, http.StatusForbidden, "forbidden")
		return ""
	}
	if p.github == nil {
		writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
		return ""
	}
	return id
}

func (p *Plugin) handleGithubStatus(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["project_id"]
	proj := p.projectAccess(w, r, id)
	if proj == nil {
		return
	}
	if p.github == nil {
		writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
		return
	}
	out := map[string]any{"connected": false, "repo": "", "can_manage": p.isTeamAdmin(requestUser(r), proj.TeamID), "last_error": ""}
	repo, err := p.github.GetGithubRepo(r.Context(), id)
	switch {
	case err == nil:
		out["connected"] = true
		out["repo"] = repo.Owner + "/" + repo.Repo
		out["last_error"] = repo.LastError
	case !errors.Is(err, store.ErrNotFound):
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (p *Plugin) handleGithubConnect(w http.ResponseWriter, r *http.Request) {
	id := p.ghAdminAccess(w, r)
	if id == "" {
		return
	}
	var in struct {
		Repo  string `json:"repo"`
		Token string `json:"token"`
	}
	if !decodeBodyLimit(w, r, &in, true, 64<<10) {
		return
	}
	if !ghRepoRe.MatchString(in.Repo) || strings.HasSuffix(in.Repo, "/.") || strings.HasSuffix(in.Repo, "/..") {
		writeError(w, http.StatusBadRequest, "repo must look like owner/name")
		return
	}
	if !validGHToken(in.Token) {
		writeError(w, http.StatusBadRequest, "invalid token")
		return
	}
	siteURL := strings.TrimRight(p.ghSiteURL(), "/")
	if !strings.HasPrefix(siteURL, "https://") {
		writeError(w, http.StatusBadRequest, "site url must use https")
		return
	}
	defer p.ghLock(id)()

	ctx := r.Context()
	if _, err := p.github.GetGithubRepo(ctx, id); err == nil {
		writeError(w, http.StatusConflict, "project is already connected")
		return
	} else if !errors.Is(err, store.ErrNotFound) {
		p.writeStoreError(w, err)
		return
	}

	owner, name, _ := strings.Cut(in.Repo, "/")
	c := newGHClient(p.githubBase, in.Token)
	full, err := c.getRepo(ctx, owner, name)
	if err != nil {
		p.ghAPIError(w, id, err)
		return
	}
	if o, n, ok := strings.Cut(full, "/"); ok && o != "" && n != "" {
		owner, name = o, n
	}
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		p.API.LogError("github: secret generation failed", "project_id", id)
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	secret := hex.EncodeToString(raw)
	hookID, err := c.createHook(ctx, owner, name, siteURL+"/plugins/com.stickypigeon.workbench/webhooks/github/"+id, secret)
	if err != nil {
		p.ghAPIError(w, id, err)
		return
	}
	undo := func() {
		if err := c.deleteHook(ctx, owner, name, hookID); err != nil {
			p.API.LogWarn("github: hook cleanup failed", "project_id", id, "err", err.Error())
		}
	}
	tokenEnc, err := p.ghSeal(id, "token", []byte(in.Token))
	var secretEnc []byte
	if err == nil {
		secretEnc, err = p.ghSeal(id, "secret", []byte(secret))
	}
	if err != nil {
		p.API.LogError("github: seal failed", "project_id", id, "err", err.Error())
		undo()
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	row := &store.GithubRepo{ProjectID: id, Owner: owner, Repo: name, TokenEnc: tokenEnc, SecretEnc: secretEnc, HookID: hookID, ConnectedBy: requestUser(r)}
	if err := p.github.CreateGithubRepo(ctx, row); err != nil {
		undo()
		if errors.Is(err, store.ErrConflict) {
			writeError(w, http.StatusConflict, "repository is connected to another project")
			return
		}
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"connected": true, "repo": owner + "/" + name, "can_manage": true, "last_error": ""})
}

func (p *Plugin) handleGithubDisconnect(w http.ResponseWriter, r *http.Request) {
	id := p.ghAdminAccess(w, r)
	if id == "" {
		return
	}
	defer p.ghLock(id)()
	ctx := r.Context()
	row, err := p.github.GetGithubRepo(ctx, id)
	if errors.Is(err, store.ErrNotFound) {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if token, err := p.ghOpen(id, "token", row.TokenEnc); err != nil {
		p.API.LogWarn("github: hook removal skipped", "project_id", id, "err", err.Error())
	} else if err := newGHClient(p.githubBase, string(token)).deleteHook(ctx, row.Owner, row.Repo, row.HookID); err != nil {
		p.API.LogWarn("github: hook removal failed", "project_id", id, "err", err.Error())
	}
	if err := p.github.DeleteGithubRepo(ctx, id); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
