package store

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type timeOffEnv struct {
	s    *Store
	ctx  context.Context
	team string
	user string
}

func newTimeOffEnv(t *testing.T) *timeOffEnv {
	t.Helper()
	return &timeOffEnv{s: newProjectStore(t), ctx: context.Background(), team: model.NewId(), user: model.NewId()}
}

func (e *timeOffEnv) newEntry(team, user, kind, from, to string) (*TimeOff, error) {
	o := &TimeOff{TeamID: team, UserID: user, Kind: kind, StartDate: from, EndDate: to, CreatedBy: user}
	err := e.s.CreateTimeOff(e.ctx, o)
	return o, err
}

func (e *timeOffEnv) entry(t *testing.T, user, from, to string) *TimeOff {
	t.Helper()
	o, err := e.newEntry(e.team, user, "vacation", from, to)
	require.NoError(t, err)
	return o
}

func (e *timeOffEnv) rows(t *testing.T) int {
	t.Helper()
	var n int
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_time_off`).Scan(&n))
	return n
}

func (e *timeOffEnv) get(t *testing.T, id string) *TimeOff {
	t.Helper()
	o, err := e.s.GetTimeOff(e.ctx, id)
	require.NoError(t, err)
	return o
}

func (e *timeOffEnv) list(t *testing.T, from, to string) []string {
	t.Helper()
	l, err := e.s.ListTimeOff(e.ctx, e.team, from, to)
	require.NoError(t, err)
	out := []string{}
	for _, o := range l {
		out = append(out, o.ID)
	}
	return out
}

func TestTimeOffCreate(t *testing.T) {
	e := newTimeOffEnv(t)
	o := &TimeOff{TeamID: e.team, UserID: e.user, Kind: "sick", StartDate: "2027-03-01", EndDate: "2027-03-02", Note: "  flu  ", CreatedBy: e.user}
	require.NoError(t, e.s.CreateTimeOff(e.ctx, o))
	assert.True(t, model.IsValidId(o.ID))
	assert.NotZero(t, o.CreateAt)
	assert.Equal(t, o.CreateAt, o.UpdateAt)
	assert.Equal(t, "flu", o.Note)
	assert.Equal(t, o, e.get(t, o.ID))

	for _, k := range []string{"vacation", "personal", "other"} {
		_, err := e.newEntry(e.team, e.user, k, "2027-03-01", "2027-03-01")
		assert.NoError(t, err, k)
	}
	for _, k := range []string{"", "Sick", "holiday", "sick "} {
		_, err := e.newEntry(e.team, e.user, k, "2027-03-01", "2027-03-01")
		assert.ErrorIs(t, err, ErrInvalid, "kind %q", k)
	}
	for name, ids := range map[string][3]string{"team": {"", e.user, e.user}, "user": {e.team, "x", e.user}, "created_by": {e.team, e.user, ""}} {
		err := e.s.CreateTimeOff(e.ctx, &TimeOff{TeamID: ids[0], UserID: ids[1], CreatedBy: ids[2], Kind: "sick", StartDate: "2027-03-01", EndDate: "2027-03-01"})
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	assert.Equal(t, 4, e.rows(t))
}

func TestTimeOffCreateDates(t *testing.T) {
	e := newTimeOffEnv(t)
	for _, bad := range []string{"", "2027-02-30", "27-1-1", "2027-1-01", "2027-01-1", "2027-01-01T00:00:00", " 2027-01-01", "2027/01/01"} {
		_, err := e.newEntry(e.team, e.user, "sick", bad, "2027-12-31")
		assert.ErrorIs(t, err, ErrInvalid, "start %q", bad)
		_, err = e.newEntry(e.team, e.user, "sick", "2027-01-01", bad)
		assert.ErrorIs(t, err, ErrInvalid, "end %q", bad)
	}
	_, err := e.newEntry(e.team, e.user, "sick", "2027-01-02", "2027-01-01")
	assert.ErrorIs(t, err, ErrInvalid, "end < start")
	e.entry(t, e.user, "2027-01-01", "2027-01-01") // same day

	// 366 inclusive days; 2028 is a leap year, 2027 is not
	e.entry(t, e.user, "2027-01-01", "2028-01-01")
	_, err = e.newEntry(e.team, e.user, "sick", "2027-01-01", "2028-01-02")
	assert.ErrorIs(t, err, ErrInvalid, "367 days")
	e.entry(t, e.user, "2028-01-01", "2028-12-31") // leap year, 366
	_, err = e.newEntry(e.team, e.user, "sick", "2028-01-01", "2029-01-01")
	assert.ErrorIs(t, err, ErrInvalid, "367 days across leap year")
	// a range containing a leap day: 366 inclusive days
	e.entry(t, e.user, "2027-03-01", "2028-02-29")
	assert.Equal(t, 4, e.rows(t))
}

func TestTimeOffNote(t *testing.T) {
	e := newTimeOffEnv(t)
	ok := &TimeOff{TeamID: e.team, UserID: e.user, CreatedBy: e.user, Kind: "other", StartDate: "2027-01-01", EndDate: "2027-01-01", Note: " " + strings.Repeat("é", 255) + " "}
	require.NoError(t, e.s.CreateTimeOff(e.ctx, ok))
	assert.Equal(t, strings.Repeat("é", 255), e.get(t, ok.ID).Note)
	for _, bad := range []string{strings.Repeat("x", 256), "a\x00b", "\xff"} {
		o := &TimeOff{TeamID: e.team, UserID: e.user, CreatedBy: e.user, Kind: "other", StartDate: "2027-01-01", EndDate: "2027-01-01", Note: bad}
		assert.ErrorIs(t, e.s.CreateTimeOff(e.ctx, o), ErrInvalid, "%q", bad)
	}
	assert.Equal(t, 1, e.rows(t))
}

func TestTimeOffListRange(t *testing.T) {
	e := newTimeOffEnv(t)
	for name, r := range map[string][2]string{
		"bad from":  {"2027-1-1", "2027-01-02"},
		"bad to":    {"2027-01-01", "2027-02-30"},
		"empty":     {"", ""},
		"to < from": {"2027-01-02", "2027-01-01"},
		"401 days":  {"2027-01-01", "2028-02-06"},
		"datetime":  {"2027-01-01T00:00:00", "2027-01-02"},
	} {
		_, err := e.s.ListTimeOff(e.ctx, e.team, r[0], r[1])
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	l, err := e.s.ListTimeOff(e.ctx, e.team, "2027-01-01", "2028-02-05")
	require.NoError(t, err, "400 days ok")
	assert.NotNil(t, l)
	assert.Empty(t, l)
	_, err = e.s.ListTimeOff(e.ctx, e.team, "2027-01-01", "2027-01-01")
	assert.NoError(t, err, "same day")
}

func TestTimeOffListOverlapAndOrder(t *testing.T) {
	e := newTimeOffEnv(t)
	u1, u2 := "a"+model.NewId()[1:], "b"+model.NewId()[1:]
	endsOnFrom := e.entry(t, u2, "2027-05-01", "2027-05-10")
	startsOnTo := e.entry(t, u1, "2027-05-20", "2027-05-25")
	inside := e.entry(t, u2, "2027-05-12", "2027-05-12")
	covers := e.entry(t, u1, "2027-04-01", "2027-06-30")
	sameStartU1 := e.entry(t, u1, "2027-05-12", "2027-05-13")
	e.entry(t, u1, "2027-04-01", "2027-05-09") // ends the day before from
	e.entry(t, u1, "2027-05-21", "2027-05-22") // starts the day after to
	_, err := e.newEntry(model.NewId(), u1, "sick", "2027-05-12", "2027-05-12")
	require.NoError(t, err) // other team

	got := e.list(t, "2027-05-10", "2027-05-20")
	want := []string{covers.ID, endsOnFrom.ID, sameStartU1.ID, inside.ID, startsOnTo.ID}
	assert.Equal(t, want, got, "start_date, user_id order; boundaries inclusive; team scoped")

	// id tie-break: same start and user
	a := e.entry(t, u2, "2027-08-01", "2027-08-01")
	b := e.entry(t, u2, "2027-08-01", "2027-08-02")
	ids := e.list(t, "2027-08-01", "2027-08-01")
	lo, hi := a.ID, b.ID
	if hi < lo {
		lo, hi = hi, lo
	}
	assert.Equal(t, []string{lo, hi}, ids)
}

func TestTimeOffPatch(t *testing.T) {
	e := newTimeOffEnv(t)
	o := e.entry(t, e.user, "2027-01-10", "2027-01-12")
	time.Sleep(2 * time.Millisecond)

	before := e.get(t, o.ID)
	for name, p := range map[string]TimeOffPatch{
		"end before start":   {EndDate: strp("2027-01-09")},
		"start after end":    {StartDate: strp("2027-01-13")},
		"bad kind":           {Kind: strp("holiday")},
		"bad date":           {StartDate: strp("2027-02-30")},
		"too long via start": {StartDate: strp("2026-01-11")},
		"long note":          {Note: strp(strings.Repeat("x", 256))},
	} {
		_, err := e.s.PatchTimeOff(e.ctx, o.ID, p)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	assert.Equal(t, before, e.get(t, o.ID), "row unchanged")

	got, err := e.s.PatchTimeOff(e.ctx, o.ID, TimeOffPatch{EndDate: strp("2027-01-20"), Note: strp(" trip ")})
	require.NoError(t, err)
	assert.Equal(t, "2027-01-10", got.StartDate, "merged")
	assert.Equal(t, "2027-01-20", got.EndDate)
	assert.Equal(t, "trip", got.Note)
	assert.Equal(t, "vacation", got.Kind)
	assert.Greater(t, got.UpdateAt, o.UpdateAt)
	assert.Equal(t, got, e.get(t, o.ID))

	// both dates moved together past the old end is fine
	got, err = e.s.PatchTimeOff(e.ctx, o.ID, TimeOffPatch{StartDate: strp("2027-02-01"), EndDate: strp("2027-02-01")})
	require.NoError(t, err)
	assert.Equal(t, "2027-02-01", got.EndDate)

	_, err = e.s.PatchTimeOff(e.ctx, model.NewId(), TimeOffPatch{Note: strp("x")})
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestTimeOffGetDeleteMissing(t *testing.T) {
	e := newTimeOffEnv(t)
	_, err := e.s.GetTimeOff(e.ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, e.s.DeleteTimeOff(e.ctx, model.NewId()), ErrNotFound)

	keep := e.entry(t, e.user, "2027-01-01", "2027-01-01")
	o := e.entry(t, e.user, "2027-01-01", "2027-01-02")
	require.NoError(t, e.s.DeleteTimeOff(e.ctx, o.ID))
	_, err = e.s.GetTimeOff(e.ctx, o.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, e.s.DeleteTimeOff(e.ctx, o.ID), ErrNotFound)
	assert.Equal(t, keep, e.get(t, keep.ID))
}
