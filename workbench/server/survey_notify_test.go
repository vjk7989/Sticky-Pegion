package main

import (
	"context"
	"errors"
	"net/http"
	"testing"
	"testing/synctest"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// surveyInboxFake records each batch. It waits for release, when set, and
// fails the first batch with err.
type surveyInboxFake struct {
	release chan struct{}
	err     error
	calls   [][]*store.InboxItem
}

func (f *surveyInboxFake) AddSurveyItems(ctx context.Context, items []*store.InboxItem) ([]*store.InboxItem, error) {
	if f.release != nil {
		<-f.release
	}
	f.calls = append(f.calls, items)
	if len(f.calls) == 1 && f.err != nil {
		return nil, f.err
	}
	return items, ctx.Err()
}

type surveyNotices struct {
	p     *Plugin
	inbox *surveyInboxFake
	sent  []map[string]any
	logs  [][]any
}

// surveyNotifyBubble gives fn a team of two member pages: the author, a bot, a
// deactivated user and 197 others, then one more.
func surveyNotifyBubble(t *testing.T, fn func(t *testing.T, e *surveyNotices)) {
	synctest.Test(t, func(t *testing.T) {
		p, _ := surveyPlugin(t)
		api := p.API.(*plugintest.API)
		e := &surveyNotices{p: p, inbox: &surveyInboxFake{}}
		p.surveyInbox = e.inbox
		users := []*model.User{{Id: "u1"}, {Id: model.NewId(), IsBot: true}, {Id: model.NewId(), DeleteAt: 1}}
		for len(users) < teamMemberPageSize {
			users = append(users, &model.User{Id: model.NewId()})
		}
		api.On("GetUsersInTeam", teamID, 0, teamMemberPageSize).Return(users, nil).Maybe()
		api.On("GetUsersInTeam", teamID, 1, teamMemberPageSize).Return([]*model.User{{Id: "u2"}}, nil).Maybe()
		api.On("PublishWebSocketEvent", "inbox_item", mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
			e.sent = append(e.sent, a.Get(1).(map[string]any)["item"].(map[string]any))
		}).Return().Maybe()
		api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
			e.logs = append(e.logs, a)
		}).Return().Maybe()
		fn(t, e)
		synctest.Wait()
	})
}

func (e *surveyNotices) publish(t *testing.T) {
	w := projReq(e.p, http.MethodPost, surveysPath, "u1", `{"title":"Lunch","questions":[{"text":"Where?","kind":"text"}]}`)
	require.Equal(t, 201, w.Code, w.Body.String())
}

func TestSurveyNotifyTwoPagesAfterResponse(t *testing.T) {
	surveyNotifyBubble(t, func(t *testing.T, e *surveyNotices) {
		e.inbox.release = make(chan struct{})
		e.publish(t)
		synctest.Wait()
		assert.Empty(t, e.inbox.calls, "the response does not wait")
		close(e.inbox.release)
		synctest.Wait()

		require.Len(t, e.inbox.calls, 2)
		assert.Len(t, e.inbox.calls[0], teamMemberPageSize-3, "no author, bot or deactivated user")
		require.Len(t, e.inbox.calls[1], 1)
		assert.Equal(t, "u2", e.inbox.calls[1][0].UserID)
		require.Len(t, e.sent, teamMemberPageSize-2)
		last := e.sent[len(e.sent)-1]
		assert.Equal(t, "survey", last["kind"])
		assert.Equal(t, "Lunch", last["survey_title"])
		assert.Equal(t, "u1", last["actor_id"])
		assert.Equal(t, "", last["snippet"])
		assert.Empty(t, e.logs)
	})
}

func TestSurveyNotifyDeletedSurvey(t *testing.T) {
	surveyNotifyBubble(t, func(t *testing.T, e *surveyNotices) {
		e.inbox.err = store.ErrNotFound
		e.publish(t)
		synctest.Wait()
		assert.Len(t, e.inbox.calls, 1)
		assert.Empty(t, e.sent)
		assert.Empty(t, e.logs)
	})
}

func TestSurveyNotifyInsertError(t *testing.T) {
	surveyNotifyBubble(t, func(t *testing.T, e *surveyNotices) {
		e.inbox.err = errors.New("boom")
		e.publish(t)
		synctest.Wait()
		assert.Len(t, e.inbox.calls, 2, "the next page still goes")
		assert.Len(t, e.sent, 1)
		require.Len(t, e.logs, 1)
		assert.Equal(t, []any{"workbench: add survey inbox items failed", "survey_id", e.inbox.calls[0][0].SurveyID, "error", "boom"}, e.logs[0])
	})
}
