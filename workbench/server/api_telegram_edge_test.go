package main

import (
	"encoding/json"
	"net/http"
	"net/url"
	"regexp"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

func taeUser(u string) map[string]string { return map[string]string{"Mattermost-User-ID": u} }

func taeLink(t *testing.T, p *Plugin) (string, *url.URL) {
	t.Helper()
	w := tgeReq(p, http.MethodPost, "/api/v1/telegram/link", nil, taeUser("user1"))
	require.Equal(t, http.StatusCreated, w.Code)
	tgeNoLeak(t, w.Body.String())
	var out map[string]string
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &out))
	require.Len(t, out, 1, "only url in the body")
	u, err := url.Parse(out["url"])
	require.NoError(t, err)
	return out["url"], u
}

func TestTelegramAPIEdgeLinkURLShape(t *testing.T) {
	p, _, kv := tgeKVPlugin(t, nil)
	p.tg.Store(&telegramState{client: newTGClient("", tgeToken), username: "wb_bot"})
	raw, u := taeLink(t, p)
	assert.Equal(t, "https", u.Scheme)
	assert.Equal(t, "t.me", u.Host)
	assert.Equal(t, "/wb_bot", u.Path)
	q := u.Query()
	require.Len(t, q, 1, raw)
	require.Len(t, q["start"], 1, raw)
	code := q.Get("start")
	assert.Regexp(t, regexp.MustCompile(`^[a-z0-9]{26}$`), code)
	assert.Equal(t, "https://t.me/wb_bot?start="+code, raw)

	snap := kv.snapshot()
	assert.Equal(t, map[string]string{tgCodeKey(code): "user1"}, snap, "exactly one KV write: the code for this user")
	kv.mu.Lock()
	assert.EqualValues(t, 600, kv.exp[tgCodeKey(code)])
	kv.mu.Unlock()
}

func TestTelegramAPIEdgeTwoLinksDifferentCodes(t *testing.T) {
	p, _, kv := tgeKVPlugin(t, nil)
	p.tg.Store(&telegramState{client: newTGClient("", tgeToken), username: "wb_bot"})
	_, u1 := taeLink(t, p)
	_, u2 := taeLink(t, p)
	c1, c2 := u1.Query().Get("start"), u2.Query().Get("start")
	assert.NotEqual(t, c1, c2)
	assert.Equal(t, map[string]string{tgCodeKey(c1): "user1", tgCodeKey(c2): "user1"}, kv.snapshot())
}

func TestTelegramAPIEdgeDisabledLinkNoKV(t *testing.T) {
	p, api := apiPlugin(t)
	w := tgeReq(p, http.MethodPost, "/api/v1/telegram/link", nil, taeUser("user1"))
	assert.Equal(t, http.StatusServiceUnavailable, w.Code)
	assert.JSONEq(t, `{"error":"telegram is not configured"}`, w.Body.String())
	api.AssertNotCalled(t, "KVSetWithExpiry", mock.Anything, mock.Anything, mock.Anything)
	api.AssertNotCalled(t, "KVSet", mock.Anything, mock.Anything)
}

func TestTelegramAPIEdgeUnauthorizedBeforeKV(t *testing.T) {
	routes := [][2]string{{http.MethodGet, "/api/v1/telegram"}, {http.MethodPost, "/api/v1/telegram/link"}, {http.MethodDelete, "/api/v1/telegram"}}
	for _, enabled := range []bool{true, false} {
		for _, rt := range routes {
			for _, hdr := range []map[string]string{nil, taeUser(""), taeUser("   "), taeUser("\t")} {
				p, _, kv := tgeKVPlugin(t, map[string]string{tgChatKey(""): "1"})
				if enabled {
					p.tg.Store(&telegramState{client: newTGClient("", tgeToken), username: "wb_bot"})
				}
				w := tgeReq(p, rt[0], rt[1], nil, hdr)
				assert.Equal(t, http.StatusUnauthorized, w.Code, "%s %s %v", rt[0], rt[1], hdr)
				assert.Zero(t, kv.ops.Load(), "KV touched before auth: %s %s", rt[0], rt[1])
				tgeNoLeak(t, w.Body.String())
			}
		}
	}
}

func TestTelegramAPIEdgeWrongMethodsAndPaths(t *testing.T) {
	wrong := [][2]string{
		{http.MethodPost, "/api/v1/telegram"}, {http.MethodPut, "/api/v1/telegram"}, {http.MethodPatch, "/api/v1/telegram"}, {http.MethodHead, "/api/v1/telegram"},
		{http.MethodGet, "/api/v1/telegram/link"}, {http.MethodPut, "/api/v1/telegram/link"}, {http.MethodPatch, "/api/v1/telegram/link"}, {http.MethodDelete, "/api/v1/telegram/link"},
	}
	for _, rt := range wrong {
		for _, user := range []string{"user1", ""} {
			p, _, kv := tgeKVPlugin(t, nil)
			p.tg.Store(&telegramState{client: newTGClient("", tgeToken), username: "wb_bot"})
			w := tgeReq(p, rt[0], rt[1], nil, taeUser(user))
			assert.Equal(t, http.StatusMethodNotAllowed, w.Code, "%s %s user=%q", rt[0], rt[1], user)
			assert.Zero(t, kv.ops.Load())
		}
	}
	for _, path := range []string{"/api/v1/telegram/", "/api/v1/telegram/link/", "/api/v1/Telegram", "/telegram", "/telegram/link", "/api/v1/telegram/status"} {
		p, _, kv := tgeKVPlugin(t, nil)
		p.tg.Store(&telegramState{client: newTGClient("", tgeToken), username: "wb_bot"})
		w := tgeReq(p, http.MethodGet, path, nil, taeUser("user1"))
		assert.Equal(t, http.StatusNotFound, w.Code, path)
		assert.Zero(t, kv.ops.Load())
	}
}

func TestTelegramAPIEdgeNoSecretsInBodies(t *testing.T) {
	t.Run("status linked never shows chat id or token", func(t *testing.T) {
		p, _, _ := tgeKVPlugin(t, map[string]string{tgChatKey("user1"): "-1009876543210", tgUserKey(-1009876543210): "user1"})
		p.tg.Store(&telegramState{client: newTGClient("", tgeToken), username: "wb_bot"})
		w := tgeReq(p, http.MethodGet, "/api/v1/telegram", nil, taeUser("user1"))
		assert.JSONEq(t, `{"enabled":true,"connected":true}`, w.Body.String())
		assert.NotContains(t, w.Body.String(), "9876543210")
		tgeNoLeak(t, w.Body.String())
	})
	t.Run("link kv error hides detail", func(t *testing.T) {
		p, api := apiPlugin(t)
		p.tg.Store(&telegramState{client: newTGClient("", tgeToken), username: "wb_bot"})
		logs := tgeLogs(api)
		api.On("KVSetWithExpiry", mock.Anything, mock.Anything, int64(600)).Return(model.NewAppError("KVSetWithExpiry", "x", nil, "db-detail-xyz", http.StatusInternalServerError))
		w := tgeReq(p, http.MethodPost, "/api/v1/telegram/link", nil, taeUser("user1"))
		assert.Equal(t, http.StatusInternalServerError, w.Code)
		assert.NotContains(t, w.Body.String(), "db-detail-xyz")
		assert.NotContains(t, w.Body.String(), "t.me")
		tgeNoLeak(t, w.Body.String())
		for _, l := range logs() {
			tgeNoLeak(t, l)
		}
	})
	t.Run("unlink kv error hides detail", func(t *testing.T) {
		p, api := apiPlugin(t)
		tgeLogs(api)
		api.On("KVGet", tgChatKey("user1")).Return([]byte("555"), nil)
		api.On("KVDelete", tgUserKey(555)).Return(nil)
		api.On("KVDelete", tgChatKey("user1")).Return(model.NewAppError("KVDelete", "x", nil, "db-detail-xyz", http.StatusInternalServerError))
		w := tgeReq(p, http.MethodDelete, "/api/v1/telegram", nil, taeUser("user1"))
		assert.Equal(t, http.StatusInternalServerError, w.Code)
		assert.JSONEq(t, `{"error":"internal error"}`, w.Body.String())
		assert.NotContains(t, w.Body.String(), "555")
	})
}

func TestTelegramAPIEdgeStatusBadKV(t *testing.T) {
	for name, ret := range map[string][2]any{
		"kv error":      {nil, model.NewAppError("KVGet", "x", nil, "", 500)},
		"corrupt value": {[]byte("abc"), nil},
		"empty value":   {[]byte{}, nil},
	} {
		p, api := apiPlugin(t)
		p.tg.Store(&telegramState{client: newTGClient("", tgeToken), username: "wb_bot"})
		api.On("KVGet", tgChatKey("user1")).Return(ret[0], ret[1])
		w := tgeReq(p, http.MethodGet, "/api/v1/telegram", nil, taeUser("user1"))
		assert.Equal(t, http.StatusOK, w.Code, name)
		assert.JSONEq(t, `{"enabled":true,"connected":false}`, w.Body.String(), name)
	}
}

func TestTelegramAPIEdgeUnlinkIdempotentAndScoped(t *testing.T) {
	seed := map[string]string{tgChatKey("user1"): "555", tgUserKey(555): "user1", tgChatKey("user2"): "666", tgUserKey(666): "user2"}
	p, _, kv := tgeKVPlugin(t, seed)
	// Disabled: unlinking still works (removes the user's chat id).
	for i := 0; i < 2; i++ {
		w := tgeReq(p, http.MethodDelete, "/api/v1/telegram", nil, taeUser("user1"))
		assert.Equal(t, http.StatusNoContent, w.Code, i)
		assert.Empty(t, w.Body.String())
	}
	assert.Equal(t, map[string]string{tgChatKey("user2"): "666", tgUserKey(666): "user2"}, kv.snapshot(), "only the caller's pair is removed")
	w := tgeReq(p, http.MethodGet, "/api/v1/telegram", nil, taeUser("user1"))
	assert.JSONEq(t, `{"enabled":false,"connected":false}`, w.Body.String())
}
