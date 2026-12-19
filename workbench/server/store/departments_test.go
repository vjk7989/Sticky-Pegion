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

type deptEnv struct {
	s    *Store
	ctx  context.Context
	team string
}

func newDeptEnv(t *testing.T) *deptEnv {
	t.Helper()
	return &deptEnv{s: newProjectStore(t), ctx: context.Background(), team: model.NewId()}
}

func (e *deptEnv) newDept(team, parent, name string) (*Department, error) {
	d := &Department{TeamID: team, ParentID: parent, Name: name}
	err := e.s.CreateDepartment(e.ctx, d)
	return d, err
}

func (e *deptEnv) dept(t *testing.T, parent, name string) *Department {
	t.Helper()
	d, err := e.newDept(e.team, parent, name)
	require.NoError(t, err)
	return d
}

func (e *deptEnv) get(t *testing.T, id string) *Department {
	t.Helper()
	d, err := e.s.GetDepartment(e.ctx, id)
	require.NoError(t, err)
	return d
}

func (e *deptEnv) count(t *testing.T) int {
	t.Helper()
	var n int
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_departments`).Scan(&n))
	return n
}

// chain creates n nested departments (depth 1..n) and returns them top first.
func (e *deptEnv) chain(t *testing.T, parent, prefix string, n int) []*Department {
	t.Helper()
	out := make([]*Department, 0, n)
	for i := 0; i < n; i++ {
		d := e.dept(t, parent, prefix+string(rune('a'+i)))
		out = append(out, d)
		parent = d.ID
	}
	return out
}

// snapshot returns every department row keyed by id.
func (e *deptEnv) snapshot(t *testing.T) map[string]Department {
	t.Helper()
	rows, err := e.s.db.Query(`SELECT ` + deptCols + ` FROM wb_departments`)
	require.NoError(t, err)
	defer rows.Close()
	out := map[string]Department{}
	for rows.Next() {
		d, err := scanDepartment(rows)
		require.NoError(t, err)
		out[d.ID] = *d
	}
	require.NoError(t, rows.Err())
	return out
}

// ---- create ----

func TestDepartmentCreateSetsIDAndTimes(t *testing.T) {
	e := newDeptEnv(t)
	head := model.NewId()
	d := &Department{TeamID: e.team, Name: "  Eng  ", HeadUserID: head}
	require.NoError(t, e.s.CreateDepartment(e.ctx, d))
	assert.True(t, model.IsValidId(d.ID))
	assert.NotZero(t, d.CreateAt)
	assert.Equal(t, d.CreateAt, d.UpdateAt)
	assert.Equal(t, "Eng", d.Name, "trimmed")
	assert.Equal(t, d, e.get(t, d.ID))
	assert.Equal(t, head, e.get(t, d.ID).HeadUserID)
}

func TestDepartmentCreateNameAndHead(t *testing.T) {
	e := newDeptEnv(t)
	for _, bad := range []string{"", "   ", "a\x00b", "\xff", strings.Repeat("x", 129), strings.Repeat("é", 129)} {
		_, err := e.newDept(e.team, "", bad)
		assert.ErrorIs(t, err, ErrInvalid, "%q", bad)
	}
	e.dept(t, "", "x")
	d := e.dept(t, "", " "+strings.Repeat("é", 128)+" ")
	assert.Equal(t, strings.Repeat("é", 128), e.get(t, d.ID).Name, "128 runes after trim")

	for _, bad := range []string{"x", " " + model.NewId(), model.NewId() + "z"} {
		err := e.s.CreateDepartment(e.ctx, &Department{TeamID: e.team, Name: "h" + bad, HeadUserID: bad})
		assert.ErrorIs(t, err, ErrInvalid, "head %q", bad)
	}
	assert.ErrorIs(t, e.s.CreateDepartment(e.ctx, &Department{TeamID: "", Name: "t"}), ErrInvalid, "team")
	assert.Equal(t, 2, e.count(t))
}

func TestDepartmentCreateParent(t *testing.T) {
	e := newDeptEnv(t)
	root := e.dept(t, "", "Root")
	child := e.dept(t, root.ID, "Child")
	assert.Equal(t, root.ID, e.get(t, child.ID).ParentID)

	far, err := e.newDept(model.NewId(), "", "Far")
	require.NoError(t, err)
	n := e.count(t)
	for name, p := range map[string]string{"other team": far.ID, "missing": model.NewId(), "malformed": "zzz"} {
		_, err := e.newDept(e.team, p, "X "+name)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	assert.Equal(t, n, e.count(t))
}

func TestDepartmentCreateDepthLimit(t *testing.T) {
	e := newDeptEnv(t)
	c := e.chain(t, "", "d", 10) // depth 10 ok
	assert.Len(t, c, 10)
	_, err := e.newDept(e.team, c[9].ID, "eleven")
	assert.ErrorIs(t, err, ErrInvalid, "depth 11")
	e.dept(t, c[8].ID, "ten-b") // another node at depth 10 ok
}

func TestDepartmentCreateDuplicateName(t *testing.T) {
	e := newDeptEnv(t)
	root := e.dept(t, "", "Eng")
	for _, dup := range []string{"eng", "ENG", "  Eng  "} {
		_, err := e.newDept(e.team, "", dup)
		assert.ErrorIs(t, err, ErrConflict, "%q", dup)
	}
	_, err := e.newDept(e.team, root.ID, "eNg")
	assert.ErrorIs(t, err, ErrConflict, "unique per team, not per parent")
	_, err = e.newDept(model.NewId(), "", "Eng")
	assert.NoError(t, err, "other team ok")
}

// ---- get / list ----

func TestDepartmentGetMissing(t *testing.T) {
	e := newDeptEnv(t)
	for _, id := range []string{model.NewId(), "", "x"} {
		_, err := e.s.GetDepartment(e.ctx, id)
		assert.ErrorIs(t, err, ErrNotFound, "%q", id)
	}
}

func TestDepartmentListScopeAndOrder(t *testing.T) {
	e := newDeptEnv(t)
	empty, err := e.s.ListDepartments(e.ctx, e.team)
	require.NoError(t, err)
	assert.NotNil(t, empty)
	assert.Empty(t, empty)

	for _, n := range []string{"_b", "B2", "a.txt", "a2", "Zed", "ábc"} {
		e.dept(t, "", n)
	}
	_, err = e.newDept(model.NewId(), "", "a0")
	require.NoError(t, err)
	list, err := e.s.ListDepartments(e.ctx, e.team)
	require.NoError(t, err)
	names := []string{}
	for _, d := range list {
		names = append(names, d.Name)
		assert.Equal(t, e.team, d.TeamID)
	}
	// C order of lower(name): '_'(5f) < 'a'(61), 'a.'(2e) < 'a2'(32), 'zed' < 'á'(c3).
	assert.Equal(t, []string{"_b", "a.txt", "a2", "B2", "Zed", "ábc"}, names)
}

// ---- patch / move ----

func TestDepartmentPatchRenameAndHead(t *testing.T) {
	e := newDeptEnv(t)
	d := e.dept(t, "", "Eng")
	e.dept(t, "", "Ops")
	time.Sleep(2 * time.Millisecond)
	head := model.NewId()
	got, err := e.s.PatchDepartment(e.ctx, d.ID, DepartmentPatch{Name: strp(" Engineering "), HeadUserID: &head})
	require.NoError(t, err)
	assert.Equal(t, "Engineering", got.Name)
	assert.Equal(t, head, got.HeadUserID)
	assert.Greater(t, got.UpdateAt, d.UpdateAt)

	_, err = e.s.PatchDepartment(e.ctx, d.ID, DepartmentPatch{Name: strp("OPS")})
	assert.ErrorIs(t, err, ErrConflict)
	_, err = e.s.PatchDepartment(e.ctx, d.ID, DepartmentPatch{Name: strp(" ")})
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.PatchDepartment(e.ctx, d.ID, DepartmentPatch{HeadUserID: strp("bad")})
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Equal(t, got, e.get(t, d.ID))

	same, err := e.s.PatchDepartment(e.ctx, d.ID, DepartmentPatch{Name: strp("ENGINEERING")})
	require.NoError(t, err, "case-only rename of itself is not a conflict")
	assert.Equal(t, "ENGINEERING", same.Name)

	_, err = e.s.PatchDepartment(e.ctx, model.NewId(), DepartmentPatch{Name: strp("x")})
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestDepartmentMoveCycle(t *testing.T) {
	e := newDeptEnv(t)
	c := e.chain(t, "", "c", 3) // a > b > c
	before := e.snapshot(t)
	for name, target := range map[string]string{"self": c[0].ID, "child": c[1].ID, "grandchild": c[2].ID} {
		_, err := e.s.PatchDepartment(e.ctx, c[0].ID, DepartmentPatch{ParentID: strp(target), Name: strp("renamed")})
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	assert.Equal(t, before, e.snapshot(t), "nothing changes")

	// moving a leaf to top level and back is fine
	moved, err := e.s.PatchDepartment(e.ctx, c[2].ID, DepartmentPatch{ParentID: strp("")})
	require.NoError(t, err)
	assert.Equal(t, "", moved.ParentID)
}

func TestDepartmentMoveParentRules(t *testing.T) {
	e := newDeptEnv(t)
	a := e.dept(t, "", "A")
	b := e.dept(t, "", "B")
	far, err := e.newDept(model.NewId(), "", "Far")
	require.NoError(t, err)
	before := e.snapshot(t)
	for name, target := range map[string]string{"other team": far.ID, "missing": model.NewId(), "malformed": "zzz"} {
		_, err := e.s.PatchDepartment(e.ctx, b.ID, DepartmentPatch{ParentID: strp(target)})
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	assert.Equal(t, before, e.snapshot(t))
	got, err := e.s.PatchDepartment(e.ctx, b.ID, DepartmentPatch{ParentID: strp(a.ID)})
	require.NoError(t, err)
	assert.Equal(t, a.ID, got.ParentID)
}

func TestDepartmentMoveDepthCountsSubtreeHeight(t *testing.T) {
	e := newDeptEnv(t)
	host := e.chain(t, "", "h", 8) // depths 1..8
	sub := e.chain(t, "", "s", 3)  // height 3
	leaf := e.chain(t, "", "l", 2) // height 2
	before := e.snapshot(t)

	// under depth 8: 8 + 3 = 11 -> rejected
	_, err := e.s.PatchDepartment(e.ctx, sub[0].ID, DepartmentPatch{ParentID: strp(host[7].ID)})
	assert.ErrorIs(t, err, ErrInvalid, "8+3 = 11")
	assert.Equal(t, before, e.snapshot(t))

	// under depth 7: 7 + 3 = 10 -> ok
	_, err = e.s.PatchDepartment(e.ctx, sub[0].ID, DepartmentPatch{ParentID: strp(host[6].ID)})
	require.NoError(t, err, "7+3 = 10")

	// height 2 under depth 8: 10 ok
	_, err = e.s.PatchDepartment(e.ctx, leaf[0].ID, DepartmentPatch{ParentID: strp(host[7].ID)})
	require.NoError(t, err, "8+2 = 10")

	// the deepest node is now at depth 10; nothing can go below it
	_, err = e.newDept(e.team, leaf[1].ID, "too deep")
	assert.ErrorIs(t, err, ErrInvalid)
}

// ---- delete ----

func TestDepartmentDelete(t *testing.T) {
	e := newDeptEnv(t)
	assert.ErrorIs(t, e.s.DeleteDepartment(e.ctx, model.NewId()), ErrNotFound)

	root := e.dept(t, "", "Root")
	child := e.dept(t, root.ID, "Child")
	other := e.dept(t, "", "Other")

	u1, u2, u3 := model.NewId(), model.NewId(), model.NewId()
	for u, d := range map[string]string{u1: child.ID, u2: child.ID, u3: other.ID} {
		require.NoError(t, e.s.PutHRProfile(e.ctx, &HRProfile{TeamID: e.team, UserID: u, DepartmentID: d, Title: "t"}))
	}
	p3, err := e.s.GetHRProfile(e.ctx, e.team, u3)
	require.NoError(t, err)
	p1, err := e.s.GetHRProfile(e.ctx, e.team, u1)
	require.NoError(t, err)

	before := e.snapshot(t)
	assert.ErrorIs(t, e.s.DeleteDepartment(e.ctx, root.ID), ErrConflict, "has children")
	assert.Equal(t, before, e.snapshot(t))

	time.Sleep(2 * time.Millisecond)
	require.NoError(t, e.s.DeleteDepartment(e.ctx, child.ID))
	_, err = e.s.GetDepartment(e.ctx, child.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	for _, u := range []string{u1, u2} {
		p, err := e.s.GetHRProfile(e.ctx, e.team, u)
		require.NoError(t, err)
		assert.Equal(t, "", p.DepartmentID, "members cleared")
		assert.Equal(t, "t", p.Title, "other fields kept")
	}
	g1, _ := e.s.GetHRProfile(e.ctx, e.team, u1)
	assert.Greater(t, g1.UpdateAt, p1.UpdateAt, "update_at bumped")
	g3, err := e.s.GetHRProfile(e.ctx, e.team, u3)
	require.NoError(t, err)
	assert.Equal(t, p3, g3, "non-members untouched")

	require.NoError(t, e.s.DeleteDepartment(e.ctx, root.ID), "no children left")
	assert.ErrorIs(t, e.s.DeleteDepartment(e.ctx, root.ID), ErrNotFound)
}
