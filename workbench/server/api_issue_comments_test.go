package main

import (
	"context"
	"errors"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const icID = "commentcommentcommentcomm1"

var (
	icList = "/api/v1/issues/" + issueID + "/comments"
	icPath = "/api/v1/issue_comments/" + icID
)

type fakeIssueComments struct {
	author, prev           string
	authors, recipients    []string
	writes, notices        int
	err, noticeErr         error
	unchanged, returnItems bool
}

func (f *fakeIssueComments) CreateIssueComment(_ context.Context, issue, user, msg string) (*store.IssueComment, error) {
	f.writes++
	return &store.IssueComment{ID: icID, IssueID: issue, UserID: user, Message: msg}, f.err
}
func (f *fakeIssueComments) ListIssueComments(context.Context, string) ([]*store.IssueComment, error) {
	return nil, f.err
}
func (f *fakeIssueComments) IssueCommentAuthors(context.Context, string) ([]string, error) {
	return f.authors, nil
}
func (f *fakeIssueComments) GetIssueComment(context.Context, string) (*store.IssueComment, error) {
	return &store.IssueComment{ID: icID, IssueID: issueID, UserID: f.author}, f.err
}
func (f *fakeIssueComments) PatchIssueComment(_ context.Context, id, msg string) (*store.IssueComment, string, bool, error) {
	f.writes++
	return &store.IssueComment{ID: id, IssueID: issueID, Message: msg}, f.prev, !f.unchanged, nil
}
func (f *fakeIssueComments) DeleteIssueComment(context.Context, string) (*store.IssueComment, error) {
	f.writes++
	return &store.IssueComment{ID: icID}, nil
}
func (f *fakeIssueComments) AddCommentNotices(_ context.Context, _ string, r []string) ([]*store.InboxItem, error) {
	f.notices++
	f.recipients = r
	if f.returnItems {
		return []*store.InboxItem{{UserID: r[0]}}, nil
	}
	return nil, f.noticeErr
}

type icAPI = interface {
	On(string, ...any) *mock.Call
	AssertCalled(mock.TestingT, string, ...any) bool
	AssertNotCalled(mock.TestingT, string, ...any) bool
}

func icPlugin(t *testing.T, isMember bool) (*Plugin, *fakeIssues, *fakeIssueComments, icAPI) {
	p, fi, api := issuePlugin(t, isMember)
	fc := &fakeIssueComments{author: "u1"}
	p.issueComments = fc
	return p, fi, fc, api
}

// icEvent expects one issue_detail_changed event that carries only the issue id.
func icEvent(api icAPI) {
	api.On("PublishWebSocketEvent", "issue_detail_changed", map[string]any{"issue_id": issueID},
		mock.MatchedBy(func(b *model.WebsocketBroadcast) bool { return b.TeamId == teamID })).Return().Once()
}

func icViewer(api icAPI, id string, ok bool) {
	api.On("HasPermissionToTeam", id, teamID, model.PermissionViewTeam).Return(ok)
}

func TestIssueCommentListIsBareArray(t *testing.T) {
	p, _, _, _ := icPlugin(t, true)
	w := projReq(p, "GET", icList, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.JSONEq(t, `[]`, w.Body.String())
}

func TestIssueCommentCreateNotifies(t *testing.T) {
	p, fi, fc, api := icPlugin(t, true)
	fi.issue.AssigneeID = "assignee"
	fc.authors, fc.returnItems = []string{"past", "gone", "bot", "left"}, true
	icEvent(api)
	api.On("GetUsersByUsernames", []string{"ann"}).Return([]*model.User{{Id: "ann"}}, nil).Once()
	api.On("GetUsersByIds", []string{"past", "gone", "bot", "left", "assignee"}).Return([]*model.User{
		{Id: "past"}, {Id: "gone", DeleteAt: 1}, {Id: "bot", IsBot: true}, {Id: "left"}, {Id: "assignee"},
	}, nil).Once()
	for _, id := range []string{"ann", "past", "assignee"} {
		icViewer(api, id, true)
	}
	icViewer(api, "left", false)
	api.On("PublishWebSocketEvent", "inbox_item", mock.Anything,
		mock.MatchedBy(func(b *model.WebsocketBroadcast) bool { return b.UserId == "ann" })).Return().Once()

	w := projReq(p, "POST", icList, "u1", `{"message":"hi @ann"}`)
	require.Equal(t, 201, w.Code, w.Body.String())
	assert.Contains(t, w.Body.String(), `"message":"hi @ann"`)
	assert.Equal(t, []string{"ann", "past", "assignee"}, fc.recipients)
	api.AssertCalled(t, "PublishWebSocketEvent", "inbox_item", mock.Anything, mock.Anything)
}

func TestIssueCommentNoticeFailureKeepsResponse(t *testing.T) {
	p, fi, fc, api := icPlugin(t, true)
	fi.issue.AssigneeID = "assignee"
	fc.noticeErr = errors.New("db down")
	icEvent(api)
	api.On("GetUsersByIds", []string{"assignee"}).Return([]*model.User{{Id: "assignee"}}, nil).Once()
	icViewer(api, "assignee", true)
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Return().Once()
	assert.Equal(t, 201, projReq(p, "POST", icList, "u1", `{"message":"x"}`).Code)
	assert.Equal(t, 1, fc.notices)
}

func TestIssueCommentPatch(t *testing.T) {
	p, _, fc, api := icPlugin(t, true)
	fc.prev = "@ann"
	icEvent(api)
	api.On("GetUsersByUsernames", []string{"bob"}).Return([]*model.User{{Id: "bob"}}, nil).Once()
	icViewer(api, "bob", true)
	w := projReq(p, "PATCH", icPath, "u1", `{"message":"@ann @bob"}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Equal(t, []string{"bob"}, fc.recipients)

	// an unchanged message announces nothing
	p, _, fc, api = icPlugin(t, true)
	fc.unchanged = true
	require.Equal(t, 200, projReq(p, "PATCH", icPath, "u1", `{"message":"@bob"}`).Code)
	assert.Zero(t, fc.notices)
	api.AssertNotCalled(t, "PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything)
}

func TestIssueCommentPatchAndDeleteRights(t *testing.T) {
	for _, tc := range []struct {
		method, author string
		admin          bool
		code           int
	}{
		{"PATCH", "u2", true, 403},
		{"DELETE", "u1", false, 204},
		{"DELETE", "u2", true, 204},
		{"DELETE", "u2", false, 403},
	} {
		p, _, fc, api := icPlugin(t, true)
		fc.author = tc.author
		api.On("HasPermissionToTeam", "u1", teamID, model.PermissionManageTeam).Return(tc.admin).Maybe()
		if tc.code == 204 {
			icEvent(api)
		}
		w := projReq(p, tc.method, icPath, "u1", `{"message":"x"}`)
		assert.Equal(t, tc.code, w.Code, "%+v", tc)
		assert.Equal(t, tc.code == 204, fc.writes == 1, "%+v", tc)
	}
}

func TestIssueCommentRefusals(t *testing.T) {
	reqs := []struct{ method, path string }{{"GET", icList}, {"POST", icList}, {"PATCH", icPath}, {"DELETE", icPath}}
	for _, r := range reqs {
		p, _, fc, _ := icPlugin(t, false)
		assert.Equal(t, 403, projReq(p, r.method, r.path, "u1", `{"message":"x"}`).Code, r)
		assert.Zero(t, fc.writes, r)

		p.issueComments = nil // answers before the membership check
		assert.Equal(t, 503, projReq(p, r.method, r.path, "u1", `{"message":"x"}`).Code, r)
	}
	for _, r := range reqs[1:3] {
		p, _, fc, _ := icPlugin(t, true)
		assert.Equal(t, 400, projReq(p, r.method, r.path, "u1", `{"message":"x","user_id":"u2"}`).Code, r)
		assert.Zero(t, fc.writes, r)
	}
}

func TestIssueCommentStoreErrors(t *testing.T) {
	for err, code := range map[error]int{store.ErrNotFound: 404, store.ErrRetry: 409, store.ErrInvalid: 400} {
		p, _, fc, _ := icPlugin(t, true)
		fc.err = err
		assert.Equal(t, code, projReq(p, "POST", icList, "u1", `{"message":"x"}`).Code, err)
	}
}
