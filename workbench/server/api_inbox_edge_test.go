package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// iaInbox is a mutex-guarded inboxAPIStore fake that records every call.
type iaInbox struct {
	mu                                         sync.Mutex
	items                                      []*store.InboxItem
	unread                                     int
	refs                                       []store.Ref
	listErr, unreadErr, markErr, allErr, bkErr error
	listUser, markUser, allUser                string
	listPage                                   [2]int
	listCalls, markCalls, allCalls             int
	markIDs                                    []string
	markNil                                    bool
}

func (f *iaInbox) ListInbox(_ context.Context, user string, page, perPage int) ([]*store.InboxItem, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.listCalls++
	f.listUser, f.listPage = user, [2]int{page, perPage}
	return f.items, f.listErr
}
func (f *iaInbox) UnreadCount(context.Context, string) (int, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.unread, f.unreadErr
}
func (f *iaInbox) MarkRead(_ context.Context, user string, ids []string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.markCalls++
	f.markUser, f.markIDs, f.markNil = user, ids, ids == nil
	return f.markErr
}
func (f *iaInbox) MarkAllRead(_ context.Context, user string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.allCalls++
	f.allUser = user
	return f.allErr
}
func (f *iaInbox) ListBacklinks(context.Context, string) ([]store.Ref, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.refs, f.bkErr
}

// iaIssues serves issues from a map; iaBoom returns a raw error.
type iaIssues struct {
	*fakeIssues
	m map[string]*store.Issue
}

const iaBoom = "boomboomboomboomboomboom12"

func (f *iaIssues) GetIssue(_ context.Context, id string) (*store.Issue, error) {
	if id == iaBoom {
		return nil, errors.New("pq: secret")
	}
	if i, ok := f.m[id]; ok {
		return i, nil
	}
	return nil, store.ErrNotFound
}

// iaProjects serves projects from a map and counts lookups.
type iaProjects struct {
	*fakeStore
	m     map[string]*store.Project
	calls int
}

func (f *iaProjects) GetProject(_ context.Context, id string) (*store.Project, error) {
	f.calls++
	if pr, ok := f.m[id]; ok {
		return pr, nil
	}
	return nil, store.ErrNotFound
}

// iaPlugin wires the fakes; the target issue issueID is TSK-1 in teamID.
func iaPlugin(t *testing.T) (*Plugin, *iaInbox, *plugintest.API, *iaIssues, *iaProjects) {
	p, api := apiPlugin(t)
	fi := &iaInbox{}
	is := &iaIssues{&fakeIssues{}, map[string]*store.Issue{
		issueID: {ID: issueID, ProjectID: projID, Number: 1, Title: "Target"},
	}}
	ps := &iaProjects{fakeStore: &fakeStore{}, m: map[string]*store.Project{
		projID: {ID: projID, TeamID: teamID, Identifier: "TSK"},
	}}
	p.inboxAPI, p.issues, p.store = fi, is, ps
	return p, fi, api, is, ps
}

func iaLogs(api *plugintest.API) {
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
}

func iaDecode(t *testing.T, w *httptest.ResponseRecorder) []map[string]any {
	t.Helper()
	var out []map[string]any
	dec := json.NewDecoder(bytes.NewReader(w.Body.Bytes()))
	dec.UseNumber()
	require.NoError(t, dec.Decode(&out), w.Body.String())
	return out
}

func iaKeys(m map[string]any) []string {
	var ks []string
	for k := range m {
		ks = append(ks, k)
	}
	sort.Strings(ks)
	return ks
}

// ---------- GET /inbox: query parsing ----------

func TestIaListInboxQueryRejected(t *testing.T) {
	for _, q := range []string{
		"page=+1", "page=-1", "page=1.5", "page=abc", "page=", "page=0x10", "page=1e2", "page=%201",
		"page=1%00", "page=9223372036854775808", "per_page=-1", "per_page=", "per_page=99999999999999999999",
		"page=2&per_page=-5",
	} {
		p, fi, _, _, _ := iaPlugin(t)
		w := projReq(p, "GET", inboxPath+"?"+q, "u1", "")
		assert.Equal(t, 400, w.Code, q)
		assert.Equal(t, "application/json", w.Header().Get("Content-Type"), q)
		assert.Contains(t, w.Body.String(), `"error":"invalid `, q)
		assert.Zero(t, fi.listCalls, q)
	}
}

func TestIaListInboxQueryAccepted(t *testing.T) {
	for q, want := range map[string][2]int{
		"":                         {0, 0},
		"page=0&per_page=0":        {0, 0},
		"page=%2B1":                {1, 0}, // strconv.Atoi accepts a leading "+"
		"page=007":                 {7, 0},
		"page=1&page=2":            {1, 0}, // first value wins
		"per_page=1000000":         {0, 1000000},
		"page=9223372036854775807": {9223372036854775807, 0},
		"unknown=x&page=3":         {3, 0},
	} {
		p, fi, _, _, _ := iaPlugin(t)
		w := projReq(p, "GET", inboxPath+"?"+q, "u1", "")
		require.Equal(t, 200, w.Code, q+" "+w.Body.String())
		assert.Equal(t, want, fi.listPage, q)
		assert.Equal(t, "u1", fi.listUser, q)
	}
}

// ---------- GET /inbox: permission filtering ----------

func TestIaListInboxAllFilteredIsEmptyArray(t *testing.T) {
	p, fi, api, _, _ := iaPlugin(t)
	fi.unread = 3
	fi.items = []*store.InboxItem{
		{ID: "a", Kind: "mention", ChannelID: ibChanNo},
		{ID: "b", Kind: "issue", TeamID: ibTeam2},
		{ID: "c", Kind: "reply", ChannelID: ""},
	}
	api.On("HasPermissionToChannel", "u1", ibChanNo, model.PermissionReadChannel).Return(false).Once()
	api.On("HasPermissionToTeam", "u1", ibTeam2, model.PermissionViewTeam).Return(false).Once()
	w := projReq(p, "GET", inboxPath, "u1", "")
	require.Equal(t, 200, w.Code)
	assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
	assert.JSONEq(t, `{"items":[],"unread_count":3}`, w.Body.String())
}

func TestIaListInboxMixedOrderOneCheckPerChannelAndTeam(t *testing.T) {
	p, fi, api, _, _ := iaPlugin(t)
	dm := model.NewId()
	fi.unread = 9
	fi.items = []*store.InboxItem{
		{ID: "1", Kind: "issue", TeamID: teamID, CreateAt: 90},
		{ID: "2", Kind: "mention", ChannelID: ibChanOK, TeamID: teamID, CreateAt: 80},
		{ID: "3", Kind: "reply", ChannelID: ibChanNo, CreateAt: 70},
		{ID: "4", Kind: "mention", ChannelID: dm, TeamID: "", CreateAt: 60}, // DM: channel check only
		{ID: "5", Kind: "issue", TeamID: ibTeam2, CreateAt: 50},
		{ID: "6", Kind: "issue", TeamID: teamID, CreateAt: 40},
		{ID: "7", Kind: "reply", ChannelID: ibChanOK, CreateAt: 30},
		{ID: "8", Kind: "reply", ChannelID: ibChanNo, CreateAt: 20},
		{ID: "9", Kind: "mention", ChannelID: dm, CreateAt: 10},
	}
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(true).Once()
	api.On("HasPermissionToTeam", "u1", ibTeam2, model.PermissionViewTeam).Return(false).Once()
	api.On("HasPermissionToChannel", "u1", ibChanOK, model.PermissionReadChannel).Return(true).Once()
	api.On("HasPermissionToChannel", "u1", ibChanNo, model.PermissionReadChannel).Return(false).Once()
	api.On("HasPermissionToChannel", "u1", dm, model.PermissionReadChannel).Return(true).Once()

	w := projReq(p, "GET", inboxPath, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	var got struct {
		Items  []store.InboxItem `json:"items"`
		Unread int               `json:"unread_count"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &got))
	var ids []string
	var at []int64
	for _, it := range got.Items {
		ids, at = append(ids, it.ID), append(at, it.CreateAt)
	}
	assert.Equal(t, []string{"1", "2", "4", "6", "7", "9"}, ids, "store order kept after filtering")
	assert.Equal(t, []int64{90, 80, 60, 40, 30, 10}, at, "create_at preserved")
	assert.Equal(t, 9, got.Unread)
	api.AssertNumberOfCalls(t, "HasPermissionToTeam", 2)
	api.AssertNumberOfCalls(t, "HasPermissionToChannel", 3)
}

// An issue item with an empty team id is dropped without a permission RPC.
func TestIaListInboxIssueEmptyTeamDropped(t *testing.T) {
	p, fi, api, _, _ := iaPlugin(t)
	fi.unread = 1
	fi.items = []*store.InboxItem{{ID: "x", Kind: "issue", TeamID: ""}}
	api.On("HasPermissionToTeam", "u1", "", model.PermissionViewTeam).Return(false).Maybe()
	w := projReq(p, "GET", inboxPath, "u1", "")
	require.Equal(t, 200, w.Code)
	assert.JSONEq(t, `{"items":[],"unread_count":1}`, w.Body.String())
}

// Unknown kinds take the post (channel) branch, so an empty channel drops them.
func TestIaListInboxUnknownKindNeedsChannel(t *testing.T) {
	p, fi, api, _, _ := iaPlugin(t)
	fi.items = []*store.InboxItem{
		{ID: "a", Kind: "weird", TeamID: teamID},
		{ID: "b", Kind: "", ChannelID: ibChanOK},
	}
	api.On("HasPermissionToChannel", "u1", ibChanOK, model.PermissionReadChannel).Return(true).Once()
	w := projReq(p, "GET", inboxPath, "u1", "")
	require.Equal(t, 200, w.Code)
	assert.Contains(t, w.Body.String(), `"id":"b"`)
	assert.NotContains(t, w.Body.String(), `"id":"a"`)
}

func TestIaListInboxStoreErrors(t *testing.T) {
	t.Run("unread error is generic", func(t *testing.T) {
		p, fi, api, _, _ := iaPlugin(t)
		iaLogs(api)
		fi.unreadErr = errors.New(`pq: relation "wb_inbox" does not exist`)
		w := projReq(p, "GET", inboxPath, "u1", "")
		assert.Equal(t, 500, w.Code)
		assert.JSONEq(t, `{"error":"internal error"}`, w.Body.String())
	})
	t.Run("list ErrInvalid is 400", func(t *testing.T) {
		p, fi, _, _, _ := iaPlugin(t)
		fi.listErr = store.ErrInvalid
		w := projReq(p, "GET", inboxPath, "u1", "")
		assert.Equal(t, 400, w.Code)
	})
	t.Run("no permission RPC on store error", func(t *testing.T) {
		p, fi, api, _, _ := iaPlugin(t)
		iaLogs(api)
		fi.items = []*store.InboxItem{{ID: "a", Kind: "issue", TeamID: teamID}}
		fi.listErr = errors.New("boom")
		assert.Equal(t, 500, projReq(p, "GET", inboxPath, "u1", "").Code)
		api.AssertNotCalled(t, "HasPermissionToTeam", mock.Anything, mock.Anything, mock.Anything)
	})
}

// ---------- POST /inbox/read ----------

func TestIaMarkReadBodiesAccepted(t *testing.T) {
	for _, tc := range []struct {
		name, body string
		ids        []string
		isNil      bool
	}{
		{"ids null", `{"ids":null}`, nil, true},
		{"missing ids", `{}`, nil, true},
		{"json null body", `null`, nil, true},
		{"empty ids", `{"ids":[]}`, []string{}, false},
		{"trailing whitespace", "{\"ids\":[\"a\"]}\n\t ", []string{"a"}, false},
		{"case-insensitive key", `{"IDS":["a"]}`, []string{"a"}, false},
		{"duplicate key last wins", `{"ids":["a"],"ids":["b"]}`, []string{"b"}, false},
	} {
		p, fi, _, _, _ := iaPlugin(t)
		w := projReq(p, "POST", inboxPath+"/read", "u1", tc.body)
		require.Equal(t, 204, w.Code, tc.name+" "+w.Body.String())
		assert.Empty(t, w.Body.String(), tc.name)
		assert.Equal(t, 1, fi.markCalls, tc.name)
		assert.Equal(t, tc.isNil, fi.markNil, tc.name)
		if !tc.isNil {
			assert.Equal(t, tc.ids, fi.markIDs, tc.name)
		}
		assert.Equal(t, "u1", fi.markUser, tc.name)
	}
}

func TestIaMarkReadBodiesRejected(t *testing.T) {
	for name, body := range map[string]string{
		"ids object":       `{"ids":{}}`,
		"ids number":       `{"ids":1}`,
		"ids numbers":      `{"ids":[1,2]}`,
		"ids string":       `{"ids":"a"}`,
		"array body":       `[]`,
		"unknown field":    `{"ids":[],"x":1}`,
		"trailing garbage": `{"ids":[]}x`,
		"two values":       `{"ids":[]}{"ids":[]}`,
		"truncated":        `{"ids":[`,
	} {
		p, fi, _, _, _ := iaPlugin(t)
		w := projReq(p, "POST", inboxPath+"/read", "u1", body)
		assert.Equal(t, 400, w.Code, name)
		assert.JSONEq(t, `{"error":"invalid JSON body"}`, w.Body.String(), name)
		assert.Zero(t, fi.markCalls, name)
	}
}

func TestIaMarkReadBodySizeBoundary(t *testing.T) {
	const pre, suf = `{"ids":["`, `"]}`
	mk := func(n int) string { return pre + strings.Repeat("a", n-len(pre)-len(suf)) + suf }

	p, fi, _, _, _ := iaPlugin(t)
	w := projReq(p, "POST", inboxPath+"/read", "u1", mk(maxBodyBytes))
	assert.Equal(t, 204, w.Code, "exactly the limit is accepted")
	assert.Equal(t, 1, fi.markCalls)

	p, fi, _, _, _ = iaPlugin(t)
	w = projReq(p, "POST", inboxPath+"/read", "u1", mk(maxBodyBytes+1))
	assert.Equal(t, 413, w.Code, "one byte over")
	assert.JSONEq(t, `{"error":"request body too large"}`, w.Body.String())
	assert.Zero(t, fi.markCalls)

	p, fi, _, _, _ = iaPlugin(t)
	w = projReq(p, "POST", inboxPath+"/read", "u1", `{"ids":[]}`+strings.Repeat(" ", maxBodyBytes))
	assert.Equal(t, 413, w.Code, "trailing padding past the limit")
	assert.Zero(t, fi.markCalls)
}

func TestIaMarkReadContentTypeIgnored(t *testing.T) {
	for _, ct := range []string{"", "text/plain", "application/x-www-form-urlencoded"} {
		p, fi, _, _, _ := iaPlugin(t)
		req := httptest.NewRequest("POST", inboxPath+"/read", strings.NewReader(`{"ids":["a"]}`))
		req.Header.Set("Mattermost-User-ID", "u1")
		if ct != "" {
			req.Header.Set("Content-Type", ct)
		}
		w := httptest.NewRecorder()
		p.ServeHTTP(nil, w, req)
		assert.Equal(t, 204, w.Code, ct)
		assert.Equal(t, []string{"a"}, fi.markIDs, ct)
	}
}

func TestIaMarkReadStoreErrors(t *testing.T) {
	for _, tc := range []struct {
		err  error
		code int
	}{
		{fmt.Errorf("%w: ids: at most 200", store.ErrInvalid), 400},
		{store.ErrNotFound, 404},
		{errors.New("pq: wb_inbox secret"), 500},
	} {
		p, fi, api, _, _ := iaPlugin(t)
		iaLogs(api)
		fi.markErr = tc.err
		ids := make([]string, 201)
		for i := range ids {
			ids[i] = model.NewId()
		}
		b, _ := json.Marshal(map[string]any{"ids": ids})
		w := projReq(p, "POST", inboxPath+"/read", "u1", string(b))
		assert.Equal(t, tc.code, w.Code, tc.err.Error())
		assert.NotContains(t, w.Body.String(), "pq", tc.err.Error())
		assert.Len(t, fi.markIDs, 201, "the handler does not cap; the store does")
	}
}

func TestIaMarkReadUsesHeaderUserOnly(t *testing.T) {
	p, fi, _, _, _ := iaPlugin(t)
	w := projReq(p, "POST", inboxPath+"/read?user_id=u2", "  u1  ", `{"ids":["a"]}`)
	assert.Equal(t, 204, w.Code)
	assert.Equal(t, "u1", fi.markUser)
}

// ---------- POST /inbox/read_all ----------

func TestIaMarkAllReadIgnoresBody(t *testing.T) {
	for _, body := range []string{"", "not json", `{"ids":["a"]}`, strings.Repeat("x", maxBodyBytes+10)} {
		p, fi, _, _, _ := iaPlugin(t)
		w := projReq(p, "POST", inboxPath+"/read_all", "u1", body)
		assert.Equal(t, 204, w.Code)
		assert.Empty(t, w.Body.String())
		assert.Equal(t, 1, fi.allCalls)
		assert.Equal(t, "u1", fi.allUser)
		assert.Zero(t, fi.markCalls)
	}
}

func TestIaMarkAllReadMethodAuthAndErrors(t *testing.T) {
	p, fi, api, _, _ := iaPlugin(t)
	for _, m := range []string{"GET", "PUT", "PATCH", "DELETE", "HEAD"} {
		assert.Equal(t, 405, projReq(p, m, inboxPath+"/read_all", "", "").Code, m)
	}
	assert.Equal(t, 401, projReq(p, "POST", inboxPath+"/read_all", "", "").Code)
	assert.Equal(t, 401, projReq(p, "POST", inboxPath+"/read_all", "   ", "").Code)
	assert.Zero(t, fi.allCalls)

	iaLogs(api)
	fi.allErr = errors.New("pq: secret")
	w := projReq(p, "POST", inboxPath+"/read_all", "u1", "")
	assert.Equal(t, 500, w.Code)
	assert.JSONEq(t, `{"error":"internal error"}`, w.Body.String())
}

// ---------- all routes ----------

func TestIaInboxRoutesOrdering(t *testing.T) {
	paths := map[string]string{inboxPath: "GET", inboxPath + "/read": "POST", inboxPath + "/read_all": "POST", backlinkPath: "GET"}
	for path, ok := range paths {
		for _, m := range []string{"GET", "POST", "PUT", "PATCH", "DELETE"} {
			if m == ok {
				continue
			}
			p, _, _, _, _ := iaPlugin(t)
			p.inboxAPI = nil // 405 wins over both 401 and 503
			w := projReq(p, m, path, "", "")
			assert.Equal(t, 405, w.Code, m+" "+path)
		}
		p, _, _, _, _ := iaPlugin(t)
		p.inboxAPI = nil
		assert.Equal(t, 401, projReq(p, ok, path, "", "").Code, "401 before 503: "+path)
		w := projReq(p, ok, path, "u1", "garbage")
		assert.Equal(t, 503, w.Code, "503 before body decode: "+path)
		assert.JSONEq(t, `{"error":"workbench is not ready"}`, w.Body.String())
	}
	t.Run("trailing slash is 404", func(t *testing.T) {
		p, _, _, _, _ := iaPlugin(t)
		assert.Equal(t, 404, projReq(p, "GET", inboxPath+"/", "u1", "").Code)
	})
}

// ---------- GET /issues/{id}/backlinks ----------

func TestIaBacklinksStoreCapNoNPlusOne(t *testing.T) {
	p, fi, api, _, _ := iaPlugin(t)
	member(api, true)
	for i := 0; i < 50; i++ {
		id := fmt.Sprintf("post%022d", i)
		fi.refs = append(fi.refs, store.Ref{SourceKind: "post", SourceID: id, TeamID: teamID, CreateAt: int64(1000 - i)})
		post := &model.Post{Id: id, ChannelId: ibChanOK, Message: "m"}
		if i%5 == 0 {
			post.DeleteAt = 1
		}
		api.On("GetPost", id).Return(post, nil).Once()
	}
	api.On("HasPermissionToChannel", "u1", ibChanOK, model.PermissionReadChannel).Return(true)
	w := projReq(p, "GET", backlinkPath, "u1", "")
	require.Equal(t, 200, w.Code)
	got := iaDecode(t, w)
	assert.Len(t, got, 40)
	assert.LessOrEqual(t, len(got), 50)
	api.AssertNumberOfCalls(t, "GetPost", 50)
	// Cached per channel within the request: one RPC for the shared channel.
	api.AssertNumberOfCalls(t, "HasPermissionToChannel", 1)
}

// The handler trusts the store's LIMIT 50; it applies no cap of its own.
func TestIaBacklinksHandlerHasNoOwnCap(t *testing.T) {
	p, fi, api, is, ps := iaPlugin(t)
	member(api, true)
	is.m[ibSrcIssue] = &store.Issue{ID: ibSrcIssue, ProjectID: projID, Number: 2, Title: "S"}
	for i := 0; i < 60; i++ {
		fi.refs = append(fi.refs, store.Ref{SourceKind: "issue", SourceID: ibSrcIssue, CreateAt: int64(i)})
	}
	w := projReq(p, "GET", backlinkPath, "u1", "")
	require.Equal(t, 200, w.Code)
	assert.Len(t, iaDecode(t, w), 60)
	assert.Equal(t, 61, ps.calls, "one GetProject per issue ref, plus the target's")
}

func TestIaBacklinksArchivedChannelPermissionDecides(t *testing.T) {
	for _, allowed := range []bool{true, false} {
		p, fi, api, _, _ := iaPlugin(t)
		member(api, true)
		archived, postID := model.NewId(), model.NewId()
		fi.refs = []store.Ref{{SourceKind: "post", SourceID: postID, TeamID: teamID, CreateAt: 5}}
		api.On("GetPost", postID).Return(&model.Post{Id: postID, ChannelId: archived, Message: "TSK-1"}, nil)
		api.On("HasPermissionToChannel", "u1", archived, model.PermissionReadChannel).Return(allowed).Once()
		w := projReq(p, "GET", backlinkPath, "u1", "")
		require.Equal(t, 200, w.Code)
		assert.Len(t, iaDecode(t, w), map[bool]int{true: 1, false: 0}[allowed])
		api.AssertNotCalled(t, "GetChannel", mock.Anything)
	}
}

func TestIaBacklinksSnippetSanitised(t *testing.T) {
	p, fi, api, _, _ := iaPlugin(t)
	member(api, true)
	a, b := model.NewId(), model.NewId()
	fi.refs = []store.Ref{
		{SourceKind: "post", SourceID: a, CreateAt: 2},
		{SourceKind: "post", SourceID: b, CreateAt: 1},
	}
	api.On("GetPost", a).Return(&model.Post{Id: a, ChannelId: ibChanOK, Message: "x\x00y\xffz\xc3"}, nil)
	api.On("GetPost", b).Return(&model.Post{Id: b, ChannelId: ibChanOK, Message: ""}, nil)
	api.On("HasPermissionToChannel", "u1", ibChanOK, model.PermissionReadChannel).Return(true)
	w := projReq(p, "GET", backlinkPath, "u1", "")
	require.Equal(t, 200, w.Code)
	got := iaDecode(t, w)
	require.Len(t, got, 2)
	assert.Equal(t, "xy�z�", got[0]["snippet"])
	_, has := got[1]["snippet"]
	assert.False(t, has, "empty message omits snippet")
}

func TestIaBacklinksIssueSources(t *testing.T) {
	const otherProj, delProj, badTeamProj = "otherprojotherprojotherpro", "delprojdelprojdelprojdelpr", "badteamprojbadteamprojbadt"
	delIssue, srcDelProj, srcBadTeam, srcOther := model.NewId(), model.NewId(), model.NewId(), model.NewId()
	p, fi, api, is, ps := iaPlugin(t)
	member(api, true)
	// the raw store error for iaBoom is logged (once) and its source skipped
	api.On("LogError", "workbench: load backlink source failed", "source_id", iaBoom, "error", mock.Anything).Return().Once()
	api.On("HasPermissionToTeam", "u1", ibTeam2, model.PermissionViewTeam).Return(true)
	ps.m[otherProj] = &store.Project{ID: otherProj, TeamID: ibTeam2, Identifier: "OTH"}
	ps.m[delProj] = &store.Project{ID: delProj, TeamID: teamID, Identifier: "DEL", DeleteAt: 3}
	ps.m[badTeamProj] = &store.Project{ID: badTeamProj, TeamID: "", Identifier: "BAD"}
	is.m[srcOther] = &store.Issue{ID: srcOther, ProjectID: otherProj, Number: 12, Title: "Other team"}
	is.m[delIssue] = &store.Issue{ID: delIssue, ProjectID: projID, Number: 3, DeleteAt: 9}
	is.m[srcDelProj] = &store.Issue{ID: srcDelProj, ProjectID: delProj, Number: 4}
	is.m[srcBadTeam] = &store.Issue{ID: srcBadTeam, ProjectID: badTeamProj, Number: 5}
	fi.refs = []store.Ref{
		{SourceKind: "issue", SourceID: srcOther, TeamID: ibTeam2, CreateAt: 9},
		{SourceKind: "issue", SourceID: delIssue, CreateAt: 8},
		{SourceKind: "issue", SourceID: srcDelProj, CreateAt: 7},
		{SourceKind: "issue", SourceID: srcBadTeam, CreateAt: 6},
		{SourceKind: "issue", SourceID: iaBoom, CreateAt: 5},
		{SourceKind: "issue", SourceID: issueID, CreateAt: 4}, // self reference
	}
	w := projReq(p, "GET", backlinkPath, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	got := iaDecode(t, w)
	require.Len(t, got, 2, w.Body.String())
	assert.Equal(t, srcOther, got[0]["issue_id"])
	assert.Equal(t, "OTH-12", got[0]["key"])
	assert.Equal(t, "Other team", got[0]["title"])
	assert.Equal(t, issueID, got[1]["issue_id"], "self reference is included")
	assert.Equal(t, "TSK-1", got[1]["key"])
	api.AssertNotCalled(t, "HasPermissionToTeam", "u1", "", mock.Anything)
}

// A ref whose source_kind is neither "post" nor "issue" is skipped.
func TestIaBacklinksUnknownKindSkipped(t *testing.T) {
	p, fi, api, is, _ := iaPlugin(t)
	member(api, true)
	src := model.NewId()
	is.m[src] = &store.Issue{ID: src, ProjectID: projID, Number: 8, Title: "T"}
	fi.refs = []store.Ref{{SourceKind: "comment", SourceID: src, CreateAt: 1}}
	w := projReq(p, "GET", backlinkPath, "u1", "")
	require.Equal(t, 200, w.Code)
	got := iaDecode(t, w)
	assert.Empty(t, got)
}

func TestIaBacklinksJSONShapeAndOrder(t *testing.T) {
	p, fi, api, is, _ := iaPlugin(t)
	member(api, true)
	postA, dmPost, src := model.NewId(), model.NewId(), model.NewId()
	dm := model.NewId()
	is.m[src] = &store.Issue{ID: src, ProjectID: projID, Number: 42, Title: "Src"}
	fi.refs = []store.Ref{
		{SourceKind: "post", SourceID: postA, TeamID: teamID, ChannelID: ibChanOK, CreateAt: 1700000000123},
		{SourceKind: "issue", SourceID: src, TeamID: teamID, CreateAt: 1700000000100},
		{SourceKind: "post", SourceID: dmPost, TeamID: "", CreateAt: 0},
	}
	api.On("GetPost", postA).Return(&model.Post{Id: postA, ChannelId: ibChanOK, Message: "hi"}, nil)
	api.On("GetPost", dmPost).Return(&model.Post{Id: dmPost, ChannelId: dm, Message: "dm"}, nil)
	api.On("HasPermissionToChannel", "u1", ibChanOK, model.PermissionReadChannel).Return(true)
	api.On("HasPermissionToChannel", "u1", dm, model.PermissionReadChannel).Return(true)
	w := projReq(p, "GET", backlinkPath, "u1", "")
	require.Equal(t, 200, w.Code)
	assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
	got := iaDecode(t, w)
	require.Len(t, got, 3)
	assert.Equal(t, []string{"channel_id", "create_at", "kind", "post_id", "snippet", "team_id"}, iaKeys(got[0]))
	assert.Equal(t, []string{"create_at", "issue_id", "key", "kind", "title"}, iaKeys(got[1]))
	assert.Equal(t, []string{"channel_id", "create_at", "kind", "post_id", "snippet"}, iaKeys(got[2]), "DM post: no team_id")
	assert.Equal(t, json.Number("1700000000123"), got[0]["create_at"])
	assert.Equal(t, json.Number("1700000000100"), got[1]["create_at"])
	assert.Equal(t, json.Number("0"), got[2]["create_at"], "zero create_at is kept, not omitted")
	assert.Equal(t, "TSK-42", got[1]["key"])
}

func TestIaBacklinksEmptyAndErrors(t *testing.T) {
	t.Run("no refs", func(t *testing.T) {
		p, _, api, _, _ := iaPlugin(t)
		member(api, true)
		w := projReq(p, "GET", backlinkPath, "u1", "")
		require.Equal(t, 200, w.Code)
		assert.Equal(t, "[]\n", w.Body.String())
	})
	t.Run("store error generic", func(t *testing.T) {
		p, fi, api, _, _ := iaPlugin(t)
		member(api, true)
		iaLogs(api)
		fi.bkErr = errors.New("pq: wb_refs secret")
		w := projReq(p, "GET", backlinkPath, "u1", "")
		assert.Equal(t, 500, w.Code)
		assert.JSONEq(t, `{"error":"internal error"}`, w.Body.String())
	})
	t.Run("target lookup raw error generic", func(t *testing.T) {
		p, fi, api, _, _ := iaPlugin(t)
		iaLogs(api)
		w := projReq(p, "GET", "/api/v1/issues/"+iaBoom+"/backlinks", "u1", "")
		assert.Equal(t, 500, w.Code)
		assert.NotContains(t, w.Body.String(), "pq")
		assert.Nil(t, fi.refs)
	})
	t.Run("nil issues store is 503", func(t *testing.T) {
		p, _, _, _, _ := iaPlugin(t)
		p.issues = nil
		assert.Equal(t, 503, projReq(p, "GET", backlinkPath, "u1", "").Code)
	})
	t.Run("id too long is 400", func(t *testing.T) {
		p, _, _, _, _ := iaPlugin(t)
		assert.Equal(t, 400, projReq(p, "GET", "/api/v1/issues/"+issueID+"x/backlinks", "u1", "").Code)
	})
}

// ---------- concurrency ----------

func TestIaReadAndReadAllConcurrent(t *testing.T) {
	p, fi, _, _, _ := iaPlugin(t)
	const n = 16
	var wg sync.WaitGroup
	codes := make(chan int, 2*n)
	for i := 0; i < n; i++ {
		wg.Add(2)
		go func() {
			defer wg.Done()
			codes <- projReq(p, "POST", inboxPath+"/read", "u1", `{"ids":["a"]}`).Code
		}()
		go func() {
			defer wg.Done()
			codes <- projReq(p, "POST", inboxPath+"/read_all", "u1", "").Code
		}()
	}
	wg.Wait()
	close(codes)
	for c := range codes {
		assert.Equal(t, http.StatusNoContent, c)
	}
	fi.mu.Lock()
	defer fi.mu.Unlock()
	assert.Equal(t, n, fi.markCalls)
	assert.Equal(t, n, fi.allCalls)
}
