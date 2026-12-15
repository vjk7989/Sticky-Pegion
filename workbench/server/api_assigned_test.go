package main

import (
	"context"
	"encoding/json"
	"fmt"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

type fakeAssigned struct {
	team, user string
	calls      int
	res        []*store.AssignedIssue
	err        error
}

func (f *fakeAssigned) ListAssignedIssues(_ context.Context, team, user string) ([]*store.AssignedIssue, error) {
	f.team, f.user = team, user
	f.calls++
	return f.res, f.err
}

const assignedPath = "/api/v1/teams/" + teamID + "/issues/assigned"

func assignedPlugin(t *testing.T, isMember bool) (*Plugin, *fakeAssigned) {
	t.Helper()
	p, api := apiPlugin(t)
	fa := &fakeAssigned{}
	p.assigned = fa
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(isMember).Maybe()
	return p, fa
}

func TestAssignedIssuesMemberGetsCallersIssues(t *testing.T) {
	p, fa := assignedPlugin(t, true)
	fa.res = []*store.AssignedIssue{
		{Issue: store.Issue{ID: issueID, ProjectID: projID, Number: 7, Title: "Fix", AssigneeID: "u1", LabelIDs: []string{}}, Key: "TSK-7"},
	}
	w := projReq(p, "GET", assignedPath, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Equal(t, teamID, fa.team)
	assert.Equal(t, "u1", fa.user, "the caller's own issues")
	var got []map[string]any
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &got))
	require.Len(t, got, 1)
	assert.Equal(t, "TSK-7", got[0]["key"])
	assert.Equal(t, "Fix", got[0]["title"], "issue fields are flat next to key")
	assert.Equal(t, float64(7), got[0]["number"])
}

func TestAssignedIssuesEmptyIsArray(t *testing.T) {
	p, _ := assignedPlugin(t, true)
	w := projReq(p, "GET", assignedPath, "u1", "")
	assert.Equal(t, 200, w.Code)
	assert.JSONEq(t, `[]`, w.Body.String())
}

func TestAssignedIssuesAccessAndMethods(t *testing.T) {
	p, fa := assignedPlugin(t, false)
	assert.Equal(t, 403, projReq(p, "GET", assignedPath, "u1", "").Code, "non-member")
	assert.Zero(t, fa.calls)
	assert.Equal(t, 401, projReq(p, "GET", assignedPath, "", "").Code)
	assert.Equal(t, 400, projReq(p, "GET", "/api/v1/teams/short/issues/assigned", "u1", "").Code)
	for _, m := range []string{"POST", "PUT", "PATCH", "DELETE"} {
		w := projReq(p, m, assignedPath, "", "{}") // 405 comes before auth
		assert.Equal(t, 405, w.Code, m)
		assert.JSONEq(t, `{"error":"method not allowed"}`, w.Body.String())
	}

	p2, api := apiPlugin(t)
	_ = api
	p2.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	assert.Equal(t, 503, projReq(p2, "GET", assignedPath, "u1", "").Code, "no assigned store")

	// The route does not shadow the key route.
	p3, _ := assignedPlugin(t, true)
	assert.NotEqual(t, 405, projReq(p3, "GET", "/api/v1/teams/"+teamID+"/issues/key/TSK-1", "u1", "").Code)
}

func TestAssignedIssuesStoreErrors(t *testing.T) {
	for _, tc := range []struct {
		err  error
		want int
	}{{store.ErrInvalid, 400}, {store.ErrNotFound, 404}, {fmt.Errorf("boom /secret"), 500}} {
		p, fa := assignedPlugin(t, true)
		api := p.API.(interface {
			On(string, ...any) *mock.Call
		})
		api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
		fa.err = tc.err
		w := projReq(p, "GET", assignedPath, "u1", "")
		assert.Equal(t, tc.want, w.Code, "%v", tc.err)
		assert.NotContains(t, w.Body.String(), "/secret")
	}
}
