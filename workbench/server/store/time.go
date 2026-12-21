package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	timeReportCols     = `id, issue_id, project_id, user_id, to_char(work_date,'YYYY-MM-DD'), minutes, note, created_by, create_at, update_at`
	maxEstimateMinutes = 59940
	maxReportMinutes   = 1440
	maxTimeNote        = 500
	issueTimeReports   = 500
	projectTimeLimit   = 5000
	maxProjectTimeSpan = 366
	// timeReportLive limits a statement on wb_time_reports to entries of live issues.
	timeReportLive = ` AND EXISTS (SELECT 1 FROM wb_issues i WHERE i.id = wb_time_reports.issue_id AND i.delete_at = 0)`
)

// TimeReport is one work-log entry on an issue. WorkDate is YYYY-MM-DD.
type TimeReport struct {
	ID        string `json:"id"`
	IssueID   string `json:"issue_id"`
	ProjectID string `json:"project_id"`
	UserID    string `json:"user_id"`
	WorkDate  string `json:"work_date"`
	Minutes   int    `json:"minutes"`
	Note      string `json:"note"`
	CreatedBy string `json:"created_by"`
	CreateAt  int64  `json:"create_at"`
	UpdateAt  int64  `json:"update_at"`
}

// IssueTime is the estimate, the total reported time and the newest entries of an issue.
type IssueTime struct {
	EstimateMinutes int           `json:"estimate_minutes"`
	ReportedMinutes int           `json:"reported_minutes"`
	Reports         []*TimeReport `json:"reports"`
}

// TimeReportPatch updates only the non-nil fields.
type TimeReportPatch struct {
	WorkDate *string
	Minutes  *int
	Note     *string
}

// ProjectTimeRow is a TimeReport with the issue it belongs to.
type ProjectTimeRow struct {
	TimeReport
	IssueNumber          int64  `json:"issue_number"`
	IssueTitle           string `json:"issue_title"`
	IssueEstimateMinutes int    `json:"issue_estimate_minutes"`
}

func scanTimeReport(sc interface{ Scan(...any) error }) (*TimeReport, error) {
	var r TimeReport
	err := sc.Scan(&r.ID, &r.IssueID, &r.ProjectID, &r.UserID, &r.WorkDate, &r.Minutes, &r.Note, &r.CreatedBy, &r.CreateAt, &r.UpdateAt)
	return &r, err
}

func validWorkDate(v string) error {
	t, err := parseISODate("work_date", v)
	if err != nil {
		return err
	}
	if t.Year() < 2000 || t.Year() > 2099 {
		return invalid("work_date", "must be in the years 2000 to 2099")
	}
	return nil
}

func validReportMinutes(m int) error {
	if m < 1 || m > maxReportMinutes {
		return invalid("minutes", fmt.Sprintf("must be between 1 and %d", maxReportMinutes))
	}
	return nil
}

// validReportNote trims the note and checks its length and text.
func validReportNote(note *string) error {
	*note = strings.TrimSpace(*note)
	if utf8.RuneCountInString(*note) > maxTimeNote {
		return invalid("note", fmt.Sprintf("must be at most %d characters", maxTimeNote))
	}
	return validText("note", *note)
}

// GetIssueTime returns the estimate, the total reported minutes and the newest 500 entries.
func (s *Store) GetIssueTime(ctx context.Context, issueID string) (*IssueTime, error) {
	var it IssueTime
	err := s.db.QueryRowContext(ctx, `SELECT i.estimate_minutes, COALESCE((SELECT SUM(minutes) FROM wb_time_reports WHERE issue_id = i.id), 0)
		FROM wb_issues i WHERE i.id = $1 AND i.delete_at = 0`, issueID).Scan(&it.EstimateMinutes, &it.ReportedMinutes)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT `+timeReportCols+` FROM wb_time_reports WHERE issue_id = $1
		ORDER BY work_date DESC, create_at DESC, id LIMIT $2`, issueID, issueTimeReports)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	it.Reports = []*TimeReport{}
	for rows.Next() {
		r, err := scanTimeReport(rows)
		if err != nil {
			return nil, err
		}
		it.Reports = append(it.Reports, r)
	}
	return &it, rows.Err()
}

// SetIssueEstimate sets the estimate of a live issue without touching update_at.
func (s *Store) SetIssueEstimate(ctx context.Context, issueID string, minutes int) error {
	if minutes < 0 || minutes > maxEstimateMinutes {
		return invalid("estimate_minutes", fmt.Sprintf("must be between 0 and %d", maxEstimateMinutes))
	}
	res, err := s.db.ExecContext(ctx, `UPDATE wb_issues SET estimate_minutes = $2 WHERE id = $1 AND delete_at = 0`, issueID, minutes)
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

// CreateTimeReport validates r and inserts it for a live issue. It fills ID,
// ProjectID, Note (trimmed) and the timestamps.
func (s *Store) CreateTimeReport(ctx context.Context, r *TimeReport) error {
	if r.UserID == "" {
		return invalid("user_id", "is required")
	}
	if r.CreatedBy == "" {
		return invalid("created_by", "is required")
	}
	if err := validWorkDate(r.WorkDate); err != nil {
		return err
	}
	if err := validReportMinutes(r.Minutes); err != nil {
		return err
	}
	if err := validReportNote(&r.Note); err != nil {
		return err
	}
	id, now := model.NewId(), model.GetMillis()
	var projectID string
	err := s.db.QueryRowContext(ctx, `INSERT INTO wb_time_reports (id, issue_id, project_id, user_id, work_date, minutes, note, created_by, create_at, update_at)
		SELECT $1, i.id, i.project_id, $3, $4::date, $5, $6, $7, $8, $8 FROM wb_issues i WHERE i.id = $2 AND i.delete_at = 0
		RETURNING project_id`, id, r.IssueID, r.UserID, r.WorkDate, r.Minutes, r.Note, r.CreatedBy, now).Scan(&projectID)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	r.ID, r.ProjectID, r.CreateAt, r.UpdateAt = id, projectID, now, now
	return nil
}

// GetTimeReport returns one entry.
func (s *Store) GetTimeReport(ctx context.Context, id string) (*TimeReport, error) {
	r, err := scanTimeReport(s.db.QueryRowContext(ctx, `SELECT `+timeReportCols+` FROM wb_time_reports WHERE id = $1`+timeReportLive, id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return r, nil
}

// PatchTimeReport updates the non-nil fields of an entry. An empty patch
// returns the entry unchanged; a real change bumps update_at.
func (s *Store) PatchTimeReport(ctx context.Context, id string, p TimeReportPatch) (*TimeReport, error) {
	sets, args := []string{}, []any{id}
	if p.WorkDate != nil {
		if err := validWorkDate(*p.WorkDate); err != nil {
			return nil, err
		}
		args = append(args, *p.WorkDate)
		sets = append(sets, fmt.Sprintf("work_date = $%d::date", len(args)))
	}
	if p.Minutes != nil {
		if err := validReportMinutes(*p.Minutes); err != nil {
			return nil, err
		}
		args = append(args, *p.Minutes)
		sets = append(sets, fmt.Sprintf("minutes = $%d", len(args)))
	}
	if p.Note != nil {
		note := *p.Note
		if err := validReportNote(&note); err != nil {
			return nil, err
		}
		args = append(args, note)
		sets = append(sets, fmt.Sprintf("note = $%d", len(args)))
	}
	if len(sets) == 0 {
		return s.GetTimeReport(ctx, id)
	}
	args = append(args, model.GetMillis())
	sets = append(sets, fmt.Sprintf("update_at = $%d", len(args)))
	r, err := scanTimeReport(s.db.QueryRowContext(ctx, `UPDATE wb_time_reports SET `+strings.Join(sets, ", ")+` WHERE id = $1`+timeReportLive+` RETURNING `+timeReportCols, args...))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return r, nil
}

// DeleteTimeReport removes an entry.
func (s *Store) DeleteTimeReport(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM wb_time_reports WHERE id = $1`+timeReportLive, id)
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

// ListProjectTime lists the entries of live issues of a project with work_date
// in [from, to], at most 5000; truncated reports that more exist.
func (s *Store) ListProjectTime(ctx context.Context, projectID, from, to string) ([]*ProjectTimeRow, bool, error) {
	f, err := parseISODate("from", from)
	if err != nil {
		return nil, false, err
	}
	e, err := parseISODate("to", to)
	if err != nil {
		return nil, false, err
	}
	if e.Before(f) {
		return nil, false, invalid("to", "must not be before from")
	}
	if int(e.Sub(f).Hours()/24) > maxProjectTimeSpan {
		return nil, false, invalid("to", fmt.Sprintf("range is at most %d days", maxProjectTimeSpan))
	}
	rows, err := s.db.QueryContext(ctx, `SELECT r.id, r.issue_id, r.project_id, r.user_id, to_char(r.work_date,'YYYY-MM-DD'), r.minutes, r.note, r.created_by, r.create_at, r.update_at,
		i.number, i.title, i.estimate_minutes
		FROM wb_time_reports r JOIN wb_issues i ON i.id = r.issue_id
		WHERE r.project_id = $1 AND i.delete_at = 0 AND r.work_date BETWEEN $2::date AND $3::date
		ORDER BY r.work_date, r.create_at, r.id LIMIT $4`, projectID, from, to, projectTimeLimit+1)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	out := []*ProjectTimeRow{}
	for rows.Next() {
		var x ProjectTimeRow
		if err := rows.Scan(&x.ID, &x.IssueID, &x.ProjectID, &x.UserID, &x.WorkDate, &x.Minutes, &x.Note, &x.CreatedBy, &x.CreateAt, &x.UpdateAt,
			&x.IssueNumber, &x.IssueTitle, &x.IssueEstimateMinutes); err != nil {
			return nil, false, err
		}
		out = append(out, &x)
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}
	if len(out) > projectTimeLimit {
		return out[:projectTimeLimit], true, nil
	}
	return out, false, nil
}
