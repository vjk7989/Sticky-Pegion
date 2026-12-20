package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
)

type whEnv struct {
	p    *Plugin
	api  *plugintest.API
	mu   sync.Mutex
	sent []string
}

func (e *whEnv) texts() []string {
	e.mu.Lock()
	defer e.mu.Unlock()
	return append([]string(nil), e.sent...)
}

// whSetup returns a plugin whose bot talks to a fake Bot API answering sendStatus.
func whSetup(t *testing.T, sendStatus int) *whEnv {
	e := &whEnv{}
	e.p, e.api = apiPlugin(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			Text string `json:"text"`
		}
		_ = json.NewDecoder(r.Body).Decode(&b)
		e.mu.Lock()
		e.sent = append(e.sent, b.Text)
		e.mu.Unlock()
		w.WriteHeader(sendStatus)
		_, _ = io.WriteString(w, `{"ok":true,"result":{}}`)
	}))
	t.Cleanup(srv.Close)
	e.p.tg.Store(&telegramState{client: newTGClient(srv.URL, "SECRET123"), username: "wb_bot"})
	return e
}

func whUpdate(chatType, text string) string {
	b, _ := json.Marshal(map[string]any{"update_id": 1, "extra": map[string]any{"x": 1}, "message": map[string]any{"text": text, "chat": map[string]any{"id": 555, "type": chatType, "title": "t"}}})
	return string(b)
}

func whPost(p *Plugin, secret, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/webhooks/telegram", strings.NewReader(body))
	if secret != "" {
		req.Header.Set("X-Telegram-Bot-Api-Secret-Token", secret)
	}
	w := httptest.NewRecorder()
	p.ServeHTTP(nil, w, req)
	return w
}

func whSecret() string { return webhookSecret("SECRET123") }

func TestTelegramWebhookAuth(t *testing.T) {
	for _, secret := range []string{"", "wrong", whSecret() + "x"} {
		e := whSetup(t, 200)
		w := whPost(e.p, secret, whUpdate("private", "/start abc"))
		assert.Equal(t, http.StatusUnauthorized, w.Code, "%q", secret)
		assert.Empty(t, e.texts())
	}
	// Empty header value explicitly set.
	e := whSetup(t, 200)
	req := httptest.NewRequest(http.MethodPost, "/webhooks/telegram", strings.NewReader("{}"))
	req.Header.Set("X-Telegram-Bot-Api-Secret-Token", "")
	w := httptest.NewRecorder()
	e.p.ServeHTTP(nil, w, req)
	assert.Equal(t, http.StatusUnauthorized, w.Code)
}

func TestTelegramWebhookDisabledAndMethod(t *testing.T) {
	p, _ := apiPlugin(t)
	assert.Equal(t, http.StatusServiceUnavailable, whPost(p, whSecret(), "{}").Code)

	e := whSetup(t, 200)
	req := httptest.NewRequest(http.MethodGet, "/webhooks/telegram", nil)
	w := httptest.NewRecorder()
	e.p.ServeHTTP(nil, w, req)
	assert.Equal(t, http.StatusMethodNotAllowed, w.Code)
}

func TestTelegramWebhookStartLinksOnce(t *testing.T) {
	e := whSetup(t, 200)
	e.api.On("KVGet", tgCodeKey("code1")).Return([]byte("user1"), nil).Once()
	e.api.On("KVCompareAndDelete", tgCodeKey("code1"), []byte("user1")).Return(true, nil).Once()
	e.api.On("KVGet", tgChatKey("user1")).Return(nil, nil)
	e.api.On("KVGet", tgUserKey(555)).Return(nil, nil)
	e.api.On("KVSet", tgChatKey("user1"), []byte("555")).Return(nil).Once()
	e.api.On("KVSet", tgUserKey(555), []byte("user1")).Return(nil).Once()
	w := whPost(e.p, whSecret(), whUpdate("private", "/start code1"))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, []string{"Connected to Sticky Pigeon."}, e.texts())

	// Replay: the code is gone, so no link change.
	e.api.On("KVGet", tgCodeKey("code1")).Return(nil, nil).Once()
	w = whPost(e.p, whSecret(), whUpdate("private", "/start code1"))
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, tgExpiredReply, e.texts()[1])
}

func TestTelegramWebhookExpiredCases(t *testing.T) {
	t.Run("compare and delete false", func(t *testing.T) {
		e := whSetup(t, 200)
		e.api.On("KVGet", tgCodeKey("c")).Return([]byte("user1"), nil)
		e.api.On("KVCompareAndDelete", tgCodeKey("c"), []byte("user1")).Return(false, nil)
		assert.Equal(t, http.StatusOK, whPost(e.p, whSecret(), whUpdate("private", "/start c")).Code)
		assert.Equal(t, []string{tgExpiredReply}, e.texts())
	})
	t.Run("unknown code", func(t *testing.T) {
		e := whSetup(t, 200)
		e.api.On("KVGet", tgCodeKey("nope")).Return(nil, nil)
		whPost(e.p, whSecret(), whUpdate("private", "/start nope"))
		assert.Equal(t, []string{tgExpiredReply}, e.texts())
	})
	t.Run("code-less start", func(t *testing.T) {
		e := whSetup(t, 200)
		whPost(e.p, whSecret(), whUpdate("private", "/start"))
		assert.Equal(t, []string{tgExpiredReply}, e.texts())
	})
}

func TestTelegramWebhookStartWithBotSuffix(t *testing.T) {
	e := whSetup(t, 200)
	e.api.On("KVGet", tgCodeKey("c2")).Return([]byte("user2"), nil)
	e.api.On("KVCompareAndDelete", tgCodeKey("c2"), []byte("user2")).Return(true, nil)
	e.api.On("KVGet", tgChatKey("user2")).Return(nil, nil)
	e.api.On("KVGet", tgUserKey(555)).Return(nil, nil)
	e.api.On("KVSet", mock.Anything, mock.Anything).Return(nil)
	whPost(e.p, whSecret(), whUpdate("private", "/start@MyBot c2"))
	assert.Equal(t, []string{"Connected to Sticky Pigeon."}, e.texts())
}

func TestTelegramWebhookNonPrivateIgnored(t *testing.T) {
	for _, ct := range []string{"group", "supergroup", "channel"} {
		e := whSetup(t, 200)
		w := whPost(e.p, whSecret(), whUpdate(ct, "/start c"))
		assert.Equal(t, http.StatusOK, w.Code, ct)
		assert.Empty(t, e.texts(), ct)
	}
}

func TestTelegramWebhookStop(t *testing.T) {
	e := whSetup(t, 200)
	e.api.On("KVGet", tgUserKey(555)).Return([]byte("user1"), nil)
	e.api.On("KVGet", tgChatKey("user1")).Return([]byte("555"), nil)
	e.api.On("KVDelete", tgUserKey(555)).Return(nil)
	e.api.On("KVDelete", tgChatKey("user1")).Return(nil)
	assert.Equal(t, http.StatusOK, whPost(e.p, whSecret(), whUpdate("private", "/stop")).Code)
	assert.Equal(t, []string{"Disconnected."}, e.texts())
}

func TestTelegramWebhookOtherTextIgnored(t *testing.T) {
	e := whSetup(t, 200)
	assert.Equal(t, http.StatusOK, whPost(e.p, whSecret(), whUpdate("private", "hello")).Code)
	assert.Equal(t, http.StatusOK, whPost(e.p, whSecret(), `{"update_id":2}`).Code)
	assert.Empty(t, e.texts())
}

func TestTelegramWebhookBodyLimits(t *testing.T) {
	e := whSetup(t, 200)
	big := `{"pad":"` + strings.Repeat("a", 64<<10) + `"}`
	assert.Equal(t, http.StatusRequestEntityTooLarge, whPost(e.p, whSecret(), big).Code)
	assert.Equal(t, http.StatusBadRequest, whPost(e.p, whSecret(), "{not json").Code)
	assert.Equal(t, http.StatusBadRequest, whPost(e.p, whSecret(), "").Code)
}

func TestTelegramWebhookSendFailureStill200(t *testing.T) {
	e := whSetup(t, 500)
	e.api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return()
	w := whPost(e.p, whSecret(), whUpdate("private", "/start"))
	assert.Equal(t, http.StatusOK, w.Code)
	assert.NotContains(t, w.Body.String(), "SECRET123")
}
