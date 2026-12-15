package main

import (
	"context"
	"fmt"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const issueID = "issueidissueidissueidissu1"

type fakeIssues struct {
	issue            *store.Issue
	created          *store.Issue
	filter           store.IssueFilter
	patch            store.IssuePatch
	getErr, patchErr error
	deleted          bool
	keyTeam, keyArg  string
	keyErr           error
}

func (f *fakeIssues) CreateIssue(_ context.Context, i *store.Issue) error {
	i.ID = issueID
	f.created = i
	return nil
}
func (f *fakeIssues) GetIssue(context.Context, string) (*store.Issue, error) {
	return f.issue, f.getErr
}
func (f *fakeIssues) GetIssueByKey(_ context.Context, team, key string) (*store.Issue, error) {
	f.keyTeam, f.keyArg = team, key
	return f.issue, f.keyErr
}
func (f *fakeIssues) ListIssues(_ context.Context, _ string, fl store.IssueFilter) ([]*store.Issue, error) {
	f.filter = fl
	return nil, nil
}
func (f *fakeIssues) PatchIssue(_ context.Context, _ string, p store.IssuePatch) (*store.Issue, error) {
	f.patch = p
	if f.patchErr != nil {
		return nil, f.patchErr
	}
	return &store.Issue{ID: issueID, ProjectID: projID, Title: "new", UpdateAt: 1}, nil
}
func (f *fakeIssues) DeleteIssue(context.Context, string) error { f.deleted = true; return nil }

func issuePlugin(t *testing.T, isMember bool) (*Plugin, *fakeIssues, interface {
	On(string, ...any) *mock.Call
	AssertCalled(mock.TestingT, string, ...any) bool
	AssertNotCalled(mock.TestingT, string, ...any) bool
}) {
	p, api := apiPlugin(t)
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	fi := &fakeIssues{issue: &store.Issue{ID: issueID, ProjectID: projID}}
	p.issues = fi
	member(api, isMember)
	return p, fi, api
}

func publishes(api interface {
	On(string, ...any) *mock.Call
}, event string) {
	api.On("PublishWebSocketEvent", event, mock.Anything, mock.MatchedBy(func(b *model.WebsocketBroadcast) bool { return b.TeamId == teamID })).Return().Once()
}

var projIssues = "/api/v1/projects/" + projID + "/issues"
var issuePath = "/api/v1/issues/" + issueID

func TestCreateIssue(t *testing.T) {
	p, fi, api := issuePlugin(t, true)
	publishes(api, "issue_created")
	w := projReq(p, http.MethodPost, projIssues, "u1", `{"title":"T","status_id":"s"}`)
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	assert.Equal(t, projID, fi.created.ProjectID)
	assert.Equal(t, "u1", fi.created.CreatedBy)
	assert.Contains(t, w.Body.String(), issueID)
}

func TestCreateIssueIgnoresNothingUnknown(t *testing.T) {
	p, _, _ := issuePlugin(t, true)
	// project_id in the body is an unknown field: rejected, not honoured.
	w := projReq(p, http.MethodPost, projIssues, "u1", `{"title":"T","project_id":"other"}`)
	assert.Equal(t, 400, w.Code)
}

func TestIssueAccessViaProjectTeam(t *testing.T) {
	for _, tc := range []struct{ m, path, body string }{
		{"POST", projIssues, `{"title":"T"}`},
		{"GET", projIssues, ""},
		{"GET", issuePath, ""},
		{"PATCH", issuePath, `{"title":"x"}`},
		{"DELETE", issuePath, ""},
		{"GET", fmt.Sprintf("/api/v1/teams/%s/issues/key/ABC-1", teamID), ""},
	} {
		t.Run(tc.m+" "+tc.path, func(t *testing.T) {
			p, fi, _ := issuePlugin(t, false)
			w := projReq(p, tc.m, tc.path, "u1", tc.body)
			assert.Equal(t, 403, w.Code)
			assert.Nil(t, fi.created)
			assert.False(t, fi.deleted)
		})
	}
}

func TestIssueMissing404(t *testing.T) {
	p, _ := apiPlugin(t) // no permission call expected
	fi := &fakeIssues{getErr: store.ErrNotFound}
	p.store, p.issues = &fakeStore{}, fi
	for _, m := range []string{"GET", "PATCH", "DELETE"} {
		assert.Equal(t, 404, projReq(p, m, issuePath, "u1", `{}`).Code, m)
	}
}

func TestListIssueParams(t *testing.T) {
	p, fi, _ := issuePlugin(t, true)
	w := projReq(p, "GET", projIssues, "u1", "")
	require.Equal(t, 200, w.Code)
	assert.JSONEq(t, `[]`, w.Body.String())
	assert.Nil(t, fi.filter.StatusID)
	assert.Nil(t, fi.filter.ParentID)

	projReq(p, "GET", projIssues+"?parent_id=&status_id=s1&assignee_id=u&page=2&per_page=5", "u1", "")
	require.NotNil(t, fi.filter.ParentID)
	assert.Equal(t, "", *fi.filter.ParentID)
	assert.Equal(t, "s1", *fi.filter.StatusID)
	assert.Equal(t, "u", *fi.filter.AssigneeID)
	assert.Equal(t, 2, fi.filter.Page)
	assert.Equal(t, 5, fi.filter.PerPage)

	assert.Equal(t, 400, projReq(p, "GET", projIssues+"?page=x", "u1", "").Code)
	assert.Equal(t, 400, projReq(p, "GET", projIssues+"?per_page=-1", "u1", "").Code)
}

func TestPatchIssueKnownFieldsOnly(t *testing.T) {
	p, fi, api := issuePlugin(t, true)
	publishes(api, "issue_updated")
	w := projReq(p, "PATCH", issuePath, "u1", `{"title":"new","priority":3,"parent_id":"","sort_order":1.5}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	require.NotNil(t, fi.patch.Title)
	assert.Equal(t, "new", *fi.patch.Title)
	assert.Equal(t, 3, *fi.patch.Priority)
	assert.Equal(t, "", *fi.patch.ParentID)
	assert.Equal(t, 1.5, *fi.patch.SortOrder)
	assert.Nil(t, fi.patch.StatusID)

	w = projReq(p, "PATCH", issuePath, "u1", `{"title":"x","number":9}`)
	assert.Equal(t, 400, w.Code)
}

func TestPatchCrossProjectParent400(t *testing.T) {
	p, fi, _ := issuePlugin(t, true)
	fi.patchErr = fmt.Errorf("%w: parent belongs to another project", store.ErrInvalid)
	w := projReq(p, "PATCH", issuePath, "u1", `{"parent_id":"x"}`)
	assert.Equal(t, 400, w.Code)
	assert.Contains(t, w.Body.String(), "another project")
}

func TestDeleteIssue(t *testing.T) {
	p, fi, api := issuePlugin(t, true)
	api.On("PublishWebSocketEvent", "issue_deleted", map[string]any{"issue_id": issueID, "project_id": projID}, mock.Anything).Return().Once()
	w := projReq(p, "DELETE", issuePath, "u1", "")
	assert.Equal(t, 204, w.Code)
	assert.Empty(t, w.Body.String())
	assert.True(t, fi.deleted)
}

func TestIssueByKey(t *testing.T) {
	p, fi, _ := issuePlugin(t, true)
	path := fmt.Sprintf("/api/v1/teams/%s/issues/key/ABC-12", teamID)
	assert.Equal(t, 200, projReq(p, "GET", path, "u1", "").Code)
	assert.Equal(t, teamID, fi.keyTeam)
	assert.Equal(t, "ABC-12", fi.keyArg)

	fi.keyErr = fmt.Errorf("%w: key must look like ABC-12", store.ErrInvalid)
	assert.Equal(t, 400, projReq(p, "GET", fmt.Sprintf("/api/v1/teams/%s/issues/key/bad", teamID), "u1", "").Code)
}

func TestIssueRoutesMethodAndNoStore(t *testing.T) {
	p, _ := apiPlugin(t)
	assert.Equal(t, 405, projReq(p, "PUT", issuePath, "", "").Code)
	assert.Equal(t, 405, projReq(p, "PATCH", projIssues, "", "").Code)
	assert.Equal(t, 401, projReq(p, "GET", issuePath, "", "").Code)
	assert.Equal(t, 503, projReq(p, "GET", issuePath, "u1", "").Code)
}
