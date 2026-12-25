package store

import (
	"context"
	"fmt"
	"unicode/utf8"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxTrackerViews     = 50
	maxTrackerViewQuery = 1000
)

// TrackerView is a saved filter and layout of a project's tracker. Query is the
// browser's filter text; the server does not interpret it.
type TrackerView struct {
	ID        string `json:"id"`
	ProjectID string `json:"project_id"`
	UserID    string `json:"user_id"`
	Name      string `json:"name"`
	Query     string `json:"query"`
	View      string `json:"view"`
	Shared    bool   `json:"shared"`
	CreateAt  int64  `json:"create_at"`
}

const trackerViewCols = `id, project_id, user_id, name, query, view, shared, create_at`

func scanTrackerView(sc interface{ Scan(...any) error }) (*TrackerView, error) {
	var v TrackerView
	err := sc.Scan(&v.ID, &v.ProjectID, &v.UserID, &v.Name, &v.Query, &v.View, &v.Shared, &v.CreateAt)
	return &v, err
}

// ListTrackerViews returns userID's views of a project and the shared ones,
// ordered by lower(name).
func (s *Store) ListTrackerViews(ctx context.Context, projectID, userID string) ([]*TrackerView, error) {
	if !model.IsValidId(projectID) {
		return nil, invalid("project_id", "must be a valid id")
	}
	if !model.IsValidId(userID) {
		return nil, invalid("user_id", "must be a valid id")
	}
	rows, err := s.db.QueryContext(ctx, `SELECT `+trackerViewCols+` FROM wb_tracker_views
		WHERE project_id = $1 AND (user_id = $2 OR shared) ORDER BY lower(name), id`, projectID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*TrackerView{}
	for rows.Next() {
		v, err := scanTrackerView(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// GetTrackerView returns a view userID can see. Someone else's private view is
// ErrNotFound. Who may delete a shared view is the caller's decision.
func (s *Store) GetTrackerView(ctx context.Context, id, userID string) (*TrackerView, error) {
	if !model.IsValidId(id) {
		return nil, invalid("id", "must be a valid id")
	}
	if !model.IsValidId(userID) {
		return nil, invalid("user_id", "must be a valid id")
	}
	v, err := scanTrackerView(s.db.QueryRowContext(ctx, `SELECT `+trackerViewCols+` FROM wb_tracker_views
		WHERE id = $1 AND (user_id = $2 OR shared)`, id, userID))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return v, nil
}

// CreateTrackerView validates v and inserts it. It fills ID, Name and CreateAt.
func (s *Store) CreateTrackerView(ctx context.Context, v *TrackerView) (err error) {
	defer func() { err = retryable(err) }()
	if !model.IsValidId(v.ProjectID) {
		return invalid("project_id", "must be a valid id")
	}
	if !model.IsValidId(v.UserID) {
		return invalid("user_id", "must be a valid id")
	}
	name, err := metaName(v.Name, 64)
	if err != nil {
		return err
	}
	if utf8.RuneCountInString(v.Query) > maxTrackerViewQuery {
		return invalid("query", fmt.Sprintf("must be at most %d characters", maxTrackerViewQuery))
	}
	if err = validText("query", v.Query); err != nil {
		return err
	}
	if v.View != "list" && v.View != "board" && v.View != "table" {
		return invalid("view", "must be list, board or table")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err = tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtext('wb_tracker_views:' || $1::text || ':' || $2::text))`, v.ProjectID, v.UserID); err != nil {
		return err
	}
	if err = s.projectExists(ctx, tx, v.ProjectID); err != nil {
		return err
	}
	var n int
	if err = tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM wb_tracker_views WHERE project_id = $1 AND user_id = $2`, v.ProjectID, v.UserID).Scan(&n); err != nil {
		return err
	}
	if n >= maxTrackerViews {
		return fmt.Errorf("%w: at most %d saved views per project", ErrConflict, maxTrackerViews)
	}
	v.Name, v.ID, v.CreateAt = name, model.NewId(), model.GetMillis()
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_tracker_views (`+trackerViewCols+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
		v.ID, v.ProjectID, v.UserID, v.Name, v.Query, v.View, v.Shared, v.CreateAt); err != nil {
		return err
	}
	return tx.Commit()
}

// DeleteTrackerView removes a view. The caller checks the right to delete it
// with GetTrackerView first.
func (s *Store) DeleteTrackerView(ctx context.Context, id string) error {
	if !model.IsValidId(id) {
		return invalid("id", "must be a valid id")
	}
	res, err := s.db.ExecContext(ctx, `DELETE FROM wb_tracker_views WHERE id = $1`, id)
	if err != nil {
		return err
	}
	return oneRow(res)
}
