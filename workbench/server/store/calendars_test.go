package store

import (
	"context"
	"strings"
	"sync"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type calEnv struct {
	s    *Store
	ctx  context.Context
	team string
	user string
}

func newCalEnv(t *testing.T) *calEnv {
	t.Helper()
	return &calEnv{s: newProjectStore(t), ctx: context.Background(), team: model.NewId(), user: model.NewId()}
}

func (e *calEnv) event(t *testing.T, calID string) string {
	t.Helper()
	id := model.NewId()
	_, err := e.s.db.ExecContext(e.ctx, `INSERT INTO wb_events (id, calendar_id, team_id, title, start_at, end_at, created_by, updated_by, create_at, update_at)
		VALUES ($1,$2,$3,'E',1000,2000,$4,$4,1,1)`, id, calID, e.team, e.user)
	require.NoError(t, err)
	_, err = e.s.db.ExecContext(e.ctx, `INSERT INTO wb_event_participants (event_id, user_id, create_at) VALUES ($1,$2,1)`, id, model.NewId())
	require.NoError(t, err)
	return id
}

func (e *calEnv) inbox(t *testing.T, kind, eventID string) {
	t.Helper()
	_, err := e.s.db.ExecContext(e.ctx, `INSERT INTO wb_inbox (id, user_id, kind, team_id, event_id, actor_id, create_at) VALUES ($1,$2,$3,$4,$5,$2,1)`,
		model.NewId(), model.NewId(), kind, e.team, eventID)
	require.NoError(t, err)
}

func TestEnsurePersonalCalendar(t *testing.T) {
	e := newCalEnv(t)
	a, err := e.s.EnsurePersonalCalendar(e.ctx, e.team, e.user)
	require.NoError(t, err)
	assert.Equal(t, e.user, a.OwnerID)
	assert.Equal(t, e.team, a.TeamID)
	assert.Equal(t, "Personal", a.Name)
	assert.Regexp(t, `^#[0-9a-f]{6}$`, a.Color)
	b, err := e.s.EnsurePersonalCalendar(e.ctx, e.team, e.user)
	require.NoError(t, err)
	assert.Equal(t, a, b, "idempotent")

	other, err := e.s.EnsurePersonalCalendar(e.ctx, e.team, model.NewId())
	require.NoError(t, err)
	assert.NotEqual(t, a.ID, other.ID)
	otherTeam, err := e.s.EnsurePersonalCalendar(e.ctx, model.NewId(), e.user)
	require.NoError(t, err)
	assert.NotEqual(t, a.ID, otherTeam.ID)

	_, err = e.s.EnsurePersonalCalendar(e.ctx, "bad", e.user)
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.EnsurePersonalCalendar(e.ctx, e.team, "")
	assert.ErrorIs(t, err, ErrInvalid)
}

func TestEnsurePersonalCalendarConcurrent(t *testing.T) {
	e := newCalEnv(t)
	ids := make([]string, 10)
	var wg sync.WaitGroup
	for i := range ids {
		wg.Add(1)
		go func() {
			defer wg.Done()
			c, err := e.s.EnsurePersonalCalendar(e.ctx, e.team, e.user)
			if assert.NoError(t, err) {
				ids[i] = c.ID
			}
		}()
	}
	wg.Wait()
	for _, id := range ids {
		assert.Equal(t, ids[0], id)
	}
	var n int
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_calendars WHERE team_id=$1 AND owner_id=$2`, e.team, e.user).Scan(&n))
	assert.Equal(t, 1, n)
}

func TestListCalendars(t *testing.T) {
	e := newCalEnv(t)
	empty, err := e.s.ListCalendars(e.ctx, model.NewId(), e.user)
	require.NoError(t, err)
	require.Len(t, empty, 1, "the personal calendar is ensured")
	assert.Equal(t, e.user, empty[0].OwnerID)

	for _, n := range []string{"beta", "Alpha", "gamma"} {
		_, err = e.s.CreateCalendar(e.ctx, e.team, e.user, n, "")
		require.NoError(t, err)
	}
	mine, err := e.s.ListCalendars(e.ctx, e.team, e.user)
	require.NoError(t, err)
	var names []string
	for _, c := range mine {
		names = append(names, c.Name)
	}
	assert.Equal(t, []string{"Personal", "Alpha", "beta", "gamma"}, names, "personal first, then by name")
	assert.Equal(t, e.user, mine[0].OwnerID)

	other := model.NewId()
	theirs, err := e.s.ListCalendars(e.ctx, e.team, other)
	require.NoError(t, err)
	require.Len(t, theirs, 4)
	assert.Equal(t, other, theirs[0].OwnerID)
	for _, c := range theirs {
		assert.NotEqual(t, e.user, c.OwnerID, "personal calendars are private")
	}

	// A team calendar named like a personal one is fine, and sorts after the personal one.
	_, err = e.s.CreateCalendar(e.ctx, e.team, e.user, "Personal", "")
	require.NoError(t, err)
	both, err := e.s.ListCalendars(e.ctx, e.team, e.user)
	require.NoError(t, err)
	assert.Equal(t, e.user, both[0].OwnerID)
}

func TestCreateCalendarValidation(t *testing.T) {
	e := newCalEnv(t)
	create := func(name, color string) error {
		_, err := e.s.CreateCalendar(e.ctx, e.team, e.user, name, color)
		return err
	}
	assert.NoError(t, create(strings.Repeat("a", 64), "#AbCdEf"))
	assert.ErrorIs(t, create(strings.Repeat("a", 65), ""), ErrInvalid)
	assert.NoError(t, create(strings.Repeat("😀", 64), ""), "64 runes of emoji")
	assert.ErrorIs(t, create(strings.Repeat("😀", 65), ""), ErrInvalid)
	assert.ErrorIs(t, create("", ""), ErrInvalid)
	assert.ErrorIs(t, create("   ", ""), ErrInvalid)
	assert.ErrorIs(t, create("a\x00b", ""), ErrInvalid)
	assert.ErrorIs(t, create("a\xffb", ""), ErrInvalid)
	for _, c := range []string{"red", "#fff", "#12345", "#1234567", "123456", "#12345g", " #123456"} {
		assert.ErrorIs(t, create("c"+c, c), ErrInvalid, c)
	}
	_, err := e.s.CreateCalendar(e.ctx, "bad", e.user, "x", "")
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.CreateCalendar(e.ctx, e.team, "bad", "x", "")
	assert.ErrorIs(t, err, ErrInvalid)

	c, err := e.s.CreateCalendar(e.ctx, e.team, e.user, "  Trimmed  ", "")
	require.NoError(t, err)
	assert.Equal(t, "Trimmed", c.Name)
	assert.Equal(t, defaultCalendarColor, c.Color)
	assert.Empty(t, c.OwnerID)
	assert.Equal(t, e.user, c.CreatedBy)
	got, err := e.s.GetCalendar(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, c, got)

	assert.ErrorIs(t, create("TRIMMED", ""), ErrConflict, "case-insensitive duplicate")
	_, err = e.s.CreateCalendar(e.ctx, model.NewId(), e.user, "Trimmed", "")
	assert.NoError(t, err, "other teams may reuse the name")
}

func TestGetCalendarNotFound(t *testing.T) {
	e := newCalEnv(t)
	_, err := e.s.GetCalendar(e.ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestPatchCalendar(t *testing.T) {
	e := newCalEnv(t)
	c, err := e.s.CreateCalendar(e.ctx, e.team, e.user, "Work", "#112233")
	require.NoError(t, err)
	other, err := e.s.CreateCalendar(e.ctx, e.team, e.user, "Home", "")
	require.NoError(t, err)

	same, changed, err := e.s.PatchCalendar(e.ctx, c.ID, CalendarPatch{Name: ptr("Work"), Color: ptr("#112233")})
	require.NoError(t, err)
	assert.False(t, changed)
	assert.Equal(t, c.UpdateAt, same.UpdateAt)
	_, changed, err = e.s.PatchCalendar(e.ctx, c.ID, CalendarPatch{})
	require.NoError(t, err)
	assert.False(t, changed)
	_, changed, err = e.s.PatchCalendar(e.ctx, c.ID, CalendarPatch{Name: ptr("  Work  ")})
	require.NoError(t, err)
	assert.False(t, changed, "trimmed to the same name")

	got, changed, err := e.s.PatchCalendar(e.ctx, c.ID, CalendarPatch{Color: ptr("#ABCDEF")})
	require.NoError(t, err)
	assert.True(t, changed)
	assert.Equal(t, "#abcdef", got.Color, "stored lower-cased")
	assert.GreaterOrEqual(t, got.UpdateAt, c.UpdateAt)
	got, changed, err = e.s.PatchCalendar(e.ctx, c.ID, CalendarPatch{Name: ptr("Job")})
	require.NoError(t, err)
	assert.True(t, changed)
	assert.Equal(t, "Job", got.Name)
	reread, err := e.s.GetCalendar(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, got, reread)

	_, _, err = e.s.PatchCalendar(e.ctx, c.ID, CalendarPatch{Name: ptr("home")})
	assert.ErrorIs(t, err, ErrConflict)
	_, _, err = e.s.PatchCalendar(e.ctx, c.ID, CalendarPatch{Name: ptr(strings.Repeat("a", 65))})
	assert.ErrorIs(t, err, ErrInvalid)
	_, _, err = e.s.PatchCalendar(e.ctx, c.ID, CalendarPatch{Color: ptr("blue")})
	assert.ErrorIs(t, err, ErrInvalid)
	_, _, err = e.s.PatchCalendar(e.ctx, model.NewId(), CalendarPatch{Name: ptr("x")})
	assert.ErrorIs(t, err, ErrNotFound)
	// A rejected patch applies nothing.
	still, err := e.s.GetCalendar(e.ctx, other.ID)
	require.NoError(t, err)
	assert.Equal(t, other, still)

	// A personal calendar can be renamed to any name, even a team calendar's.
	p, err := e.s.EnsurePersonalCalendar(e.ctx, e.team, e.user)
	require.NoError(t, err)
	_, changed, err = e.s.PatchCalendar(e.ctx, p.ID, CalendarPatch{Name: ptr("Job")})
	require.NoError(t, err)
	assert.True(t, changed)
}

func ptr(s string) *string { return &s }

func TestDeleteCalendar(t *testing.T) {
	e := newCalEnv(t)
	p, err := e.s.EnsurePersonalCalendar(e.ctx, e.team, e.user)
	require.NoError(t, err)
	assert.ErrorIs(t, e.s.DeleteCalendar(e.ctx, p.ID), ErrInvalid)
	_, err = e.s.GetCalendar(e.ctx, p.ID)
	assert.NoError(t, err, "personal calendar survives")
	assert.ErrorIs(t, e.s.DeleteCalendar(e.ctx, model.NewId()), ErrNotFound)

	doomed, err := e.s.CreateCalendar(e.ctx, e.team, e.user, "Doomed", "")
	require.NoError(t, err)
	keep, err := e.s.CreateCalendar(e.ctx, e.team, e.user, "Keep", "")
	require.NoError(t, err)
	e1, e2 := e.event(t, doomed.ID), e.event(t, doomed.ID)
	kept := e.event(t, keep.ID)
	e.inbox(t, "event", e1)
	e.inbox(t, "event", e2)
	e.inbox(t, "event", kept)
	e.inbox(t, "doc", "")
	e.inbox(t, "issue", "")
	assert.Equal(t, 5, countRows(t, e.s, "wb_inbox"))

	require.NoError(t, e.s.DeleteCalendar(e.ctx, doomed.ID))
	_, err = e.s.GetCalendar(e.ctx, doomed.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.Equal(t, 1, countRows(t, e.s, "wb_events"))
	assert.Equal(t, 1, countRows(t, e.s, "wb_event_participants"))
	assert.Equal(t, 3, countRows(t, e.s, "wb_inbox"), "only the doomed events' rows go")
	var n int
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_inbox WHERE kind IN ('doc','issue') AND team_id = $1`, e.team).Scan(&n))
	assert.Equal(t, 2, n, "doc and issue rows of the same team survive")
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_events WHERE id = $1`, kept).Scan(&n))
	assert.Equal(t, 1, n)

	// The name is free again.
	_, err = e.s.CreateCalendar(e.ctx, e.team, e.user, "doomed", "")
	assert.NoError(t, err)
}

func TestCalendarSchemaConstraints(t *testing.T) {
	e := newCalEnv(t)
	c, err := e.s.CreateCalendar(e.ctx, e.team, e.user, "C", "")
	require.NoError(t, err)
	ins := func(start, end int64, vis string) error {
		_, err := e.s.db.ExecContext(e.ctx, `INSERT INTO wb_events (id, calendar_id, team_id, title, start_at, end_at, visibility, created_by, updated_by, create_at, update_at)
			VALUES ($1,$2,$3,'E',$4,$5,$6,$7,$7,1,1)`, model.NewId(), c.ID, e.team, start, end, vis, e.user)
		return err
	}
	assert.NoError(t, ins(1, 2, "team"))
	assert.Error(t, ins(2, 2, "team"), "end must be after start")
	assert.Error(t, ins(1, 2, "secret"), "visibility is team or private")
	_, err = e.s.db.ExecContext(e.ctx, `INSERT INTO wb_events (id, calendar_id, team_id, title, start_at, end_at, created_by, updated_by, create_at, update_at)
		VALUES ($1,$2,$3,'E',1,2,$4,$4,1,1)`, model.NewId(), model.NewId(), e.team, e.user)
	assert.Error(t, err, "calendar must exist")
	e.inbox(t, "event", "")
}
