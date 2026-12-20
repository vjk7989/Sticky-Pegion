package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// recGHStore records the githubStore writes the outbound sync makes.
type recGHStore struct {
	*fakeGithubStore
	mu       sync.Mutex
	repoGets int
	setErr   []string
	setTS    []int64
	delLinks int
	delErr   error
}

func (r *recGHStore) GetGithubRepo(ctx context.Context, id string) (*store.GithubRepo, error) {
	r.mu.Lock()
	r.repoGets++
	r.mu.Unlock()
	return r.fakeGithubStore.GetGithubRepo(ctx, id)
}

func (r *recGHStore) SetGithubRepoError(ctx context.Context, id, code string) error {
	r.mu.Lock()
	r.setErr = append(r.setErr, code)
	r.mu.Unlock()
	return r.fakeGithubStore.SetGithubRepoError(ctx, id, code)
}

func (r *recGHStore) SetGithubLinkUpdatedAt(ctx context.Context, issueID string, ts int64) error {
	r.mu.Lock()
	r.setTS = append(r.setTS, ts)
	r.mu.Unlock()
	return r.fakeGithubStore.SetGithubLinkUpdatedAt(ctx, issueID, ts)
}

func (r *recGHStore) DeleteGithubLink(ctx context.Context, issueID string) error {
	r.mu.Lock()
	r.delLinks++
	err := r.delErr
	r.mu.Unlock()
	if err != nil {
		return err
	}
	return r.fakeGithubStore.DeleteGithubLink(ctx, issueID)
}

func (r *recGHStore) snap() (gets int, setErr []string, setTS []int64, dels int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.repoGets, append([]string(nil), r.setErr...), append([]int64(nil), r.setTS...), r.delLinks
}

func withRec(e *syncEnv) *recGHStore {
	r := &recGHStore{fakeGithubStore: e.fs}
	e.p.github = r
	return r
}

// scriptGH fronts the syncGitHub fake: f may answer call n itself (return
// true); otherwise the call goes to the fake. It returns a call counter.
func scriptGH(t *testing.T, e *syncEnv, f func(n int, w http.ResponseWriter, r *http.Request) bool) func() int {
	var mu sync.Mutex
	n := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		n++
		k := n
		mu.Unlock()
		if f != nil && f(k, w, r) {
			return
		}
		e.gh.srv.Config.Handler.ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)
	e.p.githubBase = srv.URL
	return func() int {
		mu.Lock()
		defer mu.Unlock()
		return n
	}
}

func (e *syncEnv) setLink(n, ghUpdated int64) {
	e.fs.mu.Lock()
	defer e.fs.mu.Unlock()
	e.fs.links[issueID] = &store.GithubLink{IssueID: issueID, ProjectID: projID, Number: n, GHUpdatedAt: ghUpdated}
}

func (e *syncEnv) setLastError(code string) {
	e.fs.mu.Lock()
	defer e.fs.mu.Unlock()
	e.fs.repos[projID].LastError = code
}

func (e *syncEnv) logsCopy() []string {
	e.mu.Lock()
	defer e.mu.Unlock()
	return append([]string(nil), e.logs...)
}

// edgeStatuses has two open-category statuses so a same-category move exists.
type edgeStatuses struct{ *fakeStore }

func (edgeStatuses) ListStatuses(context.Context, string) ([]*store.Status, error) {
	return []*store.Status{
		{ID: "s-todo", Category: "unstarted"},
		{ID: "s-open", Category: "started"},
		{ID: "s-done", Category: "completed"},
	}, nil
}

// countIssues counts CreateIssue calls (inbound creates).
type countIssues struct {
	*syncIssues
	mu      sync.Mutex
	creates int
}

func (c *countIssues) CreateIssue(ctx context.Context, i *store.Issue) error {
	c.mu.Lock()
	c.creates++
	c.mu.Unlock()
	return c.syncIssues.CreateIssue(ctx, i)
}

func TestGithubSyncEdgeIssueState(t *testing.T) {
	for cat, want := range map[string][2]string{
		"completed": {"closed", "completed"},
		"canceled":  {"closed", "not_planned"},
		"started":   {"open", ""},
		"unstarted": {"open", ""},
		"backlog":   {"open", ""},
		"triage":    {"open", ""},
		"":          {"open", ""},
		"Completed": {"open", ""}, // categories are lower-case; no fuzzy match
	} {
		s, r := ghIssueState(cat)
		assert.Equal(t, want, [2]string{s, r}, cat)
	}
}

func TestGithubSyncEdgeMillis(t *testing.T) {
	base := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC).UnixMilli()
	for in, want := range map[string]int64{
		"2026-01-02T03:04:05Z":          base,
		"2026-01-02T03:04:05.123Z":      base + 123,
		"2026-01-02T03:04:05.999999Z":   base + 999,
		"2026-01-02T08:34:05+05:30":     base,
		"2026-01-01T22:04:05-05:00":     base,
		"2026-01-02T03:04:05.5+00:00":   base + 500,
		"":                              0,
		"garbage":                       0,
		"2026-01-02 03:04:05":           0,
		"2026-01-02":                    0,
		"1767323045":                    0,
		"2026-01-02T03:04:05":           0, // no zone
		" 2026-01-02T03:04:05Z":         0,
		"1970-01-01T00:00:00Z":          0,
		"1970-01-01T00:00:00.001Z":      1,
		"2026-13-02T03:04:05Z":          0,
		"2026-01-02T03:04:05.123+01:00": base + 123 - 3600*1000,
	} {
		assert.Equal(t, want, ghMillis(in), "%q", in)
	}
}

// A patch landing after the push started but before it got the lock is what
// gets sent: the issue is re-read under ghLock.
func TestGithubSyncEdgeSnapshotReadUnderLock(t *testing.T) {
	e := newSyncEnv(t, true)
	e.addLink(9)
	unlock := e.p.ghLock(projID)
	e.p.ghPushAsync(projID, issueID)
	time.Sleep(150 * time.Millisecond)
	assert.Empty(t, e.gh.snapshot(), "push must wait for the project lock")
	e.is.mu.Lock()
	e.is.issue.Title, e.is.issue.Description, e.is.issue.StatusID = "late", "late body", "s-done"
	e.is.mu.Unlock()
	unlock()
	calls := e.waitCalls(1)
	require.Len(t, calls, 1)
	assert.Equal(t, map[string]any{"title": "late", "body": "late body", "state": "closed", "state_reason": "completed"}, calls[0].body)
}

func TestGithubSyncEdgeCreateClosedLinkBeforeClose(t *testing.T) {
	e := newSyncEnv(t, true)
	e.is.issue.StatusID = "s-done"
	var linkedAtClose *store.GithubLink
	count := scriptGH(t, e, func(n int, _ http.ResponseWriter, r *http.Request) bool {
		if n == 2 && r.Method == http.MethodPatch {
			linkedAtClose = e.link()
		}
		return false
	})
	e.p.ghPush(context.Background(), projID, issueID)
	require.Equal(t, 2, count())
	require.NotNil(t, linkedAtClose, "link must be stored before the closing update")
	assert.EqualValues(t, 1, linkedAtClose.Number)
	assert.EqualValues(t, (1800000000+1)*1000, linkedAtClose.GHUpdatedAt, "link carries the create watermark")
	assert.EqualValues(t, (1800000000+2)*1000, e.link().GHUpdatedAt)
}

func TestGithubSyncEdgeCreateClosedUpdateFailsKeepsLink(t *testing.T) {
	for _, status := range []int{500, 422, 429, 401, 404} {
		t.Run(strconv.Itoa(status), func(t *testing.T) {
			e := newSyncEnv(t, true)
			e.is.issue.StatusID = "s-cancel"
			count := scriptGH(t, e, func(n int, w http.ResponseWriter, _ *http.Request) bool {
				if n == 2 {
					w.WriteHeader(status)
					return true
				}
				return false
			})
			e.p.ghPush(context.Background(), projID, issueID)
			require.Equal(t, 2, count())
			l := e.link()
			require.NotNil(t, l, "a failed closing update must not drop the new link")
			assert.EqualValues(t, 1, l.Number)

			// The next push updates #1; it never creates a duplicate.
			e.p.ghPush(context.Background(), projID, issueID)
			calls := e.gh.snapshot()
			require.Len(t, calls, 2) // create (through the fake) + the retry PATCH
			assert.Equal(t, http.MethodPost, calls[0].method)
			assert.Equal(t, http.MethodPatch, calls[1].method)
			assert.Equal(t, "/repos/acme/widgets/issues/1", calls[1].path)
			assert.Equal(t, "closed", calls[1].body["state"])
			assert.Equal(t, "not_planned", calls[1].body["state_reason"])
		})
	}
}

func TestGithubSyncEdgeUpdate404Vs410(t *testing.T) {
	t.Run("404 keeps link, records not_found", func(t *testing.T) {
		e := newSyncEnv(t, true)
		rec := withRec(e)
		e.setLink(9, 42)
		e.gh.fail(404, "")
		e.p.ghPush(context.Background(), projID, issueID)
		_, setErr, setTS, dels := rec.snap()
		assert.Equal(t, []string{"not_found"}, setErr)
		assert.Zero(t, dels)
		assert.Empty(t, setTS)
		require.NotNil(t, e.link())
		assert.EqualValues(t, 42, e.link().GHUpdatedAt)
		assert.Len(t, e.gh.snapshot(), 1)
	})
	t.Run("410 unlinks, leaves last_error", func(t *testing.T) {
		e := newSyncEnv(t, true)
		rec := withRec(e)
		e.setLink(9, 42)
		e.setLastError("unauthorized")
		e.gh.fail(410, "")
		e.p.ghPush(context.Background(), projID, issueID)
		_, setErr, setTS, dels := rec.snap()
		assert.Empty(t, setErr, "410 is not a connection error and is not a success")
		assert.Equal(t, 1, dels)
		assert.Empty(t, setTS)
		assert.Nil(t, e.link())
		assert.Equal(t, "unauthorized", e.repoError())
		assert.Len(t, e.gh.snapshot(), 1)
	})
	t.Run("404 on create records not_found, no link", func(t *testing.T) {
		e := newSyncEnv(t, true)
		e.gh.fail(404, "")
		e.p.ghPush(context.Background(), projID, issueID)
		assert.Equal(t, "not_found", e.repoError())
		assert.Nil(t, e.link())
		assert.Len(t, e.gh.snapshot(), 1)
	})
}

func TestGithubSyncEdgeLastErrorClearing(t *testing.T) {
	t.Run("success with no error writes nothing", func(t *testing.T) {
		e := newSyncEnv(t, true)
		rec := withRec(e)
		e.addLink(9)
		e.p.ghPush(context.Background(), projID, issueID)
		_, setErr, _, _ := rec.snap()
		assert.Empty(t, setErr, "last_error is cleared only when set")
		assert.Len(t, e.gh.snapshot(), 1)
	})
	t.Run("success on create clears not_found", func(t *testing.T) {
		e := newSyncEnv(t, true)
		rec := withRec(e)
		e.setLastError("not_found")
		e.p.ghPush(context.Background(), projID, issueID)
		_, setErr, _, _ := rec.snap()
		assert.Equal(t, []string{""}, setErr)
		assert.Equal(t, "", e.repoError())
	})
	for _, status := range []int{422, 500, 502, 503} {
		t.Run(fmt.Sprintf("failure %d keeps error", status), func(t *testing.T) {
			e := newSyncEnv(t, true)
			rec := withRec(e)
			e.setLink(9, 42)
			e.setLastError("unauthorized")
			e.gh.fail(status, "")
			e.p.ghPush(context.Background(), projID, issueID)
			_, setErr, setTS, dels := rec.snap()
			assert.Empty(t, setErr)
			assert.Empty(t, setTS)
			assert.Zero(t, dels)
			assert.Equal(t, "unauthorized", e.repoError())
			assert.EqualValues(t, 42, e.link().GHUpdatedAt)
			assert.Len(t, e.gh.snapshot(), 1, "no retry")
		})
	}
	t.Run("network failure keeps error", func(t *testing.T) {
		e := newSyncEnv(t, true)
		rec := withRec(e)
		e.addLink(9)
		e.setLastError("forbidden")
		dead := httptest.NewServer(http.NotFoundHandler())
		dead.Close()
		e.p.githubBase = dead.URL
		e.p.ghPush(context.Background(), projID, issueID)
		_, setErr, setTS, _ := rec.snap()
		assert.Empty(t, setErr)
		assert.Empty(t, setTS)
		assert.Equal(t, "forbidden", e.repoError())
	})
}

func TestGithubSyncEdgeRateLimited(t *testing.T) {
	type tc struct {
		name   string
		status int
		hdr    map[string]string
	}
	limited := []tc{
		{"429", 429, nil},
		{"429 retry-after", 429, map[string]string{"Retry-After": "60"}},
		{"403 retry-after", 403, map[string]string{"Retry-After": "1"}},
		{"403 remaining 0", 403, map[string]string{"X-RateLimit-Remaining": "0"}},
	}
	for _, linked := range []bool{true, false} {
		for _, c := range limited {
			t.Run(fmt.Sprintf("%s linked=%v", c.name, linked), func(t *testing.T) {
				e := newSyncEnv(t, true)
				rec := withRec(e)
				if linked {
					e.setLink(9, 42)
				}
				e.setLastError("unauthorized")
				count := scriptGH(t, e, func(_ int, w http.ResponseWriter, _ *http.Request) bool {
					for k, v := range c.hdr {
						w.Header().Set(k, v)
					}
					w.WriteHeader(c.status)
					return true
				})
				e.p.ghPush(context.Background(), projID, issueID)
				assert.Equal(t, 1, count(), "exactly one call, no retry")
				_, setErr, setTS, dels := rec.snap()
				assert.Empty(t, setErr, "rate limit is no state change")
				assert.Empty(t, setTS)
				assert.Zero(t, dels)
				assert.Equal(t, "unauthorized", e.repoError())
				if linked {
					require.NotNil(t, e.link())
					assert.EqualValues(t, 42, e.link().GHUpdatedAt)
				} else {
					assert.Nil(t, e.link())
				}
			})
		}
	}
	t.Run("403 remaining 1 is forbidden", func(t *testing.T) {
		e := newSyncEnv(t, true)
		e.addLink(9)
		count := scriptGH(t, e, func(_ int, w http.ResponseWriter, _ *http.Request) bool {
			w.Header().Set("X-RateLimit-Remaining", "1")
			w.WriteHeader(403)
			return true
		})
		e.p.ghPush(context.Background(), projID, issueID)
		assert.Equal(t, 1, count())
		assert.Equal(t, "forbidden", e.repoError())
	})
}

func TestGithubSyncEdgeWatermark(t *testing.T) {
	t.Run("older response does not move it back", func(t *testing.T) {
		e := newSyncEnv(t, true)
		future := time.Unix(1900000000, 0).UnixMilli()
		e.setLink(9, future)
		e.p.ghPush(context.Background(), projID, issueID)
		assert.Len(t, e.gh.snapshot(), 1)
		assert.Equal(t, future, e.link().GHUpdatedAt)
	})
	t.Run("newer response moves it forward", func(t *testing.T) {
		e := newSyncEnv(t, true)
		e.setLink(9, 5)
		e.p.ghPush(context.Background(), projID, issueID)
		assert.EqualValues(t, (1800000000+1)*1000, e.link().GHUpdatedAt)
	})
	for name, body := range map[string]string{
		"missing":    `{"number":9}`,
		"empty":      `{"number":9,"updated_at":""}`,
		"unparsable": `{"number":9,"updated_at":"yesterday"}`,
		"epoch":      `{"number":9,"updated_at":"1970-01-01T00:00:00Z"}`,
	} {
		t.Run("no write when updated_at "+name, func(t *testing.T) {
			e := newSyncEnv(t, true)
			rec := withRec(e)
			e.setLink(9, 42)
			e.setLastError("forbidden")
			scriptGH(t, e, func(_ int, w http.ResponseWriter, _ *http.Request) bool {
				w.WriteHeader(200)
				_, _ = w.Write([]byte(body))
				return true
			})
			e.p.ghPush(context.Background(), projID, issueID)
			_, setErr, setTS, _ := rec.snap()
			assert.Empty(t, setTS, "a zero watermark is never written")
			assert.EqualValues(t, 42, e.link().GHUpdatedAt)
			assert.Equal(t, []string{""}, setErr, "the push still succeeded")
		})
	}
	t.Run("fractional and offset updated_at", func(t *testing.T) {
		e := newSyncEnv(t, true)
		e.setLink(9, 0)
		scriptGH(t, e, func(_ int, w http.ResponseWriter, _ *http.Request) bool {
			w.WriteHeader(200)
			_, _ = w.Write([]byte(`{"number":9,"updated_at":"2026-01-02T08:34:05.250+05:30"}`))
			return true
		})
		e.p.ghPush(context.Background(), projID, issueID)
		assert.Equal(t, time.Date(2026, 1, 2, 3, 4, 5, 250e6, time.UTC).UnixMilli(), e.link().GHUpdatedAt)
	})
}

func TestGithubSyncEdgePatchSameCategoryStatusPushes(t *testing.T) {
	e := newSyncEnv(t, true)
	e.p.store = edgeStatuses{&fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}}
	e.addLink(9)
	w := projReq(e.p, http.MethodPatch, issuePath, "u1", `{"status_id":"s-todo"}`)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	calls := e.waitCalls(1)
	time.Sleep(100 * time.Millisecond)
	calls = e.gh.snapshot()
	require.Len(t, calls, 1, "a status_id change pushes even within the open category")
	assert.Equal(t, http.MethodPatch, calls[0].method)
	assert.Equal(t, map[string]any{"title": "T", "body": "D", "state": "open"}, calls[0].body)
}

func TestGithubSyncEdgePatchIdenticalNoPush(t *testing.T) {
	for name, body := range map[string]string{
		"all same":    `{"title":"T","description":"D","status_id":"s-open"}`,
		"title same":  `{"title":"T"}`,
		"status same": `{"status_id":"s-open"}`,
		"empty patch": `{}`,
	} {
		t.Run(name, func(t *testing.T) {
			e := newSyncEnv(t, true)
			rec := withRec(e)
			e.addLink(9)
			w := projReq(e.p, http.MethodPatch, issuePath, "u1", body)
			require.Equal(t, http.StatusOK, w.Code, w.Body.String())
			e.noCalls()
			gets, _, _, _ := rec.snap()
			assert.Zero(t, gets, "no push was even started")
		})
	}
}

// Clearing the description must reach GitHub as an empty body.
func TestGithubSyncEdgePatchClearDescriptionSendsEmptyBody(t *testing.T) {
	e := newSyncEnv(t, true)
	e.addLink(9)
	w := projReq(e.p, http.MethodPatch, issuePath, "u1", `{"description":""}`)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	calls := e.waitCalls(1)
	require.Len(t, calls, 1)
	assert.Contains(t, calls[0].body, "body", "a cleared description is not sent, so GitHub keeps the old body")
	assert.Equal(t, "", calls[0].body["body"])
}

func TestGithubSyncEdgeDelete(t *testing.T) {
	t.Run("linked: link removal only, no GitHub call", func(t *testing.T) {
		e := newSyncEnv(t, true)
		rec := withRec(e)
		e.addLink(9)
		w := projReq(e.p, http.MethodDelete, issuePath, "u1", "")
		require.Equal(t, http.StatusNoContent, w.Code)
		e.noCalls()
		gets, setErr, setTS, dels := rec.snap()
		assert.Equal(t, 1, dels)
		assert.Zero(t, gets, "delete never starts a push")
		assert.Empty(t, setErr)
		assert.Empty(t, setTS)
		assert.Nil(t, e.link())
	})
	t.Run("unlinked: no GitHub call", func(t *testing.T) {
		e := newSyncEnv(t, true)
		w := projReq(e.p, http.MethodDelete, issuePath, "u1", "")
		require.Equal(t, http.StatusNoContent, w.Code)
		e.noCalls()
	})
	t.Run("link removal error is logged, delete still succeeds", func(t *testing.T) {
		e := newSyncEnv(t, true)
		rec := withRec(e)
		rec.delErr = errors.New("db down")
		e.addLink(9)
		w := projReq(e.p, http.MethodDelete, issuePath, "u1", "")
		require.Equal(t, http.StatusNoContent, w.Code)
		e.noCalls()
		found := false
		for _, l := range e.logsCopy() {
			if strings.Contains(l, "link removal failed") && strings.Contains(l, "db down") {
				found = true
			}
		}
		assert.True(t, found, "removal failure must be logged")
	})
	t.Run("nil github store: no panic", func(t *testing.T) {
		e := newSyncEnv(t, true)
		e.addLink(9)
		e.p.github = nil
		var w *httptest.ResponseRecorder
		require.NotPanics(t, func() { w = projReq(e.p, http.MethodDelete, issuePath, "u1", "") })
		require.Equal(t, http.StatusNoContent, w.Code)
		e.noCalls()
	})
}

func TestGithubSyncEdgeNilGithubCreatePatchNoPanic(t *testing.T) {
	e := newSyncEnv(t, true)
	e.addLink(9)
	e.p.github = nil
	w := projReq(e.p, http.MethodPost, projIssues, "u1", `{"title":"Hello","status_id":"s-open"}`)
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	w = projReq(e.p, http.MethodPatch, issuePath, "u1", `{"title":"New"}`)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	e.noCalls()
}

func signedWebhook(e *syncEnv, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/webhooks/github/"+projID, strings.NewReader(body))
	req.Header.Set("X-GitHub-Event", "issues")
	req.Header.Set("X-Hub-Signature-256", whSign(body))
	rec := httptest.NewRecorder()
	e.p.ServeHTTP(nil, rec, req)
	return rec
}

// Inbound edits apply locally and never push back out (§3.6).
func TestGithubSyncEdgeInboundNeverPushes(t *testing.T) {
	for _, action := range []string{"edited", "closed", "reopened"} {
		t.Run(action, func(t *testing.T) {
			e := newSyncEnv(t, true)
			rec := withRec(e)
			e.setLink(9, 0)
			state := "open"
			if action == "closed" {
				state = "closed"
			}
			ev := whEvent{action: action, number: 9, title: "From GitHub", state: state, updated: "2026-01-02T03:04:05Z"}
			w := signedWebhook(e, ev.json())
			require.Equal(t, http.StatusOK, w.Code)
			cur, _ := e.is.GetIssue(context.Background(), issueID)
			require.Equal(t, "From GitHub", cur.Title, "inbound edit applied")
			if action == "closed" {
				assert.Equal(t, "s-done", cur.StatusID)
			}
			time.Sleep(200 * time.Millisecond)
			assert.Empty(t, e.gh.snapshot(), "inbound must not push to GitHub")
			gets, _, _, _ := rec.snap()
			assert.Equal(t, 1, gets, "only the webhook's own repo lookup; no push started")
		})
	}
}

// An inbound "opened" echo of our own create, arriving while the create is in
// flight, waits for the lock and is suppressed; it never creates a second issue.
func TestGithubSyncEdgeCreateEchoUnderLock(t *testing.T) {
	e := newSyncEnv(t, true)
	ci := &countIssues{syncIssues: e.is}
	e.p.issues = ci
	echo := whEvent{action: "opened", number: 1, title: "Other", updated: time.Unix(1800000001, 0).UTC().Format(time.RFC3339)}.json()
	var wg sync.WaitGroup
	scriptGH(t, e, func(n int, _ http.ResponseWriter, r *http.Request) bool {
		if n == 1 && r.Method == http.MethodPost {
			wg.Add(1)
			go func() {
				defer wg.Done()
				signedWebhook(e, echo)
			}()
			time.Sleep(150 * time.Millisecond)
		}
		return false
	})
	e.p.ghPush(context.Background(), projID, issueID)
	wg.Wait()
	ci.mu.Lock()
	creates := ci.creates
	ci.mu.Unlock()
	assert.Zero(t, creates, "the echo must not create an issue")
	require.NotNil(t, e.link())
	assert.EqualValues(t, 1, e.link().Number)
	cur, _ := e.is.GetIssue(context.Background(), issueID)
	assert.Equal(t, "T", cur.Title, "the echo must not overwrite the issue")
	assert.Len(t, e.gh.snapshot(), 1)
}

func TestGithubSyncEdgeLogsNeverHoldToken(t *testing.T) {
	statuses := []int{401, 403, 404, 410, 422, 429, 500}
	for _, linked := range []bool{true, false} {
		for _, status := range statuses {
			t.Run(fmt.Sprintf("%d linked=%v", status, linked), func(t *testing.T) {
				e := newSyncEnv(t, true)
				if linked {
					e.addLink(9)
				}
				e.gh.fail(status, "")
				e.p.ghPush(context.Background(), projID, issueID)
				logs := e.logsCopy()
				require.NotEmpty(t, logs)
				for _, l := range logs {
					assert.NotContains(t, l, ghAPIToken)
					assert.NotContains(t, l, "Bearer")
					assert.NotContains(t, l, e.gh.srv.URL, "no host in logs")
				}
			})
		}
	}
	t.Run("network failure", func(t *testing.T) {
		e := newSyncEnv(t, true)
		e.addLink(9)
		dead := httptest.NewServer(http.NotFoundHandler())
		dead.Close()
		e.p.githubBase = dead.URL
		e.p.ghPush(context.Background(), projID, issueID)
		logs := e.logsCopy()
		require.NotEmpty(t, logs)
		for _, l := range logs {
			assert.NotContains(t, l, ghAPIToken)
			assert.NotContains(t, l, dead.URL)
		}
	})
	t.Run("store errors", func(t *testing.T) {
		e := newSyncEnv(t, true)
		rec := withRec(e)
		rec.delErr = errors.New("db down")
		e.addLink(9)
		e.gh.fail(410, "")
		e.p.ghPush(context.Background(), projID, issueID)
		logs := e.logsCopy()
		require.NotEmpty(t, logs)
		for _, l := range logs {
			assert.NotContains(t, l, ghAPIToken)
		}
	})
}
