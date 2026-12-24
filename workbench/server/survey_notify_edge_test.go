package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// svEdgeInbox stores items like the real store: it refuses a bad item, fills
// the id and time and knows nothing about the title.
type svEdgeInbox struct {
	step func(ctx context.Context, n int) error // runs in call n, from 1; set before publishing
	drop int                                    // rows not returned; set before publishing

	mu      sync.Mutex
	batches [][]store.InboxItem
	ctxErrs []error
	left    []time.Duration
}

func (f *svEdgeInbox) AddSurveyItems(ctx context.Context, items []*store.InboxItem) ([]*store.InboxItem, error) {
	var batch []store.InboxItem
	for _, it := range items {
		batch = append(batch, *it)
	}
	var left time.Duration
	if d, ok := ctx.Deadline(); ok {
		left = time.Until(d)
	}
	f.mu.Lock()
	f.batches = append(f.batches, batch)
	f.ctxErrs = append(f.ctxErrs, ctx.Err())
	f.left = append(f.left, left)
	n := len(f.batches)
	f.mu.Unlock()
	if f.step != nil {
		if err := f.step(ctx, n); err != nil {
			return nil, err
		}
	}
	for _, it := range items {
		if it.Kind != "survey" || it.SurveyID != surveyID || it.TeamID != teamID || !model.IsValidId(it.UserID) || !model.IsValidId(it.ActorID) {
			return nil, fmt.Errorf("%w: item", store.ErrInvalid)
		}
		it.ID, it.CreateAt, it.Snippet = "item-"+it.UserID, 7, ""
	}
	return items[min(f.drop, len(items)):], nil
}

func (f *svEdgeInbox) sizes() []int {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := []int{}
	for _, b := range f.batches {
		out = append(out, len(b))
	}
	return out
}

type svEdgeNotices struct {
	*svEdgeEnv
	inbox *svEdgeInbox

	// Set before publishing: the raw members, and what runs in the lookup of
	// a page (from 0) and in an event.
	team    []*model.User
	lookup  func(page int) *model.AppError
	onEvent func()

	mu     sync.Mutex
	pages  []int
	events []map[string]any
	texts  []string // sent to Telegram
}

// RoundTrip stands in for the Telegram server.
func (e *svEdgeNotices) RoundTrip(r *http.Request) (*http.Response, error) {
	var b struct {
		Text string `json:"text"`
	}
	err := json.NewDecoder(r.Body).Decode(&b)
	e.mu.Lock()
	defer e.mu.Unlock()
	e.texts = append(e.texts, b.Text)
	return &http.Response{StatusCode: 200, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(`{"ok":true,"result":{}}`)), Request: r}, err
}

func (e *svEdgeNotices) seen() (pages []int, events []map[string]any, texts []string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	return slices.Clone(e.pages), slices.Clone(e.events), slices.Clone(e.texts)
}

// told is the user of each event, in order.
func (e *svEdgeNotices) told() []string {
	_, events, _ := e.seen()
	out := []string{}
	for _, ev := range events {
		out = append(out, ev["user_id"].(string))
	}
	return out
}

// svEdgeBubble runs fn where synctest.Wait returns once every background send
// has ended or is blocked. Read what a send wrote only after such a wait.
func svEdgeBubble(t *testing.T, fn func(t *testing.T, e *svEdgeNotices)) {
	t.Helper()
	synctest.Test(t, func(t *testing.T) {
		e := &svEdgeNotices{svEdgeEnv: svEdgeSetup(t), inbox: &svEdgeInbox{}}
		e.p.surveyInbox = e.inbox
		e.api.On("GetUsersInTeam", teamID, mock.Anything, teamMemberPageSize).Return(func(_ string, page, size int) ([]*model.User, *model.AppError) {
			e.mu.Lock()
			e.pages = append(e.pages, page)
			e.mu.Unlock()
			if e.lookup != nil {
				if err := e.lookup(page); err != nil {
					return nil, err
				}
			}
			from := min(page*size, len(e.team))
			return slices.Clone(e.team[from:min(from+size, len(e.team))]), nil
		}).Maybe()
		e.api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
			payload := a.Get(1).(map[string]any)
			item := payload["item"].(map[string]any)
			assert.Equal(t, "inbox_item", a.String(0))
			assert.Len(t, payload, 1)
			assert.Equal(t, &model.WebsocketBroadcast{UserId: item["user_id"].(string)}, a.Get(2), "one person only")
			e.mu.Lock()
			e.events = append(e.events, item)
			e.mu.Unlock()
			if e.onEvent != nil {
				e.onEvent()
			}
		}).Return().Maybe()
		fn(t, e)
		synctest.Wait()
	})
}

func svEdgeID(i int) string { return fmt.Sprintf("m%025d", i) }

// svEdgeTeam returns n members with the author at place at, and the ids of the others.
func svEdgeTeam(n, at int) (team []*model.User, others []string) {
	others = []string{}
	for i := range n {
		id := svEdgeID(i)
		if i == at {
			id = svEdgeAuthor
		} else {
			others = append(others, id)
		}
		team = append(team, &model.User{Id: id})
	}
	return team, others
}

func (e *svEdgeNotices) publish(t *testing.T) {
	t.Helper()
	w := projReq(e.p, "POST", surveysPath, svEdgeAuthor, svEdgeCreate)
	require.Equal(t, 201, w.Code, w.Body.String())
}

func svEdgeInsertLog(err string) string {
	return "workbench: add survey inbox items failed survey_id " + surveyID + " error " + err
}

func svEdgeLookupErr() *model.AppError {
	return model.NewAppError("where", "some.id", nil, "db down", http.StatusInternalServerError)
}

func svEdgeLookupLog() string {
	return "workbench: get team members failed survey_id " + surveyID + " error " + svEdgeLookupErr().Error()
}

// ---- who gets one ----

func TestSurveyEdgeNotifyTeamSizes(t *testing.T) {
	for _, c := range []struct {
		n     int
		pages []int
	}{
		{0, []int{0}}, {1, []int{0}}, {2, []int{0}}, {199, []int{0}}, {200, []int{0, 1}}, {201, []int{0, 1}}, {400, []int{0, 1, 2}}, {401, []int{0, 1, 2}},
	} {
		for _, at := range []int{0, c.n - 1} {
			t.Run(fmt.Sprintf("%d members, author at %d", c.n, at), func(t *testing.T) {
				svEdgeBubble(t, func(t *testing.T, e *svEdgeNotices) {
					team, others := svEdgeTeam(c.n, at)
					e.team = team
					e.publish(t)
					synctest.Wait()
					assert.Equal(t, others, e.told(), "one notice each, never the author")
					pages, _, _ := e.seen()
					assert.Equal(t, c.pages, pages)
					stored := 0
					for _, n := range e.inbox.sizes() {
						assert.LessOrEqual(t, n, 200)
						stored += n
					}
					assert.Equal(t, len(others), stored)
					assert.Empty(t, e.logs())
				})
			})
		}
	}
}

// Filtering leaves pages empty or short, which must not end the paging.
func TestSurveyEdgeNotifySkipsBotsAndDeactivated(t *testing.T) {
	svEdgeBubble(t, func(t *testing.T, e *svEdgeNotices) {
		team, _ := svEdgeTeam(403, 402)
		for i, u := range team[:200] {
			u.IsBot, u.DeleteAt = i%2 == 0, int64(i%2)
		}
		team[200].IsBot = true
		team[399].DeleteAt = 5
		team[400].Roles = model.SystemGuestRoleId
		team[401].IsBot, team[401].DeleteAt = true, 5
		e.team = team
		var want []string
		for i := 201; i < 399; i++ {
			want = append(want, svEdgeID(i))
		}
		e.publish(t)
		synctest.Wait()
		assert.Equal(t, append(want, svEdgeID(400)), e.told(), "people and guests")
		assert.Empty(t, e.logs())
	})
}

func TestSurveyEdgeNotifyTenInARow(t *testing.T) {
	svEdgeBubble(t, func(t *testing.T, e *svEdgeNotices) {
		e.team, _ = svEdgeTeam(3, 1)
		for range 10 {
			e.publish(t)
		}
		synctest.Wait()
		got := map[string]int{}
		for _, id := range e.told() {
			got[id]++
		}
		assert.Equal(t, map[string]int{svEdgeID(0): 10, svEdgeID(2): 10}, got)
	})
}

// Only a successful publish sends notices.
func TestSurveyEdgeNotifyNoneAfterAFailedCreate(t *testing.T) {
	svEdgeBubble(t, func(t *testing.T, e *svEdgeNotices) {
		e.team, _ = svEdgeTeam(3, 0)
		for _, err := range []error{store.ErrInvalid, store.ErrConflict, store.ErrRetry, store.ErrNotFound, errors.New("commit failed")} {
			e.st.errs["create"] = err
			assert.GreaterOrEqual(t, projReq(e.p, "POST", surveysPath, svEdgeAuthor, svEdgeCreate).Code, 400, "%v", err)
		}
		delete(e.st.errs, "create")
		assert.Equal(t, 400, projReq(e.p, "POST", surveysPath, svEdgeAuthor, svEdgeCreate+"x").Code)
		assert.Equal(t, 413, projReq(e.p, "POST", surveysPath, svEdgeAuthor, svEdgeCreate+strings.Repeat(" ", maxSurveyBody)).Code)
		assert.Equal(t, 403, projReq(e.p, "POST", surveysPath, svEdgeStranger, svEdgeCreate).Code)
		synctest.Wait()
		pages, events, _ := e.seen()
		assert.Empty(t, pages, "nobody is looked up")
		assert.Empty(t, e.inbox.sizes())
		assert.Empty(t, events)
	})
}

func TestSurveyEdgeNotifyNoneFromOtherRoutes(t *testing.T) {
	svEdgeBubble(t, func(t *testing.T, e *svEdgeNotices) {
		e.team, _ = svEdgeTeam(3, 0)
		for _, rt := range svEdgeRoutes() {
			if rt.name != "create" {
				assert.Equal(t, rt.want, projReq(e.p, rt.method, rt.path, rt.user, rt.body).Code, rt.name)
			}
		}
		synctest.Wait()
		pages, events, _ := e.seen()
		assert.Empty(t, pages)
		assert.Empty(t, e.inbox.sizes())
		assert.Empty(t, events)
		assert.Empty(t, e.logs())
	})
}

// ---- after the response ----

func TestSurveyEdgeNotifyOutlivesTheRequest(t *testing.T) {
	for _, during := range []bool{true, false} {
		svEdgeBubble(t, func(t *testing.T, e *svEdgeNotices) {
			team, others := svEdgeTeam(201, 0)
			e.team = team
			hold := make(chan struct{})
			e.lookup = func(int) *model.AppError { <-hold; return nil }
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			if during {
				e.st.inCreate = cancel
			}
			r := httptest.NewRequest("POST", surveysPath, strings.NewReader(svEdgeCreate)).WithContext(ctx)
			r.Header.Set("Mattermost-User-ID", svEdgeAuthor)
			w := httptest.NewRecorder()
			e.p.ServeHTTP(nil, w, r)
			require.Equal(t, 201, w.Code)
			assert.Contains(t, w.Body.String(), `"id":"`+surveyID+`"`, "the whole answer is written")
			synctest.Wait()
			pages, events, _ := e.seen()
			assert.Equal(t, []int{0}, pages, "the send is held in its first lookup")
			assert.Empty(t, events)
			cancel()
			close(hold)
			synctest.Wait()
			assert.Equal(t, others, e.told())
			e.inbox.mu.Lock()
			defer e.inbox.mu.Unlock()
			assert.Equal(t, []error{nil, nil}, e.inbox.ctxErrs, "not the request's context")
			assert.Equal(t, []time.Duration{5 * time.Minute, 5 * time.Minute}, e.inbox.left)
			assert.Empty(t, e.logs())
		})
	}
}

// The caller may change the survey as soon as the call returns.
func TestSurveyEdgeNotifyKeepsItsOwnCopy(t *testing.T) {
	svEdgeBubble(t, func(t *testing.T, e *svEdgeNotices) {
		e.team, _ = svEdgeTeam(2, 0)
		v := &store.Survey{ID: surveyID, TeamID: teamID, Title: svEdgeTitle}
		e.p.notifySurveyAsync(v, svEdgeAuthor)
		*v = store.Survey{ID: "changed", TeamID: "changed", Title: "changed"}
		synctest.Wait()
		_, events, _ := e.seen()
		require.Len(t, events, 1)
		assert.Equal(t, []any{surveyID, teamID, svEdgeTitle}, []any{events[0]["survey_id"], events[0]["team_id"], events[0]["survey_title"]})
	})
}

func TestSurveyEdgeNotifyFiveMinuteLimit(t *testing.T) {
	svEdgeBubble(t, func(t *testing.T, e *svEdgeNotices) {
		team, others := svEdgeTeam(401, 0)
		e.team = team
		ended := make(chan time.Time, 1)
		e.inbox.step = func(ctx context.Context, n int) error {
			if n == 2 { // hangs until the limit
				<-ctx.Done()
				ended <- time.Now()
			}
			return ctx.Err()
		}
		start := time.Now()
		e.publish(t)
		assert.Equal(t, 5*time.Minute, (<-ended).Sub(start), "the clock of the bubble")
		synctest.Wait()
		assert.Equal(t, others[:199], e.told(), "nothing is sent after the limit")
		require.NotEmpty(t, e.logs())
		for _, line := range e.logs() {
			assert.Equal(t, svEdgeInsertLog("context deadline exceeded"), line)
		}
	})
}

// ---- failures ----

func TestSurveyEdgeNotifyFailures(t *testing.T) {
	_, others := svEdgeTeam(601, 0) // pages of 199, 200, 200 and 1
	const panicLog = "workbench: hook panicked hook notifySurvey panic "
	fail := func(at int, err error) func(*svEdgeNotices) {
		return func(e *svEdgeNotices) {
			e.inbox.step = func(_ context.Context, n int) error {
				if n == at {
					return err
				}
				return nil
			}
		}
	}
	lookup := func(at int) func(*svEdgeNotices) {
		return func(e *svEdgeNotices) {
			e.lookup = func(page int) *model.AppError {
				if page == at {
					return svEdgeLookupErr()
				}
				return nil
			}
		}
	}
	all, gone := []int{0, 1, 2, 3}, fmt.Errorf("%w: survey", store.ErrNotFound)
	for _, c := range []struct {
		name    string
		setup   func(*svEdgeNotices)
		pages   []int
		inserts int
		told    []string
		logs    []string
	}{
		{"second page fails", fail(2, errors.New("db down")), all, 4, slices.Concat(others[:199], others[399:]), []string{svEdgeInsertLog("db down")}},
		{"last page fails", fail(4, errors.New("db down")), all, 4, others[:599], []string{svEdgeInsertLog("db down")}},
		{"second page refused", fail(2, store.ErrInvalid), all, 4, slices.Concat(others[:199], others[399:]), []string{svEdgeInsertLog("invalid")}},
		{"first lookup fails", lookup(0), []int{0}, 0, nil, []string{svEdgeLookupLog()}},
		{"third lookup fails", lookup(2), []int{0, 1, 2}, 2, others[:399], []string{svEdgeLookupLog()}},
		{"deleted before the first page", fail(1, gone), all, 1, nil, nil},
		{"deleted after the second page", fail(3, gone), all, 3, others[:399], nil},
		{"deleted, then a lookup fails", func(e *svEdgeNotices) { fail(1, gone)(e); lookup(1)(e) }, []int{0, 1}, 1, nil, nil},
		{"lookup panics", func(e *svEdgeNotices) { e.lookup = func(int) *model.AppError { panic("boom") } }, []int{0}, 0, nil, []string{panicLog + "boom"}},
		{"second insert panics", func(e *svEdgeNotices) {
			e.inbox.step = func(_ context.Context, n int) error {
				if n == 2 {
					panic("boom")
				}
				return nil
			}
		}, []int{0, 1}, 2, others[:199], []string{panicLog + "boom"}},
		{"event panics", func(e *svEdgeNotices) { e.onEvent = func() { panic("boom") } }, []int{0}, 1, others[:1], []string{panicLog + "boom"}},
		{"nil inbox store", func(e *svEdgeNotices) { e.p.surveyInbox = nil }, nil, 0, nil, nil},
	} {
		t.Run(c.name, func(t *testing.T) {
			svEdgeBubble(t, func(t *testing.T, e *svEdgeNotices) {
				e.team, _ = svEdgeTeam(601, 0)
				c.setup(e)
				e.publish(t) // always 201
				synctest.Wait()
				pages, _, _ := e.seen()
				assert.Equal(t, c.pages, pages)
				assert.Len(t, e.inbox.sizes(), c.inserts, "no retry")
				assert.Equal(t, append([]string{}, c.told...), e.told())
				assert.Equal(t, c.logs, e.logs(), "the survey id only: no title and no person")
			})
		})
	}
}

// The store says which rows it wrote; nobody else is told.
func TestSurveyEdgeNotifyOnlySavedRows(t *testing.T) {
	svEdgeBubble(t, func(t *testing.T, e *svEdgeNotices) {
		team, others := svEdgeTeam(6, 0)
		e.team, e.inbox.drop = team, 2
		e.publish(t)
		synctest.Wait()
		assert.Equal(t, others[2:], e.told())
	})
}

// ---- what it says ----

func TestSurveyEdgeNotifyEventContent(t *testing.T) {
	_, fields := svEdgeType(t, "InboxItem")
	for _, anonymous := range []string{"true", "false"} {
		svEdgeBubble(t, func(t *testing.T, e *svEdgeNotices) {
			e.team, _ = svEdgeTeam(2, 0)
			w := projReq(e.p, "POST", surveysPath, svEdgeAuthor, `{"title":"  <b>Lunch</b> & \"tea\" 🐦 ","anonymous":`+anonymous+`,"questions":[{"text":"Why?","kind":"text"}]}`)
			require.Equal(t, 201, w.Code)
			synctest.Wait()
			_, events, _ := e.seen()
			require.Len(t, events, 1)
			// The whole item: nothing in it tells a named survey from an anonymous one.
			assert.Equal(t, map[string]any{
				"id": "item-" + svEdgeID(1), "user_id": svEdgeID(1), "kind": "survey", "team_id": teamID, "actor_id": svEdgeAuthor,
				"survey_id": surveyID, "survey_title": `<b>Lunch</b> & "tea" 🐦`, "create_at": 7.0, "read_at": 0.0, "snippet": "",
				"channel_id": "", "post_id": "", "root_id": "", "activity_id": "", "doc_id": "",
			}, events[0])
			svEdgeShape(t, "InboxItem", fields, events[0])
			e.inbox.mu.Lock()
			defer e.inbox.mu.Unlock()
			assert.Equal(t, [][]store.InboxItem{{{UserID: svEdgeID(1), Kind: "survey", TeamID: teamID, SurveyID: surveyID, ActorID: svEdgeAuthor}}}, e.inbox.batches, "the title is not stored")
		})
	}
}

func TestSurveyEdgeNotifyTelegram(t *testing.T) {
	for site, want := range map[string]string{
		"https://x.example/": "New survey in Sticky Pigeon\nhttps://x.example/acme/inbox",
		"":                   "New survey in Sticky Pigeon",
	} {
		svEdgeBubble(t, func(t *testing.T, e *svEdgeNotices) {
			e.team, _ = svEdgeTeam(4, 0)
			client := newTGClient("http://telegram.invalid", "SECRET123")
			client.hc.Transport = e
			e.p.tg.Store(&telegramState{client: client, username: "bot"})
			e.api.On("GetConfig").Return(tfeCfg(site)).Maybe()
			e.api.On("GetTeam", teamID).Return(&model.Team{Id: teamID, Name: "acme"}, nil).Maybe()
			e.api.On("KVGet", tgChatKey(svEdgeID(1))).Return([]byte("77"), nil).Once()
			e.api.On("KVGet", tgChatKey(svEdgeID(2))).Return(nil, nil).Once() // not connected
			e.api.On("KVGet", tgChatKey(svEdgeID(3))).Return([]byte("78"), nil).Once()
			e.publish(t)
			synctest.Wait()
			_, events, texts := e.seen()
			assert.Len(t, events, 3)
			assert.Equal(t, []string{want, want}, texts, "the fixed line and the link, never the title")
			assert.Empty(t, e.logs())
		})
	}
}
