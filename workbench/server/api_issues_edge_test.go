package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// ieOtherTeam is a second valid team id, used where the project's team must
// differ from any team in the URL.
const ieOtherTeam = "zyxwvutsrqponmlkjihgfedcba"

var ieKeyPath = fmt.Sprintf("/api/v1/teams/%s/issues/key/ABC-1", teamID)

// ieIssues is a configurable issue store that records every call.
type ieIssues struct {
	issue                                             *store.Issue
	getErr, createErr, listErr, patchErr, deleteErr   error
	keyErr                                            error
	keyIssue                                          *store.Issue
	patched                                           *store.Issue
	created                                           *store.Issue
	filter                                            store.IssueFilter
	patch                                             store.IssuePatch
	patchID, deleteID, listProject, keyTeam, keyArg   string
	getCalls, createCalls, listCalls, patchCalls, del int
	keyCalls                                          int
	goneAfterDelete                                   bool
}

func (f *ieIssues) CreateIssue(_ context.Context, i *store.Issue) error {
	f.createCalls++
	if f.createErr != nil {
		return f.createErr
	}
	i.ID = issueID
	i.Number = 7
	f.created = i
	return nil
}

func (f *ieIssues) GetIssue(context.Context, string) (*store.Issue, error) {
	f.getCalls++
	if f.goneAfterDelete && f.del > 0 {
		return nil, store.ErrNotFound
	}
	return f.issue, f.getErr
}

func (f *ieIssues) GetIssueByKey(_ context.Context, team, key string) (*store.Issue, error) {
	f.keyCalls++
	f.keyTeam, f.keyArg = team, key
	return f.keyIssue, f.keyErr
}

func (f *ieIssues) ListIssues(_ context.Context, projectID string, fl store.IssueFilter) ([]*store.Issue, error) {
	f.listCalls++
	f.listProject, f.filter = projectID, fl
	return nil, f.listErr
}

func (f *ieIssues) PatchIssue(_ context.Context, id string, p store.IssuePatch) (*store.Issue, error) {
	f.patchCalls++
	f.patchID, f.patch = id, p
	if f.patchErr != nil {
		return nil, f.patchErr
	}
	// Like the real store, an all-nil patch is a true no-op: the current
	// issue comes back with its UpdateAt unchanged.
	if p == (store.IssuePatch{}) {
		return f.issue, nil
	}
	return f.patched, nil
}

func (f *ieIssues) DeleteIssue(_ context.Context, id string) error {
	f.deleteID = id
	if f.deleteErr != nil {
		return f.deleteErr
	}
	f.del++
	return nil
}

type ieEvent struct {
	name    string
	payload map[string]any
	team    string
}

type ieRec struct {
	events []ieEvent
	logs   []string
}

// ieSetup builds a plugin whose project lives in projTeam. When member is
// non-nil, "u1" gets that membership answer for projTeam; when nil, no
// permission call is allowed. Websocket events and LogError calls are
// recorded rather than asserted, so tests can check their absence.
func ieSetup(t *testing.T, projTeam string, isMember *bool) (*Plugin, *plugintest.API, *ieIssues, *ieRec) {
	p, api := apiPlugin(t)
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: projTeam}}
	fi := &ieIssues{
		issue:   &store.Issue{ID: issueID, ProjectID: projID, Title: "old", AssigneeID: "a1", UpdateAt: 100},
		patched: &store.Issue{ID: issueID, ProjectID: projID, Title: "patched", UpdateAt: 200},
	}
	p.issues = fi
	if isMember != nil {
		api.On("HasPermissionToTeam", "u1", projTeam, model.PermissionViewTeam).Return(*isMember)
	}
	rec := &ieRec{}
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Maybe().Run(func(a mock.Arguments) {
		b, _ := a.Get(2).(*model.WebsocketBroadcast)
		ev := ieEvent{name: a.String(0)}
		ev.payload, _ = a.Get(1).(map[string]any)
		if b != nil {
			ev.team = b.TeamId
		}
		rec.events = append(rec.events, ev)
	}).Return()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Maybe().Run(func(a mock.Arguments) {
		rec.logs = append(rec.logs, fmt.Sprint(a...))
	}).Return()
	return p, api, fi, rec
}

func ieTrue() *bool  { b := true; return &b }
func ieFalse() *bool { b := false; return &b }

// ieErr decodes {"error": msg} and fails unless that is the whole body.
func ieErr(t *testing.T, body string) string {
	t.Helper()
	var out map[string]any
	require.NoError(t, json.Unmarshal([]byte(body), &out), "body: %q", body)
	require.Len(t, out, 1, "body: %q", body)
	msg, ok := out["error"].(string)
	require.True(t, ok, "body: %q", body)
	return msg
}

// AC: 405 JSON before auth for any unlisted method on every issue route.
func TestEdgeIssueRoutesMethodNotAllowedBeforeAuth(t *testing.T) {
	for _, tc := range []struct{ m, path string }{
		{http.MethodPut, projIssues},
		{http.MethodDelete, projIssues},
		{http.MethodPatch, projIssues},
		{http.MethodPost, issuePath},
		{http.MethodPut, issuePath},
		{http.MethodPost, ieKeyPath},
		{http.MethodPatch, ieKeyPath},
		{http.MethodDelete, ieKeyPath},
	} {
		t.Run(tc.m+" "+tc.path, func(t *testing.T) {
			p, _ := apiPlugin(t) // no store, no user: 405 must still win
			w := projReq(p, tc.m, tc.path, "", "")
			assert.Equal(t, http.StatusMethodNotAllowed, w.Code)
			assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
			assert.Equal(t, "method not allowed", ieErr(t, w.Body.String()))
		})
	}
}

// AC: 401 with no user, before the store is consulted (no store would be 503).
func TestEdgeIssueRoutesNoUser401(t *testing.T) {
	for _, tc := range []struct{ m, path string }{
		{http.MethodPost, projIssues},
		{http.MethodGet, projIssues},
		{http.MethodGet, issuePath},
		{http.MethodPatch, issuePath},
		{http.MethodDelete, issuePath},
		{http.MethodGet, ieKeyPath},
	} {
		for _, user := range []string{"", "   "} {
			t.Run(fmt.Sprintf("%s %s %q", tc.m, tc.path, user), func(t *testing.T) {
				p, _ := apiPlugin(t)
				w := projReq(p, tc.m, tc.path, user, `{"title":"T"}`)
				assert.Equal(t, http.StatusUnauthorized, w.Code)
				assert.Equal(t, "unauthorized", ieErr(t, w.Body.String()))
			})
		}
	}
}

// AC: 404 for a missing project, with no permission call and no store write.
func TestEdgeIssueMissingProjectNoPermissionCall(t *testing.T) {
	for _, m := range []string{http.MethodPost, http.MethodGet} {
		t.Run(m, func(t *testing.T) {
			p, _, fi, rec := ieSetup(t, teamID, nil)
			p.store = &fakeStore{getErr: store.ErrNotFound}
			w := projReq(p, m, projIssues, "u1", `{"title":"T"}`)
			assert.Equal(t, http.StatusNotFound, w.Code)
			assert.Equal(t, "not found", ieErr(t, w.Body.String()))
			assert.Zero(t, fi.createCalls)
			assert.Zero(t, fi.listCalls)
			assert.Empty(t, rec.events)
		})
	}
}

// AC: an issue whose project is gone is 404 for GET/PATCH/DELETE, no mutation.
func TestEdgeIssueOrphanProject404(t *testing.T) {
	for _, m := range []string{http.MethodGet, http.MethodPatch, http.MethodDelete} {
		t.Run(m, func(t *testing.T) {
			p, _, fi, rec := ieSetup(t, teamID, nil)
			p.store = &fakeStore{getErr: store.ErrNotFound}
			w := projReq(p, m, issuePath, "u1", `{"title":"x"}`)
			assert.Equal(t, http.StatusNotFound, w.Code)
			assert.Zero(t, fi.patchCalls)
			assert.Empty(t, fi.deleteID)
			assert.Empty(t, rec.events)
		})
	}
}

// AC: access is decided by the project's team; non-members cause no write
// and no event.
func TestEdgeIssueNonMemberNoWriteNoEvent(t *testing.T) {
	for _, tc := range []struct{ m, path, body string }{
		{http.MethodPost, projIssues, `{"title":"T"}`},
		{http.MethodGet, projIssues, ""},
		{http.MethodPatch, issuePath, `{"title":"x"}`},
		{http.MethodDelete, issuePath, ""},
	} {
		t.Run(tc.m+" "+tc.path, func(t *testing.T) {
			p, _, fi, rec := ieSetup(t, ieOtherTeam, ieFalse())
			w := projReq(p, tc.m, tc.path, "u1", tc.body)
			assert.Equal(t, http.StatusForbidden, w.Code)
			assert.Zero(t, fi.createCalls+fi.listCalls+fi.patchCalls)
			assert.Empty(t, fi.deleteID)
			assert.Empty(t, rec.events)
		})
	}
}

// AC: events go to the project's team only (here a team that appears in no URL).
func TestEdgeIssueEventsTargetProjectTeam(t *testing.T) {
	t.Run("create", func(t *testing.T) {
		p, _, fi, rec := ieSetup(t, ieOtherTeam, ieTrue())
		w := projReq(p, http.MethodPost, projIssues, "u1", `{"title":"T"}`)
		require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
		require.Len(t, rec.events, 1)
		ev := rec.events[0]
		assert.Equal(t, "issue_created", ev.name)
		assert.Equal(t, ieOtherTeam, ev.team)
		require.Len(t, ev.payload, 1)
		assertWireEqual(t, fi.created, ev.payload["issue"])
	})
	t.Run("patch", func(t *testing.T) {
		p, _, fi, rec := ieSetup(t, ieOtherTeam, ieTrue())
		w := projReq(p, http.MethodPatch, issuePath, "u1", `{"title":"patched"}`)
		require.Equal(t, http.StatusOK, w.Code, w.Body.String())
		require.Len(t, rec.events, 1)
		ev := rec.events[0]
		assert.Equal(t, "issue_updated", ev.name)
		assert.Equal(t, ieOtherTeam, ev.team)
		require.Len(t, ev.payload, 1)
		assertWireEqual(t, fi.patched, ev.payload["issue"])
	})
	t.Run("delete", func(t *testing.T) {
		p, _, _, rec := ieSetup(t, ieOtherTeam, ieTrue())
		w := projReq(p, http.MethodDelete, issuePath, "u1", "")
		require.Equal(t, http.StatusNoContent, w.Code)
		require.Len(t, rec.events, 1)
		ev := rec.events[0]
		assert.Equal(t, "issue_deleted", ev.name)
		assert.Equal(t, ieOtherTeam, ev.team)
		assert.Equal(t, map[string]any{"issue_id": issueID, "project_id": projID}, ev.payload)
	})
}

// AC: created_by from the (trimmed) header, project_id from the URL; the
// response is the stored issue.
func TestEdgeIssueCreateServerFields(t *testing.T) {
	p, _, fi, _ := ieSetup(t, teamID, ieTrue())
	w := projReq(p, http.MethodPost, projIssues, "  u1  ",
		`{"title":"T","description":"d","status_id":"s1","priority":2,"assignee_id":"a","parent_id":"par","sort_order":2.5}`)
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	require.NotNil(t, fi.created)
	assert.Equal(t, store.Issue{
		ID: issueID, ProjectID: projID, Number: 7, Title: "T", Description: "d", StatusID: "s1",
		Priority: 2, AssigneeID: "a", ParentID: "par", SortOrder: 2.5, CreatedBy: "u1",
	}, *fi.created)
	var got store.Issue
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &got))
	assert.Equal(t, *fi.created, got)
}

// AC: unknown fields (including server-controlled ones) are 400, nothing created.
func TestEdgeIssueCreateUnknownFields400(t *testing.T) {
	for _, field := range []string{`"project_id":"x"`, `"id":"x"`, `"number":3`, `"created_by":"evil"`, `"create_at":1`, `"delete_at":1`, `"Title2":"x"`} {
		t.Run(field, func(t *testing.T) {
			p, _, fi, rec := ieSetup(t, teamID, ieTrue())
			w := projReq(p, http.MethodPost, projIssues, "u1", `{"title":"T",`+field+`}`)
			assert.Equal(t, http.StatusBadRequest, w.Code)
			assert.Equal(t, "invalid JSON body", ieErr(t, w.Body.String()))
			assert.Zero(t, fi.createCalls)
			assert.Empty(t, rec.events)
		})
	}
}

// Rejection path: malformed create bodies are 400 with no store call.
func TestEdgeIssueCreateMalformedBody400(t *testing.T) {
	for name, body := range map[string]string{
		"empty":       "",
		"array":       `[]`,
		"string":      `"x"`,
		"truncated":   `{"title":"T"`,
		"wrong type":  `{"priority":"high"}`,
		"float prio":  `{"priority":1.5}`,
		"title array": `{"title":["a"]}`,
		"trailing":    `{"title":"T"}{}`,
	} {
		t.Run(name, func(t *testing.T) {
			p, _, fi, rec := ieSetup(t, teamID, ieTrue())
			w := projReq(p, http.MethodPost, projIssues, "u1", body)
			assert.Equal(t, http.StatusBadRequest, w.Code)
			assert.Zero(t, fi.createCalls)
			assert.Empty(t, rec.events)
		})
	}
}

// AC: 64 KB body cap, both sides of the limit, for POST and PATCH.
func TestEdgeIssueBodyCap(t *testing.T) {
	sized := func(prefix string, n int) string {
		head, tail := prefix+`"description":"`, `"}`
		return head + strings.Repeat("a", n-len(head)-len(tail)) + tail
	}
	at, over := sized(`{"title":"T",`, maxBodyBytes), sized(`{"title":"T",`, maxBodyBytes+1)
	require.Len(t, at, maxBodyBytes)
	require.Len(t, over, maxBodyBytes+1)

	t.Run("create at limit", func(t *testing.T) {
		p, _, fi, _ := ieSetup(t, teamID, ieTrue())
		w := projReq(p, http.MethodPost, projIssues, "u1", at)
		assert.Equal(t, http.StatusCreated, w.Code)
		assert.Equal(t, 1, fi.createCalls)
	})
	t.Run("create over limit", func(t *testing.T) {
		p, _, fi, rec := ieSetup(t, teamID, ieTrue())
		w := projReq(p, http.MethodPost, projIssues, "u1", over)
		assert.Equal(t, http.StatusRequestEntityTooLarge, w.Code)
		assert.Equal(t, "request body too large", ieErr(t, w.Body.String()))
		assert.Zero(t, fi.createCalls)
		assert.Empty(t, rec.events)
	})
	t.Run("patch at limit", func(t *testing.T) {
		p, _, fi, _ := ieSetup(t, teamID, ieTrue())
		w := projReq(p, http.MethodPatch, issuePath, "u1", at)
		assert.Equal(t, http.StatusOK, w.Code)
		assert.Equal(t, 1, fi.patchCalls)
	})
	t.Run("patch over limit", func(t *testing.T) {
		p, _, fi, rec := ieSetup(t, teamID, ieTrue())
		w := projReq(p, http.MethodPatch, issuePath, "u1", over)
		assert.Equal(t, http.StatusRequestEntityTooLarge, w.Code)
		assert.Equal(t, "request body too large", ieErr(t, w.Body.String()))
		assert.Zero(t, fi.patchCalls)
		assert.Empty(t, rec.events)
	})
}

// AC: list params. Covers absent vs empty parent_id, repeated params, and
// both sides of the non-negative int rule.
func TestEdgeIssueListParams(t *testing.T) {
	ok := []struct {
		name, query     string
		page, perPage   int
		status, parent  *string
		checkStatus     bool
		checkParentNil  bool
		checkParentZero bool
	}{
		{name: "huge per_page passes through to store clamp", query: "?per_page=1000", perPage: 1000},
		{name: "zeros", query: "?page=0&per_page=0"},
		{name: "plus sign accepted by Atoi", query: "?page=%2B3", page: 3},
		{name: "leading zeros", query: "?per_page=007", perPage: 7},
		{name: "absent parent is nil", query: "?status_id=s", checkParentNil: true},
		{name: "empty parent is top-level", query: "?parent_id=", checkParentZero: true},
		{name: "bare parent key is top-level", query: "?parent_id", checkParentZero: true},
	}
	for _, tc := range ok {
		t.Run(tc.name, func(t *testing.T) {
			p, _, fi, _ := ieSetup(t, teamID, ieTrue())
			w := projReq(p, http.MethodGet, projIssues+tc.query, "u1", "")
			require.Equal(t, http.StatusOK, w.Code, w.Body.String())
			assert.JSONEq(t, `[]`, w.Body.String())
			assert.Equal(t, projID, fi.listProject)
			assert.Equal(t, tc.page, fi.filter.Page)
			assert.Equal(t, tc.perPage, fi.filter.PerPage)
			if tc.checkParentNil {
				assert.Nil(t, fi.filter.ParentID)
			}
			if tc.checkParentZero {
				require.NotNil(t, fi.filter.ParentID)
				assert.Equal(t, "", *fi.filter.ParentID)
			}
		})
	}

	t.Run("repeated params use the first value", func(t *testing.T) {
		p, _, fi, _ := ieSetup(t, teamID, ieTrue())
		w := projReq(p, http.MethodGet, projIssues+"?status_id=a&status_id=b&page=1&page=9", "u1", "")
		require.Equal(t, http.StatusOK, w.Code)
		require.NotNil(t, fi.filter.StatusID)
		assert.Equal(t, "a", *fi.filter.StatusID)
		assert.Equal(t, 1, fi.filter.Page)
	})

	t.Run("empty assignee filters on empty string", func(t *testing.T) {
		p, _, fi, _ := ieSetup(t, teamID, ieTrue())
		require.Equal(t, http.StatusOK, projReq(p, http.MethodGet, projIssues+"?assignee_id=", "u1", "").Code)
		require.NotNil(t, fi.filter.AssigneeID)
		assert.Equal(t, "", *fi.filter.AssigneeID)
		assert.Nil(t, fi.filter.StatusID)
	})

	for _, tc := range []struct{ query, msg string }{
		{"?page=-1", "invalid page"},
		{"?per_page=-1", "invalid per_page"},
		{"?per_page=abc", "invalid per_page"},
		{"?per_page=", "invalid per_page"},
		{"?page=", "invalid page"},
		{"?per_page", "invalid per_page"},
		{"?page=1.5", "invalid page"},
		{"?page=%201", "invalid page"},
		{"?per_page=99999999999999999999", "invalid per_page"},
		{"?page=0x10", "invalid page"},
	} {
		t.Run("400 "+tc.query, func(t *testing.T) {
			p, _, fi, _ := ieSetup(t, teamID, ieTrue())
			w := projReq(p, http.MethodGet, projIssues+tc.query, "u1", "")
			assert.Equal(t, http.StatusBadRequest, w.Code)
			assert.Equal(t, tc.msg, ieErr(t, w.Body.String()))
			assert.Zero(t, fi.listCalls)
		})
	}
}

// Edge: PATCH assignee_id null vs absent vs "". null decodes to a nil
// pointer, which the store treats as "no change"; "" clears.
func TestEdgeIssuePatchAssigneeNullAbsentEmpty(t *testing.T) {
	t.Run("null is no change", func(t *testing.T) {
		p, _, fi, _ := ieSetup(t, teamID, ieTrue())
		w := projReq(p, http.MethodPatch, issuePath, "u1", `{"assignee_id":null}`)
		require.Equal(t, http.StatusOK, w.Code)
		assert.Nil(t, fi.patch.AssigneeID)
	})
	t.Run("absent is no change", func(t *testing.T) {
		p, _, fi, _ := ieSetup(t, teamID, ieTrue())
		w := projReq(p, http.MethodPatch, issuePath, "u1", `{"title":"x"}`)
		require.Equal(t, http.StatusOK, w.Code)
		assert.Nil(t, fi.patch.AssigneeID)
	})
	t.Run("empty string clears", func(t *testing.T) {
		p, _, fi, _ := ieSetup(t, teamID, ieTrue())
		w := projReq(p, http.MethodPatch, issuePath, "u1", `{"assignee_id":""}`)
		require.Equal(t, http.StatusOK, w.Code)
		require.NotNil(t, fi.patch.AssigneeID, "clearing an assignee must be possible")
		assert.Equal(t, "", *fi.patch.AssigneeID)
	})
}

// AC: PATCH sends only present fields, and patches the loaded issue's id.
func TestEdgeIssuePatchOnlyPresentFields(t *testing.T) {
	p, _, fi, _ := ieSetup(t, teamID, ieTrue())
	w := projReq(p, http.MethodPatch, issuePath, "u1", `{"status_id":"s2","priority":0,"sort_order":0}`)
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, issueID, fi.patchID)
	require.NotNil(t, fi.patch.StatusID)
	assert.Equal(t, "s2", *fi.patch.StatusID)
	require.NotNil(t, fi.patch.Priority, "explicit zero priority is present")
	assert.Equal(t, 0, *fi.patch.Priority)
	require.NotNil(t, fi.patch.SortOrder)
	assert.Equal(t, 0.0, *fi.patch.SortOrder)
	assert.Nil(t, fi.patch.Title)
	assert.Nil(t, fi.patch.Description)
	assert.Nil(t, fi.patch.AssigneeID)
	assert.Nil(t, fi.patch.ParentID)

	var got store.Issue
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &got))
	assert.Equal(t, *fi.patched, got, "response is the store's result")
}

// Edge: PATCH {} is a no-op: it still reaches the store (which treats an
// all-nil patch as a true no-op), answers 200 with the current issue and
// publishes no issue_updated event.
func TestEdgeIssuePatchEmptyObject(t *testing.T) {
	p, _, fi, rec := ieSetup(t, teamID, ieTrue())
	w := projReq(p, http.MethodPatch, issuePath, "u1", `{}`)
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, 1, fi.patchCalls)
	assert.Equal(t, store.IssuePatch{}, fi.patch)
	var got store.Issue
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &got))
	assert.Equal(t, *fi.issue, got, "response is the current issue from the store")
	assert.Empty(t, rec.events, "a no-op PATCH publishes no issue_updated")
}

// Edge: a PATCH body that is not a JSON object is 400 with no store call.
func TestEdgeIssuePatchNonObjectBody400(t *testing.T) {
	for name, body := range map[string]string{
		"null":            `null`,
		"array":           `[]`,
		"array2":          `[{"title":"x"}]`,
		"empty":           ``,
		"number":          `5`,
		"unknown":         `{"project_id":"other"}`,
		"number field":    `{"number":9}`,
		"priority type":   `{"priority":"5"}`,
		"trailing object": `{"title":"x"}{"title":"y"}`,
		"trailing junk":   `{"title":"x"} junk`,
	} {
		t.Run(name, func(t *testing.T) {
			p, _, fi, rec := ieSetup(t, teamID, ieTrue())
			w := projReq(p, http.MethodPatch, issuePath, "u1", body)
			assert.Equal(t, http.StatusBadRequest, w.Code, "body %q", body)
			assert.Zero(t, fi.patchCalls, "body %q", body)
			assert.Empty(t, rec.events, "body %q", body)
		})
	}
}

// AC: store ErrInvalid from PATCH (bad priority, foreign status, parent
// cycle) is 400 with the message and no event.
func TestEdgeIssuePatchStoreInvalid400(t *testing.T) {
	for _, tc := range []struct{ body, msg string }{
		{`{"priority":5}`, "priority must be between 0 and 4"},
		{`{"status_id":"foreign"}`, "status_id belongs to another project"},
		{`{"parent_id":"child"}`, "parent_id would create a cycle"},
	} {
		t.Run(tc.body, func(t *testing.T) {
			p, _, fi, rec := ieSetup(t, teamID, ieTrue())
			fi.patchErr = fmt.Errorf("%w: %s", store.ErrInvalid, tc.msg)
			w := projReq(p, http.MethodPatch, issuePath, "u1", tc.body)
			assert.Equal(t, http.StatusBadRequest, w.Code)
			assert.Contains(t, ieErr(t, w.Body.String()), tc.msg)
			assert.Equal(t, 1, fi.patchCalls)
			assert.Empty(t, rec.events)
		})
	}
}

// AC: store error mapping on every issue operation; events never published
// on failure; 500 is logged without SQL text in the response.
func TestEdgeIssueStoreErrorMapping(t *testing.T) {
	ops := []struct {
		name, m, path, body string
		set                 func(*ieIssues, error)
	}{
		{"create", http.MethodPost, projIssues, `{"title":"T"}`, func(f *ieIssues, e error) { f.createErr = e }},
		{"list", http.MethodGet, projIssues, "", func(f *ieIssues, e error) { f.listErr = e }},
		{"get", http.MethodGet, issuePath, "", func(f *ieIssues, e error) { f.getErr = e }},
		{"patch-load", http.MethodPatch, issuePath, `{"title":"x"}`, func(f *ieIssues, e error) { f.getErr = e }},
		{"patch", http.MethodPatch, issuePath, `{"title":"x"}`, func(f *ieIssues, e error) { f.patchErr = e }},
		{"delete-load", http.MethodDelete, issuePath, "", func(f *ieIssues, e error) { f.getErr = e }},
		{"delete", http.MethodDelete, issuePath, "", func(f *ieIssues, e error) { f.deleteErr = e }},
		{"key", http.MethodGet, ieKeyPath, "", func(f *ieIssues, e error) { f.keyErr = e }},
	}
	errs := []struct {
		name   string
		err    error
		status int
		msg    string
	}{
		{"invalid", fmt.Errorf("%w: title must not be empty", store.ErrInvalid), 400, "title must not be empty"},
		{"notfound", store.ErrNotFound, 404, "not found"},
		{"wrapped notfound", fmt.Errorf("lookup: %w", store.ErrNotFound), 404, "not found"},
		{"other", errors.New(`pq: relation "wb_issues" SELECT secret`), 500, "internal error"},
	}
	for _, op := range ops {
		for _, e := range errs {
			t.Run(op.name+"/"+e.name, func(t *testing.T) {
				// Load failures happen before the project lookup, so no permission call.
				var mem *bool
				if !strings.HasSuffix(op.name, "-load") && !(op.name == "get") {
					mem = ieTrue()
				}
				p, _, fi, rec := ieSetup(t, teamID, mem)
				op.set(fi, e.err)
				w := projReq(p, op.m, op.path, "u1", op.body)
				assert.Equal(t, e.status, w.Code)
				msg := ieErr(t, w.Body.String())
				assert.Contains(t, msg, e.msg)
				assert.NotContains(t, w.Body.String(), "pq:")
				assert.NotContains(t, w.Body.String(), "SELECT")
				assert.Empty(t, rec.events, "no event on a failed operation")
				if e.status == 500 {
					require.Len(t, rec.logs, 1)
					assert.Contains(t, rec.logs[0], "pq:")
				} else {
					assert.Empty(t, rec.logs)
				}
			})
		}
	}
}

// Edge: LogError never includes the request body.
func TestEdgeIssueLogErrorOmitsRequestBody(t *testing.T) {
	for _, tc := range []struct{ name, m, path string }{
		{"create", http.MethodPost, projIssues},
		{"patch", http.MethodPatch, issuePath},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p, _, fi, rec := ieSetup(t, teamID, ieTrue())
			boom := errors.New("pq: boom")
			fi.createErr, fi.patchErr = boom, boom
			w := projReq(p, tc.m, tc.path, "u1", `{"title":"BODYSECRET","description":"BODYSECRET2"}`)
			require.Equal(t, http.StatusInternalServerError, w.Code)
			require.NotEmpty(t, rec.logs)
			for _, l := range rec.logs {
				assert.NotContains(t, l, "BODYSECRET")
			}
			assert.NotContains(t, w.Body.String(), "BODYSECRET")
		})
	}
}

// AC: DELETE is 204 with no body; a second DELETE is 404 with no second event.
func TestEdgeIssueDeleteTwice(t *testing.T) {
	p, _, fi, rec := ieSetup(t, teamID, ieTrue())
	fi.goneAfterDelete = true

	w := projReq(p, http.MethodDelete, issuePath, "u1", "")
	require.Equal(t, http.StatusNoContent, w.Code)
	assert.Zero(t, w.Body.Len())
	assert.Empty(t, w.Header().Get("Content-Type"))
	assert.Equal(t, issueID, fi.deleteID)

	w = projReq(p, http.MethodDelete, issuePath, "u1", "")
	assert.Equal(t, http.StatusNotFound, w.Code)
	assert.Equal(t, "not found", ieErr(t, w.Body.String()))
	assert.Equal(t, 1, fi.del)
	require.Len(t, rec.events, 1, "only the first delete publishes")
	assert.Equal(t, "issue_deleted", rec.events[0].name)
}

// Edge: DELETE ignores any request body (it is never decoded).
func TestEdgeIssueDeleteIgnoresBody(t *testing.T) {
	p, _, fi, _ := ieSetup(t, teamID, ieTrue())
	w := projReq(p, http.MethodDelete, issuePath, "u1", `{"garbage":`)
	assert.Equal(t, http.StatusNoContent, w.Code)
	assert.Equal(t, 1, fi.del)
}

// AC/edge: key route with an issue in another team is 404 (not 403); the
// store is asked with the URL team only.
func TestEdgeIssueKeyTeamMismatch404(t *testing.T) {
	p, _, fi, rec := ieSetup(t, teamID, ieTrue())
	fi.keyErr = store.ErrNotFound
	w := projReq(p, http.MethodGet, ieKeyPath, "u1", "")
	assert.Equal(t, http.StatusNotFound, w.Code)
	assert.Equal(t, "not found", ieErr(t, w.Body.String()))
	assert.Equal(t, teamID, fi.keyTeam)
	assert.Equal(t, "ABC-1", fi.keyArg)
	assert.Empty(t, rec.events, "a read publishes nothing")
}

// AC: key route returns the issue; the key is passed verbatim (no case folding).
func TestEdgeIssueKeyFound(t *testing.T) {
	p, _, fi, rec := ieSetup(t, teamID, ieTrue())
	fi.keyIssue = &store.Issue{ID: issueID, ProjectID: projID, Number: 1, Title: "k"}
	w := projReq(p, http.MethodGet, fmt.Sprintf("/api/v1/teams/%s/issues/key/abc-1", teamID), "u1", "")
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, "abc-1", fi.keyArg)
	var got store.Issue
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &got))
	assert.Equal(t, *fi.keyIssue, got)
	assert.Empty(t, rec.events)
}

// Edge: malformed keys (lowercase etc.) are 400 through the real store
// validator, which rejects them before touching the database.
func TestEdgeIssueKeyMalformed400RealValidator(t *testing.T) {
	for _, key := range []string{"abc-1", "Abc-1", "ABC-0", "ABC-01", "A-1", "ABCDEF-1", "ABC1", "ABC-", "ABC-1x", "ABC-1234567890123456789"} {
		t.Run(key, func(t *testing.T) {
			p, api := apiPlugin(t)
			p.store = &fakeStore{}
			p.issues = &store.Store{}
			member(api, true)
			w := projReq(p, http.MethodGet, fmt.Sprintf("/api/v1/teams/%s/issues/key/%s", teamID, key), "u1", "")
			assert.Equal(t, http.StatusBadRequest, w.Code)
			assert.Contains(t, ieErr(t, w.Body.String()), "key")
		})
	}
}

// AC: key route checks the URL team first: invalid id 400, non-member 403,
// neither reaches the store.
func TestEdgeIssueKeyTeamAccess(t *testing.T) {
	t.Run("invalid team id", func(t *testing.T) {
		p, _, fi, _ := ieSetup(t, teamID, nil)
		w := projReq(p, http.MethodGet, "/api/v1/teams/not-a-team/issues/key/ABC-1", "u1", "")
		assert.Equal(t, http.StatusBadRequest, w.Code)
		assert.Zero(t, fi.keyCalls)
	})
	t.Run("non-member", func(t *testing.T) {
		p, _, fi, _ := ieSetup(t, teamID, ieFalse())
		w := projReq(p, http.MethodGet, ieKeyPath, "u1", "")
		assert.Equal(t, http.StatusForbidden, w.Code)
		assert.Zero(t, fi.keyCalls)
	})
}

// AC: GET issue returns it after the project-team check.
func TestEdgeIssueGetReturnsIssue(t *testing.T) {
	p, _, fi, rec := ieSetup(t, ieOtherTeam, ieTrue())
	w := projReq(p, http.MethodGet, issuePath, "u1", "")
	require.Equal(t, http.StatusOK, w.Code)
	var got store.Issue
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &got))
	assert.Equal(t, *fi.issue, got)
	assert.Empty(t, rec.events)
}

// assertWireEqual checks the published value is the plain-JSON form of want:
// the plugin RPC gob-encodes payloads, so struct pointers must not reach it.
func assertWireEqual(t *testing.T, want, got any) {
	t.Helper()
	require.NotNil(t, got)
	_, isMap := got.(map[string]any)
	require.True(t, isMap, "payload value must be a generic map, got %T", got)
	w, err := json.Marshal(want)
	require.NoError(t, err)
	g, err := json.Marshal(got)
	require.NoError(t, err)
	assert.JSONEq(t, string(w), string(g))
}
