package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

type fwdEnv struct {
	p     *Plugin
	api   *plugintest.API
	n     *atomic.Int32
	texts func() []string
	logs  func() []any
}

func fwdSetup(t *testing.T, status int, siteURL string, linked bool) fwdEnv {
	t.Helper()
	p, api := apiPlugin(t)
	var n atomic.Int32
	var mu sync.Mutex
	var texts []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n.Add(1)
		var b map[string]any
		_ = json.NewDecoder(r.Body).Decode(&b)
		mu.Lock()
		texts = append(texts, b["text"].(string))
		mu.Unlock()
		w.WriteHeader(status)
		_, _ = io.WriteString(w, `{"ok":true,"result":{}}`)
	}))
	t.Cleanup(srv.Close)
	p.tg.Store(&telegramState{client: newTGClient(srv.URL, "SECRET123"), username: "bot"})
	cfg := &model.Config{}
	cfg.SetDefaults()
	cfg.ServiceSettings.SiteURL = &siteURL
	api.On("GetConfig").Return(cfg).Maybe()
	if linked {
		api.On("KVGet", "tgchat_u1").Return([]byte("77"), nil).Maybe()
	} else {
		api.On("KVGet", "tgchat_u1").Return(nil, nil).Maybe()
	}
	var lmu sync.Mutex
	var largs []any
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		lmu.Lock()
		defer lmu.Unlock()
		for _, x := range a {
			largs = append(largs, x)
		}
	}).Return().Maybe()
	return fwdEnv{p, api, &n,
		func() []string { mu.Lock(); defer mu.Unlock(); return append([]string(nil), texts...) },
		func() []any { lmu.Lock(); defer lmu.Unlock(); return append([]any(nil), largs...) }}
}

func fwdTeam(env fwdEnv, name string) {
	env.api.On("GetTeam", "t1").Return(&model.Team{Id: "t1", Name: name}, nil)
}

func (e fwdEnv) sent(t *testing.T) string {
	t.Helper()
	require.Eventually(t, func() bool { return len(e.texts()) == 1 }, 2*time.Second, 5*time.Millisecond)
	return e.texts()[0]
}

func TestForwardKindLabels(t *testing.T) {
	for kind, label := range map[string]string{
		"mention": "mention", "reply": "reply", "issue": "issue update",
		"doc": "document mention", "event": "event update", "weird": "notification",
	} {
		e := fwdSetup(t, 200, "https://x.example", true)
		go e.p.forwardTelegram("u1", &store.InboxItem{Kind: kind})
		assert.Equal(t, "New "+label+" in Sticky Pigeon\nhttps://x.example", e.sent(t), kind)
	}
}

func TestForwardSnippetAndLink(t *testing.T) {
	e := fwdSetup(t, 200, "https://x.example/", true)
	fwdTeam(e, "acme")
	go e.p.forwardTelegram("u1", &store.InboxItem{Kind: "mention", TeamID: "t1", Snippet: "  hello  "})
	assert.Equal(t, "New mention in Sticky Pigeon\nhello\nhttps://x.example/acme/inbox", e.sent(t))
}

func TestForwardBlankSnippet(t *testing.T) {
	e := fwdSetup(t, 200, "https://x.example", true)
	go e.p.forwardTelegram("u1", &store.InboxItem{Kind: "reply", Snippet: " \n\t "})
	assert.Equal(t, "New reply in Sticky Pigeon\nhttps://x.example", e.sent(t))
}

func TestForwardSnippetCap(t *testing.T) {
	e := fwdSetup(t, 200, "", true)
	sn := strings.Repeat("é", 139) + "😀" + "x" // 141 runes
	go e.p.forwardTelegram("u1", &store.InboxItem{Kind: "mention", Snippet: sn})
	text := e.sent(t)
	require.True(t, utf8.ValidString(text))
	line := strings.Split(text, "\n")[1]
	assert.Equal(t, strings.Repeat("é", 139)+"😀"+"…", line)
	assert.Equal(t, 141, utf8.RuneCountInString(line))
	assert.Len(t, strings.Split(text, "\n"), 2, "empty SiteURL omits the link")
}

func TestForwardSnippetExactly140(t *testing.T) {
	e := fwdSetup(t, 200, "", true)
	sn := strings.Repeat("é", 140)
	go e.p.forwardTelegram("u1", &store.InboxItem{Kind: "mention", Snippet: sn})
	assert.Equal(t, "New mention in Sticky Pigeon\n"+sn, e.sent(t))
}

func TestForwardGetTeamError(t *testing.T) {
	e := fwdSetup(t, 200, "https://x.example", true)
	e.api.On("GetTeam", "t1").Return(nil, model.NewAppError("GetTeam", "x", nil, "", 404))
	go e.p.forwardTelegram("u1", &store.InboxItem{Kind: "mention", TeamID: "t1"})
	assert.Equal(t, "New mention in Sticky Pigeon\nhttps://x.example", e.sent(t))
}

func TestForwardNoSend(t *testing.T) {
	t.Run("unlinked", func(t *testing.T) {
		e := fwdSetup(t, 200, "https://x.example", false)
		e.p.forwardTelegram("u1", &store.InboxItem{Kind: "mention"})
		assert.Zero(t, e.n.Load())
	})
	t.Run("nil tg", func(t *testing.T) {
		e := fwdSetup(t, 200, "https://x.example", true)
		e.p.tg.Store(nil)
		e.p.forwardTelegram("u1", &store.InboxItem{Kind: "mention"})
		assert.Zero(t, e.n.Load())
	})
}

func TestForward403Unlinks(t *testing.T) {
	e := fwdSetup(t, 403, "https://x.example", true)
	api := e.api
	api.On("KVDelete", "tguser_77").Return(nil)
	api.On("KVDelete", "tgchat_u1").Return(nil)
	e.p.forwardTelegram("u1", &store.InboxItem{Kind: "mention"})
	api.AssertCalled(t, "KVDelete", "tgchat_u1")
}

func TestForward500OnlyLogs(t *testing.T) {
	e := fwdSetup(t, 500, "https://x.example", true)
	e.p.forwardTelegram("u1", &store.InboxItem{Kind: "mention"})
	args := e.logs()
	require.NotEmpty(t, args)
	for _, a := range args {
		if s, ok := a.(string); ok {
			assert.NotContains(t, s, "SECRET123")
		}
	}
	e.api.AssertNotCalled(t, "KVDelete", mock.Anything)
}

func TestForwardOmitsTitlesAndChanges(t *testing.T) {
	e := fwdSetup(t, 200, "https://x.example", true)
	go e.p.forwardTelegram("u1", &store.InboxItem{Kind: "issue", Snippet: "s",
		IssueTitle: "SECRETISSUE", DocTitle: "SECRETDOC", EventTitle: "SECRETEVENT", Changes: json.RawMessage(`{"x":"SECRETCHG"}`)})
	text := e.sent(t)
	for _, w := range []string{"SECRETISSUE", "SECRETDOC", "SECRETEVENT", "SECRETCHG"} {
		assert.NotContains(t, text, w)
	}
}

func TestPublishToUserForwardsOnlyInbox(t *testing.T) {
	e := fwdSetup(t, 200, "https://x.example", true)
	api := e.api
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return()
	e.p.publishToUser("something_else", "u1", map[string]any{"item": &store.InboxItem{Kind: "mention"}})
	e.p.publishToUser("inbox_item", "u1", map[string]any{"item": &store.InboxItem{Kind: "mention"}})
	require.Eventually(t, func() bool { return e.n.Load() >= 1 }, 2*time.Second, 5*time.Millisecond)
	time.Sleep(30 * time.Millisecond)
	assert.EqualValues(t, 1, e.n.Load())
}
