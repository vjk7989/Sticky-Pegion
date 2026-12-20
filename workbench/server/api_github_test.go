package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const ghAPIToken = "ghp_SECRETTOKEN123"

var ghPath = "/api/v1/projects/" + projID + "/github"

// fakeGithubStore is an in-memory githubStore shared by the GitHub tests.
type fakeGithubStore struct {
	mu                          sync.Mutex
	repos                       map[string]*store.GithubRepo
	links                       map[string]*store.GithubLink // by issue id
	getErr, createErr, deleteEr error
}

func newFakeGithubStore() *fakeGithubStore {
	return &fakeGithubStore{repos: map[string]*store.GithubRepo{}, links: map[string]*store.GithubLink{}}
}

func (f *fakeGithubStore) CreateGithubRepo(_ context.Context, r *store.GithubRepo) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.createErr != nil {
		return f.createErr
	}
	for _, o := range f.repos {
		if o.ProjectID == r.ProjectID || (o.Owner == r.Owner && o.Repo == r.Repo) {
			return store.ErrConflict
		}
	}
	c := *r
	f.repos[r.ProjectID] = &c
	return nil
}

func (f *fakeGithubStore) GetGithubRepo(_ context.Context, id string) (*store.GithubRepo, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.getErr != nil {
		return nil, f.getErr
	}
	r, ok := f.repos[id]
	if !ok {
		return nil, store.ErrNotFound
	}
	c := *r
	return &c, nil
}

func (f *fakeGithubStore) DeleteGithubRepo(_ context.Context, id string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.deleteEr != nil {
		return f.deleteEr
	}
	delete(f.repos, id)
	return nil
}

func (f *fakeGithubStore) SetGithubRepoError(_ context.Context, id, code string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	r, ok := f.repos[id]
	if !ok {
		return store.ErrNotFound
	}
	r.LastError = code
	return nil
}

func (f *fakeGithubStore) GetGithubLinkByIssue(_ context.Context, issueID string) (*store.GithubLink, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	l, ok := f.links[issueID]
	if !ok {
		return nil, store.ErrNotFound
	}
	c := *l
	return &c, nil
}

func (f *fakeGithubStore) GetGithubLinkByNumber(_ context.Context, projectID string, n int64) (*store.GithubLink, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, l := range f.links {
		if l.ProjectID == projectID && l.Number == n {
			c := *l
			return &c, nil
		}
	}
	return nil, store.ErrNotFound
}

func (f *fakeGithubStore) CreateGithubLink(_ context.Context, l *store.GithubLink) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, o := range f.links {
		if o.IssueID == l.IssueID || (o.ProjectID == l.ProjectID && o.Number == l.Number) {
			return store.ErrConflict
		}
	}
	c := *l
	f.links[l.IssueID] = &c
	return nil
}

func (f *fakeGithubStore) SetGithubLinkUpdatedAt(_ context.Context, issueID string, ts int64) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if l, ok := f.links[issueID]; ok && l.GHUpdatedAt < ts {
		l.GHUpdatedAt = ts
	}
	return nil
}

func (f *fakeGithubStore) DeleteGithubLink(_ context.Context, issueID string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.links, issueID)
	return nil
}

func (f *fakeGithubStore) DeleteGithubLinkByNumber(_ context.Context, projectID string, n int64) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	for id, l := range f.links {
		if l.ProjectID == projectID && l.Number == n {
			delete(f.links, id)
		}
	}
	return nil
}

type ghHarness struct {
	t   *testing.T
	p   *Plugin
	fs  *fakeGithubStore
	gh  *httptest.Server
	api *plugintest.API

	// GitHub fake knobs; zero means the happy status.
	repoStatus, hookStatus, delStatus int

	mu       sync.Mutex
	calls    []string // "METHOD path"
	auths    []string
	hookBody map[string]any
	logs     []string
}

func (h *ghHarness) called() []string {
	h.mu.Lock()
	defer h.mu.Unlock()
	return append([]string(nil), h.calls...)
}

func newGHHarness(t *testing.T, admin bool, siteURL string) *ghHarness {
	h := &ghHarness{t: t, fs: newFakeGithubStore()}
	h.p, h.api = apiPlugin(t)
	h.p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	h.p.github = h.fs
	h.api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(true).Maybe()
	h.api.On("HasPermissionToTeam", "u1", teamID, model.PermissionManageTeam).Return(admin).Maybe()
	h.api.On("GetConfig").Return(&model.Config{ServiceSettings: model.ServiceSettings{SiteURL: &siteURL}}).Maybe()
	h.api.On("KVGet", "gh_enckey").Return(bytes.Repeat([]byte{3}, 32), nil).Maybe()
	for n := 1; n <= 5; n++ {
		args := make([]any, n)
		for i := range args {
			args[i] = mock.Anything
		}
		for _, m := range []string{"LogError", "LogWarn"} {
			h.api.On(m, args...).Run(func(a mock.Arguments) {
				h.mu.Lock()
				defer h.mu.Unlock()
				h.logs = append(h.logs, fmt.Sprint([]any(a)...))
			}).Return().Maybe()
		}
	}
	h.gh = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h.mu.Lock()
		h.calls = append(h.calls, r.Method+" "+r.URL.Path)
		h.auths = append(h.auths, r.Header.Get("Authorization"))
		h.mu.Unlock()
		code := func(v, def int) int {
			if v != 0 {
				return v
			}
			return def
		}
		switch {
		case r.Method == http.MethodGet:
			c := code(h.repoStatus, 200)
			w.WriteHeader(c)
			if c == 200 {
				_, _ = io.WriteString(w, `{"full_name":"acme/widgets"}`)
			}
		case r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/hooks"):
			var body map[string]any
			_ = json.NewDecoder(r.Body).Decode(&body)
			h.mu.Lock()
			h.hookBody = body
			h.mu.Unlock()
			c := code(h.hookStatus, 201)
			w.WriteHeader(c)
			if c == 201 {
				_, _ = io.WriteString(w, `{"id":77}`)
			}
		case r.Method == http.MethodDelete:
			w.WriteHeader(code(h.delStatus, 204))
		default:
			w.WriteHeader(404)
		}
	}))
	t.Cleanup(h.gh.Close)
	h.p.githubBase = h.gh.URL
	t.Cleanup(func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		for _, l := range h.logs {
			assert.NotContains(t, l, ghAPIToken, "log leaks the token")
		}
	})
	return h
}

func (h *ghHarness) do(method, body string) *httptest.ResponseRecorder {
	w := projReq(h.p, method, ghPath, "u1", body)
	assert.NotContains(h.t, w.Body.String(), ghAPIToken, "response leaks the token")
	return w
}

func (h *ghHarness) connect(repo, token string) *httptest.ResponseRecorder {
	b, _ := json.Marshal(map[string]string{"repo": repo, "token": token})
	return h.do(http.MethodPut, string(b))
}

func (h *ghHarness) seedRepo() {
	tok, err := h.p.ghSeal(projID, "token", []byte(ghAPIToken))
	require.NoError(h.t, err)
	sec, err := h.p.ghSeal(projID, "secret", []byte("s3cret"))
	require.NoError(h.t, err)
	h.fs.repos[projID] = &store.GithubRepo{ProjectID: projID, Owner: "acme", Repo: "widgets", TokenEnc: tok, SecretEnc: sec, HookID: 77, LastError: "forbidden", ConnectedBy: "u1"}
}

func TestGithubAPIStatus(t *testing.T) {
	t.Run("not connected admin", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		w := h.do(http.MethodGet, "")
		require.Equal(t, 200, w.Code)
		assert.JSONEq(t, `{"connected":false,"repo":"","can_manage":true,"last_error":""}`, w.Body.String())
	})
	t.Run("not connected member", func(t *testing.T) {
		h := newGHHarness(t, false, "https://mm.example.com")
		w := h.do(http.MethodGet, "")
		require.Equal(t, 200, w.Code)
		assert.JSONEq(t, `{"connected":false,"repo":"","can_manage":false,"last_error":""}`, w.Body.String())
	})
	t.Run("connected", func(t *testing.T) {
		h := newGHHarness(t, false, "https://mm.example.com")
		h.seedRepo()
		w := h.do(http.MethodGet, "")
		require.Equal(t, 200, w.Code)
		assert.JSONEq(t, `{"connected":true,"repo":"acme/widgets","can_manage":false,"last_error":"forbidden"}`, w.Body.String())
		assert.NotContains(t, w.Body.String(), "s3cret")
	})
	t.Run("store error", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		h.fs.getErr = errors.New("pq: boom")
		w := h.do(http.MethodGet, "")
		assert.Equal(t, 500, w.Code)
		assert.NotContains(t, w.Body.String(), "pq")
	})
	t.Run("non member", func(t *testing.T) {
		p, api := apiPlugin(t)
		p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
		p.github = newFakeGithubStore()
		member(api, false)
		assert.Equal(t, 403, projReq(p, http.MethodGet, ghPath, "u1", "").Code)
	})
	t.Run("unauthenticated and bad method", func(t *testing.T) {
		p, _ := apiPlugin(t)
		assert.Equal(t, 401, projReq(p, http.MethodGet, ghPath, "", "").Code)
		assert.Equal(t, 405, projReq(p, http.MethodPost, ghPath, "u1", "").Code)
	})
	t.Run("github store missing", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		h.p.github = nil
		assert.Equal(t, 503, h.do(http.MethodGet, "").Code)
	})
}

func TestGithubAPIConnect(t *testing.T) {
	h := newGHHarness(t, true, "https://mm.example.com/")
	w := h.connect("Acme/Widgets", ghAPIToken)
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.JSONEq(t, `{"connected":true,"repo":"acme/widgets","can_manage":true,"last_error":""}`, w.Body.String())
	assert.Equal(t, []string{"GET /repos/Acme/Widgets", "POST /repos/acme/widgets/hooks"}, h.called())
	for _, a := range h.auths {
		assert.Equal(t, "Bearer "+ghAPIToken, a)
	}
	cfg := h.hookBody["config"].(map[string]any)
	assert.Equal(t, "https://mm.example.com/plugins/com.stickypigeon.workbench/webhooks/github/"+projID, cfg["url"])
	secret, _ := cfg["secret"].(string)
	assert.Len(t, secret, 64)

	row := h.fs.repos[projID]
	require.NotNil(t, row)
	assert.Equal(t, "acme", row.Owner)
	assert.Equal(t, "widgets", row.Repo)
	assert.EqualValues(t, 77, row.HookID)
	assert.Equal(t, "u1", row.ConnectedBy)
	assert.NotContains(t, string(row.TokenEnc), ghAPIToken)
	tok, err := h.p.ghOpen(projID, "token", row.TokenEnc)
	require.NoError(t, err)
	assert.Equal(t, ghAPIToken, string(tok))
	sec, err := h.p.ghOpen(projID, "secret", row.SecretEnc)
	require.NoError(t, err)
	assert.Equal(t, secret, string(sec))

	// already connected: no further GitHub call
	w = h.connect("acme/widgets", ghAPIToken)
	assert.Equal(t, 409, w.Code)
	assert.JSONEq(t, `{"error":"project is already connected"}`, w.Body.String())
	assert.Len(t, h.called(), 2)
}

func TestGithubAPINonAdmin(t *testing.T) {
	h := newGHHarness(t, false, "https://mm.example.com")
	assert.Equal(t, 403, h.connect("acme/widgets", ghAPIToken).Code)
	h.seedRepo()
	assert.Equal(t, 403, h.do(http.MethodDelete, "").Code)
	assert.Empty(t, h.called())
	assert.Contains(t, h.fs.repos, projID)
}

func TestGithubAPIValidation(t *testing.T) {
	long := func(c string, n int) string { return strings.Repeat(c, n) }
	badRepos := []string{"", "noslash", "a/b/c", "-a/b", "a b/c", "a/", "/b", "a/.", "a/..", "a_b/c", long("a", 40) + "/r", "o/" + long("r", 101), "o/r s", "o/r\n"}
	for _, repo := range badRepos {
		t.Run("repo "+repo, func(t *testing.T) {
			h := newGHHarness(t, true, "https://mm.example.com")
			w := h.connect(repo, ghAPIToken)
			assert.Equal(t, 400, w.Code, w.Body.String())
			assert.Empty(t, h.called())
		})
	}
	for _, tok := range []string{"", "a b", "a\tb", "a\nb", "a\x00b", long("t", 256), " "} {
		t.Run(fmt.Sprintf("token %q", tok), func(t *testing.T) {
			h := newGHHarness(t, true, "https://mm.example.com")
			assert.Equal(t, 400, h.connect("acme/widgets", tok).Code)
			assert.Empty(t, h.called())
		})
	}
	for _, body := range []string{`{`, `{"repo":"a/b","token":"t","x":1}`, `{"repo":"a/b","token":"t"} {}`, ``} {
		t.Run("body "+body, func(t *testing.T) {
			h := newGHHarness(t, true, "https://mm.example.com")
			assert.Equal(t, 400, h.do(http.MethodPut, body).Code)
			assert.Empty(t, h.called())
		})
	}
	t.Run("body too large", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		assert.Equal(t, 413, h.do(http.MethodPut, `{"repo":"a/b","token":"`+long("x", 70<<10)+`"}`).Code)
	})
	t.Run("boundaries accepted", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		w := h.connect(long("a", 39)+"/"+long("r", 100), long("t", 255))
		assert.Equal(t, 200, w.Code, w.Body.String())
	})
	t.Run("dots in repo name", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		assert.Equal(t, 200, h.connect("a/.github", ghAPIToken).Code)
	})
}

func TestGithubAPISiteURL(t *testing.T) {
	for _, site := range []string{"http://mm.example.com", "", "ftp://x", "mm.example.com"} {
		t.Run("site "+site, func(t *testing.T) {
			h := newGHHarness(t, true, site)
			w := h.connect("acme/widgets", ghAPIToken)
			assert.Equal(t, 400, w.Code)
			assert.JSONEq(t, `{"error":"site url must use https"}`, w.Body.String())
			assert.Empty(t, h.called())
		})
	}
}

func TestGithubAPIGitHubErrors(t *testing.T) {
	cases := []struct {
		name       string
		repo, hook int
		want       int
		msg        string
	}{
		{"getRepo 401", 401, 0, 400, "GitHub rejected the token"},
		{"getRepo 404", 404, 0, 400, "repository not found or token has no access"},
		{"getRepo 403", 403, 0, 400, "token lacks Issues or Webhooks permission"},
		{"getRepo 429", 429, 0, 503, "GitHub rate limit, try again later"},
		{"getRepo 500", 500, 0, 502, "GitHub request failed"},
		{"createHook 403", 0, 403, 400, "token lacks Issues or Webhooks permission"},
		{"createHook 404", 0, 404, 400, "repository not found or token has no access"},
		{"createHook 422", 0, 422, 409, "a webhook for this project already exists in the repository"},
		{"createHook 401", 0, 401, 400, "GitHub rejected the token"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newGHHarness(t, true, "https://mm.example.com")
			h.repoStatus, h.hookStatus = c.repo, c.hook
			w := h.connect("acme/widgets", ghAPIToken)
			assert.Equal(t, c.want, w.Code, w.Body.String())
			assert.JSONEq(t, fmt.Sprintf(`{"error":%q}`, c.msg), w.Body.String())
			assert.Empty(t, h.fs.repos)
		})
	}
	t.Run("422 on getRepo is not the webhook message", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		h.repoStatus = 422
		assert.Equal(t, 502, h.connect("acme/widgets", ghAPIToken).Code)
	})
	t.Run("rate limited 403", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		h.gh.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("X-RateLimit-Remaining", "0")
			w.WriteHeader(403)
		})
		w := h.connect("acme/widgets", ghAPIToken)
		assert.Equal(t, 503, w.Code)
	})
	t.Run("unreachable", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		h.gh.Close()
		w := h.connect("acme/widgets", ghAPIToken)
		assert.Equal(t, 502, w.Code)
		assert.JSONEq(t, `{"error":"GitHub is unreachable"}`, w.Body.String())
	})
}

func TestGithubAPIInsertFailureDeletesHook(t *testing.T) {
	t.Run("conflict", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		h.fs.createErr = store.ErrConflict
		w := h.connect("acme/widgets", ghAPIToken)
		assert.Equal(t, 409, w.Code)
		assert.JSONEq(t, `{"error":"repository is connected to another project"}`, w.Body.String())
		assert.Equal(t, []string{"GET /repos/acme/widgets", "POST /repos/acme/widgets/hooks", "DELETE /repos/acme/widgets/hooks/77"}, h.called())
	})
	t.Run("other error", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		h.fs.createErr = errors.New("pq: secret sql")
		w := h.connect("acme/widgets", ghAPIToken)
		assert.Equal(t, 500, w.Code)
		assert.NotContains(t, w.Body.String(), "pq")
		assert.Equal(t, "DELETE /repos/acme/widgets/hooks/77", h.called()[2])
	})
	t.Run("cleanup failure is tolerated", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		h.fs.createErr = store.ErrConflict
		h.delStatus = 500
		assert.Equal(t, 409, h.connect("acme/widgets", ghAPIToken).Code)
	})
}

func TestGithubAPIConflictAcrossProjects(t *testing.T) {
	h := newGHHarness(t, true, "https://mm.example.com")
	h.fs.repos["otherprojectidabcdefghijklmn"] = &store.GithubRepo{ProjectID: "otherprojectidabcdefghijklmn", Owner: "acme", Repo: "widgets"}
	w := h.connect("acme/widgets", ghAPIToken)
	assert.Equal(t, 409, w.Code)
	assert.JSONEq(t, `{"error":"repository is connected to another project"}`, w.Body.String())
	assert.Equal(t, "DELETE /repos/acme/widgets/hooks/77", h.called()[2])
}

func TestGithubAPIDisconnect(t *testing.T) {
	t.Run("not connected", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		w := h.do(http.MethodDelete, "")
		assert.Equal(t, 204, w.Code)
		assert.Empty(t, h.called())
	})
	t.Run("connected", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		h.seedRepo()
		w := h.do(http.MethodDelete, "")
		assert.Equal(t, 204, w.Code)
		assert.Equal(t, []string{"DELETE /repos/acme/widgets/hooks/77"}, h.called())
		assert.Equal(t, "Bearer "+ghAPIToken, h.auths[0])
		assert.Empty(t, h.fs.repos)
	})
	t.Run("deleteHook failure still 204", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		h.seedRepo()
		h.delStatus = 500
		assert.Equal(t, 204, h.do(http.MethodDelete, "").Code)
		assert.Empty(t, h.fs.repos)
	})
	t.Run("undecryptable token still 204", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		h.seedRepo()
		h.fs.repos[projID].TokenEnc = []byte("garbage")
		assert.Equal(t, 204, h.do(http.MethodDelete, "").Code)
		assert.Empty(t, h.called())
		assert.Empty(t, h.fs.repos)
	})
	t.Run("store delete failure", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		h.seedRepo()
		h.fs.deleteEr = errors.New("pq: boom")
		w := h.do(http.MethodDelete, "")
		assert.Equal(t, 500, w.Code)
		assert.JSONEq(t, `{"error":"internal error"}`, w.Body.String())
	})
	t.Run("get failure", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		h.fs.getErr = errors.New("pq: boom")
		assert.Equal(t, 500, h.do(http.MethodDelete, "").Code)
	})
}

func TestGithubAPILockSerialises(t *testing.T) {
	p := &Plugin{}
	unlock := p.ghLock("p1")
	done := make(chan struct{})
	go func() {
		defer close(done)
		p.ghLock("p1")()
	}()
	select {
	case <-done:
		t.Fatal("second lock acquired while the first is held")
	case <-time.After(50 * time.Millisecond):
	}
	p.ghLock("p2")() // another project is independent
	unlock()
	<-done
}
