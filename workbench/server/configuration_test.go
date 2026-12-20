package main

import (
	"encoding/json"
	"errors"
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

type cfgCall struct {
	path string
	body map[string]any
}

func cfgServer(t *testing.T, getMeOK bool) (*httptest.Server, *atomic.Int32, func() []cfgCall) {
	t.Helper()
	var n atomic.Int32
	var mu sync.Mutex
	var calls []cfgCall
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n.Add(1)
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		mu.Lock()
		calls = append(calls, cfgCall{r.URL.Path, b})
		mu.Unlock()
		if strings.HasSuffix(r.URL.Path, "/getMe") {
			if !getMeOK {
				w.WriteHeader(http.StatusUnauthorized)
				return
			}
			_, _ = io.WriteString(w, `{"ok":true,"result":{"username":"pigeon_bot"}}`)
			return
		}
		_, _ = io.WriteString(w, `{"ok":true,"result":true}`)
	}))
	t.Cleanup(srv.Close)
	return srv, &n, func() []cfgCall { mu.Lock(); defer mu.Unlock(); return append([]cfgCall(nil), calls...) }
}

func cfgPlugin(t *testing.T, token, siteURL string) (*Plugin, *httptest.Server, *atomic.Int32, func() []cfgCall, *mockLogs) {
	return cfgPluginOK(t, token, siteURL, true)
}

type mockLogs struct {
	mu   sync.Mutex
	args []any
}

func cfgPluginOK(t *testing.T, token, siteURL string, getMeOK bool) (*Plugin, *httptest.Server, *atomic.Int32, func() []cfgCall, *mockLogs) {
	p, api := apiPlugin(t)
	srv, n, calls := cfgServer(t, getMeOK)
	p.telegramBase = srv.URL
	logs := &mockLogs{}
	api.On("LoadPluginConfiguration", mock.Anything).Run(func(a mock.Arguments) {
		a.Get(0).(*configuration).TelegramBotToken = token
	}).Return(nil)
	cfg := &model.Config{}
	cfg.SetDefaults()
	cfg.ServiceSettings.SiteURL = &siteURL
	api.On("GetConfig").Return(cfg)
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		logs.mu.Lock()
		defer logs.mu.Unlock()
		for _, x := range a {
			logs.args = append(logs.args, x)
		}
	}).Return().Maybe()
	return p, srv, n, calls, logs
}

func TestConfigEmptyToken(t *testing.T) {
	p, _, n, _, _ := cfgPlugin(t, "", "https://x.example")
	require.NoError(t, p.OnConfigurationChange())
	time.Sleep(50 * time.Millisecond)
	assert.Nil(t, p.tg.Load())
	assert.Zero(t, n.Load())
}

func TestConfigHTTPSiteURL(t *testing.T) {
	p, _, n, _, _ := cfgPlugin(t, "tok", "http://x.example")
	require.NoError(t, p.OnConfigurationChange())
	time.Sleep(50 * time.Millisecond)
	assert.Nil(t, p.tg.Load())
	assert.Zero(t, n.Load())
}

func TestConfigTelegramSetup(t *testing.T) {
	p, _, _, calls, _ := cfgPlugin(t, "tok", "https://x.example/")
	require.NoError(t, p.OnConfigurationChange())
	require.Eventually(t, func() bool { return p.tg.Load() != nil }, 2*time.Second, 10*time.Millisecond)
	assert.Equal(t, "pigeon_bot", p.tg.Load().username)
	cs := calls()
	require.Len(t, cs, 2)
	assert.Equal(t, "/bottok/getMe", cs[0].path)
	assert.Equal(t, "/bottok/setWebhook", cs[1].path)
	assert.Equal(t, "https://x.example/plugins/com.stickypigeon.workbench/webhooks/telegram", cs[1].body["url"])
	assert.Equal(t, webhookSecret("tok"), cs[1].body["secret_token"])
}

func TestConfigGetMeFailure(t *testing.T) {
	p, _, n, _, logs := cfgPluginOK(t, "SECRET123", "https://x.example", false)
	require.NoError(t, p.OnConfigurationChange())
	require.Eventually(t, func() bool {
		logs.mu.Lock()
		defer logs.mu.Unlock()
		return len(logs.args) > 0
	}, 2*time.Second, 10*time.Millisecond)
	assert.Nil(t, p.tg.Load())
	assert.EqualValues(t, 1, n.Load())
	logs.mu.Lock()
	defer logs.mu.Unlock()
	for _, a := range logs.args {
		if s, ok := a.(string); ok {
			assert.NotContains(t, s, "SECRET123")
		}
	}
}

func TestConfigLoadError(t *testing.T) {
	p, api := apiPlugin(t)
	api.On("LoadPluginConfiguration", mock.Anything).Return(errors.New("boom"))
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return()
	assert.NoError(t, p.OnConfigurationChange())
	assert.Nil(t, p.tg.Load())
}

func TestManifestTelegramSetting(t *testing.T) {
	m, _ := loadManifest(t)
	require.NotNil(t, m.SettingsSchema)
	for _, s := range m.SettingsSchema.Settings {
		if s.Key == "TelegramBotToken" {
			assert.True(t, s.Secret)
			return
		}
	}
	t.Fatal("TelegramBotToken setting missing")
}
