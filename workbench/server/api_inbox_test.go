package main

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	ibChanOK   = "chanokchanokchanokchanok1"
	ibChanNo   = "channochannochannochanno1"
	ibTeam2    = "team2team2team2team2team21"
	ibSrcIssue = "srcissuesrcissuesrcissue1"
	ibSrcProj  = "srcprojsrcprojsrcprojsrc"
)

type fakeInboxAPI struct {
	items       []*store.InboxItem
	unread      int
	refs        []store.Ref
	err         error
	listPage    [2]int
	markIDs     []string
	markCalled  bool
	allCalled   bool
	markUser    string
	backlinksOf string
}

func (f *fakeInboxAPI) ListInbox(_ context.Context, _ string, page, perPage int) ([]*store.InboxItem, error) {
	f.listPage = [2]int{page, perPage}
	return f.items, f.err
}
func (f *fakeInboxAPI) UnreadCount(context.Context, string) (int, error) { return f.unread, f.err }
func (f *fakeInboxAPI) MarkRead(_ context.Context, user string, ids []string) error {
	f.markCalled, f.markIDs, f.markUser = true, ids, user
	return f.err
}
func (f *fakeInboxAPI) MarkAllRead(context.Context, string) error { f.allCalled = true; return f.err }
func (f *fakeInboxAPI) ListBacklinks(_ context.Context, id string) ([]store.Ref, error) {
	f.backlinksOf = id
	return f.refs, f.err
}

// ibIssues returns the target issue for issueID and a source issue for ibSrcIssue.
type ibIssues struct{ *fakeIssues }

func (f *ibIssues) GetIssue(_ context.Context, id string) (*store.Issue, error) {
	switch id {
	case issueID:
		return &store.Issue{ID: issueID, ProjectID: projID}, nil
	case ibSrcIssue:
		return &store.Issue{ID: ibSrcIssue, ProjectID: ibSrcProj, Number: 7, Title: "Source"}, nil
	}
	return nil, store.ErrNotFound
}

type ibProjects struct{ *fakeStore }

func (f *ibProjects) GetProject(_ context.Context, id string) (*store.Project, error) {
	if id == ibSrcProj {
		return &store.Project{ID: ibSrcProj, TeamID: ibTeam2, Identifier: "SRC"}, nil
	}
	return &store.Project{ID: projID, TeamID: teamID, Identifier: "TSK"}, nil
}

func inboxPlugin(t *testing.T) (*Plugin, *fakeInboxAPI, *plugintest.API) {
	p, api := apiPlugin(t)
	fi := &fakeInboxAPI{}
	p.inboxAPI = fi
	p.issues = &ibIssues{&fakeIssues{}}
	p.store = &ibProjects{&fakeStore{}}
	return p, fi, api
}

const (
	inboxPath    = "/api/v1/inbox"
	backlinkPath = "/api/v1/issues/" + issueID + "/backlinks"
)

func TestInboxAuthMethodAnd503(t *testing.T) {
	p, _, _ := inboxPlugin(t)
	for _, tc := range []struct{ m, path string }{
		{"GET", inboxPath}, {"POST", inboxPath + "/read"}, {"POST", inboxPath + "/read_all"}, {"GET", backlinkPath},
	} {
		assert.Equal(t, 401, projReq(p, tc.m, tc.path, "", "{}").Code, tc.path)
	}
	for _, tc := range []struct{ m, path string }{
		{"POST", inboxPath}, {"GET", inboxPath + "/read"}, {"GET", inboxPath + "/read_all"}, {"POST", backlinkPath},
	} {
		w := projReq(p, tc.m, tc.path, "", "{}") // 405 comes before auth
		assert.Equal(t, 405, w.Code, tc.m+" "+tc.path)
		assert.JSONEq(t, `{"error":"method not allowed"}`, w.Body.String())
	}

	p2, api := apiPlugin(t) // nothing configured
	p2.issues = &ibIssues{&fakeIssues{}}
	_ = api
	for _, tc := range []struct{ m, path string }{
		{"GET", inboxPath}, {"POST", inboxPath + "/read"}, {"POST", inboxPath + "/read_all"}, {"GET", backlinkPath},
	} {
		w := projReq(p2, tc.m, tc.path, "u1", `{"ids":[]}`)
		assert.Equal(t, 503, w.Code, tc.path)
	}
}

func TestListInboxFiltersByPermission(t *testing.T) {
	p, fi, api := inboxPlugin(t)
	fi.unread = 5
	fi.items = []*store.InboxItem{
		{ID: "1", Kind: "mention", ChannelID: ibChanOK},
		{ID: "2", Kind: "reply", ChannelID: ibChanNo},
		{ID: "3", Kind: "reply", ChannelID: ibChanOK},
		{ID: "4", Kind: "issue", TeamID: teamID},
		{ID: "5", Kind: "issue", TeamID: ibTeam2},
		{ID: "6", Kind: "issue", TeamID: teamID},
		{ID: "7", Kind: "mention", ChannelID: ""},
	}
	api.On("HasPermissionToChannel", "u1", ibChanOK, model.PermissionReadChannel).Return(true).Once()
	api.On("HasPermissionToChannel", "u1", ibChanNo, model.PermissionReadChannel).Return(false).Once()
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(true).Once()
	api.On("HasPermissionToTeam", "u1", ibTeam2, model.PermissionViewTeam).Return(false).Once()

	w := projReq(p, "GET", inboxPath+"?page=2&per_page=10", "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Equal(t, [2]int{2, 10}, fi.listPage)
	var got struct {
		Items  []store.InboxItem `json:"items"`
		Unread int               `json:"unread_count"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &got))
	var ids []string
	for _, it := range got.Items {
		ids = append(ids, it.ID)
	}
	assert.Equal(t, []string{"1", "3", "4", "6"}, ids)
	assert.Equal(t, 5, got.Unread, "unread count is the store's, unfiltered")
}

func TestListInboxDocItemsAreTeamScoped(t *testing.T) {
	p, fi, api := inboxPlugin(t)
	fi.unread = 3
	fi.items = []*store.InboxItem{
		{ID: "1", Kind: "doc", TeamID: teamID, DocID: "d1", DocTitle: "Spec"},
		{ID: "2", Kind: "doc", TeamID: ibTeam2, DocID: "d2", DocTitle: "Hidden"},
		{ID: "3", Kind: "doc", TeamID: "", DocID: "d3"},
		{ID: "4", Kind: "mention", ChannelID: ""},
	}
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(true).Once()
	api.On("HasPermissionToTeam", "u1", ibTeam2, model.PermissionViewTeam).Return(false).Once()

	w := projReq(p, "GET", inboxPath, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	var got struct {
		Items  []store.InboxItem `json:"items"`
		Unread int               `json:"unread_count"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &got))
	require.Len(t, got.Items, 1)
	assert.Equal(t, "1", got.Items[0].ID)
	assert.Equal(t, "doc", got.Items[0].Kind)
	assert.Equal(t, "d1", got.Items[0].DocID)
	assert.Equal(t, "Spec", got.Items[0].DocTitle)
	assert.Equal(t, 3, got.Unread)
}

func TestListInboxEventItemsAreTeamScoped(t *testing.T) {
	p, fi, api := inboxPlugin(t)
	fi.unread = 2
	fi.items = []*store.InboxItem{
		{ID: "1", Kind: "event", TeamID: teamID, EventID: "e1", EventTitle: "Standup", EventStartAt: 1234, ActivityKind: "invited"},
		{ID: "2", Kind: "event", TeamID: ibTeam2, EventID: "e2"},
		{ID: "3", Kind: "event", TeamID: "", EventID: "e3"},
		{ID: "4", Kind: "event", TeamID: teamID, EventID: "e4", ActivityKind: "cancelled"},
	}
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(true).Once()
	api.On("HasPermissionToTeam", "u1", ibTeam2, model.PermissionViewTeam).Return(false).Once()

	w := projReq(p, "GET", inboxPath, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	var got struct {
		Items  []store.InboxItem `json:"items"`
		Unread int               `json:"unread_count"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &got))
	require.Len(t, got.Items, 2)
	assert.Equal(t, "1", got.Items[0].ID)
	assert.Equal(t, "event", got.Items[0].Kind)
	assert.Equal(t, "e1", got.Items[0].EventID)
	assert.Equal(t, "Standup", got.Items[0].EventTitle)
	assert.Equal(t, int64(1234), got.Items[0].EventStartAt)
	assert.Equal(t, "invited", got.Items[0].ActivityKind)
	assert.Equal(t, "4", got.Items[1].ID, "a cancelled item with no snapshot is kept")
	assert.Equal(t, 2, got.Unread)
}

func TestListInboxEmptyIsArray(t *testing.T) {
	p, _, _ := inboxPlugin(t)
	w := projReq(p, "GET", inboxPath, "u1", "")
	require.Equal(t, 200, w.Code)
	assert.JSONEq(t, `{"items":[],"unread_count":0}`, w.Body.String())
}

func TestListInboxBadParams(t *testing.T) {
	for _, q := range []string{"page=-1", "per_page=x", "page=", "per_page=1.5", "page=-0x1"} {
		p, fi, _ := inboxPlugin(t)
		w := projReq(p, "GET", inboxPath+"?"+q, "u1", "")
		assert.Equal(t, 400, w.Code, q)
		assert.Equal(t, [2]int{}, fi.listPage)
	}
}

func TestInboxStoreErrorIsGeneric(t *testing.T) {
	p, fi, api := inboxPlugin(t)
	fi.err = errors.New("pq: relation wb_inbox secret")
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return()
	w := projReq(p, "GET", inboxPath, "u1", "")
	assert.Equal(t, 500, w.Code)
	assert.NotContains(t, w.Body.String(), "pq")
	assert.JSONEq(t, `{"error":"internal error"}`, w.Body.String())
}

func TestMarkRead(t *testing.T) {
	p, fi, _ := inboxPlugin(t)
	w := projReq(p, "POST", inboxPath+"/read", "u1", `{"ids":["a","b"]}`)
	assert.Equal(t, 204, w.Code)
	assert.Empty(t, w.Body.String())
	assert.Equal(t, []string{"a", "b"}, fi.markIDs)
	assert.Equal(t, "u1", fi.markUser)
}

func TestMarkReadBadRequests(t *testing.T) {
	for name, body := range map[string]string{
		"not json":      `x`,
		"unknown field": `{"ids":[],"user_id":"u2"}`,
		"wrong type":    `{"ids":"a"}`,
		"trailing":      `{"ids":[]} {}`,
		"empty body":    ``,
	} {
		p, fi, _ := inboxPlugin(t)
		w := projReq(p, "POST", inboxPath+"/read", "u1", body)
		assert.Equal(t, 400, w.Code, name)
		assert.False(t, fi.markCalled, name)
	}
	// store validation (invalid id, more than 200 ids) maps to 400
	p, fi, _ := inboxPlugin(t)
	fi.err = store.ErrInvalid
	w := projReq(p, "POST", inboxPath+"/read", "u1", `{"ids":["bad"]}`)
	assert.Equal(t, 400, w.Code)
}

func TestMarkAllRead(t *testing.T) {
	p, fi, _ := inboxPlugin(t)
	w := projReq(p, "POST", inboxPath+"/read_all", "u1", "")
	assert.Equal(t, 204, w.Code)
	assert.True(t, fi.allCalled)
}

func TestBacklinks(t *testing.T) {
	p, fi, api := inboxPlugin(t)
	okPost, deletedPost, noPermPost, missingPost := "okpostokpostokpostokpost1", "delpostdelpostdelpostdel1", "nopermpostnopermpostnoperm1", "missingpostmissingpost123"
	fi.refs = []store.Ref{
		{SourceKind: "post", SourceID: okPost, TeamID: teamID, CreateAt: 50},
		{SourceKind: "post", SourceID: deletedPost, CreateAt: 40},
		{SourceKind: "post", SourceID: noPermPost, CreateAt: 30},
		{SourceKind: "post", SourceID: missingPost, CreateAt: 25},
		{SourceKind: "issue", SourceID: ibSrcIssue, CreateAt: 20},
		{SourceKind: "issue", SourceID: "gone", CreateAt: 10},
	}
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(true)
	api.On("HasPermissionToTeam", "u1", ibTeam2, model.PermissionViewTeam).Return(true)
	api.On("GetPost", okPost).Return(&model.Post{Id: okPost, ChannelId: ibChanOK, Message: "see TSK-1 \x00" + strings.Repeat("é", 400)}, nil)
	api.On("GetPost", deletedPost).Return(&model.Post{Id: deletedPost, ChannelId: ibChanOK, DeleteAt: 9}, nil)
	api.On("GetPost", noPermPost).Return(&model.Post{Id: noPermPost, ChannelId: ibChanNo}, nil)
	api.On("GetPost", missingPost).Return(nil, model.NewAppError("x", "id", nil, "", 404))
	api.On("HasPermissionToChannel", "u1", ibChanOK, model.PermissionReadChannel).Return(true)
	api.On("HasPermissionToChannel", "u1", ibChanNo, model.PermissionReadChannel).Return(false)

	w := projReq(p, "GET", backlinkPath, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Equal(t, issueID, fi.backlinksOf)
	var got []map[string]any
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &got))
	require.Len(t, got, 2)
	assert.Equal(t, "post", got[0]["kind"])
	assert.Equal(t, okPost, got[0]["post_id"])
	assert.Equal(t, ibChanOK, got[0]["channel_id"])
	assert.Equal(t, teamID, got[0]["team_id"])
	assert.Equal(t, float64(50), got[0]["create_at"])
	snip := got[0]["snippet"].(string)
	assert.Len(t, []rune(snip), 300)
	assert.NotContains(t, snip, "\x00")
	assert.Equal(t, map[string]any{"kind": "issue", "issue_id": ibSrcIssue, "key": "SRC-7", "title": "Source", "create_at": float64(20)}, got[1])
}

func TestBacklinksIssueSourceInaccessibleTeamSkipped(t *testing.T) {
	p, fi, api := inboxPlugin(t)
	fi.refs = []store.Ref{{SourceKind: "issue", SourceID: ibSrcIssue, CreateAt: 1}}
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(true)
	api.On("HasPermissionToTeam", "u1", ibTeam2, model.PermissionViewTeam).Return(false)
	w := projReq(p, "GET", backlinkPath, "u1", "")
	require.Equal(t, 200, w.Code)
	assert.JSONEq(t, `[]`, w.Body.String())
}

func TestBacklinksAccessErrors(t *testing.T) {
	t.Run("invalid id", func(t *testing.T) {
		p, _, _ := inboxPlugin(t)
		assert.Equal(t, 400, projReq(p, "GET", "/api/v1/issues/bad/backlinks", "u1", "").Code)
	})
	t.Run("missing issue", func(t *testing.T) {
		p, _, _ := inboxPlugin(t)
		w := projReq(p, "GET", "/api/v1/issues/"+ibSrcIssue[:25]+"x/backlinks", "u1", "")
		assert.Equal(t, 404, w.Code)
	})
	t.Run("non member", func(t *testing.T) {
		p, fi, api := inboxPlugin(t)
		api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(false)
		assert.Equal(t, 403, projReq(p, "GET", backlinkPath, "u1", "").Code)
		assert.Empty(t, fi.backlinksOf)
	})
}
