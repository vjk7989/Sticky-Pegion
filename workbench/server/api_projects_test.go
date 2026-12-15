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

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const projID = "pqrstuvwxyzabcdefghijklmno"

type fakeStore struct {
	createErr, getErr, listErr error
	created                    *store.Project
	project                    *store.Project
}

func (f *fakeStore) CreateProject(_ context.Context, p *store.Project) error {
	if f.createErr != nil {
		return f.createErr
	}
	p.ID = projID
	f.created = p
	return nil
}
func (f *fakeStore) GetProject(context.Context, string) (*store.Project, error) {
	return f.project, f.getErr
}
func (f *fakeStore) ListProjectsByTeam(context.Context, string) ([]*store.Project, error) {
	return nil, f.listErr
}
func (f *fakeStore) ListStatuses(context.Context, string) ([]*store.Status, error) {
	return []*store.Status{{ID: "s1", Name: "Todo"}}, nil
}

func projReq(p *Plugin, method, path, user, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if user != "" {
		req.Header.Set("Mattermost-User-ID", user)
	}
	w := httptest.NewRecorder()
	p.ServeHTTP(nil, w, req)
	return w
}

func member(api interface {
	On(string, ...any) *mock.Call
}, ok bool) {
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(ok)
}

var teamProjects = fmt.Sprintf("/api/v1/teams/%s/projects", teamID)

func TestCreateProject(t *testing.T) {
	p, api := apiPlugin(t)
	fs := &fakeStore{}
	p.store = fs
	member(api, true)
	api.On("PublishWebSocketEvent", "project_created", mock.Anything, mock.MatchedBy(func(b *model.WebsocketBroadcast) bool { return b.TeamId == teamID })).Return()
	w := projReq(p, http.MethodPost, teamProjects, "u1", `{"identifier":"ABC","name":"Alpha","description":"d"}`)
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	assert.Contains(t, w.Body.String(), projID)
	assert.Equal(t, store.Project{ID: projID, TeamID: teamID, Identifier: "ABC", Name: "Alpha", Description: "d", CreatedBy: "u1"}, *fs.created)
}

func TestCreateProjectErrors(t *testing.T) {
	cases := []struct {
		name string
		err  error
		body string
		want int
	}{
		{"invalid", fmt.Errorf("%w: identifier must be 2-5 uppercase letters", store.ErrInvalid), `{}`, 400},
		{"conflict", store.ErrConflict, `{}`, 409},
		{"other", errors.New("pq: secret sql"), `{}`, 500},
		{"badjson", nil, `{`, 400},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, api := apiPlugin(t)
			p.store = &fakeStore{createErr: c.err}
			member(api, true)
			if c.want == 500 {
				api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return()
			}
			w := projReq(p, http.MethodPost, teamProjects, "u1", c.body)
			assert.Equal(t, c.want, w.Code)
			assert.NotContains(t, w.Body.String(), "secret")
		})
	}
}

func TestProjectsAccess(t *testing.T) {
	p, api := apiPlugin(t)
	p.store = &fakeStore{}
	member(api, false)
	assert.Equal(t, 403, projReq(p, http.MethodGet, teamProjects, "u1", "").Code)
	assert.Equal(t, 401, projReq(p, http.MethodGet, teamProjects, "", "").Code)
	assert.Equal(t, 405, projReq(p, http.MethodDelete, teamProjects, "", "").Code)
}

func TestListProjectsEmptyIsArray(t *testing.T) {
	p, api := apiPlugin(t)
	p.store = &fakeStore{}
	member(api, true)
	w := projReq(p, http.MethodGet, teamProjects, "u1", "")
	require.Equal(t, 200, w.Code)
	assert.JSONEq(t, `[]`, w.Body.String())
}

func TestGetProject(t *testing.T) {
	path := "/api/v1/projects/" + projID
	t.Run("ok", func(t *testing.T) {
		p, api := apiPlugin(t)
		p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
		member(api, true)
		w := projReq(p, http.MethodGet, path, "u1", "")
		require.Equal(t, 200, w.Code)
		assert.Contains(t, w.Body.String(), `"statuses"`)
	})
	t.Run("missing is 404", func(t *testing.T) {
		p, _ := apiPlugin(t)
		p.store = &fakeStore{getErr: store.ErrNotFound}
		assert.Equal(t, 404, projReq(p, http.MethodGet, path, "u1", "").Code)
	})
	t.Run("non-member is 403", func(t *testing.T) {
		p, api := apiPlugin(t)
		p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
		member(api, false)
		assert.Equal(t, 403, projReq(p, http.MethodGet, path, "u1", "").Code)
	})
	t.Run("post is 405 before auth", func(t *testing.T) {
		p, _ := apiPlugin(t)
		assert.Equal(t, 405, projReq(p, http.MethodPost, path, "", "").Code)
	})
}

func TestNoStore503(t *testing.T) {
	p, _ := apiPlugin(t)
	assert.Equal(t, 503, projReq(p, http.MethodGet, teamProjects, "u1", "").Code)
	assert.Equal(t, 503, projReq(p, http.MethodGet, "/api/v1/projects/"+projID, "u1", "").Code)
}
