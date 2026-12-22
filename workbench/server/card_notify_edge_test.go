package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// cardEdgeInbox stores items like the real store: it fills the id and time and
// knows nothing about the title.
type cardEdgeInbox struct {
	note    func(string)
	batches [][]store.InboxItem
	drop    int // rows not returned
	err     error
	boom    bool
}

func (f *cardEdgeInbox) AddCardItems(_ context.Context, items []*store.InboxItem) ([]*store.InboxItem, error) {
	f.note("insert")
	if f.boom {
		panic("insert boom")
	}
	var batch []store.InboxItem
	for i, it := range items {
		batch = append(batch, *it)
		it.ID, it.CreateAt = fmt.Sprintf("item%d", i), 7
	}
	f.batches = append(f.batches, batch)
	return items[f.drop:], f.err
}

type cardEdgeNotices struct {
	*cardEdgeEnv
	inbox   *cardEdgeInbox
	steps   []string // lookup, insert and one event per row, in order
	lookups [][]string
	events  []map[string]any
	chatsMu sync.Mutex
	chats   []string // Telegram chats looked up, by one goroutine per person
	// answers of GetUsersByIds; lookup nil means every id is a plain user
	lookup    func(ids []string) ([]*model.User, *model.AppError)
	eventBoom bool
}

// cardEdgeBubble runs fn in a synctest bubble with an event sink. The bubble
// waits for the Telegram goroutines, so none is missed.
func cardEdgeBubble(t *testing.T, fn func(t *testing.T, e *cardEdgeNotices)) {
	t.Helper()
	synctest.Test(t, func(t *testing.T) {
		e := &cardEdgeNotices{cardEdgeEnv: cardEdgeSetup(t)}
		step := func(s string) { e.steps = append(e.steps, s) }
		e.inbox = &cardEdgeInbox{note: step}
		e.p.cardInbox = e.inbox
		e.p.tg.Store(&telegramState{client: newTGClient("http://127.0.0.1:1", "SECRET123"), username: "bot"})
		e.api.On("GetUsersByIds", mock.Anything).Return(func(ids []string) ([]*model.User, *model.AppError) {
			step("lookup")
			assert.Equal(t, 1, len(e.st.wrote()), "the card is stored first")
			e.lookups = append(e.lookups, slices.Clone(ids))
			if e.lookup != nil {
				return e.lookup(ids)
			}
			var users []*model.User
			for _, id := range ids {
				users = append(users, &model.User{Id: id})
			}
			return users, nil
		}).Maybe()
		e.api.On("KVGet", mock.Anything).Run(func(a mock.Arguments) {
			if key, ok := strings.CutPrefix(a.String(0), "tgchat_"); ok {
				e.chatsMu.Lock()
				defer e.chatsMu.Unlock()
				e.chats = append(e.chats, key)
			}
		}).Return(nil, nil).Maybe()
		e.api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
			step("event")
			item := a.Get(1).(map[string]any)["item"].(map[string]any)
			assert.Equal(t, "inbox_item", a.String(0))
			assert.Equal(t, &model.WebsocketBroadcast{UserId: item["user_id"].(string)}, a.Get(2), "one person only")
			e.events = append(e.events, item)
			if e.eventBoom {
				panic("event boom")
			}
		}).Return().Maybe()
		fn(t, e)
		synctest.Wait()
	})
}

func (e *cardEdgeNotices) enter(created bool, stage string, ids ...string) {
	e.st.entry = &store.StageEntry{StageName: stage, Created: created, UserIDs: ids}
	for _, id := range ids {
		e.members[id] = true
	}
}

// save writes a card, by POST if created and else by PATCH. The answer is the
// saved card whatever happens to the notices.
func (e *cardEdgeNotices) save(t *testing.T, created bool) {
	t.Helper()
	method, path, code := "PATCH", cardPath, http.StatusOK
	if created {
		method, path, code = "POST", cardEdgeCardsPath, http.StatusCreated
	}
	w := e.req(method, path, `{"title":"Sent title","stage_id":"`+cardEdgeStage+`"}`)
	require.Equal(t, code, w.Code, w.Body.String())
	want, err := json.Marshal(e.st.saved)
	require.NoError(t, err)
	assert.JSONEq(t, string(want), w.Body.String())
	synctest.Wait()
}

func cardEdgePeople(n int) []string {
	ids := make([]string, n)
	for i := range ids {
		ids[i] = fmt.Sprintf("peep%022d", n-i) // not in id order
	}
	return ids
}

func cardEdgeBoth(t *testing.T, fn func(t *testing.T, e *cardEdgeNotices, created bool)) {
	t.Helper()
	for _, created := range []bool{true, false} {
		t.Run(fmt.Sprintf("created %v", created), func(t *testing.T) {
			cardEdgeBubble(t, func(t *testing.T, e *cardEdgeNotices) { fn(t, e, created) })
		})
	}
}

// Twenty people and the actor: one lookup, one insert, then one event per row
// with the saved title.
func TestCardEdgeNotifyTwentyPeople(t *testing.T) {
	cardEdgeBoth(t, func(t *testing.T, e *cardEdgeNotices, created bool) {
		people := cardEdgePeople(20)
		ids := slices.Insert(slices.Clone(people), 7, cardEdgeMe)
		e.enter(created, "Signed", slices.Clone(ids)...)
		e.save(t, created)

		assert.Equal(t, append([]string{"lookup", "insert"}, slices.Repeat([]string{"event"}, 20)...), e.steps)
		assert.Equal(t, [][]string{people}, e.lookups, "the actor is not looked up")
		text := "Moved to Signed"
		if created {
			text = "Created in Signed"
		}
		require.Len(t, e.inbox.batches, 1)
		require.Len(t, e.inbox.batches[0], 20)
		require.Len(t, e.events, 20)
		for i, it := range e.inbox.batches[0] {
			assert.Equal(t, people[i], it.UserID)
			assert.Equal(t, []string{"card", teamID, cardID, cardEdgeMe, text}, []string{it.Kind, it.TeamID, it.CardID, it.ActorID, it.Snippet})
			for _, id := range []string{it.UserID, it.TeamID, it.CardID, it.ActorID} {
				assert.True(t, model.IsValidId(id), "the store refuses %q", id)
			}
			ev := e.events[i]
			assert.Equal(t, []any{people[i], "card", teamID, cardID, "Saved title", cardEdgeMe, text, fmt.Sprintf("item%d", i), 7.0, 0.0},
				[]any{ev["user_id"], ev["kind"], ev["team_id"], ev["card_id"], ev["card_title"], ev["actor_id"], ev["snippet"], ev["id"], ev["create_at"], ev["read_at"]})
		}
		slices.Sort(e.chats)
		assert.Equal(t, slices.Sorted(slices.Values(people)), e.chats, "each person's Telegram is tried once")
		assert.Equal(t, ids, e.st.entry.UserIDs, "the entry is not changed")
		assert.Empty(t, e.logs)
	})
}

func TestCardEdgeNotifyEventKeys(t *testing.T) {
	cardEdgeBubble(t, func(t *testing.T, e *cardEdgeNotices) {
		e.enter(false, "Signed", cardNewID)
		e.save(t, false)
		require.Len(t, e.events, 1)
		known := dcEdgeTSKeys(t, "InboxItem")
		for key := range e.events[0] {
			assert.Contains(t, known, key)
		}
	})
}

// The actor is recognised however the user header is padded.
func TestCardEdgeNotifyActorHeaderTrimmed(t *testing.T) {
	cardEdgeBubble(t, func(t *testing.T, e *cardEdgeNotices) {
		e.enter(false, "Signed", cardEdgeMe)
		assert.Equal(t, 200, projReq(e.p, "PATCH", cardPath, " "+cardEdgeMe+"  ", `{"stage_id":"s2"}`).Code)
		assert.Empty(t, e.steps)
	})
}

func TestCardEdgeNotifySkips(t *testing.T) {
	const other = cardOtherID // any valid id
	for _, c := range []struct {
		name  string
		users []*model.User
		sent  []string
	}{
		{"nil and unknown users", []*model.User{nil, {Id: cardNewID}}, []string{cardNewID}},
		{"nobody found", nil, nil},
		{"deactivated", []*model.User{{Id: cardGoneID, DeleteAt: 1}, {Id: cardNewID}}, []string{cardNewID}},
		{"bot", []*model.User{{Id: cardBotID, IsBot: true}, {Id: cardNewID}}, []string{cardNewID}},
		{"former member first", []*model.User{{Id: cardLeftID}, {Id: cardNewID}}, []string{cardNewID}},
		{"former member last", []*model.User{{Id: cardNewID}, {Id: cardLeftID}, {Id: other}}, []string{cardNewID, other}},
		{"everyone skipped", []*model.User{{Id: cardGoneID, DeleteAt: 1}, {Id: cardBotID, IsBot: true}, {Id: cardLeftID}, nil}, nil},
		{"skipped twice over", []*model.User{{Id: cardLeftID, IsBot: true, DeleteAt: 1}}, nil},
	} {
		t.Run(c.name, func(t *testing.T) {
			cardEdgeBoth(t, func(t *testing.T, e *cardEdgeNotices, created bool) {
				e.enter(created, "Signed", cardGoneID, cardBotID, cardLeftID, cardNewID, other)
				e.members[cardLeftID] = false
				e.lookup = func([]string) ([]*model.User, *model.AppError) { return c.users, nil }
				e.save(t, created)
				var stored, told []string
				for _, batch := range e.inbox.batches {
					for _, it := range batch {
						stored = append(stored, it.UserID)
					}
				}
				for _, ev := range e.events {
					told = append(told, ev["user_id"].(string))
				}
				assert.Equal(t, c.sent, stored)
				assert.Equal(t, c.sent, told)
				assert.Len(t, e.lookups, 1)
				assert.Len(t, e.inbox.batches, min(1, len(c.sent)), "no empty insert")
				assert.Empty(t, e.logs, "skipping is not an error")
			})
		})
	}
}

// Whatever goes wrong after the save, the answer stays 201 or 200, one line is
// logged without the title or stage, and nobody is told of an unstored item.
func TestCardEdgeNotifyFailures(t *testing.T) {
	for _, c := range []struct {
		name  string
		setup func(e *cardEdgeNotices)
		steps []string
		log   string
	}{
		{"lookup error", func(e *cardEdgeNotices) {
			e.lookup = func(ids []string) ([]*model.User, *model.AppError) {
				return []*model.User{{Id: ids[0]}}, model.NewAppError("where", "some.id", nil, "db down", 500)
			}
		}, []string{"lookup"}, cardID},
		{"lookup panic", func(e *cardEdgeNotices) {
			e.lookup = func([]string) ([]*model.User, *model.AppError) { panic("lookup boom") }
		}, []string{"lookup"}, "notifyCardStage"},
		{"insert error", func(e *cardEdgeNotices) { e.inbox.err = errors.New("db down") }, []string{"lookup", "insert"}, cardID},
		{"insert refused", func(e *cardEdgeNotices) { e.inbox.err = store.ErrInvalid }, []string{"lookup", "insert"}, cardID},
		{"insert panic", func(e *cardEdgeNotices) { e.inbox.boom = true }, []string{"lookup", "insert"}, "notifyCardStage"},
	} {
		t.Run(c.name, func(t *testing.T) {
			cardEdgeBoth(t, func(t *testing.T, e *cardEdgeNotices, created bool) {
				e.enter(created, "Secret stage", cardNewID, cardBotID)
				c.setup(e)
				e.save(t, created)
				assert.Equal(t, c.steps, e.steps, "no retry and no event")
				assert.Empty(t, e.chats, "no Telegram either")
				require.Len(t, e.logs, 1)
				assert.Contains(t, e.logs[0], c.log)
				for _, private := range []string{"Saved title", "Sent title", "Secret stage"} {
					assert.NotContains(t, e.logs[0], private)
				}
			})
		})
	}
	t.Run("event panic", func(t *testing.T) {
		cardEdgeBoth(t, func(t *testing.T, e *cardEdgeNotices, created bool) {
			e.enter(created, "Signed", cardNewID)
			e.eventBoom = true
			e.save(t, created)
			assert.Len(t, e.logs, 1)
		})
	})
}

// Events follow the rows the store returned, not the people asked for.
func TestCardEdgeNotifyOneEventPerReturnedRow(t *testing.T) {
	for drop, want := range []int{3, 2, 1, 0} {
		cardEdgeBubble(t, func(t *testing.T, e *cardEdgeNotices) {
			people := cardEdgePeople(3)
			e.enter(false, "Signed", people...)
			e.inbox.drop = drop
			e.save(t, false)
			require.Len(t, e.events, want)
			for i, ev := range e.events {
				assert.Equal(t, people[drop+i], ev["user_id"])
				assert.Equal(t, "Saved title", ev["card_title"])
			}
		})
	}
}

func TestCardEdgeNotifyNilInbox(t *testing.T) {
	cardEdgeBoth(t, func(t *testing.T, e *cardEdgeNotices, created bool) {
		e.p.cardInbox = nil
		e.enter(created, "Signed", cardNewID)
		e.save(t, created)
		assert.Empty(t, e.steps)
		assert.Empty(t, e.logs)
	})
}

// No stage entry means no notice: a rename, a person change, the same stage
// saved again, or a type without stages.
func TestCardEdgeNotifyNoEntry(t *testing.T) {
	cardEdgeBoth(t, func(t *testing.T, e *cardEdgeNotices, created bool) {
		e.save(t, created)
		assert.Empty(t, e.steps)
		if !created {
			assert.Equal(t, 200, e.req("PATCH", cardPath, `{"values":{"who":"`+cardNewID+`"}}`).Code)
			assert.Empty(t, e.steps)
		}
	})
}

// The fake reports an entry even when it fails, so only the error can stop the notice.
func TestCardEdgeNotifyNothingWithoutASave(t *testing.T) {
	for _, err := range []error{store.ErrInvalid, store.ErrConflict, store.ErrRetry, store.ErrNotFound, errors.New("commit failed")} {
		cardEdgeBoth(t, func(t *testing.T, e *cardEdgeNotices, created bool) {
			e.enter(created, "Signed", cardNewID)
			e.st.errs["create-card"], e.st.errs["patch-card"] = err, err
			method, path := "PATCH", cardPath
			if created {
				method, path = "POST", cardEdgeCardsPath
			}
			assert.GreaterOrEqual(t, e.req(method, path, `{"title":"x"}`).Code, 400, "%v", err)
			assert.Len(t, e.st.wrote(), 1)
			assert.Empty(t, e.steps, "%v", err)
		})
	}
	cardEdgeBoth(t, func(t *testing.T, e *cardEdgeNotices, created bool) {
		e.enter(created, "Signed", cardNewID)
		method, path := "PATCH", cardPath
		if created {
			method, path = "POST", cardEdgeCardsPath
		}
		for _, body := range []string{`{"values":{"who":"bob"}}`, `{"x":1}`, `{`} {
			assert.Equal(t, 400, e.req(method, path, body).Code)
		}
		assert.Empty(t, e.st.wrote())
		assert.Empty(t, e.steps)
	})
}

// Away and back again are two moves, so two notices, each with its own stage.
func TestCardEdgeNotifyEveryMove(t *testing.T) {
	cardEdgeBubble(t, func(t *testing.T, e *cardEdgeNotices) {
		var got []any
		for _, stage := range []string{"Signed", "New", "Signed"} {
			e.st.calls = nil
			e.enter(false, stage, cardNewID)
			e.save(t, false)
			got = append(got, e.events[len(e.events)-1]["snippet"])
		}
		assert.Equal(t, []any{"Moved to Signed", "Moved to New", "Moved to Signed"}, got)
		assert.Len(t, e.events, 3)
	})
}

// The longest stage name, in characters of 2 to 4 bytes, arrives whole.
func TestCardEdgeNotifyLongStageName(t *testing.T) {
	for _, char := range []string{"é", "語", "🚀"} {
		cardEdgeBoth(t, func(t *testing.T, e *cardEdgeNotices, created bool) {
			stage := strings.Repeat(char, 64)
			e.enter(created, stage, cardNewID)
			e.save(t, created)
			want := "Moved to " + stage
			if created {
				want = "Created in " + stage
			}
			require.Len(t, e.inbox.batches, 1)
			assert.Equal(t, want, e.inbox.batches[0][0].Snippet)
			require.Len(t, e.events, 1)
			assert.Equal(t, want, e.events[0]["snippet"])
		})
	}
}

// Telegram gets the whole stage name and never the title, for both writes.
func TestCardEdgeNotifyTelegramText(t *testing.T) {
	stage := strings.Repeat("語", 64)
	for _, c := range []struct {
		method, path, text string
		created            bool
	}{{"POST", cardEdgeCardsPath, "Created in ", true}, {"PATCH", cardPath, "Moved to ", false}} {
		t.Run(c.method, func(t *testing.T) {
			env := fwdSetup(t, 200, "https://x.example", true)
			e := cardEdgeSetup(t)
			env.p.cards, env.p.store = e.st, e.p.store
			env.p.cardInbox = &cardEdgeInbox{note: func(string) {}}
			e.st.entry = &store.StageEntry{StageName: stage, Created: c.created, UserIDs: []string{"u1"}}
			env.api.On("GetUsersByIds", []string{"u1"}).Return([]*model.User{{Id: "u1"}}, nil).Once()
			env.api.On("HasPermissionToTeam", mock.Anything, teamID, model.PermissionViewTeam).Return(true)
			env.api.On("GetTeam", teamID).Return(&model.Team{Id: teamID, Name: "acme"}, nil)
			var title any
			env.api.On("PublishWebSocketEvent", "inbox_item", mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
				title = a.Get(1).(map[string]any)["item"].(map[string]any)["card_title"]
			}).Return().Once()
			req := httptest.NewRequest(c.method, c.path, strings.NewReader(`{"title":"Sent title"}`))
			req.Header.Set("Mattermost-User-ID", cardEdgeMe)
			w := httptest.NewRecorder()
			env.p.ServeHTTP(nil, w, req)
			require.Less(t, w.Code, 300, w.Body.String())
			assert.Equal(t, "New card update in Sticky Pigeon\n"+c.text+stage+"\nhttps://x.example/acme/inbox", env.sent(t))
			assert.Equal(t, "Saved title", title, "the title goes to the app only")
		})
	}
}
