package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
)

func tgAPIServe(p *Plugin, method, path, user string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, nil)
	req.Header.Set("Mattermost-User-ID", user)
	w := httptest.NewRecorder()
	p.ServeHTTP(nil, w, req)
	return w
}

func tgAPIPlugin(t *testing.T, enabled bool) (*Plugin, *plugintest.API) {
	p, api := apiPlugin(t)
	if enabled {
		p.tg.Store(&telegramState{client: newTGClient("", "SECRET123"), username: "wb_bot"})
	}
	return p, api
}

func TestTelegramAPIStatus(t *testing.T) {
	t.Run("disabled", func(t *testing.T) {
		p, api := tgAPIPlugin(t, false)
		api.On("KVGet", tgChatKey("user1")).Return(nil, nil)
		w := tgAPIServe(p, http.MethodGet, "/api/v1/telegram", "user1")
		require.Equal(t, http.StatusOK, w.Code)
		assert.JSONEq(t, `{"enabled":false,"connected":false}`, w.Body.String())
	})
	t.Run("enabled and linked", func(t *testing.T) {
		p, api := tgAPIPlugin(t, true)
		api.On("KVGet", tgChatKey("user1")).Return([]byte("987654321"), nil)
		w := tgAPIServe(p, http.MethodGet, "/api/v1/telegram", "user1")
		require.Equal(t, http.StatusOK, w.Code)
		assert.JSONEq(t, `{"enabled":true,"connected":true}`, w.Body.String())
		assert.NotContains(t, w.Body.String(), "SECRET123")
		assert.NotContains(t, w.Body.String(), "987654321")
	})
	t.Run("enabled not linked", func(t *testing.T) {
		p, api := tgAPIPlugin(t, true)
		api.On("KVGet", tgChatKey("user1")).Return(nil, nil)
		w := tgAPIServe(p, http.MethodGet, "/api/v1/telegram", "user1")
		assert.JSONEq(t, `{"enabled":true,"connected":false}`, w.Body.String())
	})
}

func TestTelegramAPILink(t *testing.T) {
	t.Run("stores the code with expiry and returns the url", func(t *testing.T) {
		p, api := tgAPIPlugin(t, true)
		var code string
		api.On("KVSetWithExpiry", mock.MatchedBy(func(k string) bool {
			code = strings.TrimPrefix(k, "tgcode_")
			return strings.HasPrefix(k, "tgcode_") && len(code) == 26
		}), []byte("user1"), int64(600)).Return(nil)
		w := tgAPIServe(p, http.MethodPost, "/api/v1/telegram/link", "user1")
		require.Equal(t, http.StatusCreated, w.Code)
		assert.JSONEq(t, `{"url":"https://t.me/wb_bot?start=`+code+`"}`, w.Body.String())
		assert.NotContains(t, w.Body.String(), "SECRET123")
	})
	t.Run("disabled is 503 with no KV write", func(t *testing.T) {
		p, _ := tgAPIPlugin(t, false)
		w := tgAPIServe(p, http.MethodPost, "/api/v1/telegram/link", "user1")
		require.Equal(t, http.StatusServiceUnavailable, w.Code)
		assert.JSONEq(t, `{"error":"telegram is not configured"}`, w.Body.String())
	})
	t.Run("kv error is 500", func(t *testing.T) {
		p, api := tgAPIPlugin(t, true)
		api.On("KVSetWithExpiry", mock.Anything, mock.Anything, int64(600)).Return(model.NewAppError("KVSetWithExpiry", "x", nil, "SECRET123", http.StatusInternalServerError))
		api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return()
		w := tgAPIServe(p, http.MethodPost, "/api/v1/telegram/link", "user1")
		require.Equal(t, http.StatusInternalServerError, w.Code)
		assert.JSONEq(t, `{"error":"internal error"}`, w.Body.String())
	})
}

func TestTelegramAPIUnlink(t *testing.T) {
	t.Run("linked", func(t *testing.T) {
		p, api := tgAPIPlugin(t, true)
		api.On("KVGet", tgChatKey("user1")).Return([]byte("987654321"), nil)
		api.On("KVDelete", tgUserKey(987654321)).Return(nil)
		api.On("KVDelete", tgChatKey("user1")).Return(nil)
		w := tgAPIServe(p, http.MethodDelete, "/api/v1/telegram", "user1")
		assert.Equal(t, http.StatusNoContent, w.Code)
		assert.Empty(t, w.Body.String())
	})
	t.Run("not linked", func(t *testing.T) {
		p, api := tgAPIPlugin(t, false)
		api.On("KVGet", tgChatKey("user1")).Return(nil, nil)
		w := tgAPIServe(p, http.MethodDelete, "/api/v1/telegram", "user1")
		assert.Equal(t, http.StatusNoContent, w.Code)
		assert.Empty(t, w.Body.String())
	})
	t.Run("kv error is 500", func(t *testing.T) {
		p, api := tgAPIPlugin(t, true)
		api.On("KVGet", tgChatKey("user1")).Return([]byte("987654321"), nil)
		api.On("KVDelete", tgUserKey(987654321)).Return(model.NewAppError("KVDelete", "x", nil, "", http.StatusInternalServerError))
		api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return()
		w := tgAPIServe(p, http.MethodDelete, "/api/v1/telegram", "user1")
		assert.Equal(t, http.StatusInternalServerError, w.Code)
	})
}

func TestTelegramAPIGuards(t *testing.T) {
	routes := [][2]string{{http.MethodGet, "/api/v1/telegram"}, {http.MethodPost, "/api/v1/telegram/link"}, {http.MethodDelete, "/api/v1/telegram"}}
	for _, rt := range routes {
		p, _ := tgAPIPlugin(t, true)
		w := tgAPIServe(p, rt[0], rt[1], "")
		assert.Equal(t, http.StatusUnauthorized, w.Code, "%s %s", rt[0], rt[1])
	}
	wrong := [][2]string{{http.MethodPost, "/api/v1/telegram"}, {http.MethodPut, "/api/v1/telegram"}, {http.MethodGet, "/api/v1/telegram/link"}, {http.MethodDelete, "/api/v1/telegram/link"}}
	for _, rt := range wrong {
		p, _ := tgAPIPlugin(t, true)
		w := tgAPIServe(p, rt[0], rt[1], "user1")
		assert.Equal(t, http.StatusMethodNotAllowed, w.Code, "%s %s", rt[0], rt[1])
	}
}
