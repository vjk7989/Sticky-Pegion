package main

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const sprintsPath = "/api/v1/projects/" + projID + "/sprints"

type fakeSprints struct {
	sprintStore // the check's methods are not used by the routes
	writes      []string
	writeErr    error
	readErr     error
}

func (f *fakeSprints) GetSprints(context.Context, string) (*store.Sprints, error) {
	return &store.Sprints{Items: []*store.Sprint{}}, f.readErr
}
func (f *fakeSprints) EnableSprints(_ context.Context, _, userID string, weeks int, firstDay, timezone string, _ int64) error {
	f.writes = append(f.writes, fmtArgs("on", userID, weeks, firstDay, timezone))
	return f.writeErr
}
func (f *fakeSprints) SetSprintLength(_ context.Context, _ string, weeks int, _ int64) error {
	f.writes = append(f.writes, fmtArgs("length", weeks))
	return f.writeErr
}
func (f *fakeSprints) DisableSprints(context.Context, string, int64) error {
	f.writes = append(f.writes, "off")
	return f.writeErr
}

func fmtArgs(a ...any) string { return fmt.Sprintln(a...) }

func sprintPlugin(t *testing.T, isMember, isAdmin bool) (*Plugin, *fakeSprints, *plugintest.API) {
	p, api := apiPlugin(t)
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	f := &fakeSprints{}
	p.sprints = f
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(isMember).Maybe()
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionManageTeam).Return(isAdmin).Maybe()
	return p, f, api
}

func expectSprintsChanged(api *plugintest.API) {
	api.On("PublishWebSocketEvent", "sprints_changed", map[string]any{"project_id": projID},
		mock.MatchedBy(func(b *model.WebsocketBroadcast) bool { return b.TeamId == teamID })).Return().Once()
}

var sprintWrites = []struct {
	method, body, call string
	code               int
}{
	{"POST", `{"length_weeks":2,"first_day":"2026-01-05","timezone":"UTC"}`, fmtArgs("on", "u1", 2, "2026-01-05", "UTC"), 201},
	{"PATCH", `{"length_weeks":3}`, fmtArgs("length", 3), 200},
	{"DELETE", "", "off", 204},
}

func TestSprintRoutes(t *testing.T) {
	for _, c := range sprintWrites {
		p, f, api := sprintPlugin(t, true, true)
		expectSprintsChanged(api)
		w := projReq(p, c.method, sprintsPath, "u1", c.body)
		require.Equal(t, c.code, w.Code, w.Body.String())
		assert.Equal(t, []string{c.call}, f.writes)
		if c.code != 204 {
			assert.JSONEq(t, `{"settings":null,"items":[]}`, w.Body.String())
		}
	}
}

func TestSprintRouteReadFailureStillSendsEvent(t *testing.T) {
	for _, c := range sprintWrites[:2] {
		p, f, api := sprintPlugin(t, true, true)
		f.readErr = errors.New("boom")
		expectSprintsChanged(api)
		api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return()
		assert.Equal(t, 500, projReq(p, c.method, sprintsPath, "u1", c.body).Code, c.method)
	}
}

func TestSprintRouteRefusals(t *testing.T) {
	for _, c := range sprintWrites {
		// No event is expected: the mock fails the test on one.
		for _, who := range []struct{ member, admin bool }{{false, true}, {true, false}} {
			p, f, _ := sprintPlugin(t, who.member, who.admin)
			assert.Equal(t, 403, projReq(p, c.method, sprintsPath, "u1", c.body).Code, c.method)
			assert.Empty(t, f.writes)
		}
		p, f, _ := sprintPlugin(t, true, true)
		f.writeErr = store.ErrConflict
		assert.Equal(t, 409, projReq(p, c.method, sprintsPath, "u1", c.body).Code, c.method)
		p.sprints = nil
		assert.Equal(t, 503, projReq(p, c.method, sprintsPath, "u1", c.body).Code, c.method)
	}
}

func TestSprintRouteStrictBodies(t *testing.T) {
	p, f, _ := sprintPlugin(t, true, true)
	for _, method := range []string{"POST", "PATCH"} {
		for _, body := range []string{``, `{`, `{"length_weeks":1,"x":1}`, `{"length_weeks":1}{}`} {
			assert.Equal(t, 400, projReq(p, method, sprintsPath, "u1", body).Code, method+body)
		}
	}
	assert.Equal(t, 400, projReq(p, "PATCH", sprintsPath, "u1", `null`).Code)
	assert.Empty(t, f.writes)
}

func TestGetProjectSprints(t *testing.T) {
	p, f, api := sprintPlugin(t, true, false)
	path := "/api/v1/projects/" + projID

	w := projReq(p, "GET", path, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Contains(t, w.Body.String(), `"sprints":{"settings":null,"items":[]}`)

	f.readErr = errors.New("boom")
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return()
	assert.Equal(t, 500, projReq(p, "GET", path, "u1", "").Code)

	p.sprints = nil
	w = projReq(p, "GET", path, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.NotContains(t, w.Body.String(), `"sprints"`)
}
