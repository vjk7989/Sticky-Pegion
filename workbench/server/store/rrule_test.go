package store

import (
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func nyLoc(t *testing.T) *time.Location {
	t.Helper()
	loc, err := time.LoadLocation("America/New_York")
	require.NoError(t, err)
	return loc
}

func ms(y int, m time.Month, d, h, mi int, loc *time.Location) int64 {
	return time.Date(y, m, d, h, mi, 0, 0, loc).UnixMilli()
}

const hourMs = int64(time.Hour / time.Millisecond)

func starts(occs []Occ) []int64 {
	out := make([]int64, len(occs))
	for i, o := range occs {
		out[i] = o.Start
	}
	return out
}

func TestParseRRule(t *testing.T) {
	ok := []struct{ in, want string }{
		{"", ""},
		{"FREQ=DAILY", "FREQ=DAILY"},
		{"freq=daily", "FREQ=DAILY"},
		{"FREQ=DAILY;INTERVAL=1", "FREQ=DAILY"},
		{"INTERVAL=3;FREQ=WEEKLY", "FREQ=WEEKLY;INTERVAL=3"},
		{"FREQ=WEEKLY;BYDAY=FR,mo,WE,MO", "FREQ=WEEKLY;BYDAY=MO,WE,FR"},
		{"COUNT=5;BYDAY=SU,SA;FREQ=WEEKLY;INTERVAL=99", "FREQ=WEEKLY;INTERVAL=99;BYDAY=SA,SU;COUNT=5"},
		{"FREQ=MONTHLY;COUNT=730", "FREQ=MONTHLY;COUNT=730"},
		{"FREQ=MONTHLY;UNTIL=20271231T235959Z", "FREQ=MONTHLY;UNTIL=20271231T235959Z"},
		{"FREQ=MONTHLY;until=20271231t235959z", "FREQ=MONTHLY;UNTIL=20271231T235959Z"},
	}
	for _, c := range ok {
		got, err := ParseRRule(c.in)
		require.NoError(t, err, c.in)
		assert.Equal(t, c.want, got, c.in)
		again, err := ParseRRule(got)
		require.NoError(t, err)
		assert.Equal(t, got, again, "canonical form is stable")
	}

	bad := []string{
		"INTERVAL=2", "FREQ=YEARLY", "FREQ=HOURLY", "FREQ=", "FREQ", ";", "FREQ=DAILY;",
		"FREQ=DAILY;FREQ=DAILY", "FREQ=DAILY;INTERVAL=2;INTERVAL=3",
		"FREQ=DAILY;INTERVAL=0", "FREQ=DAILY;INTERVAL=100", "FREQ=DAILY;INTERVAL=-1", "FREQ=DAILY;INTERVAL=+2", "FREQ=DAILY;INTERVAL=x",
		"FREQ=DAILY;COUNT=0", "FREQ=DAILY;COUNT=731", "FREQ=DAILY;COUNT=1.5",
		"FREQ=DAILY;COUNT=2;UNTIL=20271231T235959Z",
		"FREQ=DAILY;UNTIL=20271231", "FREQ=DAILY;UNTIL=20271331T235959Z", "FREQ=DAILY;UNTIL=20271231T235959",
		"FREQ=DAILY;BYDAY=MO", "FREQ=MONTHLY;BYDAY=MO", "FREQ=WEEKLY;BYDAY=XX", "FREQ=WEEKLY;BYDAY=", "FREQ=WEEKLY;BYDAY=MO,,TU", "FREQ=WEEKLY;BYDAY=1MO",
		"FREQ=DAILY;BYMONTHDAY=1", "FREQ=DAILY;WKST=MO", "FREQ=DAILY ", " FREQ=DAILY",
		"RRULE:FREQ=DAILY", "rrule:freq=daily",
		"FREQ=DAILY;COUNT=\x00", "\x00", "FREQ=DAILY\x00",
		"FREQ=DAILY;COUNT=" + strings.Repeat("1", 300),
	}
	for _, in := range bad {
		_, err := ParseRRule(in)
		assert.ErrorIs(t, err, ErrInvalid, "%q", in)
	}

	// 256 bytes is allowed, 257 is not.
	pad := "FREQ=DAILY;UNTIL=20271231T235959Z;"
	atLimit := pad + strings.Repeat("X=1;", (256-len(pad))/4)
	atLimit = atLimit[:len(atLimit)-1]
	_, err := ParseRRule(atLimit + strings.Repeat("A", 256-len(atLimit)))
	assert.ErrorIs(t, err, ErrInvalid, "unknown keys still fail at the limit")
	_, err = ParseRRule("FREQ=DAILY;" + strings.Repeat("A", 246))
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = ParseRRule("FREQ=DAILY;INTERVAL=2" + strings.Repeat(" ", 236))
	assert.ErrorIs(t, err, ErrInvalid)
}

func TestExpandBadInput(t *testing.T) {
	_, _, err := Expand(0, hourMs, "UTC", false, "FREQ=YEARLY", nil, 0, 1, 10)
	assert.ErrorIs(t, err, ErrInvalid)
	_, _, err = Expand(0, hourMs, "Not/AZone", false, "FREQ=DAILY", nil, 0, 1, 10)
	assert.ErrorIs(t, err, ErrInvalid)
	// An all-day event never needs the zone.
	_, _, err = Expand(0, dayMillis, "Not/AZone", true, "FREQ=DAILY;COUNT=1", nil, 0, dayMillis, 10)
	assert.NoError(t, err)
}

func TestExpandWeeklyAcrossNewYorkDST(t *testing.T) {
	ny := nyLoc(t)
	start := ms(2027, 3, 8, 9, 0, ny) // Monday 09:00 EST
	end := start + hourMs
	occs, trunc, err := Expand(start, end, "America/New_York", false, "FREQ=WEEKLY;COUNT=10", nil, start, ms(2027, 12, 1, 0, 0, ny), 100)
	require.NoError(t, err)
	assert.False(t, trunc)
	require.Len(t, occs, 10)
	for i, o := range occs {
		want := ms(2027, 3, 8+7*i, 9, 0, ny)
		assert.Equal(t, want, o.Start, "occurrence %d stays 09:00 local", i)
		assert.Equal(t, want+hourMs, o.End)
	}
	// 2027-03-15 is after spring forward: 09:00 EDT = 13:00Z, an hour earlier in UTC.
	assert.Equal(t, start+7*24*hourMs-hourMs, occs[1].Start)

	// Fall back 2027-11-07 (Sunday): weekly on Sunday 09:00.
	sun := ms(2027, 10, 31, 9, 0, ny)
	occs, _, err = Expand(sun, sun+hourMs, "America/New_York", false, "FREQ=WEEKLY", nil, sun, ms(2027, 11, 15, 0, 0, ny), 100)
	require.NoError(t, err)
	assert.Equal(t, []int64{sun, ms(2027, 11, 7, 9, 0, ny), ms(2027, 11, 14, 9, 0, ny)}, starts(occs))
	assert.Equal(t, sun+7*24*hourMs+hourMs, occs[1].Start, "09:00 EST is an hour later in UTC")
}

func TestExpandDailyKeepsDurationAbsolute(t *testing.T) {
	ny := nyLoc(t)
	start := ms(2027, 3, 13, 22, 0, ny)
	end := start + 8*hourMs // spans the spring-forward night
	occs, _, err := Expand(start, end, "America/New_York", false, "FREQ=DAILY;COUNT=3", nil, 0, ms(2027, 4, 1, 0, 0, ny), 10)
	require.NoError(t, err)
	require.Len(t, occs, 3)
	assert.Equal(t, ms(2027, 3, 14, 22, 0, ny), occs[1].Start)
	assert.Equal(t, 8*hourMs, occs[1].End-occs[1].Start)
}

func TestExpandMonthly(t *testing.T) {
	ny := nyLoc(t)
	start := ms(2027, 1, 31, 10, 0, ny)
	occs, _, err := Expand(start, start+hourMs, "America/New_York", false, "FREQ=MONTHLY", nil, 0, ms(2028, 1, 1, 0, 0, ny), 100)
	require.NoError(t, err)
	want := []int64{}
	for _, m := range []time.Month{1, 3, 5, 7, 8, 10, 12} {
		want = append(want, ms(2027, m, 31, 10, 0, ny))
	}
	assert.Equal(t, want, starts(occs), "months without a 31st are skipped")

	leap := ms(2027, 1, 29, 10, 0, ny)
	occs, _, err = Expand(leap, leap+hourMs, "America/New_York", false, "FREQ=MONTHLY;COUNT=15", nil, 0, ms(2029, 1, 1, 0, 0, ny), 100)
	require.NoError(t, err)
	got := starts(occs)
	assert.NotContains(t, got, ms(2027, 2, 28, 10, 0, ny))
	assert.Contains(t, got, ms(2028, 2, 29, 10, 0, ny), "leap-year February has a 29th")
	assert.Len(t, got, 15, "COUNT counts only emitted occurrences")
	assert.Equal(t, ms(2027, 3, 29, 10, 0, ny), got[1])

	// INTERVAL=2 from Jan 31: Jan, Mar, May, Jul, Sep (30 days: skipped), Nov (skipped).
	occs, _, err = Expand(start, start+hourMs, "America/New_York", false, "FREQ=MONTHLY;INTERVAL=2", nil, 0, ms(2028, 1, 1, 0, 0, ny), 100)
	require.NoError(t, err)
	assert.Equal(t, []int64{start, ms(2027, 3, 31, 10, 0, ny), ms(2027, 5, 31, 10, 0, ny), ms(2027, 7, 31, 10, 0, ny)}, starts(occs))
}

func TestExpandWeeklyByDay(t *testing.T) {
	// Wednesday 2027-01-06; BYDAY MO,WE,FR every 2 weeks, weeks anchored on the start's Monday (01-04).
	start := ms(2027, 1, 6, 12, 0, time.UTC)
	occs, _, err := Expand(start, start+hourMs, "UTC", false, "FREQ=WEEKLY;INTERVAL=2;BYDAY=FR,MO,WE", nil, 0, ms(2027, 2, 10, 0, 0, time.UTC), 100)
	require.NoError(t, err)
	var want []int64
	for _, d := range []int{6, 8, 18, 20, 22, 1 + 31, 3 + 31, 5 + 31} { // Jan 6, 8; Jan 18, 20, 22; Feb 1, 3, 5
		want = append(want, ms(2027, 1, d, 12, 0, time.UTC))
	}
	assert.Equal(t, want, starts(occs), "Monday of the start's week (Jan 4) is before the start and not emitted")

	// Without BYDAY the start's weekday is used.
	occs, _, err = Expand(start, start+hourMs, "UTC", false, "FREQ=WEEKLY;COUNT=3", nil, 0, ms(2028, 1, 1, 0, 0, time.UTC), 100)
	require.NoError(t, err)
	assert.Equal(t, []int64{start, start + 7*24*hourMs, start + 14*24*hourMs}, starts(occs))

	// Sunday start with BYDAY=MO,SU: the Monday of the start's week precedes it and is dropped.
	sun := ms(2027, 1, 3, 8, 0, time.UTC)
	occs, _, err = Expand(sun, sun+hourMs, "UTC", false, "FREQ=WEEKLY;BYDAY=MO,SU;COUNT=3", nil, 0, ms(2028, 1, 1, 0, 0, time.UTC), 100)
	require.NoError(t, err)
	assert.Equal(t, []int64{sun, ms(2027, 1, 4, 8, 0, time.UTC), ms(2027, 1, 10, 8, 0, time.UTC)}, starts(occs))
}

func TestExpandCountUntilAndExdates(t *testing.T) {
	start := ms(2027, 6, 1, 9, 0, time.UTC)
	day := 24 * hourMs
	far := ms(2030, 1, 1, 0, 0, time.UTC)

	occs, _, err := Expand(start, start+hourMs, "UTC", false, "FREQ=DAILY;COUNT=3", nil, 0, far, 100)
	require.NoError(t, err)
	assert.Equal(t, []int64{start, start + day, start + 2*day}, starts(occs))

	// UNTIL is inclusive of an occurrence starting exactly at it.
	occs, _, err = Expand(start, start+hourMs, "UTC", false, "FREQ=DAILY;UNTIL=20270603T090000Z", nil, 0, far, 100)
	require.NoError(t, err)
	assert.Len(t, occs, 3)
	occs, _, err = Expand(start, start+hourMs, "UTC", false, "FREQ=DAILY;UNTIL=20270603T085959Z", nil, 0, far, 100)
	require.NoError(t, err)
	assert.Len(t, occs, 2)

	// Exdates remove an occurrence but still count toward COUNT.
	occs, _, err = Expand(start, start+hourMs, "UTC", false, "FREQ=DAILY;COUNT=3", []int64{start + day}, 0, far, 100)
	require.NoError(t, err)
	assert.Equal(t, []int64{start, start + 2*day}, starts(occs))
	// An exdate that is off by a millisecond matches nothing.
	occs, _, err = Expand(start, start+hourMs, "UTC", false, "FREQ=DAILY;COUNT=3", []int64{start + day + 1}, 0, far, 100)
	require.NoError(t, err)
	assert.Len(t, occs, 3)
}

func TestExpandRangeSemantics(t *testing.T) {
	start := ms(2027, 6, 1, 9, 0, time.UTC)
	day := 24 * hourMs

	// A window in the middle of the series.
	occs, trunc, err := Expand(start, start+hourMs, "UTC", false, "FREQ=DAILY", nil, start+100*day, start+103*day, 100)
	require.NoError(t, err)
	assert.False(t, trunc)
	assert.Equal(t, []int64{start + 100*day, start + 101*day, start + 102*day}, starts(occs))

	// [from, to): an occurrence starting at `to` is out, one ending at `from` is out.
	occs, _, err = Expand(start, start+hourMs, "UTC", false, "FREQ=DAILY", nil, start+hourMs, start+day, 100)
	require.NoError(t, err)
	assert.Empty(t, occs)

	// A long occurrence that began before `from` but overlaps it is included.
	long := 30 * hourMs // 30 hours, daily: each overlaps the next day's window
	occs, _, err = Expand(start, start+long, "UTC", false, "FREQ=DAILY", nil, start+50*day+2*hourMs, start+50*day+3*hourMs, 100)
	require.NoError(t, err)
	assert.Equal(t, []int64{start + 49*day, start + 50*day}, starts(occs))

	// The same for a weekly series with a multi-day event.
	wk := 10 * day
	occs, _, err = Expand(start, start+wk, "UTC", false, "FREQ=WEEKLY", nil, start+70*day+2*day, start+70*day+3*day, 100)
	require.NoError(t, err)
	assert.Equal(t, []int64{start + 63*day, start + 70*day}, starts(occs))

	// A window before the series start is empty.
	occs, _, err = Expand(start, start+hourMs, "UTC", false, "FREQ=DAILY", nil, 0, start, 100)
	require.NoError(t, err)
	assert.Empty(t, occs)
}

func TestExpandAllDay(t *testing.T) {
	start := time.Date(2027, 3, 13, 0, 0, 0, 0, time.UTC).UnixMilli() // UTC midnight
	end := start + dayMillis
	occs, _, err := Expand(start, end, "America/New_York", true, "FREQ=DAILY;COUNT=3", nil, 0, start+10*dayMillis, 10)
	require.NoError(t, err)
	require.Len(t, occs, 3)
	for i, o := range occs {
		assert.Equal(t, start+int64(i)*dayMillis, o.Start, "UTC midnights, not shifted across DST in the zone")
		assert.Equal(t, o.Start+dayMillis, o.End)
	}

	occs, _, err = Expand(start, end, "UTC", true, "FREQ=MONTHLY;COUNT=2", nil, 0, start+100*dayMillis, 10)
	require.NoError(t, err)
	assert.Equal(t, []int64{start, time.Date(2027, 4, 13, 0, 0, 0, 0, time.UTC).UnixMilli()}, starts(occs))
}

func TestExpandMaxTruncates(t *testing.T) {
	start := ms(2027, 6, 1, 9, 0, time.UTC)
	far := start + 1000*dayMillis
	occs, trunc, err := Expand(start, start+hourMs, "UTC", false, "FREQ=DAILY", nil, 0, far, 5)
	require.NoError(t, err)
	assert.True(t, trunc)
	assert.Len(t, occs, 5)

	// Exactly max occurrences is not truncated.
	occs, trunc, err = Expand(start, start+hourMs, "UTC", false, "FREQ=DAILY;COUNT=5", nil, 0, far, 5)
	require.NoError(t, err)
	assert.False(t, trunc)
	assert.Len(t, occs, 5)
}

func TestSeriesEnd(t *testing.T) {
	ny := nyLoc(t)
	start := ms(2027, 3, 8, 9, 0, ny)
	end := start + hourMs

	got, err := SeriesEnd(start, end, "America/New_York", false, "FREQ=WEEKLY;COUNT=3")
	require.NoError(t, err)
	assert.Equal(t, ms(2027, 3, 22, 10, 0, ny), got)

	got, err = SeriesEnd(start, end, "America/New_York", false, "FREQ=DAILY;UNTIL=20270312T140000Z") // 09:00 EST Mar 12
	require.NoError(t, err)
	assert.Equal(t, ms(2027, 3, 12, 10, 0, ny), got, "UNTIL is inclusive")

	got, err = SeriesEnd(start, end, "America/New_York", false, "FREQ=DAILY")
	require.NoError(t, err)
	assert.Zero(t, got)

	got, err = SeriesEnd(start, end, "America/New_York", false, "FREQ=MONTHLY;COUNT=2")
	require.NoError(t, err)
	assert.Equal(t, ms(2027, 4, 8, 10, 0, ny), got)

	// All-day: UTC dates, end is exclusive.
	ad := time.Date(2027, 3, 13, 0, 0, 0, 0, time.UTC).UnixMilli()
	got, err = SeriesEnd(ad, ad+dayMillis, "America/New_York", true, "FREQ=DAILY;COUNT=2")
	require.NoError(t, err)
	assert.Equal(t, ad+2*dayMillis, got)

	// A single-occurrence COUNT ends with the first occurrence.
	got, err = SeriesEnd(start, end, "UTC", false, "FREQ=DAILY;COUNT=1")
	require.NoError(t, err)
	assert.Equal(t, end, got)

	_, err = SeriesEnd(start, end, "UTC", false, "FREQ=DAILY;UNTIL=20200101T000000Z")
	assert.ErrorIs(t, err, ErrInvalid, "UNTIL before the start leaves no occurrence")
	_, err = SeriesEnd(start, end, "UTC", false, "nonsense")
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = SeriesEnd(start, end, "UTC", false, "FREQ=DAILY;UNTIL=99991231T235959Z")
	assert.ErrorIs(t, err, ErrInvalid, "step cap")
}

func TestExpandPerformanceFarFuture(t *testing.T) {
	ny := nyLoc(t)
	start := ms(2027, 1, 1, 9, 0, ny)
	from := ms(2037, 1, 1, 0, 0, ny)
	begin := time.Now()
	for _, rule := range []string{"FREQ=DAILY", "FREQ=WEEKLY;BYDAY=MO,WE,FR", "FREQ=MONTHLY"} {
		occs, trunc, err := Expand(start, start+hourMs, "America/New_York", false, rule, nil, from, from+30*dayMillis, 2000)
		require.NoError(t, err, rule)
		assert.False(t, trunc, rule)
		assert.NotEmpty(t, occs, rule)
		for _, o := range occs {
			assert.GreaterOrEqual(t, o.End, from, rule)
			assert.Equal(t, 9, time.UnixMilli(o.Start).In(ny).Hour(), rule)
		}
	}
	assert.Less(t, time.Since(begin), budget(time.Second))
}
