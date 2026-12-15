package main

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	clTeamCal   = "clteamcalclteamcalclteamc1"
	clPersonal  = "clpersoncalclpersoncalcl11"
	clOtherPers = "clotherpercalclotherperc11"
	clForeign   = "clforeigncalclforeigncal11"
	clEvTeam    = "clevteamclevteamclevteam11"
	clEvPriv    = "clevprivclevprivclevpriv11"
	clEvOnPers  = "clevonperclevonperclevon11"
	clMissing   = "clmissingclmissingclmiss11"
)

// clUsers: u1 owns clPersonal and created the private event; u2 is its
// participant; u3 is another team member; "out" is no member.
type fakeCalStore struct {
	cals       map[string]*store.Calendar
	events     map[string]*store.Event
	err        error
	noop       bool
	patchBody  store.EventPatch
	patchCalls int
	created    []store.NewEvent
	rangeArgs  struct {
		cals     []string
		from, to int64
		viewer   string
		limit    int
	}
}

func newFakeCalStore() *fakeCalStore {
	return &fakeCalStore{
		cals: map[string]*store.Calendar{
			clTeamCal:   {ID: clTeamCal, TeamID: teamID, Name: "Team"},
			clPersonal:  {ID: clPersonal, TeamID: teamID, OwnerID: "u1", Name: "Personal"},
			clOtherPers: {ID: clOtherPers, TeamID: teamID, OwnerID: "u3", Name: "Personal"},
			clForeign:   {ID: clForeign, TeamID: ibTeam2, Name: "Foreign"},
		},
		events: map[string]*store.Event{
			clEvTeam:   {ID: clEvTeam, CalendarID: clTeamCal, TeamID: teamID, Title: "T", Visibility: "team", CreatedBy: "u3", ParticipantIDs: []string{}},
			clEvPriv:   {ID: clEvPriv, CalendarID: clPersonal, TeamID: teamID, Title: "P", Visibility: "private", CreatedBy: "u1", ParticipantIDs: []string{"u2"}},
			clEvOnPers: {ID: clEvOnPers, CalendarID: clPersonal, TeamID: teamID, Title: "O", Visibility: "team", CreatedBy: "u1", ParticipantIDs: []string{}},
		},
	}
}

func (f *fakeCalStore) ListCalendars(_ context.Context, team, user string) ([]*store.Calendar, error) {
	if f.err != nil {
		return nil, f.err
	}
	out := []*store.Calendar{}
	for _, c := range f.cals {
		if c.TeamID == team && (c.OwnerID == "" || c.OwnerID == user) {
			out = append(out, c)
		}
	}
	return out, nil
}

func (f *fakeCalStore) CreateCalendar(_ context.Context, team, actor, name, color string) (*store.Calendar, error) {
	if f.err != nil {
		return nil, f.err
	}
	c := &store.Calendar{ID: "newcalnewcalnewcalnewcal12", TeamID: team, Name: name, Color: color, CreatedBy: actor}
	f.cals[c.ID] = c
	return c, nil
}

func (f *fakeCalStore) GetCalendar(_ context.Context, id string) (*store.Calendar, error) {
	if f.err != nil {
		return nil, f.err
	}
	if c, ok := f.cals[id]; ok {
		cp := *c
		return &cp, nil
	}
	return nil, store.ErrNotFound
}

func (f *fakeCalStore) PatchCalendar(_ context.Context, id string, p store.CalendarPatch) (*store.Calendar, bool, error) {
	if f.err != nil {
		return nil, false, f.err
	}
	c := *f.cals[id]
	if p.Name != nil {
		c.Name = *p.Name
	}
	return &c, !f.noop, nil
}

func (f *fakeCalStore) DeleteCalendar(_ context.Context, id string) error {
	if f.err != nil {
		return f.err
	}
	if f.cals[id].OwnerID != "" {
		return fmt.Errorf("%w: personal", store.ErrInvalid)
	}
	delete(f.cals, id)
	return nil
}

func (f *fakeCalStore) CreateEvent(_ context.Context, team, actor string, n store.NewEvent) (*store.Event, error) {
	if f.err != nil {
		return nil, f.err
	}
	f.created = append(f.created, n)
	vis := n.Visibility
	if vis == "" {
		vis = "team"
	}
	ev := &store.Event{ID: "newevnewevnewevnewevnewe12", CalendarID: n.CalendarID, TeamID: team, Title: n.Title, Visibility: vis,
		CreatedBy: actor, ParticipantIDs: append([]string{}, n.ParticipantIDs...)}
	f.events[ev.ID] = ev
	return ev, nil
}

func (f *fakeCalStore) GetEvent(_ context.Context, id string) (*store.Event, error) {
	if f.err != nil {
		return nil, f.err
	}
	if e, ok := f.events[id]; ok {
		cp := *e
		return &cp, nil
	}
	return nil, store.ErrNotFound
}

func (f *fakeCalStore) PatchEvent(_ context.Context, id, _ string, p store.EventPatch) (*store.Event, *store.Event, bool, error) {
	f.patchCalls++
	f.patchBody = p
	if f.err != nil {
		return nil, nil, false, f.err
	}
	prev := *f.events[id]
	prev.ParticipantIDs = slices.Clone(prev.ParticipantIDs)
	e := prev
	if p.Title != nil {
		e.Title = *p.Title
	}
	if p.Visibility != nil {
		e.Visibility = *p.Visibility
	}
	if p.CalendarID != nil {
		e.CalendarID = *p.CalendarID
	}
	if p.ParticipantIDs != nil {
		e.ParticipantIDs = slices.Clone(*p.ParticipantIDs)
	}
	if f.noop {
		return &prev, &prev, false, nil
	}
	f.events[id] = &e
	return &e, &prev, true, nil
}

func (f *fakeCalStore) DeleteEvent(_ context.Context, id string) error {
	if f.err != nil {
		return f.err
	}
	delete(f.events, id)
	return nil
}

func (f *fakeCalStore) ListEventRange(_ context.Context, _ string, cals []string, from, to int64, viewer string, limit int) ([]*store.Event, []store.EventOccurrence, bool, error) {
	f.rangeArgs.cals, f.rangeArgs.from, f.rangeArgs.to, f.rangeArgs.viewer, f.rangeArgs.limit = cals, from, to, viewer, limit
	if f.err != nil {
		return nil, nil, false, f.err
	}
	return nil, nil, true, nil
}

type clWS struct {
	mu   sync.Mutex
	list []clWSEvent
}

type clWSEvent struct {
	name, team, user string
	omit             map[string]bool
	data             map[string]any
}

func (r *clWS) all() []clWSEvent {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Clone(r.list)
}

// named returns the "team:<id>" / "user:<id>" targets of the events called name.
func (r *clWS) named(name string) []string {
	var out []string
	for _, e := range r.all() {
		if e.name != name {
			continue
		}
		if e.team != "" {
			out = append(out, "team:"+e.team)
		} else {
			out = append(out, "user:"+e.user)
		}
	}
	slices.Sort(out)
	return out
}

func clPlugin(t *testing.T) (*Plugin, *fakeCalStore, *clWS, *plugintest.API) {
	t.Helper()
	p, api := apiPlugin(t)
	fc := newFakeCalStore()
	p.calendar = fc
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	for _, u := range []string{"u1", "u2", "u3"} {
		api.On("HasPermissionToTeam", u, teamID, model.PermissionViewTeam).Return(true).Maybe()
		api.On("HasPermissionToTeam", u, ibTeam2, model.PermissionViewTeam).Return(false).Maybe()
	}
	api.On("HasPermissionToTeam", "out", mock.Anything, model.PermissionViewTeam).Return(false).Maybe()
	ws := &clWS{}
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		b := a.Get(2).(*model.WebsocketBroadcast)
		ws.mu.Lock()
		defer ws.mu.Unlock()
		ws.list = append(ws.list, clWSEvent{a.String(0), b.TeamId, b.UserId, b.OmitUsers, a.Get(1).(map[string]any)})
	}).Return().Maybe()
	return p, fc, ws, api
}

const (
	clBase  = "/api/v1"
	clTeamP = clBase + "/teams/" + teamID
)

func clCal(id string) string { return clBase + "/calendars/" + id }
func clEv(id string) string  { return clBase + "/events/" + id }

func TestCalendarAuthMethodsAnd503(t *testing.T) {
	p, _, _, _ := clPlugin(t)
	routes := []struct{ method, path string }{
		{"GET", clTeamP + "/calendars"}, {"POST", clTeamP + "/calendars"},
		{"PATCH", clCal(clTeamCal)}, {"DELETE", clCal(clTeamCal)},
		{"GET", clTeamP + "/events?from=1&to=2"}, {"POST", clCal(clTeamCal) + "/events"},
		{"GET", clEv(clEvTeam)}, {"PATCH", clEv(clEvTeam)}, {"DELETE", clEv(clEvTeam)},
	}
	for _, rt := range routes {
		assert.Equal(t, 401, projReq(p, rt.method, rt.path, "", "{}").Code, rt.method+" "+rt.path)
	}
	for _, rt := range []struct{ method, path string }{
		{"PUT", clTeamP + "/calendars"}, {"DELETE", clTeamP + "/calendars"},
		{"GET", clCal(clTeamCal)}, {"POST", clCal(clTeamCal)}, {"PUT", clCal(clTeamCal)},
		{"POST", clTeamP + "/events"}, {"DELETE", clTeamP + "/events"},
		{"GET", clCal(clTeamCal) + "/events"}, {"PATCH", clCal(clTeamCal) + "/events"},
		{"POST", clEv(clEvTeam)}, {"PUT", clEv(clEvTeam)},
	} {
		w := projReq(p, rt.method, rt.path, "", "{}") // 405 comes before auth
		assert.Equal(t, 405, w.Code, rt.method+" "+rt.path)
		assert.JSONEq(t, `{"error":"method not allowed"}`, w.Body.String())
	}

	p2, api := apiPlugin(t)
	p2.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	_ = api
	for _, rt := range routes {
		assert.Equal(t, 503, projReq(p2, rt.method, rt.path, "u1", "{}").Code, rt.method+" "+rt.path)
	}
}

func TestCalendarBadPathIDs(t *testing.T) {
	p, _, ws, _ := clPlugin(t)
	for _, rt := range []struct{ method, path, body string }{
		{"GET", clBase + "/teams/short/calendars", ""},
		{"POST", clBase + "/teams/short/calendars", `{"name":"x"}`},
		{"PATCH", clCal("bad"), `{"name":"x"}`},
		{"DELETE", clCal("bad"), ""},
		{"GET", clBase + "/teams/short/events?from=1&to=2", ""},
		{"POST", clCal("bad") + "/events", `{}`},
		{"GET", clEv("bad"), ""},
		{"PATCH", clEv("bad"), `{}`},
		{"DELETE", clEv("bad"), ""},
	} {
		w := projReq(p, rt.method, rt.path, "u1", rt.body)
		assert.Equal(t, 400, w.Code, rt.method+" "+rt.path+" "+w.Body.String())
	}
	assert.Empty(t, ws.all())
}

func TestCalendarUnknownIDsAre404(t *testing.T) {
	p, _, ws, _ := clPlugin(t)
	for _, rt := range []struct{ method, path, body string }{
		{"PATCH", clCal(clMissing), `{"name":"x"}`},
		{"DELETE", clCal(clMissing), ""},
		{"POST", clCal(clMissing) + "/events", `{}`},
		{"GET", clEv(clMissing), ""},
		{"PATCH", clEv(clMissing), `{}`},
		{"DELETE", clEv(clMissing), ""},
	} {
		assert.Equal(t, 404, projReq(p, rt.method, rt.path, "u1", rt.body).Code, rt.method+" "+rt.path)
	}
	assert.Empty(t, ws.all())
}

func TestListAndCreateCalendars(t *testing.T) {
	p, fc, ws, _ := clPlugin(t)
	w := projReq(p, "GET", clTeamP+"/calendars", "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	var cals []store.Calendar
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &cals))
	var ids []string
	for _, c := range cals {
		ids = append(ids, c.ID)
	}
	assert.ElementsMatch(t, []string{clTeamCal, clPersonal}, ids, "team calendars plus the caller's personal one")
	assert.Equal(t, 403, projReq(p, "GET", clTeamP+"/calendars", "out", "").Code)

	w = projReq(p, "POST", clTeamP+"/calendars", "u2", `{"name":"Ops","color":"#112233"}`)
	require.Equal(t, 201, w.Code, w.Body.String())
	assert.Equal(t, "Ops", fc.cals["newcalnewcalnewcalnewcal12"].Name)
	assert.Equal(t, []string{"team:" + teamID}, ws.named("calendar_created"))
	assert.Equal(t, teamID, ws.all()[0].data["team_id"])
	assert.NotNil(t, ws.all()[0].data["calendar"])

	assert.Equal(t, 403, projReq(p, "POST", clTeamP+"/calendars", "out", `{"name":"x"}`).Code)
	assert.Equal(t, 400, projReq(p, "POST", clTeamP+"/calendars", "u1", `{"nope":1}`).Code)
	assert.Equal(t, 400, projReq(p, "POST", clTeamP+"/calendars", "u1", `not json`).Code)
	assert.Len(t, ws.all(), 1, "failures publish nothing")
}

func TestPatchDeleteCalendarAccessAndAudience(t *testing.T) {
	p, fc, ws, _ := clPlugin(t)

	// Team calendar: any member; non-member 403.
	assert.Equal(t, 403, projReq(p, "PATCH", clCal(clTeamCal), "out", `{"name":"x"}`).Code)
	assert.Equal(t, 200, projReq(p, "PATCH", clCal(clTeamCal), "u2", `{"name":"x"}`).Code)
	assert.Equal(t, []string{"team:" + teamID}, ws.named("calendar_updated"))

	// Personal calendar: owner only; others get 404.
	assert.Equal(t, 404, projReq(p, "PATCH", clCal(clPersonal), "u2", `{"name":"x"}`).Code)
	assert.Equal(t, 404, projReq(p, "DELETE", clCal(clPersonal), "u2", "").Code)
	assert.Equal(t, 200, projReq(p, "PATCH", clCal(clPersonal), "u1", `{"name":"Mine"}`).Code)
	assert.Equal(t, []string{"user:u1"}, ws.named("calendar_updated")[1:], "a personal calendar update goes to its owner only")

	// A personal calendar cannot be deleted, even by its owner: the store's ErrInvalid is a 400.
	w := projReq(p, "DELETE", clCal(clPersonal), "u1", "")
	assert.Equal(t, 400, w.Code)
	assert.Empty(t, ws.named("calendar_deleted"))

	// No-op patch publishes nothing.
	n := len(ws.all())
	fc.noop = true
	assert.Equal(t, 200, projReq(p, "PATCH", clCal(clTeamCal), "u1", `{"name":"x"}`).Code)
	assert.Len(t, ws.all(), n)
	fc.noop = false

	assert.Equal(t, 403, projReq(p, "DELETE", clCal(clTeamCal), "out", "").Code)
	assert.Equal(t, 204, projReq(p, "DELETE", clCal(clTeamCal), "u3", "").Code)
	del := ws.all()[len(ws.all())-1]
	assert.Equal(t, "calendar_deleted", del.name)
	assert.Equal(t, teamID, del.team)
	assert.Equal(t, clTeamCal, del.data["calendar_id"])
	assert.Equal(t, teamID, del.data["team_id"])

	// A foreign-team calendar: the caller is no member there.
	assert.Equal(t, 403, projReq(p, "PATCH", clCal(clForeign), "u1", `{"name":"x"}`).Code)
}

func TestCalendarStoreErrorsAreMapped(t *testing.T) {
	for _, tc := range []struct {
		err  error
		want int
	}{
		{store.ErrInvalid, 400}, {store.ErrConflict, 409}, {store.ErrRetry, 409}, {store.ErrNotFound, 404}, {fmt.Errorf("boom /secret/path"), 500},
	} {
		p, fc, ws, api := clPlugin(t)
		api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
		fc.err = tc.err
		for _, rt := range []struct{ method, path, body string }{
			{"GET", clTeamP + "/calendars", ""},
			{"POST", clTeamP + "/calendars", `{"name":"x"}`},
			{"GET", clTeamP + "/events?from=1&to=2", ""},
		} {
			w := projReq(p, rt.method, rt.path, "u1", rt.body)
			assert.Equal(t, tc.want, w.Code, "%v %s", tc.err, rt.path)
			assert.NotContains(t, w.Body.String(), "/secret/path")
		}
		assert.Empty(t, ws.all())
	}
}

func TestListEventsParams(t *testing.T) {
	p, fc, _, _ := clPlugin(t)
	path := clTeamP + "/events?from=100&to=200&calendars=" + clTeamCal + "," + clPersonal
	w := projReq(p, "GET", path, "u2", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Equal(t, []string{clTeamCal, clPersonal}, fc.rangeArgs.cals)
	assert.Equal(t, int64(100), fc.rangeArgs.from)
	assert.Equal(t, int64(200), fc.rangeArgs.to)
	assert.Equal(t, "u2", fc.rangeArgs.viewer, "the caller is the viewer")
	assert.Equal(t, 2000, fc.rangeArgs.limit)
	assert.JSONEq(t, `{"events":[],"occurrences":[],"truncated":true}`, w.Body.String(), "nil lists become arrays")

	projReq(p, "GET", clTeamP+"/events?from=100&to=200", "u1", "")
	assert.Empty(t, fc.rangeArgs.cals, "no filter means all calendars")

	for _, q := range []string{"", "from=1", "to=2", "from=a&to=2", "from=1&to=b", "from=1.5&to=2", "from=1&to=2&calendars=bad",
		"from=1&to=2&calendars=" + clTeamCal + ",", "from=1&to=2&calendars=" + clTeamCal + ",x"} {
		assert.Equal(t, 400, projReq(p, "GET", clTeamP+"/events?"+q, "u1", "").Code, q)
	}
	many := clTeamCal
	for range 50 {
		many += "," + clTeamCal
	}
	assert.Equal(t, 400, projReq(p, "GET", clTeamP+"/events?from=1&to=2&calendars="+many, "u1", "").Code, "51 ids")
	assert.Equal(t, 403, projReq(p, "GET", clTeamP+"/events?from=1&to=2", "out", "").Code)
}

func TestListEventsStoreRangeErrorIs400(t *testing.T) {
	p, fc, _, _ := clPlugin(t)
	fc.err = fmt.Errorf("%w: range too long", store.ErrInvalid)
	assert.Equal(t, 400, projReq(p, "GET", clTeamP+"/events?from=1&to=999999999999", "u1", "").Code)
}

const clNewEvent = `{"title":"Standup","start_at":1000,"end_at":2000,"tz":"UTC","participant_ids":["u2"]}`

func TestCreateEventAccessAndAudience(t *testing.T) {
	p, fc, ws, _ := clPlugin(t)

	// Team calendar: any member, published to the team.
	w := projReq(p, "POST", clCal(clTeamCal)+"/events", "u2", clNewEvent)
	require.Equal(t, 201, w.Code, w.Body.String())
	assert.Equal(t, []string{"team:" + teamID}, ws.named("calendar_event_created"))
	assert.Equal(t, teamID, ws.all()[0].data["team_id"])
	assert.NotNil(t, ws.all()[0].data["event"])
	require.Len(t, fc.created, 1)
	assert.Equal(t, clTeamCal, fc.created[0].CalendarID)
	assert.Equal(t, []string{"u2"}, fc.created[0].ParticipantIDs)

	assert.Equal(t, 403, projReq(p, "POST", clCal(clTeamCal)+"/events", "out", clNewEvent).Code)
	assert.Equal(t, 404, projReq(p, "POST", clCal(clPersonal)+"/events", "u2", clNewEvent).Code, "another user's personal calendar")
	assert.Equal(t, 403, projReq(p, "POST", clCal(clForeign)+"/events", "u1", clNewEvent).Code)
	assert.Equal(t, 400, projReq(p, "POST", clCal(clTeamCal)+"/events", "u1", `{"title":1}`).Code)
	assert.Equal(t, 400, projReq(p, "POST", clCal(clTeamCal)+"/events", "u1", `{"bogus":1}`).Code)
	assert.Len(t, fc.created, 1)

	// A private event on the owner's personal calendar goes to owner, creator and participants, each once.
	ws.mu.Lock()
	ws.list = nil
	ws.mu.Unlock()
	body := `{"title":"Dentist","start_at":1,"end_at":2,"tz":"UTC","visibility":"private","participant_ids":["u2","u3","u1"]}`
	require.Equal(t, 201, projReq(p, "POST", clCal(clPersonal)+"/events", "u1", body).Code)
	assert.Equal(t, []string{"user:u1", "user:u2", "user:u3"}, ws.named("calendar_event_created"))
	for _, e := range ws.all() {
		assert.Empty(t, e.team, "private events are never published to the team")
	}

	// A team-visibility event on a personal calendar still goes to the team (ADR-036).
	ws.mu.Lock()
	ws.list = nil
	ws.mu.Unlock()
	require.Equal(t, 201, projReq(p, "POST", clCal(clPersonal)+"/events", "u1", clNewEvent).Code)
	assert.Equal(t, []string{"team:" + teamID}, ws.named("calendar_event_created"))

	// Store validation errors publish nothing.
	ws.mu.Lock()
	ws.list = nil
	ws.mu.Unlock()
	fc.err = fmt.Errorf("%w: title", store.ErrInvalid)
	assert.Equal(t, 400, projReq(p, "POST", clCal(clTeamCal)+"/events", "u1", clNewEvent).Code)
	assert.Empty(t, ws.all())
}

func TestGetEventVisibility(t *testing.T) {
	p, _, _, _ := clPlugin(t)
	for _, tc := range []struct {
		id, user string
		want     int
	}{
		{clEvTeam, "u1", 200}, {clEvTeam, "u2", 200}, {clEvTeam, "out", 403},
		{clEvOnPers, "u3", 200},
		{clEvPriv, "u1", 200}, // creator
		{clEvPriv, "u2", 200}, // participant
		{clEvPriv, "u3", 404}, // other member
		{clEvPriv, "out", 403},
	} {
		w := projReq(p, "GET", clEv(tc.id), tc.user, "")
		assert.Equal(t, tc.want, w.Code, "%s as %s: %s", tc.id, tc.user, w.Body.String())
	}
	var got store.Event
	require.NoError(t, json.Unmarshal(projReq(p, "GET", clEv(clEvPriv), "u2", "").Body.Bytes(), &got))
	assert.Equal(t, clEvPriv, got.ID)
}

func TestPatchDeleteEventAccessMatrix(t *testing.T) {
	for _, tc := range []struct {
		name, id, user string
		want           int
	}{
		{"team calendar, any member", clEvTeam, "u2", 200},
		{"team calendar, creator", clEvTeam, "u3", 200},
		{"team calendar, non-member", clEvTeam, "out", 403},
		{"personal calendar team event, owner", clEvOnPers, "u1", 200},
		{"personal calendar team event, other member", clEvOnPers, "u2", 403},
		{"private event, owner/creator", clEvPriv, "u1", 200},
		{"private event, participant can read but not edit", clEvPriv, "u2", 403},
		{"private event, stranger", clEvPriv, "u3", 404},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p, fc, ws, _ := clPlugin(t)
			w := projReq(p, "PATCH", clEv(tc.id), tc.user, `{"title":"New"}`)
			assert.Equal(t, tc.want, w.Code, w.Body.String())
			if tc.want == 200 {
				assert.Equal(t, 1, fc.patchCalls)
				assert.NotEmpty(t, ws.named("calendar_event_updated"))
			} else {
				assert.Zero(t, fc.patchCalls, "the store is not reached")
				assert.Empty(t, ws.all())
			}

			p, fc, ws, _ = clPlugin(t)
			w = projReq(p, "DELETE", clEv(tc.id), tc.user, "")
			wantDel := tc.want
			if tc.want == 200 {
				wantDel = 204
			}
			assert.Equal(t, wantDel, w.Code, w.Body.String())
			_, still := fc.events[tc.id]
			assert.Equal(t, wantDel != 204, still)
			if wantDel == 204 {
				assert.NotEmpty(t, ws.named("calendar_event_deleted"))
			} else {
				assert.Empty(t, ws.all())
			}
		})
	}
}

func TestPatchEventBodyAndMoves(t *testing.T) {
	p, fc, _, _ := clPlugin(t)
	assert.Equal(t, 400, projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"bogus":1}`).Code)
	assert.Equal(t, 400, projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"start_at":"x"}`).Code)
	assert.Zero(t, fc.patchCalls)

	body := `{"title":"T2","participant_ids":["u2"],"exdates":[5],"calendar_id":null}`
	require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvTeam), "u1", body).Code)
	require.NotNil(t, fc.patchBody.Title)
	assert.Equal(t, "T2", *fc.patchBody.Title)
	require.NotNil(t, fc.patchBody.ParticipantIDs)
	require.NotNil(t, fc.patchBody.Exdates)
	assert.Equal(t, []int64{5}, *fc.patchBody.Exdates)
	assert.Nil(t, fc.patchBody.CalendarID)
	assert.Nil(t, fc.patchBody.StartAt, "absent fields stay nil")

	// Moves: the target needs edit rights, in the same team.
	move := func(cal string) int {
		return projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"calendar_id":"`+cal+`"}`).Code
	}
	assert.Equal(t, 404, move(clOtherPers), "someone else's personal calendar")
	assert.Equal(t, 400, move(clForeign), "another team's calendar")
	assert.Equal(t, 404, move(clMissing))
	assert.Equal(t, 400, projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"calendar_id":"bad"}`).Code)
	assert.Equal(t, 200, move(clPersonal), "the caller's own personal calendar")
	assert.Equal(t, 200, move(clTeamCal), "the current calendar is not a move")
}

func TestPatchEventNoopPublishesNothing(t *testing.T) {
	p, fc, ws, _ := clPlugin(t)
	fc.noop = true
	w := projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"title":"T"}`)
	assert.Equal(t, 200, w.Code)
	assert.Equal(t, 1, fc.patchCalls)
	assert.Empty(t, ws.all())
	fc.err = fmt.Errorf("%w: end", store.ErrInvalid)
	assert.Equal(t, 400, projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"title":"T"}`).Code)
	assert.Empty(t, ws.all())
}

func TestPatchEventAudienceDiff(t *testing.T) {
	// Participant removal on a private event: the removed user gets deleted, the rest updated.
	p, _, ws, _ := clPlugin(t)
	w := projReq(p, "PATCH", clEv(clEvPriv), "u1", `{"participant_ids":["u3"]}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Equal(t, []string{"user:u1", "user:u3"}, ws.named("calendar_event_updated"), "owner/creator and the new participant")
	assert.Equal(t, []string{"user:u2"}, ws.named("calendar_event_deleted"), "the removed participant drops it")
	for _, e := range ws.all() {
		assert.Empty(t, e.team)
		if e.name == "calendar_event_deleted" {
			assert.Equal(t, clEvPriv, e.data["event_id"])
			assert.Equal(t, teamID, e.data["team_id"])
		} else {
			assert.NotNil(t, e.data["event"])
		}
	}

	// Participant added: everyone updated, nobody deleted.
	p, _, ws, _ = clPlugin(t)
	require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvPriv), "u1", `{"participant_ids":["u2","u3"]}`).Code)
	assert.Equal(t, []string{"user:u1", "user:u2", "user:u3"}, ws.named("calendar_event_updated"))
	assert.Empty(t, ws.named("calendar_event_deleted"))

	// Team event made private: the team is told it is gone, then the new audience gets the update.
	p, _, ws, _ = clPlugin(t)
	require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvOnPers), "u1", `{"visibility":"private","participant_ids":["u2"]}`).Code)
	assert.Equal(t, []string{"team:" + teamID}, ws.named("calendar_event_deleted"))
	assert.Equal(t, map[string]bool{"u1": true, "u2": true}, ws.all()[0].omit, "the team delete omits the users who keep the event")
	assert.Equal(t, []string{"user:u1", "user:u2"}, ws.named("calendar_event_updated"))
	names := []string{}
	for _, e := range ws.all() {
		names = append(names, e.name)
	}
	assert.Equal(t, "calendar_event_deleted", names[0], "the team removal goes first")

	// Private event made team-visible: one team update.
	p, _, ws, _ = clPlugin(t)
	require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvPriv), "u1", `{"visibility":"team"}`).Code)
	assert.Equal(t, []string{"team:" + teamID}, ws.named("calendar_event_updated"))
	assert.Empty(t, ws.named("calendar_event_deleted"))

	// Team event edit: team update only.
	p, _, ws, _ = clPlugin(t)
	require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvTeam), "u2", `{"title":"x"}`).Code)
	assert.Equal(t, []string{"team:" + teamID}, ws.named("calendar_event_updated"))
	assert.Len(t, ws.all(), 1)
}

func TestDeleteEventAudience(t *testing.T) {
	p, _, ws, _ := clPlugin(t)
	require.Equal(t, 204, projReq(p, "DELETE", clEv(clEvPriv), "u1", "").Code)
	assert.Equal(t, []string{"user:u1", "user:u2"}, ws.named("calendar_event_deleted"))
	for _, e := range ws.all() {
		assert.Equal(t, clEvPriv, e.data["event_id"])
		assert.Empty(t, e.team)
	}

	p, fc, ws, _ := clPlugin(t)
	require.Equal(t, 204, projReq(p, "DELETE", clEv(clEvTeam), "u2", "").Code)
	assert.Equal(t, []string{"team:" + teamID}, ws.named("calendar_event_deleted"))
	assert.NotContains(t, fc.events, clEvTeam)

	// A failed delete publishes nothing.
	p, _, ws, _ = clPlugin(t)
	require.Equal(t, 404, projReq(p, "DELETE", clEv(clMissing), "u1", "").Code)
	assert.Empty(t, ws.all())
}

func TestEventIssueIDMustBeSameTeamIssue(t *testing.T) {
	create := func(p *Plugin, issue string) int {
		return projReq(p, "POST", clCal(clTeamCal)+"/events", "u1",
			`{"title":"T","start_at":1,"end_at":2,"tz":"UTC","issue_id":"`+issue+`"}`).Code
	}
	patch := func(p *Plugin, issue string) int {
		return projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"issue_id":"`+issue+`"}`).Code
	}

	p, fc, _, _ := clPlugin(t)
	p.issues = &fakeIssues{issue: &store.Issue{ID: issueID, ProjectID: projID}}
	assert.Equal(t, 201, create(p, issueID), "an issue of the same team")
	assert.Equal(t, 200, patch(p, issueID))
	assert.Equal(t, 200, patch(p, ""), "clearing the link needs no lookup")
	assert.Equal(t, 400, create(p, "bad"))
	assert.Equal(t, 400, patch(p, "bad"))

	// An issue of another team, a missing issue and a missing project are the same 400.
	other, _, _, _ := clPlugin(t)
	other.issues = &fakeIssues{issue: &store.Issue{ID: issueID, ProjectID: projID}}
	other.store = &fakeStore{project: &store.Project{ID: projID, TeamID: ibTeam2}}
	assert.Equal(t, 400, create(other, issueID))
	assert.Equal(t, 400, patch(other, issueID))
	missing, mfc, _, _ := clPlugin(t)
	missing.issues = &fakeIssues{getErr: store.ErrNotFound}
	assert.Equal(t, 400, create(missing, issueID))
	assert.Equal(t, 400, patch(missing, issueID))
	assert.Empty(t, mfc.created)
	noProj, _, _, _ := clPlugin(t)
	noProj.issues = &fakeIssues{issue: &store.Issue{ID: issueID, ProjectID: projID}}
	noProj.store = &fakeStore{getErr: store.ErrNotFound}
	assert.Equal(t, 400, create(noProj, issueID))

	// Without the issue store, a link request is a 503; no link at all still works.
	none, _, _, _ := clPlugin(t)
	assert.Equal(t, 503, create(none, issueID))
	assert.Equal(t, 201, projReq(none, "POST", clCal(clTeamCal)+"/events", "u1", `{"title":"T","start_at":1,"end_at":2,"tz":"UTC"}`).Code)

	assert.Len(t, fc.created, 1)
	assert.Equal(t, 2, fc.patchCalls, "only the valid patches reach the store")
}

func TestPrivateEventCalendarOwnerIsAudience(t *testing.T) {
	p, fc, ws, _ := clPlugin(t)
	// A private event on u1's personal calendar that u3 created: u1 sees and edits it as the calendar owner.
	fc.events[clEvPriv].CreatedBy = "u3"
	fc.events[clEvPriv].ParticipantIDs = []string{}
	assert.Equal(t, 200, projReq(p, "GET", clEv(clEvPriv), "u1", "").Code)
	assert.Equal(t, 404, projReq(p, "GET", clEv(clEvPriv), "u2", "").Code)
	assert.Equal(t, 200, projReq(p, "PATCH", clEv(clEvPriv), "u1", `{"title":"x"}`).Code)
	assert.Equal(t, []string{"user:u1", "user:u3"}, ws.named("calendar_event_updated"), "calendar owner and creator")
}
