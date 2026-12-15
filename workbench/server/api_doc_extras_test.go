package main

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	cmtID = "cmcdefghijklmnopqrstuvwxyz"
	verID = "vrcdefghijklmnopqrstuvwxyz"
)

// fakeExtras returns getErr from Get* and err from every other call.
type fakeExtras struct {
	err, getErr  error
	commentUser  string
	noop         bool
	msgCreated   string
	msgPatched   string
	starred      []string
	unstarred    []string
	deleted      []string
	versionOfDoc string // GetVersion answers only for this doc id; others get ErrNotFound
	query        string
	team         string
	page, per    int
	empty        bool
}

func (f *fakeExtras) ListVersions(context.Context, string) ([]*store.DocVersion, error) {
	if f.empty || f.err != nil {
		return nil, f.err
	}
	return []*store.DocVersion{{ID: verID, DocID: docIDc, Version: 2, Title: "T"}}, nil
}
func (f *fakeExtras) GetVersion(_ context.Context, docID, id string) (*store.DocVersion, error) {
	if f.getErr != nil {
		return nil, f.getErr
	}
	if f.versionOfDoc != "" && f.versionOfDoc != docID {
		return nil, store.ErrNotFound
	}
	return &store.DocVersion{ID: id, DocID: docID, Version: 2, Title: "T", Content: []byte(`{"type":"doc"}`)}, nil
}
func (f *fakeExtras) CreateComment(_ context.Context, docID, user, msg string) (*store.DocComment, error) {
	f.msgCreated = msg
	if f.err != nil {
		return nil, f.err
	}
	return &store.DocComment{ID: cmtID, DocID: docID, UserID: user, Message: msg}, nil
}
func (f *fakeExtras) ListComments(context.Context, string) ([]*store.DocComment, error) {
	if f.empty || f.err != nil {
		return nil, f.err
	}
	return []*store.DocComment{{ID: cmtID, DocID: docIDc, UserID: "u1", Message: "hi"}}, nil
}
func (f *fakeExtras) GetComment(context.Context, string) (*store.DocComment, error) {
	if f.getErr != nil {
		return nil, f.getErr
	}
	u := f.commentUser
	if u == "" {
		u = "u1"
	}
	return &store.DocComment{ID: cmtID, DocID: docIDc, UserID: u, Message: "old", UpdateAt: 5}, nil
}
func (f *fakeExtras) PatchComment(_ context.Context, id, msg string) (*store.DocComment, string, bool, error) {
	f.msgPatched = msg
	if f.err != nil {
		return nil, "", false, f.err
	}
	up := int64(6)
	if f.noop {
		up = 5
	}
	return &store.DocComment{ID: id, DocID: docIDc, UserID: "u1", Message: msg, UpdateAt: up}, "old", !f.noop, nil
}
func (f *fakeExtras) DeleteComment(_ context.Context, id string) (*store.DocComment, error) {
	f.deleted = append(f.deleted, id)
	return &store.DocComment{ID: id}, f.err
}
func (f *fakeExtras) StarDoc(_ context.Context, user, doc string) error {
	f.starred = append(f.starred, user+":"+doc)
	return f.err
}
func (f *fakeExtras) UnstarDoc(_ context.Context, user, doc string) error {
	f.unstarred = append(f.unstarred, user+":"+doc)
	return f.err
}
func (f *fakeExtras) ListDocBacklinks(context.Context, string) ([]*store.DocMeta, error) {
	if f.empty || f.err != nil {
		return nil, f.err
	}
	return []*store.DocMeta{{ID: "srcsrcsrcsrcsrcsrcsrcsrc1", Title: "Source", TeamspaceID: tsID, Version: 9, CreatedBy: "x"}}, nil
}
func (f *fakeExtras) SearchDocs(_ context.Context, team, q string, page, per int) ([]*store.DocMeta, error) {
	f.team, f.query, f.page, f.per = team, q, page, per
	if f.empty || f.err != nil {
		return nil, f.err
	}
	return []*store.DocMeta{{ID: docIDc, Title: "Hit", TeamspaceID: tsID}}, nil
}

func extrasPlugin(t *testing.T, isMember bool) (*Plugin, *fakeExtras, *plugintest.API) {
	t.Helper()
	p, _, api := docsPlugin(t, isMember)
	fx := &fakeExtras{}
	p.docExtras = fx
	return p, fx, api
}

var extraRoutes = []docRoute{
	{"list versions", "GET", "/api/v1/docs/" + docIDc + "/versions", "", 200, "/api/v1/docs/bad/versions"},
	{"get version", "GET", "/api/v1/docs/" + docIDc + "/versions/" + verID, "", 200, "/api/v1/docs/" + docIDc + "/versions/bad"},
	{"list comments", "GET", "/api/v1/docs/" + docIDc + "/comments", "", 200, "/api/v1/docs/bad/comments"},
	{"create comment", "POST", "/api/v1/docs/" + docIDc + "/comments", `{"message":"hi"}`, 201, "/api/v1/docs/bad/comments"},
	{"patch comment", "PATCH", "/api/v1/doc_comments/" + cmtID, `{"message":"new"}`, 200, "/api/v1/doc_comments/bad"},
	{"delete comment", "DELETE", "/api/v1/doc_comments/" + cmtID, "", 204, "/api/v1/doc_comments/bad"},
	{"star", "POST", "/api/v1/docs/" + docIDc + "/star", "", 204, "/api/v1/docs/bad/star"},
	{"unstar", "DELETE", "/api/v1/docs/" + docIDc + "/star", "", 204, "/api/v1/docs/bad/star"},
	{"backlinks", "GET", "/api/v1/docs/" + docIDc + "/backlinks", "", 200, "/api/v1/docs/bad/backlinks"},
	{"search", "GET", teamDocsPath + "/search?q=hit", "", 200, "/api/v1/teams/short/docs/search?q=hit"},
}

func TestExtraRoutesAuthMethodsAndReadiness(t *testing.T) {
	for _, rt := range extraRoutes {
		t.Run(rt.name, func(t *testing.T) {
			p, _, _ := extrasPlugin(t, true)
			assert.Equal(t, 405, projReq(p, "PUT", rt.path, "", rt.body).Code)
			assert.Equal(t, 405, projReq(p, "PUT", rt.path, "u1", rt.body).Code)
			assert.Equal(t, 401, projReq(p, rt.method, rt.path, "", rt.body).Code)
			p.docExtras = nil
			w := projReq(p, rt.method, rt.path, "u1", rt.body)
			assert.Equal(t, 503, w.Code)
			assert.JSONEq(t, `{"error":"workbench is not ready"}`, w.Body.String())
		})
	}
}

func TestExtraRoutesSuccessAndForbidden(t *testing.T) {
	for _, rt := range extraRoutes {
		t.Run(rt.name, func(t *testing.T) {
			p, _, api := extrasPlugin(t, true)
			api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
			w := projReq(p, rt.method, rt.path, "u1", rt.body)
			require.Equal(t, rt.ok, w.Code, w.Body.String())

			p, fx, api := extrasPlugin(t, false)
			assert.Equal(t, 403, projReq(p, rt.method, rt.path, "u1", rt.body).Code)
			assert.Empty(t, fx.deleted)
			assert.Empty(t, fx.starred)
			assert.Empty(t, fx.unstarred)
			assert.Empty(t, fx.query)
			assert.Empty(t, fx.msgCreated+fx.msgPatched)
			api.AssertNotCalled(t, "PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything)
		})
	}
}

func TestExtraRoutesBadIDAndBody(t *testing.T) {
	for _, rt := range extraRoutes {
		t.Run(rt.name, func(t *testing.T) {
			p, _, _ := extrasPlugin(t, true)
			assert.Equal(t, 400, projReq(p, rt.method, rt.badID, "u1", rt.body).Code)
			if rt.method != "POST" && rt.method != "PATCH" || rt.body == "" {
				return
			}
			for name, body := range map[string]string{"unknown": `{"bogus":1}`, "truncated": `{`, "trailing": rt.body + ` {}`, "array": `[]`} {
				assert.Equal(t, 400, projReq(p, rt.method, rt.path, "u1", body).Code, name)
			}
			assert.Equal(t, 413, projReq(p, rt.method, rt.path, "u1", `{"message":"`+strings.Repeat("a", maxBodyBytes+1)+`"}`).Code)
		})
	}
}

func TestExtraRoutesStoreErrorsAndNotFound(t *testing.T) {
	cases := []struct {
		name string
		err  error
		want int
	}{
		{"invalid", fmt.Errorf("%w: message must be 1-4000 characters", store.ErrInvalid), 400},
		{"not found", store.ErrNotFound, 404},
		{"retry", fmt.Errorf("%w: pq: deadlock detected", store.ErrRetry), 409},
		{"other", errors.New("pq: secret sql"), 500},
	}
	for _, rt := range extraRoutes {
		for _, c := range cases {
			t.Run(rt.name+"/"+c.name, func(t *testing.T) {
				p, fx, api := extrasPlugin(t, true)
				api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
				api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
				fx.err = c.err
				w := projReq(p, rt.method, rt.path, "u1", rt.body)
				assert.NotContains(t, w.Body.String(), "secret")
				assert.NotContains(t, w.Body.String(), "deadlock")
				if rt.name == "get version" {
					return // reads only getErr
				}
				assert.Equal(t, c.want, w.Code, w.Body.String())
			})
		}
		t.Run(rt.name+"/missing object", func(t *testing.T) {
			p, fx, _ := extrasPlugin(t, true)
			fx.getErr = store.ErrNotFound
			if strings.Contains(rt.path, "doc_comments") || rt.name == "get version" {
				assert.Equal(t, 404, projReq(p, rt.method, rt.path, "u1", rt.body).Code)
			}
			p, fd, _ := docsPlugin(t, true)
			p.docExtras = &fakeExtras{}
			fd.getErr = store.ErrNotFound // the doc is gone
			if rt.name != "search" {
				assert.Equal(t, 404, projReq(p, rt.method, rt.path, "u1", rt.body).Code)
			}
		})
	}
}

func TestVersionOfAnotherDocIs404(t *testing.T) {
	p, fx, _ := extrasPlugin(t, true)
	fx.versionOfDoc = "otherotherotherotherother1"
	assert.Equal(t, 404, projReq(p, "GET", "/api/v1/docs/"+docIDc+"/versions/"+verID, "u1", "").Code)
}

func TestExtraResponseShapes(t *testing.T) {
	p, fx, _ := extrasPlugin(t, true)
	w := projReq(p, "GET", "/api/v1/docs/"+docIDc+"/versions", "u1", "")
	assert.NotContains(t, w.Body.String(), `"content"`)
	w = projReq(p, "GET", "/api/v1/docs/"+docIDc+"/versions/"+verID, "u1", "")
	assert.Contains(t, w.Body.String(), `"content":{"type":"doc"}`)
	w = projReq(p, "GET", "/api/v1/docs/"+docIDc+"/backlinks", "u1", "")
	assert.JSONEq(t, `[{"doc_id":"srcsrcsrcsrcsrcsrcsrcsrc1","title":"Source","teamspace_id":"`+tsID+`"}]`, w.Body.String())

	fx.empty = true
	for _, path := range []string{"/versions", "/comments", "/backlinks"} {
		w = projReq(p, "GET", "/api/v1/docs/"+docIDc+path, "u1", "")
		assert.JSONEq(t, `[]`, w.Body.String(), path)
	}
	w = projReq(p, "GET", teamDocsPath+"/search?q=zzz", "u1", "")
	assert.JSONEq(t, `[]`, w.Body.String())
}

func TestDocSearchRoute(t *testing.T) {
	p, fx, _ := extrasPlugin(t, true)
	for _, q := range []string{"", "?q=", "?q=%20%20", "?page=1", "?q=x&page=-1", "?q=x&page=a", "?q=x&per_page=-5"} {
		assert.Equal(t, 400, projReq(p, "GET", teamDocsPath+"/search"+q, "u1", "").Code, q)
	}
	assert.Empty(t, fx.query)
	require.Equal(t, 200, projReq(p, "GET", teamDocsPath+"/search?q=%20needle%20&page=2&per_page=5", "u1", "").Code)
	assert.Equal(t, teamID, fx.team)
	assert.Equal(t, "needle", fx.query)
	assert.Equal(t, 2, fx.page)
	assert.Equal(t, 5, fx.per)
	// another team the caller is not in
	p, _, api := extrasPlugin(t, true)
	other := "otherteamotherteamotherten"
	api.On("HasPermissionToTeam", "u1", other, mock.Anything).Return(false)
	assert.Equal(t, 403, projReq(p, "GET", "/api/v1/teams/"+other+"/docs/search?q=x", "u1", "").Code)
}

func TestStarIsIdempotentAndEventless(t *testing.T) {
	p, fx, api := extrasPlugin(t, true)
	api.AssertNotCalled(t, "PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything)
	for i := 0; i < 2; i++ {
		assert.Equal(t, 204, projReq(p, "POST", "/api/v1/docs/"+docIDc+"/star", "u1", "").Code)
		assert.Equal(t, 204, projReq(p, "DELETE", "/api/v1/docs/"+docIDc+"/star", "u1", "").Code)
	}
	assert.Equal(t, []string{"u1:" + docIDc, "u1:" + docIDc}, fx.starred)
	assert.Equal(t, []string{"u1:" + docIDc, "u1:" + docIDc}, fx.unstarred)
}

func TestCommentEvents(t *testing.T) {
	p, _, api := extrasPlugin(t, true)
	evs := captureEvents(api)
	require.Equal(t, 201, projReq(p, "POST", "/api/v1/docs/"+docIDc+"/comments", "u1", `{"message":"hi"}`).Code)
	require.Equal(t, 200, projReq(p, "PATCH", "/api/v1/doc_comments/"+cmtID, "u1", `{"message":"new"}`).Code)
	require.Equal(t, 204, projReq(p, "DELETE", "/api/v1/doc_comments/"+cmtID, "u1", "").Code)
	require.Len(t, *evs, 3)
	assert.Equal(t, "doc_comment_created", (*evs)[0].name)
	cm := (*evs)[0].payload["comment"].(map[string]any)
	assert.Equal(t, "hi", cm["message"])
	assert.Equal(t, "u1", cm["user_id"], "the caller is the author")
	assert.Len(t, (*evs)[0].payload, 1)
	assert.Equal(t, "doc_comment_updated", (*evs)[1].name)
	assert.Equal(t, "new", (*evs)[1].payload["comment"].(map[string]any)["message"])
	assert.Equal(t, "doc_comment_deleted", (*evs)[2].name)
	assert.Equal(t, map[string]any{"doc_id": docIDc, "comment_id": cmtID}, (*evs)[2].payload)
}

func TestCommentNonAuthorForbiddenNoEvent(t *testing.T) {
	p, fx, api := extrasPlugin(t, true)
	evs := captureEvents(api)
	fx.commentUser = "someone-else"
	assert.Equal(t, 403, projReq(p, "PATCH", "/api/v1/doc_comments/"+cmtID, "u1", `{"message":"x"}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", "/api/v1/doc_comments/"+cmtID, "u1", "").Code)
	assert.Empty(t, fx.msgPatched)
	assert.Empty(t, fx.deleted)
	assert.Empty(t, *evs)
}

func TestCommentNoopPatchPublishesNothing(t *testing.T) {
	p, fx, api := extrasPlugin(t, true)
	evs := captureEvents(api)
	fx.noop = true
	require.Equal(t, 200, projReq(p, "PATCH", "/api/v1/doc_comments/"+cmtID, "u1", `{"message":"old"}`).Code)
	assert.Empty(t, *evs)
}

func TestCommentRouteAccessOrder(t *testing.T) {
	// non-member of the doc's team: 403 even for the author, and no write
	p, fx, _ := extrasPlugin(t, false)
	assert.Equal(t, 403, projReq(p, "DELETE", "/api/v1/doc_comments/"+cmtID, "u1", "").Code)
	assert.Empty(t, fx.deleted)
}
