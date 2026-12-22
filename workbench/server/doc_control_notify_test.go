package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// dcInbox records each AddDocItems call; fail numbers the calls that error.
type dcInbox struct {
	mu    sync.Mutex
	calls [][]*store.InboxItem
	fail  map[int]bool
}

func (f *dcInbox) AddDocItems(_ context.Context, items []*store.InboxItem) ([]*store.InboxItem, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, items)
	if f.fail[len(f.calls)] {
		return nil, errors.New("down")
	}
	return items, nil
}

func (f *dcInbox) users() (out [][]string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, call := range f.calls {
		var ids []string
		for _, it := range call {
			ids = append(ids, it.UserID)
		}
		out = append(out, ids)
	}
	return out
}

func dcNotifyPlugin(t *testing.T) (*Plugin, *fakeDocControl, *dcInbox, func() []string) {
	t.Helper()
	p, dc, api := dcPlugin(t, false)
	inbox := &dcInbox{}
	p.docInbox = inbox
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	var mu sync.Mutex
	var sent []string
	api.On("PublishWebSocketEvent", "inbox_item", mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		mu.Lock()
		defer mu.Unlock()
		sent = append(sent, a.Get(2).(*model.WebsocketBroadcast).UserId)
	}).Maybe()
	dcLookup(api, dcUser(dcApprover))
	return p, dc, inbox, func() []string {
		mu.Lock()
		defer mu.Unlock()
		return append([]string(nil), sent...)
	}
}

func dcSign(p *Plugin, decision string) int {
	return projReq(p, http.MethodPost, dcBase+dcRelID+"/sign", toMe, `{"decision":"`+decision+`","note":"secret note"}`).Code
}

func TestDocControlNotifySubmit(t *testing.T) {
	p, _, inbox, sent := dcNotifyPlugin(t)
	w := projReq(p, http.MethodPost, dcDocPath, toMe, `{"version":3,"approver_ids":["`+dcApprover+`"]}`)
	require.Equal(t, 201, w.Code, w.Body.String())
	require.Len(t, inbox.calls, 1)
	assert.Equal(t, []*store.InboxItem{{UserID: dcApprover, Kind: "doc", TeamID: teamID, DocID: docIDc, ActorID: toMe, Snippet: "Approval requested"}}, inbox.calls[0])
	assert.Equal(t, []string{dcApprover}, sent())
}

func TestDocControlNotifyRejected(t *testing.T) {
	p, dc, inbox, sent := dcNotifyPlugin(t)
	dc.status = "rejected"
	require.Equal(t, 200, dcSign(p, "reject"))
	require.Len(t, inbox.calls, 1)
	assert.Equal(t, [][]string{{dcSubmitter}}, inbox.users())
	assert.Equal(t, "Release rejected", inbox.calls[0][0].Snippet)
	assert.Equal(t, []string{dcSubmitter}, sent())
}

func TestDocControlNotifyNothing(t *testing.T) {
	// No GetUsersInTeam mock: neither case may start a team notice.
	for status, decision := range map[string]string{"review": "approve", "effective": "read"} {
		p, dc, inbox, _ := dcNotifyPlugin(t)
		dc.status = status
		require.Equal(t, 200, dcSign(p, decision), status)
		assert.Empty(t, inbox.calls, status)
	}
}

func TestDocControlNotifyFailureKeepsStatus(t *testing.T) {
	p, dc, inbox, sent := dcNotifyPlugin(t)
	inbox.fail = map[int]bool{1: true, 2: true}
	w := projReq(p, http.MethodPost, dcDocPath, toMe, `{"version":3,"approver_ids":["`+dcApprover+`"]}`)
	assert.Equal(t, 201, w.Code)
	dc.status = "rejected"
	assert.Equal(t, 200, dcSign(p, "reject"))
	assert.Len(t, inbox.calls, 2)
	assert.Empty(t, sent())
}

func dcPage(prefix string, n int) []*model.User {
	users := make([]*model.User, n)
	for i := range users {
		users[i] = dcUser(fmt.Sprintf("%s%020d", prefix, i))
	}
	return users
}

func TestDocControlNotifyTeam(t *testing.T) {
	p, dc, inbox, sent := dcNotifyPlugin(t)
	api := p.API.(interface {
		On(string, ...any) *mock.Call
	})
	first := dcPage("aaaaaa", teamMemberPageSize)
	first[0], first[1] = dcUser(dcApprover), dcUser(dcSubmitter)
	first[2].IsBot, first[3].DeleteAt = true, 1
	bots := dcPage("bbbbbb", teamMemberPageSize)
	for _, u := range bots {
		u.IsBot = true
	}
	for page, users := range [][]*model.User{first, bots, dcPage("cccccc", teamMemberPageSize), dcPage("dddddd", 1)} {
		api.On("GetUsersInTeam", teamID, page, teamMemberPageSize).Return(users, nil).Once()
	}
	inbox.fail = map[int]bool{2: true}
	dc.status = "effective"
	release := dc.release()
	release.Number = 2

	p.notifyTeamToRead(context.Background(), release, dcApprover)

	got := inbox.users()
	require.Len(t, got, 3, "one call per page with someone on it")
	// The approver, the bot and the deactivated user are left out.
	assert.Len(t, got[0], teamMemberPageSize-3)
	assert.Equal(t, dcSubmitter, got[0][0])
	assert.NotContains(t, got[0], dcApprover)
	assert.Len(t, got[2], 1, "a failed insert does not stop the next page")
	assert.Len(t, sent(), teamMemberPageSize-3+1)
	assert.Equal(t, "Version 2 is official. Please read and confirm it", inbox.calls[0][0].Snippet)
}

func TestDocControlNotifyTeamLookupError(t *testing.T) {
	p, dc, inbox, _ := dcNotifyPlugin(t)
	api := p.API.(interface {
		On(string, ...any) *mock.Call
	})
	appErr := model.NewAppError("x", "y", nil, "", http.StatusInternalServerError)
	api.On("GetUsersInTeam", teamID, 0, teamMemberPageSize).Return(dcPage("aaaaaa", teamMemberPageSize), nil).Once()
	api.On("GetUsersInTeam", teamID, 1, teamMemberPageSize).Return(nil, appErr).Once()
	p.notifyTeamToRead(context.Background(), dc.release(), dcApprover)
	assert.Len(t, inbox.calls, 1)
}

func TestDocControlNotifySignDoesNotWait(t *testing.T) {
	p, dc, inbox, sent := dcNotifyPlugin(t)
	api := p.API.(interface {
		On(string, ...any) *mock.Call
	})
	unblock := make(chan struct{})
	api.On("GetUsersInTeam", teamID, 0, teamMemberPageSize).Run(func(mock.Arguments) { <-unblock }).
		Return([]*model.User{dcUser(dcSubmitter), dcUser(toMe)}, nil).Once()
	dc.status = "effective"

	code := make(chan int)
	go func() { code <- dcSign(p, "approve") }()
	select {
	case c := <-code:
		assert.Equal(t, 200, c)
	case <-time.After(5 * time.Second):
		close(unblock)
		t.Fatal("the sign response waited for the team notice")
	}
	assert.Empty(t, inbox.users())
	close(unblock)
	require.Eventually(t, func() bool { return len(sent()) == 1 }, 5*time.Second, 5*time.Millisecond)
	assert.Equal(t, [][]string{{dcSubmitter}}, inbox.users())
}
