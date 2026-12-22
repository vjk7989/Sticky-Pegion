package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	testSuiteCols    = `id, project_id, name, create_at, update_at`
	testCaseCols     = `id, suite_id, project_id, title, steps, created_by, create_at, update_at`
	maxTestSuiteName = 128
	maxTestCaseTitle = 256
	maxTestCaseSteps = 4000
	testCasesLimit   = 2000
)

// TestSuite is a named group of test cases in a project.
type TestSuite struct {
	ID        string `json:"id"`
	ProjectID string `json:"project_id"`
	Name      string `json:"name"`
	CreateAt  int64  `json:"create_at"`
	UpdateAt  int64  `json:"update_at"`
}

// TestCase is one test of a suite.
type TestCase struct {
	ID        string `json:"id"`
	SuiteID   string `json:"suite_id"`
	ProjectID string `json:"project_id"`
	Title     string `json:"title"`
	Steps     string `json:"steps"`
	CreatedBy string `json:"created_by"`
	CreateAt  int64  `json:"create_at"`
	UpdateAt  int64  `json:"update_at"`
}

// TestCasePatch updates only the non-nil fields.
type TestCasePatch struct {
	Title *string
	Steps *string
}

func scanTestSuite(sc interface{ Scan(...any) error }) (*TestSuite, error) {
	var t TestSuite
	err := sc.Scan(&t.ID, &t.ProjectID, &t.Name, &t.CreateAt, &t.UpdateAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &t, nil
}

func scanTestCase(sc interface{ Scan(...any) error }) (*TestCase, error) {
	var c TestCase
	err := sc.Scan(&c.ID, &c.SuiteID, &c.ProjectID, &c.Title, &c.Steps, &c.CreatedBy, &c.CreateAt, &c.UpdateAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &c, nil
}

// ListTests returns the suites of a project and at most 2000 of its cases;
// truncated reports that more cases exist.
func (s *Store) ListTests(ctx context.Context, projectID string) ([]*TestSuite, []*TestCase, bool, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+testSuiteCols+` FROM wb_test_suites WHERE project_id = $1
		ORDER BY name COLLATE "C", id`, projectID)
	if err != nil {
		return nil, nil, false, err
	}
	defer rows.Close()
	suites := []*TestSuite{}
	for rows.Next() {
		t, err := scanTestSuite(rows)
		if err != nil {
			return nil, nil, false, err
		}
		suites = append(suites, t)
	}
	if err := rows.Err(); err != nil {
		return nil, nil, false, err
	}

	caseRows, err := s.db.QueryContext(ctx, `SELECT `+testCaseCols+` FROM wb_test_cases WHERE project_id = $1
		ORDER BY title COLLATE "C", id LIMIT $2`, projectID, testCasesLimit+1)
	if err != nil {
		return nil, nil, false, err
	}
	defer caseRows.Close()
	cases := []*TestCase{}
	for caseRows.Next() {
		c, err := scanTestCase(caseRows)
		if err != nil {
			return nil, nil, false, err
		}
		cases = append(cases, c)
	}
	if err := caseRows.Err(); err != nil {
		return nil, nil, false, err
	}
	if len(cases) > testCasesLimit {
		return suites, cases[:testCasesLimit], true, nil
	}
	return suites, cases, false, nil
}

// CreateTestSuite validates t and inserts it for a live project. It fills ID,
// Name (trimmed) and the timestamps.
func (s *Store) CreateTestSuite(ctx context.Context, t *TestSuite) error {
	name, err := contactText("name", t.Name, 1, maxTestSuiteName)
	if err != nil {
		return err
	}
	id, now := model.NewId(), model.GetMillis()
	res, err := s.db.ExecContext(ctx, `INSERT INTO wb_test_suites (`+testSuiteCols+`)
		SELECT $1, p.id, $3, $4, $4 FROM wb_projects p WHERE p.id = $2 AND p.delete_at = 0`, id, t.ProjectID, name, now)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return ErrNotFound
	}
	t.ID, t.Name, t.CreateAt, t.UpdateAt = id, name, now, now
	return nil
}

// GetTestSuite returns one suite.
func (s *Store) GetTestSuite(ctx context.Context, id string) (*TestSuite, error) {
	return scanTestSuite(s.db.QueryRowContext(ctx, `SELECT `+testSuiteCols+` FROM wb_test_suites WHERE id = $1`, id))
}

// RenameTestSuite sets the name of a suite.
func (s *Store) RenameTestSuite(ctx context.Context, id, name string) (*TestSuite, error) {
	name, err := contactText("name", name, 1, maxTestSuiteName)
	if err != nil {
		return nil, err
	}
	return scanTestSuite(s.db.QueryRowContext(ctx, `UPDATE wb_test_suites SET name = $2, update_at = $3 WHERE id = $1 RETURNING `+testSuiteCols,
		id, name, model.GetMillis()))
}

// DeleteTestSuite removes a suite and its cases.
func (s *Store) DeleteTestSuite(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM wb_test_suites WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return ErrNotFound
	}
	return nil
}

// CreateTestCase validates c and inserts it in a suite of a live project. It
// fills ID, ProjectID, Title and Steps (trimmed) and the timestamps.
func (s *Store) CreateTestCase(ctx context.Context, c *TestCase) error {
	if c.CreatedBy == "" {
		return invalid("created_by", "is required")
	}
	title, err := contactText("title", c.Title, 1, maxTestCaseTitle)
	if err != nil {
		return err
	}
	steps, err := contactText("steps", c.Steps, 0, maxTestCaseSteps)
	if err != nil {
		return err
	}
	id, now := model.NewId(), model.GetMillis()
	var projectID string
	err = s.db.QueryRowContext(ctx, `INSERT INTO wb_test_cases (`+testCaseCols+`)
		SELECT $1, t.id, t.project_id, $3, $4, $5, $6, $6 FROM wb_test_suites t JOIN wb_projects p ON p.id = t.project_id
		WHERE t.id = $2 AND p.delete_at = 0 RETURNING project_id`, id, c.SuiteID, title, steps, c.CreatedBy, now).Scan(&projectID)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	c.ID, c.ProjectID, c.Title, c.Steps, c.CreateAt, c.UpdateAt = id, projectID, title, steps, now, now
	return nil
}

// GetTestCase returns one case.
func (s *Store) GetTestCase(ctx context.Context, id string) (*TestCase, error) {
	return scanTestCase(s.db.QueryRowContext(ctx, `SELECT `+testCaseCols+` FROM wb_test_cases WHERE id = $1`, id))
}

// PatchTestCase updates the non-nil fields of a case. An empty patch returns
// the case unchanged; a real change bumps update_at.
func (s *Store) PatchTestCase(ctx context.Context, id string, p TestCasePatch) (*TestCase, error) {
	sets, args := []string{}, []any{id}
	if p.Title != nil {
		title, err := contactText("title", *p.Title, 1, maxTestCaseTitle)
		if err != nil {
			return nil, err
		}
		args = append(args, title)
		sets = append(sets, fmt.Sprintf("title = $%d", len(args)))
	}
	if p.Steps != nil {
		steps, err := contactText("steps", *p.Steps, 0, maxTestCaseSteps)
		if err != nil {
			return nil, err
		}
		args = append(args, steps)
		sets = append(sets, fmt.Sprintf("steps = $%d", len(args)))
	}
	if len(sets) == 0 {
		return s.GetTestCase(ctx, id)
	}
	args = append(args, model.GetMillis())
	sets = append(sets, fmt.Sprintf("update_at = $%d", len(args)))
	return scanTestCase(s.db.QueryRowContext(ctx, `UPDATE wb_test_cases SET `+strings.Join(sets, ", ")+` WHERE id = $1 RETURNING `+testCaseCols, args...))
}

// DeleteTestCase removes a case.
func (s *Store) DeleteTestCase(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM wb_test_cases WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return ErrNotFound
	}
	return nil
}
