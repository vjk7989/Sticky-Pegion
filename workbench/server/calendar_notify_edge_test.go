package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// cnEv builds an event for the pure eventNotices checks.
func cnEv(title string, parts ...string) *store.Event {
	return &store.Event{ID: "e", CalendarID: "c1", TeamID: teamID, Title: title, StartAt: 1, EndAt: 2, TZ: "UTC",
		Visibility: "team", ParticipantIDs: parts}
}

// cnReq is a request carrying only the acting user, for direct notify calls.
func cnReq(user string) *http.Request {
	r := httptest.NewRequest(http.MethodPatch, "/", nil)
	r.Header.Set("Mattermost-User-ID", user)
	return r
}

// cnCalls counts the mock calls to method.
func cnCalls(api *plugintest.API, method string) int {
	n := 0
	for _, c := range api.Calls {
		if c.Method == method {
			n++
		}
	}
	return n
}

// cnInboxItems returns the "item" payloads of the inbox_item events, with their target.
func cnInboxItems(t *testing.T, ws *clWS) []clWSEvent {
	t.Helper()
	var out []clWSEvent
	for _, e := range ws.all() {
		if e.name == "inbox_item" {
			out = append(out, e)
		}
	}
	return out
}

func TestCnEventNoticesEdges(t *testing.T) {
	t.Run("both nil", func(t *testing.T) {
		assert.Nil(t, eventNotices(nil, nil))
	})

	t.Run("duplicates are not collapsed by the pure function", func(t *testing.T) {
		// The store normalizes (dedupes, sorts) participant ids, so this cannot
		// reach production; the function itself does not dedupe.
		assert.Equal(t, []eventNotice{{"a", "invited"}, {"a", "invited"}}, eventNotices(nil, cnEv("t", "a", "a")))
	})

	t.Run("actor in the list is still listed (notify skips it)", func(t *testing.T) {
		assert.Equal(t, []eventNotice{{"u1", "invited"}, {"u2", "invited"}}, eventNotices(nil, cnEv("t", "u1", "u2")))
	})

	t.Run("removed and title changed: only cancelled for that user", func(t *testing.T) {
		got := eventNotices(cnEv("t", "a", "b"), cnEv("new", "a"))
		assert.Equal(t, []eventNotice{{"a", "updated"}, {"b", "cancelled"}}, got)
		for _, n := range got {
			if n.user == "b" {
				assert.Equal(t, "cancelled", n.kind)
			}
		}
	})

	t.Run("all participants replaced with a relevant change: no updated", func(t *testing.T) {
		got := eventNotices(cnEv("t", "a", "b"), cnEv("new", "c", "d"))
		assert.Equal(t, []eventNotice{{"c", "invited"}, {"d", "invited"}, {"a", "cancelled"}, {"b", "cancelled"}}, got)
	})

	for _, tc := range []struct {
		name string
		mut  func(e *store.Event)
	}{
		{"exdates only (occurrence delete from the calendar UI)", func(e *store.Event) { e.Exdates = []int64{100} }},
		{"visibility team to private", func(e *store.Event) { e.Visibility = "private" }},
		{"calendar move", func(e *store.Event) { e.CalendarID = "c2" }},
		{"issue_id change", func(e *store.Event) { e.IssueID = "issueissueissueissueissu1" }},
		{"description change", func(e *store.Event) { e.Description = "more" }},
	} {
		t.Run("no notice: "+tc.name, func(t *testing.T) {
			cur := cnEv("t", "a", "b")
			tc.mut(cur)
			assert.Nil(t, eventNotices(cnEv("t", "a", "b"), cur))
		})
	}

	t.Run("tz change on an all-day event counts as a time change", func(t *testing.T) {
		prev, cur := cnEv("t", "a"), cnEv("t", "a")
		prev.AllDay, cur.AllDay = true, true
		cur.TZ = "Asia/Tokyo"
		assert.Equal(t, []eventNotice{{"a", "updated"}}, eventNotices(prev, cur))
	})

	t.Run("order follows input order, not user id", func(t *testing.T) {
		assert.Equal(t, []eventNotice{{"z", "invited"}, {"a", "invited"}}, eventNotices(nil, cnEv("t", "z", "a")))
		// invited/updated in cur order, then cancelled in prev order
		got := eventNotices(cnEv("t", "y", "m", "x"), cnEv("t2", "m", "b", "a"))
		assert.Equal(t, []eventNotice{{"m", "updated"}, {"b", "invited"}, {"a", "invited"}, {"y", "cancelled"}, {"x", "cancelled"}}, got)
		// deterministic across runs
		for range 5 {
			assert.Equal(t, got, eventNotices(cnEv("t", "y", "m", "x"), cnEv("t2", "m", "b", "a")))
		}
		assert.Equal(t, []eventNotice{{"q", "cancelled"}, {"b", "cancelled"}}, eventNotices(cnEv("t", "q", "b"), nil))
	})
}

func TestCnRecipientFilterUsesTheEventTeam(t *testing.T) {
	p, _, fi, ws, api := notifyPlugin(t)
	api.On("GetUser", "t2user").Return(&model.User{Id: "t2user"}, nil).Maybe()
	api.On("HasPermissionToTeam", "t2user", teamID, model.PermissionViewTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", "t2user", ibTeam2, model.PermissionViewTeam).Return(true).Maybe()

	// Event on team 2: u2/u3 (team 1 members only) are skipped, t2user is kept.
	ev := cnEv("Foreign", "u2", "u3", "t2user")
	ev.ID, ev.TeamID = "evt2evt2evt2evt2evt2evt211", ibTeam2
	p.notifyEventParticipants(cnReq("u1"), nil, ev)
	assert.Equal(t, []string{"t2user:invited"}, fi.kinds())
	require.Len(t, fi.batches, 1)
	assert.Equal(t, ibTeam2, fi.batches[0][0].TeamID)
	api.AssertCalled(t, "HasPermissionToTeam", "u2", ibTeam2, model.PermissionViewTeam)
	api.AssertNotCalled(t, "HasPermissionToTeam", "u2", teamID, model.PermissionViewTeam)
	assert.Equal(t, []string{"user:t2user"}, ws.named("inbox_item"))

	// Event on team 1: the team-2-only member is skipped.
	p, _, fi, ws, api = notifyPlugin(t)
	api.On("GetUser", "t2user").Return(&model.User{Id: "t2user"}, nil).Maybe()
	api.On("HasPermissionToTeam", "t2user", teamID, model.PermissionViewTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", "t2user", ibTeam2, model.PermissionViewTeam).Return(true).Maybe()
	w := projReq(p, "POST", clCal(clTeamCal)+"/events", "u1", `{"title":"S","start_at":1,"end_at":2,"tz":"UTC","participant_ids":["t2user","u2"]}`)
	require.Equal(t, 201, w.Code, w.Body.String())
	assert.Equal(t, []string{"u2:invited"}, fi.kinds())
	assert.Equal(t, []string{"user:u2"}, ws.named("inbox_item"))
}

func TestCnAllLookupsFailNoStoreCall(t *testing.T) {
	p, _, fi, ws, api := notifyPlugin(t)
	var logged []string
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		logged = append(logged, a.String(0))
	}).Return().Maybe()
	api.On("GetUser", "ghost2").Return(nil, &model.AppError{Message: "no user"}).Maybe()
	api.On("GetUser", "nilusr").Return(nil, nil).Maybe()

	w := projReq(p, "POST", clCal(clTeamCal)+"/events", "u1", `{"title":"S","start_at":1,"end_at":2,"tz":"UTC","participant_ids":["ghost","ghost2","nilusr"]}`)
	require.Equal(t, 201, w.Code, w.Body.String())
	assert.Empty(t, fi.batches, "no store call when nobody is left")
	assert.Empty(t, ws.named("inbox_item"))
	assert.Equal(t, []string{"workbench: get event participant failed", "workbench: get event participant failed"}, logged,
		"each lookup error is logged; a nil user without error is skipped silently")
	for _, u := range []string{"ghost", "ghost2", "nilusr"} {
		api.AssertNotCalled(t, "HasPermissionToTeam", u, mock.Anything, mock.Anything)
	}
}

func TestCnSystemAdminAndGuestFollowHasPermissionToTeam(t *testing.T) {
	// The plugin has no role logic of its own: it trusts HasPermissionToTeam.
	// On a real server that returns true for a system admin who is not a team
	// member (system-scope permission), so such an admin IS invited.
	p, _, fi, _, api := notifyPlugin(t)
	api.On("GetUser", "admin").Return(&model.User{Id: "admin", Roles: model.SystemAdminRoleId + " " + model.SystemUserRoleId}, nil).Maybe()
	api.On("HasPermissionToTeam", "admin", teamID, model.PermissionViewTeam).Return(true).Maybe()
	api.On("GetUser", "admin2").Return(&model.User{Id: "admin2", Roles: model.SystemAdminRoleId}, nil).Maybe()
	api.On("HasPermissionToTeam", "admin2", teamID, model.PermissionViewTeam).Return(false).Maybe()
	api.On("GetUser", "guest").Return(&model.User{Id: "guest", Roles: model.SystemGuestRoleId}, nil).Maybe()
	api.On("HasPermissionToTeam", "guest", teamID, model.PermissionViewTeam).Return(true).Maybe()
	api.On("GetUser", "guest2").Return(&model.User{Id: "guest2", Roles: model.SystemGuestRoleId}, nil).Maybe()
	api.On("HasPermissionToTeam", "guest2", teamID, model.PermissionViewTeam).Return(false).Maybe()

	p.notifyEventParticipants(cnReq("u1"), nil, cnEv("S", "admin", "admin2", "guest", "guest2"))
	assert.Equal(t, []string{"admin:invited", "guest:invited"}, fi.kinds())
}

func TestCnFiftyParticipantsRPCCount(t *testing.T) {
	p, _, fi, ws, api := notifyPlugin(t)
	ids := make([]string, 50)
	for i := range ids {
		ids[i] = fmt.Sprintf("p%02d", i)
		api.On("GetUser", ids[i]).Return(&model.User{Id: ids[i]}, nil).Maybe()
		api.On("HasPermissionToTeam", ids[i], teamID, model.PermissionViewTeam).Return(true).Maybe()
	}
	cur := cnEv("Big", ids...)
	p.notifyEventParticipants(cnReq("u1"), nil, cur)
	require.Len(t, fi.batches, 1, "one batch for all 50")
	assert.Len(t, fi.batches[0], 50)
	assert.Equal(t, 50, cnCalls(api, "GetUser"), "one GetUser per participant, no bulk lookup")
	assert.Equal(t, 50, cnCalls(api, "HasPermissionToTeam"), "one permission RPC per participant")
	assert.Len(t, ws.named("inbox_item"), 50)

	// No caching: a second change in the same process repeats every lookup.
	prev := cnEv("Big", ids...)
	cur2 := cnEv("Bigger", ids...)
	p.notifyEventParticipants(cnReq("u1"), prev, cur2)
	assert.Equal(t, 100, cnCalls(api, "GetUser"))
	assert.Equal(t, 100, cnCalls(api, "HasPermissionToTeam"))
}

func TestCnDuplicateParticipantsReachTheBatchTwice(t *testing.T) {
	// Unreachable through the real store (it dedupes participant ids), but the
	// notifier does not dedupe: it looks the user up twice and sends both rows
	// to AddEventItems, which dedupes per batch.
	p, _, fi, _, api := notifyPlugin(t)
	p.notifyEventParticipants(cnReq("u1"), nil, cnEv("S", "u2", "u2"))
	require.Len(t, fi.batches, 1)
	assert.Len(t, fi.batches[0], 2)
	assert.Equal(t, 2, cnCalls(api, "GetUser"))
}

func TestCnStoreWriteFailureNotifiesNobody(t *testing.T) {
	p, fc, fi, ws, _ := notifyPlugin(t)
	fc.err = fmt.Errorf("%w: bad", store.ErrInvalid)
	w := projReq(p, "POST", clCal(clTeamCal)+"/events", "u1", `{"title":"S","start_at":1,"end_at":2,"tz":"UTC","participant_ids":["u2"]}`)
	assert.NotEqual(t, 201, w.Code)
	assert.Empty(t, fi.batches)
	assert.Empty(t, ws.named("inbox_item"))
}

func TestCnNotifyStoreErrorLeavesResponseAndCalendarEvent(t *testing.T) {
	type res struct {
		code int
		body string
		cal  []string
	}
	run := func(fail bool, method, path, body, calEvent string) res {
		p, _, fi, ws, api := notifyPlugin(t)
		api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
		if fail {
			fi.err = fmt.Errorf("db down")
		}
		w := projReq(p, method, path, "u1", body)
		if fail {
			assert.Len(t, fi.batches, 1, "the store was attempted")
			assert.Empty(t, ws.named("inbox_item"))
		} else {
			assert.NotEmpty(t, ws.named("inbox_item"))
		}
		return res{w.Code, w.Body.String(), ws.named(calEvent)}
	}
	for _, tc := range []struct{ name, method, path, body, calEvent string }{
		{"create", "POST", clCal(clTeamCal) + "/events", `{"title":"S","start_at":1,"end_at":2,"tz":"UTC","participant_ids":["u2"]}`, "calendar_event_created"},
		{"patch", "PATCH", clEv(clEvTeam), `{"title":"Y"}`, "calendar_event_updated"},
		{"delete", "DELETE", clEv(clEvTeam), "", "calendar_event_deleted"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ok := run(false, tc.method, tc.path, tc.body, tc.calEvent)
			bad := run(true, tc.method, tc.path, tc.body, tc.calEvent)
			assert.Equal(t, ok.code, bad.code)
			assert.Equal(t, ok.body, bad.body)
			assert.NotEmpty(t, bad.cal, "the calendar websocket event still goes out")
			assert.Equal(t, ok.cal, bad.cal)
		})
	}
}

// cnOrderCal and cnOrderInbox record the order of the delete and inbox writes.
type cnOrderCal struct {
	*fullPatchStore
	log *[]string
}

func (c *cnOrderCal) DeleteEvent(ctx context.Context, id string) error {
	*c.log = append(*c.log, "DeleteEvent")
	return c.fullPatchStore.DeleteEvent(ctx, id)
}

type cnOrderInbox struct {
	*fakeEventInbox
	log *[]string
}

func (c *cnOrderInbox) AddEventItems(ctx context.Context, items []*store.EventInboxItem) ([]*store.InboxItem, error) {
	*c.log = append(*c.log, "AddEventItems")
	return c.fakeEventInbox.AddEventItems(ctx, items)
}

func TestCnDeleteWritesCancelledAfterDeleteEvent(t *testing.T) {
	p, fc, fi, ws, _ := notifyPlugin(t)
	var log []string
	p.calendar = &cnOrderCal{&fullPatchStore{fc}, &log}
	p.eventInbox = &cnOrderInbox{fi, &log}
	require.Equal(t, 204, projReq(p, "DELETE", clEv(clEvTeam), "u1", "").Code)
	assert.Equal(t, []string{"DeleteEvent", "AddEventItems"}, log, "cancelled rows are written after the delete, so its cascade cannot remove them")
	assert.Equal(t, []string{"u2:cancelled", "u3:cancelled"}, fi.kinds())
	for _, b := range fi.batches {
		for _, it := range b {
			assert.Equal(t, clEvTeam, it.EventID)
			assert.Equal(t, teamID, it.TeamID)
		}
	}
	assert.Equal(t, []string{"user:u2", "user:u3"}, ws.named("inbox_item"))
}

// cnPartialInbox stores only the first item, like a store that dropped the rest.
type cnPartialInbox struct{ fakeEventInbox }

func (c *cnPartialInbox) AddEventItems(ctx context.Context, items []*store.EventInboxItem) ([]*store.InboxItem, error) {
	out, err := c.fakeEventInbox.AddEventItems(ctx, items)
	if err != nil || len(out) == 0 {
		return out, err
	}
	return out[:1], nil
}

func TestCnWebsocketOnePerStoredRow(t *testing.T) {
	p, _, _, ws, _ := notifyPlugin(t)
	pi := &cnPartialInbox{}
	p.eventInbox = pi
	p.notifyEventParticipants(cnReq("u1"), nil, cnEv("S", "u3", "u2"))
	require.Len(t, pi.batches, 1)
	require.Len(t, pi.batches[0], 2)
	stored := pi.batches[0][0].UserID
	assert.Equal(t, []string{"user:" + stored}, ws.named("inbox_item"), "exactly one publish per returned row, to its user")
	for _, e := range cnInboxItems(t, ws) {
		assert.Empty(t, e.team, "never a team broadcast")
	}
}

func TestCnInboxItemPayloadMatchesWebappType(t *testing.T) {
	// keys of the webapp InboxItem type (webapp/workbench/src/types.ts)
	webKeys := []string{"id", "user_id", "kind", "team_id", "channel_id", "post_id", "root_id", "activity_id", "actor_id",
		"snippet", "create_at", "read_at", "activity_kind", "doc_id", "doc_title", "issue_key", "issue_title", "changes",
		"event_id", "event_title", "event_start_at"}
	p, fc, _, ws, _ := notifyPlugin(t)
	fc.events[clEvTeam].StartAt, fc.events[clEvTeam].EndAt = 1000, 2000
	// u2 stays and is updated, u3 is removed, "p9" is invited.
	p.API.(*plugintest.API).On("GetUser", "p9").Return(&model.User{Id: "p9"}, nil).Maybe()
	p.API.(*plugintest.API).On("HasPermissionToTeam", "p9", teamID, model.PermissionViewTeam).Return(true).Maybe()
	w := projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"title":"New","start_at":5000,"participant_ids":["u2","p9"]}`)
	require.Equal(t, 200, w.Code, w.Body.String())

	items := cnInboxItems(t, ws)
	require.Len(t, items, 3)
	byUser := map[string]map[string]any{}
	for _, e := range items {
		assert.Empty(t, e.team)
		it, ok := e.data["item"].(map[string]any)
		require.True(t, ok)
		assert.Equal(t, e.user, it["user_id"], "published to the item's own user")
		for k := range it {
			assert.True(t, slices.Contains(webKeys, k), "unknown key %q for the webapp", k)
		}
		assert.Equal(t, "event", it["kind"])
		assert.Equal(t, clEvTeam, it["event_id"])
		byUser[e.user] = it
	}
	assert.Equal(t, "updated", byUser["u2"]["activity_kind"])
	assert.Equal(t, "New", byUser["u2"]["event_title"])
	assert.Equal(t, float64(5000), byUser["u2"]["event_start_at"])
	assert.Equal(t, "invited", byUser["p9"]["activity_kind"])
	assert.Equal(t, "New", byUser["p9"]["event_title"])
	assert.Equal(t, float64(5000), byUser["p9"]["event_start_at"])
	assert.Equal(t, "cancelled", byUser["u3"]["activity_kind"])
	assert.NotContains(t, byUser["u3"], "event_title", "cancelled carries no snapshot, even on patch")
	assert.NotContains(t, byUser["u3"], "event_start_at")
}

func TestCnPrivateEventNoticeGoesOnlyToParticipants(t *testing.T) {
	p, fc, fi, ws, _ := notifyPlugin(t)
	fc.events[clEvPriv].ParticipantIDs = []string{"u2"}
	w := projReq(p, "PATCH", clEv(clEvPriv), "u1", `{"title":"Secret","participant_ids":["u2","u3"]}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Equal(t, []string{"u2:updated", "u3:invited"}, fi.kinds())
	assert.Equal(t, []string{"user:u2", "user:u3"}, ws.named("inbox_item"), "no team broadcast of the title")
	for _, e := range cnInboxItems(t, ws) {
		assert.Empty(t, e.team)
	}
}

func TestCnConcurrentPatchesDuplicateInvite(t *testing.T) {
	// Two patches that both read the event before either committed see the same
	// prev (no u2) and both add u2: each request's batch carries an invite, so
	// u2 gets two "invited" rows. AddEventItems dedupes only within a batch.
	p, _, fi, ws, _ := notifyPlugin(t)
	prev := cnEv("T", "u3")
	p.notifyEventParticipants(cnReq("u1"), prev, cnEv("T", "u3", "u2"))
	p.notifyEventParticipants(cnReq("u1"), prev, cnEv("T", "u3", "u2"))
	require.Len(t, fi.batches, 2)
	assert.Equal(t, []string{"u2:invited", "u2:invited"}, fi.kinds(), "cross-batch duplicate (finding)")
	assert.Equal(t, []string{"user:u2", "user:u2"}, ws.named("inbox_item"))
}
