package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	hrProfileCols  = `team_id, user_id, title, department_id, manager_id, phone, location, COALESCE(to_char(start_date,'YYYY-MM-DD'),''), update_at`
	hrProfileLimit = 5000
)

// HRProfile is a team member's HR details. StartDate is "" or YYYY-MM-DD.
type HRProfile struct {
	TeamID       string `json:"team_id"`
	UserID       string `json:"user_id"`
	Title        string `json:"title"`
	DepartmentID string `json:"department_id"`
	ManagerID    string `json:"manager_id"`
	Phone        string `json:"phone"`
	Location     string `json:"location"`
	StartDate    string `json:"start_date"`
	UpdateAt     int64  `json:"update_at"`
}

func scanHRProfile(sc interface{ Scan(...any) error }) (*HRProfile, error) {
	var p HRProfile
	err := sc.Scan(&p.TeamID, &p.UserID, &p.Title, &p.DepartmentID, &p.ManagerID, &p.Phone, &p.Location, &p.StartDate, &p.UpdateAt)
	return &p, err
}

// hrText trims v and checks it is valid text of at most max runes.
func hrText(field, v string, max int) (string, error) {
	n := strings.TrimSpace(v)
	if utf8.RuneCountInString(n) > max {
		return "", invalid(field, fmt.Sprintf("must be at most %d characters", max))
	}
	return n, validText(field, n)
}

// ListHRProfiles lists a team's HR profiles by user id, at most 5000.
func (s *Store) ListHRProfiles(ctx context.Context, teamID string) ([]*HRProfile, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+hrProfileCols+` FROM wb_hr_profiles WHERE team_id = $1 ORDER BY user_id LIMIT $2`, teamID, hrProfileLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*HRProfile{}
	for rows.Next() {
		p, err := scanHRProfile(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// GetHRProfile returns a profile or ErrNotFound.
func (s *Store) GetHRProfile(ctx context.Context, teamID, userID string) (*HRProfile, error) {
	p, err := scanHRProfile(s.db.QueryRowContext(ctx, `SELECT `+hrProfileCols+` FROM wb_hr_profiles WHERE team_id = $1 AND user_id = $2`, teamID, userID))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return p, nil
}

// PutHRProfile validates p and upserts it. It fills the trimmed text fields
// and UpdateAt.
func (s *Store) PutHRProfile(ctx context.Context, p *HRProfile) error {
	if !model.IsValidId(p.TeamID) {
		return invalid("team_id", "must be a valid id")
	}
	if !model.IsValidId(p.UserID) {
		return invalid("user_id", "must be a valid id")
	}
	var err error
	title, err := hrText("title", p.Title, 128)
	if err != nil {
		return err
	}
	phone, err := hrText("phone", p.Phone, 64)
	if err != nil {
		return err
	}
	location, err := hrText("location", p.Location, 128)
	if err != nil {
		return err
	}
	if p.StartDate != "" {
		t, perr := time.Parse("2006-01-02", p.StartDate)
		if perr != nil || t.Format("2006-01-02") != p.StartDate {
			return invalid("start_date", "must be empty or a date as YYYY-MM-DD")
		}
	}
	if p.ManagerID != "" && !model.IsValidId(p.ManagerID) {
		return invalid("manager_id", "must be empty or a valid id")
	}
	if p.ManagerID == p.UserID {
		return invalid("manager_id", "cannot be the person themselves")
	}
	if p.DepartmentID != "" && !model.IsValidId(p.DepartmentID) {
		return invalid("department", "must be empty or a valid id")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if p.DepartmentID != "" {
		var team string
		err = tx.QueryRowContext(ctx, `SELECT team_id FROM wb_departments WHERE id = $1 FOR SHARE`, p.DepartmentID).Scan(&team)
		if errors.Is(err, sql.ErrNoRows) || (err == nil && team != p.TeamID) {
			return invalid("department", "does not exist in this team")
		}
		if err != nil {
			return retryable(err)
		}
	}
	now := model.GetMillis()
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_hr_profiles (team_id, user_id, title, department_id, manager_id, phone, location, start_date, update_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,NULLIF($8,'')::date,$9)
		ON CONFLICT (team_id, user_id) DO UPDATE SET title = EXCLUDED.title, department_id = EXCLUDED.department_id,
			manager_id = EXCLUDED.manager_id, phone = EXCLUDED.phone, location = EXCLUDED.location,
			start_date = EXCLUDED.start_date, update_at = EXCLUDED.update_at`,
		p.TeamID, p.UserID, title, p.DepartmentID, p.ManagerID, phone, location, p.StartDate, now); err != nil {
		return retryable(err)
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	p.Title, p.Phone, p.Location, p.UpdateAt = title, phone, location, now
	return nil
}
