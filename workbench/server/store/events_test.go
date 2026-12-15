package store

import (
	"strings"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type evEnv struct {
	*calEnv
	team1 *Calendar // a team calendar
	pers  *Calendar // e.user's personal calendar
}

func newEvEnv(t *testing.T) *evEnv {
	t.Helper()
	e := &evEnv{calEnv: newCalEnv(t)}
	var err error
	e.team1, err = e.s.CreateCalendar(e.ctx, e.team, e.user, "Team", "")
	require.NoError(t, err)
	e.pers, err = e.s.EnsurePersonalCalendar(e.ctx, e.team, e.user)
	require.NoError(t, err)
	return e
}

var (
	evStart = time.Date(2027, 6, 7, 9, 0, 0, 0, time.UTC).UnixMilli() // a Monday
	evDay   = 24 * hourMs
)

func (e *evEnv) base() NewEvent {
	return NewEvent{CalendarID: e.team1.ID, Title: "Standup", StartAt: evStart, EndAt: evStart + hourMs, TZ: "UTC"}
}

func (e *evEnv) create(t *testing.T, n NewEvent) *Event {
	t.Helper()
	ev, err := e.s.CreateEvent(e.ctx, e.team, e.user, n)
	require.NoError(t, err)
	return ev
}

func (e *evEnv) createErr(n NewEvent) error {
	_, err := e.s.CreateEvent(e.ctx, e.team, e.user, n)
	return err
}

func TestEventCreateGetRoundTrip(t *testing.T) {
	e := newEvEnv(t)
	p1, p2 := model.NewId(), model.NewId()
	n := e.base()
	n.Description, n.Location = "desc", "Room 1"
	n.IssueID = model.NewId()
	n.ParticipantIDs = []string{p2, p1, p2}
	ev := e.create(t, n)
	got, err := e.s.GetEvent(e.ctx, ev.ID)
	require.NoError(t, err)
	assert.Equal(t, ev, got)
	assert.Equal(t, e.team, got.TeamID)
	assert.Equal(t, e.user, got.CreatedBy)
	assert.Equal(t, e.user, got.UpdatedBy)
	assert.Equal(t, "team", got.Visibility)
	assert.Equal(t, "", got.RRule)
	assert.Zero(t, got.SeriesEndAt)
	assert.Equal(t, []int64{}, got.Exdates)
	want := []string{p1, p2}
	if p2 < p1 {
		want = []string{p2, p1}
	}
	assert.Equal(t, want, got.ParticipantIDs, "deduped and sorted; creator not added")
	assert.Equal(t, n.Description, got.Description)
	assert.Equal(t, n.IssueID, got.IssueID)

	none := e.create(t, e.base())
	g2, err := e.s.GetEvent(e.ctx, none.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{}, g2.ParticipantIDs)

	_, err = e.s.GetEvent(e.ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestEventCreateCalendarRules(t *testing.T) {
	e := newEvEnv(t)
	n := e.base()
	n.CalendarID = model.NewId()
	assert.ErrorIs(t, e.createErr(n), ErrNotFound)
	other, err := e.s.CreateCalendar(e.ctx, model.NewId(), e.user, "Other", "")
	require.NoError(t, err)
	n.CalendarID = other.ID
	assert.ErrorIs(t, e.createErr(n), ErrNotFound, "calendar of another team")
	n.CalendarID = "bad"
	assert.ErrorIs(t, e.createErr(n), ErrInvalid)

	n = e.base()
	n.Visibility = "private"
	assert.ErrorIs(t, e.createErr(n), ErrInvalid, "private needs a personal calendar")
	n.CalendarID = e.pers.ID
	assert.NoError(t, e.createErr(n))
	n.Visibility = "secret"
	assert.ErrorIs(t, e.createErr(n), ErrInvalid)

	_, err = e.s.CreateEvent(e.ctx, "bad", e.user, e.base())
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.CreateEvent(e.ctx, e.team, "bad", e.base())
	assert.ErrorIs(t, err, ErrInvalid)
}

func TestEventValidationBoundaries(t *testing.T) {
	e := newEvEnv(t)
	with := func(f func(n *NewEvent)) error {
		n := e.base()
		f(&n)
		return e.createErr(n)
	}
	ok := func(f func(n *NewEvent)) { assert.NoError(t, with(f)) }
	bad := func(msg string, f func(n *NewEvent)) { assert.ErrorIs(t, with(f), ErrInvalid, msg) }

	ok(func(n *NewEvent) { n.Title = strings.Repeat("a", 200) })
	bad("title 201", func(n *NewEvent) { n.Title = strings.Repeat("a", 201) })
	ok(func(n *NewEvent) { n.Title = strings.Repeat("😀", 200) })
	bad("title emoji 201", func(n *NewEvent) { n.Title = strings.Repeat("😀", 201) })
	bad("empty title", func(n *NewEvent) { n.Title = "  " })
	bad("NUL title", func(n *NewEvent) { n.Title = "a\x00" })
	bad("bad utf8 title", func(n *NewEvent) { n.Title = "a\xff" })
	ok(func(n *NewEvent) { n.Description = strings.Repeat("a", 4000) })
	bad("description 4001", func(n *NewEvent) { n.Description = strings.Repeat("a", 4001) })
	bad("NUL description", func(n *NewEvent) { n.Description = "\x00" })
	ok(func(n *NewEvent) { n.Location = strings.Repeat("a", 200) })
	bad("location 201", func(n *NewEvent) { n.Location = strings.Repeat("a", 201) })
	bad("end == start", func(n *NewEvent) { n.EndAt = n.StartAt })
	bad("end < start", func(n *NewEvent) { n.EndAt = n.StartAt - 1 })
	ok(func(n *NewEvent) { n.EndAt = n.StartAt + 366*evDay })
	bad("duration 366d + 1ms", func(n *NewEvent) { n.EndAt = n.StartAt + 366*evDay + 1 })
	bad("empty tz on timed", func(n *NewEvent) { n.TZ = "" })
	bad("Local tz", func(n *NewEvent) { n.TZ = "Local" })
	bad("unknown tz", func(n *NewEvent) { n.TZ = "Not/AZone" })
	bad("bad issue id", func(n *NewEvent) { n.IssueID = "x" })
	bad("bad rrule", func(n *NewEvent) { n.RRule = "FREQ=YEARLY" })
	bad("exdates without rule", func(n *NewEvent) { n.Exdates = []int64{evStart} })
	bad("bad participant", func(n *NewEvent) { n.ParticipantIDs = []string{"x"} })

	ids := func(n int) []string {
		out := make([]string, n)
		for i := range out {
			out[i] = model.NewId()
		}
		return out
	}
	ok(func(n *NewEvent) { n.ParticipantIDs = ids(50) })
	bad("51 participants", func(n *NewEvent) { n.ParticipantIDs = ids(51) })
	ok(func(n *NewEvent) { id := model.NewId(); n.ParticipantIDs = []string{id, id, id} })

	// All-day: UTC midnights; tz optional.
	day := time.Date(2027, 6, 7, 0, 0, 0, 0, time.UTC).UnixMilli()
	ad := func(n *NewEvent) { n.AllDay, n.StartAt, n.EndAt, n.TZ = true, day, day+evDay, "" }
	ok(ad)
	bad("all-day off midnight", func(n *NewEvent) { ad(n); n.StartAt += hourMs })
	bad("all-day end off midnight", func(n *NewEvent) { ad(n); n.EndAt += hourMs })
	ok(func(n *NewEvent) { ad(n); n.TZ = "Not/AZone" })
	bad("all-day tz over 64 bytes", func(n *NewEvent) { ad(n); n.TZ = strings.Repeat("a", 65) })
	ev := e.create(t, func() NewEvent { n := e.base(); ad(&n); return n }())
	assert.Equal(t, "UTC", ev.TZ)
	assert.Equal(t, day, ev.StartAt)
	neg := -3 * evDay
	ok(func(n *NewEvent) { ad(n); n.StartAt, n.EndAt = neg, neg+evDay })

	ev = e.create(t, func() NewEvent { n := e.base(); n.Title = "  trimmed  "; return n }())
	assert.Equal(t, "trimmed", ev.Title)
}

func TestEventRRuleAndSeriesEnd(t *testing.T) {
	e := newEvEnv(t)
	n := e.base()
	n.TZ = "America/New_York"
	n.RRule = "freq=weekly;byday=we,mo;interval=1;count=3"
	ev := e.create(t, n)
	assert.Equal(t, "FREQ=WEEKLY;BYDAY=MO,WE;COUNT=3", ev.RRule, "canonical rule is stored")
	want, err := SeriesEnd(ev.StartAt, ev.EndAt, ev.TZ, false, ev.RRule)
	require.NoError(t, err)
	assert.Equal(t, want, ev.SeriesEndAt)
	assert.NotZero(t, ev.SeriesEndAt)
	got, err := e.s.GetEvent(e.ctx, ev.ID)
	require.NoError(t, err)
	assert.Equal(t, ev, got)

	n.RRule = "FREQ=DAILY;UNTIL=20270609T090000Z"
	n.TZ = "UTC"
	ev = e.create(t, n)
	assert.Equal(t, evStart+2*evDay+hourMs, ev.SeriesEndAt, "UNTIL inclusive: Jun 7, 8, 9")

	n.RRule = "FREQ=DAILY"
	ev = e.create(t, n)
	assert.Zero(t, ev.SeriesEndAt, "open series")

	n.RRule = "FREQ=DAILY;UNTIL=20200101T000000Z"
	assert.ErrorIs(t, e.createErr(n), ErrInvalid, "no occurrence")
	n.RRule = "FREQ=DAILY;COUNT=2;UNTIL=20290101T000000Z"
	assert.ErrorIs(t, e.createErr(n), ErrInvalid)
}

func TestEventExdates(t *testing.T) {
	e := newEvEnv(t)
	n := e.base()
	n.RRule = "FREQ=DAILY;COUNT=10"
	n.Exdates = []int64{evStart + 3*evDay, evStart + evDay, evStart + 3*evDay}
	ev := e.create(t, n)
	assert.Equal(t, []int64{evStart + evDay, evStart + 3*evDay}, ev.Exdates, "deduped and sorted")

	n.Exdates = []int64{evStart + evDay + 1}
	assert.ErrorIs(t, e.createErr(n), ErrInvalid, "off by a millisecond")
	n.Exdates = []int64{evStart + 10*evDay}
	assert.ErrorIs(t, e.createErr(n), ErrInvalid, "past COUNT")
	n.Exdates = []int64{evStart - evDay}
	assert.ErrorIs(t, e.createErr(n), ErrInvalid, "before the start")

	n.RRule = "FREQ=DAILY"
	n.Exdates = nil
	for i := 0; i < 101; i++ {
		n.Exdates = append(n.Exdates, evStart+int64(i)*evDay)
	}
	assert.ErrorIs(t, e.createErr(n), ErrInvalid, "101 exdates")
	n.Exdates = n.Exdates[:100]
	assert.NoError(t, e.createErr(n))

	// A rule change prunes exdates that no longer match.
	rule := "FREQ=WEEKLY;COUNT=4"
	got, prev, changed, err := e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{RRule: &rule})
	require.NoError(t, err)
	assert.True(t, changed)
	assert.Equal(t, ev.Exdates, prev.Exdates)
	assert.Equal(t, []int64{}, got.Exdates, "days 1 and 3 are not Mondays of the weekly series")
	reread, err := e.s.GetEvent(e.ctx, ev.ID)
	require.NoError(t, err)
	assert.Equal(t, got, reread)

	// A start change keeps the exdates that still match and drops the rest.
	n.RRule, n.Exdates = "FREQ=DAILY;COUNT=10", []int64{evStart + 2*evDay, evStart + 5*evDay}
	ev = e.create(t, n)
	newStart := evStart + 3*evDay
	newEnd := newStart + hourMs
	got, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{StartAt: &newStart, EndAt: &newEnd})
	require.NoError(t, err)
	assert.Equal(t, []int64{evStart + 5*evDay}, got.Exdates)

	// An explicit exdates list is validated strictly.
	bad := []int64{newStart + 1}
	_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{Exdates: &bad})
	assert.ErrorIs(t, err, ErrInvalid)
	good := []int64{newStart + evDay}
	got, _, changed, err = e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{Exdates: &good})
	require.NoError(t, err)
	assert.True(t, changed)
	assert.Equal(t, good, got.Exdates)
	empty := []int64{}
	got, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{Exdates: &empty})
	require.NoError(t, err)
	assert.Equal(t, []int64{}, got.Exdates)

	// Dropping the rule drops the exdates and the series end.
	_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{Exdates: &good})
	require.NoError(t, err)
	none := ""
	got, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{RRule: &none})
	require.NoError(t, err)
	assert.Equal(t, []int64{}, got.Exdates)
	assert.Zero(t, got.SeriesEndAt)
}

func TestEventPatch(t *testing.T) {
	e := newEvEnv(t)
	n := e.base()
	n.RRule = "FREQ=DAILY;COUNT=3"
	ev := e.create(t, n)
	actor := model.NewId()

	same := ev.Title
	rule := "freq=daily;count=3"
	got, prev, changed, err := e.s.PatchEvent(e.ctx, ev.ID, actor, EventPatch{Title: &same, RRule: &rule})
	require.NoError(t, err)
	assert.False(t, changed)
	assert.Equal(t, ev, prev)
	assert.Equal(t, ev.UpdateAt, got.UpdateAt)
	_, _, changed, err = e.s.PatchEvent(e.ctx, ev.ID, actor, EventPatch{})
	require.NoError(t, err)
	assert.False(t, changed)
	same2 := []string{}
	_, _, changed, err = e.s.PatchEvent(e.ctx, ev.ID, actor, EventPatch{ParticipantIDs: &same2})
	require.NoError(t, err)
	assert.False(t, changed)
	reread, err := e.s.GetEvent(e.ctx, ev.ID)
	require.NoError(t, err)
	assert.Equal(t, ev, reread, "a no-op writes nothing, not even updated_by")

	title, newEnd, p1 := "New", ev.StartAt+2*hourMs, model.NewId()
	got, prev, changed, err = e.s.PatchEvent(e.ctx, ev.ID, actor, EventPatch{Title: &title, EndAt: &newEnd, ParticipantIDs: &[]string{p1}})
	require.NoError(t, err)
	assert.True(t, changed)
	assert.Equal(t, ev, prev)
	assert.Equal(t, "New", got.Title)
	assert.Equal(t, actor, got.UpdatedBy)
	assert.Equal(t, ev.CreatedBy, got.CreatedBy)
	assert.Equal(t, []string{p1}, got.ParticipantIDs)
	assert.Equal(t, newEnd+2*evDay, got.SeriesEndAt, "series end follows the new duration")
	reread, err = e.s.GetEvent(e.ctx, ev.ID)
	require.NoError(t, err)
	assert.Equal(t, got, reread)

	// Participants replace in full, including with the empty list.
	_, _, changed, err = e.s.PatchEvent(e.ctx, ev.ID, actor, EventPatch{ParticipantIDs: &same2})
	require.NoError(t, err)
	assert.True(t, changed)
	assert.Equal(t, 0, countRows(t, e.s, "wb_event_participants"))

	// A timezone change recomputes the series end.
	tz := "America/New_York"
	got2, _, _, err := e.s.PatchEvent(e.ctx, ev.ID, actor, EventPatch{TZ: &tz})
	require.NoError(t, err)
	assert.Equal(t, tz, got2.TZ)
	wantEnd, err := SeriesEnd(got2.StartAt, got2.EndAt, tz, false, got2.RRule)
	require.NoError(t, err)
	assert.Equal(t, wantEnd, got2.SeriesEndAt)

	// Validation failures write nothing.
	long := strings.Repeat("a", 201)
	_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, actor, EventPatch{Title: &long})
	assert.ErrorIs(t, err, ErrInvalid)
	before := evStart - 1
	_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, actor, EventPatch{EndAt: &before})
	assert.ErrorIs(t, err, ErrInvalid)
	_, _, _, err = e.s.PatchEvent(e.ctx, model.NewId(), actor, EventPatch{Title: &title})
	assert.ErrorIs(t, err, ErrNotFound)
	_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, "bad", EventPatch{Title: &title})
	assert.ErrorIs(t, err, ErrInvalid)
	after, err := e.s.GetEvent(e.ctx, ev.ID)
	require.NoError(t, err)
	assert.Equal(t, got2, after)

	// Turning an event all-day needs midnights.
	yes := true
	_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, actor, EventPatch{AllDay: &yes})
	assert.ErrorIs(t, err, ErrInvalid)
}

func TestEventPatchMoveCalendar(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base())
	actor := e.user // a personal calendar only takes its owner

	other, err := e.s.CreateCalendar(e.ctx, model.NewId(), e.user, "Elsewhere", "")
	require.NoError(t, err)
	_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, actor, EventPatch{CalendarID: &other.ID})
	assert.ErrorIs(t, err, ErrInvalid, "another team")
	missing := model.NewId()
	_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, actor, EventPatch{CalendarID: &missing})
	assert.ErrorIs(t, err, ErrNotFound)
	bad := "x"
	_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, actor, EventPatch{CalendarID: &bad})
	assert.ErrorIs(t, err, ErrInvalid)

	got, _, changed, err := e.s.PatchEvent(e.ctx, ev.ID, actor, EventPatch{CalendarID: &e.pers.ID})
	require.NoError(t, err)
	assert.True(t, changed)
	assert.Equal(t, e.pers.ID, got.CalendarID)
	assert.Equal(t, e.team, got.TeamID)

	// A private event cannot move to a team calendar, nor become private there.
	priv := "private"
	got, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, actor, EventPatch{Visibility: &priv})
	require.NoError(t, err)
	assert.Equal(t, "private", got.Visibility)
	_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, actor, EventPatch{CalendarID: &e.team1.ID})
	assert.ErrorIs(t, err, ErrInvalid)
	team := "team"
	_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, actor, EventPatch{CalendarID: &e.team1.ID, Visibility: &team})
	assert.NoError(t, err)
}

func TestEventDelete(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, func() NewEvent { n := e.base(); n.ParticipantIDs = []string{model.NewId()}; return n }())
	keep := e.create(t, e.base())
	e.inbox(t, "event", ev.ID)
	e.inbox(t, "event", ev.ID)
	e.inbox(t, "event", keep.ID)
	e.inbox(t, "doc", "")
	assert.Equal(t, 4, countRows(t, e.s, "wb_inbox"))

	require.NoError(t, e.s.DeleteEvent(e.ctx, ev.ID))
	_, err := e.s.GetEvent(e.ctx, ev.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.Equal(t, 1, countRows(t, e.s, "wb_events"))
	assert.Equal(t, 0, countRows(t, e.s, "wb_event_participants"))
	assert.Equal(t, 2, countRows(t, e.s, "wb_inbox"))
	assert.ErrorIs(t, e.s.DeleteEvent(e.ctx, ev.ID), ErrNotFound)
}

func (e *evEnv) rangeOf(t *testing.T, viewer string, from, to int64, limit int) ([]*Event, []EventOccurrence, bool) {
	t.Helper()
	evs, occs, trunc, err := e.s.ListEventRange(e.ctx, e.team, nil, from, to, viewer, limit)
	require.NoError(t, err)
	return evs, occs, trunc
}

func evIDs(evs []*Event) []string {
	out := []string{}
	for _, e := range evs {
		out = append(out, e.ID)
	}
	return out
}

func TestEventRangeNonRecurringEdges(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base()) // [evStart, evStart+1h)
	cases := []struct {
		name     string
		from, to int64
		want     bool
	}{
		{"inside", evStart - hourMs, evStart + 2*hourMs, true},
		{"window ends at start", evStart - hourMs, evStart, false},
		{"window ends 1ms after start", evStart - hourMs, evStart + 1, true},
		{"window starts at end", evStart + hourMs, evStart + 2*hourMs, false},
		{"window starts 1ms before end", evStart + hourMs - 1, evStart + 2*hourMs, true},
		{"inside event", evStart + 10, evStart + 20, true},
		{"before", evStart - 2*hourMs, evStart - hourMs, false},
	}
	for _, c := range cases {
		evs, occs, trunc := e.rangeOf(t, e.user, c.from, c.to, 100)
		assert.False(t, trunc)
		if c.want {
			assert.Equal(t, []string{ev.ID}, evIDs(evs), c.name)
			assert.Equal(t, []EventOccurrence{{ev.ID, evStart, evStart + hourMs}}, occs, c.name)
		} else {
			assert.Empty(t, evs, c.name)
			assert.Empty(t, occs, c.name)
		}
	}
	evs, occs, _ := e.rangeOf(t, e.user, evStart+10, evStart+20, 100)
	assert.NotNil(t, evs)
	assert.NotNil(t, occs)
	evs, occs, _ = e.rangeOf(t, e.user, 1, 2, 100)
	assert.NotNil(t, evs, "never nil")
	assert.NotNil(t, occs, "never nil")
}

func TestEventRangeRecurring(t *testing.T) {
	e := newEvEnv(t)
	n := e.base()
	n.RRule = "FREQ=DAILY"
	open := e.create(t, n)
	n.RRule = "FREQ=DAILY;COUNT=2"
	ended := e.create(t, n)
	n.RRule = "FREQ=DAILY;COUNT=40"
	n.Exdates = []int64{evStart + 31*evDay}
	n.Title = "counted"
	counted := e.create(t, n)

	from := evStart + 30*evDay
	evs, occs, trunc := e.rangeOf(t, e.user, from, from+3*evDay, 100)
	assert.False(t, trunc)
	assert.ElementsMatch(t, []string{open.ID, counted.ID}, evIDs(evs), "the series that ended is excluded")
	assert.NotContains(t, evIDs(evs), ended.ID)
	var openStarts, countedStarts []int64
	for _, o := range occs {
		switch o.EventID {
		case open.ID:
			openStarts = append(openStarts, o.StartAt)
		case counted.ID:
			countedStarts = append(countedStarts, o.StartAt)
		}
	}
	assert.Equal(t, []int64{from, from + evDay, from + 2*evDay}, openStarts)
	assert.Equal(t, []int64{from, from + 2*evDay}, countedStarts, "exdate skipped")
	for i := 1; i < len(occs); i++ {
		assert.LessOrEqual(t, occs[i-1].StartAt, occs[i].StartAt, "ordered by start")
	}

	// The window right after the last occurrence of the ended series.
	evs, _, _ = e.rangeOf(t, e.user, evStart+evDay+hourMs, evStart+2*evDay, 100)
	assert.NotContains(t, evIDs(evs), ended.ID)
	evs, _, _ = e.rangeOf(t, e.user, evStart+evDay+hourMs-1, evStart+2*evDay, 100)
	assert.Contains(t, evIDs(evs), ended.ID, "the last occurrence still overlaps by 1 ms")

	// A series that has not started yet is excluded.
	evs, _, _ = e.rangeOf(t, e.user, evStart-5*evDay, evStart-evDay, 100)
	assert.Empty(t, evs)
}

func TestEventRangeVisibility(t *testing.T) {
	e := newEvEnv(t)
	part, other := model.NewId(), model.NewId()
	n := e.base()
	n.CalendarID, n.Visibility, n.ParticipantIDs = e.pers.ID, "private", []string{part}
	priv := e.create(t, n)
	pub := e.create(t, e.base())

	from, to := evStart-hourMs, evStart+2*hourMs
	evs, _, _ := e.rangeOf(t, e.user, from, to, 100)
	assert.ElementsMatch(t, []string{priv.ID, pub.ID}, evIDs(evs), "creator")
	evs, _, _ = e.rangeOf(t, part, from, to, 100)
	assert.ElementsMatch(t, []string{priv.ID, pub.ID}, evIDs(evs), "participant")
	evs, occs, _ := e.rangeOf(t, other, from, to, 100)
	assert.Equal(t, []string{pub.ID}, evIDs(evs), "everyone else sees only the team event")
	assert.Len(t, occs, 1)
	for _, ev := range evs {
		assert.NotContains(t, ev.ParticipantIDs, "")
	}
	evs, _, _ = e.rangeOf(t, "", from, to, 100)
	assert.Equal(t, []string{pub.ID}, evIDs(evs), "no viewer")

	// Calendar filter.
	evs, _, _, err := e.s.ListEventRange(e.ctx, e.team, []string{e.pers.ID}, from, to, e.user, 100)
	require.NoError(t, err)
	assert.Equal(t, []string{priv.ID}, evIDs(evs))
	evs, _, _, err = e.s.ListEventRange(e.ctx, e.team, []string{e.pers.ID, e.team1.ID}, from, to, e.user, 100)
	require.NoError(t, err)
	assert.Len(t, evs, 2)

	// Another team sees nothing.
	evs, _, _, err = e.s.ListEventRange(e.ctx, model.NewId(), nil, from, to, e.user, 100)
	require.NoError(t, err)
	assert.Empty(t, evs)
}

func TestEventRangeLimits(t *testing.T) {
	e := newEvEnv(t)
	_, _, _, err := e.s.ListEventRange(e.ctx, e.team, nil, evStart, evStart+50*evDay, e.user, 10)
	assert.NoError(t, err, "50 days is allowed")
	for _, r := range [][2]int64{{evStart, evStart + 50*evDay + 1}, {evStart, evStart}, {evStart + 1, evStart}} {
		_, _, _, err = e.s.ListEventRange(e.ctx, e.team, nil, r[0], r[1], e.user, 10)
		assert.ErrorIs(t, err, ErrInvalid, "%v", r)
	}
	_, _, _, err = e.s.ListEventRange(e.ctx, "bad", nil, evStart, evStart+evDay, e.user, 10)
	assert.ErrorIs(t, err, ErrInvalid)
}

func TestEventRangeTruncated(t *testing.T) {
	e := newEvEnv(t)
	n := e.base()
	n.RRule = "FREQ=DAILY"
	e.create(t, n)
	evs, occs, trunc := e.rangeOf(t, e.user, evStart, evStart+10*evDay, 4)
	assert.True(t, trunc)
	assert.Len(t, occs, 4)
	assert.Len(t, evs, 1)
	_, occs, trunc = e.rangeOf(t, e.user, evStart, evStart+4*evDay, 4)
	assert.False(t, trunc, "exactly at the cap is not truncated")
	assert.Len(t, occs, 4)

	// The cap is shared across events.
	for i := 0; i < 3; i++ {
		m := e.base()
		m.StartAt, m.EndAt = evStart+int64(i)*hourMs, evStart+int64(i+1)*hourMs
		e.create(t, m)
	}
	_, occs, trunc = e.rangeOf(t, e.user, evStart, evStart+evDay, 3)
	assert.True(t, trunc)
	assert.Len(t, occs, 3)
	_, occs, trunc = e.rangeOf(t, e.user, evStart, evStart+evDay, 0)
	assert.True(t, trunc)
	assert.Empty(t, occs)
}

func TestEventRangeDST(t *testing.T) {
	e := newEvEnv(t)
	ny := nyLoc(t)
	start := ms(2027, 3, 8, 9, 0, ny) // Monday 09:00 EST
	n := e.base()
	n.TZ, n.RRule, n.StartAt, n.EndAt = "America/New_York", "FREQ=WEEKLY", start, start+hourMs
	e.create(t, n)

	from, to := ms(2027, 3, 1, 0, 0, ny), ms(2027, 4, 15, 0, 0, ny)
	_, occs, _ := e.rangeOf(t, e.user, from, to, 100)
	require.Len(t, occs, 6)
	for i, o := range occs {
		assert.Equal(t, ms(2027, 3, 8+7*i, 9, 0, ny), o.StartAt, "09:00 local across spring forward")
		assert.Equal(t, 9, time.UnixMilli(o.StartAt).In(ny).Hour())
		assert.Equal(t, hourMs, o.EndAt-o.StartAt)
	}
	assert.Equal(t, evDay*7-hourMs, occs[1].StartAt-occs[0].StartAt)

	// Fall back 2027-11-07 (a Sunday): a Monday series stays 09:00 local.
	from, to = ms(2027, 10, 25, 0, 0, ny), ms(2027, 11, 20, 0, 0, ny)
	_, occs, _ = e.rangeOf(t, e.user, from, to, 100)
	require.NotEmpty(t, occs)
	for _, o := range occs {
		assert.Equal(t, 9, time.UnixMilli(o.StartAt).In(ny).Hour())
	}
}
