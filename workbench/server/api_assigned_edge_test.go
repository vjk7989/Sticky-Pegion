package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

type aaeMock interface {
	On(string, ...any) *mock.Call
}

func TestAaeMethodsBeforeAuth(t *testing.T) {
	// No HasPermissionToTeam expectation: a call would fail the mock.
	p, api := apiPlugin(t)
	fa := &fakeAssigned{}
	p.assigned = fa
	p.store = &fakeStore{}
	_ = api
	for _, m := range []string{"POST", "PUT", "DELETE"} {
		for _, user := range []string{"", "u1"} {
			w := projReq(p, m, assignedPath, user, "{}")
			assert.Equal(t, 405, w.Code, "%s user=%q", m, user)
			assert.JSONEq(t, `{"error":"method not allowed"}`, w.Body.String())
		}
	}
	assert.Zero(t, fa.calls)
}

func TestAaeTrailingSlashNotFound(t *testing.T) {
	p, fa := assignedPlugin(t, true)
	w := projReq(p, "GET", assignedPath+"/", "u1", "")
	assert.Equal(t, 404, w.Code)
	assert.JSONEq(t, `{"error":"not found"}`, w.Body.String())
	assert.Zero(t, fa.calls)
}

func TestAaeQueryParamsIgnored(t *testing.T) {
	p, fa := assignedPlugin(t, true)
	w := projReq(p, "GET", assignedPath+"?user_id=other&team_id=x&per_page=1&page=9", "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Equal(t, teamID, fa.team)
	assert.Equal(t, "u1", fa.user, "the user comes from the header only")
}

func TestAaeUserHeaderTrimmed(t *testing.T) {
	p, fa := assignedPlugin(t, true)
	w := projReq(p, "GET", assignedPath, "  u1\t", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Equal(t, "u1", fa.user)
}

func TestAaeInvalidUserHeader(t *testing.T) {
	// Whitespace-only is unauthenticated.
	p, fa := assignedPlugin(t, true)
	assert.Equal(t, 401, projReq(p, "GET", assignedPath, "   ", "").Code)
	assert.Zero(t, fa.calls)

	// A garbage id the server says is not a member: 403.
	p2, api2 := apiPlugin(t)
	fa2 := &fakeAssigned{}
	p2.assigned, p2.store = fa2, &fakeStore{}
	api2.On("HasPermissionToTeam", "garbage", teamID, model.PermissionViewTeam).Return(false)
	assert.Equal(t, 403, projReq(p2, "GET", assignedPath, "garbage", "").Code)
	assert.Zero(t, fa2.calls)

	// If the permission check let it through, the store's ErrInvalid is a 400, never 500.
	p3, api3 := apiPlugin(t)
	fa3 := &fakeAssigned{err: fmt.Errorf("user_id: must be a valid id: %w", store.ErrInvalid)}
	p3.assigned, p3.store = fa3, &fakeStore{}
	api3.On("HasPermissionToTeam", "garbage", teamID, model.PermissionViewTeam).Return(true)
	w := projReq(p3, "GET", assignedPath, "garbage", "")
	assert.Equal(t, 400, w.Code)
	assert.Equal(t, "garbage", fa3.user)
}

func TestAaeBadTeamIDs(t *testing.T) {
	p, fa := assignedPlugin(t, true)
	for _, team := range []string{
		"%00bcdefghijklmnopqrstuvwxy", // NUL
		"abcdefghijklmnopqrstuvwxyz0", // 27 chars
		"abcdefghijklmnopqrstuvwxy",   // 25 chars
		"abcdefghijklm-opqrstuvwxyz",  // punctuation
		"abcdefghijklm%20opqrstuvwxy",
	} {
		w := projReq(p, "GET", "/api/v1/teams/"+team+"/issues/assigned", "u1", "")
		assert.Equal(t, 400, w.Code, team)
		assert.JSONEq(t, `{"error":"invalid team id"}`, w.Body.String(), team)
	}
	assert.Zero(t, fa.calls, "a bad id never reaches the store, so no pq error")
}

func TestAaeNonMemberAndDeactivated(t *testing.T) {
	// The plugin API has no separate "deactivated" signal here; a deactivated
	// user fails HasPermissionToTeam, which is the 403 path.
	p, fa := assignedPlugin(t, false)
	w := projReq(p, "GET", assignedPath, "u1", "")
	assert.Equal(t, 403, w.Code)
	assert.JSONEq(t, `{"error":"forbidden"}`, w.Body.String())
	assert.Zero(t, fa.calls)
}

func TestAaeNoMainStore(t *testing.T) {
	// The assigned store is set but the main store is not: teamAccess answers 503.
	p, _ := apiPlugin(t)
	fa := &fakeAssigned{}
	p.assigned = fa
	assert.Equal(t, 503, projReq(p, "GET", assignedPath, "u1", "").Code)
	assert.Zero(t, fa.calls)
}

func TestAaeNilResultIsArray(t *testing.T) {
	p, fa := assignedPlugin(t, true)
	fa.res = nil
	w := projReq(p, "GET", assignedPath, "u1", "")
	require.Equal(t, 200, w.Code)
	assert.JSONEq(t, `[]`, w.Body.String())
	fa.res = []*store.AssignedIssue{}
	w = projReq(p, "GET", assignedPath, "u1", "")
	assert.JSONEq(t, `[]`, w.Body.String())
}

func TestAaeJSONShapeMatchesWebapp(t *testing.T) {
	p, fa := assignedPlugin(t, true)
	fa.res = []*store.AssignedIssue{
		{Issue: store.Issue{ID: issueID, ProjectID: projID, Number: 7, Title: "Fix", LabelIDs: []string{}, AssigneeID: "u1"}, Key: "TSK-7"},
		{Issue: store.Issue{ID: issueID, ProjectID: projID, Number: 8, Title: "Two", LabelIDs: []string{"l1"}, AssigneeID: "u1"}, Key: "TSK-8"},
	}
	w := projReq(p, "GET", assignedPath, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	var got []map[string]any
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &got))
	require.Len(t, got, 2)

	// types.ts: AssignedIssue = Issue & {key: string}
	want := []string{"id", "project_id", "number", "title", "description", "status_id", "priority", "assignee_id",
		"parent_id", "sort_order", "milestone_id", "component_id", "label_ids", "created_by", "create_at",
		"update_at", "delete_at", "due_date", "sprint_id", "key"}
	sort.Strings(want)
	for _, m := range got {
		keys := []string{}
		for k := range m {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		assert.Equal(t, want, keys)
		assert.NotContains(t, m, "Issue", "no nested Issue object")
	}
	assert.Equal(t, []any{}, got[0]["label_ids"])
	assert.Equal(t, []any{"l1"}, got[1]["label_ids"])
	assert.Equal(t, "TSK-8", got[1]["key"])
	assert.Contains(t, w.Header().Get("Content-Type"), "application/json")
}

func TestAaeStoreErrorsLeakNothing(t *testing.T) {
	for _, tc := range []struct {
		err  error
		want int
	}{
		{errors.New(`pq: relation "wb_issues" does not exist at G:\data\pg\base`), 500},
		{fmt.Errorf("wrapped: %w", errors.New("/var/lib/postgresql/secret")), 500},
		{store.ErrConflict, 409},
		{store.ErrRetry, 409},
	} {
		p, fa := assignedPlugin(t, true)
		p.API.(aaeMock).On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
		fa.err = tc.err
		w := projReq(p, "GET", assignedPath, "u1", "")
		assert.Equal(t, tc.want, w.Code, "%v", tc.err)
		body := w.Body.String()
		for _, leak := range []string{"pq:", "wb_issues", `G:\`, "/var/lib", "secret"} {
			assert.NotContains(t, body, leak)
		}
	}
}
