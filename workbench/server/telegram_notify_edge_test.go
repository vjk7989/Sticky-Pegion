package main

import (
	"encoding/json"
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

type tfeEnv struct {
	p    *Plugin
	api  *plugintest.API
	bot  *tgeBot
	logs func() []string
}

func tfeCfg(site string) *model.Config {
	cfg := &model.Config{}
	cfg.SetDefaults()
	cfg.ServiceSettings.SiteURL = &site
	return cfg
}

// tfeSetup links u1 to chat (empty chat = unlinked) and points the bot at a fake Bot API.
func tfeSetup(t *testing.T, status int, cfg *model.Config, chat string, hold chan struct{}) tfeEnv {
	t.Helper()
	p, api := apiPlugin(t)
	bot := tgeNewBot(t, status, hold)
	p.tg.Store(bot.state())
	api.On("GetConfig").Return(cfg).Maybe()
	if chat == "" {
		api.On("KVGet", tgChatKey("u1")).Return(nil, nil).Maybe()
	} else {
		api.On("KVGet", tgChatKey("u1")).Return([]byte(chat), nil).Maybe()
	}
	return tfeEnv{p, api, bot, tgeLogs(api)}
}

func (e tfeEnv) noLeakLogs(t *testing.T) {
	t.Helper()
	for _, l := range e.logs() {
		tgeNoLeak(t, l)
	}
}

func TestForwardEdgeAllKinds(t *testing.T) {
	for kind, label := range map[string]string{
		"mention": "mention", "reply": "reply", "issue": "issue update", "doc": "document mention", "event": "event update",
		"": "notification", "MENTION": "notification", "issue ": "notification", "<script>": "notification",
	} {
		e := tfeSetup(t, 200, tfeCfg("https://x.example"), "77", nil)
		e.api.On("GetTeam", "t1").Return(&model.Team{Id: "t1", Name: "acme"}, nil)
		e.p.forwardTelegram("u1", &store.InboxItem{Kind: kind, TeamID: "t1", Snippet: "hi"})
		assert.Equal(t, []string{"New " + label + " in Sticky Pigeon\nhi\nhttps://x.example/acme/inbox"}, e.bot.texts(), "%q", kind)
		assert.Empty(t, e.logs(), "%q", kind)
	}
}

func TestForwardEdgePlainTextRequest(t *testing.T) {
	sn := "*bold* _it_ [x](http://evil.example) <b>hi</b> `code` &amp;\nsecond line"
	e := tfeSetup(t, 200, tfeCfg("https://x.example"), "-1001234", nil)
	e.p.forwardTelegram("u1", &store.InboxItem{Kind: "reply", Snippet: sn})
	require.Len(t, e.bot.texts(), 1)
	b := e.bot.body(0)
	assert.Equal(t, "New reply in Sticky Pigeon\n"+sn+"\nhttps://x.example", b["text"], "snippet sent verbatim")
	assert.NotContains(t, b, "parse_mode")
	assert.NotContains(t, b, "entities")
	assert.EqualValues(t, -1001234, b["chat_id"])
	assert.Equal(t, map[string]any{"is_disabled": true}, b["link_preview_options"])
	assert.Len(t, b, 3, "only chat_id, text, link_preview_options: %v", b)
	e.bot.mu.Lock()
	assert.Equal(t, "/bot"+tgeToken+"/sendMessage", e.bot.paths[0])
	e.bot.mu.Unlock()
}

func TestForwardEdgeSnippetBoundaries(t *testing.T) {
	a := func(n int) string { return strings.Repeat("a", n) }
	cases := []struct{ name, in, want string }{
		{"139 ascii", a(139), a(139)},
		{"140 ascii", a(140), a(140)},
		{"141 ascii", a(141), a(140) + "…"},
		{"500 ascii", a(500), a(140) + "…"},
		{"140 plus trailing space", a(140) + "  \n\t", a(140)},
		{"leading space plus 140", " \n " + a(140), a(140)},
		{"leading space plus 141", "   " + a(141), a(140) + "…"},
		{"139 plus emoji = 140", a(139) + "😀", a(139) + "😀"},
		{"139 plus 2 emoji", a(139) + "😀😀", a(139) + "😀…"},
		{"140 cjk", strings.Repeat("日", 140), strings.Repeat("日", 140)},
		{"141 cjk", strings.Repeat("日", 141), strings.Repeat("日", 140) + "…"},
		{"emoji only 141", strings.Repeat("🐦", 141), strings.Repeat("🐦", 140) + "…"},
		{"combining marks", strings.Repeat("e\u0301", 71), strings.Repeat("e\u0301", 70) + "…"},
		{"ends with ellipsis already", a(140) + "…", a(140) + "…"},
		{"internal newlines kept", "a\nb\r\nc", "a\nb\r\nc"},
	}
	for _, c := range cases {
		e := tfeSetup(t, 200, tfeCfg(""), "77", nil)
		e.p.forwardTelegram("u1", &store.InboxItem{Kind: "mention", Snippet: c.in})
		require.Len(t, e.bot.texts(), 1, c.name)
		text := e.bot.texts()[0]
		assert.True(t, utf8.ValidString(text), c.name)
		assert.Equal(t, "New mention in Sticky Pigeon\n"+c.want, text, c.name)
		got := strings.TrimPrefix(text, "New mention in Sticky Pigeon\n")
		assert.LessOrEqual(t, utf8.RuneCountInString(got), 141, c.name)
	}
}

func TestForwardEdgeEmptySnippetOmitted(t *testing.T) {
	for _, sn := range []string{"", " ", "\n", " \t\r\n ", "\u00a0\u2003"} {
		e := tfeSetup(t, 200, tfeCfg("https://x.example"), "77", nil)
		e.p.forwardTelegram("u1", &store.InboxItem{Kind: "doc", Snippet: sn})
		assert.Equal(t, []string{"New document mention in Sticky Pigeon\nhttps://x.example"}, e.bot.texts(), "%q", sn)
	}
	// Empty snippet and empty SiteURL: just the label line.
	e := tfeSetup(t, 200, tfeCfg(""), "77", nil)
	e.p.forwardTelegram("u1", &store.InboxItem{Kind: "event"})
	assert.Equal(t, []string{"New event update in Sticky Pigeon"}, e.bot.texts())
}

func TestForwardEdgeLinkLine(t *testing.T) {
	team := &model.Team{Id: "t1", Name: "acme"}
	cases := []struct {
		name    string
		cfg     *model.Config
		teamID  string
		team    *model.Team
		teamErr *model.AppError
		want    string // last line; "" = no link line
	}{
		{"team link", tfeCfg("https://x.example"), "t1", team, nil, "https://x.example/acme/inbox"},
		{"trailing slashes trimmed", tfeCfg("https://x.example///"), "t1", team, nil, "https://x.example/acme/inbox"},
		{"subpath site", tfeCfg("https://x.example/mm/"), "t1", team, nil, "https://x.example/mm/acme/inbox"},
		{"empty team id", tfeCfg("https://x.example"), "", nil, nil, "https://x.example"},
		{"get team error", tfeCfg("https://x.example"), "t1", nil, model.NewAppError("GetTeam", "x", nil, "", 404), "https://x.example"},
		{"get team nil nil", tfeCfg("https://x.example"), "t1", nil, nil, "https://x.example"},
		{"empty site url", tfeCfg(""), "t1", team, nil, ""},
		{"nil config", nil, "t1", team, nil, ""},
		{"nil site url", &model.Config{}, "t1", team, nil, ""},
	}
	for _, c := range cases {
		e := tfeSetup(t, 200, c.cfg, "77", nil)
		if c.want != "" && c.teamID != "" {
			e.api.On("GetTeam", c.teamID).Return(c.team, c.teamErr)
		}
		e.p.forwardTelegram("u1", &store.InboxItem{Kind: "mention", TeamID: c.teamID, Snippet: "s"})
		require.Len(t, e.bot.texts(), 1, c.name)
		lines := strings.Split(e.bot.texts()[0], "\n")
		if c.want == "" {
			assert.Equal(t, []string{"New mention in Sticky Pigeon", "s"}, lines, c.name)
			e.api.AssertNotCalled(t, "GetTeam", mock.Anything)
		} else {
			assert.Equal(t, []string{"New mention in Sticky Pigeon", "s", c.want}, lines, c.name)
		}
		if c.teamID == "" {
			e.api.AssertNotCalled(t, "GetTeam", mock.Anything)
		}
		assert.Empty(t, e.logs(), c.name)
	}
}

func TestForwardEdgeNoLeak(t *testing.T) {
	e := tfeSetup(t, 200, tfeCfg("https://x.example"), "77", nil)
	e.api.On("GetTeam", "t1").Return(&model.Team{Id: "t1", Name: "acme", DisplayName: "SECRET-TEAM-DISPLAY"}, nil)
	it := &store.InboxItem{
		ID: "SECRET-ID", UserID: "u1", Kind: "issue", TeamID: "t1", ChannelID: "SECRET-CHAN", PostID: "SECRET-POST",
		RootID: "SECRET-ROOT", ActivityID: "SECRET-ACT", ActorID: "SECRET-ACTOR", Snippet: "snip",
		IssueKey: "SECRET-KEY", IssueTitle: "SECRET-ISSUE", Changes: json.RawMessage(`{"title":"SECRET-CHG"}`),
		ActivityKind: "SECRET-AK", DocID: "SECRET-DOC", DocTitle: "SECRET-DOCT", EventID: "SECRET-EV", EventTitle: "SECRET-EVT",
	}
	e.p.forwardTelegram("u1", it)
	require.Len(t, e.bot.texts(), 1)
	text := e.bot.texts()[0]
	assert.Equal(t, "New issue update in Sticky Pigeon\nsnip\nhttps://x.example/acme/inbox", text)
	assert.NotContains(t, text, "SECRET")
	assert.NotContains(t, text, "u1")
	assert.Empty(t, e.logs(), "no unexpected API call (a panic would be logged by recoverHook)")
}

func TestForwardEdgeNoSendWhenDisabledOrUnlinked(t *testing.T) {
	t.Run("disabled makes no KV or config call", func(t *testing.T) {
		p, api := apiPlugin(t)
		bot := tgeNewBot(t, 200, nil)
		p.forwardTelegram("u1", &store.InboxItem{Kind: "mention", Snippet: "x"})
		assert.Zero(t, bot.n.Load())
		api.AssertNotCalled(t, "KVGet", mock.Anything)
		api.AssertNotCalled(t, "GetConfig")
	})
	for name, ret := range map[string][2]any{
		"no key":        {nil, nil},
		"empty value":   {[]byte{}, nil},
		"corrupt value": {[]byte("abc"), nil},
		"kv error":      {nil, model.NewAppError("KVGet", "x", nil, "", 500)},
	} {
		p, api := apiPlugin(t)
		bot := tgeNewBot(t, 200, nil)
		p.tg.Store(bot.state())
		api.On("KVGet", tgChatKey("u1")).Return(ret[0], ret[1])
		p.forwardTelegram("u1", &store.InboxItem{Kind: "mention", Snippet: "x"})
		assert.Zero(t, bot.n.Load(), name)
		api.AssertNotCalled(t, "GetConfig")
	}
}

func TestForwardEdgeErrorStatuses(t *testing.T) {
	t.Run("403 unlinks", func(t *testing.T) {
		e := tfeSetup(t, 403, tfeCfg("https://x.example"), "77", nil)
		e.api.On("KVDelete", tgUserKey(77)).Return(nil).Once()
		e.api.On("KVDelete", tgChatKey("u1")).Return(nil).Once()
		e.p.forwardTelegram("u1", &store.InboxItem{Kind: "mention"})
		assert.EqualValues(t, 1, e.bot.n.Load(), "no retry")
		e.api.AssertCalled(t, "KVDelete", tgChatKey("u1"))
		e.api.AssertCalled(t, "KVDelete", tgUserKey(77))
		e.noLeakLogs(t)
	})
	t.Run("403 unlink failure logs without token", func(t *testing.T) {
		e := tfeSetup(t, 403, tfeCfg("https://x.example"), "77", nil)
		e.api.On("KVDelete", tgUserKey(77)).Return(model.NewAppError("KVDelete", "x", nil, "", 500))
		e.p.forwardTelegram("u1", &store.InboxItem{Kind: "mention"})
		require.NotEmpty(t, e.logs())
		e.noLeakLogs(t)
	})
	for _, status := range []int{400, 401, 404, 429, 500, 502, 503} {
		e := tfeSetup(t, status, tfeCfg("https://x.example"), "77", nil)
		e.api.On("KVDelete", mock.Anything).Return(nil).Maybe()
		e.p.forwardTelegram("u1", &store.InboxItem{Kind: "mention", Snippet: "x"})
		assert.EqualValues(t, 1, e.bot.n.Load(), "%d: one attempt, no retry", status)
		require.Len(t, e.logs(), 1, status)
		assert.Contains(t, e.logs()[0], "send failed", status)
		e.noLeakLogs(t)
		e.api.AssertNotCalled(t, "KVDelete", mock.Anything)
	}
	t.Run("unreachable bot api", func(t *testing.T) {
		e := tfeSetup(t, 200, tfeCfg("https://x.example"), "77", nil)
		e.bot.srv.Close()
		e.p.forwardTelegram("u1", &store.InboxItem{Kind: "mention"})
		require.Len(t, e.logs(), 1)
		e.noLeakLogs(t)
		e.api.AssertNotCalled(t, "KVDelete", mock.Anything)
	})
}

func TestForwardEdgePublishRouting(t *testing.T) {
	e := tfeSetup(t, 200, tfeCfg("https://x.example"), "77", nil)
	e.api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return()
	it := &store.InboxItem{Kind: "mention", Snippet: "x"}
	e.p.publishToUser("inbox_items", "u1", map[string]any{"item": it})
	e.p.publishToUser("Inbox_item", "u1", map[string]any{"item": it})
	e.p.publishToUser("issue_updated", "u1", map[string]any{"item": it})
	e.p.publishToUser("inbox_read", "u1", map[string]any{"item": it})
	e.p.publishToUser("inbox_item", "u1", map[string]any{"item": *it})
	e.p.publishToUser("inbox_item", "u1", map[string]any{"item": map[string]any{"kind": "mention"}})
	e.p.publishToUser("inbox_item", "u1", map[string]any{"items": it})
	e.p.publishToUser("inbox_item", "u1", map[string]any{"item": []*store.InboxItem{it}})
	e.p.publishToUser("inbox_item", "u1", nil)
	e.p.publishToUser("inbox_item", "", map[string]any{"item": it})
	assert.Never(t, func() bool { return e.bot.n.Load() > 0 }, 300*time.Millisecond, 10*time.Millisecond)
	e.api.AssertNumberOfCalls(t, "PublishWebSocketEvent", 9)

	// Several items forward once each.
	for i := 0; i < 5; i++ {
		e.p.publishToUser("inbox_item", "u1", map[string]any{"item": &store.InboxItem{Kind: "reply"}})
	}
	require.Eventually(t, func() bool { return e.bot.n.Load() == 5 }, 3*time.Second, 5*time.Millisecond)
}

func TestForwardEdgeNeverBlocksPublish(t *testing.T) {
	hold := make(chan struct{})
	var once sync.Once
	release := func() { once.Do(func() { close(hold) }) }
	e := tfeSetup(t, 200, tfeCfg("https://x.example"), "77", hold)
	t.Cleanup(release) // runs before the bot server closes
	e.api.On("PublishWebSocketEvent", "inbox_item", mock.Anything, mock.Anything).Return()
	var done atomic.Bool
	go func() {
		e.p.publishToUser("inbox_item", "u1", map[string]any{"item": &store.InboxItem{Kind: "mention"}})
		done.Store(true)
	}()
	require.Eventually(t, func() bool { return e.bot.n.Load() == 1 }, 3*time.Second, 5*time.Millisecond, "Telegram request in flight")
	require.Eventually(t, done.Load, 2*time.Second, 5*time.Millisecond, "publishToUser blocked on a slow Telegram server")
	e.api.AssertCalled(t, "PublishWebSocketEvent", "inbox_item", mock.Anything, mock.Anything)
	release()
}

func TestForwardEdgePanicRecovered(t *testing.T) {
	e := tfeSetup(t, 200, tfeCfg("https://x.example"), "77", nil)
	e.api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return()
	e.p.publishToUser("inbox_item", "u1", map[string]any{"item": (*store.InboxItem)(nil)})
	require.Eventually(t, func() bool {
		for _, l := range e.logs() {
			if strings.Contains(l, "hook panicked") && strings.Contains(l, "forwardTelegram") {
				return true
			}
		}
		return false
	}, 3*time.Second, 5*time.Millisecond)
	assert.Zero(t, e.bot.n.Load())
	e.api.AssertNumberOfCalls(t, "PublishWebSocketEvent", 1)
}
