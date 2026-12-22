package store

import (
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func (e *issueEnv) suite(t *testing.T, name string) *TestSuite {
	t.Helper()
	s := &TestSuite{ProjectID: e.p.ID, Name: name}
	require.NoError(t, e.s.CreateTestSuite(e.ctx, s))
	return s
}

func (e *issueEnv) testCase(t *testing.T, suiteID, title string) *TestCase {
	t.Helper()
	c := &TestCase{SuiteID: suiteID, Title: title, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateTestCase(e.ctx, c))
	return c
}

func TestQAMigrationVersion14(t *testing.T) {
	e := newIssueEnv(t, "QAA")
	assert.Contains(t, versions(t, e.s), int64(14))
	for _, table := range []string{"wb_test_suites", "wb_test_cases", "wb_test_runs", "wb_test_results"} {
		assert.Equal(t, 0, countRows(t, e.s, table), table)
	}
}

func TestQASuiteAndCaseHappyPath(t *testing.T) {
	e := newIssueEnv(t, "QAB")
	suites, cases, truncated, err := e.s.ListTests(e.ctx, e.p.ID)
	require.NoError(t, err)
	assert.NotNil(t, suites)
	assert.Empty(t, suites)
	assert.NotNil(t, cases)
	assert.Empty(t, cases)
	assert.False(t, truncated)

	lower := e.suite(t, "a")
	upper := e.suite(t, "  B  ")
	assert.Len(t, upper.ID, 26)
	assert.Equal(t, "B", upper.Name)
	assert.Equal(t, upper.CreateAt, upper.UpdateAt)
	got, err := e.s.GetTestSuite(e.ctx, upper.ID)
	require.NoError(t, err)
	assert.Equal(t, upper, got)

	by := model.NewId()
	c := &TestCase{SuiteID: lower.ID, Title: " z ", Steps: " one\ntwo ", CreatedBy: by}
	require.NoError(t, e.s.CreateTestCase(e.ctx, c))
	assert.Equal(t, e.p.ID, c.ProjectID)
	assert.Equal(t, "z", c.Title)
	assert.Equal(t, "one\ntwo", c.Steps)
	assert.Equal(t, by, c.CreatedBy)
	gotCase, err := e.s.GetTestCase(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, c, gotCase)
	first := e.testCase(t, lower.ID, "Z")

	suites, cases, truncated, err = e.s.ListTests(e.ctx, e.p.ID)
	require.NoError(t, err)
	assert.False(t, truncated)
	assert.Equal(t, []*TestSuite{upper, lower}, suites)
	assert.Equal(t, []*TestCase{first, c}, cases)

	renamed, err := e.s.RenameTestSuite(e.ctx, upper.ID, " C ")
	require.NoError(t, err)
	assert.Equal(t, "C", renamed.Name)
	assert.GreaterOrEqual(t, renamed.UpdateAt, upper.UpdateAt)

	same, err := e.s.PatchTestCase(e.ctx, c.ID, TestCasePatch{})
	require.NoError(t, err)
	assert.Equal(t, c, same)
	_, err = e.s.db.Exec(`UPDATE wb_test_cases SET update_at = 1 WHERE id = $1`, c.ID)
	require.NoError(t, err)
	title, steps := " new ", ""
	patched, err := e.s.PatchTestCase(e.ctx, c.ID, TestCasePatch{Title: &title, Steps: &steps})
	require.NoError(t, err)
	assert.Equal(t, "new", patched.Title)
	assert.Equal(t, "", patched.Steps)
	assert.Greater(t, patched.UpdateAt, int64(1))

	require.NoError(t, e.s.DeleteTestCase(e.ctx, first.ID))
	require.NoError(t, e.s.DeleteTestSuite(e.ctx, lower.ID))
	assert.Equal(t, 0, countRows(t, e.s, "wb_test_cases"))
}

func TestQABounds(t *testing.T) {
	e := newIssueEnv(t, "QAC")
	s := e.suite(t, strings.Repeat("é", 128))
	c := &TestCase{SuiteID: s.ID, Title: strings.Repeat("é", 256), Steps: strings.Repeat("é", 4000), CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateTestCase(e.ctx, c))

	for _, name := range []string{"", "  ", strings.Repeat("é", 129), "a\x00b"} {
		assert.ErrorIs(t, e.s.CreateTestSuite(e.ctx, &TestSuite{ProjectID: e.p.ID, Name: name}), ErrInvalid, "%q", name)
		_, err := e.s.RenameTestSuite(e.ctx, s.ID, name)
		assert.ErrorIs(t, err, ErrInvalid, "%q", name)
	}

	for _, title := range []string{"", "  ", strings.Repeat("é", 257), "a\x00b"} {
		assert.ErrorIs(t, e.s.CreateTestCase(e.ctx, &TestCase{SuiteID: s.ID, Title: title, CreatedBy: model.NewId()}), ErrInvalid, "%q", title)
		_, err := e.s.PatchTestCase(e.ctx, c.ID, TestCasePatch{Title: &title})
		assert.ErrorIs(t, err, ErrInvalid, "%q", title)
	}

	long := strings.Repeat("é", 4001)
	assert.ErrorIs(t, e.s.CreateTestCase(e.ctx, &TestCase{SuiteID: s.ID, Title: "t", Steps: long, CreatedBy: model.NewId()}), ErrInvalid)
	_, err := e.s.PatchTestCase(e.ctx, c.ID, TestCasePatch{Steps: &long})
	assert.ErrorIs(t, err, ErrInvalid)
	assert.ErrorIs(t, e.s.CreateTestCase(e.ctx, &TestCase{SuiteID: s.ID, Title: "t"}), ErrInvalid)

	assert.Equal(t, 1, countRows(t, e.s, "wb_test_suites"))
	assert.Equal(t, 1, countRows(t, e.s, "wb_test_cases"))
}

func TestQACaseListTruncation(t *testing.T) {
	e := newIssueEnv(t, "QAD")
	s := e.suite(t, "s")
	_, err := e.s.db.Exec(`INSERT INTO wb_test_cases (id, suite_id, project_id, title, created_by, create_at, update_at)
		SELECT 'c' || lpad(n::text, 25, '0'), $1, $2, 't', 'u', 1, 1 FROM generate_series(1, 2000) n`, s.ID, e.p.ID)
	require.NoError(t, err)
	_, cases, truncated, err := e.s.ListTests(e.ctx, e.p.ID)
	require.NoError(t, err)
	assert.Len(t, cases, 2000)
	assert.False(t, truncated)

	e.testCase(t, s.ID, "t")
	_, cases, truncated, err = e.s.ListTests(e.ctx, e.p.ID)
	require.NoError(t, err)
	assert.Len(t, cases, 2000)
	assert.True(t, truncated)
}

func TestQANotFound(t *testing.T) {
	e := newIssueEnv(t, "QAE")
	s := e.suite(t, "s")
	id, title := model.NewId(), "t"

	_, err := e.s.GetTestSuite(e.ctx, id)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.RenameTestSuite(e.ctx, id, "n")
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, e.s.DeleteTestSuite(e.ctx, id), ErrNotFound)
	_, err = e.s.GetTestCase(e.ctx, id)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.PatchTestCase(e.ctx, id, TestCasePatch{})
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.PatchTestCase(e.ctx, id, TestCasePatch{Title: &title})
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, e.s.DeleteTestCase(e.ctx, id), ErrNotFound)
	assert.ErrorIs(t, e.s.CreateTestCase(e.ctx, &TestCase{SuiteID: id, Title: title, CreatedBy: id}), ErrNotFound)
	assert.ErrorIs(t, e.s.CreateTestSuite(e.ctx, &TestSuite{ProjectID: id, Name: "n"}), ErrNotFound)

	require.NoError(t, e.s.DeleteProject(e.ctx, e.p.ID))
	assert.ErrorIs(t, e.s.CreateTestSuite(e.ctx, &TestSuite{ProjectID: e.p.ID, Name: "n"}), ErrNotFound)
	assert.ErrorIs(t, e.s.CreateTestCase(e.ctx, &TestCase{SuiteID: s.ID, Title: title, CreatedBy: id}), ErrNotFound)
}
