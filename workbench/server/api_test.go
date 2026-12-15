package main

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
)

const teamID = "abcdefghijklmnopqrstuvwxyz"

func apiPlugin(t *testing.T) (*Plugin, *plugintest.API) {
	api := &plugintest.API{}
	t.Cleanup(func() { api.AssertExpectations(t) })
	p := &Plugin{}
	p.SetAPI(api)
	return p, api
}

func apiServe(p *Plugin, path, user string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, path, nil)
	req.Header.Set("Mattermost-User-ID", user)
	w := httptest.NewRecorder()
	p.ServeHTTP(nil, w, req)
	return w
}

func TestAPIRequireUser(t *testing.T) {
	for _, user := range []string{"", "   ", "\t "} {
		p, _ := apiPlugin(t)
		w := apiServe(p, "/api/v1/teams/"+teamID+"/access", user)
		assert.Equal(t, http.StatusUnauthorized, w.Code, "%q", user)
		assert.JSONEq(t, `{"error":"unauthorized"}`, w.Body.String())
	}
}

func TestAccess(t *testing.T) {
	t.Run("member is 200", func(t *testing.T) {
		p, api := apiPlugin(t)
		api.On("HasPermissionToTeam", "user1", teamID, model.PermissionViewTeam).Return(true)
		w := apiServe(p, "/api/v1/teams/"+teamID+"/access", "user1")
		require.Equal(t, http.StatusOK, w.Code)
		assert.JSONEq(t, `{"ok":true}`, w.Body.String())
	})
	t.Run("non-member is 403", func(t *testing.T) {
		p, api := apiPlugin(t)
		api.On("HasPermissionToTeam", "user1", teamID, model.PermissionViewTeam).Return(false)
		w := apiServe(p, "/api/v1/teams/"+teamID+"/access", "user1")
		require.Equal(t, http.StatusForbidden, w.Code)
		assert.JSONEq(t, `{"error":"forbidden"}`, w.Body.String())
	})
	t.Run("invalid team id is 400 without permission lookup", func(t *testing.T) {
		p, _ := apiPlugin(t)
		w := apiServe(p, "/api/v1/teams/short/access", "user1")
		require.Equal(t, http.StatusBadRequest, w.Code)
		assert.JSONEq(t, `{"error":"invalid team id"}`, w.Body.String())
	})
}

func TestWriteError(t *testing.T) {
	w := httptest.NewRecorder()
	writeError(w, http.StatusTeapot, "short and stout")
	assert.Equal(t, http.StatusTeapot, w.Code)
	assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
	assert.JSONEq(t, `{"error":"short and stout"}`, w.Body.String())
}

func TestPublishToTeam(t *testing.T) {
	p, api := apiPlugin(t)
	payload := map[string]any{"id": "x"}
	api.On("PublishWebSocketEvent", "task_updated", payload, mock.MatchedBy(func(b *model.WebsocketBroadcast) bool {
		return b.TeamId == teamID && b.UserId == "" && b.ChannelId == ""
	})).Return()
	p.publishToTeam("task_updated", teamID, payload)
}
