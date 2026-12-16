package store

import (
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// 3b.7.26: the default calendar colour is #205dc2; rows stored with the old
// default (#1c58d9) are never rewritten (no migration).

const ccOldDefault = "#1c58d9"

func ccInsertRaw(t *testing.T, e *calEnv, owner, name, color string) string {
	t.Helper()
	id := model.NewId()
	_, err := e.s.db.ExecContext(e.ctx, `INSERT INTO wb_calendars (`+calendarColsList+`) VALUES ($1,$2,$3,$4,$5,$6,1,1)`,
		id, e.team, owner, name, color, e.user)
	require.NoError(t, err)
	return id
}

func ccStoredColor(t *testing.T, e *calEnv, id string) string {
	t.Helper()
	var c string
	require.NoError(t, e.s.db.QueryRow(`SELECT color FROM wb_calendars WHERE id = $1`, id).Scan(&c))
	return c
}

func TestCcDefaultCalendarColorConstant(t *testing.T) {
	assert.Equal(t, "#205dc2", defaultCalendarColor)
	assert.Regexp(t, calendarColorPatternS, defaultCalendarColor, "default must pass the store and DB colour check")
}

func TestCcCreateCalendarNoColourGetsNewDefault(t *testing.T) {
	e := newCalEnv(t)
	c, err := e.s.CreateCalendar(e.ctx, e.team, e.user, "Team cal", "")
	require.NoError(t, err)
	assert.Equal(t, "#205dc2", c.Color, "empty string is treated as missing and gets the default")
	assert.Equal(t, "#205dc2", ccStoredColor(t, e, c.ID))
}

func TestCcCreateCalendarExplicitColourKept(t *testing.T) {
	e := newCalEnv(t)
	for i, col := range []string{ccOldDefault, "#000000", "#FFFFFF", "#205dc2"} {
		c, err := e.s.CreateCalendar(e.ctx, e.team, e.user, "Cal "+string(rune('a'+i)), col)
		require.NoError(t, err, col)
		want := map[string]string{"#FFFFFF": "#ffffff"}[col]
		if want == "" {
			want = col
		}
		assert.Equal(t, want, c.Color, "explicit colour %q is kept (lower-cased)", col)
		assert.Equal(t, want, ccStoredColor(t, e, c.ID))
	}
}

func TestCcCreateCalendarWhitespaceColourNotDefaulted(t *testing.T) {
	e := newCalEnv(t)
	// Only "" means "missing"; whitespace is a malformed colour, not a default request.
	for _, col := range []string{" ", "#205dc2 ", "205dc2"} {
		_, err := e.s.CreateCalendar(e.ctx, e.team, e.user, "WS", col)
		assert.ErrorIs(t, err, ErrInvalid, "colour %q", col)
	}
}

func TestCcNewPersonalCalendarGetsNewDefault(t *testing.T) {
	e := newCalEnv(t)
	p, err := e.s.EnsurePersonalCalendar(e.ctx, e.team, e.user)
	require.NoError(t, err)
	assert.Equal(t, "#205dc2", p.Color)
}

func TestCcExistingOldColourTeamCalendarNotRewritten(t *testing.T) {
	e := newCalEnv(t)
	id := ccInsertRaw(t, e, "", "Legacy", ccOldDefault)

	got, err := e.s.GetCalendar(e.ctx, id)
	require.NoError(t, err)
	assert.Equal(t, ccOldDefault, got.Color, "get returns the stored colour")

	list, err := e.s.ListCalendars(e.ctx, e.team, e.user)
	require.NoError(t, err)
	found := false
	for _, c := range list {
		if c.ID == id {
			found = true
			assert.Equal(t, ccOldDefault, c.Color, "list returns the stored colour")
		}
	}
	assert.True(t, found)
	assert.Equal(t, ccOldDefault, ccStoredColor(t, e, id), "read/list must not rewrite the row")
}

func TestCcExistingOldColourPersonalCalendarNotRewritten(t *testing.T) {
	e := newCalEnv(t)
	id := ccInsertRaw(t, e, e.user, personalCalendarName, ccOldDefault)

	// Ensure is an upsert with DO NOTHING; it must not reset the colour.
	p, err := e.s.EnsurePersonalCalendar(e.ctx, e.team, e.user)
	require.NoError(t, err)
	assert.Equal(t, id, p.ID)
	assert.Equal(t, ccOldDefault, p.Color)

	list, err := e.s.ListCalendars(e.ctx, e.team, e.user)
	require.NoError(t, err)
	require.NotEmpty(t, list)
	assert.Equal(t, id, list[0].ID, "personal calendar is listed first")
	assert.Equal(t, ccOldDefault, list[0].Color)
	assert.Equal(t, ccOldDefault, ccStoredColor(t, e, id))
}

func TestCcPatchCalendarUnrelatedFieldKeepsOldColour(t *testing.T) {
	e := newCalEnv(t)
	id := ccInsertRaw(t, e, "", "Legacy2", ccOldDefault)
	got, changed, err := e.s.PatchCalendar(e.ctx, id, CalendarPatch{Name: ptr("Renamed")})
	require.NoError(t, err)
	assert.True(t, changed)
	assert.Equal(t, ccOldDefault, got.Color, "a name-only patch must not apply the new default")
	assert.Equal(t, ccOldDefault, ccStoredColor(t, e, id))
}
