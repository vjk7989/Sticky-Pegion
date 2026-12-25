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

func rawIssue(t *testing.T, e *issueEnv, title, milestone, component string) string {
	t.Helper()
	i := e.issue(t, title)
	_, err := e.s.db.Exec(`UPDATE wb_issues SET milestone_id=$2, component_id=$3, update_at=1 WHERE id=$1`, i.ID, milestone, component)
	require.NoError(t, err)
	return i.ID
}

func issueUpdateAt(t *testing.T, e *issueEnv, id string) int64 {
	t.Helper()
	var u int64
	require.NoError(t, e.s.db.QueryRow(`SELECT update_at FROM wb_issues WHERE id=$1`, id).Scan(&u))
	return u
}

func TestMetaMigration(t *testing.T) {
	s := newProjectStore(t)
	assert.Equal(t, []int64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20}, versions(t, s))
	require.NoError(t, s.Migrate(context.Background()))
	assert.Equal(t, []int64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20}, versions(t, s))
}

func TestLabelCRUD(t *testing.T) {
	e := newIssueEnv(t, "LBL")
	by := model.NewId()
	l := &Label{TeamID: e.team, Name: "  Bug  ", Color: "#AABBCC", CreatedBy: by}
	require.NoError(t, e.s.CreateLabel(e.ctx, l))
	assert.Equal(t, "Bug", l.Name)
	assert.Equal(t, "#aabbcc", l.Color)
	assert.True(t, model.IsValidId(l.ID))

	got, err := e.s.GetLabel(e.ctx, l.ID)
	require.NoError(t, err)
	assert.Equal(t, l, got)

	require.NoError(t, e.s.CreateLabel(e.ctx, &Label{TeamID: e.team, Name: "alpha", Color: "#000000", CreatedBy: by}))
	list, err := e.s.ListLabels(e.ctx, e.team)
	require.NoError(t, err)
	require.Len(t, list, 2)
	assert.Equal(t, "alpha", list[0].Name)
	assert.Equal(t, "Bug", list[1].Name)

	time.Sleep(2 * time.Millisecond)
	n, c := "Feature", "#112233"
	p, err := e.s.PatchLabel(e.ctx, l.ID, LabelPatch{Name: &n, Color: &c})
	require.NoError(t, err)
	assert.Equal(t, "Feature", p.Name)
	assert.Equal(t, "#112233", p.Color)
	assert.Greater(t, p.UpdateAt, l.UpdateAt)

	// no-op and empty patches do not bump update_at
	for _, pp := range []LabelPatch{{}, {Name: &n}, {Color: &c}} {
		q, err := e.s.PatchLabel(e.ctx, l.ID, pp)
		require.NoError(t, err)
		assert.Equal(t, p.UpdateAt, q.UpdateAt)
	}
	empty, _ := e.s.ListLabels(e.ctx, model.NewId())
	assert.NotNil(t, empty)
	assert.Empty(t, empty)

	_, err = e.s.DeleteLabel(e.ctx, l.ID)
	require.NoError(t, err)
	_, err = e.s.GetLabel(e.ctx, l.ID)
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestLabelValidation(t *testing.T) {
	e := newIssueEnv(t, "LBV")
	by := model.NewId()
	mk := func(team, name, color, creator string) error {
		return e.s.CreateLabel(e.ctx, &Label{TeamID: team, Name: name, Color: color, CreatedBy: creator})
	}
	for name, err := range map[string]error{
		"empty":       mk(e.team, "", "#000000", by),
		"blank":       mk(e.team, "   ", "#000000", by),
		"long":        mk(e.team, strings.Repeat("a", 65), "#000000", by),
		"nul":         mk(e.team, "a\x00b", "#000000", by),
		"utf8":        mk(e.team, "a\xffb", "#000000", by),
		"color":       mk(e.team, "x", "000000", by),
		"color short": mk(e.team, "x", "#fff", by),
		"color hex":   mk(e.team, "x", "#gggggg", by),
		"team":        mk("bad", "x", "#000000", by),
		"creator":     mk(e.team, "x", "#000000", ""),
	} {
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	// 64 runes of multibyte is fine
	require.NoError(t, mk(e.team, strings.Repeat("é", 64), "#000000", by))

	l := &Label{TeamID: e.team, Name: "ok", Color: "#000000", CreatedBy: by}
	require.NoError(t, e.s.CreateLabel(e.ctx, l))
	bad, empty := "zz", ""
	_, err := e.s.PatchLabel(e.ctx, l.ID, LabelPatch{Color: &bad})
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.PatchLabel(e.ctx, l.ID, LabelPatch{Name: &empty})
	assert.ErrorIs(t, err, ErrInvalid)
}

func TestLabelDuplicates(t *testing.T) {
	e := newIssueEnv(t, "LBD")
	by := model.NewId()
	a := &Label{TeamID: e.team, Name: "Bug", Color: "#000000", CreatedBy: by}
	require.NoError(t, e.s.CreateLabel(e.ctx, a))
	assert.ErrorIs(t, e.s.CreateLabel(e.ctx, &Label{TeamID: e.team, Name: " bUG ", Color: "#000000", CreatedBy: by}), ErrConflict)
	require.NoError(t, e.s.CreateLabel(e.ctx, &Label{TeamID: model.NewId(), Name: "Bug", Color: "#000000", CreatedBy: by}))

	b := &Label{TeamID: e.team, Name: "Other", Color: "#000000", CreatedBy: by}
	require.NoError(t, e.s.CreateLabel(e.ctx, b))
	n := "BUG"
	_, err := e.s.PatchLabel(e.ctx, b.ID, LabelPatch{Name: &n})
	assert.ErrorIs(t, err, ErrConflict)
	// renaming to a case variant of itself is allowed
	_, err = e.s.PatchLabel(e.ctx, a.ID, LabelPatch{Name: &n})
	assert.NoError(t, err)
}

func TestLabelDeleteBumpsAndCascades(t *testing.T) {
	e := newIssueEnv(t, "LBX")
	l := &Label{TeamID: e.team, Name: "L", Color: "#000000", CreatedBy: model.NewId()}
	keep := &Label{TeamID: e.team, Name: "K", Color: "#000000", CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateLabel(e.ctx, l))
	require.NoError(t, e.s.CreateLabel(e.ctx, keep))
	i1, i2, i3 := rawIssue(t, e, "a", "", ""), rawIssue(t, e, "b", "", ""), rawIssue(t, e, "c", "", "")
	for _, x := range [][2]string{{i1, l.ID}, {i2, l.ID}, {i1, keep.ID}, {i3, keep.ID}} {
		_, err := e.s.db.Exec(`INSERT INTO wb_issue_labels (issue_id, label_id) VALUES ($1,$2)`, x[0], x[1])
		require.NoError(t, err)
	}
	ids, err := e.s.DeleteLabel(e.ctx, l.ID)
	require.NoError(t, err)
	assert.ElementsMatch(t, []string{i1, i2}, ids)
	assert.Greater(t, issueUpdateAt(t, e, i1), int64(1))
	assert.Greater(t, issueUpdateAt(t, e, i2), int64(1))
	assert.Equal(t, int64(1), issueUpdateAt(t, e, i3))
	assert.Equal(t, 2, countRows(t, e.s, "wb_issue_labels"))

	ids, err = e.s.DeleteLabel(e.ctx, keep.ID)
	require.NoError(t, err)
	assert.Len(t, ids, 2)
	assert.Equal(t, 0, countRows(t, e.s, "wb_issue_labels"))

	_, err = e.s.DeleteLabel(e.ctx, l.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.PatchLabel(e.ctx, model.NewId(), LabelPatch{})
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestMilestoneCRUD(t *testing.T) {
	e := newIssueEnv(t, "MSC")
	by := model.NewId()
	m := &Milestone{ProjectID: e.p.ID, Name: " v1 ", StartAt: 10, TargetAt: 20, CreatedBy: by}
	require.NoError(t, e.s.CreateMilestone(e.ctx, m))
	assert.Equal(t, "v1", m.Name)
	got, err := e.s.GetMilestone(e.ctx, m.ID)
	require.NoError(t, err)
	assert.Equal(t, m, got)

	require.NoError(t, e.s.CreateMilestone(e.ctx, &Milestone{ProjectID: e.p.ID, Name: "nodate", CreatedBy: by}))
	require.NoError(t, e.s.CreateMilestone(e.ctx, &Milestone{ProjectID: e.p.ID, Name: "early", TargetAt: 5, CreatedBy: by}))
	require.NoError(t, e.s.CreateMilestone(e.ctx, &Milestone{ProjectID: e.p.ID, Name: "a-nodate", CreatedBy: by}))
	list, err := e.s.ListMilestones(e.ctx, e.p.ID)
	require.NoError(t, err)
	var names []string
	for _, x := range list {
		names = append(names, x.Name)
	}
	assert.Equal(t, []string{"early", "v1", "a-nodate", "nodate"}, names)

	time.Sleep(2 * time.Millisecond)
	n, ta := "v2", int64(30)
	p, err := e.s.PatchMilestone(e.ctx, m.ID, MilestonePatch{Name: &n, TargetAt: &ta})
	require.NoError(t, err)
	assert.Equal(t, "v2", p.Name)
	assert.Equal(t, int64(30), p.TargetAt)
	assert.Equal(t, int64(10), p.StartAt)
	assert.Greater(t, p.UpdateAt, m.UpdateAt)
	for _, pp := range []MilestonePatch{{}, {Name: &n}, {TargetAt: &ta}} {
		q, err := e.s.PatchMilestone(e.ctx, m.ID, pp)
		require.NoError(t, err)
		assert.Equal(t, p.UpdateAt, q.UpdateAt)
	}
	zero := int64(0)
	q, err := e.s.PatchMilestone(e.ctx, m.ID, MilestonePatch{StartAt: &zero, TargetAt: &zero})
	require.NoError(t, err)
	assert.Zero(t, q.StartAt+q.TargetAt)

	_, err = e.s.DeleteMilestone(e.ctx, m.ID)
	require.NoError(t, err)
	_, err = e.s.GetMilestone(e.ctx, m.ID)
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestMilestoneValidationAndErrors(t *testing.T) {
	e := newIssueEnv(t, "MSV")
	by := model.NewId()
	mk := func(proj, name string, s, ta int64) error {
		return e.s.CreateMilestone(e.ctx, &Milestone{ProjectID: proj, Name: name, StartAt: s, TargetAt: ta, CreatedBy: by})
	}
	for name, err := range map[string]error{
		"empty":    mk(e.p.ID, " ", 0, 0),
		"long":     mk(e.p.ID, strings.Repeat("a", 129), 0, 0),
		"nul":      mk(e.p.ID, "a\x00", 0, 0),
		"utf8":     mk(e.p.ID, "\xff", 0, 0),
		"negstart": mk(e.p.ID, "x", -1, 0),
		"negtgt":   mk(e.p.ID, "x", 0, -1),
		"order":    mk(e.p.ID, "x", 20, 10),
		"project":  mk("bad", "x", 0, 0),
	} {
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	require.NoError(t, mk(e.p.ID, strings.Repeat("a", 128), 10, 10))
	require.NoError(t, mk(e.p.ID, "start only", 50, 0))
	assert.ErrorIs(t, mk(model.NewId(), "x", 0, 0), ErrNotFound)

	assert.ErrorIs(t, mk(e.p.ID, "START ONLY", 0, 0), ErrConflict)
	other := e.project(t, "MSW")
	require.NoError(t, mk(other.ID, "start only", 0, 0))

	m := &Milestone{ProjectID: e.p.ID, Name: "m", StartAt: 10, TargetAt: 20, CreatedBy: by}
	require.NoError(t, e.s.CreateMilestone(e.ctx, m))
	earlier, neg := int64(5), int64(-1)
	_, err := e.s.PatchMilestone(e.ctx, m.ID, MilestonePatch{TargetAt: &earlier})
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.PatchMilestone(e.ctx, m.ID, MilestonePatch{StartAt: &neg})
	assert.ErrorIs(t, err, ErrInvalid)
	got, err := e.s.GetMilestone(e.ctx, m.ID)
	require.NoError(t, err)
	assert.Equal(t, m, got)
	dup := "START ONLY"
	_, err = e.s.PatchMilestone(e.ctx, m.ID, MilestonePatch{Name: &dup})
	assert.ErrorIs(t, err, ErrConflict)
	_, err = e.s.PatchMilestone(e.ctx, model.NewId(), MilestonePatch{})
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.DeleteMilestone(e.ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)

	require.NoError(t, e.s.DeleteProject(e.ctx, other.ID))
	assert.ErrorIs(t, mk(other.ID, "late", 0, 0), ErrNotFound)
}

func TestComponentCRUDAndErrors(t *testing.T) {
	e := newIssueEnv(t, "CMP")
	by := model.NewId()
	c := &Component{ProjectID: e.p.ID, Name: " API ", CreatedBy: by}
	require.NoError(t, e.s.CreateComponent(e.ctx, c))
	assert.Equal(t, "API", c.Name)
	got, err := e.s.GetComponent(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, c, got)
	require.NoError(t, e.s.CreateComponent(e.ctx, &Component{ProjectID: e.p.ID, Name: "web", CreatedBy: by}))
	list, err := e.s.ListComponents(e.ctx, e.p.ID)
	require.NoError(t, err)
	require.Len(t, list, 2)
	assert.Equal(t, "API", list[0].Name)

	time.Sleep(2 * time.Millisecond)
	n := "Backend"
	p, err := e.s.PatchComponent(e.ctx, c.ID, ComponentPatch{Name: &n})
	require.NoError(t, err)
	assert.Greater(t, p.UpdateAt, c.UpdateAt)
	for _, pp := range []ComponentPatch{{}, {Name: &n}} {
		q, err := e.s.PatchComponent(e.ctx, c.ID, pp)
		require.NoError(t, err)
		assert.Equal(t, p.UpdateAt, q.UpdateAt)
	}
	dup := "WEB"
	_, err = e.s.PatchComponent(e.ctx, c.ID, ComponentPatch{Name: &dup})
	assert.ErrorIs(t, err, ErrConflict)
	empty := " "
	_, err = e.s.PatchComponent(e.ctx, c.ID, ComponentPatch{Name: &empty})
	assert.ErrorIs(t, err, ErrInvalid)

	assert.ErrorIs(t, e.s.CreateComponent(e.ctx, &Component{ProjectID: e.p.ID, Name: "Web", CreatedBy: by}), ErrConflict)
	other := e.project(t, "CMQ")
	require.NoError(t, e.s.CreateComponent(e.ctx, &Component{ProjectID: other.ID, Name: "Web", CreatedBy: by}))

	for name, err := range map[string]error{
		"long":    e.s.CreateComponent(e.ctx, &Component{ProjectID: e.p.ID, Name: strings.Repeat("a", 65), CreatedBy: by}),
		"nul":     e.s.CreateComponent(e.ctx, &Component{ProjectID: e.p.ID, Name: "a\x00", CreatedBy: by}),
		"project": e.s.CreateComponent(e.ctx, &Component{ProjectID: "x", Name: "a", CreatedBy: by}),
		"creator": e.s.CreateComponent(e.ctx, &Component{ProjectID: e.p.ID, Name: "a", CreatedBy: ""}),
	} {
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	assert.ErrorIs(t, e.s.CreateComponent(e.ctx, &Component{ProjectID: model.NewId(), Name: "a", CreatedBy: by}), ErrNotFound)
	require.NoError(t, e.s.DeleteProject(e.ctx, other.ID))
	assert.ErrorIs(t, e.s.CreateComponent(e.ctx, &Component{ProjectID: other.ID, Name: "z", CreatedBy: by}), ErrNotFound)

	_, err = e.s.GetComponent(e.ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.PatchComponent(e.ctx, model.NewId(), ComponentPatch{})
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.DeleteComponent(e.ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestMilestoneComponentDeleteClearsIssues(t *testing.T) {
	e := newIssueEnv(t, "DEL")
	by := model.NewId()
	m1 := &Milestone{ProjectID: e.p.ID, Name: "m1", CreatedBy: by}
	m2 := &Milestone{ProjectID: e.p.ID, Name: "m2", CreatedBy: by}
	c1 := &Component{ProjectID: e.p.ID, Name: "c1", CreatedBy: by}
	require.NoError(t, e.s.CreateMilestone(e.ctx, m1))
	require.NoError(t, e.s.CreateMilestone(e.ctx, m2))
	require.NoError(t, e.s.CreateComponent(e.ctx, c1))
	a := rawIssue(t, e, "a", m1.ID, c1.ID)
	b := rawIssue(t, e, "b", m1.ID, "")
	c := rawIssue(t, e, "c", m2.ID, c1.ID)

	ids, err := e.s.DeleteMilestone(e.ctx, m1.ID)
	require.NoError(t, err)
	assert.ElementsMatch(t, []string{a, b}, ids)
	col := func(id, name string) string {
		var v string
		require.NoError(t, e.s.db.QueryRow(`SELECT `+name+` FROM wb_issues WHERE id=$1`, id).Scan(&v))
		return v
	}
	assert.Equal(t, "", col(a, "milestone_id"))
	assert.Equal(t, c1.ID, col(a, "component_id"))
	assert.Equal(t, m2.ID, col(c, "milestone_id"))
	assert.Greater(t, issueUpdateAt(t, e, a), int64(1))
	assert.Greater(t, issueUpdateAt(t, e, b), int64(1))
	assert.Equal(t, int64(1), issueUpdateAt(t, e, c))

	_, err = e.s.db.Exec(`UPDATE wb_issues SET update_at = 1`)
	require.NoError(t, err)
	ids, err = e.s.DeleteComponent(e.ctx, c1.ID)
	require.NoError(t, err)
	assert.ElementsMatch(t, []string{a, c}, ids)
	assert.Equal(t, "", col(a, "component_id"))
	assert.Equal(t, "", col(c, "component_id"))
	assert.Greater(t, issueUpdateAt(t, e, c), int64(1))
	assert.Equal(t, int64(1), issueUpdateAt(t, e, b))

	ids, err = e.s.DeleteMilestone(e.ctx, m2.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{c}, ids)
}
