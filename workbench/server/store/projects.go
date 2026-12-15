package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/lib/pq"

	"github.com/mattermost/mattermost/server/public/model"
)

var (
	// ErrNotFound is returned when a row does not exist or is soft deleted.
	ErrNotFound = errors.New("not found")
	// ErrInvalid wraps validation failures; the message names the field.
	ErrInvalid = errors.New("invalid")
	// ErrConflict is returned on a unique constraint violation.
	ErrConflict = errors.New("conflict")
)

var identifierRe = regexp.MustCompile(`^[A-Z]{2,5}$`)

// Project is a tracker project, scoped to a Mattermost team.
type Project struct {
	ID          string `json:"id"`
	TeamID      string `json:"team_id"`
	Identifier  string `json:"identifier"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Seq         int64  `json:"seq"`
	CreatedBy   string `json:"created_by"`
	CreateAt    int64  `json:"create_at"`
	UpdateAt    int64  `json:"update_at"`
	DeleteAt    int64  `json:"delete_at"`
}

// Status is a workflow column of a project.
type Status struct {
	ID        string `json:"id"`
	ProjectID string `json:"project_id"`
	Name      string `json:"name"`
	Category  string `json:"category"`
	Color     string `json:"color"`
	SortOrder int    `json:"sort_order"`
}

var defaultStatuses = []struct{ name, category, color string }{
	{"Backlog", "backlog", "#95a2b3"},
	{"Todo", "unstarted", "#e2e2e2"},
	{"In Progress", "started", "#f2c94c"},
	{"Done", "completed", "#5e6ad2"},
	{"Canceled", "canceled", "#95a2b3"},
}

const projectCols = `id, team_id, identifier, name, description, seq, created_by, create_at, update_at, delete_at`

func scanProject(sc interface{ Scan(...any) error }) (*Project, error) {
	var p Project
	err := sc.Scan(&p.ID, &p.TeamID, &p.Identifier, &p.Name, &p.Description, &p.Seq, &p.CreatedBy, &p.CreateAt, &p.UpdateAt, &p.DeleteAt)
	return &p, err
}

// validText rejects bytes Postgres cannot store: invalid UTF-8 and NUL.
func validText(field, v string) error {
	if !utf8.ValidString(v) || strings.ContainsRune(v, 0) {
		return invalid(field, "must be valid text without NUL bytes")
	}
	return nil
}

func invalid(field, why string) error {
	return fmt.Errorf("%w: %s %s", ErrInvalid, field, why)
}

// CreateProject validates p, then inserts it and its default statuses in one
// transaction. It fills ID, Name (trimmed), Seq and the timestamps.
func (s *Store) CreateProject(ctx context.Context, p *Project) error {
	name := strings.TrimSpace(p.Name)
	switch {
	case !model.IsValidId(p.TeamID):
		return invalid("team_id", "must be a valid id")
	case !model.IsValidId(p.CreatedBy):
		return invalid("created_by", "must be a valid id")
	case !identifierRe.MatchString(p.Identifier):
		return invalid("identifier", "must be 2-5 uppercase letters")
	case name == "" || len([]rune(name)) > 128:
		return invalid("name", "must be 1-128 characters")
	}
	if err := validText("name", name); err != nil {
		return err
	}
	if err := validText("description", p.Description); err != nil {
		return err
	}
	p.Name = name
	p.ID = model.NewId()
	p.Seq = 0
	p.CreateAt = model.GetMillis()
	p.UpdateAt = p.CreateAt
	p.DeleteAt = 0

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	_, err = tx.ExecContext(ctx, `INSERT INTO wb_projects (`+projectCols+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
		p.ID, p.TeamID, p.Identifier, p.Name, p.Description, p.Seq, p.CreatedBy, p.CreateAt, p.UpdateAt, p.DeleteAt)
	if err != nil {
		var pqErr *pq.Error
		if errors.As(err, &pqErr) && pqErr.Code == "23505" {
			return fmt.Errorf("%w: identifier %q already used in this team", ErrConflict, p.Identifier)
		}
		return err
	}
	for i, d := range defaultStatuses {
		if _, err = tx.ExecContext(ctx, `INSERT INTO wb_statuses (id, project_id, name, category, color, sort_order) VALUES ($1,$2,$3,$4,$5,$6)`,
			model.NewId(), p.ID, d.name, d.category, d.color, i); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// GetProject returns a non-deleted project.
func (s *Store) GetProject(ctx context.Context, id string) (*Project, error) {
	p, err := scanProject(s.db.QueryRowContext(ctx, `SELECT `+projectCols+` FROM wb_projects WHERE id = $1 AND delete_at = 0`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return p, nil
}

// ListProjectsByTeam returns the team's non-deleted projects ordered by name.
func (s *Store) ListProjectsByTeam(ctx context.Context, teamID string) ([]*Project, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+projectCols+` FROM wb_projects WHERE team_id = $1 AND delete_at = 0 ORDER BY name, id`, teamID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Project{}
	for rows.Next() {
		p, err := scanProject(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// ListStatuses returns a project's statuses ordered by sort_order.
func (s *Store) ListStatuses(ctx context.Context, projectID string) ([]*Status, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id, project_id, name, category, color, sort_order FROM wb_statuses WHERE project_id = $1 ORDER BY sort_order, id`, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Status{}
	for rows.Next() {
		var st Status
		if err := rows.Scan(&st.ID, &st.ProjectID, &st.Name, &st.Category, &st.Color, &st.SortOrder); err != nil {
			return nil, err
		}
		out = append(out, &st)
	}
	return out, rows.Err()
}

// DeleteProject soft deletes a project.
func (s *Store) DeleteProject(ctx context.Context, id string) error {
	now := model.GetMillis()
	res, err := s.db.ExecContext(ctx, `UPDATE wb_projects SET delete_at = $1, update_at = $1 WHERE id = $2 AND delete_at = 0`, now, id)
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
