package store

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"strings"

	"github.com/lib/pq"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxEventTitle        = 200
	maxEventDescription  = 4000
	maxEventLocation     = 200
	maxEventTZ           = 64
	maxEventParticipants = 50
	maxEventExdates      = 100
	maxEventDays         = 366
	maxEventRangeDays    = 50
	minEventTime         = -62135596800000 // 0001-01-01T00:00:00Z in ms
	maxEventTime         = 253402300799999 // 9999-12-31T23:59:59.999Z in ms
	eventColsList        = `id, calendar_id, team_id, title, description, location, start_at, end_at, all_day, tz, rrule, exdates, series_end_at, visibility, issue_id, created_by, updated_by, create_at, update_at`
)

// Event is a calendar event. Times are UTC milliseconds; all-day events are
// floating UTC dates (ADR-037). SeriesEndAt is 0 for a non-recurring or
// open-ended event.
type Event struct {
	ID             string   `json:"id"`
	CalendarID     string   `json:"calendar_id"`
	TeamID         string   `json:"team_id"`
	Title          string   `json:"title"`
	Description    string   `json:"description"`
	Location       string   `json:"location"`
	StartAt        int64    `json:"start_at"`
	EndAt          int64    `json:"end_at"`
	AllDay         bool     `json:"all_day"`
	TZ             string   `json:"tz"`
	RRule          string   `json:"rrule"`
	Exdates        []int64  `json:"exdates"`
	SeriesEndAt    int64    `json:"series_end_at"`
	Visibility     string   `json:"visibility"`
	IssueID        string   `json:"issue_id"`
	ParticipantIDs []string `json:"participant_ids"`
	CreatedBy      string   `json:"created_by"`
	UpdatedBy      string   `json:"updated_by"`
	CreateAt       int64    `json:"create_at"`
	UpdateAt       int64    `json:"update_at"`
}

// NewEvent is the input of CreateEvent. An empty Visibility means "team"; an
// empty TZ is allowed for all-day events only (stored as "UTC").
type NewEvent struct {
	CalendarID     string
	Title          string
	Description    string
	Location       string
	StartAt        int64
	EndAt          int64
	AllDay         bool
	TZ             string
	RRule          string
	Exdates        []int64
	Visibility     string
	IssueID        string
	ParticipantIDs []string
}

// EventPatch updates only the non-nil fields. ParticipantIDs and Exdates
// replace the stored lists in full.
type EventPatch struct {
	CalendarID     *string
	Title          *string
	Description    *string
	Location       *string
	StartAt        *int64
	EndAt          *int64
	AllDay         *bool
	TZ             *string
	RRule          *string
	Exdates        *[]int64
	Visibility     *string
	IssueID        *string
	ParticipantIDs *[]string
}

// EventOccurrence is one occurrence of an event inside a range.
type EventOccurrence struct {
	EventID string `json:"event_id"`
	StartAt int64  `json:"start_at"`
	EndAt   int64  `json:"end_at"`
}

func floorMod(a, b int64) int64 { return ((a % b) + b) % b }

// isOccurrenceStart reports whether ms is the start of an occurrence of e's series.
func isOccurrenceStart(e *Event, ms int64) (bool, error) {
	occs, _, err := Expand(e.StartAt, e.EndAt, e.TZ, e.AllDay, e.RRule, nil, ms, ms+1, 10)
	if err != nil {
		return false, err
	}
	for _, o := range occs {
		if o.Start == ms {
			return true, nil
		}
	}
	return false, nil
}

// normalizeEvent validates e in place: trims, canonicalises the rule, sorts
// and dedupes the lists and computes SeriesEndAt. With prune set, exdates that
// no longer match an occurrence are dropped instead of rejected.
func normalizeEvent(e *Event, prune bool) error {
	e.Title = strings.TrimSpace(e.Title)
	if n := len([]rune(e.Title)); n < 1 || n > maxEventTitle {
		return invalid("title", fmt.Sprintf("must be 1-%d characters", maxEventTitle))
	}
	if err := validText("title", e.Title); err != nil {
		return err
	}
	if len([]rune(e.Description)) > maxEventDescription {
		return invalid("description", fmt.Sprintf("must be at most %d characters", maxEventDescription))
	}
	if err := validText("description", e.Description); err != nil {
		return err
	}
	if len([]rune(e.Location)) > maxEventLocation {
		return invalid("location", fmt.Sprintf("must be at most %d characters", maxEventLocation))
	}
	if err := validText("location", e.Location); err != nil {
		return err
	}
	switch e.Visibility {
	case "":
		e.Visibility = "team"
	case "team", "private":
	default:
		return invalid("visibility", "must be team or private")
	}
	if e.IssueID != "" && !model.IsValidId(e.IssueID) {
		return invalid("issue_id", "must be a valid id")
	}
	if e.StartAt < minEventTime || e.StartAt > maxEventTime || e.EndAt < minEventTime || e.EndAt > maxEventTime {
		return invalid("start_at", "must be between year 1 and year 9999")
	}
	if e.EndAt <= e.StartAt {
		return invalid("end_at", "must be after start_at")
	}
	if e.EndAt > e.StartAt+maxEventDays*dayMillis {
		return invalid("end_at", fmt.Sprintf("event is longer than %d days", maxEventDays))
	}
	if e.AllDay {
		if floorMod(e.StartAt, dayMillis) != 0 || floorMod(e.EndAt, dayMillis) != 0 {
			return invalid("start_at", "all-day times must be UTC midnights")
		}
		if e.TZ == "" {
			e.TZ = "UTC"
		}
	} else if err := ValidEventTZ(e.TZ); err != nil {
		return err
	}
	if len(e.TZ) > maxEventTZ {
		return invalid("tz", fmt.Sprintf("must be at most %d characters", maxEventTZ))
	}
	if err := validText("tz", e.TZ); err != nil {
		return err
	}
	rule, err := ParseRRule(e.RRule)
	if err != nil {
		return err
	}
	e.RRule = rule

	ids, err := normalizeIDs("participant_ids", e.ParticipantIDs, maxEventParticipants)
	if err != nil {
		return err
	}
	e.ParticipantIDs = ids

	e.SeriesEndAt = 0
	if rule == "" {
		if len(e.Exdates) > 0 && !prune {
			return invalid("exdates", "need a recurring event")
		}
		e.Exdates = []int64{}
		return nil
	}
	if e.SeriesEndAt, err = SeriesEnd(e.StartAt, e.EndAt, e.TZ, e.AllDay, rule); err != nil {
		return err
	}
	ex := slices.Clone(e.Exdates)
	slices.Sort(ex)
	ex = slices.Compact(ex)
	if len(ex) > maxEventExdates && !prune {
		return invalid("exdates", fmt.Sprintf("at most %d", maxEventExdates))
	}
	kept := []int64{}
	for _, ms := range ex {
		ok, err := isOccurrenceStart(e, ms)
		if err != nil {
			return err
		}
		if !ok {
			if prune {
				continue
			}
			return invalid("exdates", "must be occurrence starts of the series")
		}
		kept = append(kept, ms)
	}
	if len(kept) > maxEventExdates {
		return invalid("exdates", fmt.Sprintf("at most %d", maxEventExdates))
	}
	e.Exdates = kept
	return nil
}

// normalizeIDs validates, dedupes and sorts a list of user ids.
func normalizeIDs(field string, ids []string, limit int) ([]string, error) {
	out := slices.Clone(ids)
	slices.Sort(out)
	out = slices.Compact(out)
	if len(out) > limit {
		return nil, invalid(field, fmt.Sprintf("at most %d", limit))
	}
	for _, id := range out {
		if !model.IsValidId(id) {
			return nil, invalid(field, "must be valid ids")
		}
	}
	if out == nil {
		out = []string{}
	}
	return out, nil
}

type eventQuerier interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

func scanEvent(sc interface{ Scan(...any) error }) (*Event, error) {
	var e Event
	var ex []byte
	err := sc.Scan(&e.ID, &e.CalendarID, &e.TeamID, &e.Title, &e.Description, &e.Location, &e.StartAt, &e.EndAt, &e.AllDay, &e.TZ, &e.RRule, &ex,
		&e.SeriesEndAt, &e.Visibility, &e.IssueID, &e.CreatedBy, &e.UpdatedBy, &e.CreateAt, &e.UpdateAt)
	if err != nil {
		return nil, err
	}
	e.Exdates = []int64{}
	if err = json.Unmarshal(ex, &e.Exdates); err != nil {
		return nil, err
	}
	e.ParticipantIDs = []string{}
	return &e, nil
}

// loadParticipants fills ParticipantIDs (sorted) on every event.
func loadParticipants(ctx context.Context, q eventQuerier, events []*Event) error {
	if len(events) == 0 {
		return nil
	}
	byID := make(map[string]*Event, len(events))
	ids := make([]string, len(events))
	for i, e := range events {
		byID[e.ID], ids[i] = e, e.ID
	}
	rows, err := q.QueryContext(ctx, `SELECT event_id, user_id FROM wb_event_participants WHERE event_id = ANY($1) ORDER BY user_id`, pq.Array(ids))
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var eid, uid string
		if err = rows.Scan(&eid, &uid); err != nil {
			return err
		}
		byID[eid].ParticipantIDs = append(byID[eid].ParticipantIDs, uid)
	}
	return rows.Err()
}

func eventCalendar(ctx context.Context, q eventQuerier, id string) (team, owner string, err error) {
	err = q.QueryRowContext(ctx, `SELECT team_id, owner_id FROM wb_calendars WHERE id = $1`, id).Scan(&team, &owner)
	return team, owner, notFoundIf(err)
}

// checkEventCalendar applies ADR-036: a private event lives on a personal calendar.
func checkEventCalendar(e *Event, owner string) error {
	if e.Visibility == "private" && owner == "" {
		return invalid("visibility", "private events need a personal calendar")
	}
	return nil
}

func insertParticipants(ctx context.Context, q eventQuerier, eventID string, ids []string, now int64) error {
	if len(ids) == 0 {
		return nil
	}
	_, err := q.ExecContext(ctx, `INSERT INTO wb_event_participants (event_id, user_id, create_at) SELECT $1, unnest($2::varchar[]), $3`, eventID, pq.Array(ids), now)
	return err
}

func exdatesJSON(ex []int64) string {
	b, _ := json.Marshal(ex)
	return string(b)
}

// CreateEvent validates n and inserts the event with its participants. The
// calendar must exist in the team (else ErrNotFound). The creator is not
// added as a participant.
func (s *Store) CreateEvent(ctx context.Context, teamID, actor string, n NewEvent) (*Event, error) {
	if !model.IsValidId(teamID) {
		return nil, invalid("team_id", "must be a valid id")
	}
	if !model.IsValidId(actor) {
		return nil, invalid("created_by", "must be a valid id")
	}
	now := model.GetMillis()
	e := &Event{
		CalendarID: n.CalendarID, TeamID: teamID, Title: n.Title, Description: n.Description, Location: n.Location,
		StartAt: n.StartAt, EndAt: n.EndAt, AllDay: n.AllDay, TZ: n.TZ, RRule: n.RRule, Exdates: n.Exdates,
		Visibility: n.Visibility, IssueID: n.IssueID, ParticipantIDs: n.ParticipantIDs,
		CreatedBy: actor, UpdatedBy: actor, CreateAt: now, UpdateAt: now, ID: model.NewId(),
	}
	if !model.IsValidId(n.CalendarID) {
		return nil, invalid("calendar_id", "must be a valid id")
	}
	if err := normalizeEvent(e, false); err != nil {
		return nil, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	calTeam, owner, err := eventCalendar(ctx, tx, e.CalendarID)
	if err != nil {
		return nil, err
	}
	if calTeam != teamID || (owner != "" && owner != actor) {
		return nil, ErrNotFound // someone else's personal calendar is not revealed
	}
	if err = checkEventCalendar(e, owner); err != nil {
		return nil, err
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_events (`+eventColsList+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,$17,$18,$19)`,
		e.ID, e.CalendarID, e.TeamID, e.Title, e.Description, e.Location, e.StartAt, e.EndAt, e.AllDay, e.TZ, e.RRule, exdatesJSON(e.Exdates),
		e.SeriesEndAt, e.Visibility, e.IssueID, e.CreatedBy, e.UpdatedBy, e.CreateAt, e.UpdateAt); err != nil {
		return nil, err
	}
	if err = insertParticipants(ctx, tx, e.ID, e.ParticipantIDs, now); err != nil {
		return nil, err
	}
	return e, tx.Commit()
}

func getEvent(ctx context.Context, q eventQuerier, id, lock string) (*Event, error) {
	if !model.IsValidId(id) {
		return nil, ErrNotFound
	}
	e, err := scanEvent(q.QueryRowContext(ctx, `SELECT `+eventColsList+` FROM wb_events WHERE id = $1`+lock, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	if err = loadParticipants(ctx, q, []*Event{e}); err != nil {
		return nil, err
	}
	return e, nil
}

// GetEvent returns an event with its participants, or ErrNotFound.
func (s *Store) GetEvent(ctx context.Context, id string) (*Event, error) {
	return getEvent(ctx, s.db, id, "")
}

func cloneEvent(e *Event) *Event {
	c := *e
	c.Exdates = slices.Clone(e.Exdates)
	c.ParticipantIDs = slices.Clone(e.ParticipantIDs)
	return &c
}

// PatchEvent applies p in a FOR UPDATE transaction and returns the new event,
// the event as it was (for audience and invitation diffs) and whether anything
// changed. A no-op writes nothing. series_end_at is recomputed; exdates that
// no longer match an occurrence are dropped unless p.Exdates replaces them (then
// they are validated strictly). Moving to another calendar must stay in the team.
func (s *Store) PatchEvent(ctx context.Context, id, actor string, p EventPatch) (_ *Event, prev *Event, changed bool, err error) {
	defer func() { err = retryable(err) }()
	if !model.IsValidId(actor) {
		return nil, nil, false, invalid("updated_by", "must be a valid id")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, nil, false, err
	}
	defer func() { _ = tx.Rollback() }()
	prev, err = getEvent(ctx, tx, id, " FOR UPDATE")
	if err != nil {
		return nil, nil, false, err
	}
	e := cloneEvent(prev)
	if p.CalendarID != nil {
		e.CalendarID = *p.CalendarID
	}
	if p.Title != nil {
		e.Title = *p.Title
	}
	if p.Description != nil {
		e.Description = *p.Description
	}
	if p.Location != nil {
		e.Location = *p.Location
	}
	if p.StartAt != nil {
		e.StartAt = *p.StartAt
	}
	if p.EndAt != nil {
		e.EndAt = *p.EndAt
	}
	if p.AllDay != nil {
		e.AllDay = *p.AllDay
	}
	if p.TZ != nil {
		e.TZ = *p.TZ
	}
	if p.RRule != nil {
		e.RRule = *p.RRule
	}
	if p.Exdates != nil {
		e.Exdates = slices.Clone(*p.Exdates)
	}
	if p.Visibility != nil {
		e.Visibility = *p.Visibility
	}
	if p.IssueID != nil {
		e.IssueID = *p.IssueID
	}
	if p.ParticipantIDs != nil {
		e.ParticipantIDs = slices.Clone(*p.ParticipantIDs)
	}
	if e.CalendarID != prev.CalendarID && !model.IsValidId(e.CalendarID) {
		return nil, nil, false, invalid("calendar_id", "must be a valid id")
	}
	if err = normalizeEvent(e, p.Exdates == nil); err != nil {
		return nil, nil, false, err
	}
	calTeam, owner, err := eventCalendar(ctx, tx, e.CalendarID)
	if err != nil {
		return nil, nil, false, err
	}
	if calTeam != e.TeamID {
		return nil, nil, false, invalid("calendar_id", "must be a calendar of the same team")
	}
	if e.CalendarID != prev.CalendarID && owner != "" && owner != actor {
		return nil, nil, false, ErrNotFound
	}
	if err = checkEventCalendar(e, owner); err != nil {
		return nil, nil, false, err
	}
	if reflect.DeepEqual(e, prev) {
		return e, prev, false, nil
	}
	e.UpdatedBy, e.UpdateAt = actor, model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_events SET calendar_id=$2, title=$3, description=$4, location=$5, start_at=$6, end_at=$7, all_day=$8, tz=$9, rrule=$10,
		exdates=$11::jsonb, series_end_at=$12, visibility=$13, issue_id=$14, updated_by=$15, update_at=$16 WHERE id=$1`,
		e.ID, e.CalendarID, e.Title, e.Description, e.Location, e.StartAt, e.EndAt, e.AllDay, e.TZ, e.RRule,
		exdatesJSON(e.Exdates), e.SeriesEndAt, e.Visibility, e.IssueID, e.UpdatedBy, e.UpdateAt); err != nil {
		return nil, nil, false, err
	}
	if !slices.Equal(e.ParticipantIDs, prev.ParticipantIDs) {
		if _, err = tx.ExecContext(ctx, `DELETE FROM wb_event_participants WHERE event_id = $1`, e.ID); err != nil {
			return nil, nil, false, err
		}
		if err = insertParticipants(ctx, tx, e.ID, e.ParticipantIDs, e.UpdateAt); err != nil {
			return nil, nil, false, err
		}
	}
	if err = tx.Commit(); err != nil {
		return nil, nil, false, err
	}
	return e, prev, true, nil
}

// DeleteEvent removes an event, its participants and its inbox rows in one transaction.
func (s *Store) DeleteEvent(ctx context.Context, id string) (err error) {
	if !model.IsValidId(id) {
		return ErrNotFound
	}
	defer func() { err = retryable(err) }()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var one string
	if err = tx.QueryRowContext(ctx, `SELECT id FROM wb_events WHERE id = $1 FOR UPDATE`, id).Scan(&one); err != nil {
		return notFoundIf(err)
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_inbox WHERE event_id = $1`, id); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_events WHERE id = $1`, id); err != nil {
		return err
	}
	return tx.Commit()
}

// ListEventRange returns the events of the team with an occurrence in
// [from, to) and those occurrences, ordered by start then event id. Empty
// calendarIDs means every calendar of the team. Private events are returned
// only to their creator, participants and calendar owner. The earliest limit
// occurrences across all events are returned; truncated is set when more
// exist. The range must be positive and at most 50 days. Only events with an occurrence are returned.
func (s *Store) ListEventRange(ctx context.Context, teamID string, calendarIDs []string, from, to int64, viewer string, limit int) ([]*Event, []EventOccurrence, bool, error) {
	if !model.IsValidId(teamID) {
		return nil, nil, false, invalid("team_id", "must be a valid id")
	}
	if to <= from || to-from > maxEventRangeDays*dayMillis {
		return nil, nil, false, invalid("range", fmt.Sprintf("must be between 1 ms and %d days", maxEventRangeDays))
	}
	rows, err := s.db.QueryContext(ctx, `SELECT `+eventColsList+` FROM wb_events e
		WHERE team_id = $1 AND start_at < $3
		AND ((rrule = '' AND end_at > $2) OR (rrule <> '' AND (series_end_at = 0 OR series_end_at > $2)))
		AND (COALESCE(cardinality($4::varchar[]), 0) = 0 OR calendar_id = ANY($4))
		AND (visibility = 'team' OR created_by = $5 OR EXISTS (SELECT 1 FROM wb_event_participants p WHERE p.event_id = e.id AND p.user_id = $5)
			OR ($5 <> '' AND EXISTS (SELECT 1 FROM wb_calendars c WHERE c.id = e.calendar_id AND c.owner_id = $5)))
		ORDER BY start_at, id`, teamID, from, to, pq.Array(calendarIDs), viewer)
	if err != nil {
		return nil, nil, false, err
	}
	defer rows.Close()
	var cands []*Event
	for rows.Next() {
		e, err := scanEvent(rows)
		if err != nil {
			return nil, nil, false, err
		}
		cands = append(cands, e)
	}
	if err = rows.Err(); err != nil {
		return nil, nil, false, err
	}
	// Expand every candidate (each capped at limit), merge by time and keep
	// the earliest limit occurrences.
	var all []EventOccurrence
	truncated := false
	for _, e := range cands {
		if e.RRule == "" {
			all = append(all, EventOccurrence{e.ID, e.StartAt, e.EndAt})
			continue
		}
		list, trunc, err := Expand(e.StartAt, e.EndAt, e.TZ, e.AllDay, e.RRule, e.Exdates, from, to, limit)
		if err != nil {
			return nil, nil, false, err
		}
		for _, o := range list {
			all = append(all, EventOccurrence{e.ID, o.Start, o.End})
		}
		truncated = truncated || trunc
	}
	slices.SortFunc(all, func(a, b EventOccurrence) int {
		return cmp.Or(cmp.Compare(a.StartAt, b.StartAt), strings.Compare(a.EventID, b.EventID))
	})
	if len(all) > limit {
		all, truncated = all[:limit], true
	}
	occs := append([]EventOccurrence{}, all...)
	kept := map[string]bool{}
	for _, o := range occs {
		kept[o.EventID] = true
	}
	events := []*Event{}
	for _, e := range cands {
		if kept[e.ID] {
			events = append(events, e)
		}
	}
	if err = loadParticipants(ctx, s.db, events); err != nil {
		return nil, nil, false, err
	}
	return events, occs, truncated, nil
}
