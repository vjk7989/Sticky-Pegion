package store

import (
	"fmt"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata" // zone data for LoadLocation on hosts without a system database
)

// The RRULE subset of ADR-038: FREQ=DAILY|WEEKLY|MONTHLY, INTERVAL 1..99,
// BYDAY (WEEKLY only), and at most one of COUNT 1..730 or UNTIL.

const (
	maxRRuleLen   = 256
	maxRRuleSteps = 100000 // candidate dates visited per series walk
	rruleUntilFmt = "20060102T150405Z"
	dayMillis     = int64(24 * time.Hour / time.Millisecond)
)

var rruleDays = []string{"MO", "TU", "WE", "TH", "FR", "SA", "SU"} // index 0 = Monday

// Occ is one occurrence of an event: absolute UTC milliseconds.
type Occ struct {
	Start, End int64
}

type rrule struct {
	freq     string
	interval int
	byday    []int // Monday=0, sorted, WEEKLY only
	count    int   // 0 = none
	until    int64 // UTC ms, 0 = none
}

func rruleErr(format string, a ...any) error {
	return fmt.Errorf("%w: rrule "+format, append([]any{ErrInvalid}, a...)...)
}

func digitsToInt(s string) (int, bool) {
	if s == "" || len(s) > 6 {
		return 0, false
	}
	for _, c := range s {
		if c < '0' || c > '9' {
			return 0, false
		}
	}
	n, err := strconv.Atoi(s)
	return n, err == nil
}

// asciiUpper uppercases a-z only; strings.ToUpper maps a few non-ASCII runes onto ASCII.
func asciiUpper(s string) string {
	b := []byte(s)
	for i, c := range b {
		if c >= 'a' && c <= 'z' {
			b[i] = c - 'a' + 'A'
		}
	}
	return string(b)
}

func parseRule(s string) (rrule, error) {
	r := rrule{interval: 1}
	if len(s) > maxRRuleLen {
		return r, rruleErr("longer than %d bytes", maxRRuleLen)
	}
	if strings.ContainsRune(s, 0) {
		return r, rruleErr("contains NUL")
	}
	for i := 0; i < len(s); i++ {
		if s[i] >= 0x80 {
			return r, rruleErr("must be ASCII")
		}
	}
	s = asciiUpper(s)
	if strings.HasPrefix(s, "RRULE:") {
		return r, rruleErr("must not start with RRULE:")
	}
	seen := map[string]bool{}
	for _, part := range strings.Split(s, ";") {
		k, v, ok := strings.Cut(part, "=")
		if !ok || v == "" {
			return r, rruleErr("bad part %q", part)
		}
		if seen[k] {
			return r, rruleErr("duplicate %s", k)
		}
		seen[k] = true
		switch k {
		case "FREQ":
			if v != "DAILY" && v != "WEEKLY" && v != "MONTHLY" {
				return r, rruleErr("unsupported FREQ")
			}
			r.freq = v
		case "INTERVAL":
			n, ok := digitsToInt(v)
			if !ok || n < 1 || n > 99 {
				return r, rruleErr("INTERVAL must be 1..99")
			}
			r.interval = n
		case "BYDAY":
			set := map[int]bool{}
			for _, d := range strings.Split(v, ",") {
				idx := -1
				for i, name := range rruleDays {
					if name == d {
						idx = i
					}
				}
				if idx < 0 {
					return r, rruleErr("bad BYDAY value")
				}
				set[idx] = true
			}
			for i := range rruleDays {
				if set[i] {
					r.byday = append(r.byday, i)
				}
			}
		case "COUNT":
			n, ok := digitsToInt(v)
			if !ok || n < 1 || n > 730 {
				return r, rruleErr("COUNT must be 1..730")
			}
			r.count = n
		case "UNTIL":
			t, err := time.Parse(rruleUntilFmt, v)
			if err != nil {
				return r, rruleErr("UNTIL must be YYYYMMDDTHHMMSSZ")
			}
			r.until = t.UnixMilli()
		default:
			return r, rruleErr("unknown key %s", k)
		}
	}
	if r.freq == "" {
		return r, rruleErr("FREQ is required")
	}
	if seen["COUNT"] && seen["UNTIL"] {
		return r, rruleErr("COUNT and UNTIL are exclusive")
	}
	if len(r.byday) > 0 && r.freq != "WEEKLY" {
		return r, rruleErr("BYDAY needs FREQ=WEEKLY")
	}
	return r, nil
}

func (r rrule) String() string {
	parts := []string{"FREQ=" + r.freq}
	if r.interval != 1 {
		parts = append(parts, "INTERVAL="+strconv.Itoa(r.interval))
	}
	if len(r.byday) > 0 {
		names := make([]string, len(r.byday))
		for i, d := range r.byday {
			names[i] = rruleDays[d]
		}
		parts = append(parts, "BYDAY="+strings.Join(names, ","))
	}
	if r.count > 0 {
		parts = append(parts, "COUNT="+strconv.Itoa(r.count))
	}
	if r.until != 0 {
		parts = append(parts, "UNTIL="+time.UnixMilli(r.until).UTC().Format(rruleUntilFmt))
	}
	return strings.Join(parts, ";")
}

// ParseRRule validates s and returns its canonical form. "" means not recurring.
func ParseRRule(s string) (string, error) {
	if s == "" {
		return "", nil
	}
	r, err := parseRule(s)
	if err != nil {
		return "", err
	}
	return r.String(), nil
}

// ValidEventTZ rejects the zone names a timed event may not use: "", "Local"
// and anything time.LoadLocation does not know.
func ValidEventTZ(tz string) error {
	if tz == "" || tz == "Local" {
		return fmt.Errorf("%w: unknown time zone", ErrInvalid)
	}
	if _, err := time.LoadLocation(tz); err != nil {
		return fmt.Errorf("%w: unknown time zone", ErrInvalid)
	}
	return nil
}

func ruleLocation(tz string, allDay bool) (*time.Location, error) {
	if allDay {
		return time.UTC, nil
	}
	if err := ValidEventTZ(tz); err != nil {
		return nil, err
	}
	return time.LoadLocation(tz)
}

// wallTime returns the instant at which loc shows the given wall clock. A
// wall time in a DST gap moves forward by the gap length; an ambiguous one
// takes the earlier instant (ADR-037, same rule as the webapp's tz.ts).
func wallTime(loc *time.Location, y int, mo time.Month, d, h, mi, sec, nsec int) time.Time {
	naive := time.Date(y, mo, d, h, mi, sec, nsec, time.UTC)
	_, o1 := naive.Add(-24 * time.Hour).In(loc).Zone()
	_, o2 := naive.Add(24 * time.Hour).In(loc).Zone()
	first := naive.Add(-time.Duration(o1) * time.Second)
	var best time.Time
	found := false
	for _, c := range []time.Time{first, naive.Add(-time.Duration(o2) * time.Second)} {
		l := c.In(loc)
		cy, cm, cd := l.Date()
		ch, cmi, _ := l.Clock()
		if cy == naive.Year() && cm == naive.Month() && cd == naive.Day() && ch == h && cmi == mi && (!found || c.Before(best)) {
			best, found = c, true
		}
	}
	if !found {
		return first // gap: the pre-transition offset lands after it
	}
	return best
}

// walk calls visit(n, start) for each occurrence start in ascending order,
// where n is the 0-based index counting every occurrence (exdated ones too).
// It stops at COUNT, after UNTIL, or when visit returns false. DAILY and
// WEEKLY rules without COUNT jump near `from` instead of stepping from the
// series start. It returns true if the step cap ended the walk.
func (r rrule) walk(start, dur int64, loc *time.Location, from int64, visit func(n int, start int64) bool) (capped bool) {
	s0 := time.UnixMilli(start).In(loc)
	y, mo, d := s0.Date()
	hh, mm, ss := s0.Clock()
	ns := s0.Nanosecond()
	at := func(year int, month time.Month, day int) time.Time {
		c := time.Date(year, month, day, 0, 0, 0, 0, time.UTC) // normalise the civil date
		return wallTime(loc, c.Year(), c.Month(), c.Day(), hh, mm, ss, ns)
	}
	steps := 0
	// emit reports whether the walk goes on.
	n := 0
	emit := func(t time.Time) bool {
		st := t.UnixMilli()
		if (r.count > 0 && n >= r.count) || (r.until != 0 && st > r.until) {
			return false
		}
		ok := visit(n, st)
		n++
		return ok
	}
	span := int64(r.interval) * dayMillis // one DAILY step
	switch r.freq {
	case "DAILY":
		k := int64(0)
		if skip := (from-dur-start)/span - 2; skip > 0 {
			k = skip
		}
		n = int(k)
		for ; ; k++ {
			if steps++; steps > maxRRuleSteps {
				return true
			}
			if !emit(at(y, mo, d+int(k)*r.interval)) {
				return false
			}
		}
	case "WEEKLY":
		days := r.byday
		if len(days) == 0 {
			days = []int{(int(s0.Weekday()) + 6) % 7}
		}
		monday := d - (int(s0.Weekday())+6)%7
		w := int64(0)
		if r.count == 0 {
			if skip := (from-dur-6*dayMillis-start)/(7*span) - 1; skip > 0 {
				w = skip
			}
		}
		for ; ; w++ {
			for _, wd := range days {
				if steps++; steps > maxRRuleSteps {
					return true
				}
				t := at(y, mo, monday+int(w)*7*r.interval+wd)
				if t.UnixMilli() < start {
					continue
				}
				if !emit(t) {
					return false
				}
			}
		}
	default: // MONTHLY
		for k := 0; ; k++ {
			if steps++; steps > maxRRuleSteps {
				return true
			}
			if time.Date(y, mo+time.Month(k*r.interval), d, 0, 0, 0, 0, time.UTC).Day() != d { // the month lacks that day
				continue
			}
			t := at(y, mo+time.Month(k*r.interval), d)
			if !emit(t) {
				return false
			}
		}
	}
}

// SeriesEnd returns the end of the last occurrence, or 0 for an open-ended rule.
func SeriesEnd(start, end int64, tz string, allDay bool, rule string) (int64, error) {
	r, err := parseRule(rule)
	if err != nil {
		return 0, err
	}
	loc, err := ruleLocation(tz, allDay)
	if err != nil {
		return 0, err
	}
	if r.count == 0 && r.until == 0 {
		return 0, nil
	}
	var last int64
	found := false
	if r.walk(start, end-start, loc, 0, func(_ int, st int64) bool { last, found = st, true; return true }) {
		return 0, rruleErr("range too long")
	}
	if !found {
		return 0, rruleErr("UNTIL is before the start")
	}
	return last + end - start, nil
}

// Expand returns the occurrences overlapping [from, to), at most limit of them;
// truncated is set when limit (or the step cap) cut the list short. Timed events
// step in tz wall-clock time, all-day events in UTC dates; the duration is the
// absolute end-start. COUNT counts exdated occurrences too (they are skipped,
// not replaced, so a series never gains an extra occurrence).
func Expand(start, end int64, tz string, allDay bool, rule string, exdates []int64, from, to int64, limit int) (occs []Occ, truncated bool, err error) {
	r, err := parseRule(rule)
	if err != nil {
		return nil, false, err
	}
	loc, err := ruleLocation(tz, allDay)
	if err != nil {
		return nil, false, err
	}
	skip := make(map[int64]bool, len(exdates))
	for _, e := range exdates {
		skip[e] = true
	}
	dur := end - start
	capped := r.walk(start, dur, loc, from, func(_ int, st int64) bool {
		if st >= to {
			return false
		}
		if st+dur <= from || skip[st] {
			return true
		}
		if len(occs) >= limit {
			truncated = true
			return false
		}
		occs = append(occs, Occ{st, st + dur})
		return true
	})
	return occs, truncated || capped, nil
}
