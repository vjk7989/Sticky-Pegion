package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxDeptDepth  = 10
	maxDeptName   = 128
	deptCols      = `id, team_id, parent_id, name, head_user_id, create_at, update_at`
	deptListLimit = 1000
)

// Department is a team department. An empty ParentID is a top-level department.
type Department struct {
	ID         string `json:"id"`
	TeamID     string `json:"team_id"`
	ParentID   string `json:"parent_id"`
	Name       string `json:"name"`
	HeadUserID string `json:"head_user_id"`
	CreateAt   int64  `json:"create_at"`
	UpdateAt   int64  `json:"update_at"`
}

// DepartmentPatch updates only the non-nil fields.
type DepartmentPatch struct {
	Name       *string
	ParentID   *string
	HeadUserID *string
}

func scanDepartment(sc interface{ Scan(...any) error }) (*Department, error) {
	var d Department
	err := sc.Scan(&d.ID, &d.TeamID, &d.ParentID, &d.Name, &d.HeadUserID, &d.CreateAt, &d.UpdateAt)
	return &d, err
}

func validDeptName(v string) (string, error) {
	n := strings.TrimSpace(v)
	if n == "" || utf8.RuneCountInString(n) > maxDeptName {
		return "", invalid("name", fmt.Sprintf("must be 1-%d characters", maxDeptName))
	}
	return n, validText("name", n)
}

func validDeptHead(v string) error {
	if v != "" && !model.IsValidId(v) {
		return invalid("head_user_id", "must be empty or a valid id")
	}
	return nil
}

// deptDepth returns the team and tree depth (top level = 1) of a department.
func deptDepth(ctx context.Context, q dbq, id string) (team string, depth int, err error) {
	err = q.QueryRowContext(ctx, `WITH RECURSIVE up AS (
			SELECT id, parent_id, team_id, 1 AS d FROM wb_departments WHERE id = $1
			UNION ALL
			SELECT p.id, p.parent_id, p.team_id, up.d + 1 FROM wb_departments p JOIN up ON p.id = up.parent_id WHERE up.d < 100)
		SELECT (SELECT team_id FROM up WHERE d = 1), max(d) FROM up HAVING count(*) > 0`, id).Scan(&team, &depth)
	return team, depth, notFoundIf(err)
}

// deptSubtree returns the ids of a department and its descendants, and the
// height of the subtree (a leaf is 1).
func deptSubtree(ctx context.Context, q dbq, id string) ([]string, int, error) {
	rows, err := q.QueryContext(ctx, `WITH RECURSIVE sub AS (
			SELECT id, 1 AS d FROM wb_departments WHERE id = $1
			UNION ALL
			SELECT c.id, sub.d + 1 FROM wb_departments c JOIN sub ON c.parent_id = sub.id WHERE sub.d < 100)
		SELECT id, d FROM sub`, id)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	var ids []string
	height := 0
	for rows.Next() {
		var i string
		var d int
		if err := rows.Scan(&i, &d); err != nil {
			return nil, 0, err
		}
		ids = append(ids, i)
		height = max(height, d)
	}
	return ids, height, rows.Err()
}

// checkDeptParent verifies parentID is empty or a department of the team and
// that a subtree of the given height placed under it stays within the limit.
func checkDeptParent(ctx context.Context, q dbq, teamID, parentID string, height int) error {
	if parentID == "" {
		if height > maxDeptDepth {
			return invalid("parent", "tree is too deep")
		}
		return nil
	}
	if !model.IsValidId(parentID) {
		return invalid("parent_id", "must be empty or a valid id")
	}
	team, depth, err := deptDepth(ctx, q, parentID)
	if errors.Is(err, ErrNotFound) {
		return invalid("parent", "does not exist")
	}
	if err != nil {
		return err
	}
	if team != teamID {
		return invalid("parent", "belongs to another team")
	}
	if depth+height > maxDeptDepth {
		return invalid("parent", fmt.Sprintf("tree would be deeper than %d levels", maxDeptDepth))
	}
	return nil
}

// ListDepartments lists a team's departments by name, at most 1000.
func (s *Store) ListDepartments(ctx context.Context, teamID string) ([]*Department, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+deptCols+` FROM wb_departments WHERE team_id = $1 ORDER BY lower(name) COLLATE "C", id LIMIT $2`, teamID, deptListLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Department{}
	for rows.Next() {
		d, err := scanDepartment(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

// GetDepartment returns a department or ErrNotFound.
func (s *Store) GetDepartment(ctx context.Context, id string) (*Department, error) {
	d, err := scanDepartment(s.db.QueryRowContext(ctx, `SELECT `+deptCols+` FROM wb_departments WHERE id = $1`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return d, nil
}

// CreateDepartment validates d and inserts it. Names are unique per team,
// case-insensitively. It fills ID, Name and the timestamps.
func (s *Store) CreateDepartment(ctx context.Context, d *Department) error {
	if !model.IsValidId(d.TeamID) {
		return invalid("team_id", "must be a valid id")
	}
	name, err := validDeptName(d.Name)
	if err != nil {
		return err
	}
	if err = validDeptHead(d.HeadUserID); err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if d.ParentID != "" && model.IsValidId(d.ParentID) {
		// Share-lock the parent so a concurrent delete cannot orphan the new department.
		if _, err = tx.ExecContext(ctx, `SELECT 1 FROM wb_departments WHERE id = $1 FOR SHARE`, d.ParentID); err != nil {
			return retryable(err)
		}
	}
	if err = checkDeptParent(ctx, tx, d.TeamID, d.ParentID, 1); err != nil {
		return err
	}
	d.Name, d.ID = name, model.NewId()
	d.CreateAt = model.GetMillis()
	d.UpdateAt = d.CreateAt
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_departments (`+deptCols+`) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
		d.ID, d.TeamID, d.ParentID, d.Name, d.HeadUserID, d.CreateAt, d.UpdateAt); err != nil {
		return retryable(metaErr(err, "department"))
	}
	return tx.Commit()
}

// PatchDepartment renames, moves and/or changes the head of a department. A
// move is rejected when the target is inside its own subtree or makes the
// tree too deep.
func (s *Store) PatchDepartment(ctx context.Context, id string, p DepartmentPatch) (*Department, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	d, err := scanDepartment(tx.QueryRowContext(ctx, `SELECT `+deptCols+` FROM wb_departments WHERE id = $1 FOR UPDATE`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	orig := *d
	if p.Name != nil {
		if d.Name, err = validDeptName(*p.Name); err != nil {
			return nil, err
		}
	}
	if p.HeadUserID != nil {
		if err = validDeptHead(*p.HeadUserID); err != nil {
			return nil, err
		}
		d.HeadUserID = *p.HeadUserID
	}
	if p.ParentID != nil && *p.ParentID != d.ParentID {
		if *p.ParentID == id {
			return nil, invalid("parent", "cannot be the department itself")
		}
		ids, height, err := deptSubtree(ctx, tx, id)
		if err != nil {
			return nil, err
		}
		for _, sub := range ids {
			if sub == *p.ParentID {
				return nil, invalid("parent", "would create a cycle")
			}
		}
		if err = checkDeptParent(ctx, tx, d.TeamID, *p.ParentID, height); err != nil {
			return nil, err
		}
		d.ParentID = *p.ParentID
	}
	if *d == orig {
		return d, nil
	}
	d.UpdateAt = model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_departments SET parent_id=$2, name=$3, head_user_id=$4, update_at=$5 WHERE id=$1`,
		d.ID, d.ParentID, d.Name, d.HeadUserID, d.UpdateAt); err != nil {
		return nil, retryable(metaErr(err, "department"))
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return d, nil
}

// DeleteDepartment hard-deletes a department and clears it from HR profiles.
// It is ErrConflict while sub-departments remain.
func (s *Store) DeleteDepartment(ctx context.Context, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var one string
	if err = tx.QueryRowContext(ctx, `SELECT id FROM wb_departments WHERE id = $1 FOR UPDATE`, id).Scan(&one); err != nil {
		return notFoundIf(err)
	}
	var n int
	if err = tx.QueryRowContext(ctx, `SELECT count(*) FROM wb_departments WHERE parent_id = $1`, id).Scan(&n); err != nil {
		return err
	}
	if n > 0 {
		return fmt.Errorf("%w: %s", ErrConflict, "department has sub-departments")
	}
	if _, err = tx.ExecContext(ctx, `UPDATE wb_hr_profiles SET department_id = '', update_at = $2 WHERE department_id = $1`, id, model.GetMillis()); err != nil {
		return retryable(err)
	}
	if _, err = tx.ExecContext(ctx, `UPDATE wb_vacancies SET department_id = '', update_at = $2 WHERE department_id = $1`, id, model.GetMillis()); err != nil {
		return retryable(err)
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_departments WHERE id = $1`, id); err != nil {
		return retryable(err)
	}
	return tx.Commit()
}
