package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// syncStatuses answers ListStatuses with one status per category.
type syncStatuses struct{ *fakeStore }

func (syncStatuses) ListStatuses(context.Context, string) ([]*store.Status, error) {
	return []*store.Status{
		{ID: "s-open", Category: "started"},
		{ID: "s-done", Category: "completed"},
		{ID: "s-cancel", Category: "canceled"},
	}, nil
}

// syncIssues is a stateful in-memory issueStore.
type syncIssues struct {
	mu    sync.Mutex
	issue *store.Issue
}

func (f *syncIssues) CreateIssue(_ context.Context, i *store.Issue) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	i.ID = issueID
	c := *i
	f.issue = &c
	return nil
}

func (f *syncIssues) GetIssue(context.Context, string) (*store.Issue, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.issue == nil {
		return nil, store.ErrNotFound
	}
	c := *f.issue
	return &c, nil
}

func (f *syncIssues) GetIssueByKey(context.Context, string, string) (*store.Issue, error) {
	return nil, store.ErrNotFound
}

func (f *syncIssues) ListIssues(context.Context, string, store.IssueFilter) ([]*store.Issue, error) {
	return nil, nil
}

func (f *syncIssues) PatchIssue(_ context.Context, _ string, p store.IssuePatch) (*store.Issue, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if p.Title != nil {
		f.issue.Title = *p.Title
	}
	if p.Description != nil {
		f.issue.Description = *p.Description
	}
	if p.StatusID != nil {
		f.issue.StatusID = *p.StatusID
	}
	if p.Priority != nil {
		f.issue.Priority = *p.Priority
	}
	if p.LabelIDs != nil {
		f.issue.LabelIDs = *p.LabelIDs
	}
	f.issue.UpdateAt++
	c := *f.issue
	return &c, nil
}

func (f *syncIssues) DeleteIssue(context.Context, string) error { return nil }

type ghCall struct {
	method, path, auth string
	body               map[string]any
}

// syncGitHub is a GitHub issues fake.
type syncGitHub struct {
	srv *httptest.Server

	mu         sync.Mutex
	calls      []ghCall
	next       int
	issues     map[int]map[string]any
	failStatus int
	retryAfter string
}

func newSyncGitHub(t *testing.T) *syncGitHub {
	g := &syncGitHub{issues: map[int]map[string]any{}}
	g.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		g.mu.Lock()
		defer g.mu.Unlock()
		g.calls = append(g.calls, ghCall{r.Method, r.URL.Path, r.Header.Get("Authorization"), body})
		if g.failStatus != 0 {
			if g.retryAfter != "" {
				w.Header().Set("Retry-After", g.retryAfter)
			}
			w.WriteHeader(g.failStatus)
			return
		}
		var n int
		if r.Method == http.MethodPost {
			g.next++
			n = g.next
			g.issues[n] = map[string]any{}
		} else {
			n, _ = strconv.Atoi(r.URL.Path[strings.LastIndex(r.URL.Path, "/")+1:])
			if g.issues[n] == nil {
				g.issues[n] = map[string]any{}
			}
		}
		for k, v := range body {
			g.issues[n][k] = v
		}
		g.issues[n]["number"] = n
		g.issues[n]["updated_at"] = time.Unix(1800000000+int64(len(g.calls)), 0).UTC().Format(time.RFC3339)
		w.WriteHeader(http.StatusOK)
		_ = json.NewEncoder(w).Encode(g.issues[n])
	}))
	t.Cleanup(g.srv.Close)
	return g
}

func (g *syncGitHub) snapshot() []ghCall {
	g.mu.Lock()
	defer g.mu.Unlock()
	return append([]ghCall(nil), g.calls...)
}

func (g *syncGitHub) fail(status int, retryAfter string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.failStatus, g.retryAfter = status, retryAfter
}

func (g *syncGitHub) field(n int, k string) any {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.issues[n][k]
}

type syncEnv struct {
	*ghHarness
	gh *syncGitHub
	is *syncIssues
}

func newSyncEnv(t *testing.T, connected bool) *syncEnv {
	h := newGHHarness(t, true, "https://mm.example.com")
	e := &syncEnv{ghHarness: h, gh: newSyncGitHub(t), is: &syncIssues{issue: &store.Issue{ID: issueID, ProjectID: projID, Title: "T", Description: "D", StatusID: "s-open"}}}
	h.p.store = syncStatuses{&fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}}
	h.p.issues = e.is
	h.p.githubBase = e.gh.srv.URL
	h.api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	if connected {
		h.seedRepo()
		h.fs.repos[projID].LastError = ""
	}
	return e
}

func (e *syncEnv) link() *store.GithubLink {
	e.fs.mu.Lock()
	defer e.fs.mu.Unlock()
	if l := e.fs.links[issueID]; l != nil {
		c := *l
		return &c
	}
	return nil
}

func (e *syncEnv) repoError() string {
	e.fs.mu.Lock()
	defer e.fs.mu.Unlock()
	return e.fs.repos[projID].LastError
}

func (e *syncEnv) addLink(n int64) {
	e.fs.mu.Lock()
	defer e.fs.mu.Unlock()
	e.fs.links[issueID] = &store.GithubLink{IssueID: issueID, ProjectID: projID, Number: n}
}

func (e *syncEnv) waitCalls(n int) []ghCall {
	require.Eventually(e.t, func() bool { return len(e.gh.snapshot()) >= n }, 3*time.Second, 5*time.Millisecond)
	return e.gh.snapshot()
}

func (e *syncEnv) noCalls() {
	time.Sleep(150 * time.Millisecond)
	assert.Empty(e.t, e.gh.snapshot())
}

func TestGithubSyncCreatePushes(t *testing.T) {
	e := newSyncEnv(t, true)
	e.fs.repos[projID].LastError = "forbidden"
	w := projReq(e.p, http.MethodPost, projIssues, "u1", `{"title":"Hello","description":"World","status_id":"s-open"}`)
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	calls := e.waitCalls(1)
	require.Len(t, calls, 1)
	assert.Equal(t, http.MethodPost, calls[0].method)
	assert.Equal(t, "/repos/acme/widgets/issues", calls[0].path)
	assert.Equal(t, map[string]any{"title": "Hello", "body": "World"}, calls[0].body)
	require.Eventually(t, func() bool { l := e.link(); return l != nil && l.GHUpdatedAt > 0 && e.repoError() == "" }, 3*time.Second, 5*time.Millisecond)
	assert.EqualValues(t, 1, e.link().Number)
	assert.Equal(t, projID, e.link().ProjectID)
	assert.Equal(t, "Bearer "+ghAPIToken, calls[0].auth) // opened from the sealed column
}

func TestGithubSyncCreateClosed(t *testing.T) {
	for status, reason := range map[string]string{"s-done": "completed", "s-cancel": "not_planned"} {
		t.Run(status, func(t *testing.T) {
			e := newSyncEnv(t, true)
			w := projReq(e.p, http.MethodPost, projIssues, "u1", fmt.Sprintf(`{"title":"Hello","status_id":%q}`, status))
			require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
			calls := e.waitCalls(2)
			require.Len(t, calls, 2)
			assert.Equal(t, http.MethodPost, calls[0].method)
			assert.Equal(t, http.MethodPatch, calls[1].method)
			assert.Equal(t, "/repos/acme/widgets/issues/1", calls[1].path)
			assert.Equal(t, map[string]any{"title": "Hello", "body": "", "state": "closed", "state_reason": reason}, calls[1].body)
			require.Eventually(t, func() bool { l := e.link(); return l != nil && l.GHUpdatedAt > 0 }, 3*time.Second, 5*time.Millisecond)
			// The watermark is the final (state) response's updated_at.
			assert.EqualValues(t, (1800000000+2)*1000, e.link().GHUpdatedAt)
		})
	}
}

func TestGithubSyncPatchPushes(t *testing.T) {
	for name, body := range map[string]string{
		"title":       `{"title":"New"}`,
		"description": `{"description":"Newer"}`,
		"status":      `{"status_id":"s-done"}`,
	} {
		t.Run(name, func(t *testing.T) {
			e := newSyncEnv(t, true)
			e.addLink(9)
			w := projReq(e.p, http.MethodPatch, issuePath, "u1", body)
			require.Equal(t, http.StatusOK, w.Code, w.Body.String())
			calls := e.waitCalls(1)
			require.Len(t, calls, 1)
			assert.Equal(t, http.MethodPatch, calls[0].method)
			assert.Equal(t, "/repos/acme/widgets/issues/9", calls[0].path)
			cur, _ := e.is.GetIssue(context.Background(), issueID)
			assert.Equal(t, cur.Title, calls[0].body["title"])
			assert.Equal(t, cur.Description, calls[0].body["body"])
			if name == "status" {
				assert.Equal(t, "closed", calls[0].body["state"])
				assert.Equal(t, "completed", calls[0].body["state_reason"])
			} else {
				assert.Equal(t, "open", calls[0].body["state"])
				assert.NotContains(t, calls[0].body, "state_reason")
			}
		})
	}
}

func TestGithubSyncPatchOtherFieldsNoCall(t *testing.T) {
	e := newSyncEnv(t, true)
	e.addLink(9)
	w := projReq(e.p, http.MethodPatch, issuePath, "u1", `{"priority":2,"label_ids":[]}`)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	e.noCalls()
}

func TestGithubSyncDeleteDropsLink(t *testing.T) {
	e := newSyncEnv(t, true)
	e.addLink(9)
	w := projReq(e.p, http.MethodDelete, issuePath, "u1", "")
	require.Equal(t, http.StatusNoContent, w.Code)
	assert.Nil(t, e.link())
	e.noCalls()
}

func TestGithubSyncUnconnectedNoCall(t *testing.T) {
	e := newSyncEnv(t, false)
	w := projReq(e.p, http.MethodPost, projIssues, "u1", `{"title":"Hello","status_id":"s-open"}`)
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	e.noCalls()
	assert.Nil(t, e.link())
}

func TestGithubSyncNilStoreNoPanic(t *testing.T) {
	e := newSyncEnv(t, true)
	e.p.github = nil
	e.p.ghPushAsync(projID, issueID)
	e.noCalls()
}

func TestGithubSyncErrorCodes(t *testing.T) {
	for status, code := range map[int]string{401: "unauthorized", 403: "forbidden", 404: "not_found"} {
		t.Run(strconv.Itoa(status), func(t *testing.T) {
			e := newSyncEnv(t, true)
			e.addLink(9)
			e.gh.fail(status, "")
			e.p.ghPush(context.Background(), projID, issueID)
			assert.Equal(t, code, e.repoError())
			assert.NotNil(t, e.link())
			assert.Len(t, e.gh.snapshot(), 1)
		})
	}
}

func TestGithubSyncSuccessClearsError(t *testing.T) {
	e := newSyncEnv(t, true)
	e.addLink(9)
	e.fs.repos[projID].LastError = "unauthorized"
	e.p.ghPush(context.Background(), projID, issueID)
	assert.Equal(t, "", e.repoError())
}

func TestGithubSyncGoneDropsLink(t *testing.T) {
	e := newSyncEnv(t, true)
	e.addLink(9)
	e.gh.fail(410, "")
	e.p.ghPush(context.Background(), projID, issueID)
	assert.Nil(t, e.link())
	assert.Equal(t, "", e.repoError())
}

func TestGithubSyncDroppedFailures(t *testing.T) {
	cases := []struct {
		name       string
		status     int
		retryAfter string
	}{
		{"429", 429, ""},
		{"403 retry-after", 403, "30"},
		{"422", 422, ""},
		{"500", 500, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := newSyncEnv(t, true)
			e.addLink(9)
			e.gh.fail(tc.status, tc.retryAfter)
			e.p.ghPush(context.Background(), projID, issueID)
			assert.Equal(t, "", e.repoError())
			assert.NotNil(t, e.link())
			assert.Len(t, e.gh.snapshot(), 1, "no retry")
		})
	}
}

func TestGithubSyncCreateFailureLeavesNoLink(t *testing.T) {
	e := newSyncEnv(t, true)
	e.gh.fail(500, "")
	e.p.ghPush(context.Background(), projID, issueID)
	assert.Nil(t, e.link())
}

func TestGithubSyncGoneIssueNoCall(t *testing.T) {
	e := newSyncEnv(t, true)
	e.is.mu.Lock()
	e.is.issue.DeleteAt = 5
	e.is.mu.Unlock()
	e.p.ghPush(context.Background(), projID, issueID)
	e.noCalls()
	e.is.mu.Lock()
	e.is.issue = nil
	e.is.mu.Unlock()
	e.p.ghPush(context.Background(), projID, issueID)
	e.noCalls()
}

func TestGithubSyncTwoFastPatches(t *testing.T) {
	e := newSyncEnv(t, true)
	e.addLink(9)
	for _, title := range []string{"first", "second"} {
		w := projReq(e.p, http.MethodPatch, issuePath, "u1", fmt.Sprintf(`{"title":%q}`, title))
		require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	}
	require.Eventually(t, func() bool { return e.gh.field(9, "title") == "second" }, 3*time.Second, 5*time.Millisecond)
	time.Sleep(100 * time.Millisecond)
	assert.Equal(t, "second", e.gh.field(9, "title"))
}

func TestGithubSyncLogsNeverHoldToken(t *testing.T) {
	e := newSyncEnv(t, true)
	e.addLink(9)
	e.gh.fail(401, "")
	e.p.ghPush(context.Background(), projID, issueID)
	e.mu.Lock()
	defer e.mu.Unlock()
	require.NotEmpty(t, e.logs)
	for _, l := range e.logs {
		assert.NotContains(t, l, ghAPIToken)
		assert.NotContains(t, l, "Bearer")
	}
}
