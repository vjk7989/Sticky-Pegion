package main

import (
	"encoding/json"
	"fmt"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// Edge tests for H6.4 (ADR-041): event items are team-scoped in GET /inbox.

func iaeEvent(id, team string) *store.InboxItem {
	return &store.InboxItem{ID: id, UserID: "u1", Kind: "event", TeamID: team, EventID: "ev" + id, ActorID: "a1",
		EventTitle: "Standup " + id, EventStartAt: 1000, ActivityKind: "invited", CreateAt: 100}
}

func TestIaeEventForLeftTeamDropped(t *testing.T) {
	p, fi, api := inboxPlugin(t)
	ixPerms(api) // teamID viewable, ibTeam2 not (left)
	kept := iaeEvent("e1", teamID)
	fi.items = []*store.InboxItem{iaeEvent("e0", ibTeam2), kept, iaeEvent("e2", ibTeam2)}
	w := projReq(p, "GET", inboxPath, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	got := ixDecode(t, w.Body.Bytes())
	require.Equal(t, []string{"e1"}, ixIDs(got.Items))
	assert.Equal(t, *kept, got.Items[0], "fields intact")
}

func TestIaeEventInvalidTeamDroppedWithoutRPC(t *testing.T) {
	for _, team := range []string{"", "not-an-id", "abcdefghijklmnopqrstuvwxy", "abcdefghijklmnopqrstuvwxy\x00"} {
		p, fi, api := inboxPlugin(t)
		fi.items = []*store.InboxItem{iaeEvent("x", team)}
		w := projReq(p, "GET", inboxPath, "u1", "")
		require.Equal(t, 200, w.Code, w.Body.String())
		assert.Empty(t, ixDecode(t, w.Body.Bytes()).Items, "%q", team)
		api.AssertNotCalled(t, "HasPermissionToTeam", mock.Anything, mock.Anything, mock.Anything)
	}
}

func TestIaeTeamCacheSharedByEventIssueDoc(t *testing.T) {
	p, fi, api := inboxPlugin(t)
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(true)
	api.On("HasPermissionToTeam", "u1", ibTeam2, model.PermissionViewTeam).Return(false)
	fi.items = []*store.InboxItem{
		iaeEvent("e1", teamID),
		{ID: "i1", Kind: "issue", TeamID: teamID},
		{ID: "d1", Kind: "doc", TeamID: teamID},
		iaeEvent("h1", ibTeam2),
		{ID: "h2", Kind: "issue", TeamID: ibTeam2},
		{ID: "h3", Kind: "doc", TeamID: ibTeam2},
		iaeEvent("e2", teamID),
	}
	w := projReq(p, "GET", inboxPath, "u1", "")
	require.Equal(t, 200, w.Code)
	assert.Equal(t, []string{"e1", "i1", "d1", "e2"}, ixIDs(ixDecode(t, w.Body.Bytes()).Items))
	api.AssertNumberOfCalls(t, "HasPermissionToTeam", 2) // one per team; the denial is cached too
}

func TestIaePaginationAfterFilteringWithEvents(t *testing.T) {
	p, api := apiPlugin(t)
	ixPerms(api)
	fi := &ixPagedInbox{all: []*store.InboxItem{
		iaeEvent("1", teamID),
		iaeEvent("2", ibTeam2),
		{ID: "3", Kind: "doc", TeamID: ibTeam2},
		iaeEvent("4", ibTeam2),
		{ID: "5", Kind: "mention", ChannelID: ibChanOK},
		iaeEvent("6", teamID),
		{ID: "7", Kind: "issue", TeamID: teamID},
	}}
	p.inboxAPI = fi
	get := func(page int) []string {
		w := projReq(p, "GET", fmt.Sprintf("%s?page=%d&per_page=2", inboxPath, page), "u1", "")
		require.Equal(t, 200, w.Code, w.Body.String())
		assert.Equal(t, [2]int{page, 2}, fi.listPage)
		return ixIDs(ixDecode(t, w.Body.Bytes()).Items)
	}
	assert.Equal(t, []string{"1"}, get(0), "short page")
	assert.Empty(t, get(1), "empty page while more items exist")
	assert.Equal(t, []string{"5", "6"}, get(2))
	assert.Equal(t, []string{"7"}, get(3))
	assert.Empty(t, get(4))
}

func TestIaeEventJSONOverTheWire(t *testing.T) {
	p, fi, api := inboxPlugin(t)
	ixPerms(api)
	gone := iaeEvent("g", teamID)
	gone.EventTitle, gone.EventStartAt, gone.ActivityKind = "", 0, "cancelled"
	fi.items = []*store.InboxItem{iaeEvent("e", teamID), gone}
	w := projReq(p, "GET", inboxPath, "u1", "")
	require.Equal(t, 200, w.Code)
	var raw struct {
		Items []map[string]any `json:"items"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &raw))
	require.Len(t, raw.Items, 2)
	live := raw.Items[0]
	assert.Equal(t, "eve", live["event_id"])
	assert.Equal(t, "Standup e", live["event_title"])
	assert.Equal(t, float64(1000), live["event_start_at"])
	assert.Equal(t, "invited", live["activity_kind"])
	del := raw.Items[1]
	assert.Equal(t, "evg", del["event_id"])
	assert.Equal(t, "cancelled", del["activity_kind"])
	assert.NotContains(t, del, "event_title")
	assert.NotContains(t, del, "event_start_at", "zero start omitted")
}
