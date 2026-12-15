package store

import (
	"fmt"
	"math"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Edge tests for the RRULE subset (H6.1, ADR-037/038). Pure Go, no DB.

func rrLoc(t *testing.T, name string) *time.Location {
	t.Helper()
	loc, err := time.LoadLocation(name)
	require.NoError(t, err)
	return loc
}

func rrUTC(y int, m time.Month, d, h, mi int) int64 {
	return time.Date(y, m, d, h, mi, 0, 0, time.UTC).UnixMilli()
}

func rrStarts(occs []Occ) []int64 {
	out := make([]int64, len(occs))
	for i, o := range occs {
		out[i] = o.Start
	}
	return out
}

func rrDates(occs []Occ, loc *time.Location) []string {
	out := make([]string, len(occs))
	for i, o := range occs {
		out[i] = time.UnixMilli(o.Start).In(loc).Format("2006-01-02 Mon 15:04")
	}
	return out
}

// rrBrute expands from the series start (no skip-ahead) and filters to [from, to).
func rrBrute(t *testing.T, start, end int64, tz string, allDay bool, rule string, from, to int64) []Occ {
	t.Helper()
	all, trunc, err := Expand(start, end, tz, allDay, rule, nil, start, to, 1_000_000)
	require.NoError(t, err)
	require.False(t, trunc, "brute expansion must not be capped")
	var out []Occ
	for _, o := range all {
		if o.End > from && o.Start < to {
			out = append(out, o)
		}
	}
	return out
}

// ---------- Parser ----------

func TestRrParseByDayCanonicalOrder(t *testing.T) {
	got, err := ParseRRule("FREQ=WEEKLY;BYDAY=SU,MO")
	require.NoError(t, err)
	assert.Equal(t, "FREQ=WEEKLY;BYDAY=MO,SU", got)
}

func TestRrParseByDayEdges(t *testing.T) {
	// Duplicates are deduplicated, not rejected (dev decision, also in rrule_test.go).
	got, err := ParseRRule("FREQ=WEEKLY;BYDAY=MO,MO")
	require.NoError(t, err)
	assert.Equal(t, "FREQ=WEEKLY;BYDAY=MO", got)

	for _, bad := range []string{
		"FREQ=WEEKLY;BYDAY=",    // empty list
		"FREQ=WEEKLY;BYDAY=MO,", // empty item
		"FREQ=WEEKLY;BYDAY=,MO",
		"FREQ=WEEKLY;BYDAY=1MO", // ordinal
		"FREQ=WEEKLY;BYDAY=-1FR",
		"FREQ=WEEKLY;BYDAY=MO;BYDAY=TU", // duplicate key
		"FREQ=WEEKLY;BYDAY=MONDAY",
		"FREQ=DAILY;BYDAY=MO", // WEEKLY only
		"FREQ=MONTHLY;BYDAY=MO",
	} {
		_, err := ParseRRule(bad)
		assert.ErrorIs(t, err, ErrInvalid, bad)
	}
}

func TestRrParseIntervalCountBounds(t *testing.T) {
	ok := map[string]string{
		"FREQ=DAILY;INTERVAL=1":   "FREQ=DAILY",
		"FREQ=DAILY;INTERVAL=99":  "FREQ=DAILY;INTERVAL=99",
		"FREQ=DAILY;INTERVAL=01":  "FREQ=DAILY", // leading zero accepted, canonicalised away
		"FREQ=DAILY;INTERVAL=007": "FREQ=DAILY;INTERVAL=7",
		"FREQ=DAILY;COUNT=1":      "FREQ=DAILY;COUNT=1",
		"FREQ=DAILY;COUNT=730":    "FREQ=DAILY;COUNT=730",
		"FREQ=DAILY;COUNT=0730":   "FREQ=DAILY;COUNT=730",
	}
	for in, want := range ok {
		got, err := ParseRRule(in)
		require.NoError(t, err, in)
		assert.Equal(t, want, got, in)
	}
	for _, bad := range []string{
		"FREQ=DAILY;INTERVAL=0", "FREQ=DAILY;INTERVAL=00", "FREQ=DAILY;INTERVAL=100",
		"FREQ=DAILY;INTERVAL=0000100", // 7 digits: over the digit limit
		"FREQ=DAILY;COUNT=0", "FREQ=DAILY;COUNT=731", "FREQ=DAILY;COUNT=-1", "FREQ=DAILY;COUNT=+1",
		"FREQ=DAILY;COUNT=99999999999999999999",
	} {
		_, err := ParseRRule(bad)
		assert.ErrorIs(t, err, ErrInvalid, bad)
	}
}

func TestRrParseUntilForms(t *testing.T) {
	got, err := ParseRRule("FREQ=DAILY;UNTIL=20271231T000000Z")
	require.NoError(t, err)
	assert.Equal(t, "FREQ=DAILY;UNTIL=20271231T000000Z", got)

	for _, bad := range []string{
		"FREQ=DAILY;UNTIL=20271231T000000",  // floating, no Z
		"FREQ=DAILY;UNTIL=20271231",         // DATE form: RFC 5545 allows it, the subset rejects it
		"FREQ=DAILY;UNTIL=20270230T000000Z", // Feb 30
		"FREQ=DAILY;UNTIL=20271301T000000Z",
		"FREQ=DAILY;UNTIL=20271231T240000Z",
		"FREQ=DAILY;UNTIL=2027-12-31T00:00:00Z",
		"FREQ=DAILY;UNTIL=20271231T000000+0100",
	} {
		_, err := ParseRRule(bad)
		assert.ErrorIs(t, err, ErrInvalid, bad)
	}
}

func TestRrParseUnsupportedAndShape(t *testing.T) {
	for _, bad := range []string{
		"FREQ=YEARLY", "FREQ=HOURLY", "FREQ=MINUTELY", "FREQ=SECONDLY",
		"RRULE:FREQ=DAILY", "rrule:FREQ=DAILY",
		"FREQ=DAILY;;COUNT=2", ";FREQ=DAILY", "FREQ=DAILY;", "FREQ==DAILY",
		"FREQ=DAILY ", " FREQ=DAILY", "FREQ = DAILY", "FREQ=DAILY; COUNT=2",
		"FREQ=DAILY\x00", "FREQ=DAILY\n",
		"FREQ=DAILY;WKST=MO", "FREQ=DAILY;BYMONTHDAY=1",
		"COUNT=3", // no FREQ
	} {
		_, err := ParseRRule(bad)
		assert.ErrorIs(t, err, ErrInvalid, "%q", bad)
	}
}

func TestRrParseLowercaseCanonical(t *testing.T) {
	got, err := ParseRRule("freq=weekly;interval=2;byday=fr,mo;count=10")
	require.NoError(t, err)
	assert.Equal(t, "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;COUNT=10", got)
}

func TestRrParseLengthBoundary(t *testing.T) {
	// 31 + 75*3 = 256 bytes, all valid (duplicate BYDAY items are deduplicated).
	s256 := "FREQ=WEEKLY;INTERVAL=1;BYDAY=MO" + strings.Repeat(",MO", 75)
	require.Len(t, s256, 256)
	got, err := ParseRRule(s256)
	require.NoError(t, err)
	assert.Equal(t, "FREQ=WEEKLY;BYDAY=MO", got)

	// Same rule with INTERVAL=01 (valid on its own) is 257 bytes.
	s257 := "FREQ=WEEKLY;INTERVAL=01;BYDAY=MO" + strings.Repeat(",MO", 75)
	require.Len(t, s257, 257)
	_, err = ParseRRule(s257)
	require.ErrorIs(t, err, ErrInvalid)
	assert.Contains(t, err.Error(), "longer than 256")

	// Multi-byte runes count bytes, not runes.
	_, err = ParseRRule(strings.Repeat("é", 129)) // 258 bytes
	assert.ErrorContains(t, err, "longer than 256")
}

func TestRrParseUnicode(t *testing.T) {
	// Fullwidth letters stay fullwidth after ToUpper: rejected, never mapped to ASCII.
	for _, bad := range []string{"ＦＲＥＱ=DAILY", "ｆｒｅｑ=daily", "FREQ=ＤＡＩＬＹ"} {
		_, err := ParseRRule(bad)
		assert.ErrorIs(t, err, ErrInvalid, bad)
	}
	assert.Equal(t, "ＦＲＥＱ", strings.ToUpper("ｆｒｅｑ"))

	// Only ASCII is uppercased: dotless i (U+0131) and long s (U+017F) are rejected.
	for _, bad := range []string{"FREQ=DA\u0131LY", "FREQ=WEEKLY;BYDAY=\u017fU"} {
		_, err := ParseRRule(bad)
		assert.ErrorIs(t, err, ErrInvalid, bad)
	}
}

func TestRrParseIdempotentTable(t *testing.T) {
	freqs := []string{"daily", "WEEKLY", "Monthly"}
	intervals := []string{"", "1", "01", "2", "99"}
	bydays := []string{"", "su,mo", "MO,WE,FR", "sa,SU,sa", "TU"}
	ends := []string{"", "COUNT=1", "count=730", "UNTIL=20300101T120000Z", "until=20261231t235959z"}
	n := 0
	for fi, f := range freqs {
		for ii, iv := range intervals {
			for bi, bd := range bydays {
				if bd != "" && strings.ToUpper(f) != "WEEKLY" {
					continue
				}
				for ei, e := range ends {
					parts := []string{"FREQ=" + f}
					if iv != "" {
						parts = append(parts, "interval="+iv)
					}
					if bd != "" {
						parts = append(parts, "BYDAY="+bd)
					}
					if e != "" {
						parts = append(parts, e)
					}
					// deterministic rotation of part order
					rot := (fi + ii + bi + ei) % len(parts)
					parts = append(parts[rot:], parts[:rot]...)
					in := strings.Join(parts, ";")
					canon, err := ParseRRule(in)
					require.NoError(t, err, in)
					assert.Equal(t, strings.ToUpper(canon), canon, in)
					again, err := ParseRRule(canon)
					require.NoError(t, err, canon)
					assert.Equal(t, canon, again, "idempotent: %s", in)
					n++
				}
			}
		}
	}
	assert.Greater(t, n, 100)
}

// ---------- DST ----------

func TestRrDSTSpringForwardGap(t *testing.T) {
	// A daily event whose wall time falls in the spring-forward gap. The day is
	// never skipped; a gap time moves forward by the gap length (ADR-037).
	cases := []struct {
		tz      string
		y       int
		m       time.Month
		d       int
		h, mi   int
		wantUTC int64 // instant on the gap day
	}{
		// New York: 02:30 -> 03:30 EDT (07:30Z).
		{"America/New_York", 2027, 3, 14, 2, 30, rrUTC(2027, 3, 14, 7, 30)},
		// London moves forward: 01:30 -> 02:30 BST (01:30Z).
		{"Europe/London", 2027, 3, 28, 1, 30, rrUTC(2027, 3, 28, 1, 30)},
		// Lord Howe (30-minute shift) moves forward: 02:15 -> 02:45 +11 (15:45Z the day before).
		{"Australia/Lord_Howe", 2027, 10, 3, 2, 15, rrUTC(2027, 10, 2, 15, 45)},
	}
	for _, c := range cases {
		loc := rrLoc(t, c.tz)
		start := time.Date(c.y, c.m, c.d-2, c.h, c.mi, 0, 0, loc).UnixMilli()
		occs, trunc, err := Expand(start, start+hourMs, c.tz, false, "FREQ=DAILY;COUNT=5", nil, start, start+10*dayMillis, 100)
		require.NoError(t, err, c.tz)
		require.False(t, trunc)
		require.Len(t, occs, 5, "%s: the gap day is not skipped", c.tz)
		assert.Equal(t, c.wantUTC, occs[2].Start, "%s gap-day instant got %s", c.tz, time.UnixMilli(occs[2].Start).UTC())
		for i, o := range occs {
			assert.Equal(t, hourMs, o.End-o.Start, c.tz)
			lt := time.UnixMilli(o.Start).In(loc)
			assert.Equal(t, c.d-2+i, lt.Day(), "%s: one occurrence per local day", c.tz)
			if i != 2 {
				assert.Equal(t, c.h, lt.Hour(), c.tz)
				assert.Equal(t, c.mi, lt.Minute(), c.tz)
			}
		}
	}
}

func TestRrDSTFallBackOnce(t *testing.T) {
	cases := []struct {
		tz      string
		y       int
		m       time.Month
		d       int
		h, mi   int
		wantUTC int64
	}{
		// New York takes the earlier (EDT) instant.
		{"America/New_York", 2027, 11, 7, 1, 30, rrUTC(2027, 11, 7, 5, 30)},
		// London takes the earlier (BST) instant.
		{"Europe/London", 2027, 10, 31, 1, 30, rrUTC(2027, 10, 31, 0, 30)},
		// Lord Howe takes the earlier (+11) instant.
		{"Australia/Lord_Howe", 2027, 4, 4, 1, 45, rrUTC(2027, 4, 3, 14, 45)},
	}
	for _, c := range cases {
		loc := rrLoc(t, c.tz)
		start := time.Date(c.y, c.m, c.d-3, c.h, c.mi, 0, 0, loc).UnixMilli()
		from := time.Date(c.y, c.m, c.d-1, 0, 0, 0, 0, loc).UnixMilli()
		to := time.Date(c.y, c.m, c.d+2, 0, 0, 0, 0, loc).UnixMilli()
		occs, _, err := Expand(start, start+hourMs, c.tz, false, "FREQ=DAILY", nil, from, to, 100)
		require.NoError(t, err)
		require.Len(t, occs, 3, "%s: %v", c.tz, rrDates(occs, loc))
		onDay := 0
		for _, o := range occs {
			lt := time.UnixMilli(o.Start).In(loc)
			if lt.Day() == c.d {
				onDay++
				assert.Equal(t, c.wantUTC, o.Start, c.tz)
			}
			assert.Equal(t, c.h, lt.Hour(), c.tz)
			assert.Equal(t, c.mi, lt.Minute(), c.tz)
			assert.Equal(t, hourMs, o.End-o.Start)
		}
		assert.Equal(t, 1, onDay, "%s: the ambiguous time is emitted exactly once", c.tz)
	}
}

func TestRrDSTDurationAbsolute(t *testing.T) {
	for _, tz := range []string{"America/New_York", "Europe/London", "Australia/Lord_Howe"} {
		loc := rrLoc(t, tz)
		start := time.Date(2027, 1, 1, 9, 0, 0, 0, loc).UnixMilli()
		occs, _, err := Expand(start, start+hourMs, tz, false, "FREQ=DAILY", nil, start, start+400*dayMillis, 1000)
		require.NoError(t, err)
		require.GreaterOrEqual(t, len(occs), 399)
		sawShort, sawLong := false, false
		for i, o := range occs {
			assert.Equal(t, hourMs, o.End-o.Start, tz)
			assert.Equal(t, 9, time.UnixMilli(o.Start).In(loc).Hour(), tz)
			if i > 0 {
				gap := o.Start - occs[i-1].Start
				switch gap {
				case dayMillis:
				case dayMillis - hourMs, dayMillis - hourMs/2:
					sawShort = true
				case dayMillis + hourMs, dayMillis + hourMs/2:
					sawLong = true
				default:
					t.Errorf("%s: unexpected gap %d", tz, gap)
				}
			}
		}
		assert.True(t, sawShort && sawLong, "%s crosses both transitions", tz)
	}
}

// ---------- WEEKLY ----------

func TestRrWeeklyIntervalFromWednesday(t *testing.T) {
	start := rrUTC(2027, 1, 6, 9, 0) // Wednesday
	occs, _, err := Expand(start, start+hourMs, "UTC", false, "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE,FR", nil, start-30*dayMillis, rrUTC(2027, 2, 6, 0, 0), 100)
	require.NoError(t, err)
	assert.Equal(t, []string{
		"2027-01-06 Wed 09:00", "2027-01-08 Fri 09:00",
		"2027-01-18 Mon 09:00", "2027-01-20 Wed 09:00", "2027-01-22 Fri 09:00",
		"2027-02-01 Mon 09:00", "2027-02-03 Wed 09:00", "2027-02-05 Fri 09:00",
	}, rrDates(occs, time.UTC))
}

func TestRrWeeklySundayStartMonday(t *testing.T) {
	start := rrUTC(2027, 1, 3, 9, 0) // Sunday; its ISO week's Monday is 2026-12-28
	occs, _, err := Expand(start, start+hourMs, "UTC", false, "FREQ=WEEKLY;BYDAY=MO;COUNT=2", nil, start-30*dayMillis, start+60*dayMillis, 100)
	require.NoError(t, err)
	assert.Equal(t, []string{"2027-01-04 Mon 09:00", "2027-01-11 Mon 09:00"}, rrDates(occs, time.UTC))

	// The start itself is not an occurrence when its weekday is not in BYDAY.
	end, err := SeriesEnd(start, start+hourMs, "UTC", false, "FREQ=WEEKLY;BYDAY=MO;COUNT=2")
	require.NoError(t, err)
	assert.Equal(t, rrUTC(2027, 1, 11, 10, 0), end)
}

func TestRrWeeklyCountByDay(t *testing.T) {
	start := rrUTC(2027, 1, 6, 9, 0) // Wednesday
	occs, _, err := Expand(start, start+hourMs, "UTC", false, "FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=5", nil, start, start+365*dayMillis, 100)
	require.NoError(t, err)
	assert.Equal(t, []string{
		"2027-01-06 Wed 09:00", "2027-01-08 Fri 09:00",
		"2027-01-11 Mon 09:00", "2027-01-13 Wed 09:00", "2027-01-15 Fri 09:00",
	}, rrDates(occs, time.UTC))
}

func TestRrWeeklyUntilBoundary(t *testing.T) {
	start := rrUTC(2027, 1, 4, 9, 0) // Monday
	// UNTIL exactly the 3rd occurrence start: included.
	occs, _, err := Expand(start, start+hourMs, "UTC", false, "FREQ=WEEKLY;UNTIL=20270118T090000Z", nil, start, start+365*dayMillis, 100)
	require.NoError(t, err)
	assert.Len(t, occs, 3)

	// Occurrences 1 ms after UNTIL: the 3rd is excluded.
	s1 := start + 1
	occs, _, err = Expand(s1, s1+hourMs, "UTC", false, "FREQ=WEEKLY;UNTIL=20270118T090000Z", nil, s1, s1+365*dayMillis, 100)
	require.NoError(t, err)
	assert.Len(t, occs, 2)

	// UNTIL one second before: excluded.
	occs, _, err = Expand(start, start+hourMs, "UTC", false, "FREQ=WEEKLY;UNTIL=20270118T085959Z", nil, start, start+365*dayMillis, 100)
	require.NoError(t, err)
	assert.Len(t, occs, 2)
}

// ---------- MONTHLY ----------

func TestRrMonthly31st(t *testing.T) {
	start := rrUTC(2027, 1, 31, 9, 0)
	occs, _, err := Expand(start, start+hourMs, "UTC", false, "FREQ=MONTHLY", nil, start, rrUTC(2028, 1, 1, 0, 0), 100)
	require.NoError(t, err)
	var months []time.Month
	for _, o := range occs {
		tt := time.UnixMilli(o.Start).UTC()
		assert.Equal(t, 31, tt.Day())
		months = append(months, tt.Month())
	}
	assert.Equal(t, []time.Month{1, 3, 5, 7, 8, 10, 12}, months)

	occs, _, err = Expand(start, start+hourMs, "UTC", false, "FREQ=MONTHLY;COUNT=5", nil, start, math.MaxInt64, 100)
	require.NoError(t, err)
	assert.Equal(t, []string{
		"2027-01-31 Sun 09:00", "2027-03-31 Wed 09:00", "2027-05-31 Mon 09:00",
		"2027-07-31 Sat 09:00", "2027-08-31 Tue 09:00",
	}, rrDates(occs, time.UTC))
	end, err := SeriesEnd(start, start+hourMs, "UTC", false, "FREQ=MONTHLY;COUNT=5")
	require.NoError(t, err)
	assert.Equal(t, rrUTC(2027, 8, 31, 10, 0), end)
}

func TestRrMonthlyLeapDay(t *testing.T) {
	start := rrUTC(2028, 2, 29, 9, 0)
	occs, _, err := Expand(start, start+hourMs, "UTC", false, "FREQ=MONTHLY;COUNT=3", nil, start, math.MaxInt64, 100)
	require.NoError(t, err)
	assert.Equal(t, []string{"2028-02-29 Tue 09:00", "2028-03-29 Wed 09:00", "2028-04-29 Sat 09:00"}, rrDates(occs, time.UTC))

	// Every 12 months from Feb 29 only lands in leap years.
	occs, _, err = Expand(start, start+hourMs, "UTC", false, "FREQ=MONTHLY;INTERVAL=12;COUNT=3", nil, start, math.MaxInt64, 100)
	require.NoError(t, err)
	assert.Equal(t, []string{"2028-02-29 Tue 09:00", "2032-02-29 Sun 09:00", "2036-02-29 Fri 09:00"}, rrDates(occs, time.UTC))
}

func TestRrMonthly30thSkipsFebruary(t *testing.T) {
	start := rrUTC(2027, 1, 30, 9, 0)
	occs, _, err := Expand(start, start+hourMs, "UTC", false, "FREQ=MONTHLY;COUNT=3", nil, start, math.MaxInt64, 100)
	require.NoError(t, err)
	assert.Equal(t, []string{"2027-01-30 Sat 09:00", "2027-03-30 Tue 09:00", "2027-04-30 Fri 09:00"}, rrDates(occs, time.UTC))
}

// ---------- Range ----------

func TestRrRangeBoundaries(t *testing.T) {
	start := rrUTC(2027, 1, 4, 9, 0)
	end := start + hourMs
	rule := "FREQ=DAILY"

	occs, trunc, err := Expand(start, end, "UTC", false, rule, nil, start, start, 100)
	require.NoError(t, err)
	assert.Empty(t, occs, "from == to")
	assert.False(t, trunc)

	// to < from: nothing, no error.
	occs, _, err = Expand(start, end, "UTC", false, rule, nil, start+dayMillis, start, 100)
	require.NoError(t, err)
	assert.Empty(t, occs)

	// [end of occ 0, start of occ 2): only occ 1.
	occs, _, err = Expand(start, end, "UTC", false, rule, nil, end, start+2*dayMillis, 100)
	require.NoError(t, err)
	assert.Equal(t, []int64{start + dayMillis}, rrStarts(occs))

	// One ms wider on each side picks both neighbours up.
	occs, _, err = Expand(start, end, "UTC", false, rule, nil, end-1, start+2*dayMillis+1, 100)
	require.NoError(t, err)
	assert.Equal(t, []int64{start, start + dayMillis, start + 2*dayMillis}, rrStarts(occs))
}

func TestRrRangeLongEvent(t *testing.T) {
	start := rrUTC(2027, 1, 4, 9, 0)
	end := start + 3*dayMillis // 3-day event, repeating daily: they overlap
	from := start + 10*dayMillis
	occs, _, err := Expand(start, end, "UTC", false, "FREQ=DAILY", nil, from, from+hourMs, 100)
	require.NoError(t, err)
	// Day 7 ends exactly at from (excluded); days 8, 9, 10 overlap.
	assert.Equal(t, []int64{start + 8*dayMillis, start + 9*dayMillis, start + 10*dayMillis}, rrStarts(occs))

	// Weekly 10-day event: the skip-ahead must still catch the earlier overlap.
	end = start + 10*dayMillis
	for _, rule := range []string{"FREQ=WEEKLY", "FREQ=WEEKLY;BYDAY=MO,TH", "FREQ=WEEKLY;INTERVAL=3;BYDAY=SU"} {
		for _, f := range []int64{start + 100*dayMillis, start + 100*dayMillis + 5*hourMs, start + 1000*dayMillis} {
			got, _, err := Expand(start, end, "UTC", false, rule, nil, f, f+2*dayMillis, 100)
			require.NoError(t, err)
			assert.Equal(t, rrBrute(t, start, end, "UTC", false, rule, f, f+2*dayMillis), got, rule)
		}
	}
}

func TestRrRangeFromBeforeStart(t *testing.T) {
	start := rrUTC(2027, 1, 4, 9, 0)
	for _, rule := range []string{"FREQ=DAILY", "FREQ=WEEKLY;BYDAY=MO,FR", "FREQ=MONTHLY"} {
		occs, _, err := Expand(start, start+hourMs, "UTC", false, rule, nil, start-100*365*dayMillis, start+dayMillis, 100)
		require.NoError(t, err, rule)
		require.NotEmpty(t, occs, rule)
		assert.Equal(t, start, occs[0].Start, "%s: nothing before the series start", rule)
	}
}

func TestRrRangeFiftyYearsAhead(t *testing.T) {
	ny := rrLoc(t, "America/New_York")
	start := ms(2027, 1, 6, 9, 0, ny) // Wednesday
	from := ms(2077, 3, 1, 0, 0, ny)
	to := ms(2077, 4, 1, 0, 0, ny)
	rules := []string{"FREQ=DAILY", "FREQ=WEEKLY", "FREQ=WEEKLY;BYDAY=MO,WE,FR", "FREQ=WEEKLY;INTERVAL=3;BYDAY=TU,SA", "FREQ=MONTHLY", "FREQ=DAILY;INTERVAL=7"}

	begin := time.Now()
	got := map[string][]Occ{}
	for _, rule := range rules {
		occs, trunc, err := Expand(start, start+hourMs, "America/New_York", false, rule, nil, from, to, 2000)
		require.NoError(t, err, rule)
		assert.False(t, trunc, rule)
		got[rule] = occs
	}
	assert.Less(t, time.Since(begin), budget(time.Second))

	// Independent checks.
	assert.Len(t, got["FREQ=DAILY"], 31)
	for _, o := range got["FREQ=DAILY"] {
		assert.Equal(t, 9, time.UnixMilli(o.Start).In(ny).Hour())
	}
	for _, o := range got["FREQ=WEEKLY"] {
		assert.Equal(t, time.Wednesday, time.UnixMilli(o.Start).In(ny).Weekday())
	}
	mwf := 0
	for d := 1; d <= 31; d++ {
		switch time.Date(2077, 3, d, 0, 0, 0, 0, ny).Weekday() {
		case time.Monday, time.Wednesday, time.Friday:
			mwf++
		}
	}
	assert.Len(t, got["FREQ=WEEKLY;BYDAY=MO,WE,FR"], mwf)
	for _, o := range got["FREQ=WEEKLY;BYDAY=MO,WE,FR"] {
		lt := time.UnixMilli(o.Start).In(ny)
		assert.Contains(t, []time.Weekday{time.Monday, time.Wednesday, time.Friday}, lt.Weekday())
		assert.Equal(t, 9, lt.Hour())
	}
	require.Len(t, got["FREQ=MONTHLY"], 1)
	assert.Equal(t, ms(2077, 3, 6, 9, 0, ny), got["FREQ=MONTHLY"][0].Start)

	// Skip-ahead equals a full walk from the start.
	for _, rule := range rules {
		assert.Equal(t, rrBrute(t, start, start+hourMs, "America/New_York", false, rule, from, to), got[rule], rule)
	}
}

func TestRrSkipAheadMatchesBrute(t *testing.T) {
	// Attack the DAILY/WEEKLY skip arithmetic across DST, all-day, intervals and durations.
	type tc struct {
		tz     string
		allDay bool
		dur    int64
		rule   string
	}
	var cases []tc
	for _, rule := range []string{"FREQ=DAILY", "FREQ=DAILY;INTERVAL=3", "FREQ=DAILY;INTERVAL=99", "FREQ=WEEKLY", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,SU", "FREQ=WEEKLY;INTERVAL=99;BYDAY=WE", "FREQ=DAILY;COUNT=700", "FREQ=DAILY;UNTIL=20290101T000000Z", "FREQ=WEEKLY;UNTIL=20300101T000000Z;BYDAY=TU,TH"} {
		cases = append(cases,
			tc{"America/New_York", false, hourMs, rule},
			tc{"Australia/Lord_Howe", false, 30 * 60 * 1000, rule},
			tc{"Garbage", true, dayMillis, rule},
			tc{"Europe/London", false, 9 * dayMillis, rule},
		)
	}
	for _, c := range cases {
		var loc *time.Location
		if c.allDay {
			loc = time.UTC
		} else {
			loc = rrLoc(t, c.tz)
		}
		start := time.Date(2027, 1, 7, 2, 30, 0, 0, loc).UnixMilli()
		if c.allDay {
			start = rrUTC(2027, 1, 7, 0, 0)
		}
		for _, off := range []int64{0, 1, dayMillis - 1, 37 * dayMillis, 400*dayMillis + 7*hourMs, 800 * dayMillis} {
			from := start + off
			to := from + 9*dayMillis
			got, _, err := Expand(start, start+c.dur, c.tz, c.allDay, c.rule, nil, from, to, 2000)
			require.NoError(t, err)
			want := rrBrute(t, start, start+c.dur, c.tz, c.allDay, c.rule, from, to)
			assert.Equal(t, want, got, "%s %s dur=%d off=%d", c.tz, c.rule, c.dur, off)
		}
	}
}

// ---------- Limits and exdates ----------

func TestRrLimitEdges(t *testing.T) {
	start := rrUTC(2027, 1, 4, 9, 0)
	rule := "FREQ=DAILY;COUNT=5"

	// limit=0: nothing returned, truncated set because an occurrence was in range.
	occs, trunc, err := Expand(start, start+hourMs, "UTC", false, rule, nil, start, start+10*dayMillis, 0)
	require.NoError(t, err)
	assert.Empty(t, occs)
	assert.True(t, trunc, "limit=0 with occurrences in range reports truncated")
	// limit=0 with nothing in range is not truncated.
	_, trunc, err = Expand(start, start+hourMs, "UTC", false, rule, nil, start+20*dayMillis, start+30*dayMillis, 0)
	require.NoError(t, err)
	assert.False(t, trunc)

	occs, trunc, err = Expand(start, start+hourMs, "UTC", false, rule, nil, start, start+10*dayMillis, 1)
	require.NoError(t, err)
	assert.Len(t, occs, 1)
	assert.True(t, trunc)

	// limit == number of occurrences: COUNT ends the series, not truncated.
	occs, trunc, err = Expand(start, start+hourMs, "UTC", false, rule, nil, start, start+10*dayMillis, 5)
	require.NoError(t, err)
	assert.Len(t, occs, 5)
	assert.False(t, trunc)

	// limit == occurrences in range, open series, next occurrence at/after to: not truncated.
	occs, trunc, err = Expand(start, start+hourMs, "UTC", false, "FREQ=DAILY", nil, start, start+3*dayMillis, 3)
	require.NoError(t, err)
	assert.Len(t, occs, 3)
	assert.False(t, trunc)

	// One more in range than the limit: truncated.
	_, trunc, err = Expand(start, start+hourMs, "UTC", false, "FREQ=DAILY", nil, start, start+3*dayMillis+1, 3)
	require.NoError(t, err)
	assert.True(t, trunc)

	// An exdated occurrence beyond the limit does not set truncated.
	_, trunc, err = Expand(start, start+hourMs, "UTC", false, "FREQ=DAILY;COUNT=4", []int64{start + 3*dayMillis}, start, start+10*dayMillis, 3)
	require.NoError(t, err)
	assert.False(t, trunc)
}

func TestRrExdateEdges(t *testing.T) {
	start := rrUTC(2027, 1, 4, 9, 0)
	occs, _, err := Expand(start, start+hourMs, "UTC", false, "FREQ=DAILY;COUNT=3", []int64{start + dayMillis + 1, start + dayMillis - 1}, start, start+10*dayMillis, 100)
	require.NoError(t, err)
	assert.Len(t, occs, 3, "off-by-1ms exdates are ignored")

	// All-day: exdates match UTC midnight, not the zone's midnight; tz is ignored.
	ad := rrUTC(2027, 1, 4, 0, 0)
	nyMidnight := ms(2027, 1, 6, 0, 0, nyLoc(t))
	occs, _, err = Expand(ad, ad+dayMillis, "Not/AZone", true, "FREQ=DAILY;COUNT=4", []int64{ad + dayMillis, nyMidnight}, ad, ad+10*dayMillis, 100)
	require.NoError(t, err)
	assert.Equal(t, []int64{ad, ad + 2*dayMillis, ad + 3*dayMillis}, rrStarts(occs))

	// COUNT=3 with the 2nd exdated: 2 returned, SeriesEnd still the 3rd's end.
	rule := "FREQ=DAILY;COUNT=3"
	occs, _, err = Expand(start, start+hourMs, "UTC", false, rule, []int64{start + dayMillis}, start, math.MaxInt64, 100)
	require.NoError(t, err)
	assert.Equal(t, []int64{start, start + 2*dayMillis}, rrStarts(occs))
	end, err := SeriesEnd(start, start+hourMs, "UTC", false, rule)
	require.NoError(t, err)
	assert.Equal(t, start+2*dayMillis+hourMs, end)

	// Duplicate and nil exdates are harmless.
	occs, _, err = Expand(start, start+hourMs, "UTC", false, rule, []int64{start, start}, start, math.MaxInt64, 100)
	require.NoError(t, err)
	assert.Len(t, occs, 2)
}

func TestRrExpandEmptyRule(t *testing.T) {
	_, _, err := Expand(0, hourMs, "UTC", false, "", nil, 0, dayMillis, 10)
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = SeriesEnd(0, hourMs, "UTC", false, "")
	assert.ErrorIs(t, err, ErrInvalid)
}

// ---------- SeriesEnd ----------

func TestRrSeriesEndMatchesExpand(t *testing.T) {
	ny := nyLoc(t)
	type tc struct {
		start, end int64
		tz         string
		allDay     bool
		rule       string
	}
	nyStart := ms(2027, 1, 6, 9, 0, ny)
	ad := rrUTC(2027, 1, 31, 0, 0)
	cases := []tc{
		{nyStart, nyStart + hourMs, "America/New_York", false, "FREQ=DAILY;COUNT=730"},
		{nyStart, nyStart + hourMs, "America/New_York", false, "FREQ=DAILY;INTERVAL=99;COUNT=730"},
		{nyStart, nyStart + hourMs, "America/New_York", false, "FREQ=WEEKLY;BYDAY=MO,WE,FR;COUNT=100"},
		{nyStart, nyStart + hourMs, "America/New_York", false, "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO;COUNT=7"},
		{nyStart, nyStart + 2*dayMillis, "America/New_York", false, "FREQ=WEEKLY;UNTIL=20271107T140000Z"},
		{nyStart, nyStart + hourMs, "America/New_York", false, "FREQ=MONTHLY;UNTIL=20300101T000000Z"},
		{nyStart, nyStart + hourMs, "Australia/Lord_Howe", false, "FREQ=DAILY;UNTIL=20280405T000000Z"},
		{ad, ad + dayMillis, "", true, "FREQ=MONTHLY;COUNT=12"},
		{ad, ad + 3*dayMillis, "Not/AZone", true, "FREQ=WEEKLY;BYDAY=SA,SU;UNTIL=20271231T000000Z"},
		{ad, ad + dayMillis, "", true, "FREQ=DAILY;COUNT=1"},
		{ad, ad + dayMillis, "", true, "FREQ=DAILY;UNTIL=20270131T000000Z"}, // UNTIL == start
	}
	for _, c := range cases {
		occs, trunc, err := Expand(c.start, c.end, c.tz, c.allDay, c.rule, nil, math.MinInt64/2, math.MaxInt64, 100000)
		require.NoError(t, err, c.rule)
		require.False(t, trunc, c.rule)
		require.NotEmpty(t, occs, c.rule)
		got, err := SeriesEnd(c.start, c.end, c.tz, c.allDay, c.rule)
		require.NoError(t, err, c.rule)
		assert.Equal(t, occs[len(occs)-1].End, got, c.rule)
	}

	// Open rules have no end.
	for _, r := range []string{"FREQ=DAILY", "FREQ=WEEKLY;BYDAY=MO", "FREQ=MONTHLY;INTERVAL=99"} {
		got, err := SeriesEnd(nyStart, nyStart+hourMs, "America/New_York", false, r)
		require.NoError(t, err)
		assert.Zero(t, got, r)
	}
}

func TestRrSeriesEndErrors(t *testing.T) {
	start := rrUTC(2027, 1, 4, 9, 0)
	_, err := SeriesEnd(start, start+hourMs, "UTC", false, "FREQ=DAILY;UNTIL=20270104T085959Z")
	assert.ErrorIs(t, err, ErrInvalid, "UNTIL one second before the start")
	_, err = SeriesEnd(start, start+hourMs, "UTC", false, "FREQ=DAILY;UNTIL=20270104T090000Z")
	assert.NoError(t, err, "UNTIL == start keeps one occurrence")

	// Invalid tz: timed -> ErrInvalid, all-day -> ignored.
	_, err = SeriesEnd(start, start+hourMs, "Not/AZone", false, "FREQ=DAILY;COUNT=2")
	assert.ErrorIs(t, err, ErrInvalid)
	_, _, err = Expand(start, start+hourMs, "Not/AZone", false, "FREQ=DAILY;COUNT=2", nil, start, start+dayMillis, 10)
	assert.ErrorIs(t, err, ErrInvalid)
	ad := rrUTC(2027, 1, 4, 0, 0)
	got, err := SeriesEnd(ad, ad+dayMillis, "Not/AZone", true, "FREQ=DAILY;COUNT=2")
	require.NoError(t, err)
	assert.Equal(t, ad+2*dayMillis, got)

	// The zone is checked even for an open rule, and "" and "Local" are rejected.
	_, err = SeriesEnd(start, start+hourMs, "Not/AZone", false, "FREQ=DAILY")
	assert.ErrorIs(t, err, ErrInvalid)
	for _, tz := range []string{"", "Local"} {
		_, err = SeriesEnd(start, start+hourMs, tz, false, "FREQ=DAILY;COUNT=2")
		assert.ErrorIs(t, err, ErrInvalid, "%q", tz)
		_, _, err = Expand(start, start+hourMs, tz, false, "FREQ=DAILY;COUNT=2", nil, start, start+dayMillis, 10)
		assert.ErrorIs(t, err, ErrInvalid, "%q", tz)
	}

	// The step cap (100k candidates): DAILY from 2027 to 2300 is ~99.7k steps
	// (under the cap); to 2301 is ~100.1k (over it).
	_, err = SeriesEnd(start, start+hourMs, "UTC", false, "FREQ=DAILY;UNTIL=23000101T000000Z")
	assert.NoError(t, err)
	_, err = SeriesEnd(start, start+hourMs, "UTC", false, "FREQ=DAILY;UNTIL=23010101T000000Z")
	assert.ErrorIs(t, err, ErrInvalid)
	// MONTHLY on the 31st to year 9999 is ~95k candidates: under the cap.
	_, err = SeriesEnd(rrUTC(2027, 1, 31, 9, 0), rrUTC(2027, 1, 31, 10, 0), "UTC", false, "FREQ=MONTHLY;UNTIL=99991231T235959Z")
	assert.NoError(t, err)
}

// Bug probe: SeriesEnd uses last == 0 as "no occurrence", so a series whose
// last occurrence starts at the Unix epoch (1970-01-01T00:00Z, e.g. an all-day
// event on that date) is wrongly rejected.
func TestRrSeriesEndEpochStart(t *testing.T) {
	got, err := SeriesEnd(0, dayMillis, "", true, "FREQ=DAILY;COUNT=1")
	require.NoError(t, err)
	assert.Equal(t, dayMillis, got)

	got, err = SeriesEnd(-dayMillis, 0, "", true, "FREQ=DAILY;COUNT=2")
	require.NoError(t, err)
	assert.Equal(t, dayMillis, got)
}

func TestRrNegativeStart(t *testing.T) {
	start := rrUTC(1960, 2, 29, 9, 0)
	got, err := SeriesEnd(start, start+hourMs, "UTC", false, "FREQ=MONTHLY;INTERVAL=12;COUNT=2")
	require.NoError(t, err)
	assert.Equal(t, rrUTC(1964, 2, 29, 10, 0), got)
}

// ---------- Overflow ----------

func TestRrOverflowNoPanic(t *testing.T) {
	big := int64(math.MaxInt64)
	small := int64(math.MinInt64)
	for _, rule := range []string{"FREQ=DAILY", "FREQ=WEEKLY;BYDAY=MO,SU", "FREQ=MONTHLY", "FREQ=DAILY;COUNT=3", "FREQ=WEEKLY;UNTIL=20271231T000000Z"} {
		for _, c := range []struct{ start, end, from, to int64 }{
			{big - 10, big, 0, big},
			{big - dayMillis, big, big - 1, big},
			{big - 1, big, small, big},
			{small, small + hourMs, small, big},
			{small + 10, big, 0, big},
			{0, hourMs, big, small},
			{0, hourMs, small, big},
		} {
			for _, allDay := range []bool{false, true} {
				assert.NotPanics(t, func() {
					_, _, _ = Expand(c.start, c.end, "America/New_York", allDay, rule, nil, c.from, c.to, 50)
					_, _ = SeriesEnd(c.start, c.end, "America/New_York", allDay, rule)
				}, fmt.Sprintf("%s %+v allDay=%v", rule, c, allDay))
			}
		}
	}
}
