package store

import (
	"encoding/json"
	"sort"
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Suite names: trimmed, 1..128 runes; 4-byte runes count once.
func TestQAEdgeSuiteNameBounds(t *testing.T) {
	e := newIssueEnv(t, "QEA")

	one := e.suite(t, "x")
	assert.Equal(t, "x", one.Name)
	emoji := strings.Repeat("😀", 128)
	maxSuite := e.suite(t, emoji)
	assert.Equal(t, emoji, maxSuite.Name)
	padded := e.suite(t, " \t\n"+strings.Repeat("a", 128)+"\n\t ")
	assert.Equal(t, strings.Repeat("a", 128), padded.Name)

	for _, name := range []string{"\t\n ", strings.Repeat("😀", 129), strings.Repeat("a", 129)} {
		s := &TestSuite{ProjectID: e.p.ID, Name: name}
		assert.ErrorIs(t, e.s.CreateTestSuite(e.ctx, s), ErrInvalid, "%q", name)
		assert.Empty(t, s.ID)
		_, err := e.s.RenameTestSuite(e.ctx, one.ID, name)
		assert.ErrorIs(t, err, ErrInvalid, "%q", name)
	}
	got, err := e.s.GetTestSuite(e.ctx, one.ID)
	require.NoError(t, err)
	assert.Equal(t, "x", got.Name)
	assert.Equal(t, 3, countRows(t, e.s, "wb_test_suites"))

	// Bad input wins over a missing project.
	assert.ErrorIs(t, e.s.CreateTestSuite(e.ctx, &TestSuite{ProjectID: model.NewId(), Name: ""}), ErrInvalid)

	renamed, err := e.s.RenameTestSuite(e.ctx, one.ID, "  "+emoji+"  ")
	require.NoError(t, err)
	assert.Equal(t, emoji, renamed.Name)
}

// Case title 1..256 runes, steps 0..4000 runes, created_by required.
func TestQAEdgeCaseTitleStepsBounds(t *testing.T) {
	e := newIssueEnv(t, "QEB")
	s := e.suite(t, "s")

	title := strings.Repeat("😀", 256)
	steps := strings.Repeat("😀", 4000)
	c := &TestCase{SuiteID: s.ID, Title: "  " + title + "  ", Steps: "\n" + steps + "\n", CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateTestCase(e.ctx, c))
	assert.Equal(t, title, c.Title)
	assert.Equal(t, steps, c.Steps)

	blank := &TestCase{SuiteID: s.ID, Title: "t", Steps: " \n\t ", CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateTestCase(e.ctx, blank))
	assert.Equal(t, "", blank.Steps)
	got, err := e.s.GetTestCase(e.ctx, blank.ID)
	require.NoError(t, err)
	assert.Equal(t, "", got.Steps)

	bad := []*TestCase{
		{SuiteID: s.ID, Title: strings.Repeat("😀", 257), CreatedBy: "u"},
		{SuiteID: s.ID, Title: "t", Steps: strings.Repeat("😀", 4001), CreatedBy: "u"},
		{SuiteID: s.ID, Title: "\t", CreatedBy: "u"},
		{SuiteID: s.ID, Title: "t", CreatedBy: ""},
		{SuiteID: model.NewId(), Title: "", CreatedBy: "u"},
	}
	for i, b := range bad {
		assert.ErrorIs(t, e.s.CreateTestCase(e.ctx, b), ErrInvalid, "case %d", i)
		assert.Empty(t, b.ID, "case %d", i)
	}
	assert.Equal(t, 2, countRows(t, e.s, "wb_test_cases"))

	over := strings.Repeat("😀", 257)
	_, err = e.s.PatchTestCase(e.ctx, c.ID, TestCasePatch{Title: &over})
	assert.ErrorIs(t, err, ErrInvalid)
	ok := strings.Repeat("ß", 256)
	patched, err := e.s.PatchTestCase(e.ctx, c.ID, TestCasePatch{Title: &ok})
	require.NoError(t, err)
	assert.Equal(t, ok, patched.Title)
}

// ListTests orders by COLLATE "C" (byte order: upper before lower, then id).
func TestQAEdgeListCollationC(t *testing.T) {
	e := newIssueEnv(t, "QEC")
	names := []string{"b", "B", "a", "A", "_", "é", "Z"}
	byName := map[string]*TestSuite{}
	for _, n := range names {
		byName[n] = e.suite(t, n)
	}
	dupA, dupB := e.suite(t, "dup"), e.suite(t, "dup")
	dups := []*TestSuite{dupA, dupB}
	sort.Slice(dups, func(i, j int) bool { return dups[i].ID < dups[j].ID })

	suites, _, _, err := e.s.ListTests(e.ctx, e.p.ID)
	require.NoError(t, err)
	var got []string
	for _, s := range suites {
		got = append(got, s.Name)
	}
	assert.Equal(t, []string{"A", "B", "Z", "_", "a", "b", "dup", "dup", "é"}, got)
	assert.Equal(t, dups[0].ID, suites[6].ID)
	assert.Equal(t, dups[1].ID, suites[7].ID)

	host := byName["a"]
	for _, n := range names {
		e.testCase(t, host.ID, n)
	}
	t1, t2 := e.testCase(t, host.ID, "same"), e.testCase(t, host.ID, "same")
	tied := []*TestCase{t1, t2}
	sort.Slice(tied, func(i, j int) bool { return tied[i].ID < tied[j].ID })

	_, cases, truncated, err := e.s.ListTests(e.ctx, e.p.ID)
	require.NoError(t, err)
	assert.False(t, truncated)
	got = nil
	for _, c := range cases {
		got = append(got, c.Title)
	}
	assert.Equal(t, []string{"A", "B", "Z", "_", "a", "b", "same", "same", "é"}, got)
	assert.Equal(t, tied[0].ID, cases[6].ID)
	assert.Equal(t, tied[1].ID, cases[7].ID)
}

// Empty or unknown project: JSON arrays, not null; other projects stay out.
func TestQAEdgeListEmptyAndIsolation(t *testing.T) {
	e := newIssueEnv(t, "QED")
	other := e.project(t, "QEE")
	os := &TestSuite{ProjectID: other.ID, Name: "other"}
	require.NoError(t, e.s.CreateTestSuite(e.ctx, os))
	e.testCase(t, os.ID, "other case")

	for _, pid := range []string{e.p.ID, model.NewId(), ""} {
		suites, cases, truncated, err := e.s.ListTests(e.ctx, pid)
		require.NoError(t, err)
		assert.False(t, truncated)
		b, err := json.Marshal(map[string]any{"suites": suites, "cases": cases})
		require.NoError(t, err)
		assert.JSONEq(t, `{"suites":[],"cases":[]}`, string(b), "%q", pid)
	}

	suites, cases, _, err := e.s.ListTests(e.ctx, other.ID)
	require.NoError(t, err)
	require.Len(t, suites, 1)
	require.Len(t, cases, 1)
	b, err := json.Marshal(cases[0])
	require.NoError(t, err)
	for _, key := range []string{`"id"`, `"suite_id"`, `"project_id"`, `"title"`, `"steps"`, `"created_by"`, `"create_at"`, `"update_at"`} {
		assert.Contains(t, string(b), key)
	}
}

// Truncation keeps the first 2000 in order; 1999 and 2000 are not truncated.
func TestQAEdgeTruncationKeepsFirst(t *testing.T) {
	e := newIssueEnv(t, "QEF")
	s := e.suite(t, "s")
	_, err := e.s.db.Exec(`INSERT INTO wb_test_cases (id, suite_id, project_id, title, created_by, create_at, update_at)
		SELECT 'c' || lpad(n::text, 25, '0'), $1, $2, 'm', 'u', 1, 1 FROM generate_series(1, 1999) n`, s.ID, e.p.ID)
	require.NoError(t, err)
	_, cases, truncated, err := e.s.ListTests(e.ctx, e.p.ID)
	require.NoError(t, err)
	assert.Len(t, cases, 1999)
	assert.False(t, truncated)

	first := e.testCase(t, s.ID, "A")
	_, cases, truncated, err = e.s.ListTests(e.ctx, e.p.ID)
	require.NoError(t, err)
	assert.Len(t, cases, 2000)
	assert.False(t, truncated)

	e.testCase(t, s.ID, "z")
	_, cases, truncated, err = e.s.ListTests(e.ctx, e.p.ID)
	require.NoError(t, err)
	require.Len(t, cases, 2000)
	assert.True(t, truncated)
	assert.Equal(t, first.ID, cases[0].ID)
	assert.Equal(t, "c"+strings.Repeat("0", 21)+"1999", cases[1999].ID)

	// Another project's cases do not count toward the limit.
	other := e.project(t, "QEG")
	os := &TestSuite{ProjectID: other.ID, Name: "o"}
	require.NoError(t, e.s.CreateTestSuite(e.ctx, os))
	_, cases, truncated, err = e.s.ListTests(e.ctx, other.ID)
	require.NoError(t, err)
	assert.Empty(t, cases)
	assert.False(t, truncated)
}

// Delete suite cascades only its own cases; deleting twice is ErrNotFound.
func TestQAEdgeDeleteSuiteCascade(t *testing.T) {
	e := newIssueEnv(t, "QEH")
	gone, kept := e.suite(t, "gone"), e.suite(t, "kept")
	g1, g2 := e.testCase(t, gone.ID, "g1"), e.testCase(t, gone.ID, "g2")
	k := e.testCase(t, kept.ID, "k")

	require.NoError(t, e.s.DeleteTestSuite(e.ctx, gone.ID))
	for _, id := range []string{g1.ID, g2.ID} {
		_, err := e.s.GetTestCase(e.ctx, id)
		assert.ErrorIs(t, err, ErrNotFound)
	}
	_, err := e.s.GetTestSuite(e.ctx, gone.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, e.s.DeleteTestSuite(e.ctx, gone.ID), ErrNotFound)
	assert.ErrorIs(t, e.s.CreateTestCase(e.ctx, &TestCase{SuiteID: gone.ID, Title: "t", CreatedBy: "u"}), ErrNotFound)
	_, err = e.s.RenameTestSuite(e.ctx, gone.ID, "n")
	assert.ErrorIs(t, err, ErrNotFound)

	suites, cases, _, err := e.s.ListTests(e.ctx, e.p.ID)
	require.NoError(t, err)
	assert.Equal(t, []*TestSuite{kept}, suites)
	assert.Equal(t, []*TestCase{k}, cases)

	require.NoError(t, e.s.DeleteTestCase(e.ctx, k.ID))
	assert.ErrorIs(t, e.s.DeleteTestCase(e.ctx, k.ID), ErrNotFound)
	_, err = e.s.GetTestSuite(e.ctx, kept.ID)
	require.NoError(t, err, "deleting a case keeps its suite")
}

// Case ProjectID comes from the suite, never from the input.
func TestQAEdgeCaseProjectFromSuite(t *testing.T) {
	e := newIssueEnv(t, "QEI")
	other := e.project(t, "QEJ")
	os := &TestSuite{ProjectID: other.ID, Name: "o"}
	require.NoError(t, e.s.CreateTestSuite(e.ctx, os))
	assert.Equal(t, other.ID, os.ProjectID)

	for _, claimed := range []string{e.p.ID, model.NewId(), ""} {
		c := &TestCase{SuiteID: os.ID, ProjectID: claimed, Title: "t", CreatedBy: "u"}
		require.NoError(t, e.s.CreateTestCase(e.ctx, c))
		assert.Equal(t, other.ID, c.ProjectID)
		got, err := e.s.GetTestCase(e.ctx, c.ID)
		require.NoError(t, err)
		assert.Equal(t, other.ID, got.ProjectID)
	}
	_, cases, _, err := e.s.ListTests(e.ctx, e.p.ID)
	require.NoError(t, err)
	assert.Empty(t, cases)
}

// Soft-deleted project: no new suites or cases; a live sibling is unaffected.
func TestQAEdgeSoftDeletedProject(t *testing.T) {
	e := newIssueEnv(t, "QEK")
	live := e.project(t, "QEL")
	s := e.suite(t, "s")
	ls := &TestSuite{ProjectID: live.ID, Name: "l"}
	require.NoError(t, e.s.CreateTestSuite(e.ctx, ls))

	require.NoError(t, e.s.DeleteProject(e.ctx, e.p.ID))
	ns := &TestSuite{ProjectID: e.p.ID, Name: "n"}
	assert.ErrorIs(t, e.s.CreateTestSuite(e.ctx, ns), ErrNotFound)
	assert.Empty(t, ns.ID)
	nc := &TestCase{SuiteID: s.ID, Title: "t", CreatedBy: "u"}
	assert.ErrorIs(t, e.s.CreateTestCase(e.ctx, nc), ErrNotFound)
	assert.Empty(t, nc.ID)
	assert.Equal(t, 0, countRowsWhere(t, e.s, "wb_test_cases", "suite_id", s.ID))
	assert.Equal(t, 1, countRowsWhere(t, e.s, "wb_test_suites", "project_id", e.p.ID))

	e.suiteIn(t, live.ID, "l2")
	lc := &TestCase{SuiteID: ls.ID, Title: "t", CreatedBy: "u"}
	require.NoError(t, e.s.CreateTestCase(e.ctx, lc))
	assert.Equal(t, live.ID, lc.ProjectID)

	assert.ErrorIs(t, e.s.CreateTestSuite(e.ctx, &TestSuite{ProjectID: "", Name: "n"}), ErrNotFound)
}

func (e *issueEnv) suiteIn(t *testing.T, projectID, name string) *TestSuite {
	t.Helper()
	s := &TestSuite{ProjectID: projectID, Name: name}
	require.NoError(t, e.s.CreateTestSuite(e.ctx, s))
	return s
}

// Patch: empty patch changes nothing; partial patches keep the other field; a
// rejected patch writes nothing; a real change bumps update_at.
func TestQAEdgePatchCase(t *testing.T) {
	e := newIssueEnv(t, "QEM")
	s := e.suite(t, "s")
	c := &TestCase{SuiteID: s.ID, Title: "t", Steps: "st", CreatedBy: "u"}
	require.NoError(t, e.s.CreateTestCase(e.ctx, c))
	_, err := e.s.db.Exec(`UPDATE wb_test_cases SET update_at = 1, create_at = 1 WHERE id = $1`, c.ID)
	require.NoError(t, err)

	same, err := e.s.PatchTestCase(e.ctx, c.ID, TestCasePatch{})
	require.NoError(t, err)
	assert.Equal(t, int64(1), same.UpdateAt)
	db, err := e.s.GetTestCase(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, int64(1), db.UpdateAt)

	good, bad := "new", strings.Repeat("x", 4001)
	_, err = e.s.PatchTestCase(e.ctx, c.ID, TestCasePatch{Title: &good, Steps: &bad})
	assert.ErrorIs(t, err, ErrInvalid)
	empty := ""
	_, err = e.s.PatchTestCase(e.ctx, c.ID, TestCasePatch{Title: &empty, Steps: &good})
	assert.ErrorIs(t, err, ErrInvalid)
	db, err = e.s.GetTestCase(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, "t", db.Title)
	assert.Equal(t, "st", db.Steps)
	assert.Equal(t, int64(1), db.UpdateAt)

	p1, err := e.s.PatchTestCase(e.ctx, c.ID, TestCasePatch{Title: &good})
	require.NoError(t, err)
	assert.Equal(t, "new", p1.Title)
	assert.Equal(t, "st", p1.Steps)
	assert.Greater(t, p1.UpdateAt, int64(1))
	assert.Equal(t, int64(1), p1.CreateAt)
	assert.Equal(t, "u", p1.CreatedBy)
	assert.Equal(t, s.ID, p1.SuiteID)
	assert.Equal(t, e.p.ID, p1.ProjectID)

	_, err = e.s.db.Exec(`UPDATE wb_test_cases SET update_at = 1 WHERE id = $1`, c.ID)
	require.NoError(t, err)
	steps := "  line1\nline2  "
	p2, err := e.s.PatchTestCase(e.ctx, c.ID, TestCasePatch{Steps: &steps})
	require.NoError(t, err)
	assert.Equal(t, "new", p2.Title)
	assert.Equal(t, "line1\nline2", p2.Steps)
	assert.Greater(t, p2.UpdateAt, int64(1))

	maxSteps := strings.Repeat("😀", 4000)
	p3, err := e.s.PatchTestCase(e.ctx, c.ID, TestCasePatch{Steps: &maxSteps})
	require.NoError(t, err)
	assert.Equal(t, maxSteps, p3.Steps)
}

// Rename bumps update_at; a rejected rename writes nothing.
func TestQAEdgeRenameSuite(t *testing.T) {
	e := newIssueEnv(t, "QEN")
	s := e.suite(t, "s")
	_, err := e.s.db.Exec(`UPDATE wb_test_suites SET update_at = 1, create_at = 1 WHERE id = $1`, s.ID)
	require.NoError(t, err)

	_, err = e.s.RenameTestSuite(e.ctx, s.ID, "   ")
	assert.ErrorIs(t, err, ErrInvalid)
	got, err := e.s.GetTestSuite(e.ctx, s.ID)
	require.NoError(t, err)
	assert.Equal(t, "s", got.Name)
	assert.Equal(t, int64(1), got.UpdateAt)

	r, err := e.s.RenameTestSuite(e.ctx, s.ID, "r")
	require.NoError(t, err)
	assert.Equal(t, "r", r.Name)
	assert.Greater(t, r.UpdateAt, int64(1))
	assert.Equal(t, int64(1), r.CreateAt)
	assert.Equal(t, e.p.ID, r.ProjectID)
}
