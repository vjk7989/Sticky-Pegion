package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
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
	tsID   = "tscdefghijklmnopqrstuvwxyz"
	docIDc = "dccdefghijklmnopqrstuvwxyz"
)

// fakeDocs returns getErr from the Get* calls and err from every other call.
type fakeDocs struct {
	err, getErr error
	createdTS   *store.Teamspace
	createdDoc  *store.Doc
	patchTS     store.TeamspacePatch
	patchDoc    store.DocPatch
	patchActor  string
	deleted     []string
	noop        bool // PatchDoc / PatchTeamspace leave update_at alone
	docUpdateAt int64
}

func (f *fakeDocs) ListTeamDocs(_ context.Context, team, user string) (*store.DocNav, error) {
	if f.err != nil {
		return nil, f.err
	}
	return &store.DocNav{Teamspaces: []*store.Teamspace{{ID: tsID, TeamID: team}}, Docs: []*store.DocMeta{}, Starred: []string{user}}, nil
}
func (f *fakeDocs) CreateTeamspace(_ context.Context, t *store.Teamspace) error {
	if f.err != nil {
		return f.err
	}
	t.ID, f.createdTS = tsID, t
	return nil
}
func (f *fakeDocs) GetTeamspace(context.Context, string) (*store.Teamspace, error) {
	if f.getErr != nil {
		return nil, f.getErr
	}
	return &store.Teamspace{ID: tsID, TeamID: teamID, Name: "General", UpdateAt: 5}, nil
}
func (f *fakeDocs) PatchTeamspace(_ context.Context, id string, p store.TeamspacePatch) (*store.Teamspace, bool, error) {
	f.patchTS = p
	if f.err != nil {
		return nil, false, f.err
	}
	up := int64(6)
	if f.noop {
		up = 5
	}
	return &store.Teamspace{ID: id, TeamID: teamID, Name: "Renamed", UpdateAt: up}, !f.noop, nil
}
func (f *fakeDocs) DeleteTeamspace(_ context.Context, id string) error {
	f.deleted = append(f.deleted, id)
	return f.err
}
func (f *fakeDocs) CreateDoc(_ context.Context, d *store.Doc) error {
	if f.err != nil {
		return f.err
	}
	d.ID, d.TeamID, d.Version = docIDc, teamID, 1
	d.Content = json.RawMessage(`{"type":"doc","content":[]}`)
	f.createdDoc = d
	return nil
}
func (f *fakeDocs) GetDoc(context.Context, string) (*store.Doc, error) {
	if f.getErr != nil {
		return nil, f.getErr
	}
	return &store.Doc{DocMeta: store.DocMeta{ID: docIDc, TeamspaceID: tsID, TeamID: teamID, Title: "T", Version: 3, UpdateAt: 5},
		Content: json.RawMessage(`{"type":"doc","content":[{"type":"paragraph"}]}`)}, nil
}
func (f *fakeDocs) PatchDoc(_ context.Context, id, actor string, p store.DocPatch) (*store.Doc, string, bool, error) {
	f.patchDoc, f.patchActor = p, actor
	if f.err != nil {
		return nil, "", false, f.err
	}
	up := int64(6)
	if f.noop {
		up = 5
	}
	return &store.Doc{DocMeta: store.DocMeta{ID: id, TeamspaceID: tsID, TeamID: teamID, Title: "New", Version: 4, UpdateAt: up},
		Content: json.RawMessage(`{"type":"doc","content":[{"type":"paragraph"}]}`)}, "", !f.noop, nil
}
func (f *fakeDocs) DeleteDoc(_ context.Context, id string) ([]string, error) {
	f.deleted = append(f.deleted, id)
	if f.err != nil {
		return nil, f.err
	}
	return []string{id, "childchildchildchildchi01"}, nil
}

func docsPlugin(t *testing.T, isMember bool) (*Plugin, *fakeDocs, *plugintest.API) {
	t.Helper()
	p, api := apiPlugin(t)
	fd := &fakeDocs{}
	p.docs = fd
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(isMember).Maybe()
	return p, fd, api
}

type docRoute struct {
	name, method, path, body string
	ok                       int
	badID                    string
}

var (
	teamDocsPath = "/api/v1/teams/" + teamID + "/docs"
	docRoutes    = []docRoute{
		{"list", "GET", teamDocsPath, "", 200, "/api/v1/teams/short/docs"},
		{"create teamspace", "POST", "/api/v1/teams/" + teamID + "/teamspaces", `{"name":"General","description":"d"}`, 201, "/api/v1/teams/short/teamspaces"},
		{"patch teamspace", "PATCH", "/api/v1/teamspaces/" + tsID, `{"name":"x"}`, 200, "/api/v1/teamspaces/bad"},
		{"delete teamspace", "DELETE", "/api/v1/teamspaces/" + tsID, "", 204, "/api/v1/teamspaces/bad"},
		{"create doc", "POST", "/api/v1/teamspaces/" + tsID + "/docs", `{"title":"T","content":{"type":"doc","content":[]}}`, 201, "/api/v1/teamspaces/bad/docs"},
		{"get doc", "GET", "/api/v1/docs/" + docIDc, "", 200, "/api/v1/docs/bad"},
		{"patch doc", "PATCH", "/api/v1/docs/" + docIDc, `{"base_version":3,"title":"New"}`, 200, "/api/v1/docs/bad"},
		{"delete doc", "DELETE", "/api/v1/docs/" + docIDc, "", 200, "/api/v1/docs/bad"},
	}
)

func TestDocRoutesAuthMethodsAndReadiness(t *testing.T) {
	for _, rt := range docRoutes {
		t.Run(rt.name, func(t *testing.T) {
			p, _, _ := docsPlugin(t, true)
			assert.Equal(t, 405, projReq(p, "PUT", rt.path, "", rt.body).Code)
			assert.Equal(t, 405, projReq(p, "PUT", rt.path, "u1", rt.body).Code)
			assert.Equal(t, 401, projReq(p, rt.method, rt.path, "", rt.body).Code)
			p.docs = nil
			w := projReq(p, rt.method, rt.path, "u1", rt.body)
			assert.Equal(t, 503, w.Code)
			assert.JSONEq(t, `{"error":"workbench is not ready"}`, w.Body.String())
		})
	}
}

func TestDocRoutesSuccessAndForbidden(t *testing.T) {
	for _, rt := range docRoutes {
		t.Run(rt.name, func(t *testing.T) {
			p, _, api := docsPlugin(t, true)
			api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
			w := projReq(p, rt.method, rt.path, "u1", rt.body)
			require.Equal(t, rt.ok, w.Code, w.Body.String())

			p, fd, _ := docsPlugin(t, false)
			assert.Equal(t, 403, projReq(p, rt.method, rt.path, "u1", rt.body).Code)
			assert.Empty(t, fd.deleted)
			assert.Nil(t, fd.createdTS)
			assert.Nil(t, fd.createdDoc)
		})
	}
}

func TestDocRoutesBadIDAndBody(t *testing.T) {
	for _, rt := range docRoutes {
		t.Run(rt.name, func(t *testing.T) {
			p, _, _ := docsPlugin(t, true)
			assert.Equal(t, 400, projReq(p, rt.method, rt.badID, "u1", rt.body).Code)
			if rt.body == "" {
				return
			}
			for name, body := range map[string]string{"unknown field": `{"bogus":1}`, "truncated": `{`, "trailing": rt.body + ` {}`, "array": `[]`} {
				assert.Equal(t, 400, projReq(p, rt.method, rt.path, "u1", body).Code, name)
			}
		})
	}
}

func TestDocRoutesStoreErrors(t *testing.T) {
	cases := []struct {
		name string
		err  error
		want int
	}{
		{"invalid", fmt.Errorf("%w: title must be at most 256 characters", store.ErrInvalid), 400},
		{"stale", fmt.Errorf("%w: doc changed", store.ErrConflict), 409},
		{"not empty", fmt.Errorf("%w: teamspace still has documents", store.ErrConflict), 409},
		{"not found", store.ErrNotFound, 404},
		{"retry", fmt.Errorf("%w: pq: deadlock detected", store.ErrRetry), 409},
		{"other", errors.New("pq: secret sql"), 500},
	}
	for _, rt := range docRoutes {
		if rt.method == "GET" {
			continue
		}
		for _, c := range cases {
			t.Run(rt.name+"/"+c.name, func(t *testing.T) {
				p, fd, api := docsPlugin(t, true)
				api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
				api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
				fd.err = c.err
				w := projReq(p, rt.method, rt.path, "u1", rt.body)
				assert.Equal(t, c.want, w.Code, w.Body.String())
				assert.NotContains(t, w.Body.String(), "secret")
				assert.NotContains(t, w.Body.String(), "deadlock")
			})
		}
	}
}

func TestDocLoadFailureIs404(t *testing.T) {
	for _, rt := range docRoutes {
		if rt.name == "list" || rt.name == "create teamspace" {
			continue
		}
		t.Run(rt.name, func(t *testing.T) {
			p, fd, _ := docsPlugin(t, true)
			fd.getErr = store.ErrNotFound
			assert.Equal(t, 404, projReq(p, rt.method, rt.path, "u1", rt.body).Code)
			assert.Empty(t, fd.deleted)
		})
	}
}

func TestDocBodyLimits(t *testing.T) {
	p, _, api := docsPlugin(t, true)
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	// teamspace bodies stay at 64 KB
	big := `{"name":"` + strings.Repeat("a", maxBodyBytes+1) + `"}`
	assert.Equal(t, 413, projReq(p, "POST", "/api/v1/teams/"+teamID+"/teamspaces", "u1", big).Code)
	assert.Equal(t, 413, projReq(p, "PATCH", "/api/v1/teamspaces/"+tsID, "u1", big).Code)
	// doc bodies take 1 MiB of content
	fits := `{"title":"t","content":{"type":"doc","content":[{"type":"text","text":"` + strings.Repeat("a", 1<<20) + `"}]}}`
	assert.Equal(t, 201, projReq(p, "POST", "/api/v1/teamspaces/"+tsID+"/docs", "u1", fits).Code)
	over := `{"title":"` + strings.Repeat("a", maxDocBodyBytes) + `"}`
	assert.Equal(t, 413, projReq(p, "POST", "/api/v1/teamspaces/"+tsID+"/docs", "u1", over).Code)
	assert.Equal(t, 413, projReq(p, "PATCH", "/api/v1/docs/"+docIDc, "u1", over).Code)
}

func TestDocRequestMapping(t *testing.T) {
	p, fd, api := docsPlugin(t, true)
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	require.Equal(t, 201, projReq(p, "POST", "/api/v1/teams/"+teamID+"/teamspaces", "u1", `{"name":"G","description":"d"}`).Code)
	assert.Equal(t, store.Teamspace{ID: tsID, TeamID: teamID, Name: "G", Description: "d", CreatedBy: "u1"}, *fd.createdTS)

	require.Equal(t, 201, projReq(p, "POST", "/api/v1/teamspaces/"+tsID+"/docs", "u1", `{"title":"T","parent_id":"par","is_template":true,"content":{"type":"doc"}}`).Code)
	c := fd.createdDoc
	assert.Equal(t, tsID, c.TeamspaceID)
	assert.Equal(t, "T", c.Title)
	assert.Equal(t, "par", c.ParentID)
	assert.True(t, c.IsTemplate)
	assert.Equal(t, "u1", c.CreatedBy)

	// missing fields stay nil; present ones are passed through
	require.Equal(t, 200, projReq(p, "PATCH", "/api/v1/docs/"+docIDc, "u1", `{"is_template":false,"parent_id":"","sort_order":0}`).Code)
	assert.Nil(t, fd.patchDoc.Title)
	assert.Nil(t, fd.patchDoc.Content)
	assert.Nil(t, fd.patchDoc.BaseVersion)
	require.NotNil(t, fd.patchDoc.IsTemplate)
	assert.False(t, *fd.patchDoc.IsTemplate)
	require.NotNil(t, fd.patchDoc.ParentID)
	assert.Equal(t, "", *fd.patchDoc.ParentID)
	require.NotNil(t, fd.patchDoc.SortOrder)
	assert.Equal(t, "u1", fd.patchActor)

	require.Equal(t, 200, projReq(p, "PATCH", "/api/v1/docs/"+docIDc, "u1", `{"base_version":3,"content":{"type":"doc","content":[]},"title":""}`).Code)
	require.NotNil(t, fd.patchDoc.Content)
	assert.JSONEq(t, `{"type":"doc","content":[]}`, string(*fd.patchDoc.Content))
	assert.Equal(t, int64(3), *fd.patchDoc.BaseVersion)
	assert.Equal(t, "", *fd.patchDoc.Title)

	w := projReq(p, "GET", teamDocsPath, "u1", "")
	require.Equal(t, 200, w.Code)
	assert.JSONEq(t, `{"teamspaces":[{"id":"`+tsID+`","team_id":"`+teamID+`","name":"","description":"","created_by":"","create_at":0,"update_at":0,"delete_at":0}],"docs":[],"starred":["u1"]}`, w.Body.String())

	w = projReq(p, "DELETE", "/api/v1/docs/"+docIDc, "u1", "")
	assert.JSONEq(t, `{"deleted_ids":["`+docIDc+`","childchildchildchildchi01"]}`, w.Body.String())
}

type docEvent struct {
	name    string
	payload map[string]any
}

func captureEvents(api *plugintest.API) *[]docEvent {
	var evs []docEvent
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.MatchedBy(func(b *model.WebsocketBroadcast) bool { return b.TeamId == teamID })).
		Run(func(a mock.Arguments) { evs = append(evs, docEvent{a.String(0), a.Get(1).(map[string]any)}) }).Return().Maybe()
	return &evs
}

func TestDocEventsOnePerWriteWithoutContent(t *testing.T) {
	cases := []struct {
		idx   int
		event string
		keys  []string
	}{
		{1, "teamspace_created", []string{"teamspace"}},
		{2, "teamspace_updated", []string{"teamspace"}},
		{3, "teamspace_deleted", []string{"teamspace_id"}},
		{4, "doc_created", []string{"doc"}},
		{6, "doc_updated", []string{"doc"}},
		{7, "doc_deleted", []string{"ids", "teamspace_id"}},
	}
	for _, c := range cases {
		t.Run(c.event, func(t *testing.T) {
			p, _, api := docsPlugin(t, true)
			evs := captureEvents(api)
			rt := docRoutes[c.idx]
			require.Equal(t, rt.ok, projReq(p, rt.method, rt.path, "u1", rt.body).Code)
			require.Len(t, *evs, 1)
			assert.Equal(t, c.event, (*evs)[0].name)
			var keys []string
			for k := range (*evs)[0].payload {
				keys = append(keys, k)
			}
			assert.ElementsMatch(t, c.keys, keys)
			raw, _ := json.Marshal((*evs)[0].payload)
			assert.NotContains(t, string(raw), `"content"`)
			assert.NotContains(t, string(raw), `"text"`)
			assert.NotContains(t, string(raw), `ref_text`)
		})
	}
	// payload values
	p, _, api := docsPlugin(t, true)
	evs := captureEvents(api)
	projReq(p, "DELETE", "/api/v1/docs/"+docIDc, "u1", "")
	assert.Equal(t, map[string]any{"teamspace_id": tsID, "ids": []any{docIDc, "childchildchildchildchi01"}}, (*evs)[0].payload)
	projReq(p, "DELETE", "/api/v1/teamspaces/"+tsID, "u1", "")
	assert.Equal(t, map[string]any{"teamspace_id": tsID}, (*evs)[1].payload)
	projReq(p, "PATCH", "/api/v1/docs/"+docIDc, "u1", `{"title":"x","base_version":3}`)
	doc := (*evs)[2].payload["doc"].(map[string]any)
	assert.Equal(t, docIDc, doc["id"])
	assert.Equal(t, "New", doc["title"])
	assert.Equal(t, float64(4), doc["version"])
}

func TestDocNoopPatchPublishesNothing(t *testing.T) {
	p, fd, api := docsPlugin(t, true)
	evs := captureEvents(api)
	fd.noop = true
	require.Equal(t, 200, projReq(p, "PATCH", "/api/v1/docs/"+docIDc, "u1", `{"is_template":false}`).Code)
	require.Equal(t, 200, projReq(p, "PATCH", "/api/v1/teamspaces/"+tsID, "u1", `{}`).Code)
	assert.Empty(t, *evs)
}

func TestDocFailedWritesPublishNothing(t *testing.T) {
	for _, i := range []int{1, 2, 3, 4, 6, 7} {
		p, fd, api := docsPlugin(t, true)
		evs := captureEvents(api)
		api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
		fd.err = store.ErrConflict
		rt := docRoutes[i]
		projReq(p, rt.method, rt.path, "u1", rt.body)
		assert.Empty(t, *evs, rt.name)
	}
}
