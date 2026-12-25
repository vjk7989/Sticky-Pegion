package store

import (
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// at is the instant of a wall time written as "2006-01-02 15:04" in zone.
func at(t *testing.T, zone, wall string) int64 {
	t.Helper()
	loc, err := time.LoadLocation(zone)
	require.NoError(t, err)
	v, err := time.ParseInLocation("2006-01-02 15:04", wall, loc)
	require.NoError(t, err)
	return v.UnixMilli()
}

// sprints returns the project's sprints, oldest first.
func (e *issueEnv) sprints(t *testing.T) []*Sprint {
	t.Helper()
	got, err := e.s.GetSprints(e.ctx, e.p.ID)
	require.NoError(t, err)
	slices.Reverse(got.Items)
	return got.Items
}

// sprintIssue creates an issue with a status and puts it in a sprint.
func (e *issueEnv) sprintIssue(t *testing.T, status int, sprintID string) *Issue {
	t.Helper()
	i := e.issue(t, "i")
	_, err := e.s.db.ExecContext(e.ctx, `UPDATE wb_issues SET status_id = $2, sprint_id = $3, update_at = 1 WHERE id = $1`, i.ID, e.sts[status].ID, sprintID)
	require.NoError(t, err)
	return i
}

func (e *issueEnv) sprintOf(t *testing.T, i *Issue) string {
	t.Helper()
	var id string
	require.NoError(t, e.s.db.QueryRowContext(e.ctx, `SELECT sprint_id FROM wb_issues WHERE id = $1`, i.ID).Scan(&id))
	return id
}

const (
	stTodo, stDone, stCanceled = 1, 3, 4
)

func TestSprintEnable(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	me := model.NewId()
	now := at(t, "UTC", "2026-03-02 12:00")
	got, err := e.s.GetSprints(e.ctx, e.p.ID)
	require.NoError(t, err)
	assert.Equal(t, &Sprints{Items: []*Sprint{}}, got)

	enable := func(weeks int, day, zone string) error {
		return e.s.EnableSprints(e.ctx, e.p.ID, me, weeks, day, zone, now)
	}
	for name, err := range map[string]error{
		"short":     enable(0, "2026-03-02", "UTC"),
		"long":      enable(5, "2026-03-02", "UTC"),
		"yesterday": enable(1, "2026-03-01", "UTC"),
		"too far":   enable(1, "2026-03-31", "UTC"),
		"not a day": enable(1, "2026-02-30", "UTC"),
		"no zone":   enable(1, "2026-03-02", ""),
		"local":     enable(1, "2026-03-02", "Local"),
		"bad zone":  enable(1, "2026-03-02", "Mars/Base"),
		"project":   e.s.EnableSprints(e.ctx, "a\x00", me, 1, "2026-03-02", "UTC", now),
		"user":      e.s.EnableSprints(e.ctx, e.p.ID, "", 1, "2026-03-02", "UTC", now),
	} {
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	assert.ErrorIs(t, e.s.EnableSprints(e.ctx, model.NewId(), me, 1, "2026-03-02", "UTC", now), ErrNotFound)
	assert.ErrorIs(t, e.s.SetSprintLength(e.ctx, e.p.ID, 2, now), ErrNotFound)
	assert.ErrorIs(t, e.s.DisableSprints(e.ctx, e.p.ID, now), ErrNotFound)

	require.NoError(t, enable(2, "2026-03-30", "UTC"))
	assert.ErrorIs(t, enable(2, "2026-03-30", "UTC"), ErrConflict)
	got, err = e.s.GetSprints(e.ctx, e.p.ID)
	require.NoError(t, err)
	assert.Equal(t, &SprintSettings{ProjectID: e.p.ID, LengthWeeks: 2, Timezone: "UTC", CreatedBy: me, CreateAt: now, UpdateAt: now}, got.Settings)
	require.Len(t, got.Items, 2)
	assert.Equal(t, 2, got.Items[0].Number)
	sps := e.sprints(t)
	assert.Equal(t, at(t, "UTC", "2026-03-30 00:00"), sps[0].StartAt)
	assert.Equal(t, at(t, "UTC", "2026-04-13 00:00"), sps[0].EndAt)
	assert.Equal(t, sps[0].EndAt, sps[1].StartAt)
	assert.Equal(t, at(t, "UTC", "2026-04-27 00:00"), sps[1].EndAt)
}

func TestSprintFirstDayIsInZone(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	// Already 3 March in Auckland.
	now := at(t, "UTC", "2026-03-02 20:00")
	assert.ErrorIs(t, e.s.EnableSprints(e.ctx, e.p.ID, model.NewId(), 1, "2026-03-02", "Pacific/Auckland", now), ErrInvalid)
	require.NoError(t, e.s.EnableSprints(e.ctx, e.p.ID, model.NewId(), 1, "2026-03-31", "Pacific/Auckland", now))
}

func TestSprintRoll(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	require.NoError(t, e.s.EnableSprints(e.ctx, e.p.ID, model.NewId(), 1, "2026-03-02", "UTC", at(t, "UTC", "2026-03-02 09:00")))
	first := e.sprints(t)
	open, done, canceled := e.sprintIssue(t, stTodo, first[0].ID), e.sprintIssue(t, stDone, first[0].ID), e.sprintIssue(t, stCanceled, first[0].ID)
	outside := e.sprintIssue(t, stTodo, "")

	rolled, err := e.s.RollSprints(e.ctx, e.p.ID, first[0].EndAt-1)
	require.NoError(t, err)
	assert.False(t, rolled)
	due, err := e.s.DueSprintProjects(e.ctx, first[0].EndAt-1)
	require.NoError(t, err)
	assert.Equal(t, []*Project{}, due)
	due, err = e.s.DueSprintProjects(e.ctx, first[0].EndAt)
	require.NoError(t, err)
	require.Len(t, due, 1)
	assert.Equal(t, e.p.ID, due[0].ID)
	assert.Equal(t, e.team, due[0].TeamID)

	// Two nodes at once roll once.
	var wg sync.WaitGroup
	results := make([]bool, 2)
	errs := make([]error, 2)
	for n := range results {
		wg.Go(func() { results[n], errs[n] = e.s.RollSprints(e.ctx, e.p.ID, first[0].EndAt) })
	}
	wg.Wait()
	require.NoError(t, errs[0])
	require.NoError(t, errs[1])
	assert.ElementsMatch(t, []bool{true, false}, results)

	sps := e.sprints(t)
	require.Len(t, sps, 3)
	assert.Equal(t, first[0].EndAt, sps[0].ClosedAt)
	assert.Zero(t, sps[1].ClosedAt)
	assert.Equal(t, 3, sps[2].Number)
	assert.Equal(t, sps[1].EndAt, sps[2].StartAt)
	assert.Equal(t, sps[1].ID, e.sprintOf(t, open))
	assert.Equal(t, sps[0].ID, e.sprintOf(t, done))
	assert.Equal(t, sps[0].ID, e.sprintOf(t, canceled))
	assert.Empty(t, e.sprintOf(t, outside))
	moved, err := e.s.GetIssue(e.ctx, open.ID)
	require.NoError(t, err)
	assert.Greater(t, moved.UpdateAt, int64(1))

	// Reopened in a closed sprint, then three missed periods.
	_, err = e.s.db.ExecContext(e.ctx, `UPDATE wb_issues SET status_id = $2 WHERE id = $1`, done.ID, e.sts[stTodo].ID)
	require.NoError(t, err)
	rolled, err = e.s.RollSprints(e.ctx, e.p.ID, at(t, "UTC", "2026-03-30 00:00"))
	require.NoError(t, err)
	assert.True(t, rolled)
	sps = e.sprints(t)
	require.Len(t, sps, 6)
	for n, sp := range sps {
		assert.Equal(t, n+1, sp.Number)
		assert.Equal(t, n >= 4, sp.ClosedAt == 0)
	}
	assert.Equal(t, sps[4].ID, e.sprintOf(t, open))
	assert.Equal(t, sps[4].ID, e.sprintOf(t, done))
	assert.Equal(t, sps[0].ID, e.sprintOf(t, canceled))

	require.NoError(t, e.s.DeleteProject(e.ctx, e.p.ID))
	later := at(t, "UTC", "2027-01-01 00:00")
	due, err = e.s.DueSprintProjects(e.ctx, later)
	require.NoError(t, err)
	assert.Empty(t, due)
	rolled, err = e.s.RollSprints(e.ctx, e.p.ID, later)
	require.NoError(t, err)
	assert.False(t, rolled)
}

func TestSprintClockChanges(t *testing.T) {
	for _, c := range []struct {
		zone, today, first string
		want               []string // start, end of the first, end of the next
	}{
		{"America/New_York", "2026-03-02", "2026-03-02", []string{"2026-03-02 00:00", "2026-03-09 00:00", "2026-03-16 00:00"}},
		// Midnight of 8 March does not exist in Havana: the day starts at 01:00.
		{"America/Havana", "2026-03-01", "2026-03-01", []string{"2026-03-01 00:00", "2026-03-08 01:00", "2026-03-15 00:00"}},
	} {
		e := newIssueEnv(t, "ABC")
		require.NoError(t, e.s.EnableSprints(e.ctx, e.p.ID, model.NewId(), 1, c.first, c.zone, at(t, c.zone, c.today+" 12:00")))
		sps := e.sprints(t)
		assert.Equal(t, []int64{at(t, c.zone, c.want[0]), at(t, c.zone, c.want[1]), at(t, c.zone, c.want[2])},
			[]int64{sps[0].StartAt, sps[0].EndAt, sps[1].EndAt}, c.zone)
	}
}

func TestSprintLength(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	day := func(d string) int64 { return at(t, "UTC", d+" 00:00") }
	require.NoError(t, e.s.EnableSprints(e.ctx, e.p.ID, model.NewId(), 1, "2026-03-09", "UTC", day("2026-03-02")))
	dates := func() (out []int64) {
		for _, sp := range e.sprints(t) {
			if sp.ClosedAt == 0 {
				out = append(out, sp.StartAt, sp.EndAt)
			}
		}
		return out
	}
	assert.ErrorIs(t, e.s.SetSprintLength(e.ctx, e.p.ID, 5, day("2026-03-02")), ErrInvalid)
	// Neither has started.
	require.NoError(t, e.s.SetSprintLength(e.ctx, e.p.ID, 2, day("2026-03-02")))
	assert.Equal(t, []int64{day("2026-03-09"), day("2026-03-23"), day("2026-03-23"), day("2026-04-06")}, dates())
	// The current one keeps its end.
	require.NoError(t, e.s.SetSprintLength(e.ctx, e.p.ID, 3, day("2026-03-10")))
	assert.Equal(t, []int64{day("2026-03-09"), day("2026-03-23"), day("2026-03-23"), day("2026-04-13")}, dates())
}

func TestSprintDisable(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	day := func(d string) int64 { return at(t, "UTC", d+" 00:00") }
	require.NoError(t, e.s.EnableSprints(e.ctx, e.p.ID, model.NewId(), 1, "2026-03-02", "UTC", day("2026-03-02")))
	sps := e.sprints(t)
	open, done := e.sprintIssue(t, stTodo, sps[0].ID), e.sprintIssue(t, stDone, sps[0].ID)
	nextOpen, nextDone := e.sprintIssue(t, stTodo, sps[1].ID), e.sprintIssue(t, stDone, sps[1].ID)

	now := day("2026-03-04")
	require.NoError(t, e.s.DisableSprints(e.ctx, e.p.ID, now))
	got, err := e.s.GetSprints(e.ctx, e.p.ID)
	require.NoError(t, err)
	assert.Nil(t, got.Settings)
	require.Len(t, got.Items, 1)
	assert.Equal(t, now, got.Items[0].ClosedAt)
	assert.Equal(t, sps[0].ID, e.sprintOf(t, done))
	for _, i := range []*Issue{open, nextOpen, nextDone} {
		assert.Empty(t, e.sprintOf(t, i))
	}

	// Numbering continues; off again before the first day removes both.
	require.NoError(t, e.s.EnableSprints(e.ctx, e.p.ID, model.NewId(), 1, "2026-03-09", "UTC", now))
	sps = e.sprints(t)
	require.Len(t, sps, 3)
	assert.Equal(t, []int{1, 2, 3}, []int{sps[0].Number, sps[1].Number, sps[2].Number})
	early := e.sprintIssue(t, stDone, sps[1].ID)
	require.NoError(t, e.s.DisableSprints(e.ctx, e.p.ID, now))
	assert.Len(t, e.sprints(t), 1)
	assert.Empty(t, e.sprintOf(t, early))
	assert.Equal(t, sps[0].ID, e.sprintOf(t, done))
}
