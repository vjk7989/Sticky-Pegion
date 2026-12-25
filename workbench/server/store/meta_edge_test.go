package store

import (
	"context"
	"errors"
	"io/fs"
	"math"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- helpers ----

func mtLabel(t *testing.T, e *issueEnv, name string) *Label {
	t.Helper()
	l := &Label{TeamID: e.team, Name: name, Color: "#000000", CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateLabel(e.ctx, l))
	return l
}

func mtMilestone(t *testing.T, e *issueEnv, projectID, name string, start, target int64) *Milestone {
	t.Helper()
	m := &Milestone{ProjectID: projectID, Name: name, StartAt: start, TargetAt: target, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateMilestone(e.ctx, m))
	return m
}

func mtComponent(t *testing.T, e *issueEnv, projectID, name string) *Component {
	t.Helper()
	c := &Component{ProjectID: projectID, Name: name, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateComponent(e.ctx, c))
	return c
}

func mtStr(s string) *string { return &s }
func mtI64(v int64) *int64   { return &v }

// mtDBLowerEq reports whether Postgres lower() maps a and b to the same value.
func mtDBLowerEq(t *testing.T, e *issueEnv, a, b string) bool {
	t.Helper()
	var eq bool
	require.NoError(t, e.s.db.QueryRow(`SELECT lower($1) = lower($2)`, a, b).Scan(&eq))
	return eq
}

// mtWithin fails the test if fn does not return within budget(d).
func mtWithin(t *testing.T, d time.Duration, fn func()) {
	t.Helper()
	done := make(chan struct{})
	go func() { defer close(done); fn() }()
	select {
	case <-done:
	case <-time.After(budget(d)):
		t.Fatalf("did not finish within %s (deadlock?)", budget(d))
	}
}

// ---- names ----

func TestMtNameRuneBoundaries(t *testing.T) {
	e := newIssueEnv(t, "MTN")
	for _, r := range []string{"日", "é", "😀"} {
		l := &Label{TeamID: e.team, Name: strings.Repeat(r, 64), Color: "#000000", CreatedBy: model.NewId()}
		require.NoError(t, e.s.CreateLabel(e.ctx, l), "label 64x%q", r)
		got, err := e.s.GetLabel(e.ctx, l.ID)
		require.NoError(t, err)
		assert.Equal(t, strings.Repeat(r, 64), got.Name)
		assert.ErrorIs(t, e.s.CreateLabel(e.ctx, &Label{TeamID: e.team, Name: strings.Repeat(r, 65), Color: "#000000", CreatedBy: model.NewId()}), ErrInvalid, "label 65x%q", r)

		c := &Component{ProjectID: e.p.ID, Name: strings.Repeat(r, 64), CreatedBy: model.NewId()}
		require.NoError(t, e.s.CreateComponent(e.ctx, c), "component 64x%q", r)
		assert.ErrorIs(t, e.s.CreateComponent(e.ctx, &Component{ProjectID: e.p.ID, Name: strings.Repeat(r, 65), CreatedBy: model.NewId()}), ErrInvalid)

		m := &Milestone{ProjectID: e.p.ID, Name: strings.Repeat(r, 128), CreatedBy: model.NewId()}
		require.NoError(t, e.s.CreateMilestone(e.ctx, m), "milestone 128x%q", r)
		assert.ErrorIs(t, e.s.CreateMilestone(e.ctx, &Milestone{ProjectID: e.p.ID, Name: strings.Repeat(r, 129), CreatedBy: model.NewId()}), ErrInvalid)
	}
	// combining marks count as separate runes: 32 x (e + U+0301) = 64 runes passes, 33 fails
	require.NoError(t, e.s.CreateLabel(e.ctx, &Label{TeamID: e.team, Name: strings.Repeat("é", 32), Color: "#000000", CreatedBy: model.NewId()}))
	assert.ErrorIs(t, e.s.CreateLabel(e.ctx, &Label{TeamID: e.team, Name: strings.Repeat("é", 33), Color: "#000000", CreatedBy: model.NewId()}), ErrInvalid)
	// trimming happens before counting: 64 runes padded by spaces passes
	l := &Label{TeamID: e.team, Name: "  " + strings.Repeat("x", 64) + "\t", Color: "#000000", CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateLabel(e.ctx, l))
	assert.Equal(t, strings.Repeat("x", 64), l.Name)
}

func TestMtNameBoundariesOnPatch(t *testing.T) {
	e := newIssueEnv(t, "MTP")
	l := mtLabel(t, e, "a")
	m := mtMilestone(t, e, e.p.ID, "a", 0, 0)
	c := mtComponent(t, e, e.p.ID, "a")

	_, err := e.s.PatchLabel(e.ctx, l.ID, LabelPatch{Name: mtStr(strings.Repeat("日", 64))})
	require.NoError(t, err)
	_, err = e.s.PatchLabel(e.ctx, l.ID, LabelPatch{Name: mtStr(strings.Repeat("日", 65))})
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.PatchMilestone(e.ctx, m.ID, MilestonePatch{Name: mtStr(strings.Repeat("日", 128))})
	require.NoError(t, err)
	_, err = e.s.PatchMilestone(e.ctx, m.ID, MilestonePatch{Name: mtStr(strings.Repeat("日", 129))})
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.PatchComponent(e.ctx, c.ID, ComponentPatch{Name: mtStr(strings.Repeat("日", 64))})
	require.NoError(t, err)
	_, err = e.s.PatchComponent(e.ctx, c.ID, ComponentPatch{Name: mtStr(strings.Repeat("日", 65))})
	assert.ErrorIs(t, err, ErrInvalid)

	for name, bad := range map[string]string{"empty": "", "spaces": " \t\n ", "nul": "a\x00", "utf8": "\xc3"} {
		_, err = e.s.PatchLabel(e.ctx, l.ID, LabelPatch{Name: mtStr(bad)})
		assert.ErrorIs(t, err, ErrInvalid, "label "+name)
		_, err = e.s.PatchMilestone(e.ctx, m.ID, MilestonePatch{Name: mtStr(bad)})
		assert.ErrorIs(t, err, ErrInvalid, "milestone "+name)
		_, err = e.s.PatchComponent(e.ctx, c.ID, ComponentPatch{Name: mtStr(bad)})
		assert.ErrorIs(t, err, ErrInvalid, "component "+name)
	}
	got, err := e.s.GetLabel(e.ctx, l.ID)
	require.NoError(t, err)
	assert.Equal(t, strings.Repeat("日", 64), got.Name, "rejected patches write nothing")
}

func TestMtNameWhitespace(t *testing.T) {
	e := newIssueEnv(t, "MTW")
	by := model.NewId()
	for _, ws := range []string{" ", "\t\n\r ", "  ", "　"} {
		assert.ErrorIs(t, e.s.CreateLabel(e.ctx, &Label{TeamID: e.team, Name: ws, Color: "#000000", CreatedBy: by}), ErrInvalid, "%q", ws)
		assert.ErrorIs(t, e.s.CreateMilestone(e.ctx, &Milestone{ProjectID: e.p.ID, Name: ws, CreatedBy: by}), ErrInvalid, "%q", ws)
		assert.ErrorIs(t, e.s.CreateComponent(e.ctx, &Component{ProjectID: e.p.ID, Name: ws, CreatedBy: by}), ErrInvalid, "%q", ws)
	}
	l := mtLabel(t, e, "  in  ner\tspace  ")
	assert.Equal(t, "in  ner\tspace", l.Name)
	got, err := e.s.GetLabel(e.ctx, l.ID)
	require.NoError(t, err)
	assert.Equal(t, "in  ner\tspace", got.Name)
	m := mtMilestone(t, e, e.p.ID, " v 1 . 0 ", 0, 0)
	assert.Equal(t, "v 1 . 0", m.Name)
	c := mtComponent(t, e, e.p.ID, "\tweb  app\n")
	assert.Equal(t, "web  app", c.Name)
}

func TestMtNameInvalidTextAllKinds(t *testing.T) {
	e := newIssueEnv(t, "MTX")
	by := model.NewId()
	for name, bad := range map[string]string{
		"nul-middle":    "a\x00b",
		"nul-only":      "\x00",
		"lone-cont":     "\x80",
		"truncated":     "ab\xe6\x97",
		"overlong":      "\xc0\xaf",
		"surrogate":     "\xed\xa0\x80",
		"nul-after-trm": "  x\x00  ",
	} {
		assert.ErrorIs(t, e.s.CreateLabel(e.ctx, &Label{TeamID: e.team, Name: bad, Color: "#000000", CreatedBy: by}), ErrInvalid, "label "+name)
		assert.ErrorIs(t, e.s.CreateMilestone(e.ctx, &Milestone{ProjectID: e.p.ID, Name: bad, CreatedBy: by}), ErrInvalid, "milestone "+name)
		assert.ErrorIs(t, e.s.CreateComponent(e.ctx, &Component{ProjectID: e.p.ID, Name: bad, CreatedBy: by}), ErrInvalid, "component "+name)
	}
	assert.Equal(t, 0, countRows(t, e.s, "wb_labels"))
	assert.Equal(t, 0, countRows(t, e.s, "wb_milestones"))
	assert.Equal(t, 0, countRows(t, e.s, "wb_components"))
}

func TestMtTrailingSpaceDuplicateConflicts(t *testing.T) {
	e := newIssueEnv(t, "MTT")
	mtLabel(t, e, "Bug ")
	assert.ErrorIs(t, e.s.CreateLabel(e.ctx, &Label{TeamID: e.team, Name: "bug", Color: "#111111", CreatedBy: model.NewId()}), ErrConflict)
	mtMilestone(t, e, e.p.ID, "v1", 0, 0)
	assert.ErrorIs(t, e.s.CreateMilestone(e.ctx, &Milestone{ProjectID: e.p.ID, Name: " V1\t", CreatedBy: model.NewId()}), ErrConflict)
	mtComponent(t, e, e.p.ID, "\nAPI")
	assert.ErrorIs(t, e.s.CreateComponent(e.ctx, &Component{ProjectID: e.p.ID, Name: "api  ", CreatedBy: model.NewId()}), ErrConflict)
}

// Unicode case folding depends on the database collation. The store must
// agree with Postgres lower() and never surface a raw driver error.
func TestMtUnicodeCaseFoldConflict(t *testing.T) {
	e := newIssueEnv(t, "MTU")
	mtLabel(t, e, "Ärger")
	folds := mtDBLowerEq(t, e, "Ärger", "ärger")
	err := e.s.CreateLabel(e.ctx, &Label{TeamID: e.team, Name: "ärger", Color: "#000000", CreatedBy: model.NewId()})
	t.Logf("FINDING: Postgres lower() folds Ä/ä = %v; create \"ärger\" after \"Ärger\" -> %v", folds, err)
	if folds {
		assert.ErrorIs(t, err, ErrConflict)
	} else {
		assert.NoError(t, err)
	}

	mtComponent(t, e, e.p.ID, "ΣΟΦΙΑ")
	folds = mtDBLowerEq(t, e, "ΣΟΦΙΑ", "σοφια")
	err = e.s.CreateComponent(e.ctx, &Component{ProjectID: e.p.ID, Name: "σοφια", CreatedBy: model.NewId()})
	t.Logf("FINDING: Postgres lower() folds Greek = %v; create -> %v", folds, err)
	if folds {
		assert.ErrorIs(t, err, ErrConflict)
	} else {
		assert.NoError(t, err)
	}
}

func TestMtTurkishDotlessI(t *testing.T) {
	e := newIssueEnv(t, "MTI")
	// Outside a Turkish locale lower('I') is 'i', not dotless 'ı', so these are distinct.
	mtLabel(t, e, "KIRMIZI")
	eq := mtDBLowerEq(t, e, "KIRMIZI", "kırmızı")
	err := e.s.CreateLabel(e.ctx, &Label{TeamID: e.team, Name: "kırmızı", Color: "#000000", CreatedBy: model.NewId()})
	t.Logf("FINDING: lower('KIRMIZI') = lower('kırmızı') is %v; create -> %v", eq, err)
	if eq {
		assert.ErrorIs(t, err, ErrConflict)
	} else {
		assert.NoError(t, err)
	}
	// Plain ASCII "kirmizi" always folds onto "KIRMIZI".
	assert.ErrorIs(t, e.s.CreateLabel(e.ctx, &Label{TeamID: e.team, Name: "kirmizi", Color: "#000000", CreatedBy: model.NewId()}), ErrConflict)

	// Dotted capital İ (U+0130): either conflicts with "istanbul" or not, never a raw error.
	mtLabel(t, e, "İstanbul")
	eq = mtDBLowerEq(t, e, "İstanbul", "istanbul")
	err = e.s.CreateLabel(e.ctx, &Label{TeamID: e.team, Name: "istanbul", Color: "#000000", CreatedBy: model.NewId()})
	t.Logf("FINDING: lower('İstanbul') = lower('istanbul') is %v; create -> %v", eq, err)
	if eq {
		assert.ErrorIs(t, err, ErrConflict)
	} else {
		assert.NoError(t, err)
	}
}

// ---- color ----

func TestMtColor(t *testing.T) {
	e := newIssueEnv(t, "MTC")
	l := &Label{TeamID: e.team, Name: "c", Color: "#ABCDEF", CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateLabel(e.ctx, l))
	assert.Equal(t, "#abcdef", l.Color)
	got, err := e.s.GetLabel(e.ctx, l.ID)
	require.NoError(t, err)
	assert.Equal(t, "#abcdef", got.Color)

	bad := []string{"", "#abc", "abcdef", "#gggggg", "#abcdef0", "#ABCDE", " #abcdef", "#abcdef ", "#abcdef\n", "##abcde", "#ａｂｃｄｅｆ", "rgb(0,0,0)"}
	for i, c := range bad {
		assert.ErrorIs(t, e.s.CreateLabel(e.ctx, &Label{TeamID: e.team, Name: "bad" + string(rune('a'+i)), Color: c, CreatedBy: model.NewId()}), ErrInvalid, "%q", c)
		_, err := e.s.PatchLabel(e.ctx, l.ID, LabelPatch{Color: mtStr(c)})
		assert.ErrorIs(t, err, ErrInvalid, "patch %q", c)
	}
	got, err = e.s.GetLabel(e.ctx, l.ID)
	require.NoError(t, err)
	assert.Equal(t, "#abcdef", got.Color)
	assert.Equal(t, l.UpdateAt, got.UpdateAt)

	// patch with uppercase stores lowercase; same color in other case is a no-op
	time.Sleep(2 * time.Millisecond)
	p, err := e.s.PatchLabel(e.ctx, l.ID, LabelPatch{Color: mtStr("#ABCDEF")})
	require.NoError(t, err)
	assert.Equal(t, "#abcdef", p.Color)
	assert.Equal(t, l.UpdateAt, p.UpdateAt, "case-only color change is a no-op")
	p, err = e.s.PatchLabel(e.ctx, l.ID, LabelPatch{Color: mtStr("#FF00Aa")})
	require.NoError(t, err)
	assert.Equal(t, "#ff00aa", p.Color)
	assert.Greater(t, p.UpdateAt, l.UpdateAt)
}

// ---- ids ----

func TestMtIDValidation(t *testing.T) {
	e := newIssueEnv(t, "MTD")
	ok := model.NewId()
	for _, id := range []string{"", "short", strings.Repeat("a", 27), ok[:25] + "!", "'; DROP TABLE wb_labels; --"} {
		assert.ErrorIs(t, e.s.CreateLabel(e.ctx, &Label{TeamID: id, Name: "n", Color: "#000000", CreatedBy: ok}), ErrInvalid, "team %q", id)
		assert.ErrorIs(t, e.s.CreateLabel(e.ctx, &Label{TeamID: e.team, Name: "n", Color: "#000000", CreatedBy: id}), ErrInvalid, "created_by %q", id)
		assert.ErrorIs(t, e.s.CreateMilestone(e.ctx, &Milestone{ProjectID: id, Name: "n", CreatedBy: ok}), ErrInvalid, "project %q", id)
		assert.ErrorIs(t, e.s.CreateMilestone(e.ctx, &Milestone{ProjectID: e.p.ID, Name: "n", CreatedBy: id}), ErrInvalid, "created_by %q", id)
		assert.ErrorIs(t, e.s.CreateComponent(e.ctx, &Component{ProjectID: id, Name: "n", CreatedBy: ok}), ErrInvalid, "project %q", id)
		assert.ErrorIs(t, e.s.CreateComponent(e.ctx, &Component{ProjectID: e.p.ID, Name: "n", CreatedBy: id}), ErrInvalid, "created_by %q", id)
	}
	// Id validation runs before name validation and before the project lookup.
	assert.ErrorIs(t, e.s.CreateMilestone(e.ctx, &Milestone{ProjectID: "bad", Name: "", CreatedBy: ok}), ErrInvalid)

	// Get/Patch/Delete with garbage or unknown ids give ErrNotFound, not raw errors.
	for _, id := range []string{"", model.NewId(), strings.Repeat("z", 100), "'; DROP TABLE wb_labels; --"} {
		_, err := e.s.GetLabel(e.ctx, id)
		assert.ErrorIs(t, err, ErrNotFound, "get label %q", id)
		_, err = e.s.PatchLabel(e.ctx, id, LabelPatch{Name: mtStr("x")})
		assert.ErrorIs(t, err, ErrNotFound, "patch label %q", id)
		_, err = e.s.DeleteLabel(e.ctx, id)
		assert.ErrorIs(t, err, ErrNotFound, "delete label %q", id)
		_, err = e.s.GetMilestone(e.ctx, id)
		assert.ErrorIs(t, err, ErrNotFound)
		_, err = e.s.PatchMilestone(e.ctx, id, MilestonePatch{})
		assert.ErrorIs(t, err, ErrNotFound)
		_, err = e.s.DeleteMilestone(e.ctx, id)
		assert.ErrorIs(t, err, ErrNotFound)
		_, err = e.s.GetComponent(e.ctx, id)
		assert.ErrorIs(t, err, ErrNotFound)
		_, err = e.s.PatchComponent(e.ctx, id, ComponentPatch{})
		assert.ErrorIs(t, err, ErrNotFound)
		_, err = e.s.DeleteComponent(e.ctx, id)
		assert.ErrorIs(t, err, ErrNotFound)
	}
}

// ---- dates ----

func TestMtMilestoneDatesCreate(t *testing.T) {
	e := newIssueEnv(t, "MTE")
	by := model.NewId()
	mk := func(name string, s, ta int64) error {
		return e.s.CreateMilestone(e.ctx, &Milestone{ProjectID: e.p.ID, Name: name, StartAt: s, TargetAt: ta, CreatedBy: by})
	}
	assert.ErrorIs(t, mk("neg-start", -1, 0), ErrInvalid)
	assert.ErrorIs(t, mk("neg-target", 0, -1), ErrInvalid)
	assert.ErrorIs(t, mk("neg-both", -5, -1), ErrInvalid)
	assert.ErrorIs(t, mk("min", math.MinInt64, 0), ErrInvalid)
	assert.ErrorIs(t, mk("after", 11, 10), ErrInvalid)
	assert.ErrorIs(t, mk("after-max", math.MaxInt64, math.MaxInt64-1), ErrInvalid)
	require.NoError(t, mk("equal", 10, 10))
	require.NoError(t, mk("before", 9, 10))
	require.NoError(t, mk("start-only", 100, 0))
	require.NoError(t, mk("target-only", 0, 1))
	require.NoError(t, mk("max-equal", math.MaxInt64, math.MaxInt64))
	require.NoError(t, mk("max-target", 1, math.MaxInt64))

	list, err := e.s.ListMilestones(e.ctx, e.p.ID)
	require.NoError(t, err)
	byName := map[string]*Milestone{}
	for _, m := range list {
		byName[m.Name] = m
	}
	require.Len(t, byName, 6)
	assert.Equal(t, int64(math.MaxInt64), byName["max-equal"].StartAt)
	assert.Equal(t, int64(math.MaxInt64), byName["max-equal"].TargetAt)
	assert.Equal(t, int64(math.MaxInt64), byName["max-target"].TargetAt)
}

func TestMtMilestoneDatesPatchMerged(t *testing.T) {
	e := newIssueEnv(t, "MTF")
	m := mtMilestone(t, e, e.p.ID, "m", 100, 200)

	// target only, below stored start
	_, err := e.s.PatchMilestone(e.ctx, m.ID, MilestonePatch{TargetAt: mtI64(99)})
	assert.ErrorIs(t, err, ErrInvalid)
	// start only, above stored target
	_, err = e.s.PatchMilestone(e.ctx, m.ID, MilestonePatch{StartAt: mtI64(201)})
	assert.ErrorIs(t, err, ErrInvalid)
	// both, inverted
	_, err = e.s.PatchMilestone(e.ctx, m.ID, MilestonePatch{StartAt: mtI64(5), TargetAt: mtI64(4)})
	assert.ErrorIs(t, err, ErrInvalid)
	// negative
	_, err = e.s.PatchMilestone(e.ctx, m.ID, MilestonePatch{StartAt: mtI64(-1)})
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.PatchMilestone(e.ctx, m.ID, MilestonePatch{TargetAt: mtI64(-1)})
	assert.ErrorIs(t, err, ErrInvalid)
	// invalid dates with a valid name write nothing
	_, err = e.s.PatchMilestone(e.ctx, m.ID, MilestonePatch{Name: mtStr("renamed"), TargetAt: mtI64(1)})
	assert.ErrorIs(t, err, ErrInvalid)
	got, err := e.s.GetMilestone(e.ctx, m.ID)
	require.NoError(t, err)
	assert.Equal(t, m, got, "rejected patches leave the row unchanged")

	// target equal to stored start is allowed
	time.Sleep(2 * time.Millisecond)
	p, err := e.s.PatchMilestone(e.ctx, m.ID, MilestonePatch{TargetAt: mtI64(100)})
	require.NoError(t, err)
	assert.Equal(t, int64(100), p.StartAt)
	assert.Equal(t, int64(100), p.TargetAt)
	assert.Greater(t, p.UpdateAt, m.UpdateAt)

	// clearing start lets target go anywhere >= 0
	p, err = e.s.PatchMilestone(e.ctx, m.ID, MilestonePatch{StartAt: mtI64(0)})
	require.NoError(t, err)
	assert.Zero(t, p.StartAt)
	p, err = e.s.PatchMilestone(e.ctx, m.ID, MilestonePatch{TargetAt: mtI64(1)})
	require.NoError(t, err)
	assert.Equal(t, int64(1), p.TargetAt)
	// clearing target lets start go anywhere >= 0
	p, err = e.s.PatchMilestone(e.ctx, m.ID, MilestonePatch{TargetAt: mtI64(0), StartAt: mtI64(math.MaxInt64)})
	require.NoError(t, err)
	assert.Equal(t, int64(math.MaxInt64), p.StartAt)
	assert.Zero(t, p.TargetAt)
	got, err = e.s.GetMilestone(e.ctx, m.ID)
	require.NoError(t, err)
	assert.Equal(t, p, got)
}

// ---- no-op patches ----

func TestMtNoopPatchesKeepUpdateAt(t *testing.T) {
	e := newIssueEnv(t, "MTO")
	l := &Label{TeamID: e.team, Name: "Bug", Color: "#aabbcc", CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateLabel(e.ctx, l))
	m := mtMilestone(t, e, e.p.ID, "v1", 10, 20)
	c := mtComponent(t, e, e.p.ID, "API")
	time.Sleep(2 * time.Millisecond)

	for _, p := range []LabelPatch{{}, {Name: mtStr("Bug")}, {Name: mtStr("  Bug\t")}, {Color: mtStr("#AABBCC")}, {Name: mtStr(" Bug "), Color: mtStr("#aabbcc")}} {
		got, err := e.s.PatchLabel(e.ctx, l.ID, p)
		require.NoError(t, err)
		assert.Equal(t, l, got)
	}
	for _, p := range []MilestonePatch{{}, {Name: mtStr(" v1 ")}, {StartAt: mtI64(10)}, {TargetAt: mtI64(20)}, {Name: mtStr("v1"), StartAt: mtI64(10), TargetAt: mtI64(20)}} {
		got, err := e.s.PatchMilestone(e.ctx, m.ID, p)
		require.NoError(t, err)
		assert.Equal(t, m, got)
	}
	for _, p := range []ComponentPatch{{}, {Name: mtStr("API")}, {Name: mtStr("\nAPI ")}} {
		got, err := e.s.PatchComponent(e.ctx, c.ID, p)
		require.NoError(t, err)
		assert.Equal(t, c, got)
	}
	gl, _ := e.s.GetLabel(e.ctx, l.ID)
	gm, _ := e.s.GetMilestone(e.ctx, m.ID)
	gc, _ := e.s.GetComponent(e.ctx, c.ID)
	assert.Equal(t, l.UpdateAt, gl.UpdateAt)
	assert.Equal(t, m.UpdateAt, gm.UpdateAt)
	assert.Equal(t, c.UpdateAt, gc.UpdateAt)
}

// ---- patch rename scoping ----

func TestMtPatchRenameScoping(t *testing.T) {
	e := newIssueEnv(t, "MTR")
	other := e.project(t, "MTRB")
	otherTeam := &Label{TeamID: model.NewId(), Name: "Shared", Color: "#000000", CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateLabel(e.ctx, otherTeam))

	// labels
	a, b := mtLabel(t, e, "Bug"), mtLabel(t, e, "Other")
	time.Sleep(2 * time.Millisecond)
	p, err := e.s.PatchLabel(e.ctx, a.ID, LabelPatch{Name: mtStr("bUG")})
	require.NoError(t, err, "case variant of itself")
	assert.Equal(t, "bUG", p.Name)
	assert.Greater(t, p.UpdateAt, a.UpdateAt, "case-only rename is a real change")
	_, err = e.s.PatchLabel(e.ctx, b.ID, LabelPatch{Name: mtStr(" BUG ")})
	assert.ErrorIs(t, err, ErrConflict)
	_, err = e.s.PatchLabel(e.ctx, b.ID, LabelPatch{Name: mtStr("BUG"), Color: mtStr("#123456")})
	assert.ErrorIs(t, err, ErrConflict)
	gb, err := e.s.GetLabel(e.ctx, b.ID)
	require.NoError(t, err)
	assert.Equal(t, b, gb, "conflicting patch writes nothing, not even the color")
	_, err = e.s.PatchLabel(e.ctx, b.ID, LabelPatch{Name: mtStr("shared")})
	require.NoError(t, err, "name used by another team")

	// milestones
	m1, m2 := mtMilestone(t, e, e.p.ID, "v1", 0, 0), mtMilestone(t, e, e.p.ID, "v2", 0, 0)
	mtMilestone(t, e, other.ID, "v9", 0, 0)
	_, err = e.s.PatchMilestone(e.ctx, m1.ID, MilestonePatch{Name: mtStr("V1")})
	require.NoError(t, err)
	_, err = e.s.PatchMilestone(e.ctx, m2.ID, MilestonePatch{Name: mtStr("v1")})
	assert.ErrorIs(t, err, ErrConflict)
	_, err = e.s.PatchMilestone(e.ctx, m2.ID, MilestonePatch{Name: mtStr("V9")})
	require.NoError(t, err, "name used in another project")

	// components
	c1, c2 := mtComponent(t, e, e.p.ID, "api"), mtComponent(t, e, e.p.ID, "web")
	mtComponent(t, e, other.ID, "db")
	_, err = e.s.PatchComponent(e.ctx, c1.ID, ComponentPatch{Name: mtStr("API")})
	require.NoError(t, err)
	_, err = e.s.PatchComponent(e.ctx, c2.ID, ComponentPatch{Name: mtStr("Api")})
	assert.ErrorIs(t, err, ErrConflict)
	_, err = e.s.PatchComponent(e.ctx, c2.ID, ComponentPatch{Name: mtStr("DB")})
	require.NoError(t, err, "name used in another project")
}

// ---- concurrency ----

func TestMtConcurrentCreateSameName(t *testing.T) {
	e := newIssueEnv(t, "MTK")
	const n = 8
	run := func(what string, create func(k int) error) {
		errs := make([]error, n)
		var wg sync.WaitGroup
		start := make(chan struct{})
		for k := 0; k < n; k++ {
			wg.Add(1)
			go func(k int) {
				defer wg.Done()
				<-start
				errs[k] = create(k)
			}(k)
		}
		mtWithin(t, 5*time.Second, func() { close(start); wg.Wait() })
		wins := 0
		for _, err := range errs {
			if err == nil {
				wins++
				continue
			}
			assert.ErrorIs(t, err, ErrConflict, "%s: loser must get ErrConflict, got %v", what, err)
		}
		assert.Equal(t, 1, wins, what)
	}
	run("label", func(k int) error {
		name := "Dup"
		if k%2 == 1 {
			name = " dUP "
		}
		return e.s.CreateLabel(e.ctx, &Label{TeamID: e.team, Name: name, Color: "#000000", CreatedBy: model.NewId()})
	})
	run("milestone", func(int) error {
		return e.s.CreateMilestone(e.ctx, &Milestone{ProjectID: e.p.ID, Name: "Dup", CreatedBy: model.NewId()})
	})
	run("component", func(int) error {
		return e.s.CreateComponent(e.ctx, &Component{ProjectID: e.p.ID, Name: "Dup", CreatedBy: model.NewId()})
	})
	assert.Equal(t, 1, countRows(t, e.s, "wb_labels"))
	assert.Equal(t, 1, countRows(t, e.s, "wb_milestones"))
	assert.Equal(t, 1, countRows(t, e.s, "wb_components"))
}

func TestMtConcurrentRenameToSameName(t *testing.T) {
	e := newIssueEnv(t, "MTJ")
	a, b := mtLabel(t, e, "a"), mtLabel(t, e, "b")
	errs := make([]error, 2)
	var wg sync.WaitGroup
	for k, id := range []string{a.ID, b.ID} {
		wg.Add(1)
		go func(k int, id string) {
			defer wg.Done()
			_, errs[k] = e.s.PatchLabel(e.ctx, id, LabelPatch{Name: mtStr("target")})
		}(k, id)
	}
	mtWithin(t, 5*time.Second, wg.Wait)
	wins := 0
	for _, err := range errs {
		if err == nil {
			wins++
		} else {
			assert.ErrorIs(t, err, ErrConflict)
		}
	}
	assert.Equal(t, 1, wins)
}

func TestMtConcurrentDeleteAndPatchLabel(t *testing.T) {
	e := newIssueEnv(t, "MTL")
	issues := []string{rawIssue(t, e, "a", "", ""), rawIssue(t, e, "b", "", "")}
	for round := 0; round < 10; round++ {
		l := mtLabel(t, e, "race")
		for _, i := range issues {
			_, err := e.s.db.Exec(`INSERT INTO wb_issue_labels (issue_id, label_id) VALUES ($1,$2)`, i, l.ID)
			require.NoError(t, err)
		}
		var patchErr, delErr error
		var ids []string
		var wg sync.WaitGroup
		start := make(chan struct{})
		wg.Add(2)
		go func() {
			defer wg.Done()
			<-start
			_, patchErr = e.s.PatchLabel(e.ctx, l.ID, LabelPatch{Name: mtStr("renamed"), Color: mtStr("#ffffff")})
		}()
		go func() {
			defer wg.Done()
			<-start
			ids, delErr = e.s.DeleteLabel(e.ctx, l.ID)
		}()
		mtWithin(t, 5*time.Second, func() { close(start); wg.Wait() })
		require.NoError(t, delErr, "round %d", round)
		assert.ElementsMatch(t, issues, ids, "round %d", round)
		if patchErr != nil {
			assert.ErrorIs(t, patchErr, ErrNotFound, "round %d", round)
		}
		_, err := e.s.GetLabel(e.ctx, l.ID)
		assert.ErrorIs(t, err, ErrNotFound)
		assert.Equal(t, 0, countRows(t, e.s, "wb_issue_labels"))
	}
}

func TestMtConcurrentDoubleDelete(t *testing.T) {
	e := newIssueEnv(t, "MTQ")
	for _, del := range []func() (string, func(string) ([]string, error)){
		func() (string, func(string) ([]string, error)) {
			return mtLabel(t, e, "x").ID, func(id string) ([]string, error) { return e.s.DeleteLabel(e.ctx, id) }
		},
		func() (string, func(string) ([]string, error)) {
			return mtMilestone(t, e, e.p.ID, "x", 0, 0).ID, func(id string) ([]string, error) { return e.s.DeleteMilestone(e.ctx, id) }
		},
		func() (string, func(string) ([]string, error)) {
			return mtComponent(t, e, e.p.ID, "x").ID, func(id string) ([]string, error) { return e.s.DeleteComponent(e.ctx, id) }
		},
	} {
		id, fn := del()
		errs := make([]error, 2)
		var wg sync.WaitGroup
		for k := 0; k < 2; k++ {
			wg.Add(1)
			go func(k int) { defer wg.Done(); _, errs[k] = fn(id) }(k)
		}
		mtWithin(t, 5*time.Second, wg.Wait)
		okN := 0
		for _, err := range errs {
			if err == nil {
				okN++
			} else {
				assert.ErrorIs(t, err, ErrNotFound)
			}
		}
		assert.Equal(t, 1, okN)
	}
}

func TestMtDeleteLabelOnHundredIssues(t *testing.T) {
	e := newIssueEnv(t, "MTH")
	l := mtLabel(t, e, "big")
	want := make([]string, 0, 100)
	for k := 0; k < 100; k++ {
		id := rawIssue(t, e, "i", "", "")
		_, err := e.s.db.Exec(`INSERT INTO wb_issue_labels (issue_id, label_id) VALUES ($1,$2)`, id, l.ID)
		require.NoError(t, err)
		want = append(want, id)
	}
	var ids []string
	var err error
	mtWithin(t, 5*time.Second, func() { ids, err = e.s.DeleteLabel(e.ctx, l.ID) })
	require.NoError(t, err)
	assert.Len(t, ids, 100)
	assert.ElementsMatch(t, want, ids)
	var stale int
	require.NoError(t, e.s.db.QueryRow(`SELECT COUNT(*) FROM wb_issues WHERE update_at <= 1`).Scan(&stale))
	assert.Zero(t, stale, "every linked issue is bumped")
	assert.Equal(t, 0, countRows(t, e.s, "wb_issue_labels"))
	assert.Equal(t, 0, countRows(t, e.s, "wb_labels"))
}

// ---- delete ----

func TestMtDeleteReturnsNonNilEmpty(t *testing.T) {
	e := newIssueEnv(t, "MTZ")
	rawIssue(t, e, "unrelated", "", "")
	ids, err := e.s.DeleteLabel(e.ctx, mtLabel(t, e, "l").ID)
	require.NoError(t, err)
	assert.NotNil(t, ids)
	assert.Empty(t, ids)
	ids, err = e.s.DeleteMilestone(e.ctx, mtMilestone(t, e, e.p.ID, "m", 0, 0).ID)
	require.NoError(t, err)
	assert.NotNil(t, ids)
	assert.Empty(t, ids)
	ids, err = e.s.DeleteComponent(e.ctx, mtComponent(t, e, e.p.ID, "c").ID)
	require.NoError(t, err)
	assert.NotNil(t, ids)
	assert.Empty(t, ids)
}

func TestMtDeleteTwiceNotFound(t *testing.T) {
	e := newIssueEnv(t, "MTY")
	l, m, c := mtLabel(t, e, "l"), mtMilestone(t, e, e.p.ID, "m", 0, 0), mtComponent(t, e, e.p.ID, "c")
	_, err := e.s.DeleteLabel(e.ctx, l.ID)
	require.NoError(t, err)
	_, err = e.s.DeleteLabel(e.ctx, l.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.DeleteMilestone(e.ctx, m.ID)
	require.NoError(t, err)
	_, err = e.s.DeleteMilestone(e.ctx, m.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.DeleteComponent(e.ctx, c.ID)
	require.NoError(t, err)
	_, err = e.s.DeleteComponent(e.ctx, c.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	// a deleted name can be reused
	mtLabel(t, e, "L")
	mtMilestone(t, e, e.p.ID, "M", 0, 0)
	mtComponent(t, e, e.p.ID, "C")
}

// Deleting a milestone/component should only clear issues of its own project.
// Cross-project references are impossible once H4.2 validates ids, but the
// UPDATE's WHERE clause should still be scoped.
func TestMtDeleteScopedToOwnProject(t *testing.T) {
	e := newIssueEnv(t, "MTS")
	m := mtMilestone(t, e, e.p.ID, "m", 0, 0)
	c := mtComponent(t, e, e.p.ID, "c")
	mine := rawIssue(t, e, "mine", m.ID, c.ID)

	other := e.project(t, "MTSB")
	otherSts := e.statuses(t, other)
	foreign := &Issue{ProjectID: other.ID, Title: "foreign", StatusID: otherSts[0].ID, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, foreign))
	_, err := e.s.db.Exec(`UPDATE wb_issues SET milestone_id=$2, component_id=$3, update_at=1 WHERE id=$1`, foreign.ID, m.ID, c.ID)
	require.NoError(t, err)

	ids, err := e.s.DeleteMilestone(e.ctx, m.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{mine}, ids, "FINDING if fails: DeleteMilestone clears issues in other projects (WHERE has no project_id)")
	ids, err = e.s.DeleteComponent(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{mine}, ids, "FINDING if fails: DeleteComponent clears issues in other projects (WHERE has no project_id)")

	var ms, cs string
	require.NoError(t, e.s.db.QueryRow(`SELECT milestone_id, component_id FROM wb_issues WHERE id=$1`, foreign.ID).Scan(&ms, &cs))
	assert.Equal(t, m.ID, ms, "foreign issue milestone untouched")
	assert.Equal(t, c.ID, cs, "foreign issue component untouched")
	assert.Equal(t, int64(1), issueUpdateAt(t, e, foreign.ID))
}

// ---- scoping and soft deletes ----

func TestMtListScopes(t *testing.T) {
	e := newIssueEnv(t, "MTV")
	for _, team := range []string{model.NewId(), "", "nope"} {
		got, err := e.s.ListLabels(e.ctx, team)
		require.NoError(t, err)
		assert.NotNil(t, got)
		assert.Empty(t, got)
	}
	for _, pid := range []string{model.NewId(), ""} {
		ms, err := e.s.ListMilestones(e.ctx, pid)
		require.NoError(t, err)
		assert.NotNil(t, ms)
		assert.Empty(t, ms)
		cs, err := e.s.ListComponents(e.ctx, pid)
		require.NoError(t, err)
		assert.NotNil(t, cs)
		assert.Empty(t, cs)
	}
	// a project with no metadata also returns non-nil empty lists
	ms, err := e.s.ListMilestones(e.ctx, e.p.ID)
	require.NoError(t, err)
	assert.NotNil(t, ms)
	cs, err := e.s.ListComponents(e.ctx, e.p.ID)
	require.NoError(t, err)
	assert.NotNil(t, cs)
}

func TestMtSoftDeletedProject(t *testing.T) {
	e := newIssueEnv(t, "MTG")
	other := e.project(t, "MTGB")
	mtMilestone(t, e, other.ID, "kept", 0, 0)
	mtComponent(t, e, other.ID, "kept")
	require.NoError(t, e.s.DeleteProject(e.ctx, other.ID))

	assert.ErrorIs(t, e.s.CreateMilestone(e.ctx, &Milestone{ProjectID: other.ID, Name: "new", CreatedBy: model.NewId()}), ErrNotFound)
	assert.ErrorIs(t, e.s.CreateComponent(e.ctx, &Component{ProjectID: other.ID, Name: "new", CreatedBy: model.NewId()}), ErrNotFound)
	// ErrNotFound wins over a would-be conflict
	assert.ErrorIs(t, e.s.CreateMilestone(e.ctx, &Milestone{ProjectID: other.ID, Name: "KEPT", CreatedBy: model.NewId()}), ErrNotFound)

	ms, err := e.s.ListMilestones(e.ctx, other.ID)
	require.NoError(t, err)
	cs, err := e.s.ListComponents(e.ctx, other.ID)
	require.NoError(t, err)
	t.Logf("FINDING: soft-deleted project still lists %d milestone(s) and %d component(s); store does not filter on project delete_at", len(ms), len(cs))
	assert.Len(t, ms, 1)
	assert.Len(t, cs, 1)
}

// ---- ordering ----

func TestMtListOrdering(t *testing.T) {
	e := newIssueEnv(t, "MTA")
	for _, n := range []string{"b", "A", "C", "a2"} {
		mtLabel(t, e, n)
	}
	ls, err := e.s.ListLabels(e.ctx, e.team)
	require.NoError(t, err)
	var ln []string
	for _, l := range ls {
		ln = append(ln, l.Name)
	}
	assert.Equal(t, []string{"A", "a2", "b", "C"}, ln)

	mtMilestone(t, e, e.p.ID, "b", 0, 10)
	mtMilestone(t, e, e.p.ID, "A", 5, 10)
	mtMilestone(t, e, e.p.ID, "c", 0, 5)
	mtMilestone(t, e, e.p.ID, "Z", 0, 0)
	mtMilestone(t, e, e.p.ID, "a0", 99, 0)
	mtMilestone(t, e, e.p.ID, "big", 0, math.MaxInt64)
	ms, err := e.s.ListMilestones(e.ctx, e.p.ID)
	require.NoError(t, err)
	var mn []string
	for _, m := range ms {
		mn = append(mn, m.Name)
	}
	assert.Equal(t, []string{"c", "A", "b", "big", "a0", "Z"}, mn)

	for _, n := range []string{"web", "API", "db", "Cli"} {
		mtComponent(t, e, e.p.ID, n)
	}
	cs, err := e.s.ListComponents(e.ctx, e.p.ID)
	require.NoError(t, err)
	var cn []string
	for _, c := range cs {
		cn = append(cn, c.Name)
	}
	assert.Equal(t, []string{"API", "Cli", "db", "web"}, cn)
}

// ---- SQL injection ----

func TestMtSQLInjectionStoredLiterally(t *testing.T) {
	e := newIssueEnv(t, "MTB")
	evil := "'; DROP TABLE wb_labels; --"
	l := mtLabel(t, e, evil)
	got, err := e.s.GetLabel(e.ctx, l.ID)
	require.NoError(t, err)
	assert.Equal(t, evil, got.Name)
	m := mtMilestone(t, e, e.p.ID, `x'); DELETE FROM wb_milestones; --`, 0, 0)
	c := mtComponent(t, e, e.p.ID, `" OR 1=1 --`)
	_, err = e.s.PatchLabel(e.ctx, l.ID, LabelPatch{Name: mtStr(`'||(SELECT 1)||'`)})
	require.NoError(t, err)
	assert.Equal(t, 1, countRows(t, e.s, "wb_labels"))
	gm, err := e.s.GetMilestone(e.ctx, m.ID)
	require.NoError(t, err)
	assert.Equal(t, m.Name, gm.Name)
	gc, err := e.s.GetComponent(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, c.Name, gc.Name)
	gl, err := e.s.GetLabel(e.ctx, l.ID)
	require.NoError(t, err)
	assert.Equal(t, `'||(SELECT 1)||'`, gl.Name)
}

// ---- migration ----

func TestMtMigration000003OnExistingData(t *testing.T) {
	ctx := context.Background()
	db := newTestDB(t)
	old := map[string]string{}
	for _, fn := range []string{"000001_tracker.up.sql", "000002_inbox.up.sql"} {
		b, err := fs.ReadFile(migrationFiles, "migrations/"+fn)
		require.NoError(t, err)
		old[fn] = string(b)
	}
	require.NoError(t, migrate(ctx, db, fsOf(old)))
	s := &Store{db: db}
	assert.Equal(t, []int64{1, 2}, versions(t, s))

	p := newProject(model.NewId(), "MIG")
	require.NoError(t, s.CreateProject(ctx, p))
	sts, err := s.ListStatuses(ctx, p.ID)
	require.NoError(t, err)
	issueID := model.NewId()
	_, err = db.Exec(`INSERT INTO wb_issues (id, project_id, number, title, status_id, created_by, create_at, update_at) VALUES ($1,$2,1,'old',$3,$4,7,7)`,
		issueID, p.ID, sts[0].ID, model.NewId())
	require.NoError(t, err)

	require.NoError(t, s.Migrate(ctx))
	assert.Equal(t, []int64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20}, versions(t, s))
	var ms, cs, title string
	var upd int64
	require.NoError(t, db.QueryRow(`SELECT milestone_id, component_id, title, update_at FROM wb_issues WHERE id=$1`, issueID).Scan(&ms, &cs, &title, &upd))
	assert.Equal(t, "", ms)
	assert.Equal(t, "", cs)
	assert.Equal(t, "old", title)
	assert.Equal(t, int64(7), upd, "migration does not touch existing rows' update_at")

	// the pre-existing project accepts new metadata
	require.NoError(t, s.CreateMilestone(ctx, &Milestone{ProjectID: p.ID, Name: "m", CreatedBy: model.NewId()}))
}

func TestMtMigrationCheckConstraint(t *testing.T) {
	e := newIssueEnv(t, "MTM")
	ins := func(start, target int64) error {
		_, err := e.s.db.Exec(`INSERT INTO wb_milestones (id, project_id, name, start_at, target_at, created_by, create_at, update_at) VALUES ($1,$2,$3,$4,$5,$6,1,1)`,
			model.NewId(), e.p.ID, model.NewId(), start, target, model.NewId())
		return err
	}
	err := ins(10, 5)
	var pqErr *pq.Error
	require.True(t, errors.As(err, &pqErr), "want pq error, got %v", err)
	assert.Equal(t, pq.ErrorCode("23514"), pqErr.Code)
	assert.NoError(t, ins(10, 10))
	assert.NoError(t, ins(10, 0))
	assert.NoError(t, ins(0, 5))
	// the DB forbids negative dates too
	err = ins(-1, 0)
	require.True(t, errors.As(err, &pqErr), "want pq error, got %v", err)
	assert.Equal(t, pq.ErrorCode("23514"), pqErr.Code)

	// raw UPDATE inverting dates is rejected too
	m := mtMilestone(t, e, e.p.ID, "chk", 1, 2)
	_, err = e.s.db.Exec(`UPDATE wb_milestones SET start_at=3 WHERE id=$1`, m.ID)
	require.True(t, errors.As(err, &pqErr))
	assert.Equal(t, pq.ErrorCode("23514"), pqErr.Code)

	// label FK cascade and issue FK on wb_issue_labels
	_, err = e.s.db.Exec(`INSERT INTO wb_issue_labels (issue_id, label_id) VALUES ($1,$2)`, model.NewId(), model.NewId())
	require.True(t, errors.As(err, &pqErr))
	assert.Equal(t, pq.ErrorCode("23503"), pqErr.Code)
}
