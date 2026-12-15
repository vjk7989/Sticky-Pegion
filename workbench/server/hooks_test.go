package main

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

type fakeInbox struct {
	upserted [][]*store.InboxItem
	ret      func([]*store.InboxItem) []*store.InboxItem
	err      error
	snippet  map[string]string
	deleted  []string
}

func (f *fakeInbox) UpsertPostItems(_ context.Context, items []*store.InboxItem) ([]*store.InboxItem, error) {
	f.upserted = append(f.upserted, items)
	if f.err != nil {
		return nil, f.err
	}
	if f.ret != nil {
		return f.ret(items), nil
	}
	return items, nil
}
func (f *fakeInbox) UpdatePostSnippet(_ context.Context, id, s string) error {
	if f.snippet == nil {
		f.snippet = map[string]string{}
	}
	f.snippet[id] = s
	return f.err
}
func (f *fakeInbox) DeletePostItems(_ context.Context, id string) error {
	f.deleted = append(f.deleted, id)
	return f.err
}

type fakeRefs struct {
	resolved   map[string]string
	resolveErr error
	replaceErr error
	replaced   []replaceCall
	resolveCnt int
	deleted    []string
	deleteErr  error
}
type replaceCall struct {
	kind, source, team, channel string
	ids                         []string
}

func (f *fakeRefs) ResolveIssueKeys(_ context.Context, _ string, _ []string) (map[string]string, error) {
	f.resolveCnt++
	return f.resolved, f.resolveErr
}
func (f *fakeRefs) ReplaceRefs(_ context.Context, kind, src, team, ch string, ids []string) error {
	f.replaced = append(f.replaced, replaceCall{kind, src, team, ch, ids})
	return f.replaceErr
}
func (f *fakeRefs) DeleteRefsBySource(_ context.Context, _, id string) error {
	f.deleted = append(f.deleted, id)
	return f.deleteErr
}

const (
	hAuthor = "authorauthorauthorauthor1"
	hAlice  = "alicealicealicealicealic1"
	hBob    = "bobbobbobbobbobbobbobbob1"
	hRoot   = "rootrootrootrootrootroot1"
	hChan   = "chanchanchanchanchanchan1"
	hPost   = "postpostpostpostpostpost1"
	hIssue  = "issueissueissueissueissu1"
)

func hookPlugin(t *testing.T) (*Plugin, *plugintest.API, *fakeInbox, *fakeRefs) {
	api := &plugintest.API{}
	t.Cleanup(func() { api.AssertExpectations(t) })
	p := &Plugin{}
	p.SetAPI(api)
	fi, fr := &fakeInbox{}, &fakeRefs{resolved: map[string]string{"TSK-1": hIssue}}
	p.inbox, p.refs = fi, fr
	return p, api, fi, fr
}

func hookPost(msg string) *model.Post {
	return &model.Post{Id: hPost, UserId: hAuthor, ChannelId: hChan, Message: msg}
}

func teamChannel() *model.Channel {
	return &model.Channel{Id: hChan, TeamId: teamID, Type: model.ChannelTypeOpen}
}

func isBroadcastTo(u string) any {
	return mock.MatchedBy(func(b *model.WebsocketBroadcast) bool { return b.UserId == u && b.TeamId == "" && b.ChannelId == "" })
}

func TestPostedRefsAndMentions(t *testing.T) {
	p, api, fi, fr := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	api.On("GetUsersByUsernames", []string{"alice", "bob", "ghost"}).Return([]*model.User{
		{Id: hAlice, Username: "alice"},
		{Id: hBob, Username: "bob"},
		{Id: hAuthor, Username: "me"},
		{Id: "deactivated", Username: "old", DeleteAt: 5},
	}, nil)
	api.On("HasPermissionToChannel", hAlice, hChan, model.PermissionReadChannel).Return(true)
	api.On("HasPermissionToChannel", hBob, hChan, model.PermissionReadChannel).Return(false)
	api.On("PublishWebSocketEvent", "inbox_item", mock.Anything, isBroadcastTo(hAlice)).Return()

	p.MessageHasBeenPosted(nil, hookPost("see TSK-1 TSK-9 @alice @bob. @alice @ghost"))

	require.Len(t, fr.replaced, 1)
	assert.Equal(t, replaceCall{"post", hPost, teamID, hChan, []string{hIssue}}, fr.replaced[0])
	require.Len(t, fi.upserted, 1)
	require.Len(t, fi.upserted[0], 1)
	it := fi.upserted[0][0]
	assert.Equal(t, "mention", it.Kind)
	assert.Equal(t, hAlice, it.UserID)
	assert.Equal(t, teamID, it.TeamID)
	assert.Equal(t, hChan, it.ChannelID)
	assert.Equal(t, hPost, it.PostID)
	assert.Equal(t, hAuthor, it.ActorID)
}

func TestPostedDMNoRefsButMentions(t *testing.T) {
	p, api, fi, fr := hookPlugin(t)
	api.On("GetChannel", hChan).Return(&model.Channel{Id: hChan, Type: model.ChannelTypeDirect}, nil)
	api.On("GetUsersByUsernames", []string{"alice"}).Return([]*model.User{{Id: hAlice}}, nil)
	api.On("HasPermissionToChannel", hAlice, hChan, model.PermissionReadChannel).Return(true)
	api.On("PublishWebSocketEvent", "inbox_item", mock.Anything, isBroadcastTo(hAlice)).Return()

	p.MessageHasBeenPosted(nil, hookPost("TSK-1 @alice"))
	assert.Empty(t, fr.replaced)
	assert.Zero(t, fr.resolveCnt)
	require.Len(t, fi.upserted, 1)
	assert.Equal(t, "", fi.upserted[0][0].TeamID)
}

func TestPostedReplyRecipientsAndMentionBeatsReply(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	api.On("GetUsersByUsernames", []string{"alice"}).Return([]*model.User{{Id: hAlice}}, nil)
	api.On("HasPermissionToChannel", hAlice, hChan, model.PermissionReadChannel).Return(true)
	api.On("HasPermissionToChannel", hBob, hChan, model.PermissionReadChannel).Return(true)
	api.On("GetThreadFollowers", hRoot).Return([]string{hAlice, hBob, hAuthor}, nil)
	api.On("GetPost", hRoot).Return(&model.Post{Id: hRoot, UserId: hAuthor}, nil)
	api.On("PublishWebSocketEvent", "inbox_item", mock.Anything, mock.Anything).Return()

	post := hookPost("hello @alice")
	post.RootId = hRoot
	p.MessageHasBeenPosted(nil, post)

	require.Len(t, fi.upserted, 1)
	got := map[string]string{}
	for _, it := range fi.upserted[0] {
		got[it.UserID] = it.Kind
		assert.Equal(t, hRoot, it.RootID)
	}
	assert.Equal(t, map[string]string{hAlice: "mention", hBob: "reply"}, got)
}

func TestPostedReplyToRootAuthorAndFollowerError(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	api.On("GetThreadFollowers", hRoot).Return(nil, model.NewAppError("x", "id", nil, "", 500))
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Return()
	api.On("GetPost", hRoot).Return(&model.Post{Id: hRoot, UserId: hBob}, nil)
	api.On("HasPermissionToChannel", hBob, hChan, model.PermissionReadChannel).Return(true)
	api.On("PublishWebSocketEvent", "inbox_item", mock.Anything, isBroadcastTo(hBob)).Return()

	post := hookPost("a reply")
	post.RootId = hRoot
	p.MessageHasBeenPosted(nil, post)
	require.Len(t, fi.upserted, 1)
	require.Len(t, fi.upserted[0], 1)
	assert.Equal(t, hBob, fi.upserted[0][0].UserID)
	assert.Equal(t, "reply", fi.upserted[0][0].Kind)
}

func TestPostedIgnored(t *testing.T) {
	sys := hookPost("@alice joined")
	sys.Type = model.PostTypeJoinChannel
	for name, post := range map[string]*model.Post{"system": sys, "empty": hookPost(""), "blank": hookPost("  \n"), "nil": nil} {
		p, _, fi, fr := hookPlugin(t) // no API expectations: any API call fails the test
		p.MessageHasBeenPosted(nil, post)
		p.MessageHasBeenUpdated(nil, post, nil)
		assert.Empty(t, fi.upserted, name)
		assert.Empty(t, fr.replaced, name)
		assert.Empty(t, fi.snippet, name)
	}
	p := &Plugin{} // nil stores: no API either
	p.MessageHasBeenPosted(nil, hookPost("TSK-1"))
	p.MessageHasBeenUpdated(nil, hookPost("TSK-1"), nil)
	p.MessageHasBeenDeleted(nil, hookPost("TSK-1"))
}

func TestPostedNoRecipientsNoUpsert(t *testing.T) {
	p, api, fi, fr := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	p.MessageHasBeenPosted(nil, hookPost("plain TSK-1"))
	assert.Empty(t, fi.upserted)
	require.Len(t, fr.replaced, 1)
}

func TestPostedPublishesOnlyReturnedItems(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	api.On("GetUsersByUsernames", mock.Anything).Return([]*model.User{{Id: hAlice}, {Id: hBob}}, nil)
	api.On("HasPermissionToChannel", mock.Anything, hChan, model.PermissionReadChannel).Return(true)
	fi.ret = func(in []*store.InboxItem) []*store.InboxItem { return in[:1] }
	api.On("PublishWebSocketEvent", "inbox_item", mock.MatchedBy(func(m map[string]any) bool {
		item, ok := m["item"].(map[string]any)
		return ok && item["user_id"] == hAlice && item["kind"] == "mention"
	}), isBroadcastTo(hAlice)).Return().Once()
	p.MessageHasBeenPosted(nil, hookPost("@alice @bob"))
}

func TestPostedSnippetTruncated(t *testing.T) {
	p, api, fi, _ := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	api.On("GetUsersByUsernames", mock.Anything).Return([]*model.User{{Id: hAlice}}, nil)
	api.On("HasPermissionToChannel", hAlice, hChan, model.PermissionReadChannel).Return(true)
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return()
	p.MessageHasBeenPosted(nil, hookPost("@alice "+strings.Repeat("é", 400)))
	assert.Len(t, []rune(fi.upserted[0][0].Snippet), 300)
}

func TestSnippetOfSanitizes(t *testing.T) {
	assert.Equal(t, "a\uFFFDb", snippetOf("a\xffb"))
	assert.Equal(t, "ab", snippetOf("a\x00b"))
	assert.Len(t, []rune(snippetOf(strings.Repeat("\x00\xffé", 400))), 300)
}

func TestPostedErrorsLoggedNoPanic(t *testing.T) {
	appErr := model.NewAppError("x", "id", nil, "", 500)
	logs := func(api *plugintest.API) {
		api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
		api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	}
	t.Run("channel error", func(t *testing.T) {
		p, api, fi, fr := hookPlugin(t)
		api.On("GetChannel", hChan).Return(nil, appErr)
		logs(api)
		p.MessageHasBeenPosted(nil, hookPost("TSK-1 @alice"))
		p.MessageHasBeenUpdated(nil, hookPost("TSK-1"), nil)
		assert.Empty(t, fi.upserted)
		assert.Empty(t, fr.replaced)
	})
	t.Run("store errors", func(t *testing.T) {
		p, api, fi, fr := hookPlugin(t)
		fr.resolveErr, fi.err = errors.New("boom"), errors.New("boom")
		api.On("GetChannel", hChan).Return(teamChannel(), nil)
		api.On("GetUsersByUsernames", mock.Anything).Return(nil, appErr)
		logs(api)
		p.MessageHasBeenPosted(nil, hookPost("TSK-1 @alice"))
		assert.Empty(t, fr.replaced)

		fr.resolveErr, fr.replaceErr = nil, errors.New("boom")
		fi.err = nil
		p.MessageHasBeenUpdated(nil, hookPost("TSK-1"), nil)
		fr.deleteErr, fi.err = errors.New("boom"), errors.New("boom")
		p.MessageHasBeenDeleted(nil, hookPost("TSK-1"))
		assert.Equal(t, []string{hPost}, fi.deleted, "second delete still runs after the first failed")
	})
	t.Run("upsert error", func(t *testing.T) {
		p, api, fi, _ := hookPlugin(t)
		fi.err = errors.New("boom")
		api.On("GetChannel", hChan).Return(teamChannel(), nil)
		api.On("GetUsersByUsernames", mock.Anything).Return([]*model.User{{Id: hAlice}}, nil)
		api.On("HasPermissionToChannel", hAlice, hChan, model.PermissionReadChannel).Return(true)
		logs(api)
		p.MessageHasBeenPosted(nil, hookPost("@alice"))
		require.Len(t, fi.upserted, 1) // attempted, no publish expected
	})
}

func TestUpdatedReplacesRefsAndSnippet(t *testing.T) {
	p, api, fi, fr := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	p.MessageHasBeenUpdated(nil, hookPost("now TSK-1 and @alice"), hookPost("old"))
	require.Len(t, fr.replaced, 1)
	assert.Equal(t, []string{hIssue}, fr.replaced[0].ids)
	assert.Equal(t, "now TSK-1 and @alice", fi.snippet[hPost])
	assert.Empty(t, fi.upserted)
}

func TestUpdatedRemovedKeysClearRefs(t *testing.T) {
	p, api, fi, fr := hookPlugin(t)
	api.On("GetChannel", hChan).Return(teamChannel(), nil)
	p.MessageHasBeenUpdated(nil, hookPost("no keys now"), nil)
	require.Len(t, fr.replaced, 1)
	assert.Empty(t, fr.replaced[0].ids)
	assert.Zero(t, fr.resolveCnt)
	assert.Equal(t, "no keys now", fi.snippet[hPost])
}

func TestUpdatedDMNoRefs(t *testing.T) {
	p, api, fi, fr := hookPlugin(t)
	api.On("GetChannel", hChan).Return(&model.Channel{Id: hChan, Type: model.ChannelTypeDirect}, nil)
	p.MessageHasBeenUpdated(nil, hookPost("TSK-1"), nil)
	assert.Empty(t, fr.replaced)
	assert.Equal(t, "TSK-1", fi.snippet[hPost])
}

func TestDeletedDropsRefsAndItems(t *testing.T) {
	p, _, fi, fr := hookPlugin(t)
	p.MessageHasBeenDeleted(nil, hookPost("whatever"))
	assert.Equal(t, []string{hPost}, fr.deleted)
	assert.Equal(t, []string{hPost}, fi.deleted)
}

func TestParseMentions(t *testing.T) {
	assert.Equal(t, []string{"a.b", "c-d_e", "x", "upper"}, parseMentions("@a.b. @c-d_e @x @a.b @UPPER"))
	assert.Empty(t, parseMentions("@. @"))
	var b strings.Builder
	for i := 0; i < 30; i++ {
		b.WriteString("@u")
		b.WriteString(strings.Repeat("a", i+1))
		b.WriteString(" ")
	}
	assert.Len(t, parseMentions(b.String()), 20)
}

func TestPublishToUser(t *testing.T) {
	t.Run("sends to the user only", func(t *testing.T) {
		p, api := apiPlugin(t)
		payload := map[string]any{"item": &store.InboxItem{ID: "i1", UserID: hAlice}}
		api.On("PublishWebSocketEvent", "inbox_item", mock.MatchedBy(func(m map[string]any) bool {
			_, isMap := m["item"].(map[string]any)
			return isMap
		}), isBroadcastTo(hAlice)).Return()
		p.publishToUser("inbox_item", hAlice, payload)
	})
	for _, u := range []string{"", "  ", "\t"} {
		p, api := apiPlugin(t)
		api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return()
		p.publishToUser("inbox_item", u, map[string]any{})
	}
}
