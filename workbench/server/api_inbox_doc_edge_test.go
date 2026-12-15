package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// Edge tests for H5f.1 (ADR-041): doc items are team-scoped in GET /inbox.

const ixChan3 = "chan3chan3chan3chan3chan31"

// ixPagedInbox pages a full item list the way the store does (LIMIT/OFFSET).
type ixPagedInbox struct {
	fakeInboxAPI
	all []*store.InboxItem
}

func (f *ixPagedInbox) ListInbox(_ context.Context, _ string, page, perPage int) ([]*store.InboxItem, error) {
	f.listPage = [2]int{page, perPage}
	if f.err != nil {
		return nil, f.err
	}
	start := page * perPage
	if start >= len(f.all) {
		return []*store.InboxItem{}, nil
	}
	end := min(start+perPage, len(f.all))
	return f.all[start:end], nil
}

type ixResp struct {
	Items  []store.InboxItem `json:"items"`
	Unread int               `json:"unread_count"`
}

func ixDecode(t *testing.T, body []byte) ixResp {
	t.Helper()
	var r ixResp
	require.NoError(t, json.Unmarshal(body, &r), string(body))
	return r
}

func ixIDs(items []store.InboxItem) []string {
	ids := []string{}
	for _, it := range items {
		ids = append(ids, it.ID)
	}
	return ids
}

// ixPerms mocks: teamID and channels ibChanOK/ixChan3 viewable; ibTeam2 and ibChanNo not.
func ixPerms(api *plugintest.API) {
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(true).Maybe()
	api.On("HasPermissionToTeam", "u1", ibTeam2, model.PermissionViewTeam).Return(false).Maybe()
	api.On("HasPermissionToChannel", "u1", ibChanOK, model.PermissionReadChannel).Return(true).Maybe()
	api.On("HasPermissionToChannel", "u1", ixChan3, model.PermissionReadChannel).Return(true).Maybe()
	api.On("HasPermissionToChannel", "u1", ibChanNo, model.PermissionReadChannel).Return(false).Maybe()
}

func ixMixed() []*store.InboxItem {
	return []*store.InboxItem{
		{ID: "m1", UserID: "u1", Kind: "mention", TeamID: teamID, ChannelID: ibChanOK, PostID: "p1", RootID: "", ActorID: "a1", Snippet: "hi @u1", CreateAt: 900, ReadAt: 0},
		{ID: "d1", UserID: "u1", Kind: "doc", TeamID: teamID, ActivityID: "act1", ActorID: "a2", Snippet: "edited", CreateAt: 890, ReadAt: 5, DocID: "doc1", DocTitle: "Spec", ActivityKind: "doc_mention"},
		{ID: "r1", UserID: "u1", Kind: "reply", TeamID: ibTeam2, ChannelID: ibChanNo, PostID: "p2", RootID: "p0", CreateAt: 880},
		{ID: "i1", UserID: "u1", Kind: "issue", TeamID: ibTeam2, ActivityID: "act2", IssueKey: "SRC-1", IssueTitle: "Hidden", CreateAt: 870},
		{ID: "d2", UserID: "u1", Kind: "doc", TeamID: ibTeam2, DocID: "doc2", DocTitle: "Secret", CreateAt: 860},
		{ID: "r2", UserID: "u1", Kind: "reply", TeamID: ibTeam2, ChannelID: ixChan3, PostID: "p3", RootID: "p9", Snippet: "re", CreateAt: 850},
		{ID: "i2", UserID: "u1", Kind: "issue", TeamID: teamID, ActivityID: "act3", ActorID: "a3", IssueKey: "TSK-2", IssueTitle: "Visible", Changes: json.RawMessage(`{"status":["todo","done"]}`), ActivityKind: "status", CreateAt: 840},
		{ID: "m2", UserID: "u1", Kind: "mention", TeamID: teamID, ChannelID: ibChanNo, PostID: "p4", CreateAt: 830},
		{ID: "d3", UserID: "u1", Kind: "doc", TeamID: teamID, DocID: "doc3", DocTitle: "", CreateAt: 820},
		{ID: "m3", UserID: "u1", Kind: "mention", TeamID: teamID, ChannelID: ixChan3, PostID: "p5", CreateAt: 810},
	}
}

func TestIxMixedListFilterOrderAndFields(t *testing.T) {
	p, fi, api := inboxPlugin(t)
	ixPerms(api)
	src := ixMixed()
	fi.items = src
	fi.unread = 7

	w := projReq(p, "GET", inboxPath, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	got := ixDecode(t, w.Body.Bytes())

	want := []string{"m1", "d1", "r2", "i2", "d3", "m3"}
	require.Equal(t, want, ixIDs(got.Items), "permitted items, store order kept")

	byID := map[string]*store.InboxItem{}
	for _, it := range src {
		byID[it.ID] = it
	}
	for _, it := range got.Items {
		assert.Equal(t, *byID[it.ID], it, "fields intact for %s", it.ID)
	}
	assert.Equal(t, 7, got.Unread)
}

func TestIxKindVariants(t *testing.T) {
	for _, tc := range []struct {
		name string
		it   store.InboxItem
		keep bool
	}{
		{"doc with channel but hidden team: team check wins", store.InboxItem{Kind: "doc", TeamID: ibTeam2, ChannelID: ibChanOK, DocID: "d"}, false},
		{"doc with hidden channel but viewable team: kept", store.InboxItem{Kind: "doc", TeamID: teamID, ChannelID: ibChanNo, DocID: "d"}, true},
		{"doc with empty team: dropped", store.InboxItem{Kind: "doc", TeamID: "", ChannelID: ibChanOK}, false},
		{"doc with invalid team id: dropped without RPC", store.InboxItem{Kind: "doc", TeamID: "not-an-id"}, false},
		{"mention with viewable team but no channel: dropped", store.InboxItem{Kind: "mention", TeamID: teamID}, false},
		{"reply with viewable team but no channel: dropped", store.InboxItem{Kind: "reply", TeamID: teamID}, false},
		{"event, team only: kept (team check)", store.InboxItem{Kind: "event", TeamID: teamID, EventID: "e"}, true},
		{"event with hidden team but viewable channel: dropped (team check wins)", store.InboxItem{Kind: "event", TeamID: ibTeam2, ChannelID: ibChanOK}, false},
		{"event with empty team: dropped", store.InboxItem{Kind: "event", EventID: "e"}, false},
		{"empty kind, team only: dropped", store.InboxItem{Kind: "", TeamID: teamID}, false},
		{"empty kind with viewable channel: kept", store.InboxItem{Kind: "", ChannelID: ibChanOK}, true},
		{"DOC upper case, team only: dropped (case-sensitive)", store.InboxItem{Kind: "DOC", TeamID: teamID, DocID: "d"}, false},
		{"DOC upper case with viewable channel: kept via channel", store.InboxItem{Kind: "DOC", TeamID: ibTeam2, ChannelID: ibChanOK}, true},
		{"' doc' with space: not team-scoped", store.InboxItem{Kind: " doc", TeamID: teamID}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p, fi, api := inboxPlugin(t)
			ixPerms(api)
			it := tc.it
			it.ID = "x"
			fi.items = []*store.InboxItem{&it}
			w := projReq(p, "GET", inboxPath, "u1", "")
			require.Equal(t, 200, w.Code, w.Body.String())
			got := ixDecode(t, w.Body.Bytes())
			if tc.keep {
				assert.Equal(t, []string{"x"}, ixIDs(got.Items))
			} else {
				assert.Empty(t, got.Items)
			}
		})
	}
}

func TestIxInvalidTeamIDSkipsRPC(t *testing.T) {
	p, fi, api := inboxPlugin(t)
	fi.items = []*store.InboxItem{{ID: "x", Kind: "doc", TeamID: "TEAM-UPPER-not-valid"}}
	w := projReq(p, "GET", inboxPath, "u1", "")
	require.Equal(t, 200, w.Code)
	api.AssertNotCalled(t, "HasPermissionToTeam", mock.Anything, mock.Anything, mock.Anything)
}

func TestIxTeamPermissionCachedAcross50Docs(t *testing.T) {
	p, fi, api := inboxPlugin(t)
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(true)
	api.On("HasPermissionToTeam", "u1", ibTeam2, model.PermissionViewTeam).Return(false)
	for i := range 50 {
		fi.items = append(fi.items, &store.InboxItem{ID: fmt.Sprintf("d%02d", i), Kind: "doc", TeamID: teamID, DocID: "doc"})
	}
	for i := range 10 {
		fi.items = append(fi.items, &store.InboxItem{ID: fmt.Sprintf("h%02d", i), Kind: "doc", TeamID: ibTeam2})
	}
	w := projReq(p, "GET", inboxPath, "u1", "")
	require.Equal(t, 200, w.Code)
	assert.Len(t, ixDecode(t, w.Body.Bytes()).Items, 50)
	api.AssertNumberOfCalls(t, "HasPermissionToTeam", 2) // one per distinct team, denials cached too
}

func TestIxTeamCacheSharedByIssueAndDoc(t *testing.T) {
	p, fi, api := inboxPlugin(t)
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(true)
	fi.items = []*store.InboxItem{
		{ID: "i", Kind: "issue", TeamID: teamID},
		{ID: "d", Kind: "doc", TeamID: teamID},
	}
	w := projReq(p, "GET", inboxPath, "u1", "")
	require.Equal(t, 200, w.Code)
	assert.Equal(t, []string{"i", "d"}, ixIDs(ixDecode(t, w.Body.Bytes()).Items))
	api.AssertNumberOfCalls(t, "HasPermissionToTeam", 1)
}

// Filtering runs after the store pages, so a page can be short or empty while
// later pages still hold visible items.
func TestIxPaginationAfterFiltering(t *testing.T) {
	p, api := apiPlugin(t)
	ixPerms(api)
	fi := &ixPagedInbox{all: []*store.InboxItem{
		{ID: "1", Kind: "doc", TeamID: teamID},
		{ID: "2", Kind: "doc", TeamID: ibTeam2},
		{ID: "3", Kind: "doc", TeamID: ibTeam2},
		{ID: "4", Kind: "doc", TeamID: ibTeam2},
		{ID: "5", Kind: "doc", TeamID: teamID},
		{ID: "6", Kind: "mention", ChannelID: ibChanOK},
	}}
	p.inboxAPI = fi

	get := func(page int) []string {
		w := projReq(p, "GET", fmt.Sprintf("%s?page=%d&per_page=2", inboxPath, page), "u1", "")
		require.Equal(t, 200, w.Code, w.Body.String())
		assert.Equal(t, [2]int{page, 2}, fi.listPage)
		return ixIDs(ixDecode(t, w.Body.Bytes()).Items)
	}
	assert.Equal(t, []string{"1"}, get(0), "short page: size never exceeds per_page")
	assert.Empty(t, get(1), "empty page while more items exist")
	assert.Equal(t, []string{"5", "6"}, get(2), "later page still has visible items")
	assert.Empty(t, get(3))
}

func TestIxUnreadIncludesHiddenDocs(t *testing.T) {
	p, fi, api := inboxPlugin(t)
	ixPerms(api)
	fi.unread = 3
	fi.items = []*store.InboxItem{
		{ID: "a", Kind: "doc", TeamID: ibTeam2},
		{ID: "b", Kind: "doc", TeamID: ibTeam2},
		{ID: "c", Kind: "doc", TeamID: ibTeam2},
	}
	w := projReq(p, "GET", inboxPath, "u1", "")
	require.Equal(t, 200, w.Code)
	assert.JSONEq(t, `{"items":[],"unread_count":3}`, w.Body.String(), "unread is the store's, not recomputed")
}

func TestIxFailurePaths(t *testing.T) {
	t.Run("store list error is generic 500", func(t *testing.T) {
		p, fi, api := inboxPlugin(t)
		api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
		fi.items = []*store.InboxItem{{ID: "d", Kind: "doc", TeamID: teamID}}
		fi.err = errors.New(`pq: relation "wb_docs" does not exist`)
		w := projReq(p, "GET", inboxPath, "u1", "")
		assert.Equal(t, 500, w.Code)
		assert.JSONEq(t, `{"error":"internal error"}`, w.Body.String())
		api.AssertNotCalled(t, "HasPermissionToTeam", mock.Anything, mock.Anything, mock.Anything)
	})
	t.Run("no user is 401", func(t *testing.T) {
		p, fi, api := inboxPlugin(t)
		fi.items = []*store.InboxItem{{ID: "d", Kind: "doc", TeamID: teamID}}
		w := projReq(p, "GET", inboxPath, "", "")
		assert.Equal(t, 401, w.Code)
		assert.Equal(t, [2]int{}, fi.listPage, "store not reached")
		api.AssertNotCalled(t, "HasPermissionToTeam", mock.Anything, mock.Anything, mock.Anything)
	})
	t.Run("whitespace user is 401", func(t *testing.T) {
		p, _, _ := inboxPlugin(t)
		assert.Equal(t, 401, projReq(p, "GET", inboxPath, "   ", "").Code)
	})
}

func TestIxJSONShapeDocVsPost(t *testing.T) {
	p, fi, api := inboxPlugin(t)
	ixPerms(api)
	fi.items = []*store.InboxItem{
		{ID: "d", Kind: "doc", TeamID: teamID, DocID: "doc1", DocTitle: "Spec"},
		{ID: "m", Kind: "mention", ChannelID: ibChanOK, PostID: "p1"},
	}
	w := projReq(p, "GET", inboxPath, "u1", "")
	require.Equal(t, 200, w.Code)
	var raw struct {
		Items []map[string]any `json:"items"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &raw))
	require.Len(t, raw.Items, 2)
	assert.Equal(t, "doc1", raw.Items[0]["doc_id"])
	assert.Equal(t, "Spec", raw.Items[0]["doc_title"])
	assert.NotContains(t, raw.Items[1], "doc_title", "doc_title omitted for posts")
	// doc_id has no omitempty: posts carry an empty doc_id.
	assert.Equal(t, "", raw.Items[1]["doc_id"])
	assert.NotContains(t, raw.Items[0], "issue_key")
}
