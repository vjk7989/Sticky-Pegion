package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Edge-case tests for the events store (H6.3). Helpers are prefixed "ee".

func eeStr(s string) *string { return &s }
func eeI64(v int64) *int64   { return &v }
func eeBool(v bool) *bool    { return &v }

func eeIDs(n int) []string {
	out := make([]string, n)
	for i := range out {
		out[i] = model.NewId()
	}
	return out
}

func eeSorted(ids []string) []string {
	out := slices.Clone(ids)
	sort.Strings(out)
	return out
}

// eeCal creates a team calendar so a test case can filter on it alone.
func eeCal(t *testing.T, e *evEnv, name string) *Calendar {
	t.Helper()
	c, err := e.s.CreateCalendar(e.ctx, e.team, e.user, name, "")
	require.NoError(t, err)
	return c
}

func eeRange(t *testing.T, e *evEnv, cal *Calendar, from, to int64, limit int) ([]*Event, []EventOccurrence, bool) {
	t.Helper()
	evs, occs, trunc, err := e.s.ListEventRange(e.ctx, e.team, []string{cal.ID}, from, to, e.user, limit)
	require.NoError(t, err)
	return evs, occs, trunc
}

func eeOn(e *evEnv, cal *Calendar, f func(n *NewEvent)) NewEvent {
	n := e.base()
	n.CalendarID = cal.ID
	if f != nil {
		f(&n)
	}
	return n
}

func eeOrphans(t *testing.T, s *Store) int {
	t.Helper()
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT
		(SELECT COUNT(*) FROM wb_event_participants p WHERE NOT EXISTS (SELECT 1 FROM wb_events e WHERE e.id = p.event_id)) +
		(SELECT COUNT(*) FROM wb_inbox i WHERE i.event_id <> '' AND NOT EXISTS (SELECT 1 FROM wb_events e WHERE e.id = i.event_id))`).Scan(&n))
	return n
}

func eeParticipantRows(t *testing.T, s *Store, eventID string) []string {
	t.Helper()
	rows, err := s.db.Query(`SELECT user_id FROM wb_event_participants WHERE event_id = $1 ORDER BY user_id`, eventID)
	require.NoError(t, err)
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var u string
		require.NoError(t, rows.Scan(&u))
		out = append(out, u)
	}
	require.NoError(t, rows.Err())
	return out
}

func eePatch(t *testing.T, e *evEnv, id string, p EventPatch) (*Event, *Event, bool) {
	t.Helper()
	ev, prev, changed, err := e.s.PatchEvent(e.ctx, id, e.user, p)
	require.NoError(t, err)
	return ev, prev, changed
}

// ---- Concurrency ----

func TestEventEdgeConcurrentPatches(t *testing.T) {
	e := newEvEnv(t)
	n := e.base()
	n.ParticipantIDs = eeIDs(3)
	ev := e.create(t, n)

	const workers = 10
	sets := make([][]string, workers)
	for i := range sets {
		sets[i] = eeIDs(3)
	}
	type res struct {
		ev, prev *Event
		err      error
	}
	out := make([]res, workers)
	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			p := EventPatch{Title: eeStr(fmt.Sprintf("T%d", i)), Location: eeStr(fmt.Sprintf("L%d", i)), ParticipantIDs: &sets[i]}
			for try := 0; try < 5; try++ {
				r, prev, _, err := e.s.PatchEvent(e.ctx, ev.ID, model.NewId(), p)
				out[i] = res{r, prev, err}
				if !errors.Is(err, ErrRetry) {
					return
				}
			}
		}(i)
	}
	wg.Wait()

	titles := []string{}
	var maxUpdate int64
	for i, r := range out {
		require.NoError(t, r.err, "patch %d", i)
		assert.LessOrEqual(t, r.prev.UpdateAt, r.ev.UpdateAt, "update_at never goes back")
		titles = append(titles, r.prev.Title)
		maxUpdate = max(maxUpdate, r.ev.UpdateAt)
	}
	got, err := e.s.GetEvent(e.ctx, ev.ID)
	require.NoError(t, err)
	titles = append(titles, got.Title)

	// Serialised patches: each prior state is observed exactly once.
	want := []string{"Standup"}
	for i := 0; i < workers; i++ {
		want = append(want, fmt.Sprintf("T%d", i))
	}
	assert.ElementsMatch(t, want, titles, "every patch saw a distinct prior state (no lost update)")

	var winner = -1
	for i := 0; i < workers; i++ {
		if got.Title == fmt.Sprintf("T%d", i) {
			winner = i
		}
	}
	require.GreaterOrEqual(t, winner, 0)
	assert.Equal(t, fmt.Sprintf("L%d", winner), got.Location, "final state is one whole patch")
	assert.Equal(t, eeSorted(sets[winner]), got.ParticipantIDs)
	assert.Equal(t, eeSorted(sets[winner]), eeParticipantRows(t, e.s, ev.ID), "participant rows replaced atomically")
	assert.Equal(t, maxUpdate, got.UpdateAt, "stored update_at is the latest")
}

func TestEventEdgeConcurrentPatchAndDelete(t *testing.T) {
	e := newEvEnv(t)
	for round := 0; round < 10; round++ {
		n := e.base()
		n.ParticipantIDs = eeIDs(2)
		ev := e.create(t, n)
		e.inbox(t, "event", ev.ID)
		set := eeIDs(4)
		var wg sync.WaitGroup
		var perr, derr error
		wg.Add(2)
		go func() {
			defer wg.Done()
			_, _, _, perr = e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{Title: eeStr("P"), ParticipantIDs: &set})
		}()
		go func() {
			defer wg.Done()
			derr = e.s.DeleteEvent(e.ctx, ev.ID)
		}()
		wg.Wait()
		if perr != nil {
			assert.ErrorIs(t, perr, ErrNotFound, "round %d: patch loses only with not found", round)
		}
		assert.NoError(t, derr, "round %d", round)
		_, err := e.s.GetEvent(e.ctx, ev.ID)
		assert.ErrorIs(t, err, ErrNotFound)
		assert.Equal(t, 0, eeOrphans(t, e.s), "round %d: no orphan participants or inbox rows", round)
	}
	assert.Equal(t, 0, countRows(t, e.s, "wb_event_participants"))
	assert.Equal(t, 0, countRows(t, e.s, "wb_events"))
}

func TestEventEdgeConcurrentDeleteAndList(t *testing.T) {
	e := newEvEnv(t)
	ids := []string{}
	for i := 0; i < 20; i++ {
		n := e.base()
		n.StartAt, n.EndAt = evStart+int64(i)*hourMs, evStart+int64(i+1)*hourMs
		n.ParticipantIDs = eeIDs(2)
		ids = append(ids, e.create(t, n).ID)
	}
	var wg sync.WaitGroup
	errs := make(chan error, 100)
	wg.Add(2)
	go func() {
		defer wg.Done()
		for _, id := range ids {
			if err := e.s.DeleteEvent(e.ctx, id); err != nil {
				errs <- err
			}
		}
	}()
	go func() {
		defer wg.Done()
		for i := 0; i < 30; i++ {
			evs, occs, _, err := e.s.ListEventRange(e.ctx, e.team, nil, evStart, evStart+2*evDay, e.user, 100)
			if err != nil {
				errs <- err
				continue
			}
			if evs == nil || occs == nil {
				errs <- errors.New("nil slice")
			}
			seen := map[string]bool{}
			for _, ev := range evs {
				seen[ev.ID] = true
				if ev.ParticipantIDs == nil {
					errs <- errors.New("nil participants")
				}
			}
			for _, o := range occs {
				if !seen[o.EventID] {
					errs <- fmt.Errorf("occurrence of unreturned event %s", o.EventID)
				}
			}
		}
	}()
	wg.Wait()
	close(errs)
	for err := range errs {
		assert.NoError(t, err)
	}
	evs, occs, _ := e.rangeOf(t, e.user, evStart, evStart+2*evDay, 100)
	assert.Empty(t, evs)
	assert.Empty(t, occs)
}

// ---- Participants ----

func TestEventEdgeParticipants(t *testing.T) {
	e := newEvEnv(t)
	with := func(ids []string) (*Event, error) {
		n := e.base()
		n.ParticipantIDs = ids
		return e.s.CreateEvent(e.ctx, e.team, e.user, n)
	}

	ev, err := with([]string{e.user})
	require.NoError(t, err, "the creator may be listed as a participant")
	assert.Equal(t, []string{e.user}, ev.ParticipantIDs)

	p := model.NewId()
	ev, err = with([]string{p, p, p})
	require.NoError(t, err)
	assert.Equal(t, []string{p}, ev.ParticipantIDs, "duplicates collapse")
	assert.Equal(t, []string{p}, eeParticipantRows(t, e.s, ev.ID))

	_, err = with([]string{""})
	assert.ErrorIs(t, err, ErrInvalid, "empty-string id")
	_, err = with([]string{p, ""})
	assert.ErrorIs(t, err, ErrInvalid, "empty-string id among valid ones")
	_, err = with([]string{"short"})
	assert.ErrorIs(t, err, ErrInvalid)

	fifty := eeIDs(50)
	ev, err = with(fifty)
	require.NoError(t, err, "50 is the cap")
	assert.Len(t, ev.ParticipantIDs, 50)
	_, err = with(append(slices.Clone(fifty), fifty[7]))
	assert.NoError(t, err, "51 entries with one duplicate are 50 unique")
	_, err = with(append(slices.Clone(fifty), model.NewId()))
	assert.ErrorIs(t, err, ErrInvalid, "51 unique")

	// Patch: nil keeps, empty list removes, over-cap writes nothing.
	n := e.base()
	n.ParticipantIDs = eeIDs(3)
	ev = e.create(t, n)
	got, _, changed := eePatch(t, e, ev.ID, EventPatch{Title: eeStr("Renamed")})
	assert.True(t, changed)
	assert.Equal(t, ev.ParticipantIDs, got.ParticipantIDs, "nil patch keeps participants")
	assert.Len(t, eeParticipantRows(t, e.s, ev.ID), 3)

	tooMany := eeIDs(51)
	_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{ParticipantIDs: &tooMany})
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Len(t, eeParticipantRows(t, e.s, ev.ID), 3, "failed patch writes nothing")

	empty := []string{}
	got, _, changed = eePatch(t, e, ev.ID, EventPatch{ParticipantIDs: &empty})
	assert.True(t, changed)
	assert.Equal(t, []string{}, got.ParticipantIDs)
	assert.Empty(t, eeParticipantRows(t, e.s, ev.ID), "empty list removes everyone")
	_, _, changed = eePatch(t, e, ev.ID, EventPatch{ParticipantIDs: &empty})
	assert.False(t, changed, "empty to empty is a no-op")
}

// ---- Visibility ----

func TestEventEdgeVisibility(t *testing.T) {
	e := newEvEnv(t)
	n := e.base()
	n.Visibility = "private"
	assert.ErrorIs(t, e.createErr(n), ErrInvalid, "private on a team calendar")

	team := e.create(t, e.base())
	_, _, _, err := e.s.PatchEvent(e.ctx, team.ID, e.user, EventPatch{Visibility: eeStr("private")})
	assert.ErrorIs(t, err, ErrInvalid, "patch to private on a team calendar")

	part := model.NewId()
	n = e.base()
	n.CalendarID, n.Visibility, n.ParticipantIDs = e.pers.ID, "private", []string{part}
	priv := e.create(t, n)
	_, _, _, err = e.s.PatchEvent(e.ctx, priv.ID, e.user, EventPatch{CalendarID: &e.team1.ID})
	assert.ErrorIs(t, err, ErrInvalid, "private event cannot move to a team calendar")
	got, err := e.s.GetEvent(e.ctx, priv.ID)
	require.NoError(t, err)
	assert.Equal(t, e.pers.ID, got.CalendarID)

	// Moving and making team in one patch is fine.
	_, _, changed := eePatch(t, e, priv.ID, EventPatch{CalendarID: &e.team1.ID, Visibility: eeStr("team")})
	assert.True(t, changed)
	_, _, changed = eePatch(t, e, priv.ID, EventPatch{CalendarID: &e.pers.ID, Visibility: eeStr("private")})
	assert.True(t, changed)

	// Viewer filtering: creator and participant see it, others and "" do not.
	for viewer, want := range map[string]bool{e.user: true, part: true, model.NewId(): false, "": false} {
		evs, _, _ := e.rangeOf(t, viewer, evStart, evStart+evDay, 100)
		assert.Equal(t, want, slices.Contains(evIDs(evs), priv.ID), "viewer %q", viewer)
		assert.True(t, slices.Contains(evIDs(evs), team.ID), "team event visible to %q", viewer)
	}
}

// FINDING: the store lets an event move to (or be created on) another user's
// personal calendar, and visibility follows created_by, not the calendar
// owner. ADR-036 says a private event is visible to the calendar owner; the
// API must forbid these moves.
func TestEventEdgeOtherUsersPersonalCalendar(t *testing.T) {
	e := newEvEnv(t)
	other := model.NewId()
	theirs, err := e.s.EnsurePersonalCalendar(e.ctx, e.team, other)
	require.NoError(t, err)

	ev := e.create(t, e.base())
	_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{CalendarID: &theirs.ID})
	assert.ErrorIs(t, err, ErrNotFound, "moving onto another user's personal calendar is refused")

	// The calendar owner counts as audience for a private event on their calendar.
	_, err = e.s.db.ExecContext(e.ctx, `INSERT INTO wb_events (id, calendar_id, team_id, title, start_at, end_at, visibility, created_by, updated_by, create_at, update_at)
		VALUES ($1,$2,$3,'Priv',$4,$5,'private',$6,$6,1,1)`, model.NewId(), theirs.ID, e.team, evStart, evStart+hourMs, e.user)
	require.NoError(t, err)
	evs, _, _ := e.rangeOf(t, other, evStart, evStart+evDay, 100)
	assert.Len(t, evs, 2, "calendar owner sees the private event on their calendar and the team event")
	evs, _, _ = e.rangeOf(t, e.user, evStart, evStart+evDay, 100)
	assert.Len(t, evs, 2, "the creator sees both")
	evs, _, _ = e.rangeOf(t, model.NewId(), evStart, evStart+evDay, 100)
	assert.Len(t, evs, 1, "a stranger sees only the team event")

	n := e.base()
	n.CalendarID, n.Visibility = theirs.ID, "private"
	assert.ErrorIs(t, e.createErr(n), ErrNotFound, "creating on another user's personal calendar is refused")

	// Moving to another team's calendar is refused.
	foreign, err := e.s.CreateCalendar(e.ctx, model.NewId(), e.user, "F", "")
	require.NoError(t, err)
	_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{CalendarID: &foreign.ID})
	assert.ErrorIs(t, err, ErrInvalid)
	_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{CalendarID: eeStr(model.NewId())})
	assert.ErrorIs(t, err, ErrNotFound)
	_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{CalendarID: eeStr("bad")})
	assert.ErrorIs(t, err, ErrInvalid)
}

// ---- Recurring range selection ----

func TestEventEdgeRecurringRange(t *testing.T) {
	e := newEvEnv(t)

	t.Run("series started before from", func(t *testing.T) {
		c := eeCal(t, e, "c1")
		ev := e.create(t, eeOn(e, c, func(n *NewEvent) { n.RRule = "FREQ=DAILY" }))
		evs, occs, trunc := eeRange(t, e, c, evStart+10*evDay, evStart+11*evDay, 100)
		assert.Equal(t, []string{ev.ID}, evIDs(evs))
		assert.Equal(t, []EventOccurrence{{ev.ID, evStart + 10*evDay, evStart + 10*evDay + hourMs}}, occs)
		assert.False(t, trunc)
	})
	t.Run("series starting at or after to", func(t *testing.T) {
		c := eeCal(t, e, "c2")
		ev := e.create(t, eeOn(e, c, func(n *NewEvent) {
			n.RRule = "FREQ=DAILY"
			n.StartAt, n.EndAt = evStart+5*evDay, evStart+5*evDay+hourMs
		}))
		evs, _, _ := eeRange(t, e, c, evStart, evStart+5*evDay, 100)
		assert.Empty(t, evs, "start_at == to")
		evs, _, _ = eeRange(t, e, c, evStart, evStart+4*evDay, 100)
		assert.Empty(t, evs, "start_at > to")
		evs, _, _ = eeRange(t, e, c, evStart, evStart+5*evDay+1, 100)
		assert.Equal(t, []string{ev.ID}, evIDs(evs))
	})
	t.Run("last occurrence ends exactly at from", func(t *testing.T) {
		c := eeCal(t, e, "c3")
		ev := e.create(t, eeOn(e, c, func(n *NewEvent) { n.RRule = "FREQ=DAILY;COUNT=3" }))
		end := evStart + 2*evDay + hourMs
		require.Equal(t, end, ev.SeriesEndAt)
		evs, occs, _ := eeRange(t, e, c, end, end+evDay, 100)
		assert.Empty(t, evs)
		assert.Empty(t, occs)
		evs, occs, _ = eeRange(t, e, c, end-1, end+evDay, 100)
		assert.Equal(t, []string{ev.ID}, evIDs(evs))
		assert.Len(t, occs, 1)
	})
	t.Run("all in-range occurrences exdated", func(t *testing.T) {
		c := eeCal(t, e, "c4")
		e.create(t, eeOn(e, c, func(n *NewEvent) {
			n.RRule = "FREQ=DAILY;COUNT=5"
			n.Exdates = []int64{evStart + 2*evDay}
		}))
		evs, occs, trunc := eeRange(t, e, c, evStart+2*evDay, evStart+3*evDay, 100)
		assert.Empty(t, evs, "an event with no occurrence is not returned")
		assert.NotNil(t, evs)
		assert.Empty(t, occs)
		assert.False(t, trunc)
	})
	t.Run("multi-day occurrence overlapping from", func(t *testing.T) {
		c := eeCal(t, e, "c5")
		ev := e.create(t, eeOn(e, c, func(n *NewEvent) {
			n.RRule = "FREQ=WEEKLY"
			n.EndAt = n.StartAt + 3*evDay
		}))
		evs, occs, _ := eeRange(t, e, c, evStart+8*evDay, evStart+9*evDay, 100)
		assert.Equal(t, []string{ev.ID}, evIDs(evs))
		assert.Equal(t, []EventOccurrence{{ev.ID, evStart + 7*evDay, evStart + 10*evDay}}, occs)
	})
	t.Run("non-recurring multi-day overlapping from", func(t *testing.T) {
		c := eeCal(t, e, "c6")
		ev := e.create(t, eeOn(e, c, func(n *NewEvent) { n.EndAt = n.StartAt + 3*evDay }))
		evs, _, _ := eeRange(t, e, c, evStart+2*evDay, evStart+4*evDay, 100)
		assert.Equal(t, []string{ev.ID}, evIDs(evs))
		evs, _, _ = eeRange(t, e, c, evStart+3*evDay, evStart+4*evDay, 100)
		assert.Empty(t, evs, "end_at == from")
	})
}

// ---- Truncation ----

func TestEventEdgeTruncation(t *testing.T) {
	e := newEvEnv(t)
	c := eeCal(t, e, "trunc")
	var series []*Event
	for i := 0; i < 3; i++ {
		series = append(series, e.create(t, eeOn(e, c, func(n *NewEvent) {
			n.RRule = "FREQ=DAILY"
			n.StartAt, n.EndAt = evStart+int64(i)*hourMs, evStart+int64(i+1)*hourMs
		})))
	}

	// The cap keeps the earliest occurrences across all series: day 0 of
	// all three, then day 1 of the first two.
	evs, occs, trunc := eeRange(t, e, c, evStart, evStart+10*evDay, 5)
	assert.True(t, trunc)
	assert.ElementsMatch(t, []string{series[0].ID, series[1].ID, series[2].ID}, evIDs(evs))
	require.Len(t, occs, 5)
	var starts5 []int64
	for _, o := range occs {
		starts5 = append(starts5, o.StartAt)
	}
	assert.Equal(t, []int64{evStart, evStart + hourMs, evStart + 2*hourMs, evStart + evDay, evStart + evDay + hourMs}, starts5)

	// Exactly the total: 3 series x 2 days = 6.
	evs, occs, trunc = eeRange(t, e, c, evStart, evStart+2*evDay, 6)
	assert.False(t, trunc, "limit == total is not truncated")
	assert.Len(t, occs, 6)
	assert.Len(t, evs, 3)
	for i := 1; i < len(occs); i++ {
		assert.LessOrEqual(t, occs[i-1].StartAt, occs[i].StartAt, "occurrences sorted by start")
	}
	_, occs, trunc = eeRange(t, e, c, evStart, evStart+2*evDay, 5)
	assert.True(t, trunc, "one short")
	assert.Len(t, occs, 5)

	// Mixed: a non-recurring event exactly filling the cap.
	c2 := eeCal(t, e, "mixed")
	e.create(t, eeOn(e, c2, func(n *NewEvent) { n.RRule = "FREQ=DAILY;COUNT=2" }))
	e.create(t, eeOn(e, c2, func(n *NewEvent) { n.StartAt, n.EndAt = evStart+5*hourMs, evStart+6*hourMs }))
	evs, occs, trunc = eeRange(t, e, c2, evStart, evStart+3*evDay, 3)
	assert.False(t, trunc)
	assert.Len(t, occs, 3)
	assert.Len(t, evs, 2)
	_, occs, trunc = eeRange(t, e, c2, evStart, evStart+3*evDay, 2)
	assert.True(t, trunc)
	assert.Len(t, occs, 2)

	// limit 0.
	evs, occs, trunc = eeRange(t, e, c, evStart, evStart+evDay, 0)
	assert.True(t, trunc)
	assert.NotNil(t, evs)
	assert.NotNil(t, occs)
	assert.Empty(t, evs)
	assert.Empty(t, occs)
	evs, occs, trunc = eeRange(t, e, c, evStart-10*evDay, evStart-9*evDay, 0)
	assert.False(t, trunc, "limit 0 with nothing in range is not truncated")
	assert.NotNil(t, evs)
	assert.NotNil(t, occs)
}

// ---- Patch semantics ----

func TestEventEdgePatchRecurrence(t *testing.T) {
	e := newEvEnv(t)
	week := 7 * evDay

	t.Run("rrule cleared", func(t *testing.T) {
		ev := e.create(t, func() NewEvent {
			n := e.base()
			n.RRule, n.Exdates = "FREQ=WEEKLY;COUNT=5", []int64{evStart + week}
			return n
		}())
		require.NotZero(t, ev.SeriesEndAt)
		got, _, changed := eePatch(t, e, ev.ID, EventPatch{RRule: eeStr("")})
		assert.True(t, changed)
		assert.Equal(t, []int64{}, got.Exdates)
		assert.Zero(t, got.SeriesEndAt)
		stored, err := e.s.GetEvent(e.ctx, ev.ID)
		require.NoError(t, err)
		assert.Equal(t, []int64{}, stored.Exdates)
		assert.Zero(t, stored.SeriesEndAt)
		assert.Equal(t, "", stored.RRule)
	})

	// FINDING: exdates keep their absolute instants; they do not shift with
	// the series. A one-week shift keeps those that still land on an
	// occurrence and prunes the rest.
	t.Run("start shifted one week", func(t *testing.T) {
		ev := e.create(t, func() NewEvent {
			n := e.base()
			n.RRule, n.Exdates = "FREQ=WEEKLY;COUNT=5", []int64{evStart, evStart + 2*week}
			return n
		}())
		got, _, _ := eePatch(t, e, ev.ID, EventPatch{StartAt: eeI64(evStart + week), EndAt: eeI64(evStart + week + hourMs)})
		assert.Equal(t, []int64{evStart + 2*week}, got.Exdates, "week-0 exdate pruned, week-2 kept")
		assert.Equal(t, evStart+5*week+hourMs, got.SeriesEndAt)

		got, _, _ = eePatch(t, e, ev.ID, EventPatch{StartAt: eeI64(evStart + week + hourMs), EndAt: eeI64(evStart + week + 2*hourMs)})
		assert.Equal(t, []int64{}, got.Exdates, "a one-hour shift prunes every exdate")
	})

	t.Run("tz change moves wall times across DST", func(t *testing.T) {
		dec := evStart + 26*week // 2027-12-06, after the US fall-back
		ev := e.create(t, func() NewEvent {
			n := e.base()
			n.RRule, n.Exdates = "FREQ=WEEKLY;COUNT=30", []int64{evStart + 2*week, dec}
			return n
		}())
		got, _, changed := eePatch(t, e, ev.ID, EventPatch{TZ: eeStr("America/New_York")})
		assert.True(t, changed)
		assert.Equal(t, []int64{evStart + 2*week}, got.Exdates, "summer exdate still matches, winter one pruned")
		assert.Equal(t, ev.SeriesEndAt+hourMs, got.SeriesEndAt, "last occurrence is an hour later in UTC")
		c := []string{e.team1.ID}
		_, occs, _, err := e.s.ListEventRange(e.ctx, e.team, c, dec-evDay, dec+evDay, e.user, 10)
		require.NoError(t, err)
		require.Len(t, occs, 1)
		assert.Equal(t, dec+hourMs, occs[0].StartAt, "09:00 EDT series is 10:00 UTC in winter")
	})

	t.Run("all_day with non-midnight times", func(t *testing.T) {
		ev := e.create(t, e.base())
		_, _, _, err := e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{AllDay: eeBool(true)})
		assert.ErrorIs(t, err, ErrInvalid)
		got, err := e.s.GetEvent(e.ctx, ev.ID)
		require.NoError(t, err)
		assert.Equal(t, ev, got, "failed patch writes nothing")
	})

	t.Run("strict exdates in patch", func(t *testing.T) {
		ev := e.create(t, func() NewEvent { n := e.base(); n.RRule = "FREQ=DAILY"; return n }())
		bad := []int64{evStart + hourMs}
		_, _, _, err := e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{Exdates: &bad})
		assert.ErrorIs(t, err, ErrInvalid)
		bad = []int64{evStart + evDay}
		_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{Exdates: &bad, StartAt: eeI64(evStart + hourMs), EndAt: eeI64(evStart + 2*hourMs)})
		assert.ErrorIs(t, err, ErrInvalid, "explicit exdates are checked against the new series")
	})
}

func TestEventEdgePatchNoOp(t *testing.T) {
	e := newEvEnv(t)
	parts := eeIDs(2)
	n := e.base()
	n.Description, n.Location, n.IssueID = "d", "l", model.NewId()
	n.RRule, n.Exdates, n.ParticipantIDs = "FREQ=WEEKLY;COUNT=5", []int64{evStart + 7*evDay}, parts
	ev := e.create(t, n)

	ex := slices.Clone(ev.Exdates)
	rev := []string{parts[1], parts[0], parts[1]}
	other := model.NewId()
	got, prev, changed, err := e.s.PatchEvent(e.ctx, ev.ID, other, EventPatch{
		CalendarID: eeStr(ev.CalendarID), Title: eeStr("  " + ev.Title + " "), Description: eeStr(ev.Description),
		Location: eeStr(ev.Location), StartAt: eeI64(ev.StartAt), EndAt: eeI64(ev.EndAt), AllDay: eeBool(false),
		TZ: eeStr(ev.TZ), RRule: eeStr("freq=weekly;count=5"), Exdates: &ex, Visibility: eeStr("team"),
		IssueID: eeStr(ev.IssueID), ParticipantIDs: &rev,
	})
	require.NoError(t, err)
	assert.False(t, changed, "every field at its current value is a no-op")
	assert.Equal(t, ev.UpdateAt, got.UpdateAt)
	assert.Equal(t, e.user, got.UpdatedBy)
	assert.Equal(t, ev, prev)
	stored, err := e.s.GetEvent(e.ctx, ev.ID)
	require.NoError(t, err)
	assert.Equal(t, ev, stored)

	// ev and prev do not share slices.
	prev.ParticipantIDs[0] = "mutated"
	prev.Exdates[0] = 1
	assert.NotEqual(t, "mutated", got.ParticipantIDs[0])
	assert.NotEqual(t, int64(1), got.Exdates[0])

	vis := ""
	_, _, changed = eePatch(t, e, ev.ID, EventPatch{Visibility: &vis})
	assert.False(t, changed, `"" visibility normalises to team`)
}

func TestEventEdgePatchPrevIsDeepCopy(t *testing.T) {
	e := newEvEnv(t)
	n := e.base()
	n.RRule, n.Exdates, n.ParticipantIDs = "FREQ=DAILY", []int64{evStart + evDay}, eeIDs(2)
	ev := e.create(t, n)
	other := model.NewId()
	got, prev, changed := eePatch(t, e, ev.ID, EventPatch{Title: eeStr("New"), ParticipantIDs: &[]string{other}})
	require.True(t, changed)
	assert.Equal(t, ev.ParticipantIDs, prev.ParticipantIDs)
	assert.Equal(t, "Standup", prev.Title)

	prev.ParticipantIDs[0] = "mutated"
	prev.Exdates[0] = 42
	assert.Equal(t, []string{other}, got.ParticipantIDs)
	assert.Equal(t, []int64{evStart + evDay}, got.Exdates)
	stored, err := e.s.GetEvent(e.ctx, ev.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{other}, stored.ParticipantIDs)
	assert.Equal(t, []int64{evStart + evDay}, stored.Exdates)
	assert.Equal(t, e.user, stored.UpdatedBy)
}

// FINDING candidates: ids Postgres cannot encode (NUL, invalid UTF-8) reach
// the query; the contract is ErrNotFound, not a driver error.
func TestEventEdgeInvalidIDs(t *testing.T) {
	e := newEvEnv(t)
	e.create(t, e.base())
	ids := map[string]string{
		"missing":      model.NewId(),
		"empty":        "",
		"short":        "abc",
		"27 chars":     strings.Repeat("a", 27),
		"NUL":          strings.Repeat("a", 25) + "\x00",
		"invalid utf8": strings.Repeat("a", 24) + "\xff\xfe",
	}
	for name, id := range ids {
		t.Run(name, func(t *testing.T) {
			_, err := e.s.GetEvent(e.ctx, id)
			assert.ErrorIs(t, err, ErrNotFound, "get")
			_, _, _, err = e.s.PatchEvent(e.ctx, id, e.user, EventPatch{Title: eeStr("x")})
			assert.ErrorIs(t, err, ErrNotFound, "patch")
			assert.ErrorIs(t, e.s.DeleteEvent(e.ctx, id), ErrNotFound, "delete")
		})
	}
	_, _, _, err := e.s.PatchEvent(e.ctx, model.NewId(), "bad", EventPatch{})
	assert.ErrorIs(t, err, ErrInvalid, "bad actor")
}

// ---- Validation ----

func TestEventEdgeValidation(t *testing.T) {
	e := newEvEnv(t)
	with := func(f func(n *NewEvent)) (*Event, error) {
		n := e.base()
		f(&n)
		return e.s.CreateEvent(e.ctx, e.team, e.user, n)
	}
	ok := func(msg string, f func(n *NewEvent)) *Event {
		ev, err := with(f)
		assert.NoError(t, err, msg)
		return ev
	}
	bad := func(msg string, f func(n *NewEvent)) {
		_, err := with(f)
		assert.ErrorIs(t, err, ErrInvalid, msg)
	}

	for _, v := range []string{"a\xffb", "a\x00b"} {
		bad("title "+fmt.Sprintf("%q", v), func(n *NewEvent) { n.Title = v })
		bad("description "+fmt.Sprintf("%q", v), func(n *NewEvent) { n.Description = v })
		bad("location "+fmt.Sprintf("%q", v), func(n *NewEvent) { n.Location = v })
	}
	bad("location emoji 201", func(n *NewEvent) { n.Location = strings.Repeat("é", 201) })
	ok("description 4000 runes multibyte", func(n *NewEvent) { n.Description = strings.Repeat("é", 4000) })
	bad("description 4001 runes multibyte", func(n *NewEvent) { n.Description = strings.Repeat("é", 4001) })
	if ev := ok("title is trimmed", func(n *NewEvent) { n.Title = "  Hi  " }); ev != nil {
		assert.Equal(t, "Hi", ev.Title)
	}

	ok("all-day exactly 366 days", func(n *NewEvent) {
		n.AllDay, n.TZ = true, ""
		n.StartAt = evStart - 9*hourMs
		n.EndAt = n.StartAt + 366*evDay
	})
	bad("all-day 367 days", func(n *NewEvent) {
		n.AllDay = true
		n.StartAt = evStart - 9*hourMs
		n.EndAt = n.StartAt + 367*evDay
	})

	// Before 1970.
	if ev := ok("timed before 1970", func(n *NewEvent) {
		n.StartAt, n.EndAt, n.RRule = -1_000_000_000_000, -1_000_000_000_000+hourMs, "FREQ=WEEKLY;COUNT=3"
	}); ev != nil {
		assert.Equal(t, int64(-1_000_000_000_000)+14*evDay+hourMs, ev.SeriesEndAt)
	}
	pre := ok("all-day before 1970", func(n *NewEvent) {
		n.AllDay, n.TZ = true, ""
		n.StartAt, n.EndAt = -10*evDay, -9*evDay
	})
	bad("all-day before 1970 not midnight", func(n *NewEvent) {
		n.AllDay = true
		n.StartAt, n.EndAt = -10*evDay-1, -9*evDay
	})
	if pre != nil {
		evs, _, _ := e.rangeOf(t, e.user, -11*evDay, -9*evDay-1, 10)
		assert.Contains(t, evIDs(evs), pre.ID)
	}

	// Near the int64 maximum.
	hi := int64(math.MaxInt64) - 2*hourMs
	bad("start near int64 max", func(n *NewEvent) { n.StartAt, n.EndAt = hi, hi+hourMs })
	assert.NotPanics(t, func() {
		_, err := with(func(n *NewEvent) { n.StartAt, n.EndAt, n.RRule = hi, hi+hourMs, "FREQ=DAILY;COUNT=3" })
		assert.ErrorIs(t, err, ErrInvalid, "recurring near int64 max")
	})
	// Times are bounded to years 1..9999, which also rules out int64 overflow in the duration check.
	ok("last millisecond of year 9999", func(n *NewEvent) { n.StartAt, n.EndAt = maxEventTime-hourMs, maxEventTime })
	bad("end past year 9999", func(n *NewEvent) { n.StartAt, n.EndAt = maxEventTime-hourMs, maxEventTime+1 })
	ok("first instant of year 1", func(n *NewEvent) { n.StartAt, n.EndAt = minEventTime, minEventTime+hourMs })
	bad("start before year 1", func(n *NewEvent) { n.StartAt, n.EndAt = minEventTime-1, minEventTime+hourMs })
	bad("duration overflowing int64", func(n *NewEvent) { n.StartAt, n.EndAt = -5_000_000_000_000_000_000, 5_000_000_000_000_000_000 })

	// tz.
	ok("timed UTC", func(n *NewEvent) { n.TZ = "UTC" })
	ok("timed IANA", func(n *NewEvent) { n.TZ = "Asia/Kolkata" })
	bad("65-byte tz timed", func(n *NewEvent) { n.TZ = strings.Repeat("A", 65) })
	bad("65-byte tz all-day", func(n *NewEvent) {
		n.AllDay, n.TZ = true, strings.Repeat("A", 65)
		n.StartAt, n.EndAt = evStart-9*hourMs, evStart-9*hourMs+evDay
	})
	bad("tz with NUL all-day", func(n *NewEvent) {
		n.AllDay, n.TZ = true, "U\x00TC"
		n.StartAt, n.EndAt = evStart-9*hourMs, evStart-9*hourMs+evDay
	})
	// All-day events do not use tz, so an unknown zone is stored as given.
	if ev := ok("all-day unknown tz accepted", func(n *NewEvent) {
		n.AllDay, n.TZ = true, "Not/AZone"
		n.StartAt, n.EndAt = evStart-9*hourMs, evStart-9*hourMs+evDay
	}); ev != nil {
		assert.Equal(t, "Not/AZone", ev.TZ)
		_, _, _, err := e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{AllDay: eeBool(false)})
		assert.ErrorIs(t, err, ErrInvalid, "turning it timed validates the zone")
	}

	// rrule.
	if ev := ok("lowercase rrule", func(n *NewEvent) { n.RRule = "freq=weekly;byday=we,mo;count=3" }); ev != nil {
		assert.Equal(t, "FREQ=WEEKLY;BYDAY=MO,WE;COUNT=3", ev.RRule)
		got, err := e.s.GetEvent(e.ctx, ev.ID)
		require.NoError(t, err)
		assert.Equal(t, ev.RRule, got.RRule)
	}
	bad("unsupported FREQ", func(n *NewEvent) { n.RRule = "FREQ=YEARLY" })

	// issue_id.
	bad("issue_id malformed", func(n *NewEvent) { n.IssueID = "bad" })
	// FINDING: any well-formed id is accepted; existence and team are not checked here.
	ok("issue_id unknown / other team", func(n *NewEvent) { n.IssueID = model.NewId() })
}

func TestEventEdgeExdates(t *testing.T) {
	e := newEvEnv(t)
	with := func(rule string, ex []int64) (*Event, error) {
		n := e.base()
		n.RRule, n.Exdates = rule, ex
		return e.s.CreateEvent(e.ctx, e.team, e.user, n)
	}
	days := func(k int) []int64 {
		out := make([]int64, k)
		for i := range out {
			out[i] = evStart + int64(i)*evDay
		}
		return out
	}

	_, err := with("FREQ=DAILY", []int64{evStart + hourMs})
	assert.ErrorIs(t, err, ErrInvalid, "not an occurrence start")
	_, err = with("FREQ=DAILY", []int64{evStart - evDay})
	assert.ErrorIs(t, err, ErrInvalid, "before the series")
	_, err = with("FREQ=DAILY;COUNT=3", []int64{evStart + 3*evDay})
	assert.ErrorIs(t, err, ErrInvalid, "after COUNT")
	_, err = with("", []int64{evStart})
	assert.ErrorIs(t, err, ErrInvalid, "non-recurring")

	ev, err := with("FREQ=DAILY", []int64{evStart + evDay, evStart, evStart + evDay})
	require.NoError(t, err)
	assert.Equal(t, []int64{evStart, evStart + evDay}, ev.Exdates, "sorted and deduped")

	ev, err = with("FREQ=DAILY", days(100))
	require.NoError(t, err, "100 is the cap (ADR-038)")
	assert.Len(t, ev.Exdates, 100)
	_, err = with("FREQ=DAILY", days(101))
	assert.ErrorIs(t, err, ErrInvalid, "101")
	ev, err = with("FREQ=DAILY", append(days(100), evStart))
	require.NoError(t, err, "101 with a duplicate is 100 unique")
	assert.Len(t, ev.Exdates, 100)
}

// ---- Range ----

func TestEventEdgeRangeArgs(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base())
	pers := e.create(t, func() NewEvent { n := e.base(); n.CalendarID = e.pers.ID; return n }())

	list := func(cals []string, from, to int64) ([]*Event, []EventOccurrence, error) {
		evs, occs, _, err := e.s.ListEventRange(e.ctx, e.team, cals, from, to, e.user, 100)
		return evs, occs, err
	}
	_, _, err := list(nil, evStart, evStart)
	assert.ErrorIs(t, err, ErrInvalid, "from == to")
	_, _, err = list(nil, evStart, evStart-1)
	assert.ErrorIs(t, err, ErrInvalid, "to < from")
	_, _, err = list(nil, evStart, evStart+50*evDay)
	assert.NoError(t, err, "exactly 50 days")
	_, _, err = list(nil, evStart, evStart+50*evDay+1)
	assert.ErrorIs(t, err, ErrInvalid, "50 days + 1 ms")
	_, _, err = list(nil, evStart, evStart+1)
	assert.NoError(t, err, "1 ms")

	evs, occs, err := list([]string{model.NewId(), "bad"}, evStart, evStart+evDay)
	require.NoError(t, err, "unknown calendar ids are not an error")
	assert.Empty(t, evs)
	assert.NotNil(t, evs)
	assert.NotNil(t, occs)

	// Another team's calendar in the filter does not leak its events.
	ot := model.NewId()
	foreign, err := e.s.CreateCalendar(e.ctx, ot, e.user, "F", "")
	require.NoError(t, err)
	fev, err := e.s.CreateEvent(e.ctx, ot, e.user, NewEvent{CalendarID: foreign.ID, Title: "x", StartAt: evStart, EndAt: evStart + hourMs, TZ: "UTC"})
	require.NoError(t, err)
	evs, _, err = list([]string{foreign.ID}, evStart, evStart+evDay)
	require.NoError(t, err)
	assert.Empty(t, evs)
	evs, _, err = list([]string{foreign.ID, e.team1.ID}, evStart, evStart+evDay)
	require.NoError(t, err)
	assert.Equal(t, []string{ev.ID}, evIDs(evs))
	assert.NotContains(t, evIDs(evs), fev.ID)

	for name, cals := range map[string][]string{"nil": nil, "empty": {}} {
		evs, _, err = list(cals, evStart, evStart+evDay)
		require.NoError(t, err)
		assert.ElementsMatch(t, []string{ev.ID, pers.ID}, evIDs(evs), "%s filter means every calendar", name)
	}
	evs, _, err = list([]string{e.pers.ID}, evStart, evStart+evDay)
	require.NoError(t, err)
	assert.Equal(t, []string{pers.ID}, evIDs(evs))

	// Events come in start order.
	early := e.create(t, func() NewEvent { n := e.base(); n.StartAt, n.EndAt = evStart-hourMs, evStart+2*hourMs; return n }())
	evs, _, err = list([]string{e.team1.ID}, evStart, evStart+evDay)
	require.NoError(t, err)
	assert.Equal(t, []string{early.ID, ev.ID}, evIDs(evs))
	for _, x := range evs {
		assert.NotNil(t, x.ParticipantIDs)
		assert.NotNil(t, x.Exdates)
	}
}

// ---- JSON contract ----

func eeTSFields(t *testing.T, typeName string) []string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "..", "..", "webapp", "workbench", "src", "types.ts"))
	require.NoError(t, err)
	m := regexp.MustCompile(`(?s)export type ` + typeName + ` = \{(.*?)\};`).FindSubmatch(b)
	require.NotNil(t, m, "type %s in types.ts", typeName)
	if !strings.Contains(string(m[1]), "\n") { // one-line type
		m[1] = []byte(strings.ReplaceAll(string(m[1]), ";", ";\n"))
	}
	out := []string{}
	for _, f := range regexp.MustCompile(`(?m)^\s*(\w+)\??\s*:`).FindAllSubmatch(m[1], -1) {
		out = append(out, string(f[1]))
	}
	require.NotEmpty(t, out)
	return out
}

func eeJSONKeys(t *testing.T, v any) map[string]json.RawMessage {
	t.Helper()
	b, err := json.Marshal(v)
	require.NoError(t, err)
	var m map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(b, &m))
	return m
}

func TestEventEdgeJSONContract(t *testing.T) {
	e := newEvEnv(t)
	want := eeTSFields(t, "CalendarEvent")
	created := e.create(t, e.base())
	got, err := e.s.GetEvent(e.ctx, created.ID)
	require.NoError(t, err)
	patched, _, _ := eePatch(t, e, created.ID, EventPatch{Title: eeStr("P")})
	evs, occs, _ := e.rangeOf(t, e.user, evStart, evStart+evDay, 10)
	require.Len(t, evs, 1)
	require.Len(t, occs, 1)

	for name, ev := range map[string]*Event{"create": created, "get": got, "patch": patched, "range": evs[0]} {
		m := eeJSONKeys(t, ev)
		keys := []string{}
		for k := range m {
			keys = append(keys, k)
		}
		assert.ElementsMatch(t, want, keys, "%s: Event keys match CalendarEvent", name)
		assert.JSONEq(t, `[]`, string(m["exdates"]), "%s: exdates", name)
		assert.JSONEq(t, `[]`, string(m["participant_ids"]), "%s: participant_ids", name)
	}

	m := eeJSONKeys(t, occs[0])
	keys := []string{}
	for k := range m {
		keys = append(keys, k)
	}
	assert.ElementsMatch(t, eeTSFields(t, "Occurrence"), keys, "EventOccurrence keys match Occurrence")
}

// ---- Delete ----

func TestEventEdgeDelete(t *testing.T) {
	e := newEvEnv(t)
	n := e.base()
	n.ParticipantIDs = eeIDs(2)
	gone := e.create(t, n)
	keep := e.create(t, n)
	e.inbox(t, "event", gone.ID)
	e.inbox(t, "event", keep.ID)
	e.inbox(t, "event", keep.ID)
	e.inbox(t, "mention", "")

	require.NoError(t, e.s.DeleteEvent(e.ctx, gone.ID))
	assert.Equal(t, 3, countRows(t, e.s, "wb_inbox"), "only the deleted event's inbox rows go")
	var n2 int
	require.NoError(t, e.s.db.QueryRow(`SELECT COUNT(*) FROM wb_inbox WHERE event_id = $1`, keep.ID).Scan(&n2))
	assert.Equal(t, 2, n2)
	assert.Empty(t, eeParticipantRows(t, e.s, gone.ID))
	assert.Len(t, eeParticipantRows(t, e.s, keep.ID), 2, "other event's participants stay")
	assert.Equal(t, 0, eeOrphans(t, e.s))
	assert.ErrorIs(t, e.s.DeleteEvent(e.ctx, gone.ID), ErrNotFound, "second delete")
	_, _, _, err := e.s.PatchEvent(e.ctx, gone.ID, e.user, EventPatch{Title: eeStr("x")})
	assert.ErrorIs(t, err, ErrNotFound, "patch after delete")
}
