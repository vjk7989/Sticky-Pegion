package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

const cfgEdgeToken = "424242:CFG-edge_SECRET"

// cfgEdgeTG is a fake Bot API. getMe answers 401 for tokens listed in badToken;
// setWebhook answers webhookStatus (200 when zero). When gate is non-nil, getMe
// blocks until it is closed.
type cfgEdgeTG struct {
	srv           *httptest.Server
	n             atomic.Int32
	mu            sync.Mutex
	paths         []string
	bodies        []map[string]any
	badToken      map[string]bool
	webhookStatus int
	gate          chan struct{}
}

func (f *cfgEdgeTG) calls() ([]string, []map[string]any) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.paths...), append([]map[string]any(nil), f.bodies...)
}

func newCfgEdgeTG(t *testing.T) *cfgEdgeTG {
	t.Helper()
	f := &cfgEdgeTG{badToken: map[string]bool{}}
	f.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		f.mu.Lock()
		f.paths = append(f.paths, r.URL.Path)
		f.bodies = append(f.bodies, b)
		gate, status := f.gate, f.webhookStatus
		tok := strings.TrimPrefix(r.URL.Path, "/bot")
		if i := strings.LastIndex(tok, "/"); i >= 0 {
			tok = tok[:i]
		}
		bad := f.badToken[tok]
		f.mu.Unlock()
		f.n.Add(1)
		switch {
		case strings.HasSuffix(r.URL.Path, "/getMe"):
			if gate != nil {
				select {
				case <-gate:
				case <-time.After(5 * time.Second):
				}
			}
			if bad {
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = io.WriteString(w, `{"ok":false,"description":"Unauthorized `+tok+`"}`)
				return
			}
			_, _ = io.WriteString(w, `{"ok":true,"result":{"username":"bot_`+fmt.Sprint(len(tok))+`"}}`)
		case strings.HasSuffix(r.URL.Path, "/setWebhook"):
			if status != 0 && status != 200 {
				w.WriteHeader(status)
				_, _ = io.WriteString(w, `{"ok":false,"description":"bad webhook for `+tok+`"}`)
				return
			}
			_, _ = io.WriteString(w, `{"ok":true,"result":true}`)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(f.srv.Close)
	return f
}

type cfgEdgeLog struct {
	mu   sync.Mutex
	args []string
}

func (l *cfgEdgeLog) all() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return append([]string(nil), l.args...)
}

// cfgEdgeEnv drives OnConfigurationChange with a token and Site URL that can
// change between calls. site == nil makes GetConfig report no SiteURL;
// nilConfig makes GetConfig return nil.
type cfgEdgeEnv struct {
	p    *Plugin
	tg   *cfgEdgeTG
	logs *cfgEdgeLog

	mu    sync.Mutex
	token string
	site  *string
}

func (e *cfgEdgeEnv) set(token string, site *string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.token, e.site = token, site
}

func cfgEdgeStr(s string) *string { return &s }

func newCfgEdgeEnv(t *testing.T, token string, site *string, nilConfig bool) *cfgEdgeEnv {
	t.Helper()
	p, api := apiPlugin(t)
	e := &cfgEdgeEnv{p: p, tg: newCfgEdgeTG(t), logs: &cfgEdgeLog{}, token: token, site: site}
	p.telegramBase = e.tg.srv.URL
	api.On("LoadPluginConfiguration", mock.Anything).Run(func(a mock.Arguments) {
		e.mu.Lock()
		defer e.mu.Unlock()
		a.Get(0).(*configuration).TelegramBotToken = e.token
	}).Return(nil).Maybe()
	if nilConfig {
		api.On("GetConfig").Return(nil).Maybe()
	} else {
		api.On("GetConfig").Return(func() *model.Config {
			e.mu.Lock()
			defer e.mu.Unlock()
			cfg := &model.Config{}
			cfg.SetDefaults()
			cfg.ServiceSettings.SiteURL = e.site
			return cfg
		}).Maybe()
	}
	record := func(a mock.Arguments) {
		e.logs.mu.Lock()
		defer e.logs.mu.Unlock()
		for _, x := range a {
			e.logs.args = append(e.logs.args, fmt.Sprint(x))
		}
	}
	for n := 1; n <= 7; n++ {
		args := make([]any, n)
		for i := range args {
			args[i] = mock.Anything
		}
		api.On("LogError", args...).Run(record).Return().Maybe()
	}
	return e
}

func (e *cfgEdgeEnv) assertLogsClean(t *testing.T, token string) {
	t.Helper()
	for _, s := range e.logs.all() {
		assert.NotContains(t, s, token)
		assert.NotContains(t, s, "/bot")
		assert.NotContains(t, s, webhookSecret(token))
	}
}

func (e *cfgEdgeEnv) waitLog(t *testing.T) {
	t.Helper()
	require.Eventually(t, func() bool { return len(e.logs.all()) > 0 }, 3*time.Second, 10*time.Millisecond)
}

func TestConfigEdgeNoSetupCases(t *testing.T) {
	cases := []struct {
		name      string
		token     string
		site      *string
		nilConfig bool
	}{
		{"empty token", "", cfgEdgeStr("https://x.example"), false},
		{"http site", cfgEdgeToken, cfgEdgeStr("http://x.example"), false},
		{"http site with https in path", cfgEdgeToken, cfgEdgeStr("http://x.example/https://"), false},
		{"httpsx scheme", cfgEdgeToken, cfgEdgeStr("httpsx://x.example"), false},
		{"https without slashes", cfgEdgeToken, cfgEdgeStr("https:x.example"), false},
		{"leading space", cfgEdgeToken, cfgEdgeStr(" https://x.example"), false},
		{"uppercase scheme (spec: starts with https://)", cfgEdgeToken, cfgEdgeStr("HTTPS://x.example"), false},
		{"empty site", cfgEdgeToken, cfgEdgeStr(""), false},
		{"nil SiteURL", cfgEdgeToken, nil, false},
		{"nil GetConfig", cfgEdgeToken, nil, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := newCfgEdgeEnv(t, tc.token, tc.site, tc.nilConfig)
			assert.NoError(t, e.p.OnConfigurationChange())
			time.Sleep(60 * time.Millisecond)
			assert.Nil(t, e.p.tg.Load())
			assert.Zero(t, e.tg.n.Load(), "no Bot API call expected")
		})
	}
}

func TestConfigEdgeWebhookURLSingleSlash(t *testing.T) {
	for site, want := range map[string]string{
		"https://x.example":       "https://x.example/plugins/com.stickypigeon.workbench/webhooks/telegram",
		"https://x.example/":      "https://x.example/plugins/com.stickypigeon.workbench/webhooks/telegram",
		"https://x.example///":    "https://x.example/plugins/com.stickypigeon.workbench/webhooks/telegram",
		"https://x.example/mm":    "https://x.example/mm/plugins/com.stickypigeon.workbench/webhooks/telegram",
		"https://x.example/mm/":   "https://x.example/mm/plugins/com.stickypigeon.workbench/webhooks/telegram",
		"https://x.example:8443/": "https://x.example:8443/plugins/com.stickypigeon.workbench/webhooks/telegram",
	} {
		t.Run(site, func(t *testing.T) {
			e := newCfgEdgeEnv(t, cfgEdgeToken, cfgEdgeStr(site), false)
			require.NoError(t, e.p.OnConfigurationChange())
			require.Eventually(t, func() bool { return e.p.tg.Load() != nil }, 3*time.Second, 10*time.Millisecond)
			paths, bodies := e.tg.calls()
			require.Len(t, paths, 2)
			assert.Equal(t, "/bot"+cfgEdgeToken+"/getMe", paths[0])
			assert.Equal(t, "/bot"+cfgEdgeToken+"/setWebhook", paths[1])
			assert.Equal(t, want, bodies[1]["url"])
			assert.Equal(t, webhookSecret(cfgEdgeToken), bodies[1]["secret_token"])
			assert.Equal(t, []any{"message"}, bodies[1]["allowed_updates"])
			st := e.p.tg.Load()
			assert.Equal(t, "bot_"+fmt.Sprint(len(cfgEdgeToken)), st.username)
			assert.Equal(t, cfgEdgeToken, st.client.token)
			assert.Equal(t, e.tg.srv.URL, st.client.base)
		})
	}
}

func TestConfigEdgeSetWebhookFails(t *testing.T) {
	for _, status := range []int{400, 401, 500} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			e := newCfgEdgeEnv(t, cfgEdgeToken, cfgEdgeStr("https://x.example"), false)
			e.tg.webhookStatus = status
			assert.NoError(t, e.p.OnConfigurationChange())
			e.waitLog(t)
			assert.Nil(t, e.p.tg.Load())
			paths, _ := e.tg.calls()
			assert.Len(t, paths, 2)
			e.assertLogsClean(t, cfgEdgeToken)
		})
	}
}

func TestConfigEdgeGetMeRejectedEchoesToken(t *testing.T) {
	e := newCfgEdgeEnv(t, cfgEdgeToken, cfgEdgeStr("https://x.example"), false)
	e.tg.badToken[cfgEdgeToken] = true
	assert.NoError(t, e.p.OnConfigurationChange())
	e.waitLog(t)
	assert.Nil(t, e.p.tg.Load())
	assert.EqualValues(t, 1, e.tg.n.Load(), "setWebhook must not run after getMe fails")
	e.assertLogsClean(t, cfgEdgeToken)
}

func TestConfigEdgeUnreachableBaseLogsClean(t *testing.T) {
	e := newCfgEdgeEnv(t, cfgEdgeToken, cfgEdgeStr("https://x.example"), false)
	e.p.telegramBase = "http://127.0.0.1:1"
	assert.NoError(t, e.p.OnConfigurationChange())
	e.waitLog(t)
	assert.Nil(t, e.p.tg.Load())
	e.assertLogsClean(t, cfgEdgeToken)
}

// A whitespace-only token is not trimmed by the code: it reaches the Bot API,
// which rejects it. The bot must stay off and nothing may be logged with it.
func TestConfigEdgeWhitespaceToken(t *testing.T) {
	e := newCfgEdgeEnv(t, "   ", cfgEdgeStr("https://x.example"), false)
	e.tg.badToken["   "] = true
	assert.NoError(t, e.p.OnConfigurationChange())
	time.Sleep(200 * time.Millisecond)
	assert.Nil(t, e.p.tg.Load())
	t.Logf("Bot API calls made for a whitespace-only token: %d", e.tg.n.Load())
}

func TestConfigEdgeWorkingThenEmptyToken(t *testing.T) {
	e := newCfgEdgeEnv(t, cfgEdgeToken, cfgEdgeStr("https://x.example"), false)
	require.NoError(t, e.p.OnConfigurationChange())
	require.Eventually(t, func() bool { return e.p.tg.Load() != nil }, 3*time.Second, 10*time.Millisecond)

	e.set("", cfgEdgeStr("https://x.example"))
	require.NoError(t, e.p.OnConfigurationChange())
	assert.Nil(t, e.p.tg.Load(), "clearing the token must disable the bot synchronously")
}

func TestConfigEdgeWorkingThenHTTPSite(t *testing.T) {
	e := newCfgEdgeEnv(t, cfgEdgeToken, cfgEdgeStr("https://x.example"), false)
	require.NoError(t, e.p.OnConfigurationChange())
	require.Eventually(t, func() bool { return e.p.tg.Load() != nil }, 3*time.Second, 10*time.Millisecond)

	e.set(cfgEdgeToken, cfgEdgeStr("http://x.example"))
	require.NoError(t, e.p.OnConfigurationChange())
	assert.Nil(t, e.p.tg.Load())
}

func TestConfigEdgeWorkingThenBadToken(t *testing.T) {
	e := newCfgEdgeEnv(t, cfgEdgeToken, cfgEdgeStr("https://x.example"), false)
	require.NoError(t, e.p.OnConfigurationChange())
	require.Eventually(t, func() bool { return e.p.tg.Load() != nil }, 3*time.Second, 10*time.Millisecond)

	e.tg.mu.Lock()
	e.tg.badToken["999:BAD"] = true
	e.tg.mu.Unlock()
	e.set("999:BAD", cfgEdgeStr("https://x.example"))
	require.NoError(t, e.p.OnConfigurationChange())
	require.Eventually(t, func() bool { return e.p.tg.Load() == nil }, 3*time.Second, 10*time.Millisecond)
	e.assertLogsClean(t, "999:BAD")
}

func TestConfigEdgeTokenRotation(t *testing.T) {
	e := newCfgEdgeEnv(t, "111:AAA", cfgEdgeStr("https://x.example"), false)
	require.NoError(t, e.p.OnConfigurationChange())
	require.Eventually(t, func() bool { return e.p.tg.Load() != nil }, 3*time.Second, 10*time.Millisecond)

	e.set("222:BBB", cfgEdgeStr("https://x.example"))
	require.NoError(t, e.p.OnConfigurationChange())
	require.Eventually(t, func() bool {
		st := e.p.tg.Load()
		return st != nil && st.client.token == "222:BBB"
	}, 3*time.Second, 10*time.Millisecond)
	_, bodies := e.tg.calls()
	assert.Equal(t, webhookSecret("222:BBB"), bodies[len(bodies)-1]["secret_token"])
}

// A slow setup for the old token must not resurrect the bot after the admin
// has cleared the token.
func TestConfigEdgeStaleSetupDoesNotOverrideClear(t *testing.T) {
	e := newCfgEdgeEnv(t, cfgEdgeToken, cfgEdgeStr("https://x.example"), false)
	gate := make(chan struct{})
	e.tg.mu.Lock()
	e.tg.gate = gate
	e.tg.mu.Unlock()

	require.NoError(t, e.p.OnConfigurationChange())
	require.Eventually(t, func() bool { return e.tg.n.Load() == 1 }, 3*time.Second, 5*time.Millisecond)

	e.set("", cfgEdgeStr("https://x.example"))
	require.NoError(t, e.p.OnConfigurationChange())
	require.Nil(t, e.p.tg.Load())

	close(gate)
	time.Sleep(300 * time.Millisecond)
	st := e.p.tg.Load()
	assert.Nil(t, st, "bot re-enabled by a setup goroutine started for a token that is no longer configured")
}

func TestConfigEdgeAlwaysReturnsNilOnLoadError(t *testing.T) {
	p, api := apiPlugin(t)
	api.On("LoadPluginConfiguration", mock.Anything).Return(fmt.Errorf("token %s unreadable", cfgEdgeToken))
	var logged []string
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		for _, x := range a {
			logged = append(logged, fmt.Sprint(x))
		}
	}).Return()
	p.tg.Store(&telegramState{username: "old"})
	assert.NoError(t, p.OnConfigurationChange())
	t.Logf("tg after load error: %v (spec does not say whether a load error clears a working bot)", p.tg.Load() != nil)
	assert.NotEmpty(t, logged)
}

// --- manifest ---------------------------------------------------------------

func TestManifestEdgeTelegramSetting(t *testing.T) {
	m, raw := loadManifest(t)
	require.NotNil(t, m.SettingsSchema)
	var found *model.PluginSetting
	n := 0
	for _, s := range m.SettingsSchema.Settings {
		if s.Key == "TelegramBotToken" {
			found = s
			n++
		}
	}
	require.NotNil(t, found)
	assert.Equal(t, 1, n, "setting declared once")
	assert.True(t, found.Secret)
	assert.Equal(t, "text", found.Type)
	assert.Equal(t, "Telegram bot token", found.DisplayName)
	assert.Nil(t, found.Default, "a token must not ship with a default")
	assert.Contains(t, found.HelpText, "https")
	// The configuration struct field must match the manifest key exactly.
	var cfg configuration
	require.NoError(t, json.Unmarshal([]byte(`{"TelegramBotToken":"x"}`), &cfg))
	assert.Equal(t, "x", cfg.TelegramBotToken)
	assert.Contains(t, string(raw), `"secret": true`)
}
