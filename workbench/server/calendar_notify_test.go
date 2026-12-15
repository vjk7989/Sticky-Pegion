package main

import (
	"context"
	"fmt"
	"slices"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

type fakeEventInbox struct {
	batches [][]*store.EventInboxItem
	err     error
}

func (f *fakeEventInbox) AddEventItems(_ context.Context, items []*store.EventInboxItem) ([]*store.InboxItem, error) {
	f.batches = append(f.batches, items)
	if f.err != nil {
		return nil, f.err
	}
	out := []*store.InboxItem{}
	for i, it := range items {
		out = append(out, &store.InboxItem{ID: fmt.Sprintf("item%d", i), UserID: it.UserID, Kind: "event", TeamID: it.TeamID,
			EventID: it.EventID, ActorID: it.ActorID, ActivityKind: it.ActivityKind})
	}
	return out, nil
}

// kinds returns "user:kind" for every item written, sorted.
func (f *fakeEventInbox) kinds() []string {
	var out []string
	for _, b := range f.batches {
		for _, it := range b {
			out = append(out, it.UserID+":"+it.ActivityKind)
		}
	}
	slices.Sort(out)
	return out
}

// fullPatchStore applies every field the notification rules look at.
type fullPatchStore struct{ *fakeCalStore }

func (f *fullPatchStore) CreateEvent(ctx context.Context, team, actor string, n store.NewEvent) (*store.Event, error) {
	ev, err := f.fakeCalStore.CreateEvent(ctx, team, actor, n)
	if err == nil {
		ev.StartAt, ev.EndAt = n.StartAt, n.EndAt
	}
	return ev, err
}

func (f *fullPatchStore) PatchEvent(ctx context.Context, id, actor string, p store.EventPatch) (*store.Event, *store.Event, bool, error) {
	updated, prev, changed, err := f.fakeCalStore.PatchEvent(ctx, id, actor, p)
	if err != nil || !changed {
		return updated, prev, changed, err
	}
	if p.Location != nil {
		updated.Location = *p.Location
	}
	if p.RRule != nil {
		updated.RRule = *p.RRule
	}
	if p.StartAt != nil {
		updated.StartAt = *p.StartAt
	}
	if p.EndAt != nil {
		updated.EndAt = *p.EndAt
	}
	if p.Description != nil {
		updated.Description = *p.Description
	}
	if p.TZ != nil {
		updated.TZ = *p.TZ
	}
	f.events[id] = updated
	return updated, prev, changed, nil
}

func notifyPlugin(t *testing.T) (*Plugin, *fakeCalStore, *fakeEventInbox, *clWS, *plugintest.API) {
	t.Helper()
	p, fc, ws, api := clPlugin(t)
	p.calendar = &fullPatchStore{fc}
	fi := &fakeEventInbox{}
	p.eventInbox = fi
	users := map[string]*model.User{
		"u1":   {Id: "u1"},
		"u2":   {Id: "u2"},
		"u3":   {Id: "u3"},
		"bot":  {Id: "bot", IsBot: true},
		"gone": {Id: "gone", DeleteAt: 5},
		"out":  {Id: "out"},
	}
	for id, u := range users {
		api.On("GetUser", id).Return(u, nil).Maybe()
	}
	api.On("GetUser", "ghost").Return(nil, &model.AppError{Message: "no user"}).Maybe()
	api.On("HasPermissionToTeam", "bot", mock.Anything, model.PermissionViewTeam).Return(true).Maybe()
	api.On("HasPermissionToTeam", "gone", mock.Anything, model.PermissionViewTeam).Return(true).Maybe()
	// the team event starts with participants u2 and u3
	fc.events[clEvTeam].ParticipantIDs = []string{"u2", "u3"}
	fc.events[clEvTeam].Title = "T"
	return p, fc, fi, ws, api
}

func TestInviteOnCreateSkipsActorBotsDeactivatedAndNonMembers(t *testing.T) {
	p, _, fi, ws, _ := notifyPlugin(t)
	body := `{"title":"Standup","start_at":1,"end_at":2,"tz":"UTC","participant_ids":["u1","u2","u3","bot","gone","out"]}`
	w := projReq(p, "POST", clCal(clTeamCal)+"/events", "u1", body)
	require.Equal(t, 201, w.Code, w.Body.String())
	assert.Equal(t, []string{"u2:invited", "u3:invited"}, fi.kinds())
	require.Len(t, fi.batches, 1, "one batch")
	for _, it := range fi.batches[0] {
		assert.Equal(t, teamID, it.TeamID)
		assert.Equal(t, "u1", it.ActorID)
		assert.Equal(t, "newevnewevnewevnewevnewe12", it.EventID)
	}
	assert.Equal(t, []string{"user:u2", "user:u3"}, ws.named("inbox_item"), "one inbox event per recipient")
	for _, e := range ws.all() {
		if e.name != "inbox_item" {
			continue
		}
		item, ok := e.data["item"].(map[string]any)
		require.True(t, ok)
		assert.Equal(t, "event", item["kind"])
		assert.Equal(t, "invited", item["activity_kind"])
		assert.Equal(t, "Standup", item["event_title"])
		assert.Equal(t, float64(1), item["event_start_at"])
		assert.Equal(t, e.user, item["user_id"])
	}

	// No participants: no store call at all.
	p, _, fi, ws, _ = notifyPlugin(t)
	require.Equal(t, 201, projReq(p, "POST", clCal(clTeamCal)+"/events", "u1", `{"title":"Solo","start_at":1,"end_at":2,"tz":"UTC"}`).Code)
	assert.Empty(t, fi.batches)
	assert.Empty(t, ws.named("inbox_item"))
}

func TestPatchNotifiesAddedRemovedAndChanged(t *testing.T) {
	p, _, fi, ws, _ := notifyPlugin(t)
	// u3 stays, u2 is removed, bot is added (skipped), u1 (the actor) is added (skipped), "out" is added (skipped).
	w := projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"participant_ids":["u3","u1","bot","out"]}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Equal(t, []string{"u2:cancelled"}, fi.kinds(), "removed gets cancelled; u3 stays and nothing relevant changed")
	assert.Equal(t, []string{"user:u2"}, ws.named("inbox_item"))

	// A new member is invited, a staying member is not told about a participants-only change.
	p, _, fi, _, _ = notifyPlugin(t)
	require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"participant_ids":["u2","u3","u1","u3"]}`).Code)
	assert.Empty(t, fi.batches, "no one new, no one removed, no relevant change: nothing")
}

func TestPatchUpdatesStayingParticipantsOnlyForRelevantChanges(t *testing.T) {
	for _, tc := range []struct {
		name, body string
		want       []string
	}{
		{"title", `{"title":"New title"}`, []string{"u2:updated", "u3:updated"}},
		{"location", `{"location":"Room 2"}`, []string{"u2:updated", "u3:updated"}},
		{"start", `{"start_at":5000}`, []string{"u2:updated", "u3:updated"}},
		{"end", `{"end_at":9000}`, []string{"u2:updated", "u3:updated"}},
		{"rrule", `{"rrule":"FREQ=DAILY"}`, []string{"u2:updated", "u3:updated"}},
		{"timezone", `{"tz":"Europe/Paris"}`, []string{"u2:updated", "u3:updated"}},
		{"description only", `{"description":"more text"}`, nil},
		{"same title (no-op)", `{"title":"T"}`, nil},
		{"change plus a new participant", `{"title":"Other","participant_ids":["u2","u3","u1"]}`, []string{"u2:updated", "u3:updated"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p, fc, fi, ws, _ := notifyPlugin(t)
			fc.events[clEvTeam].StartAt, fc.events[clEvTeam].EndAt, fc.events[clEvTeam].TZ = 1000, 2000, "UTC"
			w := projReq(p, "PATCH", clEv(clEvTeam), "u1", tc.body)
			require.Equal(t, 200, w.Code, w.Body.String())
			assert.Equal(t, tc.want, fi.kinds())
			assert.Len(t, ws.named("inbox_item"), len(tc.want))
			if len(tc.want) == 0 {
				assert.Empty(t, fi.batches, "the store is not called")
			}
		})
	}

	// Added, removed and updated in one patch.
	p, _, fi, _, _ := notifyPlugin(t)
	require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"title":"X","participant_ids":["u3","u1","u2"]}`).Code)
	assert.Equal(t, []string{"u2:updated", "u3:updated"}, fi.kinds())
	p, fc, fi, _, _ := notifyPlugin(t)
	fc.events[clEvTeam].ParticipantIDs = []string{"u2"}
	require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"title":"X","participant_ids":["u3"]}`).Code)
	assert.Equal(t, []string{"u2:cancelled", "u3:invited"}, fi.kinds())
}

func TestNoNotificationOnNoopOrFailedPatch(t *testing.T) {
	p, fc, fi, ws, _ := notifyPlugin(t)
	fc.noop = true
	require.Equal(t, 200, projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"title":"New","participant_ids":[]}`).Code)
	assert.Empty(t, fi.batches)
	assert.Empty(t, ws.named("inbox_item"))
	fc.noop = false
	fc.err = fmt.Errorf("%w: bad", store.ErrInvalid)
	assert.Equal(t, 400, projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"title":"New"}`).Code)
	assert.Empty(t, fi.batches)
	// Forbidden edits notify nobody.
	fc.err = nil
	assert.Equal(t, 403, projReq(p, "PATCH", clEv(clEvOnPers), "u2", `{"title":"New"}`).Code)
	assert.Empty(t, fi.batches)
}

func TestDeleteSendsCancelledAfterTheStoreDelete(t *testing.T) {
	p, fc, fi, ws, _ := notifyPlugin(t)
	fc.events[clEvTeam].ParticipantIDs = []string{"u1", "u2", "u3", "bot", "gone", "out"}
	require.Equal(t, 204, projReq(p, "DELETE", clEv(clEvTeam), "u1", "").Code)
	assert.Equal(t, []string{"u2:cancelled", "u3:cancelled"}, fi.kinds())
	assert.NotContains(t, fc.events, clEvTeam)
	assert.Equal(t, []string{"user:u2", "user:u3"}, ws.named("inbox_item"))
	for _, e := range ws.all() {
		if e.name == "inbox_item" {
			item := e.data["item"].(map[string]any)
			assert.Equal(t, "cancelled", item["activity_kind"])
			assert.Nil(t, item["event_title"], "a cancelled notice carries no snapshot")
		}
	}

	// A failed delete notifies nobody; so does an event with no participants.
	p, fc, fi, _, _ = notifyPlugin(t)
	fc.err = fmt.Errorf("%w: gone", store.ErrNotFound)
	assert.Equal(t, 404, projReq(p, "DELETE", clEv(clEvTeam), "u1", "").Code)
	assert.Empty(t, fi.batches)
	p, _, fi, _, _ = notifyPlugin(t)
	require.Equal(t, 204, projReq(p, "DELETE", clEv(clEvOnPers), "u1", "").Code)
	assert.Empty(t, fi.batches)
}

func TestNotifyFailureIsLoggedAndDoesNotFailTheRequest(t *testing.T) {
	p, _, fi, ws, api := notifyPlugin(t)
	var logged []string
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		logged = append(logged, a.String(0))
	}).Return().Maybe()
	fi.err = fmt.Errorf("db down /secret")

	w := projReq(p, "POST", clCal(clTeamCal)+"/events", "u1", `{"title":"S","start_at":1,"end_at":2,"tz":"UTC","participant_ids":["u2"]}`)
	assert.Equal(t, 201, w.Code, w.Body.String())
	assert.NotContains(t, w.Body.String(), "/secret")
	assert.Equal(t, []string{"workbench: add event inbox items failed"}, logged)
	assert.Empty(t, ws.named("inbox_item"), "nothing published for items that were not stored")
	assert.NotEmpty(t, ws.named("calendar_event_created"), "the calendar event still goes out")

	assert.Equal(t, 200, projReq(p, "PATCH", clEv(clEvTeam), "u1", `{"title":"Y"}`).Code)
	assert.Equal(t, 204, projReq(p, "DELETE", clEv(clEvTeam), "u1", "").Code)
	assert.Len(t, logged, 3)
}

func TestNotifyUserLookupFailureSkipsOnlyThatUser(t *testing.T) {
	p, _, fi, _, api := notifyPlugin(t)
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	require.Equal(t, 201, projReq(p, "POST", clCal(clTeamCal)+"/events", "u1", `{"title":"S","start_at":1,"end_at":2,"tz":"UTC","participant_ids":["ghost","u2"]}`).Code)
	assert.Equal(t, []string{"u2:invited"}, fi.kinds())
}

func TestNotifyWithoutEventInboxStoreIsANoop(t *testing.T) {
	p, _, _, ws, _ := notifyPlugin(t)
	p.eventInbox = nil
	assert.Equal(t, 201, projReq(p, "POST", clCal(clTeamCal)+"/events", "u1", `{"title":"S","start_at":1,"end_at":2,"tz":"UTC","participant_ids":["u2"]}`).Code)
	assert.Empty(t, ws.named("inbox_item"))
}

func TestEventNoticesPure(t *testing.T) {
	ev := func(title string, parts ...string) *store.Event {
		return &store.Event{ID: "e", Title: title, StartAt: 1, EndAt: 2, TZ: "UTC", ParticipantIDs: parts}
	}
	assert.Nil(t, eventNotices(nil, ev("t")))
	assert.Nil(t, eventNotices(ev("t"), nil))
	assert.Equal(t, []eventNotice{{"a", "invited"}, {"b", "invited"}}, eventNotices(nil, ev("t", "a", "b")))
	assert.Equal(t, []eventNotice{{"a", "cancelled"}}, eventNotices(ev("t", "a"), nil))
	assert.Equal(t, []eventNotice{{"a", "updated"}, {"c", "invited"}, {"b", "cancelled"}}, eventNotices(ev("t", "a", "b"), ev("t2", "a", "c")))
	allDay := ev("t", "a")
	allDay.AllDay = true
	assert.Equal(t, []eventNotice{{"a", "updated"}}, eventNotices(ev("t", "a"), allDay), "all-day toggles count as a time change")
	assert.Nil(t, eventNotices(ev("t", "a"), ev("t", "a")))
}
