package main

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/gorilla/mux"
	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	maxEventRangeOccurrences = 2000
	maxCalendarFilter        = 50
)

// calendarStore is the part of store.Store the calendar and event handlers use.
type calendarStore interface {
	ListCalendars(ctx context.Context, teamID, userID string) ([]*store.Calendar, error)
	CreateCalendar(ctx context.Context, teamID, actor, name, color string) (*store.Calendar, error)
	GetCalendar(ctx context.Context, id string) (*store.Calendar, error)
	PatchCalendar(ctx context.Context, id string, p store.CalendarPatch) (*store.Calendar, bool, error)
	DeleteCalendar(ctx context.Context, id string) error
	CreateEvent(ctx context.Context, teamID, actor string, n store.NewEvent) (*store.Event, error)
	GetEvent(ctx context.Context, id string) (*store.Event, error)
	PatchEvent(ctx context.Context, id, actor string, p store.EventPatch) (*store.Event, *store.Event, bool, error)
	DeleteEvent(ctx context.Context, id string) error
	ListEventRange(ctx context.Context, teamID string, calendarIDs []string, from, to int64, viewer string, limit int) ([]*store.Event, []store.EventOccurrence, bool, error)
}

// withCalendar answers 503 when the calendar store is not configured.
func (p *Plugin) withCalendar(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.calendar == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// canEditCalendar: any team member edits a team calendar; only the owner edits a personal one (ADR-036).
func canEditCalendar(c *store.Calendar, user string) bool {
	return c.OwnerID == "" || c.OwnerID == user
}

// canSeeEvent: a private event is visible to its creator, participants and
// the owner of its calendar only.
func canSeeEvent(ev *store.Event, cal *store.Calendar, user string) bool {
	return ev.Visibility != "private" || ev.CreatedBy == user || cal.OwnerID == user || slices.Contains(ev.ParticipantIDs, user)
}

// eventIssueOK checks that issueID is empty or an issue of teamID. Any other
// answer is one 400, so the caller cannot probe issues of other teams. The
// team membership of the caller is already checked by the handler.
func (p *Plugin) eventIssueOK(w http.ResponseWriter, r *http.Request, issueID, teamID string) bool {
	if issueID == "" {
		return true
	}
	bad := func() bool {
		writeError(w, http.StatusBadRequest, "invalid issue_id")
		return false
	}
	if !model.IsValidId(issueID) {
		return bad()
	}
	if p.issues == nil || p.store == nil {
		writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
		return false
	}
	issue, err := p.issues.GetIssue(r.Context(), issueID)
	if err == nil && issue == nil {
		err = store.ErrNotFound
	}
	if errors.Is(err, store.ErrNotFound) {
		return bad()
	}
	if err != nil {
		p.writeStoreError(w, err)
		return false
	}
	proj, err := p.store.GetProject(r.Context(), issue.ProjectID)
	if err == nil && proj == nil {
		err = store.ErrNotFound
	}
	if errors.Is(err, store.ErrNotFound) {
		return bad()
	}
	if err != nil {
		p.writeStoreError(w, err)
		return false
	}
	if proj.TeamID != teamID {
		return bad()
	}
	return true
}

// calendarAccess loads the calendar named by the path and checks team
// membership. Someone else's personal calendar is a 404: it is never listed
// to them. It writes the error and returns nil on failure.
func (p *Plugin) calendarAccess(w http.ResponseWriter, r *http.Request, key string) *store.Calendar {
	id := mux.Vars(r)[key]
	if !validPathID(w, id, "calendar") {
		return nil
	}
	c, err := p.calendar.GetCalendar(r.Context(), id)
	if err == nil && c == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if !p.teamAccess(w, r, c.TeamID) {
		return nil
	}
	if c.OwnerID != "" && c.OwnerID != requestUser(r) {
		writeError(w, http.StatusNotFound, "not found")
		return nil
	}
	return c
}

// eventAccess loads the event and its calendar, checks team membership and
// that the user may see the event (a hidden private event is a 404). With
// edit set it also requires edit rights on the calendar (403).
func (p *Plugin) eventAccess(w http.ResponseWriter, r *http.Request, edit bool) (*store.Event, *store.Calendar) {
	id := mux.Vars(r)["event_id"]
	if !validPathID(w, id, "event") {
		return nil, nil
	}
	ev, err := p.calendar.GetEvent(r.Context(), id)
	if err == nil && ev == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil, nil
	}
	if !p.teamAccess(w, r, ev.TeamID) {
		return nil, nil
	}
	user := requestUser(r)
	cal, err := p.calendar.GetCalendar(r.Context(), ev.CalendarID)
	if err == nil && cal == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil, nil
	}
	if !canSeeEvent(ev, cal, user) {
		writeError(w, http.StatusNotFound, "not found")
		return nil, nil
	}
	if edit && !canEditCalendar(cal, user) {
		writeError(w, http.StatusForbidden, "forbidden")
		return nil, nil
	}
	return ev, cal
}

// ---- websocket audience (ADR-036) ----

// audience is who hears about an event: the whole team for a team-visible
// event, else the owner, creator and participants one by one.
type audience struct {
	team  bool
	users []string
}

func eventAudience(cal *store.Calendar, ev *store.Event) audience {
	if ev.Visibility != "private" {
		return audience{team: true}
	}
	var users []string
	for _, u := range append([]string{cal.OwnerID, ev.CreatedBy}, ev.ParticipantIDs...) {
		if u != "" && !slices.Contains(users, u) {
			users = append(users, u)
		}
	}
	return audience{users: users}
}

func (p *Plugin) publishCalendar(event string, c *store.Calendar, payload map[string]any) {
	payload["team_id"] = c.TeamID
	if c.OwnerID == "" {
		p.publishToTeam(event, c.TeamID, payload)
		return
	}
	p.publishToUser(event, c.OwnerID, payload)
}

func (p *Plugin) publishToAudience(event, teamID string, a audience, payload map[string]any) {
	payload["team_id"] = teamID
	if a.team {
		p.publishToTeam(event, teamID, payload)
		return
	}
	for _, u := range a.users {
		p.publishToUser(event, u, payload)
	}
}

// ---- calendars ----

func (p *Plugin) handleListCalendars(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	out, err := p.calendar.ListCalendars(r.Context(), teamID, requestUser(r))
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if out == nil {
		out = []*store.Calendar{}
	}
	writeJSON(w, http.StatusOK, out)
}

func (p *Plugin) handleCreateCalendar(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	var body struct {
		Name  string `json:"name"`
		Color string `json:"color"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	c, err := p.calendar.CreateCalendar(r.Context(), teamID, requestUser(r), body.Name, body.Color)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishCalendar("calendar_created", c, map[string]any{"calendar": c})
	writeJSON(w, http.StatusCreated, c)
}

func (p *Plugin) handlePatchCalendar(w http.ResponseWriter, r *http.Request) {
	c := p.calendarAccess(w, r, "calendar_id")
	if c == nil {
		return
	}
	var body struct {
		Name  *string `json:"name"`
		Color *string `json:"color"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	updated, changed, err := p.calendar.PatchCalendar(r.Context(), c.ID, store.CalendarPatch{Name: body.Name, Color: body.Color})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if changed {
		p.publishCalendar("calendar_updated", updated, map[string]any{"calendar": updated})
	}
	writeJSON(w, http.StatusOK, updated)
}

func (p *Plugin) handleDeleteCalendar(w http.ResponseWriter, r *http.Request) {
	c := p.calendarAccess(w, r, "calendar_id")
	if c == nil {
		return
	}
	if err := p.calendar.DeleteCalendar(r.Context(), c.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishCalendar("calendar_deleted", c, map[string]any{"calendar_id": c.ID})
	w.WriteHeader(http.StatusNoContent)
}

// ---- events ----

func (p *Plugin) handleListEvents(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	q := r.URL.Query()
	from, err1 := strconv.ParseInt(q.Get("from"), 10, 64)
	to, err2 := strconv.ParseInt(q.Get("to"), 10, 64)
	if err1 != nil || err2 != nil {
		writeError(w, http.StatusBadRequest, "from and to must be epoch milliseconds")
		return
	}
	var calIDs []string
	if raw := q.Get("calendars"); raw != "" {
		calIDs = strings.Split(raw, ",")
		if len(calIDs) > maxCalendarFilter {
			writeError(w, http.StatusBadRequest, "too many calendars")
			return
		}
		for _, id := range calIDs {
			if !model.IsValidId(id) {
				writeError(w, http.StatusBadRequest, "invalid calendar id")
				return
			}
		}
	}
	events, occs, truncated, err := p.calendar.ListEventRange(r.Context(), teamID, calIDs, from, to, requestUser(r), maxEventRangeOccurrences)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if events == nil {
		events = []*store.Event{}
	}
	if occs == nil {
		occs = []store.EventOccurrence{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"events": events, "occurrences": occs, "truncated": truncated})
}

func (p *Plugin) handleCreateEvent(w http.ResponseWriter, r *http.Request) {
	cal := p.calendarAccess(w, r, "calendar_id")
	if cal == nil {
		return
	}
	var body struct {
		Title          string   `json:"title"`
		Description    string   `json:"description"`
		Location       string   `json:"location"`
		StartAt        int64    `json:"start_at"`
		EndAt          int64    `json:"end_at"`
		AllDay         bool     `json:"all_day"`
		TZ             string   `json:"tz"`
		RRule          string   `json:"rrule"`
		Exdates        []int64  `json:"exdates"`
		Visibility     string   `json:"visibility"`
		IssueID        string   `json:"issue_id"`
		ParticipantIDs []string `json:"participant_ids"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	if !p.eventIssueOK(w, r, body.IssueID, cal.TeamID) {
		return
	}
	user := requestUser(r)
	ev, err := p.calendar.CreateEvent(r.Context(), cal.TeamID, user, store.NewEvent{
		CalendarID: cal.ID, Title: body.Title, Description: body.Description, Location: body.Location,
		StartAt: body.StartAt, EndAt: body.EndAt, AllDay: body.AllDay, TZ: body.TZ, RRule: body.RRule,
		Exdates: body.Exdates, Visibility: body.Visibility, IssueID: body.IssueID, ParticipantIDs: body.ParticipantIDs,
	})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToAudience("calendar_event_created", ev.TeamID, eventAudience(cal, ev), map[string]any{"event": ev})
	p.notifyEventParticipants(r, nil, ev)
	writeJSON(w, http.StatusCreated, ev)
}

func (p *Plugin) handleGetEvent(w http.ResponseWriter, r *http.Request) {
	ev, _ := p.eventAccess(w, r, false)
	if ev == nil {
		return
	}
	writeJSON(w, http.StatusOK, ev)
}

func (p *Plugin) handlePatchEvent(w http.ResponseWriter, r *http.Request) {
	prevEv, prevCal := p.eventAccess(w, r, true)
	if prevEv == nil {
		return
	}
	var body struct {
		CalendarID     *string   `json:"calendar_id"`
		Title          *string   `json:"title"`
		Description    *string   `json:"description"`
		Location       *string   `json:"location"`
		StartAt        *int64    `json:"start_at"`
		EndAt          *int64    `json:"end_at"`
		AllDay         *bool     `json:"all_day"`
		TZ             *string   `json:"tz"`
		RRule          *string   `json:"rrule"`
		Exdates        *[]int64  `json:"exdates"`
		Visibility     *string   `json:"visibility"`
		IssueID        *string   `json:"issue_id"`
		ParticipantIDs *[]string `json:"participant_ids"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	if body.IssueID != nil && !p.eventIssueOK(w, r, *body.IssueID, prevEv.TeamID) {
		return
	}
	user := requestUser(r)
	newCal := prevCal
	if body.CalendarID != nil && *body.CalendarID != prevEv.CalendarID {
		if !validPathID(w, *body.CalendarID, "calendar") {
			return
		}
		target, err := p.calendar.GetCalendar(r.Context(), *body.CalendarID)
		if err == nil && target == nil {
			err = store.ErrNotFound
		}
		if err != nil {
			p.writeStoreError(w, err)
			return
		}
		if target.TeamID != prevEv.TeamID {
			writeError(w, http.StatusBadRequest, "calendar must belong to the same team")
			return
		}
		if target.OwnerID != "" && target.OwnerID != user {
			writeError(w, http.StatusNotFound, "not found")
			return
		}
		newCal = target
	}
	updated, prev, changed, err := p.calendar.PatchEvent(r.Context(), prevEv.ID, user, store.EventPatch{
		CalendarID: body.CalendarID, Title: body.Title, Description: body.Description, Location: body.Location,
		StartAt: body.StartAt, EndAt: body.EndAt, AllDay: body.AllDay, TZ: body.TZ, RRule: body.RRule,
		Exdates: body.Exdates, Visibility: body.Visibility, IssueID: body.IssueID, ParticipantIDs: body.ParticipantIDs,
	})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if changed {
		p.publishEventUpdate(eventAudience(prevCal, prev), eventAudience(newCal, updated), updated)
		p.notifyEventParticipants(r, prev, updated)
	}
	writeJSON(w, http.StatusOK, updated)
}

// publishEventUpdate tells the new audience about the event and everyone only
// in the old audience that it is gone from their view.
func (p *Plugin) publishEventUpdate(oldA, newA audience, ev *store.Event) {
	updated := map[string]any{"event": ev}
	deleted := func() map[string]any { return map[string]any{"event_id": ev.ID} }
	switch {
	case newA.team:
		p.publishToAudience("calendar_event_updated", ev.TeamID, newA, updated)
	case oldA.team:
		// Everyone loses the event except the new audience, who get one update instead.
		gone := deleted()
		gone["team_id"] = ev.TeamID
		p.publishToTeamExcept("calendar_event_deleted", ev.TeamID, gone, newA.users)
		p.publishToAudience("calendar_event_updated", ev.TeamID, newA, updated)
	default:
		p.publishToAudience("calendar_event_updated", ev.TeamID, newA, updated)
		var gone []string
		for _, u := range oldA.users {
			if !slices.Contains(newA.users, u) {
				gone = append(gone, u)
			}
		}
		p.publishToAudience("calendar_event_deleted", ev.TeamID, audience{users: gone}, deleted())
	}
}

func (p *Plugin) handleDeleteEvent(w http.ResponseWriter, r *http.Request) {
	ev, cal := p.eventAccess(w, r, true)
	if ev == nil {
		return
	}
	if err := p.calendar.DeleteEvent(r.Context(), ev.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToAudience("calendar_event_deleted", ev.TeamID, eventAudience(cal, ev), map[string]any{"event_id": ev.ID})
	p.notifyEventParticipants(r, ev, nil)
	w.WriteHeader(http.StatusNoContent)
}
