package store

import (
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func (e *deptEnv) hrRows(t *testing.T) int {
	t.Helper()
	var n int
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_hr_profiles`).Scan(&n))
	return n
}

func (e *deptEnv) profile(t *testing.T, user string) *HRProfile {
	t.Helper()
	p, err := e.s.GetHRProfile(e.ctx, e.team, user)
	require.NoError(t, err)
	return p
}

func TestHRProfilePutUpserts(t *testing.T) {
	e := newDeptEnv(t)
	d := e.dept(t, "", "Eng")
	u, mgr := model.NewId(), model.NewId()
	p := &HRProfile{TeamID: e.team, UserID: u, Title: "  Dev  ", DepartmentID: d.ID, ManagerID: mgr, Phone: " 1 ", Location: " Paris ", StartDate: "2027-01-31"}
	require.NoError(t, e.s.PutHRProfile(e.ctx, p))
	assert.Equal(t, "Dev", p.Title, "trimmed")
	assert.NotZero(t, p.UpdateAt)
	got := e.profile(t, u)
	assert.Equal(t, p, got)
	assert.Equal(t, "2027-01-31", got.StartDate)
	assert.Equal(t, "1", got.Phone)
	assert.Equal(t, "Paris", got.Location)

	time.Sleep(2 * time.Millisecond)
	p2 := &HRProfile{TeamID: e.team, UserID: u, Title: "Lead"}
	require.NoError(t, e.s.PutHRProfile(e.ctx, p2))
	assert.Equal(t, 1, e.hrRows(t), "one row")
	got2 := e.profile(t, u)
	assert.Equal(t, "Lead", got2.Title, "second values win")
	assert.Equal(t, "", got2.DepartmentID)
	assert.Equal(t, "", got2.ManagerID)
	assert.Equal(t, "", got2.Phone)
	assert.Equal(t, "", got2.StartDate)
	assert.Greater(t, got2.UpdateAt, got.UpdateAt)

	// the same user in another team is a separate row
	require.NoError(t, e.s.PutHRProfile(e.ctx, &HRProfile{TeamID: model.NewId(), UserID: u}))
	assert.Equal(t, 2, e.hrRows(t))
}

func TestHRProfileTextCaps(t *testing.T) {
	e := newDeptEnv(t)
	type field struct {
		name string
		max  int
		set  func(p *HRProfile, v string)
		get  func(p *HRProfile) string
	}
	for _, f := range []field{
		{"title", 128, func(p *HRProfile, v string) { p.Title = v }, func(p *HRProfile) string { return p.Title }},
		{"phone", 64, func(p *HRProfile, v string) { p.Phone = v }, func(p *HRProfile) string { return p.Phone }},
		{"location", 128, func(p *HRProfile, v string) { p.Location = v }, func(p *HRProfile) string { return p.Location }},
	} {
		u := model.NewId()
		ok := &HRProfile{TeamID: e.team, UserID: u}
		f.set(ok, "  "+strings.Repeat("é", f.max)+"  ")
		require.NoError(t, e.s.PutHRProfile(e.ctx, ok), "%s at %d", f.name, f.max)
		assert.Equal(t, strings.Repeat("é", f.max), f.get(e.profile(t, u)), f.name)

		for _, bad := range []string{strings.Repeat("x", f.max+1), "a\x00b", "\xff"} {
			p := &HRProfile{TeamID: e.team, UserID: model.NewId()}
			f.set(p, bad)
			assert.ErrorIs(t, e.s.PutHRProfile(e.ctx, p), ErrInvalid, "%s %q", f.name, bad)
		}
	}
	assert.Equal(t, 3, e.hrRows(t), "nothing written on rejection")
}

func TestHRProfileStartDate(t *testing.T) {
	e := newDeptEnv(t)
	u := model.NewId()
	require.NoError(t, e.s.PutHRProfile(e.ctx, &HRProfile{TeamID: e.team, UserID: u, StartDate: "2024-02-29"}))
	assert.Equal(t, "2024-02-29", e.profile(t, u).StartDate, "leap day round-trips")

	require.NoError(t, e.s.PutHRProfile(e.ctx, &HRProfile{TeamID: e.team, UserID: u, StartDate: ""}))
	assert.Equal(t, "", e.profile(t, u).StartDate)
	var isNull bool
	require.NoError(t, e.s.db.QueryRow(`SELECT start_date IS NULL FROM wb_hr_profiles WHERE user_id=$1`, u).Scan(&isNull))
	assert.True(t, isNull, `"" is stored as NULL`)

	for _, bad := range []string{"2027-02-30", "2025-02-29", "27-1-1", "2027-1-01", "2027-01-1", "2027-01-01T00:00:00", " 2027-01-01", "2027/01/01", "x"} {
		err := e.s.PutHRProfile(e.ctx, &HRProfile{TeamID: e.team, UserID: model.NewId(), StartDate: bad})
		assert.ErrorIs(t, err, ErrInvalid, "%q", bad)
	}
	assert.Equal(t, 1, e.hrRows(t))
}

func TestHRProfileManagerAndIDs(t *testing.T) {
	e := newDeptEnv(t)
	u := model.NewId()
	assert.ErrorIs(t, e.s.PutHRProfile(e.ctx, &HRProfile{TeamID: e.team, UserID: u, ManagerID: u}), ErrInvalid, "self manager")
	for _, bad := range []string{"x", " " + model.NewId(), model.NewId() + "a"} {
		assert.ErrorIs(t, e.s.PutHRProfile(e.ctx, &HRProfile{TeamID: e.team, UserID: u, ManagerID: bad}), ErrInvalid, "manager %q", bad)
	}
	assert.ErrorIs(t, e.s.PutHRProfile(e.ctx, &HRProfile{TeamID: "", UserID: u}), ErrInvalid, "team")
	assert.ErrorIs(t, e.s.PutHRProfile(e.ctx, &HRProfile{TeamID: e.team, UserID: ""}), ErrInvalid, "user")
	assert.Zero(t, e.hrRows(t))

	mgr := model.NewId()
	require.NoError(t, e.s.PutHRProfile(e.ctx, &HRProfile{TeamID: e.team, UserID: u, ManagerID: mgr}), "manager need not have a profile")
	assert.Equal(t, mgr, e.profile(t, u).ManagerID)
}

func TestHRProfileDepartment(t *testing.T) {
	e := newDeptEnv(t)
	d := e.dept(t, "", "Eng")
	far, err := e.newDept(model.NewId(), "", "Far")
	require.NoError(t, err)
	u := model.NewId()
	require.NoError(t, e.s.PutHRProfile(e.ctx, &HRProfile{TeamID: e.team, UserID: u, DepartmentID: d.ID, Title: "keep"}))
	before := e.profile(t, u)
	for name, dep := range map[string]string{"other team": far.ID, "missing": model.NewId(), "malformed": "zzz"} {
		err := e.s.PutHRProfile(e.ctx, &HRProfile{TeamID: e.team, UserID: u, DepartmentID: dep, Title: "changed"})
		assert.ErrorIs(t, err, ErrInvalid, name)
		err = e.s.PutHRProfile(e.ctx, &HRProfile{TeamID: e.team, UserID: model.NewId(), DepartmentID: dep})
		assert.ErrorIs(t, err, ErrInvalid, "new row %s", name)
	}
	assert.Equal(t, before, e.profile(t, u), "nothing written on rejection")
	assert.Equal(t, 1, e.hrRows(t))
	require.NoError(t, e.s.PutHRProfile(e.ctx, &HRProfile{TeamID: e.team, UserID: u, DepartmentID: ""}))
	assert.Equal(t, "", e.profile(t, u).DepartmentID)
}

func TestHRProfileListAndGet(t *testing.T) {
	e := newDeptEnv(t)
	empty, err := e.s.ListHRProfiles(e.ctx, e.team)
	require.NoError(t, err)
	assert.NotNil(t, empty)
	assert.Empty(t, empty)

	users := []string{model.NewId(), model.NewId(), model.NewId(), model.NewId()}
	for _, u := range users {
		require.NoError(t, e.s.PutHRProfile(e.ctx, &HRProfile{TeamID: e.team, UserID: u}))
	}
	require.NoError(t, e.s.PutHRProfile(e.ctx, &HRProfile{TeamID: model.NewId(), UserID: model.NewId()}))
	list, err := e.s.ListHRProfiles(e.ctx, e.team)
	require.NoError(t, err)
	got := []string{}
	for _, p := range list {
		got = append(got, p.UserID)
		assert.Equal(t, e.team, p.TeamID)
	}
	sort.Strings(users)
	assert.Equal(t, users, got, "sorted by user_id")

	_, err = e.s.GetHRProfile(e.ctx, e.team, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.GetHRProfile(e.ctx, model.NewId(), users[0])
	assert.ErrorIs(t, err, ErrNotFound, "other team")
}
