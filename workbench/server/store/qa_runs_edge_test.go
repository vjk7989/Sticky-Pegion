package store

import (
	"encoding/json"
	"math"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// qaEdgeRunCreate creates a run in projectID and returns its summary and error.
func (e *issueEnv) qaEdgeRunCreate(projectID, name string, suiteIDs []string) (*TestRunSummary, error) {
	return e.s.CreateTestRun(e.ctx, &TestRun{ProjectID: projectID, Name: name, CreatedBy: model.NewId()}, suiteIDs)
}

// qaEdgeRunBulk inserts n cases titled title into suite s directly.
func (e *issueEnv) qaEdgeRunBulk(t *testing.T, s *TestSuite, n int, title string) {
	t.Helper()
	_, err := e.s.db.Exec(`INSERT INTO wb_test_cases (id, suite_id, project_id, title, created_by, create_at, update_at)
		SELECT substr(md5($1::text || g::text), 1, 26), $1, $2, $4, $3, g, g FROM generate_series(1, $5::int) g`,
		s.ID, s.ProjectID, model.NewId(), title, n)
	require.NoError(t, err)
}

func qaEdgeRunTitles(res []*TestResult) []string {
	out := []string{}
	for _, r := range res {
		out = append(out, r.SuiteName+"/"+r.CaseTitle)
	}
	return out
}

func TestQAEdgeRunNameBounds(t *testing.T) {
	e := newIssueEnv(t, "QEA")
	s := e.qaRunSuite(t, e.p.ID, "suite")
	e.qaRunCase(t, s.ID, "one")

	for name, in := range map[string]string{
		"empty":            "",
		"whitespace only":  " \t\r\n ",
		"129 ascii":        strings.Repeat("a", 129),
		"129 after trim":   "  " + strings.Repeat("a", 129) + "  ",
		"129 multibyte":    strings.Repeat("日", 129),
		"invalid utf-8":    "run\xff",
		"NUL inside":       "a\x00",
		"NUL after spaces": "  \x00  ",
	} {
		_, err := e.qaEdgeRunCreate(e.p.ID, in, nil)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	assert.Equal(t, 0, countRows(t, e.s, "wb_test_runs"), "rejected names insert nothing")
	assert.Equal(t, 0, countRows(t, e.s, "wb_test_results"))

	for in, want := range map[string]string{
		"x":                      "x",
		strings.Repeat("a", 128): strings.Repeat("a", 128),
		"\t " + strings.Repeat("日", 128) + " \n": strings.Repeat("日", 128),
		"\r\n Release  1 \t":                     "Release  1",
	} {
		sum, err := e.qaEdgeRunCreate(e.p.ID, in, nil)
		require.NoError(t, err, "%q", in)
		assert.Equal(t, want, sum.Name)
		got, _, err := e.s.GetTestRun(e.ctx, sum.ID)
		require.NoError(t, err)
		assert.Equal(t, want, got.Name, "stored name is trimmed")
	}
}

func TestQAEdgeRunSuiteSelection(t *testing.T) {
	e := newIssueEnv(t, "QEB")
	a, b, empty := e.qaRunSuite(t, e.p.ID, "a"), e.qaRunSuite(t, e.p.ID, "b"), e.qaRunSuite(t, e.p.ID, "c")
	e.qaRunCase(t, a.ID, "a1")
	e.qaRunCase(t, a.ID, "a2")
	e.qaRunCase(t, b.ID, "b1")
	other := e.project(t, "QEBX")
	foreign := e.qaRunSuite(t, other.ID, "a")
	e.qaRunCase(t, foreign.ID, "f1")
	gone := e.qaRunSuite(t, e.p.ID, "gone")
	e.qaRunCase(t, gone.ID, "g1")
	require.NoError(t, e.s.DeleteTestSuite(e.ctx, gone.ID))

	for name, ids := range map[string][]string{
		"nil":            nil,
		"empty non-nil":  {},
		"all explicitly": {a.ID, b.ID, empty.ID},
	} {
		sum, err := e.qaEdgeRunCreate(e.p.ID, "run", ids)
		require.NoError(t, err, name)
		assert.Equal(t, TestRunCounts{Untested: 3}, sum.Counts, name)
		_, res, err := e.s.GetTestRun(e.ctx, sum.ID)
		require.NoError(t, err)
		assert.Equal(t, []string{"a/a1", "a/a2", "b/b1"}, qaEdgeRunTitles(res), name)
	}

	sum, err := e.qaEdgeRunCreate(e.p.ID, "run", []string{a.ID, empty.ID, a.ID})
	require.NoError(t, err, "an empty suite beside a full one is fine")
	assert.Equal(t, []string{"a/a1", "a/a2"}, qaEdgeRunTitles(e.qaResults(t, sum.ID)))

	runs := countRows(t, e.s, "wb_test_runs")
	results := countRows(t, e.s, "wb_test_results")
	for name, ids := range map[string][]string{
		"only empty suite":        {empty.ID},
		"empty string id":         {""},
		"own and empty string id": {a.ID, ""},
		"foreign only":            {foreign.ID},
		"own and foreign":         {a.ID, b.ID, foreign.ID},
		"foreign repeated":        {foreign.ID, foreign.ID},
		"deleted suite":           {gone.ID},
		"own and deleted suite":   {a.ID, gone.ID},
	} {
		_, err = e.qaEdgeRunCreate(e.p.ID, "run", ids)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	assert.Equal(t, runs, countRows(t, e.s, "wb_test_runs"), "rejected runs roll back")
	assert.Equal(t, results, countRows(t, e.s, "wb_test_results"))

	// The other project's run sees only its own cases.
	sum, err = e.qaEdgeRunCreate(other.ID, "theirs", nil)
	require.NoError(t, err)
	assert.Equal(t, []string{"a/f1"}, qaEdgeRunTitles(e.qaResults(t, sum.ID)))
	_, err = e.qaEdgeRunCreate(other.ID, "theirs", []string{a.ID})
	assert.ErrorIs(t, err, ErrInvalid, "suite of the run project is foreign to the other project")
}

func TestQAEdgeRunCaseLimitAcrossSuites(t *testing.T) {
	e := newIssueEnv(t, "QEC")
	_, err := e.qaEdgeRunCreate(e.p.ID, "run", nil)
	assert.ErrorIs(t, err, ErrInvalid, "project without suites has 0 cases")

	big, small := e.qaRunSuite(t, e.p.ID, "big"), e.qaRunSuite(t, e.p.ID, "small")
	e.qaEdgeRunBulk(t, big, 999, "bulk")
	_, err = e.qaEdgeRunCreate(e.p.ID, "run", []string{small.ID})
	assert.ErrorIs(t, err, ErrInvalid, "selected suite has 0 cases")

	e.qaRunCase(t, small.ID, "one")
	sum, err := e.qaEdgeRunCreate(e.p.ID, "exactly 1000", nil)
	require.NoError(t, err)
	assert.Equal(t, TestRunCounts{Untested: 1000}, sum.Counts)
	got, res, err := e.s.GetTestRun(e.ctx, sum.ID)
	require.NoError(t, err)
	assert.Equal(t, TestRunCounts{Untested: 1000}, got.Counts)
	assert.Len(t, res, 1000)

	e.qaRunCase(t, small.ID, "two")
	runs, results := countRows(t, e.s, "wb_test_runs"), countRows(t, e.s, "wb_test_results")
	for name, ids := range map[string][]string{"all 1001": nil, "both suites 1001": {big.ID, small.ID}} {
		_, err = e.qaEdgeRunCreate(e.p.ID, "run", ids)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	assert.Equal(t, runs, countRows(t, e.s, "wb_test_runs"), "over the limit rolls back")
	assert.Equal(t, results, countRows(t, e.s, "wb_test_results"))

	sum, err = e.qaEdgeRunCreate(e.p.ID, "big only", []string{big.ID})
	require.NoError(t, err, "a selection under the limit is fine though the project has more")
	assert.Equal(t, TestRunCounts{Untested: 999}, sum.Counts)
}

func TestQAEdgeRunDeletedProject(t *testing.T) {
	e := newIssueEnv(t, "QED")
	s := e.qaRunSuite(t, e.p.ID, "suite")
	e.qaRunCase(t, s.ID, "one")
	other := e.project(t, "QEDX")
	os := e.qaRunSuite(t, other.ID, "theirs")
	e.qaRunCase(t, os.ID, "one")
	require.NoError(t, e.s.DeleteProject(e.ctx, other.ID))

	for name, ids := range map[string][]string{
		"all suites":      nil,
		"own suite":       {os.ID},
		"foreign suite":   {s.ID},
		"empty string id": {""},
	} {
		_, err := e.qaEdgeRunCreate(other.ID, "run", ids)
		assert.ErrorIs(t, err, ErrNotFound, name)
	}
	_, err := e.qaEdgeRunCreate("", "run", nil)
	assert.ErrorIs(t, err, ErrNotFound, "empty project id")
	assert.Equal(t, 0, countRows(t, e.s, "wb_test_runs"))
	assert.Equal(t, 0, countRows(t, e.s, "wb_test_results"))

	_, err = e.qaEdgeRunCreate(e.p.ID, "run", nil)
	require.NoError(t, err, "the live project is unaffected")
}

func TestQAEdgeRunSnapshotSurvivesEditsAndSuiteDelete(t *testing.T) {
	e := newIssueEnv(t, "QEE")
	s1, s2 := e.qaRunSuite(t, e.p.ID, "first"), e.qaRunSuite(t, e.p.ID, "second")
	c1 := &TestCase{SuiteID: s1.ID, Title: "login", Steps: "open\n  type password\n", CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateTestCase(e.ctx, c1))
	c2 := &TestCase{SuiteID: s1.ID, Title: "logout", CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateTestCase(e.ctx, c2))
	c3 := e.qaRunCase(t, s2.ID, "search")
	run := e.qaRun(t)
	before := e.qaResults(t, run.ID)
	require.Len(t, before, 3)
	assert.Equal(t, []string{c1.ID, c2.ID, c3.ID}, []string{before[0].CaseID, before[1].CaseID, before[2].CaseID})
	assert.Equal(t, c1.Steps, before[0].Steps)
	assert.Empty(t, before[1].Steps, "empty steps snapshot")

	failed, note := "failed", "broken"
	patched, err := e.s.PatchTestResult(e.ctx, before[0].ID, TestResultPatch{Status: &failed, Note: &note}, model.NewId())
	require.NoError(t, err)
	before[0] = patched

	// Edits to the case and suite after the run do not reach the snapshot.
	title, steps := "renamed", "new steps"
	_, err = e.s.PatchTestCase(e.ctx, c1.ID, TestCasePatch{Title: &title, Steps: &steps})
	require.NoError(t, err)
	_, err = e.s.RenameTestSuite(e.ctx, s1.ID, "zzz")
	require.NoError(t, err)
	e.qaRunCase(t, s1.ID, "added later")
	assert.Equal(t, before, e.qaResults(t, run.ID))

	// Deleting the suite directly cascades its cases; only their case_id goes.
	require.NoError(t, e.s.DeleteTestSuite(e.ctx, s1.ID))
	after := e.qaResults(t, run.ID)
	want := make([]*TestResult, len(before))
	for i, r := range before {
		cp := *r
		if i < 2 {
			cp.CaseID = ""
		}
		want[i] = &cp
	}
	assert.Equal(t, want, after)
	got, err := e.s.GetTestResult(e.ctx, before[0].ID)
	require.NoError(t, err)
	assert.Equal(t, want[0], got)
	sum, _, err := e.s.GetTestRun(e.ctx, run.ID)
	require.NoError(t, err)
	assert.Equal(t, TestRunCounts{Untested: 2, Failed: 1}, sum.Counts, "counts keep orphaned results")

	// A result whose case is gone can still be patched.
	passed := "passed"
	got, err = e.s.PatchTestResult(e.ctx, before[1].ID, TestResultPatch{Status: &passed}, model.NewId())
	require.NoError(t, err)
	assert.Equal(t, "passed", got.Status)
	assert.Empty(t, got.CaseID)
	assert.Equal(t, "logout", got.CaseTitle)

	// A new run only holds the surviving suite.
	assert.Equal(t, []string{"second/search"}, qaEdgeRunTitles(e.qaResults(t, e.qaRun(t).ID)))
}

func TestQAEdgeRunListOrderLimitAndCounts(t *testing.T) {
	e := newIssueEnv(t, "QEF")
	runs, err := e.s.ListTestRuns(e.ctx, model.NewId())
	require.NoError(t, err)
	assert.NotNil(t, runs, "unknown project lists [] not nil")
	assert.Empty(t, runs)

	s := e.qaRunSuite(t, e.p.ID, "suite")
	for _, title := range []string{"a", "b", "c", "d", "e"} {
		e.qaRunCase(t, s.ID, title)
	}
	other := e.project(t, "QEFX")
	os := e.qaRunSuite(t, other.ID, "theirs")
	e.qaRunCase(t, os.ID, "x")
	_, err = e.qaEdgeRunCreate(other.ID, "theirs", nil)
	require.NoError(t, err)

	r1, r2, r3 := e.qaRun(t), e.qaRun(t), e.qaRun(t)
	_, err = e.s.db.Exec(`UPDATE wb_test_runs SET create_at = 50 WHERE project_id = $1`, e.p.ID)
	require.NoError(t, err)
	runs, err = e.s.ListTestRuns(e.ctx, e.p.ID)
	require.NoError(t, err)
	ids := []string{r1.ID, r2.ID, r3.ID}
	slices.Sort(ids)
	require.Len(t, runs, 3, "the other project's run is excluded")
	assert.Equal(t, ids, []string{runs[0].ID, runs[1].ID, runs[2].ID}, "equal create_at ties by id ascending")

	res := e.qaResults(t, r2.ID)
	for i, status := range []string{"passed", "passed", "failed", "blocked", "untested"} {
		_, err = e.s.PatchTestResult(e.ctx, res[i].ID, TestResultPatch{Status: &status}, model.NewId())
		require.NoError(t, err)
	}
	// Back to untested counts as untested again.
	untested := "untested"
	_, err = e.s.PatchTestResult(e.ctx, res[0].ID, TestResultPatch{Status: &untested}, model.NewId())
	require.NoError(t, err)
	want := TestRunCounts{Untested: 2, Passed: 1, Failed: 1, Blocked: 1}
	runs, err = e.s.ListTestRuns(e.ctx, e.p.ID)
	require.NoError(t, err)
	for _, r := range runs {
		if r.ID == r2.ID {
			assert.Equal(t, want, r.Counts)
		} else {
			assert.Equal(t, TestRunCounts{Untested: 5}, r.Counts)
		}
		assert.Equal(t, e.p.ID, r.ProjectID)
	}
	got, _, err := e.s.GetTestRun(e.ctx, r2.ID)
	require.NoError(t, err)
	assert.Equal(t, want, got.Counts, "GetTestRun counts match the list")

	// 197 more runs make exactly 200; all are listed. One more drops the oldest.
	_, err = e.s.db.Exec(`INSERT INTO wb_test_runs (id, project_id, name, created_by, create_at)
		SELECT substr(md5('qef' || g::text), 1, 26), $1, 'bulk', $2, 100 + g FROM generate_series(1, 197) g`, e.p.ID, model.NewId())
	require.NoError(t, err)
	runs, err = e.s.ListTestRuns(e.ctx, e.p.ID)
	require.NoError(t, err)
	require.Len(t, runs, 200)
	assert.Equal(t, int64(297), runs[0].CreateAt)
	assert.Equal(t, ids[2], runs[199].ID)
	assert.Equal(t, TestRunCounts{}, runs[0].Counts, "a run without results counts zero")

	_, err = e.s.db.Exec(`INSERT INTO wb_test_runs (id, project_id, name, created_by, create_at) VALUES ($1, $2, 'newest', $3, 1000)`,
		model.NewId(), e.p.ID, model.NewId())
	require.NoError(t, err)
	runs, err = e.s.ListTestRuns(e.ctx, e.p.ID)
	require.NoError(t, err)
	require.Len(t, runs, 200)
	assert.Equal(t, "newest", runs[0].Name)
	assert.Equal(t, ids[1], runs[199].ID, "the oldest run (largest id on the tie) falls off")
}

func TestQAEdgeRunResultOrderCollateC(t *testing.T) {
	e := newIssueEnv(t, "QEG")
	for _, name := range []string{"b", "é", "_", "B", "a"} {
		s := e.qaRunSuite(t, e.p.ID, name)
		e.qaRunCase(t, s.ID, "t")
	}
	titles := e.qaRunSuite(t, e.p.ID, "T")
	for _, title := range []string{"z", "Z", "9", "10", "é", "_"} {
		e.qaRunCase(t, titles.ID, title)
	}
	// Suite name sorts before title: "T/é" comes before "_/t".
	res := e.qaResults(t, e.qaRun(t).ID)
	assert.Equal(t, []string{"B/t", "T/10", "T/9", "T/Z", "T/_", "T/z", "T/é", "_/t", "a/t", "b/t", "é/t"}, qaEdgeRunTitles(res))

	// Equal suite name and title tie by result id.
	dup := e.project(t, "QEGX")
	for range 3 {
		s := e.qaRunSuite(t, dup.ID, "dup")
		e.qaRunCase(t, s.ID, "same")
		e.qaRunCase(t, s.ID, "same")
	}
	sum, err := e.qaEdgeRunCreate(dup.ID, "dup", nil)
	require.NoError(t, err)
	res = e.qaResults(t, sum.ID)
	require.Len(t, res, 6)
	ids := make([]string, len(res))
	for i, r := range res {
		ids[i] = r.ID
	}
	assert.True(t, slices.IsSorted(ids), "ties ordered by id: %v", ids)
}

func TestQAEdgeRunPatchStatusAndNote(t *testing.T) {
	e := newIssueEnv(t, "QEI")
	s := e.qaRunSuite(t, e.p.ID, "suite")
	e.qaRunCase(t, s.ID, "one")
	id := e.qaResults(t, e.qaRun(t).ID)[0].ID
	patch := func(p TestResultPatch) (*TestResult, error) {
		return e.s.PatchTestResult(e.ctx, id, p, model.NewId())
	}
	str := func(v string) *string { return &v }

	for _, st := range []string{"passed", "failed", "blocked", "untested", "passed"} {
		got, err := patch(TestResultPatch{Status: str(st)})
		require.NoError(t, err, st)
		assert.Equal(t, st, got.Status)
	}
	base, err := patch(TestResultPatch{Note: str("keep me")})
	require.NoError(t, err)
	assert.Equal(t, "passed", base.Status, "note patch leaves status")

	for name, p := range map[string]TestResultPatch{
		"status empty":           {Status: str("")},
		"status upper":           {Status: str("PASSED")},
		"status padded":          {Status: str(" passed")},
		"status trailing space":  {Status: str("failed ")},
		"status prefix":          {Status: str("pass")},
		"status null-ish":        {Status: str("null")},
		"note 501 ascii":         {Note: str(strings.Repeat("a", 501))},
		"note 501 after trim":    {Note: str(" " + strings.Repeat("a", 501) + " ")},
		"note invalid utf-8":     {Note: str("bad\xfe")},
		"good status, bad note":  {Status: str("failed"), Note: str(strings.Repeat("a", 501))},
		"bad status, good note":  {Status: str("nope"), Note: str("fine")},
		"good status, bad issue": {Status: str("blocked"), IssueNumber: new(int64(math.MaxInt64))},
	} {
		_, err = patch(p)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	got, err := e.s.GetTestResult(e.ctx, id)
	require.NoError(t, err)
	assert.Equal(t, base, got, "a rejected patch changes nothing")

	for in, want := range map[string]string{
		strings.Repeat("a", 500):                strings.Repeat("a", 500),
		"\n\t" + strings.Repeat("ü", 500) + " ": strings.Repeat("ü", 500),
		"line one\n  line two":                  "line one\n  line two",
		" \t\n ":                                "",
		"":                                      "",
	} {
		got, err = patch(TestResultPatch{Note: str(in)})
		require.NoError(t, err, "%q", in)
		assert.Equal(t, want, got.Note)
		assert.Equal(t, "passed", got.Status)
	}

	// The patch author and time are recorded.
	uid := model.NewId()
	got, err = e.s.PatchTestResult(e.ctx, id, TestResultPatch{Status: str("failed")}, uid)
	require.NoError(t, err)
	assert.Equal(t, uid, got.UpdatedBy)
	assert.GreaterOrEqual(t, got.UpdateAt, base.UpdateAt)
}

func TestQAEdgeRunPatchIssueLink(t *testing.T) {
	e := newIssueEnv(t, "QEJ")
	s := e.qaRunSuite(t, e.p.ID, "suite")
	e.qaRunCase(t, s.ID, "one")
	e.qaRunCase(t, s.ID, "two")
	run := e.qaRun(t)
	res := e.qaResults(t, run.ID)
	id := res[0].ID
	link := func(number int64) (*TestResult, error) {
		return e.s.PatchTestResult(e.ctx, id, TestResultPatch{IssueNumber: &number}, model.NewId())
	}

	got, err := link(0)
	require.NoError(t, err, "clearing an unlinked result is fine")
	assert.Empty(t, got.IssueID)
	assert.Zero(t, got.IssueNumber)

	mine := e.issue(t, "mine") // #1 here
	other := e.project(t, "QEJX")
	sts := e.statuses(t, other)
	var theirs []*Issue
	for range 4 { // #1..#4 there
		i := &Issue{ProjectID: other.ID, Title: "theirs", StatusID: sts[0].ID, CreatedBy: model.NewId()}
		require.NoError(t, e.s.CreateIssue(e.ctx, i))
		theirs = append(theirs, i)
	}
	second := e.issue(t, "second") // #2 here
	dead := e.issue(t, "dead")     // #3 here
	require.NoError(t, e.s.DeleteIssue(e.ctx, dead.ID))

	got, err = link(1)
	require.NoError(t, err)
	assert.Equal(t, mine.ID, got.IssueID, "number 1 resolves in the run's project, not the other one")
	assert.NotEqual(t, theirs[0].ID, got.IssueID)
	assert.Equal(t, int64(1), got.IssueNumber)

	for name, n := range map[string]int64{
		"soft-deleted own issue":   dead.Number,
		"number only elsewhere":    4,
		"nonexistent":              1 << 40,
		"max int64":                math.MaxInt64,
		"min int64":                math.MinInt64,
		"negative of a live issue": -1,
	} {
		_, err = link(n)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	got, err = e.s.GetTestResult(e.ctx, id)
	require.NoError(t, err)
	assert.Equal(t, mine.ID, got.IssueID, "a rejected link keeps the old one")

	got, err = link(second.Number)
	require.NoError(t, err, "relink replaces")
	assert.Equal(t, second.ID, got.IssueID)
	assert.Equal(t, second.Number, got.IssueNumber)

	// The same issue may be linked from two results.
	n := second.Number
	both, err := e.s.PatchTestResult(e.ctx, res[1].ID, TestResultPatch{IssueNumber: &n}, model.NewId())
	require.NoError(t, err)
	assert.Equal(t, second.ID, both.IssueID)

	// Soft-deleting the linked issue reads as no link everywhere.
	require.NoError(t, e.s.DeleteIssue(e.ctx, second.ID))
	_, all, err := e.s.GetTestRun(e.ctx, run.ID)
	require.NoError(t, err)
	for _, r := range all {
		assert.Empty(t, r.IssueID, r.CaseTitle)
		assert.Zero(t, r.IssueNumber, r.CaseTitle)
	}
	note := "after delete"
	got, err = e.s.PatchTestResult(e.ctx, id, TestResultPatch{Note: &note}, model.NewId())
	require.NoError(t, err)
	assert.Zero(t, got.IssueNumber, "a later note patch still reads no link")
	_, err = link(second.Number)
	assert.ErrorIs(t, err, ErrInvalid, "the deleted issue cannot be relinked")

	got, err = link(mine.Number)
	require.NoError(t, err)
	assert.Equal(t, mine.ID, got.IssueID)
	got, err = link(0)
	require.NoError(t, err)
	assert.Empty(t, got.IssueID)
	assert.Zero(t, got.IssueNumber)
	assert.Equal(t, "after delete", got.Note, "clearing the link keeps the note")
}

func TestQAEdgeRunMissingIDs(t *testing.T) {
	e := newIssueEnv(t, "QEK")
	s := e.qaRunSuite(t, e.p.ID, "suite")
	e.qaRunCase(t, s.ID, "one")
	keep, drop := e.qaRun(t), e.qaRun(t)
	dropped := e.qaResults(t, drop.ID)[0]
	require.NoError(t, e.s.DeleteTestRun(e.ctx, drop.ID))
	assert.Equal(t, 1, countRows(t, e.s, "wb_test_results"), "only the deleted run's results go")
	assert.Len(t, e.qaResults(t, keep.ID), 1)

	status, note, num := "passed", "n", int64(0)
	for _, id := range []string{"", model.NewId(), drop.ID, dropped.ID, strings.Repeat("x", 27)} {
		_, _, err := e.s.GetTestRun(e.ctx, id)
		assert.ErrorIs(t, err, ErrNotFound, "get run %q", id)
		assert.ErrorIs(t, e.s.DeleteTestRun(e.ctx, id), ErrNotFound, "delete run %q", id)
	}
	for _, id := range []string{"", model.NewId(), dropped.ID, keep.ID, strings.Repeat("x", 27)} {
		_, err := e.s.GetTestResult(e.ctx, id)
		assert.ErrorIs(t, err, ErrNotFound, "get result %q", id)
		for name, p := range map[string]TestResultPatch{
			"empty": {}, "status": {Status: &status}, "note": {Note: &note}, "issue 0": {IssueNumber: &num},
		} {
			_, err = e.s.PatchTestResult(e.ctx, id, p, model.NewId())
			assert.ErrorIs(t, err, ErrNotFound, "patch %s %q", name, id)
		}
	}
	assert.Equal(t, 1, countRows(t, e.s, "wb_test_results"), "patching a missing result creates nothing")
	assert.Equal(t, 1, countRows(t, e.s, "wb_test_runs"))
}

func TestQAEdgeRunJSONShape(t *testing.T) {
	keys := func(v any) map[string]any {
		b, err := json.Marshal(v)
		require.NoError(t, err)
		var m map[string]any
		require.NoError(t, json.Unmarshal(b, &m))
		return m
	}
	sum := keys(&TestRunSummary{TestRun: TestRun{ID: "r", ProjectID: "p", Name: "n", CreatedBy: "u", CreateAt: 7},
		Counts: TestRunCounts{Untested: 1, Passed: 2, Failed: 3, Blocked: 4}})
	assert.Equal(t, map[string]any{"id": "r", "project_id": "p", "name": "n", "created_by": "u", "create_at": float64(7),
		"counts": map[string]any{"untested": float64(1), "passed": float64(2), "failed": float64(3), "blocked": float64(4)}}, sum)

	res := keys(&TestResult{ID: "i", RunID: "r", ProjectID: "p", SuiteName: "s", CaseTitle: "c", Steps: "x", Status: "passed",
		Note: "n", UpdatedBy: "u", UpdateAt: 9})
	assert.Equal(t, map[string]any{"id": "i", "run_id": "r", "project_id": "p", "case_id": "", "suite_name": "s",
		"case_title": "c", "steps": "x", "status": "passed", "note": "n", "issue_id": "", "issue_number": float64(0),
		"updated_by": "u", "update_at": float64(9)}, res, "unlinked and orphaned results keep string ids, never null")
}

func TestQAEdgeRunConcurrentCreateAndPatch(t *testing.T) {
	e := newIssueEnv(t, "QEL")
	s := e.qaRunSuite(t, e.p.ID, "suite")
	for _, title := range []string{"a", "b", "c"} {
		e.qaRunCase(t, s.ID, title)
	}
	const n = 8
	sums := make([]*TestRunSummary, n)
	errs := make([]error, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Go(func() { sums[i], errs[i] = e.qaEdgeRunCreate(e.p.ID, "run", nil) })
	}
	wg.Wait()
	seen := map[string]bool{}
	for i := range n {
		require.NoError(t, errs[i])
		assert.Equal(t, TestRunCounts{Untested: 3}, sums[i].Counts)
		seen[sums[i].ID] = true
	}
	assert.Len(t, seen, n)
	assert.Equal(t, 3*n, countRows(t, e.s, "wb_test_results"))

	id := e.qaResults(t, sums[0].ID)[0].ID
	statuses := []string{"passed", "failed", "blocked", "untested"}
	for i := range statuses {
		wg.Go(func() {
			_, errs[i] = e.s.PatchTestResult(e.ctx, id, TestResultPatch{Status: &statuses[i]}, model.NewId())
		})
	}
	wg.Wait()
	for i := range statuses {
		require.NoError(t, errs[i])
	}
	got, err := e.s.GetTestResult(e.ctx, id)
	require.NoError(t, err)
	assert.Contains(t, statuses, got.Status)
}
