package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxSprintWeeks    = 4
	maxSprintLeadDays = 28
	maxListedSprints  = 100
	sprintCols        = `id, project_id, number, start_at, end_at, closed_at`
	projectSprintIDs  = `(SELECT id FROM wb_sprints WHERE project_id = $1)`
	// Not an IN list: that joins, and a row whose status changed while the
	// statement waited for it would be rechecked against the old status.
	unfinished = `(SELECT category FROM wb_statuses WHERE id = status_id) NOT IN ('completed', 'canceled')`
)

// SprintSettings exists only while a project's sprints are on.
type SprintSettings struct {
	ProjectID   string `json:"project_id"`
	LengthWeeks int    `json:"length_weeks"`
	Timezone    string `json:"timezone"`
	CreatedBy   string `json:"created_by"`
	CreateAt    int64  `json:"create_at"`
	UpdateAt    int64  `json:"update_at"`
}

// Sprint runs from StartAt up to, not including, EndAt. ClosedAt is 0 while it
// is open.
type Sprint struct {
	ID        string `json:"id"`
	ProjectID string `json:"project_id"`
	Number    int    `json:"number"`
	StartAt   int64  `json:"start_at"`
	EndAt     int64  `json:"end_at"`
	ClosedAt  int64  `json:"closed_at"`
}

// Sprints is a project's sprint state. Settings is nil while sprints are off;
// Items holds the newest sprints, highest number first.
type Sprints struct {
	Settings *SprintSettings `json:"settings"`
	Items    []*Sprint       `json:"items"`
}

func scanSprint(sc interface{ Scan(...any) error }) (*Sprint, error) {
	var sp Sprint
	err := sc.Scan(&sp.ID, &sp.ProjectID, &sp.Number, &sp.StartAt, &sp.EndAt, &sp.ClosedAt)
	return &sp, err
}

func querySprints(ctx context.Context, q interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}, where string, args ...any) ([]*Sprint, error) {
	rows, err := q.QueryContext(ctx, `SELECT `+sprintCols+` FROM wb_sprints WHERE `+where, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Sprint{}
	for rows.Next() {
		sp, err := scanSprint(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, sp)
	}
	return out, rows.Err()
}

// dayStart is the instant a calendar day begins in loc; d may overflow the
// month. Where a clock change skips midnight, the day starts when the clock
// resumes; where midnight happens twice, at the first one.
func dayStart(loc *time.Location, y int, m time.Month, d int) time.Time {
	return wallTime(loc, y, m, d, 0, 0, 0, 0)
}

// sprintEnd is the start of the day weeks after the day startAt falls on.
func sprintEnd(startAt int64, weeks int, loc *time.Location) int64 {
	y, m, d := time.UnixMilli(startAt).In(loc).Date()
	return dayStart(loc, y, m, d+7*weeks).UnixMilli()
}

func validSprintWeeks(weeks int) error {
	if weeks < 1 || weeks > maxSprintWeeks {
		return invalid("length_weeks", "must be 1-4")
	}
	return nil
}

// GetSprints returns a project's settings and its newest 100 sprints.
func (s *Store) GetSprints(ctx context.Context, projectID string) (*Sprints, error) {
	if !model.IsValidId(projectID) {
		return nil, invalid("project_id", "must be a valid id")
	}
	out := &Sprints{}
	var set SprintSettings
	err := s.db.QueryRowContext(ctx, `SELECT project_id, length_weeks, timezone, created_by, create_at, update_at FROM wb_sprint_settings WHERE project_id = $1`, projectID).
		Scan(&set.ProjectID, &set.LengthWeeks, &set.Timezone, &set.CreatedBy, &set.CreateAt, &set.UpdateAt)
	switch {
	case err == nil:
		out.Settings = &set
	case !errors.Is(err, sql.ErrNoRows):
		return nil, err
	}
	if out.Items, err = querySprints(ctx, s.db, `project_id = $1 ORDER BY number DESC LIMIT $2`, projectID, maxListedSprints); err != nil {
		return nil, err
	}
	return out, nil
}

func insertSprint(ctx context.Context, tx *sql.Tx, projectID string, number int, startAt, endAt int64) (*Sprint, error) {
	sp := &Sprint{ID: model.NewId(), ProjectID: projectID, Number: number, StartAt: startAt, EndAt: endAt}
	_, err := tx.ExecContext(ctx, `INSERT INTO wb_sprints (`+sprintCols+`) VALUES ($1,$2,$3,$4,$5,$6)`,
		sp.ID, sp.ProjectID, sp.Number, sp.StartAt, sp.EndAt, sp.ClosedAt)
	return sp, err
}

// EnableSprints turns sprints on: the first one starts on firstDay
// (YYYY-MM-DD in timezone), from today to 28 days ahead, and the next one
// follows it. Numbers continue after earlier sprints.
func (s *Store) EnableSprints(ctx context.Context, projectID, userID string, lengthWeeks int, firstDay, timezone string, now int64) (err error) {
	defer func() { err = retryable(err) }()
	if !model.IsValidId(projectID) {
		return invalid("project_id", "must be a valid id")
	}
	if !model.IsValidId(userID) {
		return invalid("user_id", "must be a valid id")
	}
	if err = validSprintWeeks(lengthWeeks); err != nil {
		return err
	}
	if ValidEventTZ(timezone) != nil {
		return invalid("timezone", "unknown time zone")
	}
	loc, err := time.LoadLocation(timezone)
	if err != nil {
		return err
	}
	first, err := time.Parse(time.DateOnly, firstDay)
	if err != nil {
		return invalid("first_day", "must be a date as YYYY-MM-DD")
	}
	y, m, d := time.UnixMilli(now).In(loc).Date()
	today := time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
	if first.Before(today) || first.After(today.AddDate(0, 0, maxSprintLeadDays)) {
		return invalid("first_day", "must be from today to 28 days ahead")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err = s.projectExists(ctx, tx, projectID); err != nil {
		return err
	}
	// The primary key makes a concurrent second call wait, then fail.
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_sprint_settings (project_id, length_weeks, timezone, created_by, create_at, update_at) VALUES ($1,$2,$3,$4,$5,$5)`,
		projectID, lengthWeeks, timezone, userID, now); err != nil {
		var pqErr *pq.Error
		if errors.As(err, &pqErr) && pqErr.Code == "23505" {
			return fmt.Errorf("%w: sprints are already on", ErrConflict)
		}
		return err
	}
	var last int
	if err = tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(number), 0) FROM wb_sprints WHERE project_id = $1`, projectID).Scan(&last); err != nil {
		return err
	}
	start := dayStart(loc, first.Year(), first.Month(), first.Day()).UnixMilli()
	for n := 1; n <= 2; n++ {
		end := sprintEnd(start, lengthWeeks, loc)
		if _, err = insertSprint(ctx, tx, projectID, last+n, start, end); err != nil {
			return err
		}
		start = end
	}
	return tx.Commit()
}

// lockSprintSettings row-locks the settings of a live project. Every change to
// sprints that are on starts here. ErrNotFound means they are off.
func lockSprintSettings(ctx context.Context, tx *sql.Tx, projectID string) (*SprintSettings, *time.Location, error) {
	set := &SprintSettings{ProjectID: projectID}
	if err := tx.QueryRowContext(ctx, `SELECT s.length_weeks, s.timezone FROM wb_sprint_settings s JOIN wb_projects p ON p.id = s.project_id
		WHERE s.project_id = $1 AND p.delete_at = 0 FOR UPDATE OF s`, projectID).Scan(&set.LengthWeeks, &set.Timezone); err != nil {
		return nil, nil, notFoundIf(err)
	}
	loc, err := time.LoadLocation(set.Timezone)
	return set, loc, err
}

// rollSprintsTx closes every open sprint that has ended, oldest first, moving
// unfinished issues on. The caller holds the settings lock, so two sprints are
// open. Locks go settings, issues (id order), sprints.
func rollSprintsTx(ctx context.Context, tx *sql.Tx, set *SprintSettings, loc *time.Location, now int64) (bool, error) {
	open, err := querySprints(ctx, tx, `project_id = $1 AND closed_at = 0 ORDER BY number`, set.ProjectID)
	if err != nil {
		return false, err
	}
	rolled := false
	for open[0].EndAt <= now {
		cur, next := open[0], open[1]
		// Includes issues reopened in an earlier sprint.
		moving := `project_id = $1 AND sprint_id IN (SELECT id FROM wb_sprints WHERE project_id = $1 AND number <= $2) AND ` + unfinished
		if err = lockIssues(ctx, tx, `SELECT id FROM wb_issues WHERE `+moving+` ORDER BY id FOR UPDATE`, set.ProjectID, cur.Number); err != nil {
			return false, err
		}
		// Locks the sprint before the move reads which issues are in it.
		if _, err = tx.ExecContext(ctx, `UPDATE wb_sprints SET closed_at = $2 WHERE id = $1`, cur.ID, now); err != nil {
			return false, err
		}
		if _, err = tx.ExecContext(ctx, `UPDATE wb_issues SET sprint_id = $3, update_at = $4 WHERE `+moving,
			set.ProjectID, cur.Number, next.ID, model.GetMillis()); err != nil {
			return false, err
		}
		after, err := insertSprint(ctx, tx, set.ProjectID, next.Number+1, next.EndAt, sprintEnd(next.EndAt, set.LengthWeeks, loc))
		if err != nil {
			return false, err
		}
		open = []*Sprint{next, after}
		rolled = true
	}
	return rolled, nil
}

// RollSprints catches a project up to now and reports whether anything was
// written. It does nothing when sprints are off or the project is deleted.
func (s *Store) RollSprints(ctx context.Context, projectID string, now int64) (_ bool, err error) {
	defer func() { err = retryable(err) }()
	if !model.IsValidId(projectID) {
		return false, invalid("project_id", "must be a valid id")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback() }()
	set, loc, err := lockSprintSettings(ctx, tx, projectID)
	if errors.Is(err, ErrNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	rolled, err := rollSprintsTx(ctx, tx, set, loc, now)
	if err != nil {
		return false, err
	}
	if err = tx.Commit(); err != nil {
		return false, err
	}
	return rolled, nil
}

// DueSprintProjects lists the live projects with an open sprint that has ended.
func (s *Store) DueSprintProjects(ctx context.Context, now int64) ([]*Project, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+projectCols+` FROM wb_projects WHERE delete_at = 0
		AND id IN (SELECT project_id FROM wb_sprints WHERE closed_at = 0 AND end_at <= $1) ORDER BY id`, now)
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

// SetSprintLength changes the length and re-dates the sprints that have not
// started. The current sprint keeps its end.
func (s *Store) SetSprintLength(ctx context.Context, projectID string, lengthWeeks int, now int64) (err error) {
	defer func() { err = retryable(err) }()
	if !model.IsValidId(projectID) {
		return invalid("project_id", "must be a valid id")
	}
	if err = validSprintWeeks(lengthWeeks); err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	set, loc, err := lockSprintSettings(ctx, tx, projectID)
	if err != nil {
		return err
	}
	// Sprints overdue for a rollover ran at the old length.
	if _, err = rollSprintsTx(ctx, tx, set, loc, now); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `UPDATE wb_sprint_settings SET length_weeks = $2, update_at = $3 WHERE project_id = $1`, projectID, lengthWeeks, now); err != nil {
		return err
	}
	open, err := querySprints(ctx, tx, `project_id = $1 AND closed_at = 0 ORDER BY number`, projectID)
	if err != nil {
		return err
	}
	var prevEnd int64
	for _, sp := range open {
		if sp.StartAt > now {
			if prevEnd != 0 {
				sp.StartAt = prevEnd
			}
			sp.EndAt = sprintEnd(sp.StartAt, lengthWeeks, loc)
			if _, err = tx.ExecContext(ctx, `UPDATE wb_sprints SET start_at = $2, end_at = $3 WHERE id = $1`, sp.ID, sp.StartAt, sp.EndAt); err != nil {
				return err
			}
		}
		prevEnd = sp.EndAt
	}
	return tx.Commit()
}

// DisableSprints turns sprints off. The current sprint closes now. A sprint
// that has not started is deleted (both, before the first day) and every issue
// leaves it. Unfinished issues leave their sprint; finished ones keep it.
func (s *Store) DisableSprints(ctx context.Context, projectID string, now int64) (err error) {
	defer func() { err = retryable(err) }()
	if !model.IsValidId(projectID) {
		return invalid("project_id", "must be a valid id")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	set, loc, err := lockSprintSettings(ctx, tx, projectID)
	if err != nil {
		return err
	}
	// Afterwards exactly the current sprint, if any, has started and is open.
	if _, err = rollSprintsTx(ctx, tx, set, loc, now); err != nil {
		return err
	}
	if err = lockIssues(ctx, tx, `SELECT id FROM wb_issues WHERE project_id = $1 AND (sprint_id IN `+projectSprintIDs+` AND `+unfinished+`
		OR sprint_id IN (SELECT id FROM wb_sprints WHERE project_id = $1 AND closed_at = 0 AND start_at > $2)) ORDER BY id FOR UPDATE`, projectID, now); err != nil {
		return err
	}
	var deleted []string
	if err = tx.QueryRowContext(ctx, `WITH gone AS (DELETE FROM wb_sprints WHERE project_id = $1 AND closed_at = 0 AND start_at > $2 RETURNING id)
		SELECT COALESCE(array_agg(id), '{}') FROM gone`, projectID, now).Scan(pq.Array(&deleted)); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `UPDATE wb_sprints SET closed_at = $2 WHERE project_id = $1 AND closed_at = 0`, projectID, now); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `UPDATE wb_issues SET sprint_id = '', update_at = $3 WHERE project_id = $1
		AND (sprint_id = ANY($2) OR sprint_id IN `+projectSprintIDs+` AND `+unfinished+`)`,
		projectID, pq.Array(deleted), model.GetMillis()); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_sprint_settings WHERE project_id = $1`, projectID); err != nil {
		return err
	}
	return tx.Commit()
}
