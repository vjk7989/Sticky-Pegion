package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"

	"github.com/mattermost/mattermost/server/public/model"
)

// Issue is a tracker issue. Number is unique per project and gap-free.
type Issue struct {
	ID          string  `json:"id"`
	ProjectID   string  `json:"project_id"`
	Number      int64   `json:"number"`
	Title       string  `json:"title"`
	Description string  `json:"description"`
	StatusID    string  `json:"status_id"`
	Priority    int     `json:"priority"`
	AssigneeID  string  `json:"assignee_id"`
	ParentID    string  `json:"parent_id"`
	SortOrder   float64 `json:"sort_order"`
	CreatedBy   string  `json:"created_by"`
	CreateAt    int64   `json:"create_at"`
	UpdateAt    int64   `json:"update_at"`
	DeleteAt    int64   `json:"delete_at"`
}

// IssueFilter narrows ListIssues. Nil fields do not filter; an empty ParentID
// pointer selects top-level issues.
type IssueFilter struct {
	StatusID   *string
	AssigneeID *string
	ParentID   *string
	Page       int
	PerPage    int
}

// IssuePatch holds the fields PatchIssue changes; nil fields are untouched.
// An empty AssigneeID or ParentID clears it.
type IssuePatch struct {
	Title       *string
	Description *string
	StatusID    *string
	AssigneeID  *string
	ParentID    *string
	Priority    *int
	SortOrder   *float64
}

const (
	defaultPerPage = 60
	maxPerPage     = 200
	issueCols      = `id, project_id, number, title, description, status_id, priority, assignee_id, parent_id, sort_order, created_by, create_at, update_at, delete_at`
)

var issueKeyRe = regexp.MustCompile(`^([A-Z]{2,5})-([1-9][0-9]{0,17})$`)

type querier interface {
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

func scanIssue(sc interface{ Scan(...any) error }) (*Issue, error) {
	var i Issue
	err := sc.Scan(&i.ID, &i.ProjectID, &i.Number, &i.Title, &i.Description, &i.StatusID, &i.Priority, &i.AssigneeID, &i.ParentID, &i.SortOrder, &i.CreatedBy, &i.CreateAt, &i.UpdateAt, &i.DeleteAt)
	return &i, err
}

func validTitle(t string) (string, error) {
	t = strings.TrimSpace(t)
	if t == "" || len([]rune(t)) > 256 {
		return "", invalid("title", "must be 1-256 characters")
	}
	if err := validText("title", t); err != nil {
		return "", err
	}
	return t, nil
}

func validPriority(p int) error {
	if p < 0 || p > 4 {
		return invalid("priority", "must be 0-4")
	}
	return nil
}

func validAssignee(a string) error {
	if a != "" && !model.IsValidId(a) {
		return invalid("assignee_id", "must be empty or a valid id")
	}
	return nil
}

func checkStatus(ctx context.Context, q querier, projectID, statusID string) error {
	var one int
	err := q.QueryRowContext(ctx, `SELECT 1 FROM wb_statuses WHERE id = $1 AND project_id = $2`, statusID, projectID).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return invalid("status", "does not belong to the project")
	}
	return err
}

// checkParent verifies parentID is a non-deleted issue of projectID. When
// issueID is set it also rejects self-parenting and cycles by walking up the
// parent chain from parentID.
func checkParent(ctx context.Context, q querier, projectID, issueID, parentID string) error {
	if parentID == "" {
		return nil
	}
	if parentID == issueID {
		return invalid("parent", "cannot be the issue itself")
	}
	cur := parentID
	for depth := 0; cur != ""; depth++ {
		if depth > 1000 {
			return invalid("parent", "chain too deep")
		}
		var proj, next string
		err := q.QueryRowContext(ctx, `SELECT project_id, parent_id FROM wb_issues WHERE id = $1 AND delete_at = 0`, cur).Scan(&proj, &next)
		if errors.Is(err, sql.ErrNoRows) {
			if depth == 0 {
				return invalid("parent", "does not exist")
			}
			return nil
		}
		if err != nil {
			return err
		}
		if depth == 0 && proj != projectID {
			return invalid("parent", "belongs to another project")
		}
		if issueID != "" && next == issueID {
			return invalid("parent", "would create a cycle")
		}
		cur = next
	}
	return nil
}

// CreateIssue validates i and inserts it with the next project number in one
// transaction. It fills ID, Number and the timestamps.
func (s *Store) CreateIssue(ctx context.Context, i *Issue) error {
	title, err := validTitle(i.Title)
	if err != nil {
		return err
	}
	switch {
	case !model.IsValidId(i.ProjectID):
		return ErrNotFound
	case !model.IsValidId(i.CreatedBy):
		return invalid("created_by", "must be a valid id")
	case !model.IsValidId(i.StatusID):
		return invalid("status", "must be a valid id")
	}
	if err = validText("description", i.Description); err != nil {
		return err
	}
	if err = validPriority(i.Priority); err != nil {
		return err
	}
	if err = validAssignee(i.AssigneeID); err != nil {
		return err
	}
	if i.ParentID != "" && !model.IsValidId(i.ParentID) {
		return invalid("parent", "must be empty or a valid id")
	}
	i.Title = title
	i.ID = model.NewId()
	i.CreateAt = model.GetMillis()
	i.UpdateAt = i.CreateAt
	i.DeleteAt = 0

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	// The UPDATE row-locks the project, serializing concurrent creates.
	err = tx.QueryRowContext(ctx, `UPDATE wb_projects SET seq = seq + 1, update_at = $2 WHERE id = $1 AND delete_at = 0 RETURNING seq`,
		i.ProjectID, i.CreateAt).Scan(&i.Number)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if err = checkStatus(ctx, tx, i.ProjectID, i.StatusID); err != nil {
		return err
	}
	if err = checkParent(ctx, tx, i.ProjectID, "", i.ParentID); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO wb_issues (`+issueCols+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
		i.ID, i.ProjectID, i.Number, i.Title, i.Description, i.StatusID, i.Priority, i.AssigneeID, i.ParentID, i.SortOrder, i.CreatedBy, i.CreateAt, i.UpdateAt, i.DeleteAt)
	if err != nil {
		return err
	}
	return tx.Commit()
}

// GetIssue returns a non-deleted issue.
func (s *Store) GetIssue(ctx context.Context, id string) (*Issue, error) {
	i, err := scanIssue(s.db.QueryRowContext(ctx, `SELECT `+issueCols+` FROM wb_issues WHERE id = $1 AND delete_at = 0`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return i, nil
}

// GetIssueByKey resolves a key such as "ABC-12" within a team.
func (s *Store) GetIssueByKey(ctx context.Context, teamID, key string) (*Issue, error) {
	m := issueKeyRe.FindStringSubmatch(key)
	if m == nil {
		return nil, invalid("key", "must look like ABC-12")
	}
	number, err := strconv.ParseInt(m[2], 10, 64)
	if err != nil {
		return nil, invalid("key", "number out of range")
	}
	cols := "i." + strings.ReplaceAll(issueCols, ", ", ", i.")
	i, err := scanIssue(s.db.QueryRowContext(ctx, `SELECT `+cols+` FROM wb_issues i JOIN wb_projects p ON p.id = i.project_id
		WHERE p.team_id = $1 AND p.identifier = $2 AND p.delete_at = 0 AND i.number = $3 AND i.delete_at = 0`, teamID, m[1], number))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return i, nil
}

// ListIssues returns a project's non-deleted issues ordered by sort_order then
// number. PerPage defaults to 60 and is capped at 200.
func (s *Store) ListIssues(ctx context.Context, projectID string, f IssueFilter) ([]*Issue, error) {
	q := `SELECT ` + issueCols + ` FROM wb_issues WHERE project_id = $1 AND delete_at = 0`
	args := []any{projectID}
	add := func(col string, v *string) {
		if v != nil {
			args = append(args, *v)
			q += fmt.Sprintf(" AND %s = $%d", col, len(args))
		}
	}
	add("status_id", f.StatusID)
	add("assignee_id", f.AssigneeID)
	add("parent_id", f.ParentID)
	perPage := f.PerPage
	if perPage <= 0 {
		perPage = defaultPerPage
	}
	if perPage > maxPerPage {
		perPage = maxPerPage
	}
	page := f.Page
	if page < 0 {
		page = 0
	}
	if page > math.MaxInt/perPage {
		return []*Issue{}, nil // the offset would overflow: nothing lives there
	}
	args = append(args, perPage, page*perPage)
	q += fmt.Sprintf(" ORDER BY sort_order, number LIMIT $%d OFFSET $%d", len(args)-1, len(args))

	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Issue{}
	for rows.Next() {
		i, err := scanIssue(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, i)
	}
	return out, rows.Err()
}

// PatchIssue applies p with the same validation as CreateIssue, rejects parent
// cycles, bumps update_at and returns the updated issue. An empty patch writes
// nothing and returns the issue with its update_at unchanged.
func (s *Store) PatchIssue(ctx context.Context, id string, p IssuePatch) (*Issue, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	i, err := scanIssue(tx.QueryRowContext(ctx, `SELECT `+issueCols+` FROM wb_issues WHERE id = $1 AND delete_at = 0 FOR UPDATE`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if p == (IssuePatch{}) {
		return i, nil // empty patch: nothing written, update_at unchanged
	}
	if p.Title != nil {
		if i.Title, err = validTitle(*p.Title); err != nil {
			return nil, err
		}
	}
	if p.Description != nil {
		if err = validText("description", *p.Description); err != nil {
			return nil, err
		}
		i.Description = *p.Description
	}
	if p.Priority != nil {
		if err = validPriority(*p.Priority); err != nil {
			return nil, err
		}
		i.Priority = *p.Priority
	}
	if p.AssigneeID != nil {
		if err = validAssignee(*p.AssigneeID); err != nil {
			return nil, err
		}
		i.AssigneeID = *p.AssigneeID
	}
	if p.SortOrder != nil {
		i.SortOrder = *p.SortOrder
	}
	if p.StatusID != nil {
		if err = checkStatus(ctx, tx, i.ProjectID, *p.StatusID); err != nil {
			return nil, err
		}
		i.StatusID = *p.StatusID
	}
	if p.ParentID != nil {
		if *p.ParentID != "" && !model.IsValidId(*p.ParentID) {
			return nil, invalid("parent", "must be empty or a valid id")
		}
		if err = checkParent(ctx, tx, i.ProjectID, i.ID, *p.ParentID); err != nil {
			return nil, err
		}
		i.ParentID = *p.ParentID
	}
	i.UpdateAt = model.GetMillis()
	_, err = tx.ExecContext(ctx, `UPDATE wb_issues SET title=$2, description=$3, status_id=$4, priority=$5, assignee_id=$6, parent_id=$7, sort_order=$8, update_at=$9 WHERE id=$1`,
		i.ID, i.Title, i.Description, i.StatusID, i.Priority, i.AssigneeID, i.ParentID, i.SortOrder, i.UpdateAt)
	if err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return i, nil
}

// DeleteIssue soft deletes an issue. Children keep their parent_id and are
// still listed; that is acceptable for the MVP.
func (s *Store) DeleteIssue(ctx context.Context, id string) error {
	now := model.GetMillis()
	res, err := s.db.ExecContext(ctx, `UPDATE wb_issues SET delete_at = $1, update_at = $1 WHERE id = $2 AND delete_at = 0`, now, id)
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
