package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"runtime"
	"slices"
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

// tickEdgeWait is long so that a busy computer cannot fail a test; nothing
// waits that long when the code is right.
const tickEdgeWait = 20 * time.Second

type tickEdgeStore struct {
	sprintStore
	due  func(ctx context.Context, now int64) ([]*store.Project, error)
	roll func(ctx context.Context, id string, now int64) (bool, error)
}

func (s *tickEdgeStore) DueSprintProjects(ctx context.Context, now int64) ([]*store.Project, error) {
	return s.due(ctx, now)
}

func (s *tickEdgeStore) RollSprints(ctx context.Context, id string, now int64) (bool, error) {
	return s.roll(ctx, id, now)
}

type tickEdgeEnv struct {
	p  *Plugin
	st *tickEdgeStore

	mu     sync.Mutex
	events []string
	logs   []string
}

func tickEdgeSetup(t *testing.T) *tickEdgeEnv {
	t.Helper()
	p, api := apiPlugin(t)
	e := &tickEdgeEnv{p: p, st: &tickEdgeStore{
		due:  func(context.Context, int64) ([]*store.Project, error) { return nil, nil },
		roll: func(context.Context, string, int64) (bool, error) { return false, nil },
	}}
	p.sprints, p.sprintInterval = e.st, time.Hour
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		e.mu.Lock()
		defer e.mu.Unlock()
		to := a.Get(2).(*model.WebsocketBroadcast)
		e.events = append(e.events, fmt.Sprint(a.String(0), a.Get(1), " ", to.TeamId, to.UserId))
	}).Return().Maybe()
	log := func(a mock.Arguments) {
		e.mu.Lock()
		defer e.mu.Unlock()
		e.logs = append(e.logs, fmt.Sprint(a...))
	}
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Run(log).Return().Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Run(log).Return().Maybe()
	t.Cleanup(func() {
		p.stopSprintTick()
		tickEdgeNone(t)
	})
	return e
}

func (e *tickEdgeEnv) told() []string {
	e.mu.Lock()
	defer e.mu.Unlock()
	return slices.Clone(e.events)
}

// tickEdgeRunning counts the goroutines of sprint checks.
func tickEdgeRunning() int {
	buf := make([]byte, 1<<20)
	for {
		n := runtime.Stack(buf, true)
		if n < len(buf) {
			return strings.Count(string(buf[:n]), "(*Plugin).startSprintTick in goroutine ")
		}
		buf = make([]byte, 2*len(buf))
	}
}

// tickEdgeNone checks that no sprint check is left; one that has just said it
// is done may need a moment to be gone.
func tickEdgeNone(t *testing.T) {
	t.Helper()
	assert.Eventually(t, func() bool { return tickEdgeRunning() == 0 }, tickEdgeWait, time.Millisecond, "a sprint check is still there")
}

func tickEdgeGet[T any](t *testing.T, ch <-chan T, what string) T {
	t.Helper()
	select {
	case v := <-ch:
		return v
	case <-time.After(tickEdgeWait):
		t.Fatal("waited in vain for " + what)
		panic("unreachable")
	}
}

// tickEdgeSend gives up when the check is stopped, so a full channel holds
// nothing up.
func tickEdgeSend(ctx context.Context, ch chan<- int64, now int64) {
	select {
	case ch <- now:
	case <-ctx.Done():
	}
}

func tickEdgeProjects(ids ...string) (out []*store.Project) {
	for _, id := range ids {
		out = append(out, &store.Project{ID: id, TeamID: "team-" + id})
	}
	return out
}

// ---- when ----

func TestSprintTickEdgeWhen(t *testing.T) {
	// The first check comes at once, and with a long interval it is the only one.
	e := tickEdgeSetup(t)
	calls := make(chan int64, 1000)
	e.st.due = func(ctx context.Context, now int64) ([]*store.Project, error) {
		tickEdgeSend(ctx, calls, now)
		return nil, nil
	}
	before := model.GetMillis()
	e.p.startSprintTick()
	now := tickEdgeGet(t, calls, "the first check")
	assert.True(t, before <= now && now <= model.GetMillis(), "the real time without a clock of its own")
	select {
	case <-calls:
		t.Error("a second check before the interval was over")
	case <-time.After(20 * time.Millisecond):
	}
	e.p.stopSprintTick()

	// Without an interval of its own it is a minute.
	assert.Equal(t, time.Minute, sprintTickInterval)
	e.p.sprintInterval = 0
	e.p.startSprintTick()
	tickEdgeGet(t, calls, "the first check")
	select {
	case <-calls:
		t.Error("the default interval is too short")
	case <-time.After(20 * time.Millisecond):
	}
	e.p.stopSprintTick()

	// Then again and again, each with a new time, the same for list and rollover.
	clock, rolls := int64(100), make(chan int64, 1000)
	e.p.sprintNow = func() int64 { clock++; return clock }
	e.p.sprintInterval = time.Millisecond
	e.st.due = func(ctx context.Context, now int64) ([]*store.Project, error) {
		tickEdgeSend(ctx, calls, now)
		return tickEdgeProjects("a", "b"), nil
	}
	e.st.roll = func(ctx context.Context, _ string, now int64) (bool, error) {
		tickEdgeSend(ctx, rolls, now)
		return false, nil
	}
	e.p.startSprintTick()
	for want := int64(101); want <= 104; want++ {
		assert.Equal(t, want, tickEdgeGet(t, calls, "a check"))
		assert.Equal(t, want, tickEdgeGet(t, rolls, "a"))
		assert.Equal(t, want, tickEdgeGet(t, rolls, "b"))
	}
	e.p.stopSprintTick()
	assert.Empty(t, e.told(), "nothing rolled over, nobody told")
}

// ---- failures ----

func TestSprintTickEdgeFailures(t *testing.T) {
	e := tickEdgeSetup(t)
	e.p.sprintInterval = time.Millisecond
	round := 0
	rolled := make(chan string, 1000)
	e.st.due = func(context.Context, int64) ([]*store.Project, error) {
		round++
		switch round {
		case 1:
			return tickEdgeProjects("lost"), errors.New("list failed")
		case 2:
			panic("list panicked")
		case 3, 4:
			return tickEdgeProjects("err", "a", "panic", "same", "nil", "b"), nil
		case 5:
			return []*store.Project{nil, {ID: "a", TeamID: "team-a"}}, nil
		}
		return nil, nil
	}
	e.st.roll = func(_ context.Context, id string, _ int64) (bool, error) {
		rolled <- id
		switch id {
		case "err":
			return false, errors.New("roll failed")
		case "panic":
			panic("roll panicked")
		case "nil":
			var p *store.Project
			return p.ID == "", nil
		case "same":
			return false, nil
		}
		return true, nil
	}
	e.p.startSprintTick()
	for range 2 {
		for _, want := range []string{"err", "a", "panic", "same", "nil", "b"} {
			assert.Equal(t, want, tickEdgeGet(t, rolled, want))
		}
	}
	assert.Equal(t, "a", tickEdgeGet(t, rolled, "the project after a broken one"))
	e.p.stopSprintTick()
	a, b := `sprints_changedmap[project_id:a] team-a`, `sprints_changedmap[project_id:b] team-b`
	assert.Equal(t, []string{a, b, a, b, a}, e.told(), "only what rolled over, each to its own team")
	require.Len(t, e.logs, 2+2*3+1)
	assert.Contains(t, e.logs[0], "list failed")
	assert.Contains(t, e.logs[1], "list panicked")
	assert.Contains(t, e.logs[2], "err")
	assert.Contains(t, e.logs[2], "roll failed")
}

// Each step has 30 seconds of its own: a slow list or project takes nothing
// from the ones after it.
func TestSprintTickEdgeTimeLimits(t *testing.T) {
	e := tickEdgeSetup(t)
	type limit struct{ at, seen time.Time }
	limits := make(chan limit, 3)
	note := func(ctx context.Context) {
		at, ok := ctx.Deadline()
		assert.True(t, ok)
		limits <- limit{at, time.Now()}
		time.Sleep(20 * time.Millisecond)
	}
	var first context.Context
	e.st.due = func(ctx context.Context, _ int64) ([]*store.Project, error) {
		note(ctx)
		return tickEdgeProjects("a", "b"), nil
	}
	e.st.roll = func(ctx context.Context, id string, _ int64) (bool, error) {
		note(ctx)
		if id == "a" {
			first = ctx
		} else {
			assert.ErrorIs(t, first.Err(), context.Canceled, "a finished step lets go of its timer")
		}
		return false, nil
	}
	e.p.rollDueSprints(context.Background(), 1)
	var last time.Time
	for range 3 {
		l := tickEdgeGet(t, limits, "a step")
		assert.LessOrEqual(t, l.at.Sub(l.seen), 30*time.Second)
		assert.Greater(t, l.at.Sub(l.seen), 10*time.Second)
		assert.GreaterOrEqual(t, l.at.Sub(last), 15*time.Millisecond, "its own limit")
		last = l.at
	}
}

// ---- stopping ----

func TestSprintTickEdgeStopDuringRollover(t *testing.T) {
	for _, done := range []bool{false, true} {
		e := tickEdgeSetup(t)
		started, release := make(chan string, 5), make(chan struct{})
		e.st.due = func(context.Context, int64) ([]*store.Project, error) { return tickEdgeProjects("a", "b", "c"), nil }
		e.st.roll = func(ctx context.Context, id string, _ int64) (bool, error) {
			started <- id
			<-ctx.Done()
			<-release
			if done {
				return true, nil // it was saved just before the stop
			}
			return false, ctx.Err()
		}
		e.p.startSprintTick()
		assert.Equal(t, "a", tickEdgeGet(t, started, "the rollover"))
		stopped := make(chan struct{})
		go func() { e.p.stopSprintTick(); close(stopped) }()
		select {
		case <-stopped:
			t.Error("stop did not wait for the rollover")
		case <-time.After(20 * time.Millisecond):
		}
		close(release) // the rollover ends only if stop cancelled it
		tickEdgeGet(t, stopped, "the stop")
		assert.Empty(t, started, "the projects after it are left for the next start")
		want := []string(nil)
		if done {
			want = []string{`sprints_changedmap[project_id:a] team-a`}
		}
		assert.Equal(t, want, e.told())
		tickEdgeNone(t)
	}
}

func TestSprintTickEdgeStopDuringList(t *testing.T) {
	e := tickEdgeSetup(t)
	listing := make(chan struct{}, 5)
	e.st.due = func(ctx context.Context, _ int64) ([]*store.Project, error) {
		listing <- struct{}{}
		<-ctx.Done()
		return tickEdgeProjects("a"), nil // a list that did not notice
	}
	e.st.roll = func(context.Context, string, int64) (bool, error) {
		t.Error("rolled over after the stop")
		return true, nil
	}
	e.p.startSprintTick()
	tickEdgeGet(t, listing, "the list")
	stopped := make(chan struct{})
	go func() { e.p.stopSprintTick(); close(stopped) }()
	tickEdgeGet(t, stopped, "the stop")
	assert.Empty(t, listing)
	assert.Empty(t, e.told())
}

// ---- activation ----

// tickEdgePlugin has no API, so activation starts nothing but the check.
func tickEdgePlugin(t *testing.T) (*Plugin, chan int64) {
	t.Helper()
	calls := make(chan int64, 1000)
	p := &Plugin{migrate: func() error { return nil }, sprintInterval: time.Millisecond}
	p.sprints = &tickEdgeStore{due: func(ctx context.Context, now int64) ([]*store.Project, error) {
		tickEdgeSend(ctx, calls, now)
		return nil, nil
	}}
	t.Cleanup(func() {
		p.stopSprintTick()
		tickEdgeNone(t)
	})
	return p, calls
}

func TestSprintTickEdgeStopAndStart(t *testing.T) {
	p, calls := tickEdgePlugin(t)
	// Before any start, and twice.
	p.stopSprintTick()
	require.NoError(t, p.OnDeactivate())
	require.NoError(t, p.OnDeactivate())
	assert.Empty(t, calls)

	for range 3 {
		require.NoError(t, p.OnActivate())
		tickEdgeGet(t, calls, "a check after activation")
		tickEdgeGet(t, calls, "the next one")
		assert.Equal(t, 1, tickEdgeRunning())
		// Again without a stop: the old one is replaced.
		require.NoError(t, p.OnActivate())
		assert.Equal(t, 1, tickEdgeRunning())
		require.NoError(t, p.OnDeactivate())
		tickEdgeNone(t)
		for len(calls) > 0 {
			<-calls
		}
		require.NoError(t, p.OnDeactivate())
		assert.Empty(t, calls, "no work after the stop")
		assert.Nil(t, p.sprintStop)
	}
}

func TestSprintTickEdgeActivationFails(t *testing.T) {
	p, calls := tickEdgePlugin(t)
	fail := errors.New("no database")
	p.migrate = func() error { return fail }
	require.ErrorIs(t, p.OnActivate(), fail)
	assert.Zero(t, tickEdgeRunning())
	require.NoError(t, p.OnDeactivate())

	// One that is running ends before the migration begins, so that nothing
	// writes meanwhile, and does not come back when it fails.
	p.migrate = func() error { return nil }
	require.NoError(t, p.OnActivate())
	tickEdgeGet(t, calls, "a check")
	p.migrate = func() error {
		tickEdgeNone(t)
		for len(calls) > 0 {
			<-calls
		}
		return fail
	}
	require.ErrorIs(t, p.OnActivate(), fail)
	assert.Empty(t, calls)
	tickEdgeNone(t)

	// The check starts after the migration, not before.
	migrated := false
	p.migrate = func() error { migrated = true; assert.Zero(t, tickEdgeRunning()); return nil }
	require.NoError(t, p.OnActivate())
	assert.True(t, migrated)
	tickEdgeGet(t, calls, "a check once it works")
	require.NoError(t, p.OnDeactivate())

	// No sprint store: nothing to check.
	p.sprints = nil
	require.NoError(t, p.OnActivate())
	assert.Zero(t, tickEdgeRunning())
	assert.Nil(t, p.sprintStop)
}

// Without this line in migrateDB every route answers 503 and no sprint ever
// ends; migrateDB itself needs a real server.
func TestSprintTickEdgeStoreIsWired(t *testing.T) {
	src, err := os.ReadFile("plugin.go")
	require.NoError(t, err)
	assert.Contains(t, string(src), "\tp.sprints = st")
}
