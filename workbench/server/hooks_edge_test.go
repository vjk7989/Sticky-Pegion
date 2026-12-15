package main

import (
	"bytes"
	"context"
	"encoding/gob"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	hkCarol = "carolcarolcarolcarolcaro1"
	hkBot   = "botbotbotbotbotbotbotbot1"
)

// hkAllowLogs accepts LogError calls of any arity used by the hooks.
func hkAllowLogs(api interface {
	On(string, ...any) *mock.Call
}) {
	for n := 1; n <= 7; n++ {
		args := make([]any, n)
		for i := range args {
			args[i] = mock.Anything
		}
		api.On("LogError", args...).Return().Maybe()
	}
}

// hkLookups records every GetUsersByUsernames call and answers with users.
func hkLookups(api interface {
	On(string, ...any) *mock.Call
}, users []*model.User) *[][]string {
	var got [][]string
	api.On("GetUsersByUsernames", mock.Anything).Run(func(a mock.Arguments) {
		got = append(got, append([]string(nil), a.Get(0).([]string)...))
	}).Return(users, nil).Maybe()
	return &got
}

// hkPublished records every PublishWebSocketEvent call.
type hkPub struct {
	event   string
	payload map[string]any
	userID  string
}

func hkPublishes(api interface {
	On(string, ...any) *mock.Call
}) *[]hkPub {
	var got []hkPub
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		got = append(got, hkPub{a.String(0), a.Get(1).(map[string]any), a.Get(2).(*model.WebsocketBroadcast).UserId})
	}).Return().Maybe()
	return &got
}

func hkUsers(fi *fakeInbox) []string {
	var ids []string
	for _, batch := range fi.upserted {
		for _, it := range batch {
			ids = append(ids, it.UserID+":"+it.Kind)
		}
	}
	return ids
}

func hkFlat(calls [][]string) []string {
	var out []string
	for _, c := range calls {
		out = append(out, c...)
	}
	return out
}

// --- mention parsing edges -------------------------------------------------

func TestHkSpecialMentionsNotLookedUp(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	got := hkLookups(api, nil)

	p.MessageHasBeenPosted(nil, hookPost("hey @channel @here @all"))

	names := hkFlat(*got)
	for _, special := range []string{"channel", "here", "all"} {
		assert.NotContains(t, names, special, "@%s is a broadcast keyword, not a username", special)
	}
	assert.Empty(t, fi.upserted)
}

func TestHkMentionPunctuation(t *testing.T) {
	cases := map[string]string{
		"trailing dot":   "thanks @alice.",
		"trailing dots":  "thanks @alice...",
		"trailing comma": "@alice, please look",
		"parentheses":    "(cc @alice)",
		"colon":          "@alice: ping",
	}
	for name, msg := range cases {
		t.Run(name, func(t *testing.T) {
			p, api, fi, _ := hookPlugin(t)
			api.On("GetChannel", hChan).Return(teamChannel(), nil)
			got := hkLookups(api, []*model.User{{Id: hAlice, Username: "alice"}})
			api.On("HasPermissionToChannel", hAlice, hChan, model.PermissionReadChannel).Return(true)
			hkPublishes(api)

			p.MessageHasBeenPosted(nil, hookPost(msg))

			assert.Equal(t, [][]string{{"alice"}}, *got)
			assert.Equal(t, []string{hAlice + ":mention"}, hkUsers(fi))
		})
	}
}

func TestHkEmailIsNotMention(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	got := hkLookups(api, []*model.User{{Id: hAlice, Username: "user.com"}})
	api.On("HasPermissionToChannel", mock.Anything, mock.Anything, mock.Anything).Return(true).Maybe()
	hkPublishes(api)

	p.MessageHasBeenPosted(nil, hookPost("mail me at a@user.com"))

	assert.Empty(t, *got, "an email address must not be treated as an @mention")
	assert.Empty(t, fi.upserted)
}

func TestHkUppercaseMentionMatchesLowercaseUser(t *testing.T) {
	// Mattermost usernames are lowercase and core mention matching is case-insensitive.
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	got := hkLookups(api, []*model.User{{Id: hAlice, Username: "alice"}})
	api.On("HasPermissionToChannel", hAlice, hChan, model.PermissionReadChannel).Return(true).Maybe()
	hkPublishes(api)

	p.MessageHasBeenPosted(nil, hookPost("ping @Alice"))

	assert.Equal(t, [][]string{{"alice"}}, *got, "@Alice should look up alice")
	assert.Equal(t, []string{hAlice + ":mention"}, hkUsers(fi))
}

func TestHkMentionInCodeIgnored(t *testing.T) {
	// Core Mattermost does not notify for @mentions inside inline or fenced code.
	cases := map[string]string{
		"inline": "run `@alice` here",
		"fenced": "```\n@alice\n```",
	}
	for name, msg := range cases {
		t.Run(name, func(t *testing.T) {
			p, api, fi, _ := hookPlugin(t)
			api.On("GetChannel", hChan).Return(teamChannel(), nil)
			got := hkLookups(api, []*model.User{{Id: hAlice, Username: "alice"}})
			api.On("HasPermissionToChannel", mock.Anything, mock.Anything, mock.Anything).Return(true).Maybe()
			hkPublishes(api)

			p.MessageHasBeenPosted(nil, hookPost(msg))

			assert.Empty(t, *got, "@mention inside code must not be looked up")
			assert.Empty(t, fi.upserted)
		})
	}
}

func TestHkMentionCapTwentyOfTwentyOne(t *testing.T) {
	p, api, _, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	got := hkLookups(api, nil)
	var b strings.Builder
	for i := 0; i < 21; i++ {
		b.WriteString("@u")
		b.WriteByte(byte('a' + i))
		b.WriteByte(' ')
	}

	p.MessageHasBeenPosted(nil, hookPost(b.String()))

	require.Len(t, *got, 1, "one batched lookup")
	assert.Len(t, (*got)[0], 20)
	assert.Equal(t, "ua", (*got)[0][0])
	assert.Equal(t, "ut", (*got)[0][19])
	assert.NotContains(t, (*got)[0], "uu")
}

func TestHkMentionCapCountsDistinctNames(t *testing.T) {
	// 20 repeats of one name plus a second name: both are looked up.
	p, api, _, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	got := hkLookups(api, nil)

	p.MessageHasBeenPosted(nil, hookPost(strings.Repeat("@alice ", 25)+"@bob"))

	assert.Equal(t, [][]string{{"alice", "bob"}}, *got)
}

func TestHkMentionBotUser(t *testing.T) {
	// Spec is silent on bots; current behaviour: a bot with read access gets an item.
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	hkLookups(api, []*model.User{{Id: hkBot, Username: "helper", IsBot: true}})
	api.On("HasPermissionToChannel", hkBot, hChan, model.PermissionReadChannel).Return(true)
	hkPublishes(api)

	p.MessageHasBeenPosted(nil, hookPost("@helper do it"))

	assert.Equal(t, []string{hkBot + ":mention"}, hkUsers(fi))
}

func TestHkSelfMentionNoItemNoPermissionCheck(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	hkLookups(api, []*model.User{{Id: hAuthor, Username: "me"}})
	// no HasPermissionToChannel expectation: a call fails the test

	p.MessageHasBeenPosted(nil, hookPost("note to @me"))

	assert.Empty(t, fi.upserted)
}

func TestHkDeactivatedAndNilUsersDropped(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	hkLookups(api, []*model.User{nil, {Id: hAlice, Username: "alice", DeleteAt: 1}, {Id: hBob, Username: "bob"}})
	api.On("HasPermissionToChannel", hBob, hChan, model.PermissionReadChannel).Return(true)
	hkPublishes(api)

	p.MessageHasBeenPosted(nil, hookPost("@alice @bob"))

	assert.Equal(t, []string{hBob + ":mention"}, hkUsers(fi))
}

// --- replies -----------------------------------------------------------------

func hkReply(msg string) *model.Post {
	post := hookPost(msg)
	post.RootId = hRoot
	return post
}

func TestHkUserLookupErrorRepliesStillProcessed(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	hkAllowLogs(api)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	api.On("GetUsersByUsernames", []string{"alice"}).Return(nil, model.NewAppError("x", "id", nil, "", 500))
	api.On("GetThreadFollowers", hRoot).Return([]string{hBob}, nil)
	api.On("GetPost", hRoot).Return(&model.Post{Id: hRoot, UserId: hkCarol}, nil)
	api.On("HasPermissionToChannel", mock.Anything, mock.Anything, mock.Anything).Return(true).Maybe()
	hkPublishes(api)

	p.MessageHasBeenPosted(nil, hkReply("@alice look"))

	assert.Equal(t, []string{hBob + ":reply", hkCarol + ":reply"}, hkUsers(fi))
}

func TestHkRootPostErrorFollowersStillProcessed(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	hkAllowLogs(api)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	api.On("GetThreadFollowers", hRoot).Return([]string{hBob}, nil)
	api.On("GetPost", hRoot).Return(nil, model.NewAppError("x", "deleted", nil, "", 404))
	api.On("HasPermissionToChannel", mock.Anything, mock.Anything, mock.Anything).Return(true).Maybe()
	hkPublishes(api)

	p.MessageHasBeenPosted(nil, hkReply("reply"))

	assert.Equal(t, []string{hBob + ":reply"}, hkUsers(fi))
}

func TestHkRootPostNilNoPanic(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	api.On("GetThreadFollowers", hRoot).Return(nil, nil)
	api.On("GetPost", hRoot).Return(nil, nil)

	assert.NotPanics(t, func() { p.MessageHasBeenPosted(nil, hkReply("reply")) })
	assert.Empty(t, fi.upserted)
}

func TestHkReplyByRootAuthorNoSelfItem(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	api.On("GetThreadFollowers", hRoot).Return([]string{hAuthor, hAlice, hAlice, ""}, nil)
	api.On("GetPost", hRoot).Return(&model.Post{Id: hRoot, UserId: hAuthor}, nil)
	api.On("HasPermissionToChannel", mock.Anything, mock.Anything, mock.Anything).Return(true).Maybe()
	hkPublishes(api)

	p.MessageHasBeenPosted(nil, hkReply("my own thread"))

	assert.Equal(t, []string{hAlice + ":reply"}, hkUsers(fi), "no self item, duplicate and blank followers collapsed")
}

func TestHkRootAuthorAlsoFollowerAndMentionedOneMention(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	hkLookups(api, []*model.User{{Id: hAlice, Username: "alice"}})
	api.On("HasPermissionToChannel", hAlice, hChan, model.PermissionReadChannel).Return(true)
	api.On("GetThreadFollowers", hRoot).Return([]string{hAlice}, nil)
	api.On("GetPost", hRoot).Return(&model.Post{Id: hRoot, UserId: hAlice}, nil)
	pubs := hkPublishes(api)

	p.MessageHasBeenPosted(nil, hkReply("@alice see"))

	assert.Equal(t, []string{hAlice + ":mention"}, hkUsers(fi))
	assert.Len(t, *pubs, 1)
}

func TestHkFollowerWithoutReadAccessDropped(t *testing.T) {
	// Privacy: a follower who left a private channel must not get the post snippet.
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(&model.Channel{Id: hChan, TeamId: teamID, Type: model.ChannelTypePrivate}, nil)
	api.On("GetThreadFollowers", hRoot).Return([]string{hBob}, nil)
	api.On("GetPost", hRoot).Return(&model.Post{Id: hRoot, UserId: hkCarol}, nil)
	api.On("HasPermissionToChannel", hBob, hChan, model.PermissionReadChannel).Return(false).Maybe()
	api.On("HasPermissionToChannel", hkCarol, hChan, model.PermissionReadChannel).Return(true).Maybe()
	hkPublishes(api)

	p.MessageHasBeenPosted(nil, hkReply("secret reply"))

	assert.NotContains(t, hkUsers(fi), hBob+":reply", "follower without read permission must not get a reply item")
	assert.Contains(t, hkUsers(fi), hkCarol+":reply")
}

// --- refs ------------------------------------------------------------------

func TestHkDMWithKeysNoRefs(t *testing.T) {
	for _, typ := range []model.ChannelType{model.ChannelTypeDirect, model.ChannelTypeGroup} {
		t.Run(string(typ), func(t *testing.T) {
			p, api, _, fr := hookPlugin(t)
			api.On("GetChannel", hChan).Return(&model.Channel{Id: hChan, Type: typ}, nil)

			p.MessageHasBeenPosted(nil, hookPost("TSK-1 is done"))
			p.MessageHasBeenUpdated(nil, hookPost("TSK-1 is done again"), hookPost("TSK-1 is done"))

			assert.Zero(t, fr.resolveCnt)
			assert.Empty(t, fr.replaced)
		})
	}
}

func TestHkTeamPostNoKeysStillReplacesEmpty(t *testing.T) {
	p, api, fi, fr := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)

	p.MessageHasBeenPosted(nil, hookPost("just text"))

	assert.Zero(t, fr.resolveCnt, "no keys means no resolve call")
	require.Len(t, fr.replaced, 1)
	assert.Empty(t, fr.replaced[0].ids)
	assert.Empty(t, fi.upserted)
}

func TestHkEditAddsMentionNoNewItem(t *testing.T) {
	p, api, fi, fr := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	// no GetUsersByUsernames / PublishWebSocketEvent expectations: a call fails the test

	p.MessageHasBeenUpdated(&plugin.Context{}, hookPost("now @alice and @bob"), hookPost("before"))

	assert.Empty(t, fi.upserted)
	assert.Equal(t, "now @alice and @bob", fi.snippet[hPost])
	require.Len(t, fr.replaced, 1)
}

func TestHkEditRemovesKeysClearsRefs(t *testing.T) {
	p, api, _, fr := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)

	p.MessageHasBeenUpdated(nil, hookPost("nothing here"), hookPost("TSK-1"))

	require.Len(t, fr.replaced, 1)
	assert.Equal(t, "post", fr.replaced[0].kind)
	assert.Empty(t, fr.replaced[0].ids)
}

// --- publish ----------------------------------------------------------------

func TestHkPublishOnlyReturnedItems(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	hkLookups(api, []*model.User{{Id: hAlice, Username: "alice"}, {Id: hBob, Username: "bob"}})
	api.On("HasPermissionToChannel", mock.Anything, hChan, model.PermissionReadChannel).Return(true)
	fi.ret = func(items []*store.InboxItem) []*store.InboxItem { return items[1:] } // alice was a duplicate
	pubs := hkPublishes(api)

	p.MessageHasBeenPosted(nil, hookPost("@alice @bob"))

	require.Len(t, *pubs, 1)
	assert.Equal(t, hBob, (*pubs)[0].userID)
	assert.Equal(t, "inbox_item", (*pubs)[0].event)
}

func TestHkPublishNoneWhenAllDuplicates(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	hkLookups(api, []*model.User{{Id: hAlice, Username: "alice"}})
	api.On("HasPermissionToChannel", hAlice, hChan, model.PermissionReadChannel).Return(true)
	fi.ret = func([]*store.InboxItem) []*store.InboxItem { return nil }
	// no PublishWebSocketEvent expectation

	p.MessageHasBeenPosted(nil, hookPost("@alice"))

	assert.Len(t, fi.upserted, 1)
}

func TestHkPublishSkipsReturnedItemWithBlankUser(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	hkAllowLogs(api)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	hkLookups(api, []*model.User{{Id: hAlice, Username: "alice"}})
	api.On("HasPermissionToChannel", hAlice, hChan, model.PermissionReadChannel).Return(true)
	fi.ret = func([]*store.InboxItem) []*store.InboxItem { return []*store.InboxItem{{UserID: " "}} }
	pubs := hkPublishes(api)

	p.MessageHasBeenPosted(nil, hookPost("@alice"))

	assert.Empty(t, *pubs, "blank user id must never broadcast")
}

func TestHkPublishPayloadWireSafe(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	hkLookups(api, []*model.User{{Id: hAlice, Username: "alice"}})
	api.On("HasPermissionToChannel", hAlice, hChan, model.PermissionReadChannel).Return(true)
	fi.ret = func(items []*store.InboxItem) []*store.InboxItem {
		items[0].ID, items[0].CreateAt, items[0].Changes = "itemid", 42, []byte(`{"a":1}`)
		return items
	}
	pubs := hkPublishes(api)

	p.MessageHasBeenPosted(nil, hookPost("@alice look"))

	require.Len(t, *pubs, 1)
	payload := (*pubs)[0].payload
	item, ok := payload["item"].(map[string]any)
	require.True(t, ok, "item must be a plain map, got %T", payload["item"])
	assert.Equal(t, hAlice, item["user_id"])
	assert.Equal(t, "itemid", item["id"])
	assert.Equal(t, "mention", item["kind"])
	assert.Equal(t, hPost, item["post_id"])
	var buf bytes.Buffer
	require.NoError(t, gob.NewEncoder(&buf).Encode(payload), "payload must survive plugin RPC (gob)")
}

func TestHkPublishToUserBlankRefused(t *testing.T) {
	for _, u := range []string{"", " ", "\t\n"} {
		p, api, _, _ := hookPlugin(t)
		api.On("LogError", mock.Anything, "event", "inbox_item").Return().Once()
		// no PublishWebSocketEvent expectation

		p.publishToUser("inbox_item", u, map[string]any{"item": 1})
	}
}

func TestHkPublishToUserTargetsOnlyUser(t *testing.T) {
	p, api, _, _ := hookPlugin(t)
	api.On("PublishWebSocketEvent", "inbox_item", map[string]any{"item": "x"}, isBroadcastTo(hAlice)).Return().Once()

	p.publishToUser("inbox_item", hAlice, map[string]any{"item": "x"})
}

// --- snippet ----------------------------------------------------------------

func TestHkSnippetHundredKB(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	hkLookups(api, []*model.User{{Id: hAlice, Username: "alice"}})
	api.On("HasPermissionToChannel", hAlice, hChan, model.PermissionReadChannel).Return(true)
	hkPublishes(api)

	msg := "@alice " + strings.Repeat("é", 50*1024) // 100 KB of 2-byte runes
	p.MessageHasBeenPosted(nil, hookPost(msg))

	require.Len(t, fi.upserted, 1)
	s := fi.upserted[0][0].Snippet
	assert.Equal(t, 300, utf8.RuneCountInString(s))
	assert.True(t, utf8.ValidString(s))
	assert.True(t, strings.HasPrefix(s, "@alice é"))
}

func TestHkSnippetBoundaries(t *testing.T) {
	assert.Equal(t, "", snippetOf(""))
	assert.Equal(t, strings.Repeat("a", 299), snippetOf(strings.Repeat("a", 299)))
	assert.Equal(t, strings.Repeat("a", 300), snippetOf(strings.Repeat("a", 300)))
	assert.Equal(t, strings.Repeat("a", 300), snippetOf(strings.Repeat("a", 301)))
	// NULs are dropped before the cut, so they do not use up the budget
	assert.Equal(t, 300, utf8.RuneCountInString(snippetOf(strings.Repeat("\x00a", 400))))
	assert.Equal(t, "", snippetOf("\x00\x00"))
	// 4-byte runes are never split
	s := snippetOf(strings.Repeat("😀", 301))
	assert.True(t, utf8.ValidString(s))
	assert.Equal(t, 300, utf8.RuneCountInString(s))
}

func TestHkSnippetSanitizedInStoreCalls(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	hkLookups(api, []*model.User{{Id: hAlice, Username: "alice"}})
	api.On("HasPermissionToChannel", hAlice, hChan, model.PermissionReadChannel).Return(true)
	hkPublishes(api)

	p.MessageHasBeenPosted(nil, hookPost("@alice a\x00b\xffc"))
	p.MessageHasBeenUpdated(nil, hookPost("x\x00y\xfe"), hookPost("@alice"))

	require.Len(t, fi.upserted, 1)
	assert.Equal(t, "@alice ab�c", fi.upserted[0][0].Snippet)
	assert.Equal(t, "xy�", fi.snippet[hPost])
}

// --- guards and robustness -------------------------------------------------

func TestHkGuards(t *testing.T) {
	p, _, fi, fr := hookPlugin(t) // no API expectations
	assert.NotPanics(t, func() {
		p.MessageHasBeenPosted(nil, nil)
		p.MessageHasBeenUpdated(nil, nil, nil)
		p.MessageHasBeenDeleted(nil, nil)
		p.MessageHasBeenPosted(&plugin.Context{}, hookPost(" \n\t "))
		sys := hookPost("joined @alice TSK-1")
		sys.Type = model.PostTypeJoinChannel
		p.MessageHasBeenPosted(nil, sys)
		p.MessageHasBeenUpdated(nil, sys, sys)
	})
	assert.Empty(t, fi.upserted)
	assert.Empty(t, fi.snippet)
	assert.Empty(t, fr.replaced)
	assert.Empty(t, fr.deleted)
}

func TestHkNilStoresNoAPICalls(t *testing.T) {
	p, _, _, _ := hookPlugin(t)
	p.inbox = nil
	assert.NotPanics(t, func() {
		p.MessageHasBeenPosted(nil, hookPost("@alice TSK-1"))
		p.MessageHasBeenUpdated(nil, hookPost("@alice TSK-1"), nil)
		p.MessageHasBeenDeleted(nil, hookPost("x"))
	})
	p2, _, _, _ := hookPlugin(t)
	p2.refs = nil
	assert.NotPanics(t, func() {
		p2.MessageHasBeenPosted(nil, hookPost("@alice TSK-1"))
		p2.MessageHasBeenDeleted(nil, hookPost("x"))
	})
}

func TestHkDeletedRemovesEvenSystemOrEmpty(t *testing.T) {
	p, _, fi, fr := hookPlugin(t)
	post := hookPost("")
	post.Type = model.PostTypeJoinChannel

	p.MessageHasBeenDeleted(&plugin.Context{}, post)

	assert.Equal(t, []string{hPost}, fr.deleted)
	assert.Equal(t, []string{hPost}, fi.deleted)
}

type hkPanicRefs struct{ fakeRefs }

func (hkPanicRefs) ReplaceRefs(context.Context, string, string, string, string, []string) error {
	panic("store blew up")
}

func TestHkStorePanicRecovered(t *testing.T) {
	// A panic in a hook kills the plugin process; the hook should recover and log.
	p, api, _, _ := hookPlugin(t)
	hkAllowLogs(api)
	api.On("GetChannel", hChan).Return(teamChannel(), nil).Maybe()
	p.refs = &hkPanicRefs{}

	assert.NotPanics(t, func() { p.MessageHasBeenPosted(nil, hookPost("TSK-1")) },
		"hooks have no recover(); a panicking store crashes the plugin")
}
