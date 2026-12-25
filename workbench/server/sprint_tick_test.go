package main

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// tickSprints sends every rolled project id on rolled, so tests wait on the
// check instead of sleeping.
type tickSprints struct {
	sprintStore
	due    []*store.Project
	rolled chan string
	roll   func(context.Context, string) (bool, error)
}

func (f *tickSprints) DueSprintProjects(context.Context, int64) ([]*store.Project, error) {
	return f.due, nil
}
func (f *tickSprints) RollSprints(ctx context.Context, id string, now int64) (bool, error) {
	f.rolled <- fmtArgs(id, now)
	return f.roll(ctx, id)
}

func waitRoll(t *testing.T, f *tickSprints) string {
	select {
	case got := <-f.rolled:
		return got
	case <-time.After(5 * time.Second):
		t.Fatal("no sprint check")
		return ""
	}
}

func TestSprintCheckContinuesPastFailures(t *testing.T) {
	p, api := apiPlugin(t)
	f := &tickSprints{rolled: make(chan string, 10)}
	for _, id := range []string{"err", "panic", "same", "moved"} {
		f.due = append(f.due, &store.Project{ID: id, TeamID: teamID})
	}
	f.roll = func(ctx context.Context, id string) (bool, error) {
		_, limited := ctx.Deadline()
		assert.True(t, limited)
		switch id {
		case "err":
			return false, errors.New("boom")
		case "panic":
			panic("boom")
		}
		return id == "moved", nil
	}
	p.sprints = f
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Return().Twice()
	api.On("PublishWebSocketEvent", "sprints_changed", map[string]any{"project_id": "moved"},
		mock.MatchedBy(func(b *model.WebsocketBroadcast) bool { return b.TeamId == teamID })).Return().Once()

	p.rollDueSprints(context.Background(), 7)
	require.Len(t, f.rolled, 4)
}

func TestSprintTickLifecycle(t *testing.T) {
	p := &Plugin{migrate: func() error { return nil }, sprintNow: func() int64 { return 7 }}
	release := make(chan struct{})
	f := &tickSprints{due: []*store.Project{{ID: "a"}}, rolled: make(chan string)}
	f.roll = func(context.Context, string) (bool, error) {
		<-release
		return false, nil
	}
	p.sprints = f

	// The interval is long: only the check at activation can run, and
	// activation returns while it is still blocked.
	p.sprintInterval = time.Hour
	require.NoError(t, p.OnActivate())
	assert.Equal(t, fmtArgs("a", 7), waitRoll(t, f))

	stopped := make(chan struct{})
	go func() {
		assert.NoError(t, p.OnDeactivate())
		close(stopped)
	}()
	select {
	case <-stopped:
		t.Fatal("deactivate did not wait for the running check")
	case <-time.After(50 * time.Millisecond):
	}
	close(release)
	<-stopped
	assert.Nil(t, p.sprintStop)

	// A second activation replaces the first check, which ticks again and again.
	p.sprintInterval = time.Millisecond
	f.rolled = make(chan string, 1000)
	require.NoError(t, p.OnActivate())
	waitRoll(t, f)
	waitRoll(t, f)
	require.NoError(t, p.OnActivate())
	require.NoError(t, p.OnDeactivate())
	for len(f.rolled) > 0 {
		<-f.rolled
	}
	// A leftover goroutine would keep sending.
	select {
	case <-f.rolled:
		t.Fatal("a sprint check is still running")
	case <-time.After(50 * time.Millisecond):
	}
}
