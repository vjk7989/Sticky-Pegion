package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
)

const tgeToken = "SECRET123"

// tgeBot is a fake Bot API that records every request.
type tgeBot struct {
	srv    *httptest.Server
	status atomic.Int32
	n      atomic.Int32
	mu     sync.Mutex
	paths  []string
	bodies []map[string]any
}

// tgeNewBot answers status; when hold is non-nil each request waits for it to close.
func tgeNewBot(t *testing.T, status int, hold chan struct{}) *tgeBot {
	t.Helper()
	b := &tgeBot{}
	b.status.Store(int32(status))
	b.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		b.mu.Lock()
		b.paths = append(b.paths, r.URL.Path)
		b.bodies = append(b.bodies, body)
		b.mu.Unlock()
		b.n.Add(1)
		if hold != nil {
			select {
			case <-hold:
			case <-r.Context().Done():
			}
		}
		w.WriteHeader(int(b.status.Load()))
		_, _ = io.WriteString(w, `{"ok":true,"result":{}}`)
	}))
	t.Cleanup(b.srv.Close)
	return b
}

func (b *tgeBot) state() *telegramState {
	return &telegramState{client: newTGClient(b.srv.URL, tgeToken), username: "wb_bot"}
}

func (b *tgeBot) texts() []string {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := []string{}
	for _, m := range b.bodies {
		s, _ := m["text"].(string)
		out = append(out, s)
	}
	return out
}

func (b *tgeBot) body(i int) map[string]any {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.bodies[i]
}

// tgeLogs records every LogError call (any arity) as one string.
func tgeLogs(api *plugintest.API) func() []string {
	var mu sync.Mutex
	var out []string
	rec := func(a mock.Arguments) {
		parts := make([]string, 0, len(a))
		for _, x := range a {
			parts = append(parts, fmt.Sprint(x))
		}
		mu.Lock()
		out = append(out, strings.Join(parts, " "))
		mu.Unlock()
	}
	for n := 1; n <= 9; n++ {
		args := make([]any, n)
		for i := range args {
			args[i] = mock.Anything
		}
		api.On("LogError", args...).Run(rec).Return().Maybe()
	}
	return func() []string {
		mu.Lock()
		defer mu.Unlock()
		return append([]string(nil), out...)
	}
}

// tgeKV is an in-memory plugin KV store with an atomic compare-and-delete.
type tgeKV struct {
	mu   sync.Mutex
	m    map[string]string
	exp  map[string]int64
	ops  atomic.Int32
	gate func(key string)
}

func (kv *tgeKV) snapshot() map[string]string {
	kv.mu.Lock()
	defer kv.mu.Unlock()
	out := make(map[string]string, len(kv.m))
	for k, v := range kv.m {
		out[k] = v
	}
	return out
}

func (kv *tgeKV) del(k string) {
	kv.mu.Lock()
	defer kv.mu.Unlock()
	delete(kv.m, k)
}

func tgeKVPlugin(t *testing.T, seed map[string]string) (*Plugin, *plugintest.API, *tgeKV) {
	t.Helper()
	p, api := apiPlugin(t)
	kv := &tgeKV{m: map[string]string{}, exp: map[string]int64{}}
	for k, v := range seed {
		kv.m[k] = v
	}
	api.On("KVGet", mock.Anything).Return(func(k string) ([]byte, *model.AppError) {
		kv.ops.Add(1)
		if kv.gate != nil {
			kv.gate(k)
		}
		kv.mu.Lock()
		defer kv.mu.Unlock()
		v, ok := kv.m[k]
		if !ok {
			return nil, nil
		}
		return []byte(v), nil
	}).Maybe()
	api.On("KVSet", mock.Anything, mock.Anything).Return(func(k string, v []byte) *model.AppError {
		kv.ops.Add(1)
		kv.mu.Lock()
		defer kv.mu.Unlock()
		kv.m[k] = string(v)
		return nil
	}).Maybe()
	api.On("KVSetWithExpiry", mock.Anything, mock.Anything, mock.Anything).Return(func(k string, v []byte, e int64) *model.AppError {
		kv.ops.Add(1)
		kv.mu.Lock()
		defer kv.mu.Unlock()
		kv.m[k] = string(v)
		kv.exp[k] = e
		return nil
	}).Maybe()
	api.On("KVDelete", mock.Anything).Return(func(k string) *model.AppError {
		kv.ops.Add(1)
		kv.mu.Lock()
		defer kv.mu.Unlock()
		delete(kv.m, k)
		return nil
	}).Maybe()
	api.On("KVCompareAndDelete", mock.Anything, mock.Anything).Return(func(k string, old []byte) (bool, *model.AppError) {
		kv.ops.Add(1)
		kv.mu.Lock()
		defer kv.mu.Unlock()
		v, ok := kv.m[k]
		if !ok || v != string(old) {
			return false, nil
		}
		delete(kv.m, k)
		return true, nil
	}).Maybe()
	return p, api, kv
}

type tgeWH struct {
	p    *Plugin
	api  *plugintest.API
	kv   *tgeKV
	bot  *tgeBot
	logs func() []string
}

func tgeWebhook(t *testing.T, sendStatus int, seed map[string]string) tgeWH {
	t.Helper()
	p, api, kv := tgeKVPlugin(t, seed)
	bot := tgeNewBot(t, sendStatus, nil)
	p.tg.Store(bot.state())
	return tgeWH{p, api, kv, bot, tgeLogs(api)}
}

func tgeUpdate(chatID int64, chatType, text string) string {
	b, _ := json.Marshal(map[string]any{"update_id": 9, "message": map[string]any{"message_id": 1, "text": text, "chat": map[string]any{"id": chatID, "type": chatType}}})
	return string(b)
}

func tgeReq(p *Plugin, method, path string, body io.Reader, hdr map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, body)
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	p.ServeHTTP(nil, w, req)
	return w
}

func tgeHook(p *Plugin, body string) *httptest.ResponseRecorder {
	return tgeReq(p, http.MethodPost, "/webhooks/telegram", strings.NewReader(body),
		map[string]string{"X-Telegram-Bot-Api-Secret-Token": webhookSecret(tgeToken)})
}

func tgeNoLeak(t *testing.T, s string) {
	t.Helper()
	assert.NotContains(t, s, tgeToken)
	assert.NotContains(t, s, webhookSecret(tgeToken))
}

// tgeBody records whether the handler read the request body.
type tgeBody struct {
	r    io.Reader
	read atomic.Bool
}

func (b *tgeBody) Read(p []byte) (int, error) {
	b.read.Store(true)
	return b.r.Read(p)
}

func TestTelegramWebhookEdgeRootRouteOnly(t *testing.T) {
	e := tgeWebhook(t, 200, nil)
	sec := map[string]string{"X-Telegram-Bot-Api-Secret-Token": webhookSecret(tgeToken)}

	w := tgeReq(e.p, http.MethodPost, "/webhooks/telegram", strings.NewReader("{}"), sec)
	assert.Equal(t, http.StatusOK, w.Code, "reachable with no Mattermost-User-ID header")

	for _, path := range []string{"/api/v1/webhooks/telegram", "/api/v1/telegram/webhook", "/webhooks/telegram/", "/webhooks/Telegram", "/webhooks"} {
		w := tgeReq(e.p, http.MethodPost, path, strings.NewReader(tgeUpdate(555, "private", "/stop")), sec)
		assert.Equal(t, http.StatusNotFound, w.Code, path)
		withUser := map[string]string{"X-Telegram-Bot-Api-Secret-Token": webhookSecret(tgeToken), "Mattermost-User-ID": "user1"}
		w = tgeReq(e.p, http.MethodPost, path, strings.NewReader(tgeUpdate(555, "private", "/stop")), withUser)
		assert.Equal(t, http.StatusNotFound, w.Code, "%s with user", path)
	}
	assert.Empty(t, e.bot.texts())
	assert.Zero(t, e.kv.ops.Load())
}

func TestTelegramWebhookEdgeDisabledBeforeSecret(t *testing.T) {
	cases := []map[string]string{
		nil,
		{"X-Telegram-Bot-Api-Secret-Token": "wrong"},
		{"X-Telegram-Bot-Api-Secret-Token": webhookSecret(tgeToken)},
	}
	for i, hdr := range cases {
		p, _, kv := tgeKVPlugin(t, nil)
		body := &tgeBody{r: strings.NewReader(tgeUpdate(555, "private", "/stop"))}
		w := tgeReq(p, http.MethodPost, "/webhooks/telegram", body, hdr)
		assert.Equal(t, http.StatusServiceUnavailable, w.Code, "case %d: disabled wins over the secret check", i)
		assert.JSONEq(t, `{"error":"telegram is not configured"}`, w.Body.String())
		assert.False(t, body.read.Load(), "case %d: body read while disabled", i)
		assert.Zero(t, kv.ops.Load())
	}
}

func TestTelegramWebhookEdgeMethods(t *testing.T) {
	for _, enabled := range []bool{true, false} {
		for _, m := range []string{http.MethodGet, http.MethodPut, http.MethodPatch, http.MethodDelete, http.MethodHead, http.MethodOptions} {
			p, _, kv := tgeKVPlugin(t, nil)
			if enabled {
				p.tg.Store(tgeNewBot(t, 200, nil).state())
			}
			body := &tgeBody{r: strings.NewReader(tgeUpdate(555, "private", "/stop"))}
			w := tgeReq(p, m, "/webhooks/telegram", body, map[string]string{"X-Telegram-Bot-Api-Secret-Token": webhookSecret(tgeToken)})
			assert.Equal(t, http.StatusMethodNotAllowed, w.Code, "%s enabled=%v", m, enabled)
			assert.False(t, body.read.Load(), m)
			assert.Zero(t, kv.ops.Load(), m)
		}
	}
}

func TestTelegramWebhookEdgeSecretBeforeBodyAndKV(t *testing.T) {
	good := webhookSecret(tgeToken)
	flip := good[:63] + string("0123456789abcdef"[(strings.IndexByte("0123456789abcdef", good[63])+1)%16])
	bad := []string{
		"", good[:63], good[:1], flip, strings.ToUpper(good), " " + good, good + " ", good + good,
		tgeToken, webhookSecret("OTHER"), "\x00" + good[1:],
	}
	for _, s := range bad {
		e := tgeWebhook(t, 200, map[string]string{tgCodeKey("c1"): "user1"})
		body := &tgeBody{r: strings.NewReader(tgeUpdate(555, "private", "/start c1"))}
		hdr := map[string]string{"Mattermost-User-ID": "user1"}
		if s != "" {
			hdr["X-Telegram-Bot-Api-Secret-Token"] = s
		}
		e.kv.ops.Store(0)
		w := tgeReq(e.p, http.MethodPost, "/webhooks/telegram", body, hdr)
		assert.Equal(t, http.StatusUnauthorized, w.Code, "%q", s)
		assert.False(t, body.read.Load(), "body read before secret check: %q", s)
		assert.Zero(t, e.kv.ops.Load(), "KV touched before secret check: %q", s)
		assert.Empty(t, e.bot.texts())
		tgeNoLeak(t, w.Body.String())
	}

	// Header name is case-insensitive (canonicalized); the value is exact.
	e := tgeWebhook(t, 200, nil)
	w := tgeReq(e.p, http.MethodPost, "/webhooks/telegram", strings.NewReader("{}"), map[string]string{"x-telegram-bot-api-secret-token": good})
	assert.Equal(t, http.StatusOK, w.Code)
}

func TestTelegramWebhookEdgeConstantTimeCompareInSource(t *testing.T) {
	src, err := os.ReadFile("telegram_webhook.go")
	require.NoError(t, err)
	s := string(src)
	assert.Contains(t, s, "subtle.ConstantTimeCompare(")
	plain := regexp.MustCompile(`[!=]=\s*webhookSecret\(|webhookSecret\([^)]*\)\s*[!=]=|\bgot\s*[!=]=|bytes\.Equal\(|hmac\.Equal\(`)
	assert.Empty(t, plain.FindAllString(s, -1), "secret compared without subtle.ConstantTimeCompare")
}

func TestTelegramWebhookEdgeLinkFlowSingleUseAndExpiry(t *testing.T) {
	e := tgeWebhook(t, 200, nil)
	link := func() string {
		w := tgeReq(e.p, http.MethodPost, "/api/v1/telegram/link", nil, map[string]string{"Mattermost-User-ID": "user1"})
		require.Equal(t, http.StatusCreated, w.Code)
		var out struct{ URL string }
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &out))
		_, code, ok := strings.Cut(out.URL, "?start=")
		require.True(t, ok, out.URL)
		return code
	}
	code := link()
	e.kv.mu.Lock()
	assert.EqualValues(t, 600, e.kv.exp[tgCodeKey(code)])
	e.kv.mu.Unlock()

	require.Equal(t, http.StatusOK, tgeHook(e.p, tgeUpdate(555, "private", "/start "+code)).Code)
	assert.Equal(t, map[string]string{tgChatKey("user1"): "555", tgUserKey(555): "user1"}, e.kv.snapshot(), "code consumed, pair stored")

	w := tgeReq(e.p, http.MethodGet, "/api/v1/telegram", nil, map[string]string{"Mattermost-User-ID": "user1"})
	assert.JSONEq(t, `{"enabled":true,"connected":true}`, w.Body.String())

	// Replay from the same chat and from another chat: no change.
	before := e.kv.snapshot()
	tgeHook(e.p, tgeUpdate(555, "private", "/start "+code))
	tgeHook(e.p, tgeUpdate(666, "private", "/start "+code))
	assert.Equal(t, before, e.kv.snapshot())

	// Expired: the KV entry is gone once its TTL passes.
	code2 := link()
	e.kv.del(tgCodeKey(code2))
	tgeHook(e.p, tgeUpdate(777, "private", "/start "+code2))
	assert.Equal(t, before, e.kv.snapshot())

	assert.Equal(t, []string{"Connected to Sticky Pigeon.", tgExpiredReply, tgExpiredReply, tgExpiredReply}, e.bot.texts())
}

func TestTelegramWebhookEdgeConcurrentStartLinksOnce(t *testing.T) {
	const n = 8
	e := tgeWebhook(t, 200, map[string]string{tgCodeKey("c"): "user1"})
	var arrived atomic.Int32
	all := make(chan struct{})
	e.kv.gate = func(k string) {
		if k != tgCodeKey("c") {
			return
		}
		if arrived.Add(1) == n {
			close(all)
		}
		select {
		case <-all:
		case <-time.After(3 * time.Second):
		}
	}
	var wg sync.WaitGroup
	codes := make([]int, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			codes[i] = tgeHook(e.p, tgeUpdate(int64(1001+i), "private", "/start c")).Code
		}(i)
	}
	wg.Wait()
	for i, c := range codes {
		assert.Equal(t, http.StatusOK, c, i)
	}
	connected := 0
	for _, s := range e.bot.texts() {
		if s == "Connected to Sticky Pigeon." {
			connected++
		}
	}
	assert.Equal(t, 1, connected, "one code links exactly once: %v", e.bot.texts())
	users := 0
	for k := range e.kv.snapshot() {
		if strings.HasPrefix(k, "tguser_") {
			users++
		}
	}
	assert.Equal(t, 1, users, "%v", e.kv.snapshot())
	assert.NotContains(t, e.kv.snapshot(), tgCodeKey("c"))
}

func TestTelegramWebhookEdgeStartVariants(t *testing.T) {
	linked := map[string]string{tgChatKey("user1"): "555", tgUserKey(555): "user1"}
	unused := map[string]string{tgCodeKey("c1"): "user1"}
	for text, want := range map[string]struct {
		reply []string
		kv    map[string]string
	}{
		"/start c1":               {[]string{"Connected to Sticky Pigeon."}, linked},
		"/start  c1":              {[]string{"Connected to Sticky Pigeon."}, linked},
		"/start\tc1":              {[]string{"Connected to Sticky Pigeon."}, linked},
		"  /start c1  ":           {[]string{"Connected to Sticky Pigeon."}, linked},
		"/start c1 and more text": {[]string{"Connected to Sticky Pigeon."}, linked},
		"/start@Sticky_Bot c1":    {[]string{"Connected to Sticky Pigeon."}, linked},
		"/start":                  {[]string{tgExpiredReply}, unused},
		"/start@Sticky_Bot":       {[]string{tgExpiredReply}, unused},
		"/start c1x":              {[]string{tgExpiredReply}, unused},
		"/start C1":               {[]string{tgExpiredReply}, unused},
		"/START c1":               {[]string{}, unused},
		"/Start c1":               {[]string{}, unused},
		"/startc1":                {[]string{}, unused},
		"start c1":                {[]string{}, unused},
		"c1":                      {[]string{}, unused},
		"":                        {[]string{}, unused},
		"   ":                     {[]string{}, unused},
	} {
		e := tgeWebhook(t, 200, map[string]string{tgCodeKey("c1"): "user1"})
		w := tgeHook(e.p, tgeUpdate(555, "private", text))
		assert.Equal(t, http.StatusOK, w.Code, "%q", text)
		assert.Equal(t, want.reply, e.bot.texts(), "%q", text)
		assert.Equal(t, want.kv, e.kv.snapshot(), "%q", text)
	}
}

func TestTelegramWebhookEdgeNonPrivateAndOtherUpdates(t *testing.T) {
	seed := map[string]string{tgCodeKey("c1"): "user1", tgChatKey("user2"): "-100", tgUserKey(-100): "user2"}
	bodies := []string{
		tgeUpdate(-100, "group", "/start c1"),
		tgeUpdate(-100, "supergroup", "/start c1"),
		tgeUpdate(-100, "channel", "/start c1"),
		tgeUpdate(-100, "group", "/stop"),
		tgeUpdate(-100, "supergroup", "/stop@wb_bot"),
		tgeUpdate(555, "", "/start c1"),
		tgeUpdate(555, "Private", "/start c1"),
		tgeUpdate(555, "PRIVATE", "/start c1"),
		`{"update_id":1,"message":{"text":"/start c1"}}`,
		`{"update_id":1,"message":{"text":"/start c1","chat":null}}`,
		`{"update_id":1,"message":null}`,
		`{"update_id":1}`,
		`{}`,
		`{"update_id":1,"edited_message":{"text":"/start c1","chat":{"id":555,"type":"private"}}}`,
		`{"update_id":1,"channel_post":{"text":"/start c1","chat":{"id":-100,"type":"channel"}}}`,
		`{"update_id":1,"callback_query":{"id":"q","data":"/start c1","message":{"text":"/start c1","chat":{"id":555,"type":"private"}}}}`,
		`{"update_id":1,"message":{"chat":{"id":555,"type":"private"},"photo":[{"file_id":"x"}]}}`,
	}
	for _, b := range bodies {
		e := tgeWebhook(t, 200, seed)
		w := tgeHook(e.p, b)
		assert.Equal(t, http.StatusOK, w.Code, b)
		assert.Empty(t, e.bot.texts(), b)
		assert.Equal(t, seed, e.kv.snapshot(), b)
		assert.Zero(t, e.kv.ops.Load(), b)
	}
}

func TestTelegramWebhookEdgeBodyBoundary(t *testing.T) {
	prefix := `{"message":{"text":"/stop","chat":{"id":555,"type":"private"}},"pad":"`
	suffix := `"}`
	mk := func(total int) string {
		return prefix + strings.Repeat("a", total-len(prefix)-len(suffix)) + suffix
	}

	e := tgeWebhook(t, 200, nil)
	exact := mk(64 << 10)
	require.Len(t, exact, 65536)
	assert.Equal(t, http.StatusOK, tgeHook(e.p, exact).Code, "exactly 64 KiB is accepted")
	assert.Equal(t, []string{"Disconnected."}, e.bot.texts())

	e = tgeWebhook(t, 200, nil)
	over := mk(64<<10 + 1)
	require.Len(t, over, 65537)
	w := tgeHook(e.p, over)
	assert.Equal(t, http.StatusRequestEntityTooLarge, w.Code, "64 KiB + 1 is rejected")
	assert.JSONEq(t, `{"error":"request too large"}`, w.Body.String())
	assert.Empty(t, e.bot.texts())
	assert.Zero(t, e.kv.ops.Load())
}

func TestTelegramWebhookEdgeDecodeLeniency(t *testing.T) {
	// Non-strict decode: trailing data after the first JSON value is ignored.
	e := tgeWebhook(t, 200, nil)
	assert.Equal(t, http.StatusOK, tgeHook(e.p, tgeUpdate(555, "private", "/stop")+"garbage}{").Code)
	assert.Equal(t, []string{"Disconnected."}, e.bot.texts())

	// Wrong field types are a bad request with no side effects.
	for _, b := range []string{
		`{"message":{"text":"/stop","chat":{"id":"555","type":"private"}}}`,
		`{"message":{"text":5,"chat":{"id":555,"type":"private"}}}`,
		`[]`, `"x"`, `5`,
	} {
		e := tgeWebhook(t, 200, nil)
		w := tgeHook(e.p, b)
		assert.Equal(t, http.StatusBadRequest, w.Code, b)
		assert.Empty(t, e.bot.texts(), b)
		assert.Zero(t, e.kv.ops.Load(), b)
	}
}

func TestTelegramWebhookEdgeStop(t *testing.T) {
	t.Run("unlinked chat", func(t *testing.T) {
		e := tgeWebhook(t, 200, map[string]string{tgChatKey("user9"): "999", tgUserKey(999): "user9"})
		assert.Equal(t, http.StatusOK, tgeHook(e.p, tgeUpdate(555, "private", "/stop")).Code)
		assert.Equal(t, []string{"Disconnected."}, e.bot.texts())
		assert.Equal(t, map[string]string{tgChatKey("user9"): "999", tgUserKey(999): "user9"}, e.kv.snapshot(), "other users untouched")
	})
	t.Run("linked chat with bot suffix", func(t *testing.T) {
		e := tgeWebhook(t, 200, map[string]string{tgChatKey("user1"): "555", tgUserKey(555): "user1"})
		tgeHook(e.p, tgeUpdate(555, "private", "/stop@wb_bot"))
		assert.Equal(t, []string{"Disconnected."}, e.bot.texts())
		assert.Empty(t, e.kv.snapshot())
	})
	t.Run("unlink failure replies failed, still 200, no token logged", func(t *testing.T) {
		p, api := apiPlugin(t)
		bot := tgeNewBot(t, 200, nil)
		p.tg.Store(bot.state())
		logs := tgeLogs(api)
		api.On("KVGet", tgUserKey(555)).Return([]byte("user1"), nil)
		api.On("KVGet", tgChatKey("user1")).Return([]byte("555"), nil)
		api.On("KVDelete", tgUserKey(555)).Return(model.NewAppError("KVDelete", "x", nil, "", http.StatusInternalServerError))
		w := tgeHook(p, tgeUpdate(555, "private", "/stop"))
		assert.Equal(t, http.StatusOK, w.Code)
		assert.Equal(t, []string{tgFailedReply}, bot.texts())
		require.NotEmpty(t, logs())
		for _, l := range logs() {
			tgeNoLeak(t, l)
		}
	})
}

func TestTelegramWebhookEdgeReplyFailureStill200(t *testing.T) {
	for _, status := range []int{400, 403, 429, 500, 502} {
		e := tgeWebhook(t, status, map[string]string{tgCodeKey("c1"): "user1"})
		w := tgeHook(e.p, tgeUpdate(555, "private", "/start c1"))
		assert.Equal(t, http.StatusOK, w.Code, status)
		assert.Equal(t, "user1", e.kv.snapshot()[tgUserKey(555)], "link kept although the reply failed (%d)", status)
		tgeNoLeak(t, w.Body.String())
		require.NotEmpty(t, e.logs(), status)
		for _, l := range e.logs() {
			tgeNoLeak(t, l)
		}
	}
	// Bot API unreachable.
	e := tgeWebhook(t, 200, nil)
	e.bot.srv.Close()
	w := tgeHook(e.p, tgeUpdate(555, "private", "/stop"))
	assert.Equal(t, http.StatusOK, w.Code)
	require.NotEmpty(t, e.logs())
	for _, l := range e.logs() {
		tgeNoLeak(t, l)
	}
}

func TestTelegramWebhookEdgeOneChatOneUser(t *testing.T) {
	e := tgeWebhook(t, 200, map[string]string{tgCodeKey("a"): "user1", tgCodeKey("b"): "user2", tgCodeKey("c"): "user2"})
	tgeHook(e.p, tgeUpdate(555, "private", "/start a"))
	tgeHook(e.p, tgeUpdate(555, "private", "/start b"))
	assert.Equal(t, map[string]string{tgCodeKey("c"): "user2", tgChatKey("user2"): "555", tgUserKey(555): "user2"}, e.kv.snapshot(),
		"second user linking the same chat replaces the first")

	tgeHook(e.p, tgeUpdate(666, "private", "/start c"))
	assert.Equal(t, map[string]string{tgChatKey("user2"): "666", tgUserKey(666): "user2"}, e.kv.snapshot(),
		"user moving to a new chat drops the old chat")

	w := tgeReq(e.p, http.MethodGet, "/api/v1/telegram", nil, map[string]string{"Mattermost-User-ID": "user1"})
	assert.JSONEq(t, `{"enabled":true,"connected":false}`, w.Body.String())
	assert.Equal(t, []string{"Connected to Sticky Pigeon.", "Connected to Sticky Pigeon.", "Connected to Sticky Pigeon."}, e.bot.texts())
}
