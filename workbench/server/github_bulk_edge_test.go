package main

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// ghBulkIssues serves any id as an open issue titled by it, and notes when each
// push read it and how long that push had left.
type ghBulkIssues struct {
	*syncIssues
	mu        sync.Mutex
	at        []time.Time
	deadlines []time.Time
	broken    string // reading this one panics
}

func (g *ghBulkIssues) GetIssue(ctx context.Context, id string) (*store.Issue, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	d, _ := ctx.Deadline()
	g.at, g.deadlines = append(g.at, time.Now()), append(g.deadlines, d)
	if id == g.broken {
		panic("broken issue")
	}
	return &store.Issue{ID: id, ProjectID: projID, Title: id, StatusID: "s-open"}, nil
}

func (g *ghBulkIssues) reads() int {
	g.mu.Lock()
	defer g.mu.Unlock()
	return len(g.at)
}

func ghBulkSetup(t *testing.T, connected bool, changes ...*store.BulkIssueChange) (*syncEnv, *ghBulkIssues) {
	e := newSyncEnv(t, connected)
	g := &ghBulkIssues{syncIssues: e.is}
	e.p.issues = g
	e.p.issueBulk = &bulkEdgeStore{fakeBulk: fakeBulk{changes: changes}}
	e.p.ghPause = time.Millisecond
	return e, g
}

func (e *syncEnv) ghBulkPost() int { return projReq(e.p, "POST", bulkPath, "u1", `{}`).Code }

func (e *syncEnv) ghBulkTitles() []string {
	out := []string{}
	for _, c := range e.gh.snapshot() {
		title, _ := c.body["title"].(string)
		out = append(out, title)
	}
	return out
}

// Only a new status is sent, in the order of the edit.
func TestGithubBulkEdgeOnlyStatus(t *testing.T) {
	other := bulkChange("other", "", "")
	other.After.Priority, other.After.DueDate, other.After.LabelIDs, other.Changed = 3, "2030-01-01", []string{"l"}, true
	both := bulkEdgeStatus("both")
	both.After.AssigneeID = "bob"
	e, _ := ghBulkSetup(t, true, bulkEdgeStatus("z"), bulkChange("same", "u1", "u1"), other, both, bulkEdgeStatus("a"))
	require.Equal(t, 200, e.ghBulkPost())
	e.waitCalls(3)
	time.Sleep(60 * time.Millisecond)
	assert.Equal(t, []string{"z", "both", "a"}, e.ghBulkTitles())

	// Nothing to send, or a failed edit: not even the repository is looked up.
	for _, failed := range []bool{false, true} {
		e, _ := ghBulkSetup(t, true, other)
		rec := withRec(e)
		if failed {
			e.p.issueBulk = &bulkEdgeStore{fakeBulk: fakeBulk{changes: []*store.BulkIssueChange{bulkEdgeStatus("a")}, err: store.ErrRetry}}
		}
		assert.Equal(t, map[bool]int{false: 200, true: 409}[failed], e.ghBulkPost())
		e.noCalls()
		gets, _, _, _ := rec.snap()
		assert.Zero(t, gets)
	}
}

// Without a repository the 100 issues cost one lookup and no reads.
func TestGithubBulkEdgeNotConnected(t *testing.T) {
	changes := []*store.BulkIssueChange{}
	for range 100 {
		changes = append(changes, bulkEdgeStatus("a"))
	}
	e, g := ghBulkSetup(t, false, changes...)
	rec := withRec(e)
	require.Equal(t, 200, e.ghBulkPost())
	e.noCalls()
	gets, _, _, _ := rec.snap()
	assert.Equal(t, 1, gets)
	assert.Zero(t, g.reads())
	assert.Empty(t, e.logsCopy(), "not connected is no error")

	e.p.github = nil
	assert.Equal(t, 200, e.ghBulkPost())

	// The lookup itself fails: one line in the log, no push.
	e, g = ghBulkSetup(t, true, changes...)
	e.p.github = ghBulkNoRepo{e.fs}
	require.Equal(t, 200, e.ghBulkPost())
	require.Eventually(t, func() bool { return len(e.logsCopy()) > 0 }, 3*time.Second, 5*time.Millisecond)
	e.noCalls()
	assert.Len(t, e.logsCopy(), 1)
	assert.Zero(t, g.reads())
}

type ghBulkNoRepo struct{ *fakeGithubStore }

func (ghBulkNoRepo) GetGithubRepo(context.Context, string) (*store.GithubRepo, error) {
	return nil, errors.New("database down")
}

// The request does not wait; the pushes go one at a time with a pause between,
// each with 30 seconds of its own.
func TestGithubBulkEdgePauseAndTimeLimit(t *testing.T) {
	assert.Equal(t, time.Second, ghBulkPause)
	e, g := ghBulkSetup(t, true, bulkEdgeStatus("a"), bulkEdgeStatus("b"), bulkEdgeStatus("c"))
	const pause = 250 * time.Millisecond
	e.p.ghPause = pause
	var mu sync.Mutex
	running, most := 0, 0
	scriptGH(t, e, func(int, http.ResponseWriter, *http.Request) bool {
		mu.Lock()
		running++
		most = max(most, running)
		mu.Unlock()
		time.Sleep(150 * time.Millisecond)
		mu.Lock()
		running--
		mu.Unlock()
		return false
	})
	start := time.Now()
	require.Equal(t, 200, e.ghBulkPost())
	assert.Less(t, time.Since(start), pause, "the answer does not wait for GitHub")
	e.waitCalls(3)
	assert.Equal(t, []string{"a", "b", "c"}, e.ghBulkTitles())
	mu.Lock()
	assert.Equal(t, 1, most)
	mu.Unlock()
	g.mu.Lock()
	defer g.mu.Unlock()
	require.Len(t, g.at, 3)
	assert.Less(t, g.at[0].Sub(start), pause, "no pause before the first")
	for n := range g.at {
		assert.InDelta(t, 30*time.Second, g.deadlines[n].Sub(g.at[n]), float64(200*time.Millisecond), n)
		if n > 0 {
			// The pause comes on top of the 150 ms the push before it took.
			assert.GreaterOrEqual(t, g.at[n].Sub(g.at[n-1]), pause+150*time.Millisecond, n)
		}
	}
}

// Without a pause set for a test there is still one, of a second.
func TestGithubBulkEdgeDefaultPause(t *testing.T) {
	e, g := ghBulkSetup(t, true, bulkEdgeStatus("a"), bulkEdgeStatus("b"))
	e.p.ghPause = 0
	require.Equal(t, 200, e.ghBulkPost())
	require.Eventually(t, func() bool { return g.reads() == 2 }, 5*time.Second, 5*time.Millisecond)
	g.mu.Lock()
	defer g.mu.Unlock()
	assert.GreaterOrEqual(t, g.at[1].Sub(g.at[0]), ghBulkPause)
}

// One push that GitHub refuses, or an issue deleted meanwhile, does not hold up
// the ones after it.
func TestGithubBulkEdgeFailedPushGoesOn(t *testing.T) {
	e, _ := ghBulkSetup(t, true, bulkEdgeStatus("a"), bulkEdgeStatus("b"), bulkEdgeStatus("c"))
	scriptGH(t, e, func(n int, w http.ResponseWriter, _ *http.Request) bool {
		if n == 2 {
			w.WriteHeader(http.StatusInternalServerError)
		}
		return n == 2
	})
	require.Equal(t, 200, e.ghBulkPost())
	e.waitCalls(2)
	assert.Equal(t, []string{"a", "c"}, e.ghBulkTitles())
	assert.Contains(t, strings.Join(e.logsCopy(), "\n"), "push dropped")
}

// A panic in a push is logged and frees the project: later edits are still sent.
func TestGithubBulkEdgePanicIsContained(t *testing.T) {
	e, g := ghBulkSetup(t, true, bulkEdgeStatus("a"), bulkEdgeStatus("b"))
	g.broken = "b"
	require.Equal(t, 200, e.ghBulkPost())
	require.Eventually(t, func() bool { return strings.Contains(strings.Join(e.logsCopy(), "\n"), "panicked") }, 3*time.Second, 5*time.Millisecond)
	assert.Equal(t, []string{"a"}, e.ghBulkTitles())
	g.mu.Lock()
	g.broken = ""
	g.mu.Unlock()
	require.Equal(t, 200, e.ghBulkPost())
	e.waitCalls(3)
	assert.Contains(t, e.ghBulkTitles(), "b")
}
