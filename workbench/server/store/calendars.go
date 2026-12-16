package store

import (
	"context"
	"fmt"
	"regexp"
	"strings"
	"unicode"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxCalendarName       = 64
	personalCalendarName  = "Personal"
	defaultCalendarColor  = "#205dc2"
	calendarColsList      = `id, team_id, owner_id, name, color, created_by, create_at, update_at`
	calendarColorPatternS = `^#[0-9a-fA-F]{6}$`
)

var calendarColorRE = regexp.MustCompile(calendarColorPatternS)

// Calendar is a team calendar (OwnerID == "") or one user's personal calendar
// in a team. Owner checks belong to the API layer (ADR-036).
type Calendar struct {
	ID        string `json:"id"`
	TeamID    string `json:"team_id"`
	OwnerID   string `json:"owner_id"`
	Name      string `json:"name"`
	Color     string `json:"color"`
	CreatedBy string `json:"created_by"`
	CreateAt  int64  `json:"create_at"`
	UpdateAt  int64  `json:"update_at"`
}

// CalendarPatch updates only the non-nil fields.
type CalendarPatch struct {
	Name  *string
	Color *string
}

func scanCalendar(sc interface{ Scan(...any) error }) (*Calendar, error) {
	var c Calendar
	err := sc.Scan(&c.ID, &c.TeamID, &c.OwnerID, &c.Name, &c.Color, &c.CreatedBy, &c.CreateAt, &c.UpdateAt)
	return &c, err
}

func calendarName(v string) (string, error) {
	n := strings.TrimSpace(v)
	if n == "" || len([]rune(n)) > maxCalendarName {
		return "", invalid("name", fmt.Sprintf("must be 1-%d characters", maxCalendarName))
	}
	blank := true
	for _, r := range n {
		if !unicode.IsSpace(r) && !unicode.Is(unicode.Cf, r) {
			blank = false
			break
		}
	}
	if blank {
		return "", invalid("name", "must have visible characters")
	}
	return n, validText("name", n)
}

// calendarColor validates a #rrggbb colour and returns it lower-cased.
func calendarColor(v string) (string, error) {
	if !calendarColorRE.MatchString(v) {
		return "", invalid("color", "must be #rrggbb")
	}
	return strings.ToLower(v), nil
}

// EnsurePersonalCalendar returns the user's personal calendar in the team,
// creating it on first use. It is idempotent and safe under concurrency.
func (s *Store) EnsurePersonalCalendar(ctx context.Context, teamID, userID string) (*Calendar, error) {
	if !model.IsValidId(teamID) {
		return nil, invalid("team_id", "must be a valid id")
	}
	if !model.IsValidId(userID) {
		return nil, invalid("user_id", "must be a valid id")
	}
	now := model.GetMillis()
	if _, err := s.db.ExecContext(ctx, `INSERT INTO wb_calendars (`+calendarColsList+`) VALUES ($1,$2,$3,$4,$5,$3,$6,$6)
		ON CONFLICT (team_id, owner_id) WHERE owner_id <> '' DO NOTHING`,
		model.NewId(), teamID, userID, personalCalendarName, defaultCalendarColor, now); err != nil {
		return nil, err
	}
	c, err := scanCalendar(s.db.QueryRowContext(ctx, `SELECT `+calendarColsList+` FROM wb_calendars WHERE team_id = $1 AND owner_id = $2`, teamID, userID))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return c, nil
}

// ListCalendars ensures the user's personal calendar exists, then returns it
// first, followed by the team's calendars by name, then id. Never nil.
func (s *Store) ListCalendars(ctx context.Context, teamID, userID string) ([]*Calendar, error) {
	if _, err := s.EnsurePersonalCalendar(ctx, teamID, userID); err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT `+calendarColsList+` FROM wb_calendars
		WHERE team_id = $1 AND (owner_id = '' OR owner_id = $2)
		ORDER BY (owner_id = ''), lower(name), id`, teamID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Calendar{}
	for rows.Next() {
		c, err := scanCalendar(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// CreateCalendar adds a team calendar. An empty color gets the default; a
// case-insensitive duplicate name in the team is ErrConflict.
func (s *Store) CreateCalendar(ctx context.Context, teamID, actor, name, color string) (*Calendar, error) {
	if !model.IsValidId(teamID) {
		return nil, invalid("team_id", "must be a valid id")
	}
	if !model.IsValidId(actor) {
		return nil, invalid("created_by", "must be a valid id")
	}
	n, err := calendarName(name)
	if err != nil {
		return nil, err
	}
	if color == "" {
		color = defaultCalendarColor
	}
	if color, err = calendarColor(color); err != nil {
		return nil, err
	}
	now := model.GetMillis()
	c := &Calendar{ID: model.NewId(), TeamID: teamID, Name: n, Color: color, CreatedBy: actor, CreateAt: now, UpdateAt: now}
	if _, err = s.db.ExecContext(ctx, `INSERT INTO wb_calendars (`+calendarColsList+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
		c.ID, c.TeamID, c.OwnerID, c.Name, c.Color, c.CreatedBy, c.CreateAt, c.UpdateAt); err != nil {
		return nil, metaErr(err, "calendar")
	}
	return c, nil
}

// GetCalendar returns a calendar or ErrNotFound.
func (s *Store) GetCalendar(ctx context.Context, id string) (*Calendar, error) {
	if !model.IsValidId(id) {
		return nil, ErrNotFound
	}
	c, err := scanCalendar(s.db.QueryRowContext(ctx, `SELECT `+calendarColsList+` FROM wb_calendars WHERE id = $1`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return c, nil
}

// PatchCalendar updates name and/or color; a change-free patch writes nothing
// and leaves update_at alone.
func (s *Store) PatchCalendar(ctx context.Context, id string, p CalendarPatch) (*Calendar, bool, error) {
	if !model.IsValidId(id) {
		return nil, false, ErrNotFound
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, false, err
	}
	defer func() { _ = tx.Rollback() }()
	c, err := scanCalendar(tx.QueryRowContext(ctx, `SELECT `+calendarColsList+` FROM wb_calendars WHERE id = $1 FOR UPDATE`, id))
	if err != nil {
		return nil, false, notFoundIf(err)
	}
	orig := *c
	if p.Name != nil {
		if c.Name, err = calendarName(*p.Name); err != nil {
			return nil, false, err
		}
	}
	if p.Color != nil {
		if c.Color, err = calendarColor(*p.Color); err != nil {
			return nil, false, err
		}
	}
	if *c == orig {
		return c, false, nil
	}
	c.UpdateAt = model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_calendars SET name=$2, color=$3, update_at=$4 WHERE id=$1`, c.ID, c.Name, c.Color, c.UpdateAt); err != nil {
		return nil, false, metaErr(err, "calendar")
	}
	if err = tx.Commit(); err != nil {
		return nil, false, err
	}
	return c, true, nil
}

// DeleteCalendar hard-deletes a team calendar with its events, participants
// and event inbox rows in one transaction. A personal calendar is ErrInvalid.
func (s *Store) DeleteCalendar(ctx context.Context, id string) (err error) {
	if !model.IsValidId(id) {
		return ErrNotFound
	}
	defer func() { err = retryable(err) }()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var owner string
	if err = tx.QueryRowContext(ctx, `SELECT owner_id FROM wb_calendars WHERE id = $1 FOR UPDATE`, id).Scan(&owner); err != nil {
		return notFoundIf(err)
	}
	if owner != "" {
		return invalid("calendar", "is personal and cannot be deleted")
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_inbox WHERE event_id IN (SELECT id FROM wb_events WHERE calendar_id = $1)`, id); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_calendars WHERE id = $1`, id); err != nil {
		return err
	}
	return tx.Commit()
}
