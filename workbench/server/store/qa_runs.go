package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxTestRunName  = 128
	maxTestRunCases = 1000
	maxTestNote     = 500
	testRunLimit    = 200
	testRunSelect   = `SELECT u.id, u.project_id, u.name, u.created_by, u.create_at,
		COUNT(*) FILTER (WHERE r.status = 'untested'), COUNT(*) FILTER (WHERE r.status = 'passed'),
		COUNT(*) FILTER (WHERE r.status = 'failed'), COUNT(*) FILTER (WHERE r.status = 'blocked')
		FROM wb_test_runs u LEFT JOIN wb_test_results r ON r.run_id = u.id`
	// testResultSelect reads a link to a soft-deleted issue as no link.
	testResultSelect = `SELECT r.id, r.run_id, u.project_id, COALESCE(r.case_id, ''), r.suite_name, r.case_title, r.steps, r.status, r.note,
		COALESCE(i.id, ''), COALESCE(i.number, 0), r.updated_by, r.update_at
		FROM wb_test_results r JOIN wb_test_runs u ON u.id = r.run_id
		LEFT JOIN wb_issues i ON i.id = r.issue_id AND i.delete_at = 0`
)

// TestRun is one execution of a project's test cases.
type TestRun struct {
	ID        string `json:"id"`
	ProjectID string `json:"project_id"`
	Name      string `json:"name"`
	CreatedBy string `json:"created_by"`
	CreateAt  int64  `json:"create_at"`
}

// TestRunCounts is the number of results of a run per status.
type TestRunCounts struct {
	Untested int `json:"untested"`
	Passed   int `json:"passed"`
	Failed   int `json:"failed"`
	Blocked  int `json:"blocked"`
}

// TestRunSummary is a TestRun with its result counts.
type TestRunSummary struct {
	TestRun
	Counts TestRunCounts `json:"counts"`
}

// TestResult is the snapshot of one case in a run and its outcome. CaseID is
// empty once the case is deleted; IssueNumber is 0 without a live linked issue.
type TestResult struct {
	ID          string `json:"id"`
	RunID       string `json:"run_id"`
	ProjectID   string `json:"project_id"`
	CaseID      string `json:"case_id"`
	SuiteName   string `json:"suite_name"`
	CaseTitle   string `json:"case_title"`
	Steps       string `json:"steps"`
	Status      string `json:"status"`
	Note        string `json:"note"`
	IssueID     string `json:"issue_id"`
	IssueNumber int64  `json:"issue_number"`
	UpdatedBy   string `json:"updated_by"`
	UpdateAt    int64  `json:"update_at"`
}

// TestResultPatch updates only the non-nil fields. IssueNumber 0 clears the link.
type TestResultPatch struct {
	Status      *string
	Note        *string
	IssueNumber *int64
}

func scanTestRun(sc interface{ Scan(...any) error }) (*TestRunSummary, error) {
	var r TestRunSummary
	err := sc.Scan(&r.ID, &r.ProjectID, &r.Name, &r.CreatedBy, &r.CreateAt,
		&r.Counts.Untested, &r.Counts.Passed, &r.Counts.Failed, &r.Counts.Blocked)
	return &r, err
}

func scanTestResult(sc interface{ Scan(...any) error }) (*TestResult, error) {
	var r TestResult
	err := sc.Scan(&r.ID, &r.RunID, &r.ProjectID, &r.CaseID, &r.SuiteName, &r.CaseTitle, &r.Steps, &r.Status, &r.Note,
		&r.IssueID, &r.IssueNumber, &r.UpdatedBy, &r.UpdateAt)
	return &r, err
}

// CreateTestRun inserts run and a snapshot of the cases of the given suites
// (all suites of the project when suiteIDs is empty) in one transaction. It
// fills ID, Name (trimmed) and CreateAt.
func (s *Store) CreateTestRun(ctx context.Context, run *TestRun, suiteIDs []string) (*TestRunSummary, error) {
	name := strings.TrimSpace(run.Name)
	if n := utf8.RuneCountInString(name); n < 1 || n > maxTestRunName {
		return nil, invalid("name", fmt.Sprintf("must be between 1 and %d characters", maxTestRunName))
	}
	if err := validText("name", name); err != nil {
		return nil, err
	}
	ids := slices.Compact(slices.Sorted(slices.Values(suiteIDs)))

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	var one int
	err = tx.QueryRowContext(ctx, `SELECT 1 FROM wb_projects WHERE id = $1 AND delete_at = 0 FOR SHARE`, run.ProjectID).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if len(ids) > 0 {
		var found int
		if err = tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM wb_test_suites WHERE project_id = $1 AND id = ANY($2)`,
			run.ProjectID, pq.Array(ids)).Scan(&found); err != nil {
			return nil, err
		}
		if found != len(ids) {
			return nil, invalid("suite_ids", "must be suites of the project")
		}
	}

	id, now := model.NewId(), model.GetMillis()
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_test_runs (id, project_id, name, created_by, create_at) VALUES ($1,$2,$3,$4,$5)`,
		id, run.ProjectID, name, run.CreatedBy, now); err != nil {
		return nil, err
	}
	// The result id is derived from run and case: 26 characters, unique per run.
	res, err := tx.ExecContext(ctx, `INSERT INTO wb_test_results (id, run_id, case_id, suite_name, case_title, steps, update_at)
		SELECT substr(md5($1::text || c.id), 1, 26), $1::varchar, c.id, s.name, c.title, c.steps, $2::bigint
		FROM wb_test_cases c JOIN wb_test_suites s ON s.id = c.suite_id
		WHERE s.project_id = $3 AND ($4::boolean OR s.id = ANY($5)) LIMIT $6`,
		id, now, run.ProjectID, len(ids) == 0, pq.Array(ids), maxTestRunCases+1)
	if err != nil {
		return nil, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return nil, err
	}
	if n < 1 || n > maxTestRunCases {
		return nil, invalid("suite_ids", fmt.Sprintf("must select between 1 and %d cases", maxTestRunCases))
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	run.ID, run.Name, run.CreateAt = id, name, now
	return &TestRunSummary{TestRun: *run, Counts: TestRunCounts{Untested: int(n)}}, nil
}

// ListTestRuns returns the newest 200 runs of a project.
func (s *Store) ListTestRuns(ctx context.Context, projectID string) ([]*TestRunSummary, error) {
	rows, err := s.db.QueryContext(ctx, testRunSelect+` WHERE u.project_id = $1 GROUP BY u.id ORDER BY u.create_at DESC, u.id LIMIT $2`, projectID, testRunLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*TestRunSummary{}
	for rows.Next() {
		r, err := scanTestRun(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// GetTestRun returns a run and its results ordered by suite name and case title.
func (s *Store) GetTestRun(ctx context.Context, id string) (*TestRunSummary, []*TestResult, error) {
	run, err := scanTestRun(s.db.QueryRowContext(ctx, testRunSelect+` WHERE u.id = $1 GROUP BY u.id`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil, ErrNotFound
	}
	if err != nil {
		return nil, nil, err
	}
	rows, err := s.db.QueryContext(ctx, testResultSelect+` WHERE r.run_id = $1 ORDER BY r.suite_name COLLATE "C", r.case_title COLLATE "C", r.id`, id)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	out := []*TestResult{}
	for rows.Next() {
		r, err := scanTestResult(rows)
		if err != nil {
			return nil, nil, err
		}
		out = append(out, r)
	}
	return run, out, rows.Err()
}

// DeleteTestRun removes a run and its results.
func (s *Store) DeleteTestRun(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM wb_test_runs WHERE id = $1`, id)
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

// GetTestResult returns one result.
func (s *Store) GetTestResult(ctx context.Context, id string) (*TestResult, error) {
	r, err := scanTestResult(s.db.QueryRowContext(ctx, testResultSelect+` WHERE r.id = $1`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return r, nil
}

// PatchTestResult updates the non-nil fields of a result. An empty patch returns
// the result unchanged; a real change sets updated_by and update_at.
func (s *Store) PatchTestResult(ctx context.Context, id string, p TestResultPatch, userID string) (*TestResult, error) {
	sets, args := []string{}, []any{id}
	set := func(col string, v any) {
		args = append(args, v)
		sets = append(sets, fmt.Sprintf("%s = $%d", col, len(args)))
	}
	if p.Status != nil {
		if !slices.Contains([]string{"untested", "passed", "failed", "blocked"}, *p.Status) {
			return nil, invalid("status", "must be untested, passed, failed or blocked")
		}
		set("status", *p.Status)
	}
	if p.Note != nil {
		note := strings.TrimSpace(*p.Note)
		if utf8.RuneCountInString(note) > maxTestNote {
			return nil, invalid("note", fmt.Sprintf("must be at most %d characters", maxTestNote))
		}
		if err := validText("note", note); err != nil {
			return nil, err
		}
		set("note", note)
	}
	cur, err := s.GetTestResult(ctx, id)
	if err != nil {
		return nil, err
	}
	if p.IssueNumber != nil {
		var issueID sql.NullString
		if *p.IssueNumber != 0 {
			err = s.db.QueryRowContext(ctx, `SELECT id FROM wb_issues WHERE project_id = $1 AND number = $2 AND delete_at = 0`,
				cur.ProjectID, *p.IssueNumber).Scan(&issueID)
			if errors.Is(err, sql.ErrNoRows) {
				return nil, invalid("issue_number", "is not an issue of the project")
			}
			if err != nil {
				return nil, err
			}
		}
		set("issue_id", issueID)
	}
	if len(sets) == 0 {
		return cur, nil
	}
	set("updated_by", userID)
	set("update_at", model.GetMillis())
	// A result deleted meanwhile is reported by the read below.
	if _, err = s.db.ExecContext(ctx, `UPDATE wb_test_results SET `+strings.Join(sets, ", ")+` WHERE id = $1`, args...); err != nil {
		return nil, err
	}
	return s.GetTestResult(ctx, id)
}
