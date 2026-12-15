package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// ce2Store wraps the dev fake: per-operation errors, a GetCalendar call log
// and a recorded range team.
type ce2Store struct {
	*fakeCalStore
	createCalErr, patchCalErr error
	getCalCalls               []string
	rangeTeam                 string
}

func (s *ce2Store) GetCalendar(ctx context.Context, id string) (*store.Calendar, error) {
	s.getCalCalls = append(s.getCalCalls, id)
	return s.fakeCalStore.GetCalendar(ctx, id)
}

func (s *ce2Store) CreateCalendar(ctx context.Context, team, actor, name, color string) (*store.Calendar, error) {
	if s.createCalErr != nil {
		return nil, s.createCalErr
	}
	return s.fakeCalStore.CreateCalendar(ctx, team, actor, name, color)
}

func (s *ce2Store) PatchCalendar(ctx context.Context, id string, p store.CalendarPatch) (*store.Calendar, bool, error) {
	if s.patchCalErr != nil {
		return nil, false, s.patchCalErr
	}
	return s.fakeCalStore.PatchCalendar(ctx, id, p)
}

// ce2NewEvent replaces the dev fake's created id, which is 25 characters and
// so not addressable through /events/{event_id}.
const ce2NewEvent = "ce2evce2evce2evce2evce2ev1"

func (s *ce2Store) CreateEvent(ctx context.Context, team, actor string, n store.NewEvent) (*store.Event, error) {
	ev, err := s.fakeCalStore.CreateEvent(ctx, team, actor, n)
	if err != nil {
		return nil, err
	}
	delete(s.events, ev.ID)
	ev.ID = ce2NewEvent
	s.events[ev.ID] = ev
	return ev, nil
}

func (s *ce2Store) ListEventRange(ctx context.Context, team string, cals []string, from, to int64, viewer string, limit int) ([]*store.Event, []store.EventOccurrence, bool, error) {
	s.rangeTeam = team
	ev, oc, _, err := s.fakeCalStore.ListEventRange(ctx, team, cals, from, to, viewer, limit)
	return ev, oc, false, err
}

// ce2Plugin is clPlugin plus a bot, a guest, a system admin who is not a
// member (Mattermost grants view_team through the system role, so the plugin
// API answers true), and a deactivated member (modelled as false).
func ce2Plugin(t *testing.T) (*Plugin, *ce2Store, *clWS, *plugintest.API) {
	t.Helper()
	p, fc, ws, api := clPlugin(t)
	s := &ce2Store{fakeCalStore: fc}
	p.calendar = s
	for u, ok := range map[string]bool{"bot1": true, "guest1": true, "admin1": true, "deact1": false} {
		api.On("HasPermissionToTeam", u, teamID, model.PermissionViewTeam).Return(ok).Maybe()
		api.On("HasPermissionToTeam", u, ibTeam2, model.PermissionViewTeam).Return(false).Maybe()
	}
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	return p, s, ws, api
}

func ce2JSON(t *testing.T, w *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var m map[string]any
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &m), w.Body.String())
	return m
}

// ce2Seq lists the websocket events in publish order as "name>team:x" / "name>user:x".
func ce2Seq(ws *clWS) []string {
	var out []string
	for _, e := range ws.all() {
		if e.team != "" {
			out = append(out, e.name+">team:"+e.team)
		} else {
			out = append(out, e.name+">user:"+e.user)
		}
	}
	return out
}

const ce2FullEvent = `{"title":"T","description":"d","location":"l","start_at":1700000000000,"end_at":1700003600000,` +
	`"all_day":false,"tz":"UTC","rrule":"FREQ=DAILY","exdates":[1700086400000],"visibility":"team","issue_id":"","participant_ids":["u2"]}`

// ---- URL and body contract with webapp/workbench/src/client.ts ----

// The URL shapes below are hand-copied from client.ts; the test then checks
// that client.ts still contains each method and template literal, so a drift
// on either side fails here. Body fields are parsed from types.ts.
func TestCe2ClientContractMatchesServerRoutes(t *testing.T) {
	src := filepath.Join("..", "..", "webapp", "workbench", "src")
	clientRaw, err := os.ReadFile(filepath.Join(src, "client.ts"))
	require.NoError(t, err)
	typesRaw, err := os.ReadFile(filepath.Join(src, "types.ts"))
	require.NoError(t, err)
	client, types := string(clientRaw), string(typesRaw)

	block := func(name string) string {
		i := strings.Index(client, "export const "+name+" =")
		require.GreaterOrEqual(t, i, 0, name)
		rest := client[i+1:]
		if j := strings.Index(rest, "export const "); j >= 0 {
			rest = rest[:j]
		}
		return rest
	}
	fields := func(typeName string) []string {
		re := regexp.MustCompile(`(?s)export type ` + typeName + ` = \{(.*?)\};`)
		m := re.FindStringSubmatch(types)
		require.NotNil(t, m, typeName)
		var out []string
		for _, f := range regexp.MustCompile(`(\w+)\??:`).FindAllStringSubmatch(m[1], -1) {
			out = append(out, f[1])
		}
		require.NotEmpty(t, out, typeName)
		return out
	}
	require.Contains(t, types, "export type EventPatch = Partial<NewEvent>;", "EventPatch carries exactly the NewEvent fields")

	// A valid sample per webapp field; a new webapp field without a sample fails.
	samples := map[string]string{
		"title": `"T"`, "description": `"d"`, "location": `"l"`, "start_at": `1700000000000`, "end_at": `1700003600000`,
		"all_day": `false`, "tz": `"UTC"`, "rrule": `"FREQ=DAILY"`, "exdates": `[1700086400000]`, "visibility": `"team"`,
		"issue_id": `""`, "participant_ids": `["u2"]`, "name": `"Ops"`, "color": `"#112233"`,
	}
	body := func(typeName string) string {
		var parts []string
		for _, f := range fields(typeName) {
			v, ok := samples[f]
			require.True(t, ok, "webapp %s field %q has no server contract sample", typeName, f)
			parts = append(parts, fmt.Sprintf("%q:%s", f, v))
		}
		return "{" + strings.Join(parts, ",") + "}"
	}

	cases := []struct {
		fn, method, literal, path, body string
		want                            int
	}{
		{"listCalendars", "GET", "`/teams/${pathSeg(teamId)}/calendars`", clTeamP + "/calendars", "", 200},
		{"createCalendar", "POST", "`/teams/${pathSeg(teamId)}/calendars`", clTeamP + "/calendars", body("NewCalendar"), 201},
		{"patchCalendar", "PATCH", "`/calendars/${pathSeg(id)}`", clCal(clTeamCal), body("CalendarPatch"), 200},
		{"listEvents", "GET", "`/teams/${pathSeg(teamId)}/events${query({from, to})}`", clTeamP + "/events?from=1700000000000&to=1700086400000", "", 200},
		{"createEvent", "POST", "`/calendars/${pathSeg(calendarId)}/events`", clCal(clTeamCal) + "/events", body("NewEvent"), 201},
		{"getEvent", "GET", "`/events/${pathSeg(id)}`", clEv(clEvTeam), "", 200},
		{"patchEvent", "PATCH", "`/events/${pathSeg(id)}`", clEv(clEvTeam), body("NewEvent"), 200},
		{"deleteEvent", "DELETE", "`/events/${pathSeg(id)}`", clEv(clEvTeam), "", 204},
		{"deleteCalendar", "DELETE", "`/calendars/${pathSeg(id)}`", clCal(clTeamCal), "", 204},
	}
	p, _, _, _ := ce2Plugin(t)
	for _, c := range cases {
		b := block(c.fn)
		assert.Contains(t, b, "'"+c.method+"'", c.fn)
		assert.Contains(t, b, c.literal, c.fn)
		w := projReq(p, c.method, c.path, "u1", c.body)
		assert.Equal(t, c.want, w.Code, "%s %s %s: %s", c.fn, c.method, c.path, w.Body.String())
	}
	// Every exported calendar/event function in client.ts is covered above.
	for _, m := range regexp.MustCompile(`export const (\w*(?:Calendar|Event)s?) =`).FindAllStringSubmatch(client, -1) {
		found := false
		for _, c := range cases {
			found = found || c.fn == m[1]
		}
		assert.True(t, found, "client function %s has no contract case", m[1])
	}
}

// ---- body handling ----

func TestCe2UnknownFieldsAreRejectedButKeyCaseIsNot(t *testing.T) {
	p, s, ws, _ := ce2Plugin(t)
	for _, c := range []struct{ method, path, body string }{
		{"POST", clTeamP + "/calendars", `{"name":"x","owner_id":"u1"}`},
		{"PATCH", clCal(clTeamCal), `{"name":"x","team_id":"` + ibTeam2 + `"}`},
		{"POST", clCal(clTeamCal) + "/events", `{"title":"T","start_at":1,"end_at":2,"tz":"UTC","created_by":"u3"}`},
		{"PATCH", clEv(clEvTeam), `{"team_id":"` + ibTeam2 + `"}`},
		{"PATCH", clEv(clEvTeam), `{"series_end_at":5}`},
	} {
		w := projReq(p, c.method, c.path, "u1", c.body)
		assert.Equal(t, 400, w.Code, c.method+" "+c.path+" "+c.body)
		assert.JSONEq(t, `{"error":"invalid JSON body"}`, w.Body.String())
	}
	assert.Empty(t, ws.all())
	assert.Zero(t, s.patchCalls)

	// encoding/json matches keys case-insensitively: "Title" is accepted as "title".
	require.Equal(t, 201, projReq(p, "POST", clCal(clTeamCal)+"/events", "u1", `{"Title":"Up","START_AT":1,"end_at":2,"tz":"UTC"}`).Code)
	assert.Equal(t, "Up", s.created[0].Title)
	assert.Equal(t, int64(1), s.created[0].StartAt)
}

func TestCe2BodySizeLimitAndMalformedBodies(t *testing.T) {
	routes := []struct{ method, path, base string }{
		{"POST", clTeamP + "/calendars", `{"name":"x"}`},
		{"PATCH", clCal(clTeamCal), `{"name":"x"}`},
		{"POST", clCal(clTeamCal) + "/events", `{"title":"T","start_at":1,"end_at":2,"tz":"UTC"}`},
		{"PATCH", clEv(clEvTeam), `{"title":"x"}`},
	}
	for _, rt := range routes {
		p, _, ws, _ := ce2Plugin(t)
		at := rt.base + strings.Repeat(" ", maxBodyBytes-len(rt.base))
		require.Len(t, at, maxBodyBytes)
		w := projReq(p, rt.method, rt.path, "u1", at)
		assert.Less(t, w.Code, 300, "exactly the limit passes: %s %s %s", rt.method, rt.path, w.Body.String())

		w = projReq(p, rt.method, rt.path, "u1", at+" ")
		assert.Equal(t, 413, w.Code, "one byte over: %s %s", rt.method, rt.path)
		assert.JSONEq(t, `{"error":"request body too large"}`, w.Body.String())

		n := len(ws.all())
		for _, bad := range []string{"", "not json", "{", `{}{}`, `[]`, `"x"`, `{"title":"x"} trailing`} {
			w := projReq(p, rt.method, rt.path, "u1", bad)
			assert.Equal(t, 400, w.Code, "%s %s %q", rt.method, rt.path, bad)
		}
		assert.Len(t, ws.all(), n, "rejected bodies publish nothing")
	}
}

func TestCe2PatchNullVersusEmptyPointerFields(t *testing.T) {
	p, s, _, _ := ce2Plugin(t)
	require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvTeam), "u3", `{"rrule":null,"participant_ids":null,"exdates":null,"issue_id":null,"title":null}`).Code)
	assert.Nil(t, s.patchBody.RRule, "rrule:null is ignored, not cleared")
	assert.Nil(t, s.patchBody.ParticipantIDs, "participant_ids:null is ignored")
	assert.Nil(t, s.patchBody.Exdates, "exdates:null is ignored")
	assert.Nil(t, s.patchBody.IssueID)
	assert.Nil(t, s.patchBody.Title)

	require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvTeam), "u3", `{"rrule":"","participant_ids":[],"exdates":[],"issue_id":""}`).Code)
	require.NotNil(t, s.patchBody.RRule)
	assert.Equal(t, "", *s.patchBody.RRule, `rrule:"" clears the recurrence`)
	require.NotNil(t, s.patchBody.ParticipantIDs)
	assert.Empty(t, *s.patchBody.ParticipantIDs, "participant_ids:[] clears the list")
	require.NotNil(t, s.patchBody.Exdates)
	assert.Empty(t, *s.patchBody.Exdates)
	require.NotNil(t, s.patchBody.IssueID)
	assert.Equal(t, "", *s.patchBody.IssueID)

	// A literal null body decodes to an empty patch; with the store reporting
	// changed=false nothing is published.
	p2, s2, ws, _ := ce2Plugin(t)
	s2.noop = true
	require.Equal(t, 200, projReq(p2, "PATCH", clEv(clEvTeam), "u3", `null`).Code)
	assert.Equal(t, store.EventPatch{}, s2.patchBody)
	assert.Empty(t, ws.all())
}

func TestCe2CreateParticipantNullVersusEmpty(t *testing.T) {
	p, s, _, _ := ce2Plugin(t)
	require.Equal(t, 201, projReq(p, "POST", clCal(clTeamCal)+"/events", "u1", `{"title":"T","start_at":1,"end_at":2,"tz":"UTC","participant_ids":null,"exdates":null}`).Code)
	require.Equal(t, 201, projReq(p, "POST", clCal(clTeamCal)+"/events", "u1", `{"title":"T","start_at":1,"end_at":2,"tz":"UTC","participant_ids":[],"exdates":[]}`).Code)
	require.Len(t, s.created, 2)
	assert.Nil(t, s.created[0].ParticipantIDs, "null reaches the store as nil")
	assert.Nil(t, s.created[0].Exdates)
	assert.NotNil(t, s.created[1].ParticipantIDs)
	assert.Empty(t, s.created[1].ParticipantIDs)
}

func TestCe2NumberFieldsMustBeJSONIntegers(t *testing.T) {
	p, s, ws, _ := ce2Plugin(t)
	for _, b := range []string{
		`{"title":"T","start_at":"1","end_at":2,"tz":"UTC"}`,
		`{"title":"T","start_at":1.5e12,"end_at":2,"tz":"UTC"}`,
		`{"title":"T","start_at":1e12,"end_at":2,"tz":"UTC"}`, // integer value in exponent form is still refused
		`{"title":"T","start_at":1.0,"end_at":2,"tz":"UTC"}`,
		`{"title":"T","start_at":99999999999999999999,"end_at":2,"tz":"UTC"}`,
		`{"title":"T","start_at":1,"end_at":2,"tz":"UTC","exdates":["1"]}`,
		`{"title":"T","start_at":1,"end_at":2,"tz":"UTC","exdates":[1.5]}`,
		`{"title":"T","start_at":1,"end_at":2,"tz":"UTC","exdates":[null,"x"]}`,
		`{"title":"T","start_at":1,"end_at":2,"tz":"UTC","exdates":1}`,
		`{"title":"T","start_at":1,"end_at":2,"tz":"UTC","all_day":"true"}`,
		`{"title":"T","start_at":1,"end_at":2,"tz":"UTC","participant_ids":"u2"}`,
	} {
		assert.Equal(t, 400, projReq(p, "POST", clCal(clTeamCal)+"/events", "u1", b).Code, b)
	}
	for _, b := range []string{`{"start_at":"1"}`, `{"end_at":1.5e12}`, `{"exdates":[1.5]}`, `{"exdates":["a"]}`, `{"all_day":1}`} {
		assert.Equal(t, 400, projReq(p, "PATCH", clEv(clEvTeam), "u3", b).Code, b)
	}
	assert.Empty(t, s.created)
	assert.Zero(t, s.patchCalls)
	assert.Empty(t, ws.all())
	// Negative epoch ms (before 1970) is a valid int64 and reaches the store.
	require.Equal(t, 201, projReq(p, "POST", clCal(clTeamCal)+"/events", "u1", `{"title":"T","start_at":-5,"end_at":-1,"tz":"UTC"}`).Code)
	assert.Equal(t, int64(-5), s.created[0].StartAt)
}

// ---- query handling ----

func TestCe2ListEventsQueryEdges(t *testing.T) {
	p, s, _, _ := ce2Plugin(t)
	for _, q := range []string{
		"", "to=2", "from=1", "from=&to=2", "from=1&to=", "from=abc&to=2", "from=1&to=x",
		"from=1.5&to=2", "from=1&to=2.0", "from=1e3&to=2e3", "from=99999999999999999999&to=1", "from=0x10&to=0x20",
	} {
		w := projReq(p, "GET", clTeamP+"/events?"+q, "u1", "")
		assert.Equal(t, 400, w.Code, q)
		assert.JSONEq(t, `{"error":"from and to must be epoch milliseconds"}`, w.Body.String(), q)
	}
	// Negative values parse; the range check is the store's.
	require.Equal(t, 200, projReq(p, "GET", clTeamP+"/events?from=-100&to=-1", "u1", "").Code)
	assert.Equal(t, int64(-100), s.rangeArgs.from)
	assert.Equal(t, int64(-1), s.rangeArgs.to)
	assert.Equal(t, teamID, s.rangeTeam, "the path team scopes the query")
	assert.Equal(t, maxEventRangeOccurrences, s.rangeArgs.limit)

	// No match: arrays, never null.
	w := projReq(p, "GET", clTeamP+"/events?from=1&to=2", "u1", "")
	require.Equal(t, 200, w.Code)
	assert.JSONEq(t, `{"events":[],"occurrences":[],"truncated":false}`, w.Body.String())
}

func TestCe2ListEventsCalendarFilterEdges(t *testing.T) {
	p, s, _, _ := ce2Plugin(t)
	get := func(cals string) int {
		return projReq(p, "GET", clTeamP+"/events?from=1&to=2&calendars="+cals, "u1", "").Code
	}
	require.Equal(t, 200, get(""))
	assert.Nil(t, s.rangeArgs.cals, "an empty filter means all calendars")

	assert.Equal(t, 400, get(clTeamCal+","), "trailing comma")
	assert.Equal(t, 400, get(","+clTeamCal), "leading comma")
	assert.Equal(t, 400, get(clTeamCal+",,"+clPersonal), "empty middle element")
	assert.Equal(t, 400, get(clTeamCal+",%20"+clPersonal), "space")
	assert.Equal(t, 400, get("bad"))

	ids := func(n int) string {
		out := make([]string, n)
		for i := range out {
			out[i] = clTeamCal
		}
		return strings.Join(out, ",")
	}
	require.Equal(t, 200, get(ids(maxCalendarFilter)), "exactly 50 ids")
	assert.Len(t, s.rangeArgs.cals, maxCalendarFilter, "duplicates are passed through as given")
	assert.Equal(t, 400, get(ids(maxCalendarFilter+1)), "51 ids")

	require.Equal(t, 200, get(clTeamCal+"%2C"+clPersonal), "an encoded comma splits too")
	assert.Equal(t, []string{clTeamCal, clPersonal}, s.rangeArgs.cals)

	// Another team's calendar id and an unknown id get the same answer as a
	// valid one (no existence probe); the query stays scoped to the path team.
	for _, id := range []string{clForeign, clMissing, clOtherPers} {
		w := projReq(p, "GET", clTeamP+"/events?from=1&to=2&calendars="+id, "u1", "")
		assert.Equal(t, 200, w.Code, id)
		assert.JSONEq(t, `{"events":[],"occurrences":[],"truncated":false}`, w.Body.String(), id)
		assert.Equal(t, teamID, s.rangeTeam)
	}
}

// ---- access matrix ----

func TestCe2AccessMatrixPerIdentity(t *testing.T) {
	type step struct {
		method, path, body string
	}
	steps := []step{
		{"GET", clTeamP + "/calendars", ""},
		{"POST", clTeamP + "/calendars", `{"name":"x"}`},
		{"PATCH", clCal(clTeamCal), `{"name":"y"}`},
		{"PATCH", clCal(clPersonal), `{"name":"y"}`},
		{"DELETE", clCal(clPersonal), ""},
		{"GET", clTeamP + "/events?from=1&to=2", ""},
		{"POST", clCal(clTeamCal) + "/events", `{"title":"T","start_at":1,"end_at":2,"tz":"UTC"}`},
		{"POST", clCal(clPersonal) + "/events", `{"title":"T","start_at":1,"end_at":2,"tz":"UTC"}`},
		{"GET", clEv(clEvTeam), ""},
		{"GET", clEv(clEvPriv), ""},
		{"GET", clEv(clEvOnPers), ""},
		{"PATCH", clEv(clEvTeam), `{"title":"z"}`},
		{"PATCH", clEv(clEvPriv), `{"title":"z"}`},
		{"PATCH", clEv(clEvOnPers), `{"title":"z"}`},
		{"DELETE", clEv(clEvOnPers), ""},
		{"DELETE", clEv(clEvPriv), ""},
		{"DELETE", clEv(clEvTeam), ""},
		{"DELETE", clCal(clTeamCal), ""},
	}
	// A member who owns nothing: team resources work, u1's personal calendar
	// and private event are hidden (404), u1's team-visible event is read-only.
	member := []int{200, 201, 200, 404, 404, 200, 201, 404, 200, 404, 200, 200, 404, 403, 403, 404, 204, 204}
	outsider := []int{403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403}
	for _, c := range []struct {
		user string
		want []int
	}{
		{"bot1", member},
		{"guest1", member},
		{"admin1", member}, // a non-member system admin passes view_team but gets no personal-calendar rights
		{"deact1", outsider},
		{"out", outsider},
	} {
		p, s, ws, _ := ce2Plugin(t)
		for i, st := range steps {
			w := projReq(p, st.method, st.path, c.user, st.body)
			assert.Equal(t, c.want[i], w.Code, "%s: %s %s %s", c.user, st.method, st.path, w.Body.String())
		}
		if c.want[0] == 403 {
			assert.Empty(t, ws.all(), c.user)
			assert.Empty(t, s.created, c.user)
			assert.Zero(t, s.patchCalls, c.user)
		} else {
			assert.Equal(t, c.user, s.rangeArgs.viewer, "the caller is the range viewer")
		}
	}
}

func TestCe2PrivateEventVisibilityEdges(t *testing.T) {
	p, s, ws, _ := ce2Plugin(t)
	// u2 is a participant: reads, cannot edit.
	assert.Equal(t, 200, projReq(p, "GET", clEv(clEvPriv), "u2", "").Code)
	assert.Equal(t, 403, projReq(p, "PATCH", clEv(clEvPriv), "u2", `{"title":"x"}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", clEv(clEvPriv), "u2", "").Code)
	// u2 removed from the participants: the event disappears (404, not 403).
	s.events[clEvPriv].ParticipantIDs = []string{}
	assert.Equal(t, 404, projReq(p, "GET", clEv(clEvPriv), "u2", "").Code)
	assert.Equal(t, 404, projReq(p, "PATCH", clEv(clEvPriv), "u2", `{"title":"x"}`).Code)
	assert.Equal(t, 404, projReq(p, "DELETE", clEv(clEvPriv), "u2", "").Code)
	// The hidden 404 equals the unknown-id 404.
	assert.Equal(t, projReq(p, "GET", clEv(clMissing), "u2", "").Body.String(), projReq(p, "GET", clEv(clEvPriv), "u2", "").Body.String())
	// Range viewer is the caller for each user.
	for _, u := range []string{"u2", "u3", "guest1"} {
		require.Equal(t, 200, projReq(p, "GET", clTeamP+"/events?from=1&to=2", u, "").Code)
		assert.Equal(t, u, s.rangeArgs.viewer)
	}
	assert.Zero(t, s.patchCalls)
	assert.Empty(t, ws.all())
}

func TestCe2BadAndUnknownPathIDs(t *testing.T) {
	p, s, ws, _ := ce2Plugin(t)
	bad := []string{"bad", strings.Repeat("a", 27), strings.Repeat("a", 25), "abcdefghijklmnopqrstuvwxy-"}
	for _, id := range bad {
		for _, rt := range []struct{ method, path, body string }{
			{"PATCH", clCal(id), `{"name":"x"}`}, {"DELETE", clCal(id), ""},
			{"POST", clCal(id) + "/events", `{"title":"T"}`},
			{"GET", clEv(id), ""}, {"PATCH", clEv(id), `{}`}, {"DELETE", clEv(id), ""},
			{"GET", clBase + "/teams/" + id + "/calendars", ""}, {"POST", clBase + "/teams/" + id + "/calendars", `{"name":"x"}`},
			{"GET", clBase + "/teams/" + id + "/events?from=1&to=2", ""},
		} {
			assert.Equal(t, 400, projReq(p, rt.method, rt.path, "u1", rt.body).Code, rt.method+" "+rt.path)
		}
	}
	for _, rt := range []struct{ method, path, body string }{
		{"PATCH", clCal(clMissing), `{"name":"x"}`}, {"DELETE", clCal(clMissing), ""},
		{"POST", clCal(clMissing) + "/events", `{"title":"T"}`},
		{"GET", clEv(clMissing), ""}, {"PATCH", clEv(clMissing), `{}`}, {"DELETE", clEv(clMissing), ""},
	} {
		w := projReq(p, rt.method, rt.path, "u1", rt.body)
		assert.Equal(t, 404, w.Code, rt.method+" "+rt.path)
		assert.JSONEq(t, `{"error":"not found"}`, w.Body.String())
	}
	// An event whose calendar row is gone is a 404 too.
	s.events[clEvTeam].CalendarID = clMissing
	assert.Equal(t, 404, projReq(p, "GET", clEv(clEvTeam), "u1", "").Code)
	assert.Empty(t, ws.all())
}

// ---- moves ----

func TestCe2MoveEdges(t *testing.T) {
	t.Run("team calendar to my personal calendar keeps a team audience", func(t *testing.T) {
		p, s, ws, _ := ce2Plugin(t)
		require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"calendar_id":"`+clPersonal+`"}`).Code)
		assert.Equal(t, clPersonal, s.events[clEvTeam].CalendarID)
		assert.Equal(t, []string{"calendar_event_updated>team:" + teamID}, ce2Seq(ws))
	})
	t.Run("team calendar to my personal calendar as private", func(t *testing.T) {
		p, _, ws, _ := ce2Plugin(t)
		require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"calendar_id":"`+clPersonal+`","visibility":"private"}`).Code)
		assert.Equal(t, []string{
			"calendar_event_deleted>team:" + teamID,
			"calendar_event_updated>user:u1", // new calendar owner
			"calendar_event_updated>user:u3", // creator
		}, ce2Seq(ws))
	})
	t.Run("onto another member's personal calendar is 404", func(t *testing.T) {
		p, s, ws, _ := ce2Plugin(t)
		w := projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"calendar_id":"`+clOtherPers+`"}`)
		assert.Equal(t, 404, w.Code)
		assert.Equal(t, projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"calendar_id":"`+clMissing+`"}`).Body.String(), w.Body.String(),
			"indistinguishable from an unknown calendar")
		assert.Zero(t, s.patchCalls)
		assert.Empty(t, ws.all())
	})
	t.Run("to another team's calendar is 400", func(t *testing.T) {
		p, s, ws, _ := ce2Plugin(t)
		w := projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"calendar_id":"`+clForeign+`"}`)
		assert.Equal(t, 400, w.Code)
		assert.JSONEq(t, `{"error":"calendar must belong to the same team"}`, w.Body.String())
		assert.Zero(t, s.patchCalls)
		assert.Empty(t, ws.all())
	})
	t.Run("malformed target", func(t *testing.T) {
		p, s, _, _ := ce2Plugin(t)
		for _, b := range []string{`{"calendar_id":""}`, `{"calendar_id":"bad"}`, `{"calendar_id":1}`} {
			assert.Equal(t, 400, projReq(p, "PATCH", clEv(clEvTeam), "u1", b).Code, b)
		}
		assert.Zero(t, s.patchCalls)
	})
	t.Run("same calendar is a no-op: no target lookup, no publish", func(t *testing.T) {
		p, s, ws, _ := ce2Plugin(t)
		s.noop = true
		require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"calendar_id":"`+clTeamCal+`"}`).Code)
		assert.Equal(t, []string{clTeamCal}, s.getCalCalls, "only the current calendar is loaded")
		require.NotNil(t, s.patchBody.CalendarID)
		assert.Equal(t, clTeamCal, *s.patchBody.CalendarID)
		assert.Empty(t, ws.all())
	})
	t.Run("a non-owner cannot move an event off a personal calendar", func(t *testing.T) {
		p, s, _, _ := ce2Plugin(t)
		assert.Equal(t, 403, projReq(p, "PATCH", clEv(clEvOnPers), "u3", `{"calendar_id":"`+clTeamCal+`"}`).Code)
		assert.Zero(t, s.patchCalls)
	})
}

// ---- issue_id ----

func TestCe2IssueIDEdges(t *testing.T) {
	create := func(p *Plugin, extra string) int {
		return projReq(p, "POST", clCal(clTeamCal)+"/events", "u1", `{"title":"T","start_at":1,"end_at":2,"tz":"UTC"`+extra+`}`).Code
	}
	patch := func(p *Plugin, body string) int {
		return projReq(p, "PATCH", clEv(clEvTeam), "u1", body).Code
	}

	t.Run("deleted issue is 400", func(t *testing.T) {
		p, s, ws, _ := ce2Plugin(t)
		p.issues = &fakeIssues{getErr: store.ErrNotFound} // GetIssue hides delete_at <> 0 rows
		assert.Equal(t, 400, create(p, `,"issue_id":"`+issueID+`"`))
		assert.Equal(t, 400, patch(p, `{"issue_id":"`+issueID+`"}`))
		assert.Empty(t, s.created)
		assert.Zero(t, s.patchCalls)
		assert.Empty(t, ws.all())
	})
	t.Run("nil issue without error is 400", func(t *testing.T) {
		p, _, _, _ := ce2Plugin(t)
		p.issues = &fakeIssues{}
		assert.Equal(t, 400, create(p, `,"issue_id":"`+issueID+`"`))
	})
	t.Run("another team's issue is 400 on create, patch and move", func(t *testing.T) {
		p, s, _, _ := ce2Plugin(t)
		p.issues = &fakeIssues{issue: &store.Issue{ID: issueID, ProjectID: projID}}
		p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: ibTeam2}}
		assert.Equal(t, 400, create(p, `,"issue_id":"`+issueID+`"`))
		assert.Equal(t, 400, patch(p, `{"issue_id":"`+issueID+`","calendar_id":"`+clPersonal+`"}`))
		assert.Zero(t, s.patchCalls)
	})
	t.Run("malformed id is 400 even without an issue store", func(t *testing.T) {
		p, _, _, _ := ce2Plugin(t)
		for _, id := range []string{"bad", strings.Repeat("a", 27), "../../etc/passwd", " " + issueID} {
			assert.Equal(t, 400, create(p, `,"issue_id":"`+id+`"`), id)
			assert.Equal(t, 400, patch(p, `{"issue_id":"`+id+`"}`), id)
		}
	})
	t.Run("empty clears and needs no issue store", func(t *testing.T) {
		p, s, _, _ := ce2Plugin(t)
		assert.Equal(t, 201, create(p, `,"issue_id":""`))
		assert.Equal(t, 200, patch(p, `{"issue_id":""}`))
		require.NotNil(t, s.patchBody.IssueID)
		assert.Equal(t, "", *s.patchBody.IssueID)
		assert.Equal(t, 200, patch(p, `{"title":"no link field"}`))
	})
	t.Run("valid id without issue store is 503", func(t *testing.T) {
		p, s, ws, _ := ce2Plugin(t)
		assert.Equal(t, 503, create(p, `,"issue_id":"`+issueID+`"`))
		assert.Equal(t, 503, patch(p, `{"issue_id":"`+issueID+`"}`))
		assert.Empty(t, s.created)
		assert.Empty(t, ws.all())
	})
	t.Run("issue lookup errors map like store errors", func(t *testing.T) {
		p, _, _, _ := ce2Plugin(t)
		p.issues = &fakeIssues{getErr: store.ErrRetry}
		assert.Equal(t, 409, create(p, `,"issue_id":"`+issueID+`"`))
		p.issues = &fakeIssues{getErr: errors.New(`dial /var/run/postgresql/.s.PGSQL.5432`)}
		w := projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"issue_id":"`+issueID+`"}`)
		assert.Equal(t, 500, w.Code)
		assert.NotContains(t, w.Body.String(), "/var/run")
	})
}

// ---- websocket ----

func TestCe2WebsocketAudienceEdges(t *testing.T) {
	t.Run("private create with the creator among participants: one event per user", func(t *testing.T) {
		p, _, ws, _ := ce2Plugin(t)
		require.Equal(t, 201, projReq(p, "POST", clCal(clPersonal)+"/events", "u1",
			`{"title":"T","start_at":1,"end_at":2,"tz":"UTC","visibility":"private","participant_ids":["u1","u2","u2"]}`).Code)
		assert.Equal(t, []string{"calendar_event_created>user:u1", "calendar_event_created>user:u2"}, ce2Seq(ws))
	})
	t.Run("team-visible create on a personal calendar goes to the team", func(t *testing.T) {
		p, _, ws, _ := ce2Plugin(t)
		require.Equal(t, 201, projReq(p, "POST", clCal(clPersonal)+"/events", "u1", `{"title":"T","start_at":1,"end_at":2,"tz":"UTC"}`).Code)
		assert.Equal(t, []string{"calendar_event_created>team:" + teamID}, ce2Seq(ws))
	})
	t.Run("private to team: one team update, no per-user deletes", func(t *testing.T) {
		p, _, ws, _ := ce2Plugin(t)
		require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvPriv), "u1", `{"visibility":"team"}`).Code)
		assert.Equal(t, []string{"calendar_event_updated>team:" + teamID}, ce2Seq(ws))
	})
	t.Run("team to private: team delete omits the new audience, then one update per user", func(t *testing.T) {
		p, _, ws, _ := ce2Plugin(t)
		require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvOnPers), "u1", `{"visibility":"private","participant_ids":["u2","u1"]}`).Code)
		assert.Equal(t, []string{
			"calendar_event_deleted>team:" + teamID,
			"calendar_event_updated>user:u1",
			"calendar_event_updated>user:u2",
		}, ce2Seq(ws))
		assert.Equal(t, map[string]bool{"u1": true, "u2": true}, ws.all()[0].omit, "users who stay never see the delete")
	})
	t.Run("private to private: removed users get deleted, kept users one update", func(t *testing.T) {
		p, _, ws, _ := ce2Plugin(t)
		require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvPriv), "u1", `{"participant_ids":["u3","u1","u3"]}`).Code)
		assert.Equal(t, []string{
			"calendar_event_updated>user:u1",
			"calendar_event_updated>user:u3",
			"calendar_event_deleted>user:u2",
		}, ce2Seq(ws))
	})
	t.Run("private to private with no audience change: no deletes", func(t *testing.T) {
		p, _, ws, _ := ce2Plugin(t)
		require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvPriv), "u1", `{"title":"new"}`).Code)
		assert.Equal(t, []string{"calendar_event_updated>user:u1", "calendar_event_updated>user:u2"}, ce2Seq(ws))
	})
	t.Run("changed=false publishes nothing", func(t *testing.T) {
		p, s, ws, _ := ce2Plugin(t)
		s.noop = true
		require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvPriv), "u1", `{"visibility":"team"}`).Code)
		assert.Empty(t, ws.all())
	})
	t.Run("deleting a private event goes to the old audience", func(t *testing.T) {
		p, s, ws, _ := ce2Plugin(t)
		s.events[clEvPriv].CreatedBy = "u3"
		s.events[clEvPriv].ParticipantIDs = []string{"u2", "u1"}
		require.Equal(t, 204, projReq(p, "DELETE", clEv(clEvPriv), "u1", "").Code)
		assert.Equal(t, []string{
			"calendar_event_deleted>user:u1",
			"calendar_event_deleted>user:u3",
			"calendar_event_deleted>user:u2",
		}, ce2Seq(ws))
	})
	t.Run("deleting a team calendar publishes only calendar_deleted", func(t *testing.T) {
		p, _, ws, _ := ce2Plugin(t)
		require.Equal(t, 204, projReq(p, "DELETE", clCal(clTeamCal), "u1", "").Code)
		assert.Equal(t, []string{"calendar_deleted>team:" + teamID}, ce2Seq(ws),
			"its events are dropped by the client from calendar_deleted")
	})
}

func TestCe2WebsocketPayloadTeamIDAndEventShape(t *testing.T) {
	p, _, ws, _ := ce2Plugin(t)
	w := projReq(p, "POST", clCal(clPersonal)+"/events", "u1", strings.Replace(ce2FullEvent, `"visibility":"team"`, `"visibility":"private"`, 1))
	require.Equal(t, 201, w.Code, w.Body.String())
	created := ce2JSON(t, w)
	id, _ := created["id"].(string)
	require.NotEmpty(t, id)

	g := projReq(p, "GET", clEv(id), "u2", "")
	require.Equal(t, 200, g.Code)
	got := ce2JSON(t, g)
	for _, e := range ws.all() {
		assert.Equal(t, got, e.data["event"], "the websocket event JSON is the GET shape (%s>%s)", e.name, e.user)
	}

	pw := projReq(p, "PATCH", clEv(id), "u1", `{"title":"Renamed","visibility":"team"}`)
	require.Equal(t, 200, pw.Code)
	patched := ce2JSON(t, pw)
	last := ws.all()[len(ws.all())-1]
	assert.Equal(t, "calendar_event_updated", last.name)
	assert.Equal(t, patched, last.data["event"])

	require.Equal(t, 201, projReq(p, "POST", clTeamP+"/calendars", "u1", `{"name":"Ops"}`).Code)
	require.Equal(t, 200, projReq(p, "PATCH", clCal(clPersonal), "u1", `{"name":"Mine"}`).Code)
	require.Equal(t, 204, projReq(p, "DELETE", clEv(id), "u1", "").Code)
	require.Equal(t, 204, projReq(p, "DELETE", clCal(clTeamCal), "u1", "").Code)

	all := ws.all()
	require.NotEmpty(t, all)
	for _, e := range all {
		assert.Equal(t, teamID, e.data["team_id"], "%s carries team_id", e.name)
	}
}

// ---- errors ----

func TestCe2StoreErrorsAreSafeAndMapped(t *testing.T) {
	routes := []struct{ method, path, body string }{
		{"GET", clTeamP + "/calendars", ""},
		{"POST", clTeamP + "/calendars", `{"name":"x"}`},
		{"PATCH", clCal(clTeamCal), `{"name":"x"}`},
		{"DELETE", clCal(clTeamCal), ""},
		{"GET", clTeamP + "/events?from=1&to=2", ""},
		{"POST", clCal(clTeamCal) + "/events", `{"title":"T","start_at":1,"end_at":2,"tz":"UTC"}`},
		{"GET", clEv(clEvTeam), ""},
		{"PATCH", clEv(clEvTeam), `{"title":"x"}`},
		{"DELETE", clEv(clEvTeam), ""},
	}
	pathErr := errors.New(`open C:\ProgramData\workbench\events.db: access denied (/var/lib/workbench/data)`)
	for _, rt := range routes {
		p, s, ws, _ := ce2Plugin(t)
		s.err = pathErr
		w := projReq(p, rt.method, rt.path, "u1", rt.body)
		assert.Equal(t, 500, w.Code, rt.method+" "+rt.path)
		assert.JSONEq(t, `{"error":"internal error"}`, w.Body.String(), rt.method+" "+rt.path)
		assert.NotContains(t, w.Body.String(), "ProgramData")
		assert.NotContains(t, w.Body.String(), "/var/lib")

		s.err = fmt.Errorf("tx: %w", store.ErrRetry)
		w = projReq(p, rt.method, rt.path, "u1", rt.body)
		assert.Equal(t, 409, w.Code, rt.method+" "+rt.path)
		assert.JSONEq(t, `{"error":"please retry"}`, w.Body.String())
		assert.Empty(t, ws.all())
	}
}

func TestCe2CalendarNameConflictIs409WithMessage(t *testing.T) {
	p, s, ws, _ := ce2Plugin(t)
	conflict := fmt.Errorf("%w: calendar name already used", store.ErrConflict)
	s.createCalErr = conflict
	w := projReq(p, "POST", clTeamP+"/calendars", "u1", `{"name":"Team"}`)
	assert.Equal(t, 409, w.Code)
	assert.Contains(t, ce2JSON(t, w)["error"], "calendar name already used")

	s.patchCalErr = conflict
	w = projReq(p, "PATCH", clCal(clTeamCal), "u1", `{"name":"team"}`)
	assert.Equal(t, 409, w.Code)
	assert.Contains(t, ce2JSON(t, w)["error"], "calendar name already used")
	assert.Empty(t, ws.all())
}

// ---- 405 before auth ----

func TestCe2UnsupportedMethodsAre405BeforeAuth(t *testing.T) {
	p, _, _, _ := ce2Plugin(t)
	all := []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD", "TRACE"}
	routes := []struct {
		path    string
		allowed []string
	}{
		{clTeamP + "/calendars", []string{"GET", "POST"}},
		{clCal(clTeamCal), []string{"PATCH", "DELETE"}},
		{clTeamP + "/events?from=1&to=2", []string{"GET"}},
		{clCal(clTeamCal) + "/events", []string{"POST"}},
		{clEv(clEvTeam), []string{"GET", "PATCH", "DELETE"}},
	}
	for _, rt := range routes {
		for _, m := range all {
			isAllowed := false
			for _, a := range rt.allowed {
				isAllowed = isAllowed || a == m
			}
			w := projReq(p, m, rt.path, "", "{}")
			if isAllowed {
				assert.Equal(t, 401, w.Code, m+" "+rt.path)
				continue
			}
			assert.Equal(t, 405, w.Code, m+" "+rt.path)
			if m != "HEAD" {
				assert.JSONEq(t, `{"error":"method not allowed"}`, w.Body.String(), m+" "+rt.path)
			}
		}
	}
	// 405 also comes before the 400 for a bad id.
	assert.Equal(t, 405, projReq(p, "PUT", clEv("bad"), "", "").Code)
	assert.Equal(t, 405, projReq(p, "GET", clCal("bad"), "u1", "").Code)
}
