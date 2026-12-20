package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// Edge cases for the GitHub connect API (H13b.6, plan §3.5). They reuse the
// fakes in api_github_test.go: newGHHarness, fakeGithubStore, ghAPIToken.

const gaeProj2 = "zyxwvutsrqponmlkjihgfedcba"

// gaePerm registers the two team permission answers for one extra user.
func gaePerm(h *ghHarness, user string, view, manage bool) {
	h.api.On("HasPermissionToTeam", user, teamID, model.PermissionViewTeam).Return(view).Maybe()
	h.api.On("HasPermissionToTeam", user, teamID, model.PermissionManageTeam).Return(manage).Maybe()
}

// gaeReq sends one request as user and checks the body never holds the token.
func gaeReq(h *ghHarness, method, path, user, body string) *httptest.ResponseRecorder {
	w := projReq(h.p, method, path, user, body)
	assert.NotContains(h.t, w.Body.String(), ghAPIToken, "response leaks the token")
	return w
}

func gaeBody(repo, token string) string {
	b, _ := json.Marshal(map[string]string{"repo": repo, "token": token})
	return string(b)
}

// gaeLogMore captures log calls with 6 to 9 arguments too (newGHHarness covers 1-5).
func gaeLogMore(h *ghHarness) {
	for n := 6; n <= 9; n++ {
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
}

func gaeManageAsked(h *ghHarness, user string) bool {
	for _, c := range h.api.Calls {
		if c.Method == "HasPermissionToTeam" && c.Arguments.Get(0) == user && c.Arguments.Get(2) == model.PermissionManageTeam {
			return true
		}
	}
	return false
}

// AC §3.5 Auth column: GET member, PUT/DELETE team admin. isTeamAdmin asks only
// HasPermissionToTeam(manage_team). The server grants that to a system admin on
// every team (system scope), so a system admin who is not a team admin is
// modelled as view=true, manage=true and passes.
func TestGithubAPIEdgeAuthMatrix(t *testing.T) {
	type who struct {
		user         string
		view, manage bool
		get, put     int
		del          int
		canManage    bool
	}
	matrix := []who{
		{"nonmember000000000000000000", false, false, 403, 403, 403, false},
		{"member000000000000000000000", true, false, 200, 403, 403, false},
		{"teamadmin000000000000000000", true, true, 200, 200, 204, true},
		{"sysadmin0000000000000000000", true, true, 200, 200, 204, true},
	}
	for _, m := range matrix {
		t.Run(m.user, func(t *testing.T) {
			h := newGHHarness(t, false, "https://mm.example.com")
			gaePerm(h, m.user, m.view, m.manage)

			w := gaeReq(h, http.MethodGet, ghPath, m.user, "")
			require.Equal(t, m.get, w.Code, w.Body.String())
			if m.get == 200 {
				var out map[string]any
				require.NoError(t, json.Unmarshal(w.Body.Bytes(), &out))
				assert.Equal(t, m.canManage, out["can_manage"])
			} else {
				assert.JSONEq(t, `{"error":"forbidden"}`, w.Body.String())
				assert.False(t, gaeManageAsked(h, m.user), "a non-member must be refused before the admin check")
			}

			w = gaeReq(h, http.MethodPut, ghPath, m.user, gaeBody("acme/widgets", ghAPIToken))
			require.Equal(t, m.put, w.Code, w.Body.String())
			if m.put == 403 {
				assert.Empty(t, h.called(), "refused PUT must not reach GitHub")
				assert.Empty(t, h.fs.repos)
				h.seedRepo()
			}

			w = gaeReq(h, http.MethodDelete, ghPath, m.user, "")
			require.Equal(t, m.del, w.Code, w.Body.String())
			if m.del == 403 {
				assert.Contains(t, h.fs.repos, projID, "refused DELETE keeps the row")
				assert.Empty(t, h.called())
			} else {
				assert.Empty(t, h.fs.repos)
			}
		})
	}
}

// PUT order: projectAccess -> isTeamAdmin -> decode. A member with a broken
// body gets 403, not 400; a non-member gets 403 even with a broken body.
func TestGithubAPIEdgeAuthBeforeDecode(t *testing.T) {
	h := newGHHarness(t, false, "https://mm.example.com")
	gaePerm(h, "nonmember000000000000000000", false, false)
	for _, body := range []string{`{`, `not json`, gaeBody("-bad", " ")} {
		assert.Equal(t, 403, gaeReq(h, http.MethodPut, ghPath, "u1", body).Code)
		assert.Equal(t, 403, gaeReq(h, http.MethodPut, ghPath, "nonmember000000000000000000", body).Code)
	}
	assert.Empty(t, h.called())
}

func TestGithubAPIEdgeUnknownProject(t *testing.T) {
	h := newGHHarness(t, true, "https://mm.example.com")
	h.p.store = &fakeStore{getErr: store.ErrNotFound}
	for _, m := range []string{http.MethodGet, http.MethodPut, http.MethodDelete} {
		assert.Equal(t, 404, gaeReq(h, m, ghPath, "u1", gaeBody("acme/widgets", ghAPIToken)).Code, m)
	}
	assert.Equal(t, 400, gaeReq(h, http.MethodGet, "/api/v1/projects/short/github", "u1", "").Code)
	assert.Empty(t, h.called())
}

func TestGithubAPIEdgeRepoBoundaries(t *testing.T) {
	r := strings.Repeat
	cases := []struct {
		repo string
		ok   bool
	}{
		{r("a", 39) + "/w", true},
		{r("a", 40) + "/w", false},
		{"a/" + r("n", 100), true},
		{"a/" + r("n", 101), false},
		{"a/.", false},
		{"a/..", false},
		{"a/...", true}, // only "." and ".." are refused
		{"a/.x", true},
		{"./a", false},
		{"../a", false},
		{"-a/b", false},
		{"a-/b", true}, // regex allows a trailing hyphen; GitHub answers 404
		{"a/-b", true},
		{"a", false},
		{"a/b/c", false},
		{"a//b", false},
		{"a/b/", false},
		{" a/b", false},
		{"a/b ", false},
		{"\u00e4/b", false},
		{"a/\u00fc", false},
		{"\uff41/b", false},          // fullwidth a
		{"\u0430cme/widgets", false}, // Cyrillic a homoglyph
		{"a/b\u200b", false},         // zero-width space
		{"a/%2e%2e", false},
		{"a/b\x00", false},
	}
	for _, c := range cases {
		t.Run(fmt.Sprintf("%q", c.repo), func(t *testing.T) {
			h := newGHHarness(t, true, "https://mm.example.com")
			w := h.connect(c.repo, ghAPIToken)
			if c.ok {
				assert.Equal(t, 200, w.Code, w.Body.String())
				require.NotEmpty(t, h.called())
				owner, name, _ := strings.Cut(c.repo, "/")
				assert.Equal(t, "GET "+repoPath(owner, name), h.called()[0])
				return
			}
			assert.Equal(t, 400, w.Code, w.Body.String())
			assert.JSONEq(t, `{"error":"repo must look like owner/name"}`, w.Body.String())
			assert.Empty(t, h.called())
		})
	}
}

// Token limits count bytes (len), not runes.
func TestGithubAPIEdgeTokenBoundaries(t *testing.T) {
	r := strings.Repeat
	cases := []struct {
		name, tok string
		ok        bool
	}{
		{"255 bytes", r("t", 255), true},
		{"256 bytes", r("t", 256), false},
		{"1 byte", "t", true},
		{"127 two-byte runes = 254 bytes", r("\u00e9", 127), true},
		{"128 two-byte runes = 256 bytes", r("\u00e9", 128), false},
		{"leading space", " " + ghAPIToken, false},
		{"trailing newline", ghAPIToken + "\n", false},
		{"carriage return", "a\rb", false},
		{"tab only", "\t", false},
		{"nbsp", "a\u00a0b", false},
		{"line separator", "a\u2028b", false},
		{"DEL", "a\x7fb", false},
		{"escape", "a\x1bb", false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newGHHarness(t, true, "https://mm.example.com")
			w := h.connect("acme/widgets", c.tok)
			if c.ok {
				assert.Equal(t, 200, w.Code, w.Body.String())
				return
			}
			assert.Equal(t, 400, w.Code, w.Body.String())
			assert.JSONEq(t, `{"error":"invalid token"}`, w.Body.String())
			assert.Empty(t, h.called())
		})
	}
}

func TestGithubAPIEdgeStrictDecoder(t *testing.T) {
	cases := []struct {
		name, body string
		want       int
	}{
		{"unknown field", `{"repo":"acme/widgets","token":"` + ghAPIToken + `","hook":1}`, 400},
		{"nested unknown", `{"repo":"acme/widgets","token":"` + ghAPIToken + `","x":{}}`, 400},
		{"trailing object", gaeBody("acme/widgets", ghAPIToken) + `{}`, 400},
		{"trailing garbage", gaeBody("acme/widgets", ghAPIToken) + `x`, 400},
		{"trailing null", gaeBody("acme/widgets", ghAPIToken) + ` null`, 400},
		{"array", `[]`, 400},
		{"wrong type", `{"repo":1,"token":"t"}`, 400},
		{"null decodes to empty repo", `null`, 400},
		{"trailing whitespace ok", gaeBody("acme/widgets", ghAPIToken) + " \n\t", 200},
		// encoding/json matches keys case-insensitively and keeps the last
		// duplicate; DisallowUnknownFields does not reject either.
		{"case-insensitive keys accepted", `{"REPO":"acme/widgets","Token":"` + ghAPIToken + `"}`, 200},
		{"duplicate key last wins", `{"repo":"-bad","repo":"acme/widgets","token":"` + ghAPIToken + `"}`, 200},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			h := newGHHarness(t, true, "https://mm.example.com")
			w := h.do(http.MethodPut, c.body)
			assert.Equal(t, c.want, w.Code, w.Body.String())
			if c.want != 200 {
				assert.Empty(t, h.called())
				assert.Empty(t, h.fs.repos)
			}
		})
	}
}

// The body limit is 64 KiB: exactly 65536 bytes decodes, 65537 is 413.
func TestGithubAPIEdgeBodyLimit(t *testing.T) {
	base := gaeBody("acme/widgets", ghAPIToken)
	exact := base + strings.Repeat(" ", 64<<10-len(base))
	require.Len(t, exact, 64<<10)
	h := newGHHarness(t, true, "https://mm.example.com")
	assert.Equal(t, 200, h.do(http.MethodPut, exact).Code)

	h = newGHHarness(t, true, "https://mm.example.com")
	assert.Equal(t, 413, h.do(http.MethodPut, exact+" ").Code)
	assert.Empty(t, h.called())
}

// gaeGate makes the fake GitHub hold every GET /repos request until released,
// and reports each arrival on arrived.
func gaeGate(h *ghHarness) (arrived chan string, release func()) {
	orig := h.gh.Config.Handler
	arrived = make(chan string, 8)
	gate := make(chan struct{})
	var once sync.Once
	h.gh.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			arrived <- r.URL.Path
			<-gate
		}
		orig.ServeHTTP(w, r)
	})
	return arrived, func() { once.Do(func() { close(gate) }) }
}

// Two connects to the same project race: ghLock serialises them, the second
// sees the row and answers 409 without any GitHub call, so the loser never
// creates a hook and nothing needs deleting.
func TestGithubAPIEdgeConcurrentSameProject(t *testing.T) {
	h := newGHHarness(t, true, "https://mm.example.com")
	arrived, release := gaeGate(h)
	defer release()

	codes := make([]int, 2)
	bodies := make([]string, 2)
	var wg sync.WaitGroup
	start := func(i int) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			w := h.connect("acme/widgets", ghAPIToken)
			codes[i], bodies[i] = w.Code, w.Body.String()
		}()
	}
	start(0)
	select {
	case <-arrived:
	case <-time.After(5 * time.Second):
		t.Fatal("first connect never reached GitHub")
	}
	start(1)
	select {
	case p := <-arrived:
		t.Fatalf("second connect reached GitHub (%s) while the first held the lock", p)
	case <-time.After(100 * time.Millisecond):
	}
	release()
	wg.Wait()

	got := append([]int(nil), codes...)
	sort.Ints(got)
	assert.Equal(t, []int{200, 409}, got)
	for i := range codes {
		if codes[i] == 409 {
			assert.JSONEq(t, `{"error":"project is already connected"}`, bodies[i])
		}
	}
	assert.Equal(t, []string{"GET /repos/acme/widgets", "POST /repos/acme/widgets/hooks"}, h.called())
	assert.Len(t, h.fs.repos, 1)
}

// gaeFoldStore models the unique index on (lower(owner), lower(repo)).
type gaeFoldStore struct{ *fakeGithubStore }

func (f gaeFoldStore) CreateGithubRepo(ctx context.Context, r *store.GithubRepo) error {
	f.mu.Lock()
	for _, o := range f.repos {
		if strings.EqualFold(o.Owner, r.Owner) && strings.EqualFold(o.Repo, r.Repo) {
			f.mu.Unlock()
			return store.ErrConflict
		}
	}
	f.mu.Unlock()
	return f.fakeGithubStore.CreateGithubRepo(ctx, r)
}

// echoFullName makes the fake GitHub return the requested owner/name as the
// canonical full_name, so case is not folded before the store sees it.
func gaeEchoFullName(h *ghHarness) {
	orig := h.gh.Config.Handler
	h.gh.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			h.mu.Lock()
			h.calls = append(h.calls, r.Method+" "+r.URL.Path)
			h.auths = append(h.auths, r.Header.Get("Authorization"))
			h.mu.Unlock()
			full := strings.TrimPrefix(r.URL.Path, "/repos/")
			_, _ = fmt.Fprintf(w, `{"full_name":%q}`, full)
			return
		}
		orig.ServeHTTP(w, r)
	})
}

func TestGithubAPIEdgeSameRepoTwoProjectsCaseInsensitive(t *testing.T) {
	h := newGHHarness(t, true, "https://mm.example.com")
	h.p.github = gaeFoldStore{h.fs}
	gaeEchoFullName(h)
	path2 := "/api/v1/projects/" + gaeProj2 + "/github"

	w := h.connect("acme/widgets", ghAPIToken)
	require.Equal(t, 200, w.Code, w.Body.String())
	w = gaeReq(h, http.MethodPut, path2, "u1", gaeBody("ACME/Widgets", ghAPIToken))
	assert.Equal(t, 409, w.Code, w.Body.String())
	assert.JSONEq(t, `{"error":"repository is connected to another project"}`, w.Body.String())
	calls := h.called()
	require.Len(t, calls, 5)
	assert.Equal(t, "DELETE /repos/ACME/Widgets/hooks/77", calls[4], "the loser's hook is deleted")
	assert.Contains(t, h.fs.repos, projID)
	assert.NotContains(t, h.fs.repos, gaeProj2)
}

// Different projects take different locks, so both connects reach GitHub at
// once; the store's unique index picks the winner and the loser's hook goes.
func TestGithubAPIEdgeConcurrentSameRepoTwoProjects(t *testing.T) {
	h := newGHHarness(t, true, "https://mm.example.com")
	arrived, release := gaeGate(h)
	defer release()
	paths := []string{ghPath, "/api/v1/projects/" + gaeProj2 + "/github"}
	codes := make([]int, 2)
	var wg sync.WaitGroup
	for i := range paths {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			codes[i] = gaeReq(h, http.MethodPut, paths[i], "u1", gaeBody("acme/widgets", ghAPIToken)).Code
		}(i)
	}
	for range paths {
		select {
		case <-arrived:
		case <-time.After(5 * time.Second):
			t.Fatal("both projects must reach GitHub concurrently")
		}
	}
	release()
	wg.Wait()
	got := append([]int(nil), codes...)
	sort.Ints(got)
	assert.Equal(t, []int{200, 409}, got)
	assert.Len(t, h.fs.repos, 1)
	dels := 0
	for _, c := range h.called() {
		if c == "DELETE /repos/acme/widgets/hooks/77" {
			dels++
		}
	}
	assert.Equal(t, 1, dels, "exactly the loser's hook is deleted")
}

func TestGithubAPIEdgeTransport(t *testing.T) {
	t.Run("connection dropped on getRepo is 502", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		h.gh.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			c, _, err := w.(http.Hijacker).Hijack()
			if err == nil {
				_ = c.Close()
			}
		})
		w := h.connect("acme/widgets", ghAPIToken)
		assert.Equal(t, 502, w.Code)
		assert.JSONEq(t, `{"error":"GitHub is unreachable"}`, w.Body.String())
		assert.Empty(t, h.fs.repos)
	})
	t.Run("connection dropped on createHook is 502 and no cleanup", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		orig := h.gh.Config.Handler
		h.gh.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method == http.MethodPost {
				h.mu.Lock()
				h.calls = append(h.calls, "POST dropped")
				h.mu.Unlock()
				c, _, err := w.(http.Hijacker).Hijack()
				if err == nil {
					_ = c.Close()
				}
				return
			}
			orig.ServeHTTP(w, r)
		})
		w := h.connect("acme/widgets", ghAPIToken)
		assert.Equal(t, 502, w.Code)
		assert.Equal(t, []string{"GET /repos/acme/widgets", "POST dropped"}, h.called())
		assert.Empty(t, h.fs.repos)
	})
	t.Run("non-JSON 200 is 502", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		h.gh.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte("<html>"))
		})
		assert.Equal(t, 502, h.connect("acme/widgets", ghAPIToken).Code)
	})
	t.Run("GitHub error body echoing the token stays out of response and logs", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		h.gh.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(401)
			_, _ = w.Write([]byte(`{"message":"Bad credentials ` + ghAPIToken + `"}`))
		})
		w := h.connect("acme/widgets", ghAPIToken)
		assert.Equal(t, 400, w.Code)
		h.mu.Lock()
		defer h.mu.Unlock()
		require.NotEmpty(t, h.logs, "the failure is logged")
	})
}

// Every log line produced along the failure paths of connect and disconnect
// is free of the token (the harness cleanup asserts it; this drives the paths).
func TestGithubAPIEdgeNoTokenInLogsAnyPath(t *testing.T) {
	paths := map[string]func(h *ghHarness){
		"getRepo 500":        func(h *ghHarness) { h.repoStatus = 500 },
		"createHook 422":     func(h *ghHarness) { h.hookStatus = 422 },
		"insert conflict":    func(h *ghHarness) { h.fs.createErr = store.ErrConflict; h.delStatus = 500 },
		"insert store error": func(h *ghHarness) { h.fs.createErr = fmt.Errorf("pq: %s", "x") },
	}
	for name, set := range paths {
		t.Run(name, func(t *testing.T) {
			h := newGHHarness(t, true, "https://mm.example.com")
			gaeLogMore(h)
			set(h)
			w := h.connect("acme/widgets", ghAPIToken)
			assert.NotEqual(t, 200, w.Code)
			h.mu.Lock()
			logs := append([]string(nil), h.logs...)
			h.mu.Unlock()
			assert.NotEmpty(t, logs)
			for _, l := range logs {
				assert.NotContains(t, l, ghAPIToken)
				assert.NotContains(t, l, "Bearer")
			}
		})
	}
	t.Run("disconnect hook failure", func(t *testing.T) {
		h := newGHHarness(t, true, "https://mm.example.com")
		gaeLogMore(h)
		h.seedRepo()
		h.delStatus = 500
		assert.Equal(t, 204, h.do(http.MethodDelete, "").Code)
		h.mu.Lock()
		defer h.mu.Unlock()
		require.NotEmpty(t, h.logs)
		for _, l := range h.logs {
			assert.NotContains(t, l, ghAPIToken)
		}
	})
}

// GET never exposes the stored secret, token or hook id, and the success body
// of PUT has exactly the four status fields.
func TestGithubAPIEdgeBodiesCarryNoSecrets(t *testing.T) {
	h := newGHHarness(t, true, "https://mm.example.com")
	w := h.connect("acme/widgets", ghAPIToken)
	require.Equal(t, 200, w.Code)
	var out map[string]any
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &out))
	assert.ElementsMatch(t, []string{"connected", "repo", "can_manage", "last_error"}, gaeKeys(out))
	secret, _ := h.hookBody["config"].(map[string]any)["secret"].(string)
	require.NotEmpty(t, secret)
	assert.NotContains(t, w.Body.String(), secret)

	w = h.do(http.MethodGet, "")
	require.Equal(t, 200, w.Code)
	out = map[string]any{}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &out))
	assert.ElementsMatch(t, []string{"connected", "repo", "can_manage", "last_error"}, gaeKeys(out))
	assert.NotContains(t, w.Body.String(), secret)
	assert.NotContains(t, w.Body.String(), "77")
}

func gaeKeys(m map[string]any) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	return out
}

// Each connect generates a fresh webhook secret.
func TestGithubAPIEdgeSecretFreshPerConnect(t *testing.T) {
	h := newGHHarness(t, true, "https://mm.example.com")
	require.Equal(t, 200, h.connect("acme/widgets", ghAPIToken).Code)
	first := h.hookBody["config"].(map[string]any)["secret"].(string)
	require.Equal(t, 204, h.do(http.MethodDelete, "").Code)
	require.Equal(t, 200, h.connect("acme/widgets", ghAPIToken).Code)
	second := h.hookBody["config"].(map[string]any)["secret"].(string)
	assert.NotEqual(t, first, second)
	assert.Regexp(t, `^[0-9a-f]{64}$`, second)
}
