package store

import (
	"context"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	timeOffCols       = `id, team_id, user_id, kind, to_char(start_date,'YYYY-MM-DD'), to_char(end_date,'YYYY-MM-DD'), note, created_by, create_at, update_at`
	timeOffLimit      = 5000
	maxTimeOffDays    = 366
	maxTimeOffSpan    = 400
	maxTimeOffNote    = 255
	timeOffDateLayout = "2006-01-02"
)

// TimeOff is one absence of a team member. Dates are YYYY-MM-DD, inclusive.
type TimeOff struct {
	ID        string `json:"id"`
	TeamID    string `json:"team_id"`
	UserID    string `json:"user_id"`
	Kind      string `json:"kind"`
	StartDate string `json:"start_date"`
	EndDate   string `json:"end_date"`
	Note      string `json:"note"`
	CreatedBy string `json:"created_by"`
	CreateAt  int64  `json:"create_at"`
	UpdateAt  int64  `json:"update_at"`
}

// TimeOffPatch updates only the non-nil fields.
type TimeOffPatch struct {
	Kind      *string
	StartDate *string
	EndDate   *string
	Note      *string
}

func scanTimeOff(sc interface{ Scan(...any) error }) (*TimeOff, error) {
	var t TimeOff
	err := sc.Scan(&t.ID, &t.TeamID, &t.UserID, &t.Kind, &t.StartDate, &t.EndDate, &t.Note, &t.CreatedBy, &t.CreateAt, &t.UpdateAt)
	return &t, err
}

// parseISODate parses a strict YYYY-MM-DD date.
func parseISODate(field, v string) (time.Time, error) {
	t, err := time.Parse(timeOffDateLayout, v)
	if err != nil || t.Format(timeOffDateLayout) != v {
		return time.Time{}, invalid(field, "must be a date as YYYY-MM-DD")
	}
	return t, nil
}

// validTimeOff checks kind, dates and note of t and trims the note.
func validTimeOff(t *TimeOff) error {
	switch t.Kind {
	case "vacation", "sick", "personal", "other":
	default:
		return invalid("kind", "must be vacation, sick, personal or other")
	}
	start, err := parseISODate("start_date", t.StartDate)
	if err != nil {
		return err
	}
	end, err := parseISODate("end_date", t.EndDate)
	if err != nil {
		return err
	}
	if end.Before(start) {
		return invalid("end_date", "must not be before start_date")
	}
	if int(end.Sub(start).Hours()/24)+1 > maxTimeOffDays {
		return invalid("end_date", fmt.Sprintf("time off is at most %d days", maxTimeOffDays))
	}
	t.Note = strings.TrimSpace(t.Note)
	if utf8.RuneCountInString(t.Note) > maxTimeOffNote {
		return invalid("note", fmt.Sprintf("must be at most %d characters", maxTimeOffNote))
	}
	return validText("note", t.Note)
}

// ListTimeOff lists the entries of a team overlapping [from, to], at most 5000.
func (s *Store) ListTimeOff(ctx context.Context, teamID, from, to string) ([]*TimeOff, error) {
	f, err := parseISODate("from", from)
	if err != nil {
		return nil, err
	}
	e, err := parseISODate("to", to)
	if err != nil {
		return nil, err
	}
	if e.Before(f) {
		return nil, invalid("to", "must not be before from")
	}
	if int(e.Sub(f).Hours()/24) > maxTimeOffSpan {
		return nil, invalid("to", fmt.Sprintf("range is at most %d days", maxTimeOffSpan))
	}
	rows, err := s.db.QueryContext(ctx, `SELECT `+timeOffCols+` FROM wb_time_off
		WHERE team_id = $1 AND start_date <= $3::date AND end_date >= $2::date
		ORDER BY start_date, user_id, id LIMIT $4`, teamID, from, to, timeOffLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*TimeOff{}
	for rows.Next() {
		t, err := scanTimeOff(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// GetTimeOff returns an entry or ErrNotFound.
func (s *Store) GetTimeOff(ctx context.Context, id string) (*TimeOff, error) {
	t, err := scanTimeOff(s.db.QueryRowContext(ctx, `SELECT `+timeOffCols+` FROM wb_time_off WHERE id = $1`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return t, nil
}

// CreateTimeOff validates t and inserts it. It fills ID, Note and the timestamps.
func (s *Store) CreateTimeOff(ctx context.Context, t *TimeOff) error {
	if !model.IsValidId(t.TeamID) {
		return invalid("team_id", "must be a valid id")
	}
	if !model.IsValidId(t.UserID) {
		return invalid("user_id", "must be a valid id")
	}
	if !model.IsValidId(t.CreatedBy) {
		return invalid("created_by", "must be a valid id")
	}
	if err := validTimeOff(t); err != nil {
		return err
	}
	t.ID = model.NewId()
	t.CreateAt = model.GetMillis()
	t.UpdateAt = t.CreateAt
	_, err := s.db.ExecContext(ctx, `INSERT INTO wb_time_off (id, team_id, user_id, kind, start_date, end_date, note, created_by, create_at, update_at)
		VALUES ($1,$2,$3,$4,$5::date,$6::date,$7,$8,$9,$10)`,
		t.ID, t.TeamID, t.UserID, t.Kind, t.StartDate, t.EndDate, t.Note, t.CreatedBy, t.CreateAt, t.UpdateAt)
	return err
}

// PatchTimeOff merges p into the entry and re-validates the result.
func (s *Store) PatchTimeOff(ctx context.Context, id string, p TimeOffPatch) (*TimeOff, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	t, err := scanTimeOff(tx.QueryRowContext(ctx, `SELECT `+timeOffCols+` FROM wb_time_off WHERE id = $1 FOR UPDATE`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	orig := *t
	if p.Kind != nil {
		t.Kind = *p.Kind
	}
	if p.StartDate != nil {
		t.StartDate = *p.StartDate
	}
	if p.EndDate != nil {
		t.EndDate = *p.EndDate
	}
	if p.Note != nil {
		t.Note = *p.Note
	}
	if err = validTimeOff(t); err != nil {
		return nil, err
	}
	if *t == orig {
		return t, nil
	}
	t.UpdateAt = model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_time_off SET kind=$2, start_date=$3::date, end_date=$4::date, note=$5, update_at=$6 WHERE id=$1`,
		t.ID, t.Kind, t.StartDate, t.EndDate, t.Note, t.UpdateAt); err != nil {
		return nil, retryable(err)
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return t, nil
}

// DeleteTimeOff deletes an entry or returns ErrNotFound.
func (s *Store) DeleteTimeOff(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM wb_time_off WHERE id = $1`, id)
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
