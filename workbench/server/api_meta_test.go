package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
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
	lblID  = "lbcdefghijklmnopqrstuvwxyz"
	mileID = "mscdefghijklmnopqrstuvwxyz"
	compID = "cpcdefghijklmnopqrstuvwxyz"
)

// fakeMeta returns getErr from Get* and err from every other call.
type fakeMeta struct {
	err, getErr error
	createdL    *store.Label
	createdM    *store.Milestone
	createdC    *store.Component
	patchL      store.LabelPatch
	patchM      store.MilestonePatch
	patchC      store.ComponentPatch
	deleted     []string
	milestones  []*store.Milestone
	components  []*store.Component
	listErr     error
}

func (f *fakeMeta) CreateLabel(_ context.Context, l *store.Label) error {
	if f.err != nil {
		return f.err
	}
	l.ID, f.createdL = lblID, l
	return nil
}
func (f *fakeMeta) ListLabels(_ context.Context, team string) ([]*store.Label, error) {
	return nil, f.err
}
func (f *fakeMeta) GetLabel(context.Context, string) (*store.Label, error) {
	if f.getErr != nil {
		return nil, f.getErr
	}
	return &store.Label{ID: lblID, TeamID: teamID, Name: "Bug", Color: "#ff0000"}, nil
}
func (f *fakeMeta) PatchLabel(_ context.Context, id string, p store.LabelPatch) (*store.Label, error) {
	f.patchL = p
	if f.err != nil {
		return nil, f.err
	}
	return &store.Label{ID: id, TeamID: teamID, Name: "Renamed", Color: "#00ff00", UpdateAt: 1}, nil
}
func (f *fakeMeta) DeleteLabel(_ context.Context, id string) ([]string, error) {
	f.deleted = append(f.deleted, id)
	return []string{"i1"}, f.err
}
func (f *fakeMeta) CreateMilestone(_ context.Context, m *store.Milestone) error {
	if f.err != nil {
		return f.err
	}
	m.ID, f.createdM = mileID, m
	return nil
}
func (f *fakeMeta) ListMilestones(context.Context, string) ([]*store.Milestone, error) {
	return f.milestones, f.listErr
}
func (f *fakeMeta) GetMilestone(context.Context, string) (*store.Milestone, error) {
	if f.getErr != nil {
		return nil, f.getErr
	}
	return &store.Milestone{ID: mileID, ProjectID: projID, Name: "v1"}, nil
}
func (f *fakeMeta) PatchMilestone(_ context.Context, id string, p store.MilestonePatch) (*store.Milestone, error) {
	f.patchM = p
	if f.err != nil {
		return nil, f.err
	}
	return &store.Milestone{ID: id, ProjectID: projID, Name: "v2", TargetAt: 9, UpdateAt: 1}, nil
}
func (f *fakeMeta) DeleteMilestone(_ context.Context, id string) ([]string, error) {
	f.deleted = append(f.deleted, id)
	return []string{"i1"}, f.err
}
func (f *fakeMeta) CreateComponent(_ context.Context, c *store.Component) error {
	if f.err != nil {
		return f.err
	}
	c.ID, f.createdC = compID, c
	return nil
}
func (f *fakeMeta) ListComponents(context.Context, string) ([]*store.Component, error) {
	return f.components, f.listErr
}
func (f *fakeMeta) GetComponent(context.Context, string) (*store.Component, error) {
	if f.getErr != nil {
		return nil, f.getErr
	}
	return &store.Component{ID: compID, ProjectID: projID, Name: "api"}, nil
}
func (f *fakeMeta) PatchComponent(_ context.Context, id string, p store.ComponentPatch) (*store.Component, error) {
	f.patchC = p
	if f.err != nil {
		return nil, f.err
	}
	return &store.Component{ID: id, ProjectID: projID, Name: "web", UpdateAt: 1}, nil
}
func (f *fakeMeta) DeleteComponent(_ context.Context, id string) ([]string, error) {
	f.deleted = append(f.deleted, id)
	return []string{"i1"}, f.err
}

func metaPlugin(t *testing.T, isMember bool) (*Plugin, *fakeMeta, *plugintest.API) {
	t.Helper()
	p, api := apiPlugin(t)
	fm := &fakeMeta{}
	p.meta = fm
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(isMember).Maybe()
	return p, fm, api
}

type metaRoute struct {
	name, method, path, body string
	ok                       int
	badID                    string // same route with a malformed id
}

var (
	teamLabels = "/api/v1/teams/" + teamID + "/labels"
	metaRoutes = []metaRoute{
		{"list labels", "GET", teamLabels, "", 200, "/api/v1/teams/short/labels"},
		{"create label", "POST", teamLabels, `{"name":"Bug","color":"#FF0000"}`, 201, "/api/v1/teams/short/labels"},
		{"patch label", "PATCH", "/api/v1/labels/" + lblID, `{"name":"x"}`, 200, "/api/v1/labels/bad"},
		{"delete label", "DELETE", "/api/v1/labels/" + lblID, "", 204, "/api/v1/labels/bad"},
		{"create milestone", "POST", "/api/v1/projects/" + projID + "/milestones", `{"name":"v1","target_at":5}`, 201, "/api/v1/projects/bad/milestones"},
		{"patch milestone", "PATCH", "/api/v1/milestones/" + mileID, `{"name":"v2"}`, 200, "/api/v1/milestones/bad"},
		{"delete milestone", "DELETE", "/api/v1/milestones/" + mileID, "", 204, "/api/v1/milestones/bad"},
		{"create component", "POST", "/api/v1/projects/" + projID + "/components", `{"name":"api"}`, 201, "/api/v1/projects/bad/components"},
		{"patch component", "PATCH", "/api/v1/components/" + compID, `{"name":"web"}`, 200, "/api/v1/components/bad"},
		{"delete component", "DELETE", "/api/v1/components/" + compID, "", 204, "/api/v1/components/bad"},
	}
)

func TestMetaRoutesAuthMethodsAndReadiness(t *testing.T) {
	for _, rt := range metaRoutes {
		t.Run(rt.name, func(t *testing.T) {
			p, _, _ := metaPlugin(t, true)
			// 405 before auth, 401 without a user
			assert.Equal(t, 405, projReq(p, "PUT", rt.path, "", rt.body).Code)
			assert.Equal(t, 405, projReq(p, "PUT", rt.path, "u1", rt.body).Code)
			assert.Equal(t, 401, projReq(p, rt.method, rt.path, "", rt.body).Code)
			// 503 without a meta store
			p.meta = nil
			w := projReq(p, rt.method, rt.path, "u1", rt.body)
			assert.Equal(t, 503, w.Code)
			assert.JSONEq(t, `{"error":"workbench is not ready"}`, w.Body.String())
		})
	}
}

func TestMetaRoutesSuccessAndForbidden(t *testing.T) {
	for _, rt := range metaRoutes {
		t.Run(rt.name, func(t *testing.T) {
			p, _, api := metaPlugin(t, true)
			api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
			w := projReq(p, rt.method, rt.path, "u1", rt.body)
			require.Equal(t, rt.ok, w.Code, w.Body.String())
			if rt.ok != 204 {
				assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
			}

			p, fm, api := metaPlugin(t, false)
			api.AssertNotCalled(t, "PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything)
			assert.Equal(t, 403, projReq(p, rt.method, rt.path, "u1", rt.body).Code)
			assert.Empty(t, fm.deleted)
			assert.Nil(t, fm.createdL)
			assert.Nil(t, fm.createdM)
			assert.Nil(t, fm.createdC)
		})
	}
}

func TestMetaRoutesBadIDAndBody(t *testing.T) {
	for _, rt := range metaRoutes {
		t.Run(rt.name, func(t *testing.T) {
			p, _, _ := metaPlugin(t, true)
			assert.Equal(t, 400, projReq(p, rt.method, rt.badID, "u1", rt.body).Code)
			if rt.body == "" {
				return
			}
			for name, body := range map[string]string{
				"unknown field": `{"bogus":1}`, "truncated": `{`, "trailing": rt.body + ` {}`, "array": `[]`, "string": `"x"`,
			} {
				w := projReq(p, rt.method, rt.path, "u1", body)
				assert.Equal(t, 400, w.Code, name)
			}
			big := `{"name":"` + strings.Repeat("a", maxBodyBytes+1) + `"}`
			assert.Equal(t, 413, projReq(p, rt.method, rt.path, "u1", big).Code)
		})
	}
}

func TestMetaRoutesStoreErrors(t *testing.T) {
	cases := []struct {
		name string
		err  error
		want int
	}{
		{"invalid", fmt.Errorf("%w: name must be 1-64 characters", store.ErrInvalid), 400},
		{"conflict", fmt.Errorf("%w: label name already used", store.ErrConflict), 409},
		{"not found", store.ErrNotFound, 404},
		{"retry", fmt.Errorf("%w: conflicting update, try again: pq: deadlock detected", store.ErrRetry), 409},
		{"other", errors.New("pq: secret sql"), 500},
	}
	for _, rt := range metaRoutes {
		for _, c := range cases {
			t.Run(rt.name+"/"+c.name, func(t *testing.T) {
				p, fm, api := metaPlugin(t, true)
				api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
				api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
				fm.err = c.err
				w := projReq(p, rt.method, rt.path, "u1", rt.body)
				assert.NotContains(t, w.Body.String(), "secret")
				assert.NotContains(t, w.Body.String(), "deadlock")
				if c.name == "retry" {
					assert.JSONEq(t, `{"error":"please retry"}`, w.Body.String())
				}
				if rt.method == "GET" && rt.name != "list labels" {
					return
				}
				assert.Equal(t, c.want, w.Code)
			})
		}
	}
}

func TestMetaLoadFailureIs404(t *testing.T) {
	for _, rt := range metaRoutes {
		if rt.method != "PATCH" && rt.method != "DELETE" {
			continue
		}
		t.Run(rt.name, func(t *testing.T) {
			p, fm, _ := metaPlugin(t, true)
			fm.getErr = store.ErrNotFound
			assert.Equal(t, 404, projReq(p, rt.method, rt.path, "u1", rt.body).Code)
			assert.Empty(t, fm.deleted)
		})
	}
	// create under an unknown project
	p, _, _ := metaPlugin(t, true)
	p.store = &fakeStore{getErr: store.ErrNotFound}
	assert.Equal(t, 404, projReq(p, "POST", "/api/v1/projects/"+projID+"/milestones", "u1", `{"name":"v"}`).Code)
	assert.Equal(t, 404, projReq(p, "POST", "/api/v1/projects/"+projID+"/components", "u1", `{"name":"v"}`).Code)
}

func TestMetaCreatedByAndBodies(t *testing.T) {
	p, fm, api := metaPlugin(t, true)
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	require.Equal(t, 201, projReq(p, "POST", teamLabels, "u1", `{"name":"Bug","color":"#FF0000"}`).Code)
	assert.Equal(t, store.Label{ID: lblID, TeamID: teamID, Name: "Bug", Color: "#FF0000", CreatedBy: "u1"}, *fm.createdL)
	require.Equal(t, 201, projReq(p, "POST", "/api/v1/projects/"+projID+"/milestones", "u1", `{"name":"v1","start_at":1,"target_at":5}`).Code)
	assert.Equal(t, store.Milestone{ID: mileID, ProjectID: projID, Name: "v1", StartAt: 1, TargetAt: 5, CreatedBy: "u1"}, *fm.createdM)
	require.Equal(t, 201, projReq(p, "POST", "/api/v1/projects/"+projID+"/components", "u1", `{"name":"api"}`).Code)
	assert.Equal(t, store.Component{ID: compID, ProjectID: projID, Name: "api", CreatedBy: "u1"}, *fm.createdC)

	require.Equal(t, 200, projReq(p, "PATCH", "/api/v1/labels/"+lblID, "u1", `{"color":"#00ff00"}`).Code)
	assert.Nil(t, fm.patchL.Name)
	assert.Equal(t, "#00ff00", *fm.patchL.Color)
	require.Equal(t, 200, projReq(p, "PATCH", "/api/v1/milestones/"+mileID, "u1", `{"target_at":0}`).Code)
	assert.Nil(t, fm.patchM.Name)
	assert.Equal(t, int64(0), *fm.patchM.TargetAt)

	w := projReq(p, "GET", teamLabels, "u1", "")
	assert.JSONEq(t, `[]`, w.Body.String())
}

func TestMetaEvents(t *testing.T) {
	lbl := map[string]any{"id": lblID, "team_id": teamID, "name": "Renamed", "color": "#00ff00", "created_by": "", "create_at": float64(0), "update_at": float64(1)}
	cases := []struct {
		name    string
		rt      int
		event   string
		payload map[string]any
	}{
		{"label updated", 2, "label_updated", map[string]any{"label": lbl}},
		{"label deleted", 3, "label_deleted", map[string]any{"label_id": lblID, "team_id": teamID}},
		{"milestone deleted", 6, "milestone_deleted", map[string]any{"milestone_id": mileID, "project_id": projID}},
		{"component deleted", 9, "component_deleted", map[string]any{"component_id": compID, "project_id": projID}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, _, api := metaPlugin(t, true)
			api.On("PublishWebSocketEvent", c.event, c.payload, mock.MatchedBy(func(b *model.WebsocketBroadcast) bool { return b.TeamId == teamID })).Return().Once()
			rt := metaRoutes[c.rt]
			require.Equal(t, rt.ok, projReq(p, rt.method, rt.path, "u1", rt.body).Code)
		})
	}

	// created / updated events carry the entity under its own key, and no
	// issue_updated is sent for the issues a delete touched
	for _, c := range []struct {
		idx        int
		event, key string
	}{{1, "label_created", "label"}, {4, "milestone_created", "milestone"}, {5, "milestone_updated", "milestone"}, {7, "component_created", "component"}, {8, "component_updated", "component"}} {
		t.Run(c.event, func(t *testing.T) {
			p, _, api := metaPlugin(t, true)
			var got map[string]any
			api.On("PublishWebSocketEvent", c.event, mock.Anything, mock.MatchedBy(func(b *model.WebsocketBroadcast) bool { return b.TeamId == teamID })).
				Run(func(a mock.Arguments) { got = a.Get(1).(map[string]any) }).Return().Once()
			rt := metaRoutes[c.idx]
			require.Equal(t, rt.ok, projReq(p, rt.method, rt.path, "u1", rt.body).Code)
			require.Len(t, got, 1)
			ent, ok := got[c.key].(map[string]any)
			require.True(t, ok, "payload %v", got)
			assert.NotEmpty(t, ent["id"])
		})
	}
	for _, i := range []int{3, 6, 9} {
		p, _, api := metaPlugin(t, true)
		api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return().Once()
		rt := metaRoutes[i]
		require.Equal(t, 204, projReq(p, rt.method, rt.path, "u1", "").Code)
		api.AssertNotCalled(t, "PublishWebSocketEvent", "issue_updated", mock.Anything, mock.Anything)
	}
}

func TestProjectDetailIncludesMeta(t *testing.T) {
	path := "/api/v1/projects/" + projID
	t.Run("empty are arrays", func(t *testing.T) {
		p, _, _ := metaPlugin(t, true)
		w := projReq(p, "GET", path, "u1", "")
		require.Equal(t, 200, w.Code)
		body := w.Body.String()
		assert.Contains(t, body, `"milestones":[]`)
		assert.Contains(t, body, `"components":[]`)
		assert.Contains(t, body, `"statuses":[`)
		assert.Contains(t, body, `"project":{`)
	})
	t.Run("filled", func(t *testing.T) {
		p, fm, _ := metaPlugin(t, true)
		fm.milestones = []*store.Milestone{{ID: mileID, ProjectID: projID, Name: "v1"}}
		fm.components = []*store.Component{{ID: compID, ProjectID: projID, Name: "api"}}
		w := projReq(p, "GET", path, "u1", "")
		require.Equal(t, 200, w.Code)
		assert.Contains(t, w.Body.String(), `"name":"v1"`)
		assert.Contains(t, w.Body.String(), `"name":"api"`)
	})
	t.Run("no meta store still returns arrays", func(t *testing.T) {
		p, _, _ := metaPlugin(t, true)
		p.meta = nil
		w := projReq(p, "GET", path, "u1", "")
		require.Equal(t, 200, w.Code)
		assert.Contains(t, w.Body.String(), `"milestones":[]`)
	})
	t.Run("list error is mapped", func(t *testing.T) {
		p, fm, api := metaPlugin(t, true)
		api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
		fm.listErr = errors.New("pq: secret sql")
		w := projReq(p, "GET", path, "u1", "")
		assert.Equal(t, 500, w.Code)
		assert.NotContains(t, w.Body.String(), "secret")
	})
}

func TestWriteStoreErrorRetry(t *testing.T) {
	p, _ := apiPlugin(t)
	w := httptestRecorder()
	p.writeStoreError(w, fmt.Errorf("%w: internal detail", store.ErrRetry))
	assert.Equal(t, http.StatusConflict, w.Code)
	assert.JSONEq(t, `{"error":"please retry"}`, w.Body.String())
}

func httptestRecorder() *httptest.ResponseRecorder { return httptest.NewRecorder() }
