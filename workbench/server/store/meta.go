package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
)

var colorRe = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

// Label is a team-scoped tag attachable to issues.
type Label struct {
	ID        string `json:"id"`
	TeamID    string `json:"team_id"`
	Name      string `json:"name"`
	Color     string `json:"color"`
	CreatedBy string `json:"created_by"`
	CreateAt  int64  `json:"create_at"`
	UpdateAt  int64  `json:"update_at"`
}

// Milestone is a project-scoped target with optional start and target dates
// (epoch ms; 0 means unset).
type Milestone struct {
	ID        string `json:"id"`
	ProjectID string `json:"project_id"`
	Name      string `json:"name"`
	StartAt   int64  `json:"start_at"`
	TargetAt  int64  `json:"target_at"`
	CreatedBy string `json:"created_by"`
	CreateAt  int64  `json:"create_at"`
	UpdateAt  int64  `json:"update_at"`
}

// Component is a project-scoped area of work.
type Component struct {
	ID        string `json:"id"`
	ProjectID string `json:"project_id"`
	Name      string `json:"name"`
	CreatedBy string `json:"created_by"`
	CreateAt  int64  `json:"create_at"`
	UpdateAt  int64  `json:"update_at"`
}

// LabelPatch, MilestonePatch and ComponentPatch update only the non-nil fields.
type LabelPatch struct {
	Name  *string
	Color *string
}

type MilestonePatch struct {
	Name     *string
	StartAt  *int64
	TargetAt *int64
}

type ComponentPatch struct {
	Name *string
}

const (
	labelCols     = `id, team_id, name, color, created_by, create_at, update_at`
	milestoneCols = `id, project_id, name, start_at, target_at, created_by, create_at, update_at`
	componentCols = `id, project_id, name, created_by, create_at, update_at`
)

// metaName trims and validates a name of 1..max runes.
func metaName(v string, max int) (string, error) {
	n := strings.TrimSpace(v)
	if n == "" || len([]rune(n)) > max {
		return "", invalid("name", fmt.Sprintf("must be 1-%d characters", max))
	}
	return n, validText("name", n)
}

func metaColor(v string) (string, error) {
	if !colorRe.MatchString(v) {
		return "", invalid("color", "must be #rrggbb")
	}
	return strings.ToLower(v), nil
}

func metaDates(start, target int64) error {
	switch {
	case start < 0 || target < 0:
		return invalid("dates", "must not be negative")
	case start != 0 && target != 0 && start > target:
		return invalid("dates", "start must not be after target")
	}
	return nil
}

// metaErr maps a unique violation to ErrConflict.
func metaErr(err error, what string) error {
	var pqErr *pq.Error
	if errors.As(err, &pqErr) && pqErr.Code == "23505" {
		return fmt.Errorf("%w: %s name already used", ErrConflict, what)
	}
	return err
}

func notFoundIf(err error) error {
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

func (s *Store) projectExists(ctx context.Context, q interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, id string) error {
	var one int
	return notFoundIf(q.QueryRowContext(ctx, `SELECT 1 FROM wb_projects WHERE id = $1 AND delete_at = 0`, id).Scan(&one))
}

// ---- labels ----

func scanLabel(sc interface{ Scan(...any) error }) (*Label, error) {
	var l Label
	err := sc.Scan(&l.ID, &l.TeamID, &l.Name, &l.Color, &l.CreatedBy, &l.CreateAt, &l.UpdateAt)
	return &l, err
}

// CreateLabel validates l and inserts it, filling ID, Name, Color and timestamps.
func (s *Store) CreateLabel(ctx context.Context, l *Label) error {
	if !model.IsValidId(l.TeamID) {
		return invalid("team_id", "must be a valid id")
	}
	if !model.IsValidId(l.CreatedBy) {
		return invalid("created_by", "must be a valid id")
	}
	name, err := metaName(l.Name, 64)
	if err != nil {
		return err
	}
	color, err := metaColor(l.Color)
	if err != nil {
		return err
	}
	l.Name, l.Color = name, color
	l.ID = model.NewId()
	l.CreateAt = model.GetMillis()
	l.UpdateAt = l.CreateAt
	_, err = s.db.ExecContext(ctx, `INSERT INTO wb_labels (`+labelCols+`) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
		l.ID, l.TeamID, l.Name, l.Color, l.CreatedBy, l.CreateAt, l.UpdateAt)
	return metaErr(err, "label")
}

func (s *Store) GetLabel(ctx context.Context, id string) (*Label, error) {
	l, err := scanLabel(s.db.QueryRowContext(ctx, `SELECT `+labelCols+` FROM wb_labels WHERE id = $1`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return l, nil
}

// ListLabels returns a team's labels ordered by lower(name).
func (s *Store) ListLabels(ctx context.Context, teamID string) ([]*Label, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+labelCols+` FROM wb_labels WHERE team_id = $1 ORDER BY lower(name), id`, teamID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Label{}
	for rows.Next() {
		l, err := scanLabel(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// PatchLabel updates name and/or color. An empty patch or one that changes
// nothing writes nothing and leaves update_at unchanged.
func (s *Store) PatchLabel(ctx context.Context, id string, p LabelPatch) (*Label, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	l, err := scanLabel(tx.QueryRowContext(ctx, `SELECT `+labelCols+` FROM wb_labels WHERE id = $1 FOR UPDATE`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	orig := *l
	if p.Name != nil {
		if l.Name, err = metaName(*p.Name, 64); err != nil {
			return nil, err
		}
	}
	if p.Color != nil {
		if l.Color, err = metaColor(*p.Color); err != nil {
			return nil, err
		}
	}
	if *l == orig {
		return l, nil
	}
	l.UpdateAt = model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_labels SET name=$2, color=$3, update_at=$4 WHERE id=$1`, l.ID, l.Name, l.Color, l.UpdateAt); err != nil {
		return nil, metaErr(err, "label")
	}
	return l, tx.Commit()
}

// DeleteLabel removes a label and its issue links, bumping update_at on the
// issues that had it. It returns those issue ids.
func (s *Store) DeleteLabel(ctx context.Context, id string) (_ []string, err error) {
	defer func() { err = retryable(err) }()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	var team string
	if err = tx.QueryRowContext(ctx, `SELECT team_id FROM wb_labels WHERE id = $1`, id).Scan(&team); err != nil {
		return nil, notFoundIf(err)
	}
	const inTeam = `i.project_id IN (SELECT id FROM wb_projects WHERE team_id = $2)`
	if err = lockIssues(ctx, tx, `SELECT i.id FROM wb_issues i JOIN wb_issue_labels il ON il.issue_id = i.id WHERE il.label_id = $1 AND `+inTeam+` ORDER BY i.id FOR UPDATE OF i`, id, team); err != nil {
		return nil, err
	}
	var one string
	if err = tx.QueryRowContext(ctx, `SELECT id FROM wb_labels WHERE id = $1 FOR UPDATE`, id).Scan(&one); err != nil {
		return nil, notFoundIf(err)
	}
	ids, err := bumpIssues(ctx, tx, `UPDATE wb_issues i SET update_at = $3 WHERE i.id IN (SELECT issue_id FROM wb_issue_labels WHERE label_id = $1) AND `+inTeam+` RETURNING i.id`, id, team, model.GetMillis())
	if err != nil {
		return nil, err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_labels WHERE id = $1`, id); err != nil {
		return nil, err
	}
	return ids, tx.Commit()
}

// bumpIssues runs an UPDATE ... RETURNING id statement and returns the ids.
func bumpIssues(ctx context.Context, tx *sql.Tx, q string, args ...any) ([]string, error) {
	rows, err := tx.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := []string{}
	for rows.Next() {
		var i string
		if err := rows.Scan(&i); err != nil {
			return nil, err
		}
		ids = append(ids, i)
	}
	return ids, rows.Err()
}

// ---- milestones ----

func scanMilestone(sc interface{ Scan(...any) error }) (*Milestone, error) {
	var m Milestone
	err := sc.Scan(&m.ID, &m.ProjectID, &m.Name, &m.StartAt, &m.TargetAt, &m.CreatedBy, &m.CreateAt, &m.UpdateAt)
	return &m, err
}

// CreateMilestone validates m and inserts it. The project must exist and not be deleted.
func (s *Store) CreateMilestone(ctx context.Context, m *Milestone) error {
	if !model.IsValidId(m.ProjectID) {
		return invalid("project_id", "must be a valid id")
	}
	if !model.IsValidId(m.CreatedBy) {
		return invalid("created_by", "must be a valid id")
	}
	name, err := metaName(m.Name, 128)
	if err != nil {
		return err
	}
	if err = metaDates(m.StartAt, m.TargetAt); err != nil {
		return err
	}
	if err = s.projectExists(ctx, s.db, m.ProjectID); err != nil {
		return err
	}
	m.Name = name
	m.ID = model.NewId()
	m.CreateAt = model.GetMillis()
	m.UpdateAt = m.CreateAt
	_, err = s.db.ExecContext(ctx, `INSERT INTO wb_milestones (`+milestoneCols+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
		m.ID, m.ProjectID, m.Name, m.StartAt, m.TargetAt, m.CreatedBy, m.CreateAt, m.UpdateAt)
	return metaErr(err, "milestone")
}

func (s *Store) GetMilestone(ctx context.Context, id string) (*Milestone, error) {
	m, err := scanMilestone(s.db.QueryRowContext(ctx, `SELECT `+milestoneCols+` FROM wb_milestones WHERE id = $1`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return m, nil
}

// ListMilestones orders by target date (unset last), then name.
func (s *Store) ListMilestones(ctx context.Context, projectID string) ([]*Milestone, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+milestoneCols+` FROM wb_milestones WHERE project_id = $1 ORDER BY (target_at = 0), target_at, lower(name), id`, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Milestone{}
	for rows.Next() {
		m, err := scanMilestone(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// PatchMilestone updates the non-nil fields; a change-free patch writes nothing.
func (s *Store) PatchMilestone(ctx context.Context, id string, p MilestonePatch) (*Milestone, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	m, err := scanMilestone(tx.QueryRowContext(ctx, `SELECT `+milestoneCols+` FROM wb_milestones WHERE id = $1 FOR UPDATE`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	orig := *m
	if p.Name != nil {
		if m.Name, err = metaName(*p.Name, 128); err != nil {
			return nil, err
		}
	}
	if p.StartAt != nil {
		m.StartAt = *p.StartAt
	}
	if p.TargetAt != nil {
		m.TargetAt = *p.TargetAt
	}
	if err = metaDates(m.StartAt, m.TargetAt); err != nil {
		return nil, err
	}
	if *m == orig {
		return m, nil
	}
	m.UpdateAt = model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_milestones SET name=$2, start_at=$3, target_at=$4, update_at=$5 WHERE id=$1`, m.ID, m.Name, m.StartAt, m.TargetAt, m.UpdateAt); err != nil {
		return nil, metaErr(err, "milestone")
	}
	return m, tx.Commit()
}

// DeleteMilestone removes a milestone, clearing it on its issues (and bumping
// their update_at). It returns those issue ids.
func (s *Store) DeleteMilestone(ctx context.Context, id string) ([]string, error) {
	return s.deleteScoped(ctx, id, "wb_milestones", "milestone_id")
}

// ---- components ----

func scanComponent(sc interface{ Scan(...any) error }) (*Component, error) {
	var c Component
	err := sc.Scan(&c.ID, &c.ProjectID, &c.Name, &c.CreatedBy, &c.CreateAt, &c.UpdateAt)
	return &c, err
}

// CreateComponent validates c and inserts it. The project must exist and not be deleted.
func (s *Store) CreateComponent(ctx context.Context, c *Component) error {
	if !model.IsValidId(c.ProjectID) {
		return invalid("project_id", "must be a valid id")
	}
	if !model.IsValidId(c.CreatedBy) {
		return invalid("created_by", "must be a valid id")
	}
	name, err := metaName(c.Name, 64)
	if err != nil {
		return err
	}
	if err = s.projectExists(ctx, s.db, c.ProjectID); err != nil {
		return err
	}
	c.Name = name
	c.ID = model.NewId()
	c.CreateAt = model.GetMillis()
	c.UpdateAt = c.CreateAt
	_, err = s.db.ExecContext(ctx, `INSERT INTO wb_components (`+componentCols+`) VALUES ($1,$2,$3,$4,$5,$6)`,
		c.ID, c.ProjectID, c.Name, c.CreatedBy, c.CreateAt, c.UpdateAt)
	return metaErr(err, "component")
}

func (s *Store) GetComponent(ctx context.Context, id string) (*Component, error) {
	c, err := scanComponent(s.db.QueryRowContext(ctx, `SELECT `+componentCols+` FROM wb_components WHERE id = $1`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return c, nil
}

func (s *Store) ListComponents(ctx context.Context, projectID string) ([]*Component, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+componentCols+` FROM wb_components WHERE project_id = $1 ORDER BY lower(name), id`, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Component{}
	for rows.Next() {
		c, err := scanComponent(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// PatchComponent renames a component; an unchanged name writes nothing.
func (s *Store) PatchComponent(ctx context.Context, id string, p ComponentPatch) (*Component, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	c, err := scanComponent(tx.QueryRowContext(ctx, `SELECT `+componentCols+` FROM wb_components WHERE id = $1 FOR UPDATE`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	orig := *c
	if p.Name != nil {
		if c.Name, err = metaName(*p.Name, 64); err != nil {
			return nil, err
		}
	}
	if *c == orig {
		return c, nil
	}
	c.UpdateAt = model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_components SET name=$2, update_at=$3 WHERE id=$1`, c.ID, c.Name, c.UpdateAt); err != nil {
		return nil, metaErr(err, "component")
	}
	return c, tx.Commit()
}

// DeleteComponent removes a component, clearing it on its issues (and bumping
// their update_at). It returns those issue ids.
func (s *Store) DeleteComponent(ctx context.Context, id string) ([]string, error) {
	return s.deleteScoped(ctx, id, "wb_components", "component_id")
}

// deleteScoped deletes a milestone/component row after clearing col on issues.
// table and col are package constants, never user input.
func (s *Store) deleteScoped(ctx context.Context, id, table, col string) (_ []string, err error) {
	defer func() { err = retryable(err) }()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	var project string
	if err = tx.QueryRowContext(ctx, `SELECT project_id FROM `+table+` WHERE id = $1`, id).Scan(&project); err != nil {
		return nil, notFoundIf(err)
	}
	if err = lockIssues(ctx, tx, `SELECT id FROM wb_issues WHERE `+col+` = $1 AND project_id = $2 ORDER BY id FOR UPDATE`, id, project); err != nil {
		return nil, err
	}
	var one string
	if err = tx.QueryRowContext(ctx, `SELECT id FROM `+table+` WHERE id = $1 FOR UPDATE`, id).Scan(&one); err != nil {
		return nil, notFoundIf(err)
	}
	ids, err := bumpIssues(ctx, tx, `UPDATE wb_issues SET `+col+` = '', update_at = $3 WHERE `+col+` = $1 AND project_id = $2 RETURNING id`, id, project, model.GetMillis())
	if err != nil {
		return nil, err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM `+table+` WHERE id = $1`, id); err != nil {
		return nil, err
	}
	return ids, tx.Commit()
}

// ErrRetry means the transaction lost a deadlock or serialization race and
// nothing was written; the caller may retry.
var ErrRetry = errors.New("retry")

// retryable maps Postgres deadlock (40P01) and serialization (40001) failures
// to ErrRetry.
func retryable(err error) error {
	var pqErr *pq.Error
	if errors.As(err, &pqErr) && (pqErr.Code == "40P01" || pqErr.Code == "40001") {
		return fmt.Errorf("%w: conflicting update, try again", ErrRetry)
	}
	return err
}

// lockIssues row-locks the issues a query selects, in the order it returns
// them. Deletes call it before locking the meta row so every path locks issue
// rows first, then meta rows.
func lockIssues(ctx context.Context, tx *sql.Tx, q string, args ...any) error {
	rows, err := tx.QueryContext(ctx, q, args...)
	if err != nil {
		return err
	}
	for rows.Next() {
	}
	err = rows.Err()
	_ = rows.Close()
	return err
}
