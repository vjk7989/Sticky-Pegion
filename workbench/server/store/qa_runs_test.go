package store

import (
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func (e *issueEnv) qaRunSuite(t *testing.T, projectID, name string) *TestSuite {
	t.Helper()
	s := &TestSuite{ProjectID: projectID, Name: name}
	require.NoError(t, e.s.CreateTestSuite(e.ctx, s))
	return s
}

func (e *issueEnv) qaRunCase(t *testing.T, suiteID, title string) *TestCase {
	t.Helper()
	c := &TestCase{SuiteID: suiteID, Title: title, Steps: "steps of " + title, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateTestCase(e.ctx, c))
	return c
}

func (e *issueEnv) qaRun(t *testing.T, suiteIDs ...string) *TestRunSummary {
	t.Helper()
	r, err := e.s.CreateTestRun(e.ctx, &TestRun{ProjectID: e.p.ID, Name: "run", CreatedBy: model.NewId()}, suiteIDs)
	require.NoError(t, err)
	return r
}

func (e *issueEnv) qaResults(t *testing.T, runID string) []*TestResult {
	t.Helper()
	_, res, err := e.s.GetTestRun(e.ctx, runID)
	require.NoError(t, err)
	return res
}

func TestQARunCreateSnapshotAndCounts(t *testing.T) {
	e := newIssueEnv(t, "QRA")
	a, b := e.qaRunSuite(t, e.p.ID, "alpha"), e.qaRunSuite(t, e.p.ID, "beta")
	c := e.qaRunCase(t, a.ID, "one")
	e.qaRunCase(t, a.ID, "two")
	e.qaRunCase(t, b.ID, "three")

	by := model.NewId()
	in := &TestRun{ProjectID: e.p.ID, Name: "  Release  ", CreatedBy: by}
	sum, err := e.s.CreateTestRun(e.ctx, in, nil)
	require.NoError(t, err)
	assert.Len(t, sum.ID, 26)
	assert.Equal(t, *in, sum.TestRun)
	assert.Equal(t, "Release", sum.Name)
	assert.Equal(t, by, sum.CreatedBy)
	assert.NotZero(t, sum.CreateAt)
	assert.Equal(t, TestRunCounts{Untested: 3}, sum.Counts)

	got, res, err := e.s.GetTestRun(e.ctx, sum.ID)
	require.NoError(t, err)
	assert.Equal(t, sum, got)
	require.Len(t, res, 3)
	r := res[0]
	assert.True(t, model.IsValidId(r.ID), r.ID)
	assert.Equal(t, &TestResult{ID: r.ID, RunID: sum.ID, ProjectID: e.p.ID, CaseID: c.ID, SuiteName: "alpha", CaseTitle: "one",
		Steps: "steps of one", Status: "untested", UpdateAt: sum.CreateAt}, r)
	one, err := e.s.GetTestResult(e.ctx, r.ID)
	require.NoError(t, err)
	assert.Equal(t, r, one)

	// A second run of chosen suites, repeated ids counted once.
	only := e.qaRun(t, b.ID, b.ID)
	assert.Equal(t, TestRunCounts{Untested: 1}, only.Counts)
	assert.Equal(t, "three", e.qaResults(t, only.ID)[0].CaseTitle)
}

func TestQARunCreateErrors(t *testing.T) {
	e := newIssueEnv(t, "QRB")
	empty := e.qaRunSuite(t, e.p.ID, "empty")
	create := func(projectID, name string, suiteIDs ...string) error {
		_, err := e.s.CreateTestRun(e.ctx, &TestRun{ProjectID: projectID, Name: name, CreatedBy: model.NewId()}, suiteIDs)
		return err
	}
	assert.ErrorIs(t, create(e.p.ID, "run"), ErrInvalid, "no cases")
	assert.ErrorIs(t, create(e.p.ID, "run", empty.ID), ErrInvalid, "suite without cases")

	s := e.qaRunSuite(t, e.p.ID, "full")
	e.qaRunCase(t, s.ID, "one")
	other := e.project(t, "QRBX")
	os := e.qaRunSuite(t, other.ID, "theirs")
	e.qaRunCase(t, os.ID, "one")

	assert.ErrorIs(t, create(e.p.ID, "  "), ErrInvalid, "blank name")
	assert.ErrorIs(t, create(e.p.ID, strings.Repeat("é", 129)), ErrInvalid, "name 129")
	assert.ErrorIs(t, create(e.p.ID, "a\x00b"), ErrInvalid, "name NUL")
	assert.ErrorIs(t, create(e.p.ID, "run", os.ID), ErrInvalid, "foreign suite")
	assert.ErrorIs(t, create(e.p.ID, "run", s.ID, os.ID), ErrInvalid, "mixed suites")
	assert.ErrorIs(t, create(e.p.ID, "run", model.NewId()), ErrInvalid, "unknown suite")
	assert.ErrorIs(t, create(model.NewId(), "run"), ErrNotFound, "unknown project")
	require.NoError(t, e.s.DeleteProject(e.ctx, other.ID))
	assert.ErrorIs(t, create(other.ID, "run"), ErrNotFound, "deleted project")
	assert.Equal(t, 0, countRows(t, e.s, "wb_test_runs"))
	assert.Equal(t, 0, countRows(t, e.s, "wb_test_results"))

	require.NoError(t, create(e.p.ID, strings.Repeat("é", 128)))
}

func TestQARunCaseLimit(t *testing.T) {
	e := newIssueEnv(t, "QRC")
	s := e.qaRunSuite(t, e.p.ID, "bulk")
	_, err := e.s.db.Exec(`INSERT INTO wb_test_cases (id, suite_id, project_id, title, created_by, create_at, update_at)
		SELECT substr(md5($1::text || g::text), 1, 26), $1, $2, 'bulk', $3, g, g FROM generate_series(1, 1000) g`,
		s.ID, e.p.ID, model.NewId())
	require.NoError(t, err)
	assert.Equal(t, TestRunCounts{Untested: 1000}, e.qaRun(t).Counts)

	e.qaRunCase(t, s.ID, "last")
	_, err = e.s.CreateTestRun(e.ctx, &TestRun{ProjectID: e.p.ID, Name: "run", CreatedBy: model.NewId()}, nil)
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Equal(t, 1, countRows(t, e.s, "wb_test_runs"))
	assert.Equal(t, 1000, countRows(t, e.s, "wb_test_results"))
}

func TestQARunResultsOrder(t *testing.T) {
	e := newIssueEnv(t, "QRD")
	lower, upper := e.qaRunSuite(t, e.p.ID, "a"), e.qaRunSuite(t, e.p.ID, "B")
	e.qaRunCase(t, lower.ID, "y")
	e.qaRunCase(t, lower.ID, "Z")
	e.qaRunCase(t, upper.ID, "x")
	var got []string
	for _, r := range e.qaResults(t, e.qaRun(t).ID) {
		got = append(got, r.SuiteName+"/"+r.CaseTitle)
	}
	assert.Equal(t, []string{"B/x", "a/Z", "a/y"}, got)
}

func TestQARunSnapshotSurvivesDeletedCase(t *testing.T) {
	e := newIssueEnv(t, "QRE")
	s := e.qaRunSuite(t, e.p.ID, "suite")
	c := e.qaRunCase(t, s.ID, "one")
	run := e.qaRun(t)
	before := e.qaResults(t, run.ID)[0]
	require.NoError(t, e.s.DeleteTestCase(e.ctx, c.ID))

	after := e.qaResults(t, run.ID)[0]
	before.CaseID = ""
	assert.Equal(t, before, after)

	require.NoError(t, e.s.DeleteTestSuite(e.ctx, s.ID))
	assert.Equal(t, before, e.qaResults(t, run.ID)[0])
}

func TestQARunListAndDelete(t *testing.T) {
	e := newIssueEnv(t, "QRF")
	runs, err := e.s.ListTestRuns(e.ctx, e.p.ID)
	require.NoError(t, err)
	assert.NotNil(t, runs)
	assert.Empty(t, runs)

	s := e.qaRunSuite(t, e.p.ID, "suite")
	for _, title := range []string{"a", "b", "c", "d"} {
		e.qaRunCase(t, s.ID, title)
	}
	old, mid := e.qaRun(t), e.qaRun(t)
	res := e.qaResults(t, mid.ID)
	for i, status := range []string{"passed", "failed", "blocked"} {
		_, err = e.s.PatchTestResult(e.ctx, res[i].ID, TestResultPatch{Status: &status}, model.NewId())
		require.NoError(t, err)
	}
	_, err = e.s.db.Exec(`UPDATE wb_test_runs SET create_at = CASE id WHEN $1 THEN 1 ELSE 2 END`, old.ID)
	require.NoError(t, err)

	runs, err = e.s.ListTestRuns(e.ctx, e.p.ID)
	require.NoError(t, err)
	require.Len(t, runs, 2)
	assert.Equal(t, []string{mid.ID, old.ID}, []string{runs[0].ID, runs[1].ID})
	assert.Equal(t, TestRunCounts{Untested: 1, Passed: 1, Failed: 1, Blocked: 1}, runs[0].Counts)
	assert.Equal(t, TestRunCounts{Untested: 4}, runs[1].Counts)

	_, err = e.s.db.Exec(`INSERT INTO wb_test_runs (id, project_id, name, created_by, create_at)
		SELECT substr(md5(g::text), 1, 26), $1, 'bulk', $2, 100 + g FROM generate_series(1, 200) g`, e.p.ID, model.NewId())
	require.NoError(t, err)
	runs, err = e.s.ListTestRuns(e.ctx, e.p.ID)
	require.NoError(t, err)
	require.Len(t, runs, 200)
	assert.Equal(t, int64(300), runs[0].CreateAt)
	assert.Equal(t, int64(101), runs[199].CreateAt)

	require.NoError(t, e.s.DeleteTestRun(e.ctx, mid.ID))
	assert.Equal(t, 4, countRows(t, e.s, "wb_test_results"))
	assert.ErrorIs(t, e.s.DeleteTestRun(e.ctx, mid.ID), ErrNotFound)
	_, _, err = e.s.GetTestRun(e.ctx, mid.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.GetTestResult(e.ctx, res[0].ID)
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestQAResultPatch(t *testing.T) {
	e := newIssueEnv(t, "QRG")
	s := e.qaRunSuite(t, e.p.ID, "suite")
	e.qaRunCase(t, s.ID, "one")
	before := e.qaResults(t, e.qaRun(t).ID)[0]

	got, err := e.s.PatchTestResult(e.ctx, before.ID, TestResultPatch{}, model.NewId())
	require.NoError(t, err)
	assert.Equal(t, before, got)

	uid := model.NewId()
	status, note := "failed", "  "+strings.Repeat("é", 500)+"  "
	got, err = e.s.PatchTestResult(e.ctx, before.ID, TestResultPatch{Status: &status, Note: &note}, uid)
	require.NoError(t, err)
	assert.Equal(t, "failed", got.Status)
	assert.Equal(t, strings.TrimSpace(note), got.Note)
	assert.Equal(t, uid, got.UpdatedBy)
	assert.GreaterOrEqual(t, got.UpdateAt, before.UpdateAt)

	badStatus, longNote, nulNote, negative := "skipped", strings.Repeat("é", 501), "a\x00b", int64(-1)
	for name, p := range map[string]TestResultPatch{
		"status":         {Status: &badStatus},
		"note 501":       {Note: &longNote},
		"note NUL":       {Note: &nulNote},
		"negative issue": {IssueNumber: &negative},
	} {
		_, err = e.s.PatchTestResult(e.ctx, before.ID, p, model.NewId())
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	after, err := e.s.GetTestResult(e.ctx, before.ID)
	require.NoError(t, err)
	assert.Equal(t, got, after)

	_, err = e.s.PatchTestResult(e.ctx, model.NewId(), TestResultPatch{Status: &status}, uid)
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestQAResultIssueLink(t *testing.T) {
	e := newIssueEnv(t, "QRH")
	s := e.qaRunSuite(t, e.p.ID, "suite")
	e.qaRunCase(t, s.ID, "one")
	id := e.qaResults(t, e.qaRun(t).ID)[0].ID
	link := func(number int64) (*TestResult, error) {
		return e.s.PatchTestResult(e.ctx, id, TestResultPatch{IssueNumber: &number}, model.NewId())
	}

	other := e.project(t, "QRHX")
	sts := e.statuses(t, other)
	var foreign *Issue
	for range 2 {
		foreign = &Issue{ProjectID: other.ID, Title: "theirs", StatusID: sts[0].ID, CreatedBy: model.NewId()}
		require.NoError(t, e.s.CreateIssue(e.ctx, foreign))
	}
	i, gone := e.issue(t, "mine"), e.issue(t, "gone")
	require.NoError(t, e.s.DeleteIssue(e.ctx, gone.ID))

	// number 2 of the other project is "gone" (soft-deleted) here.
	_, err := link(foreign.Number)
	assert.ErrorIs(t, err, ErrInvalid, "soft-deleted issue")
	_, err = link(99)
	assert.ErrorIs(t, err, ErrInvalid, "unknown number")

	got, err := link(i.Number)
	require.NoError(t, err)
	assert.Equal(t, i.ID, got.IssueID)
	assert.Equal(t, i.Number, got.IssueNumber)

	got, err = link(0)
	require.NoError(t, err)
	assert.Empty(t, got.IssueID)
	assert.Zero(t, got.IssueNumber)

	_, err = link(i.Number)
	require.NoError(t, err)
	require.NoError(t, e.s.DeleteIssue(e.ctx, i.ID))
	got, err = e.s.GetTestResult(e.ctx, id)
	require.NoError(t, err)
	assert.Empty(t, got.IssueID)
	assert.Zero(t, got.IssueNumber)

	// A number that exists only in another project is rejected.
	foreign = &Issue{ProjectID: other.ID, Title: "third", StatusID: sts[0].ID, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, foreign))
	require.Equal(t, int64(3), foreign.Number)
	_, err = link(foreign.Number)
	assert.ErrorIs(t, err, ErrInvalid, "issue of another project")
}
