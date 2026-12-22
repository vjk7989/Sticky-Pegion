package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	cardGoneID = "gonegonegonegonegonegone11"
	cardBotID  = "botbotbotbotbotbotbotbot11"
)

// stagedCards is fakeCards whose writes report a stage entry.
type stagedCards struct {
	*fakeCards
	entry *store.StageEntry
	calls *[]string
}

func (f stagedCards) CreateCard(_ context.Context, c *store.Card) (*store.StageEntry, error) {
	*f.calls = append(*f.calls, "write")
	c.ID, c.TeamID = cardID, f.teamID
	return f.entry, f.err
}

func (f stagedCards) PatchCard(context.Context, string, store.CardPatch) (*store.Card, *store.StageEntry, error) {
	*f.calls = append(*f.calls, "write")
	return &store.Card{ID: cardID, TeamID: f.teamID, Title: "Secret lease"}, f.entry, f.err
}

type fakeCardInbox struct {
	calls *[]string
	items []*store.InboxItem
	err   error
	boom  bool
}

func (f *fakeCardInbox) AddCardItems(_ context.Context, items []*store.InboxItem) ([]*store.InboxItem, error) {
	*f.calls = append(*f.calls, "notice")
	if f.boom {
		panic("boom")
	}
	f.items = items
	return items, f.err
}

type cardNotifyEnv struct {
	p         *Plugin
	fc        stagedCards
	inbox     *fakeCardInbox
	calls     *[]string
	logs      *[]any
	published *[]string
}

func cardNotifySetup(t *testing.T, userIDs ...string) cardNotifyEnv {
	t.Helper()
	p, base := cardPlugin(t, true)
	env := cardNotifyEnv{p: p, calls: &[]string{}, logs: &[]any{}, published: &[]string{}}
	env.fc = stagedCards{base, &store.StageEntry{StageName: "Signed", UserIDs: userIDs}, env.calls}
	env.inbox = &fakeCardInbox{calls: env.calls}
	p.cards, p.cardInbox = env.fc, env.inbox
	api := p.API.(interface {
		On(string, ...any) *mock.Call
	})
	record := func(a mock.Arguments) { *env.logs = append(*env.logs, a...) }
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Run(record).Return().Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Run(record).Return().Maybe()
	api.On("PublishWebSocketEvent", "inbox_item", mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		*env.published = append(*env.published, fmt.Sprint(a.Get(2).(*model.WebsocketBroadcast).UserId, " ", a.Get(1)))
	}).Return().Maybe()
	return env
}

func (e cardNotifyEnv) users(ids []string, users []*model.User, appErr *model.AppError) {
	e.p.API.(interface {
		On(string, ...any) *mock.Call
	}).On("GetUsersByIds", ids).Return(users, appErr).Once()
}

func (e cardNotifyEnv) patch(t *testing.T) {
	t.Helper()
	w := projReq(e.p, "PATCH", cardPath, "u1", `{"stage_id":"s2"}`)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
}

func TestCardNotifyCreateAndMove(t *testing.T) {
	for name, tc := range map[string]struct {
		method, path, body, text, title string
		code                            int
		created                         bool
	}{
		"create": {"POST", cardTypePath + "/cards", `{"title":"Secret lease"}`, "Created in Signed", "Secret lease", http.StatusCreated, true},
		"move":   {"PATCH", cardPath, `{"stage_id":"s2"}`, "Moved to Signed", "Secret lease", http.StatusOK, false},
	} {
		t.Run(name, func(t *testing.T) {
			e := cardNotifySetup(t, "u1", cardNewID)
			e.fc.entry.Created = tc.created
			e.users([]string{cardNewID}, []*model.User{{Id: cardNewID}}, nil)

			w := projReq(e.p, tc.method, tc.path, "u1", tc.body)
			require.Equal(t, tc.code, w.Code, w.Body.String())
			assert.Equal(t, []string{"write", "notice"}, *e.calls)
			require.Len(t, e.inbox.items, 1)
			assert.Equal(t, &store.InboxItem{UserID: cardNewID, Kind: "card", TeamID: teamID, CardID: cardID,
				CardTitle: tc.title, ActorID: "u1", Snippet: tc.text}, e.inbox.items[0])
			require.Len(t, *e.published, 1)
			assert.Contains(t, (*e.published)[0], cardNewID+" ")
			assert.Contains(t, (*e.published)[0], tc.title)
		})
	}
}

func TestCardNotifyNobodyToTell(t *testing.T) {
	for name, userIDs := range map[string][]string{"only the actor": {"u1"}, "no people": nil} {
		t.Run(name, func(t *testing.T) {
			e := cardNotifySetup(t, userIDs...) // no GetUsersByIds mock: a lookup would fail
			e.patch(t)
			assert.Equal(t, []string{"write"}, *e.calls)
			assert.Empty(t, *e.logs)
		})
	}
	t.Run("no stage entry", func(t *testing.T) {
		e := cardNotifySetup(t)
		e.p.cards = e.fc.fakeCards
		e.patch(t)
		assert.Empty(t, *e.calls)
		assert.Empty(t, *e.logs)
	})
}

func TestCardNotifySkipsDeactivatedBotsAndLeavers(t *testing.T) {
	ids := []string{cardGoneID, cardNewID, cardBotID, cardLeftID}
	e := cardNotifySetup(t, ids...)
	e.users(ids, []*model.User{{Id: cardGoneID, DeleteAt: 1}, {Id: cardNewID}, {Id: cardBotID, IsBot: true}, {Id: cardLeftID}}, nil)
	e.patch(t)
	require.Len(t, e.inbox.items, 1)
	assert.Equal(t, cardNewID, e.inbox.items[0].UserID)
	assert.Len(t, *e.published, 1)
}

func TestCardNotifyFailuresOnlyLog(t *testing.T) {
	for name, tc := range map[string]struct {
		lookup *model.AppError
		insert error
		boom   bool
	}{
		"lookup": {lookup: model.NewAppError("x", "x", nil, "", 500)},
		"insert": {insert: errors.New("db down")},
		"panic":  {boom: true},
	} {
		t.Run(name, func(t *testing.T) {
			e := cardNotifySetup(t, cardNewID)
			e.users([]string{cardNewID}, []*model.User{{Id: cardNewID}}, tc.lookup)
			e.inbox.err, e.inbox.boom = tc.insert, tc.boom
			e.patch(t)
			assert.NotEmpty(t, *e.logs)
			assert.NotContains(t, fmt.Sprint(*e.logs...), "Secret lease")
			assert.NotContains(t, fmt.Sprint(*e.logs...), "Signed")
			assert.Empty(t, *e.published)
		})
	}
	t.Run("nil inbox", func(t *testing.T) {
		e := cardNotifySetup(t, cardNewID)
		e.p.cardInbox = nil
		e.patch(t)
		assert.Empty(t, *e.published)
	})
}

func TestCardNotifyFailedWriteSendsNothing(t *testing.T) {
	e := cardNotifySetup(t, cardNewID)
	e.fc.err = store.ErrNotFound
	w := projReq(e.p, "PATCH", cardPath, "u1", `{"stage_id":"s2"}`)
	require.Equal(t, http.StatusNotFound, w.Code)
	assert.Equal(t, []string{"write"}, *e.calls)
}

func TestCardNotifyTelegramOmitsTitle(t *testing.T) {
	env := fwdSetup(t, 200, "https://x.example", true)
	env.p.cardInbox = &fakeCardInbox{calls: &[]string{}}
	env.api.On("GetUsersByIds", []string{"u1"}).Return([]*model.User{{Id: "u1"}}, nil)
	env.api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(true)
	env.api.On("GetTeam", teamID).Return(&model.Team{Id: teamID, Name: "acme"}, nil)
	env.api.On("PublishWebSocketEvent", "inbox_item", mock.Anything, mock.Anything).Return()
	r := httptest.NewRequest(http.MethodPatch, cardPath, nil)
	r.Header.Set("Mattermost-User-ID", "u2")

	env.p.notifyCardStage(r, &store.Card{ID: cardID, TeamID: teamID, Title: "Secret lease"},
		&store.StageEntry{StageName: "Signed", UserIDs: []string{"u1"}})
	assert.Equal(t, "New card update in Sticky Pigeon\nMoved to Signed\nhttps://x.example/acme/inbox", env.sent(t))
}
