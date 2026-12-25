package store

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"sort"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- helpers (ce prefix) ----

func ceCreate(t *testing.T, e *calEnv, name string) *Calendar {
	t.Helper()
	c, err := e.s.CreateCalendar(e.ctx, e.team, e.user, name, "")
	require.NoError(t, err)
	return c
}

func ceInsertEvent(e *calEnv, id, calID string, start, end int64, vis, rrule, desc string) error {
	_, err := e.s.db.ExecContext(e.ctx, `INSERT INTO wb_events (id, calendar_id, team_id, title, description, start_at, end_at, rrule, visibility, created_by, updated_by, create_at, update_at)
		VALUES ($1,$2,$3,'E',$4,$5,$6,$7,$8,$9,$9,1,1)`, id, calID, e.team, desc, start, end, rrule, vis, e.user)
	return err
}

func ceInbox(t *testing.T, e *calEnv, kind, eventID string) string {
	t.Helper()
	id := model.NewId()
	_, err := e.s.db.ExecContext(e.ctx, `INSERT INTO wb_inbox (id, user_id, kind, team_id, event_id, actor_id, create_at) VALUES ($1,$2,$3,$4,$5,$2,1)`,
		id, model.NewId(), kind, e.team, eventID)
	require.NoError(t, err)
	return id
}

func ceExists(t *testing.T, s *Store, table, id string) bool {
	t.Helper()
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM `+table+` WHERE id = $1`, id).Scan(&n))
	return n == 1
}

func ceNames(cs []*Calendar) []string {
	out := make([]string, len(cs))
	for i, c := range cs {
		out[i] = c.Name
	}
	return out
}

// ---- concurrency ----

func TestCeCreateSameNameConcurrent(t *testing.T) {
	e := newCalEnv(t)
	names := []string{"Shared", "SHARED", "shared", "sHaReD", "ShArEd", "Shared ", " shared", "SHAred", "shaRED", "sharED"}
	errs := make([]error, len(names))
	var wg sync.WaitGroup
	for i, n := range names {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, errs[i] = e.s.CreateCalendar(e.ctx, e.team, e.user, n, "")
		}()
	}
	wg.Wait()
	ok := 0
	for _, err := range errs {
		if err == nil {
			ok++
			continue
		}
		assert.ErrorIs(t, err, ErrConflict, "a lost race must be ErrConflict, not a raw unique violation: %v", err)
	}
	assert.Equal(t, 1, ok)
	list, err := e.s.ListCalendars(e.ctx, e.team, e.user)
	require.NoError(t, err)
	assert.Len(t, list, 2, "personal + one team calendar")
}

func TestCePatchRenameSameNameConcurrent(t *testing.T) {
	e := newCalEnv(t)
	cals := make([]*Calendar, 10)
	for i := range cals {
		cals[i] = ceCreate(t, e, fmt.Sprintf("Cal %d", i))
	}
	targets := []string{"Target", "TARGET", "target", "tArGeT", "TaRgEt", "TARget", "tarGET", "Target", "target ", " TARGET"}
	errs := make([]error, len(cals))
	var wg sync.WaitGroup
	for i := range cals {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, _, errs[i] = e.s.PatchCalendar(e.ctx, cals[i].ID, CalendarPatch{Name: ptr(targets[i])})
		}()
	}
	wg.Wait()
	ok := 0
	for _, err := range errs {
		if err == nil {
			ok++
			continue
		}
		assert.ErrorIs(t, err, ErrConflict, "%v", err)
	}
	assert.Equal(t, 1, ok)
	var n int
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_calendars WHERE team_id=$1 AND lower(name)='target'`, e.team).Scan(&n))
	assert.Equal(t, 1, n)
}

func TestCeDeleteAndPatchConcurrent(t *testing.T) {
	for round := 0; round < 5; round++ {
		e := newCalEnv(t)
		c := ceCreate(t, e, "Racy")
		var delErr, patchErr error
		var wg sync.WaitGroup
		wg.Add(2)
		go func() { defer wg.Done(); delErr = e.s.DeleteCalendar(e.ctx, c.ID) }()
		go func() {
			defer wg.Done()
			_, _, patchErr = e.s.PatchCalendar(e.ctx, c.ID, CalendarPatch{Name: ptr("Renamed"), Color: ptr("#000000")})
		}()
		wg.Wait()
		assert.NoError(t, delErr, "delete wins or follows the patch")
		if patchErr != nil {
			assert.ErrorIs(t, patchErr, ErrNotFound, "patch after delete")
		}
		_, err := e.s.GetCalendar(e.ctx, c.ID)
		assert.ErrorIs(t, err, ErrNotFound)
	}
}

func TestCeDeleteConcurrent(t *testing.T) {
	e := newCalEnv(t)
	c := ceCreate(t, e, "Doomed")
	ev := e.event(t, c.ID)
	ceInbox(t, e, "event", ev)
	errs := make([]error, 6)
	var wg sync.WaitGroup
	for i := range errs {
		wg.Add(1)
		go func() { defer wg.Done(); errs[i] = e.s.DeleteCalendar(e.ctx, c.ID) }()
	}
	wg.Wait()
	ok := 0
	for _, err := range errs {
		if err == nil {
			ok++
			continue
		}
		assert.True(t, errors.Is(err, ErrNotFound) || errors.Is(err, ErrRetry), "%v", err)
	}
	assert.Equal(t, 1, ok)
	assert.Equal(t, 0, countRows(t, e.s, "wb_events"))
	assert.Equal(t, 0, countRows(t, e.s, "wb_inbox"))
}

func TestCeEnsureRacesListNewUser(t *testing.T) {
	e := newCalEnv(t)
	ceCreate(t, e, "Team cal")
	ids := make([]string, 12)
	var wg sync.WaitGroup
	for i := range ids {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if i%2 == 0 {
				c, err := e.s.EnsurePersonalCalendar(e.ctx, e.team, e.user)
				if assert.NoError(t, err) {
					ids[i] = c.ID
				}
				return
			}
			l, err := e.s.ListCalendars(e.ctx, e.team, e.user)
			if assert.NoError(t, err) && assert.Len(t, l, 2) {
				assert.Equal(t, e.user, l[0].OwnerID)
				ids[i] = l[0].ID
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

// ---- names ----

func TestCeNameUnicodeCaseFolding(t *testing.T) {
	e := newCalEnv(t)
	var ctype string
	require.NoError(t, e.s.db.QueryRow(`SELECT datctype FROM pg_database WHERE datname = current_database()`).Scan(&ctype))
	t.Logf("database LC_CTYPE = %q", ctype)

	ceCreate(t, e, "Été")
	require.True(t, strings.EqualFold("Été", "éTÉ"), "Go folds É and é")
	_, err := e.s.CreateCalendar(e.ctx, e.team, e.user, "éTÉ", "")
	assert.ErrorIs(t, err, ErrConflict, "Postgres lower() must fold É/é like Go (LC_CTYPE %q)", ctype)

	ceCreate(t, e, "Ωmega")
	_, err = e.s.CreateCalendar(e.ctx, e.team, e.user, "ωMEGA", "")
	assert.ErrorIs(t, err, ErrConflict, "Greek capital/small omega")
}

func TestCeNameTurkishDottedI(t *testing.T) {
	e := newCalEnv(t)
	c := ceCreate(t, e, "İstanbul")
	assert.Equal(t, "İstanbul", c.Name, "stored verbatim")
	_, err := e.s.CreateCalendar(e.ctx, e.team, e.user, "istanbul", "")
	if err != nil {
		assert.ErrorIs(t, err, ErrConflict)
	}
	t.Logf("Go EqualFold(İstanbul, istanbul)=%v; Postgres treats them as duplicate: %v",
		strings.EqualFold("İstanbul", "istanbul"), errors.Is(err, ErrConflict))
	_, err = e.s.CreateCalendar(e.ctx, e.team, e.user, "İSTANBUL", "")
	assert.ErrorIs(t, err, ErrConflict, "same capital İ, ASCII rest differs only in case")
}

func TestCeNameWhitespace(t *testing.T) {
	e := newCalEnv(t)
	for _, n := range []string{" ", "\t", "\n", "\r\n", " \t\n ", " ", "　", " "} {
		_, err := e.s.CreateCalendar(e.ctx, e.team, e.user, n, "")
		assert.ErrorIs(t, err, ErrInvalid, "%q is blank after trim", n)
	}
	c := ceCreate(t, e, " \t Lead and trail \n ")
	assert.Equal(t, "Lead and trail", c.Name)

	c = ceCreate(t, e, "line1\nline2\tcol")
	assert.Equal(t, "line1\nline2\tcol", c.Name, "internal newline and tab are kept (not rejected)")

	// Format characters (Cf) do not make a name visible: a name of only those is invalid.
	for _, blank := range []string{"\u200b", "\u200b\u200d \ufeff", " \u200c "} {
		_, err := e.s.CreateCalendar(e.ctx, e.team, e.user, blank, "")
		assert.ErrorIs(t, err, ErrInvalid, "%q", blank)
	}
	zwj := ceCreate(t, e, "a‍b")
	assert.Equal(t, "a‍b", zwj.Name)
	_, err := e.s.CreateCalendar(e.ctx, e.team, e.user, "ab", "")
	assert.NoError(t, err, "ab and a<ZWJ>b are distinct names")
}

func TestCeNameLengthBoundaries(t *testing.T) {
	e := newCalEnv(t)
	n64 := strings.Repeat("😀", 63) + "x"
	c := ceCreate(t, e, "  "+n64+"  ")
	assert.Equal(t, n64, c.Name, "padding does not count toward 64")
	assert.Len(t, c.Name, 63*4+1)
	got, err := e.s.GetCalendar(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, n64, got.Name, "256-byte name round-trips in VARCHAR(64)")

	_, err = e.s.CreateCalendar(e.ctx, e.team, e.user, " "+strings.Repeat("😀", 65)+" ", "")
	assert.ErrorIs(t, err, ErrInvalid)

	// combining marks count as runes
	comb := strings.Repeat("é", 32) // 64 runes
	ceCreate(t, e, comb)
	_, err = e.s.CreateCalendar(e.ctx, e.team, e.user, comb+"e", "")
	assert.ErrorIs(t, err, ErrInvalid, "65 runes")

	_, _, err = e.s.PatchCalendar(e.ctx, c.ID, CalendarPatch{Name: ptr(strings.Repeat("b", 65))})
	assert.ErrorIs(t, err, ErrInvalid)
	_, ch, err := e.s.PatchCalendar(e.ctx, c.ID, CalendarPatch{Name: ptr(strings.Repeat("b", 64))})
	assert.NoError(t, err)
	assert.True(t, ch)
}

func TestCeTeamCalendarNamedPersonal(t *testing.T) {
	e := newCalEnv(t)
	_, err := e.s.EnsurePersonalCalendar(e.ctx, e.team, e.user)
	require.NoError(t, err)
	tc, err := e.s.CreateCalendar(e.ctx, e.team, e.user, "Personal", "")
	require.NoError(t, err, "team calendar may be named Personal")
	assert.Empty(t, tc.OwnerID)
	_, err = e.s.CreateCalendar(e.ctx, e.team, e.user, "personal", "")
	assert.ErrorIs(t, err, ErrConflict, "but only once per team")
	l, err := e.s.ListCalendars(e.ctx, e.team, e.user)
	require.NoError(t, err)
	require.Len(t, l, 2)
	assert.Equal(t, e.user, l[0].OwnerID, "the real personal calendar sorts first")
	assert.Equal(t, tc.ID, l[1].ID)
}

func TestCeRenameOwnNameDifferentCase(t *testing.T) {
	e := newCalEnv(t)
	c := ceCreate(t, e, "Roadmap")
	got, changed, err := e.s.PatchCalendar(e.ctx, c.ID, CalendarPatch{Name: ptr("ROADMAP")})
	require.NoError(t, err, "no conflict with itself")
	assert.True(t, changed, "case change is a change")
	assert.Equal(t, "ROADMAP", got.Name)
	_, changed, err = e.s.PatchCalendar(e.ctx, c.ID, CalendarPatch{Name: ptr(" ROADMAP ")})
	require.NoError(t, err)
	assert.False(t, changed)
}

func TestCePatchNameInvalidLeavesRow(t *testing.T) {
	e := newCalEnv(t)
	c := ceCreate(t, e, "Keep")
	for _, n := range []string{"", "   ", "a\x00b", "a\xffb"} {
		_, _, err := e.s.PatchCalendar(e.ctx, c.ID, CalendarPatch{Name: ptr(n), Color: ptr("#000000")})
		assert.ErrorIs(t, err, ErrInvalid, "%q", n)
	}
	got, err := e.s.GetCalendar(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, c, got, "a rejected patch writes nothing, colour included")
}

// ---- colour ----

func TestCeColor(t *testing.T) {
	e := newCalEnv(t)
	up, err := e.s.CreateCalendar(e.ctx, e.team, e.user, "Up", "#ABCDEF")
	require.NoError(t, err)
	assert.Equal(t, "#abcdef", up.Color, "colour is stored lower-cased")
	lo, err := e.s.CreateCalendar(e.ctx, e.team, e.user, "Lo", "#abcdef")
	require.NoError(t, err)
	assert.Equal(t, "#abcdef", lo.Color)

	for i, col := range []string{"#abc", "abcdef", "#GGGGGG", "#abcdef\n", "\n#abcdef", " #abcdef", "#abcdef ", "#abcdeff", "#abcde", "##abcdef", "#ａｂｃｄｅｆ", "#abcdef\x00"} {
		_, err := e.s.CreateCalendar(e.ctx, e.team, e.user, fmt.Sprintf("C%d", i), col)
		assert.ErrorIs(t, err, ErrInvalid, "create %q", col)
		_, _, err = e.s.PatchCalendar(e.ctx, up.ID, CalendarPatch{Color: ptr(col)})
		assert.ErrorIs(t, err, ErrInvalid, "patch %q", col)
	}

	_, _, err = e.s.PatchCalendar(e.ctx, up.ID, CalendarPatch{Color: ptr("")})
	assert.ErrorIs(t, err, ErrInvalid, "empty patch colour is invalid (create defaults it; asymmetric)")

	_, changed, err := e.s.PatchCalendar(e.ctx, up.ID, CalendarPatch{Color: ptr("#abcdef")})
	require.NoError(t, err)
	assert.False(t, changed, "case-only colour change is a no-op")

	got, err := e.s.GetCalendar(e.ctx, up.ID)
	require.NoError(t, err)
	assert.Equal(t, "#abcdef", got.Color)
}

// ---- personal calendar ----

func TestCePersonalCalendar(t *testing.T) {
	e := newCalEnv(t)
	p, err := e.s.EnsurePersonalCalendar(e.ctx, e.team, e.user)
	require.NoError(t, err)

	got, changed, err := e.s.PatchCalendar(e.ctx, p.ID, CalendarPatch{Name: ptr("My stuff"), Color: ptr("#112233")})
	require.NoError(t, err, "store allows rename of personal (owner check is the API's)")
	assert.True(t, changed)
	assert.Equal(t, e.user, got.OwnerID)

	tc := ceCreate(t, e, "Clash")
	_, _, err = e.s.PatchCalendar(e.ctx, p.ID, CalendarPatch{Name: ptr("clash")})
	assert.NoError(t, err, "personal names are outside the team-name unique index")
	_, err = e.s.CreateCalendar(e.ctx, e.team, e.user, "My Stuff", "")
	assert.NoError(t, err, "team calendar may reuse a personal calendar's name")

	assert.ErrorIs(t, e.s.DeleteCalendar(e.ctx, p.ID), ErrInvalid)
	ev := e.event(t, p.ID)
	assert.ErrorIs(t, e.s.DeleteCalendar(e.ctx, p.ID), ErrInvalid)
	assert.True(t, ceExists(t, e.s, "wb_events", ev), "personal events survive a refused delete")
	assert.True(t, ceExists(t, e.s, "wb_calendars", tc.ID))

	// Ensure after rename returns the same row, not a new "Personal"
	again, err := e.s.EnsurePersonalCalendar(e.ctx, e.team, e.user)
	require.NoError(t, err)
	assert.Equal(t, p.ID, again.ID)
	assert.Equal(t, "clash", again.Name)
}

func TestCePersonalScoping(t *testing.T) {
	e := newCalEnv(t)
	teamB := model.NewId()
	pa, err := e.s.EnsurePersonalCalendar(e.ctx, e.team, e.user)
	require.NoError(t, err)
	lb, err := e.s.ListCalendars(e.ctx, teamB, e.user)
	require.NoError(t, err)
	require.Len(t, lb, 1)
	assert.NotEqual(t, pa.ID, lb[0].ID, "team A personal is not listed in team B")
	assert.Equal(t, teamB, lb[0].TeamID)

	u2 := model.NewId()
	p2, err := e.s.EnsurePersonalCalendar(e.ctx, e.team, u2)
	require.NoError(t, err)
	assert.NotEqual(t, pa.ID, p2.ID)
	assert.Equal(t, u2, p2.CreatedBy)
	la, err := e.s.ListCalendars(e.ctx, e.team, e.user)
	require.NoError(t, err)
	require.Len(t, la, 1, "other user's personal is not listed")
	assert.Equal(t, pa.ID, la[0].ID)
}

func TestCeInvalidOwnerAndTeamIDs(t *testing.T) {
	e := newCalEnv(t)
	bad := []string{"", "x", strings.Repeat("a", 25), strings.Repeat("a", 27), "'; DROP TABLE wb_calendars; --", "a\x00" + strings.Repeat("a", 24)}
	for _, b := range bad {
		_, err := e.s.EnsurePersonalCalendar(e.ctx, e.team, b)
		assert.ErrorIs(t, err, ErrInvalid, "ensure user %q", b)
		_, err = e.s.EnsurePersonalCalendar(e.ctx, b, e.user)
		assert.ErrorIs(t, err, ErrInvalid, "ensure team %q", b)
		_, err = e.s.ListCalendars(e.ctx, b, e.user)
		assert.ErrorIs(t, err, ErrInvalid, "list team %q", b)
		_, err = e.s.ListCalendars(e.ctx, e.team, b)
		assert.ErrorIs(t, err, ErrInvalid, "list user %q", b)
		_, err = e.s.CreateCalendar(e.ctx, b, e.user, "N", "")
		assert.ErrorIs(t, err, ErrInvalid, "create team %q", b)
		_, err = e.s.CreateCalendar(e.ctx, e.team, b, "N", "")
		assert.ErrorIs(t, err, ErrInvalid, "create actor %q", b)
	}
	assert.Equal(t, 0, countRows(t, e.s, "wb_calendars"))
}

// ---- calendar ids ----

func TestCeCalendarIDNotFound(t *testing.T) {
	e := newCalEnv(t)
	ceCreate(t, e, "Exists")
	ids := []string{"", model.NewId(), strings.Repeat("a", 25), strings.Repeat("a", 27), "' OR '1'='1", "%", "*"}
	for _, id := range ids {
		_, err := e.s.GetCalendar(e.ctx, id)
		assert.ErrorIs(t, err, ErrNotFound, "get %q", id)
		_, _, err = e.s.PatchCalendar(e.ctx, id, CalendarPatch{Name: ptr("X")})
		assert.ErrorIs(t, err, ErrNotFound, "patch %q", id)
		_, _, err = e.s.PatchCalendar(e.ctx, id, CalendarPatch{})
		assert.ErrorIs(t, err, ErrNotFound, "empty patch %q", id)
		assert.ErrorIs(t, e.s.DeleteCalendar(e.ctx, id), ErrNotFound, "delete %q", id)
	}
	assert.Equal(t, 1, countRows(t, e.s, "wb_calendars"))
}

// Bytes Postgres cannot accept as a parameter must not leak a raw driver error.
func TestCeCalendarIDUnstorableBytes(t *testing.T) {
	e := newCalEnv(t)
	for _, id := range []string{"a\x00b", "a\xffb"} {
		_, err := e.s.GetCalendar(e.ctx, id)
		assert.True(t, errors.Is(err, ErrNotFound) || errors.Is(err, ErrInvalid), "get %q: %v", id, err)
		_, _, err = e.s.PatchCalendar(e.ctx, id, CalendarPatch{Name: ptr("X")})
		assert.True(t, errors.Is(err, ErrNotFound) || errors.Is(err, ErrInvalid), "patch %q: %v", id, err)
		err = e.s.DeleteCalendar(e.ctx, id)
		assert.True(t, errors.Is(err, ErrNotFound) || errors.Is(err, ErrInvalid), "delete %q: %v", id, err)
	}
}

// ---- delete cascade ----

func TestCeDeleteCascadeScope(t *testing.T) {
	e := newCalEnv(t)
	doomed := ceCreate(t, e, "Doomed")
	kept := ceCreate(t, e, "Kept")
	dEv := e.event(t, doomed.ID)
	dEv2 := e.event(t, doomed.ID)
	kEv := e.event(t, kept.ID)
	gone1 := ceInbox(t, e, "event", dEv)
	gone2 := ceInbox(t, e, "event", dEv2)
	keepOther := ceInbox(t, e, "event", kEv)
	keepBlank := ceInbox(t, e, "event", "")
	keepDoc := ceInbox(t, e, "doc", "")
	keepDangling := ceInbox(t, e, "event", model.NewId())

	require.NoError(t, e.s.DeleteCalendar(e.ctx, doomed.ID))
	assert.False(t, ceExists(t, e.s, "wb_inbox", gone1))
	assert.False(t, ceExists(t, e.s, "wb_inbox", gone2))
	for _, id := range []string{keepOther, keepBlank, keepDoc, keepDangling} {
		assert.True(t, ceExists(t, e.s, "wb_inbox", id), "inbox %s survives", id)
	}
	assert.False(t, ceExists(t, e.s, "wb_events", dEv))
	assert.True(t, ceExists(t, e.s, "wb_events", kEv))
	var n int
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_event_participants WHERE event_id IN ($1,$2)`, dEv, dEv2).Scan(&n))
	assert.Equal(t, 0, n, "participants cascade")
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_event_participants WHERE event_id = $1`, kEv).Scan(&n))
	assert.Equal(t, 1, n)

	assert.ErrorIs(t, e.s.DeleteCalendar(e.ctx, doomed.ID), ErrNotFound, "second delete")

	// name is free again
	_, err := e.s.CreateCalendar(e.ctx, e.team, e.user, "DOOMED", "")
	assert.NoError(t, err)
}

func TestCeDeleteEmptyCalendar(t *testing.T) {
	e := newCalEnv(t)
	c := ceCreate(t, e, "Empty")
	keep := ceInbox(t, e, "event", "")
	require.NoError(t, e.s.DeleteCalendar(e.ctx, c.ID))
	assert.True(t, ceExists(t, e.s, "wb_inbox", keep))
}

// ---- migration / schema ----

func TestCeSchemaInboxKind(t *testing.T) {
	e := newCalEnv(t)
	for _, k := range []string{"mention", "reply", "issue", "doc", "event"} {
		ceInbox(t, e, k, "")
	}
	for _, k := range []string{"garbage", "EVENT", "", "events"} {
		_, err := e.s.db.Exec(`INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at) VALUES ($1,$2,$3,$2,1)`, model.NewId(), model.NewId(), k)
		assert.Error(t, err, "kind %q rejected", k)
	}
	id := model.NewId()
	_, err := e.s.db.Exec(`INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at) VALUES ($1,$2,'event',$2,1)`, id, model.NewId())
	require.NoError(t, err)
	var ev string
	require.NoError(t, e.s.db.QueryRow(`SELECT event_id FROM wb_inbox WHERE id=$1`, id).Scan(&ev))
	assert.Equal(t, "", ev, "event_id defaults to ''")
}

func TestCeSchemaEventChecks(t *testing.T) {
	e := newCalEnv(t)
	c := ceCreate(t, e, "S")
	ins := func(start, end int64, vis, rrule, desc string) error {
		return ceInsertEvent(e, model.NewId(), c.ID, start, end, vis, rrule, desc)
	}
	assert.NoError(t, ins(1, 2, "team", "", ""))
	assert.NoError(t, ins(-5, -4, "private", "", ""), "negative instants ok if ordered")
	assert.Error(t, ins(2, 2, "team", "", ""), "end == start")
	assert.Error(t, ins(3, 2, "team", "", ""), "end < start")
	for _, v := range []string{"Team", "", "public", "PRIVATE"} {
		assert.Error(t, ins(1, 2, v, "", ""), "visibility %q", v)
	}
	assert.NoError(t, ins(1, 2, "team", strings.Repeat("r", 256), ""), "rrule 256")
	assert.Error(t, ins(1, 2, "team", strings.Repeat("r", 257), ""), "rrule 257")
	assert.NoError(t, ins(1, 2, "team", "", strings.Repeat("é", 4000)), "description 4000 chars")
	assert.Error(t, ins(1, 2, "team", "", strings.Repeat("d", 4001)), "description 4001")
	assert.Error(t, ceInsertEvent(e, model.NewId(), model.NewId(), 1, 2, "team", "", ""), "calendar FK")

	var vis, tz, exd string
	var allDay bool
	id := model.NewId()
	_, err := e.s.db.Exec(`INSERT INTO wb_events (id, calendar_id, team_id, title, start_at, end_at, created_by, updated_by, create_at, update_at) VALUES ($1,$2,$3,'T',1,2,$4,$4,1,1)`, id, c.ID, e.team, e.user)
	require.NoError(t, err)
	require.NoError(t, e.s.db.QueryRow(`SELECT visibility, tz, exdates::text, all_day FROM wb_events WHERE id=$1`, id).Scan(&vis, &tz, &exd, &allDay))
	assert.Equal(t, "team", vis)
	assert.Equal(t, "UTC", tz)
	assert.Equal(t, "[]", exd)
	assert.False(t, allDay)
}

func TestCeSchemaParticipantsCascade(t *testing.T) {
	e := newCalEnv(t)
	c := ceCreate(t, e, "P")
	ev := e.event(t, c.ID)
	u := model.NewId()
	_, err := e.s.db.Exec(`INSERT INTO wb_event_participants (event_id, user_id, create_at) VALUES ($1,$2,1)`, ev, u)
	require.NoError(t, err)
	_, err = e.s.db.Exec(`INSERT INTO wb_event_participants (event_id, user_id, create_at) VALUES ($1,$2,1)`, ev, u)
	assert.Error(t, err, "duplicate participant")
	_, err = e.s.db.Exec(`INSERT INTO wb_event_participants (event_id, user_id, create_at) VALUES ($1,$2,1)`, model.NewId(), u)
	assert.Error(t, err, "event FK")
	_, err = e.s.db.Exec(`DELETE FROM wb_events WHERE id=$1`, ev)
	require.NoError(t, err)
	assert.Equal(t, 0, countRows(t, e.s, "wb_event_participants"))
}

func TestCeSchemaCalendarChecks(t *testing.T) {
	e := newCalEnv(t)
	ins := func(owner, name, color string) error {
		_, err := e.s.db.Exec(`INSERT INTO wb_calendars (id, team_id, owner_id, name, color, created_by, create_at, update_at) VALUES ($1,$2,$3,$4,$5,$6,1,1)`,
			model.NewId(), e.team, owner, name, color, e.user)
		return err
	}
	assert.Error(t, ins("", "bad colour", "#abc"))
	assert.Error(t, ins("", "bad colour2", "#abcdeg"))
	assert.Error(t, ins("", strings.Repeat("n", 65), "#000000"), "name VARCHAR(64)")
	require.NoError(t, ins(e.user, "Personal", "#000000"))
	assert.Error(t, ins(e.user, "Personal 2", "#000000"), "one personal per user per team")
	require.NoError(t, ins("", "Dup", "#000000"))
	assert.Error(t, ins("", "DUP", "#000000"), "team name unique case-insensitively")
	assert.NoError(t, ins(model.NewId(), "dup", "#000000"), "personal calendars ignore team-name index")
}

func TestCeMigration000005Idempotent(t *testing.T) {
	s := newProjectStore(t)
	require.NoError(t, s.Migrate(context.Background()))
	require.NoError(t, s.Migrate(context.Background()))
	assert.Equal(t, []int64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20}, versions(t, s))
}

func TestCeMigration000005OnExistingInbox(t *testing.T) {
	ctx := context.Background()
	db := newTestDB(t)
	old := fstest.MapFS{}
	for _, n := range []string{"000001_tracker.up.sql", "000002_inbox.up.sql", "000003_tracker_v2.up.sql", "000004_documents.up.sql"} {
		b, err := fs.ReadFile(migrationFiles, "migrations/"+n)
		require.NoError(t, err)
		old[n] = &fstest.MapFile{Data: b}
	}
	require.NoError(t, migrate(ctx, db, old))
	user := model.NewId()
	for _, k := range []string{"mention", "reply", "issue", "doc"} {
		_, err := db.Exec(`INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at) VALUES ($1,$2,$3,$2,1)`, model.NewId(), user, k)
		require.NoError(t, err)
	}
	_, err := db.Exec(`INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at) VALUES ($1,$2,'event',$2,1)`, model.NewId(), user)
	require.Error(t, err, "event kind not allowed before 000005")

	s := &Store{db: db}
	require.NoError(t, s.Migrate(ctx))
	require.NoError(t, s.Migrate(ctx), "idempotent")
	assert.Equal(t, []int64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20}, versions(t, s))
	var n, blank int
	require.NoError(t, db.QueryRow(`SELECT count(*), count(*) FILTER (WHERE event_id = '') FROM wb_inbox`).Scan(&n, &blank))
	assert.Equal(t, 4, n)
	assert.Equal(t, 4, blank, "existing rows get event_id ''")
	_, err = db.Exec(`INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at) VALUES ($1,$2,'event',$2,1)`, model.NewId(), user)
	assert.NoError(t, err)
}

// ---- list ----

func TestCeList200Ordered(t *testing.T) {
	e := newCalEnv(t)
	want := make([]string, 0, 200)
	for i := 0; i < 200; i++ {
		var n string
		switch i % 3 {
		case 0:
			n = fmt.Sprintf("CAL%03d", 199-i)
		case 1:
			n = fmt.Sprintf("cal%03d", 199-i)
		default:
			n = fmt.Sprintf("Cal%03d", 199-i)
		}
		ceCreate(t, e, n)
		want = append(want, n)
	}
	sort.Slice(want, func(a, b int) bool { return strings.ToLower(want[a]) < strings.ToLower(want[b]) })
	l, err := e.s.ListCalendars(e.ctx, e.team, e.user)
	require.NoError(t, err)
	require.Len(t, l, 201)
	assert.Equal(t, e.user, l[0].OwnerID)
	assert.Equal(t, want, ceNames(l[1:]))
}

func TestCeListNeverNil(t *testing.T) {
	e := newCalEnv(t)
	// other team's calendar and another user's personal in this team must not leak
	_, err := e.s.CreateCalendar(e.ctx, model.NewId(), e.user, "Elsewhere", "")
	require.NoError(t, err)
	_, err = e.s.EnsurePersonalCalendar(e.ctx, e.team, model.NewId())
	require.NoError(t, err)
	l, err := e.s.ListCalendars(e.ctx, e.team, e.user)
	require.NoError(t, err)
	require.NotNil(t, l)
	require.Len(t, l, 1)
	assert.Equal(t, e.user, l[0].OwnerID)
}

// ---- timestamps ----

func TestCeTimestamps(t *testing.T) {
	e := newCalEnv(t)
	before := model.GetMillis()
	c := ceCreate(t, e, "Times")
	assert.GreaterOrEqual(t, c.CreateAt, before)
	assert.Equal(t, c.CreateAt, c.UpdateAt)
	p, err := e.s.EnsurePersonalCalendar(e.ctx, e.team, e.user)
	require.NoError(t, err)
	assert.GreaterOrEqual(t, p.CreateAt, before)
	assert.Equal(t, p.CreateAt, p.UpdateAt)

	time.Sleep(3 * time.Millisecond)
	same, changed, err := e.s.PatchCalendar(e.ctx, c.ID, CalendarPatch{Name: ptr("Times"), Color: ptr(c.Color)})
	require.NoError(t, err)
	assert.False(t, changed)
	assert.Equal(t, c.UpdateAt, same.UpdateAt)
	_, changed, err = e.s.PatchCalendar(e.ctx, c.ID, CalendarPatch{})
	require.NoError(t, err)
	assert.False(t, changed, "empty patch")

	got, changed, err := e.s.PatchCalendar(e.ctx, c.ID, CalendarPatch{Color: ptr("#000001")})
	require.NoError(t, err)
	assert.True(t, changed)
	assert.Greater(t, got.UpdateAt, c.UpdateAt)
	assert.Equal(t, c.CreateAt, got.CreateAt)
	assert.Equal(t, c.CreatedBy, got.CreatedBy)
	assert.Equal(t, c.TeamID, got.TeamID)
	assert.Equal(t, c.OwnerID, got.OwnerID)
	reread, err := e.s.GetCalendar(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, got, reread)
}
