package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	acOther  = "otherotherotherotherothe1"
	acOld    = "oldassigneeoldassignee001"
	acNew    = "newassigneenewassignee001"
	acTarget = "targettargettargettarge01"
)

type fakeActivity struct {
	acts       []*store.Activity
	recipients [][]string
	err        error
}

func (f *fakeActivity) AddActivity(_ context.Context, a *store.Activity, rcpt []string) ([]*store.InboxItem, error) {
	f.acts = append(f.acts, a)
	f.recipients = append(f.recipients, rcpt)
	if f.err != nil {
		return nil, f.err
	}
	var items []*store.InboxItem
	for _, r := range rcpt {
		if r != a.ActorID {
			items = append(items, &store.InboxItem{ID: "i-" + r, UserID: r, Kind: "issue"})
		}
	}
	return items, nil
}

// patchIssues returns a configured pre-patch issue from GetIssue and a configured result from PatchIssue.
type patchIssues struct {
	*fakeIssues
	updated *store.Issue
}

func (f *patchIssues) PatchIssue(_ context.Context, _ string, _ store.IssuePatch) (*store.Issue, error) {
	if f.patchErr != nil {
		return nil, f.patchErr
	}
	return f.updated, nil
}

type acEnv struct {
	p   *Plugin
	api interface {
		On(string, ...any) *mock.Call
	}
	act   *fakeActivity
	refs  *fakeRefs
	iss   *patchIssues
	pubs  *[]hkPub
	logs  *int
	state *store.Issue
}

func newAcEnv(t *testing.T, before, after *store.Issue) *acEnv {
	p, fi, api := issuePlugin(t, true)
	fi.issue = before
	iss := &patchIssues{fakeIssues: fi, updated: after}
	p.issues = iss
	act, refs := &fakeActivity{}, &fakeRefs{resolved: map[string]string{}}
	p.activity, p.refs = act, refs
	logs := 0
	for n := 1; n <= 7; n++ {
		args := []any{mock.Anything}
		for i := 1; i < n; i++ {
			args = append(args, mock.Anything)
		}
		api.On("LogError", args...).Run(func(mock.Arguments) { logs++ }).Return().Maybe()
	}
	pubs := hkPublishes(api)
	return &acEnv{p: p, api: api, act: act, refs: refs, iss: iss, pubs: pubs, logs: &logs}
}

func baseIssue() *store.Issue {
	return &store.Issue{ID: issueID, ProjectID: projID, Title: "T", Description: "D", StatusID: "s1", Priority: 1, UpdateAt: 1}
}

func changesOf(t *testing.T, a *store.Activity) map[string]any {
	var m map[string]any
	require.NoError(t, json.Unmarshal(a.Changes, &m))
	return m
}

func inboxPubs(pubs []hkPub) []string {
	var out []string
	for _, p := range pubs {
		if p.event == "inbox_item" {
			out = append(out, p.userID)
		}
	}
	return out
}

func TestPatchRecordsDiffPerField(t *testing.T) {
	after := baseIssue()
	after.Title, after.StatusID, after.Priority, after.AssigneeID, after.Description, after.UpdateAt = "T2", "s2", 3, acNew, "D2 secret text", 2
	e := newAcEnv(t, baseIssue(), after)
	w := projReq(e.p, "PATCH", issuePath, "u1", `{"title":"T2"}`)
	require.Equal(t, 200, w.Code)
	require.Len(t, e.act.acts, 1)
	a := e.act.acts[0]
	assert.Equal(t, "updated", a.Kind)
	assert.Equal(t, "u1", a.ActorID)
	assert.Equal(t, teamID, a.TeamID)
	assert.Equal(t, issueID, a.IssueID)
	assert.Equal(t, map[string]any{
		"title":       map[string]any{"from": "T", "to": "T2"},
		"status_id":   map[string]any{"from": "s1", "to": "s2"},
		"priority":    map[string]any{"from": float64(1), "to": float64(3)},
		"assignee_id": map[string]any{"from": "", "to": acNew},
		"description": true,
	}, changesOf(t, a))
	assert.NotContains(t, string(a.Changes), "secret")
}

func TestPatchSingleFieldDiffOnly(t *testing.T) {
	after := baseIssue()
	after.Priority, after.UpdateAt = 4, 2
	e := newAcEnv(t, baseIssue(), after)
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"priority":4}`).Code)
	assert.Equal(t, map[string]any{"priority": map[string]any{"from": float64(1), "to": float64(4)}}, changesOf(t, e.act.acts[0]))
	assert.Empty(t, e.refs.replaced, "refs untouched when title and description did not change")
}

func TestPatchNoOpRecordsNothing(t *testing.T) {
	e := newAcEnv(t, baseIssue(), baseIssue()) // same UpdateAt
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{}`).Code)
	assert.Empty(t, e.act.acts)
	assert.Empty(t, e.refs.replaced)
	assert.Empty(t, *e.pubs)
}

func TestPatchAssigneeChangeNotifiesOldAndNewNotActor(t *testing.T) {
	before := baseIssue()
	before.AssigneeID = acOld
	after := baseIssue()
	after.AssigneeID, after.UpdateAt = acNew, 2
	e := newAcEnv(t, before, after)
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"assignee_id":"x"}`).Code)
	assert.Equal(t, []string{acNew, acOld}, e.act.recipients[0])
	assert.ElementsMatch(t, []string{acNew, acOld}, inboxPubs(*e.pubs))

	// the actor as the new assignee is not notified
	after.AssigneeID = "u1"
	e = newAcEnv(t, before, after)
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"assignee_id":"u1"}`).Code)
	assert.Equal(t, []string{acOld}, inboxPubs(*e.pubs))
}

func TestPatchUnchangedAssigneeNotifiedOnce(t *testing.T) {
	before := baseIssue()
	before.AssigneeID = acNew
	after := baseIssue()
	after.AssigneeID, after.Priority, after.UpdateAt = acNew, 2, 2
	e := newAcEnv(t, before, after)
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"priority":2}`).Code)
	assert.Equal(t, []string{acNew}, e.act.recipients[0], "no empty or duplicate recipients")
	assert.Equal(t, []string{acNew}, inboxPubs(*e.pubs))
}

func TestPatchUnassignedNoRecipients(t *testing.T) {
	after := baseIssue()
	after.Priority, after.UpdateAt = 2, 2
	e := newAcEnv(t, baseIssue(), after)
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"priority":2}`).Code)
	require.Len(t, e.act.acts, 1)
	assert.Empty(t, e.act.recipients[0])
	assert.Empty(t, inboxPubs(*e.pubs))
}

func TestPatchRefsReplacedWhenTitleOrDescriptionChanged(t *testing.T) {
	for name, mod := range map[string]func(*store.Issue){
		"title":       func(i *store.Issue) { i.Title = "see TSK-5" },
		"description": func(i *store.Issue) { i.Description = "blocked by TSK-5" },
	} {
		t.Run(name, func(t *testing.T) {
			after := baseIssue()
			after.UpdateAt = 2
			mod(after)
			e := newAcEnv(t, baseIssue(), after)
			e.refs.resolved = map[string]string{"TSK-5": acTarget}
			require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{}`).Code)
			require.Len(t, e.refs.replaced, 1)
			assert.Equal(t, replaceCall{"issue", issueID, teamID, "", []string{acTarget}}, e.refs.replaced[0])
		})
	}
}

func TestPatchRemovingKeysClearsRefs(t *testing.T) {
	before := baseIssue()
	before.Description = "TSK-5"
	after := baseIssue()
	after.Description, after.UpdateAt = "none", 2
	e := newAcEnv(t, before, after)
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{}`).Code)
	require.Len(t, e.refs.replaced, 1)
	assert.Empty(t, e.refs.replaced[0].ids)
}

func TestSelfReferenceDropped(t *testing.T) {
	after := baseIssue()
	after.Title, after.UpdateAt = "me TSK-1 and TSK-5", 2
	e := newAcEnv(t, baseIssue(), after)
	e.refs.resolved = map[string]string{"TSK-1": issueID, "TSK-5": acTarget}
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{}`).Code)
	assert.Equal(t, []string{acTarget}, e.refs.replaced[0].ids)
}

func TestCreateRecordsActivityAndRefs(t *testing.T) {
	e := newAcEnv(t, baseIssue(), nil)
	e.refs.resolved = map[string]string{"TSK-5": acTarget}
	w := projReq(e.p, "POST", projIssues, "u1", `{"title":"Fix TSK-5","description":"d","status_id":"s1","assignee_id":"`+acNew+`"}`)
	require.Equal(t, 201, w.Code, w.Body.String())
	require.Len(t, e.act.acts, 1)
	a := e.act.acts[0]
	assert.Equal(t, "created", a.Kind)
	assert.Equal(t, teamID, a.TeamID)
	assert.Equal(t, "u1", a.ActorID)
	assert.Equal(t, issueID, a.IssueID)
	assert.JSONEq(t, `{}`, string(a.Changes))
	assert.Equal(t, []string{acNew}, e.act.recipients[0])
	assert.Equal(t, []string{acNew}, inboxPubs(*e.pubs))
	require.Len(t, e.refs.replaced, 1)
	assert.Equal(t, []string{acTarget}, e.refs.replaced[0].ids)
}

func TestDeleteRecordsActivityAndClearsRefs(t *testing.T) {
	before := baseIssue()
	before.AssigneeID = acNew
	e := newAcEnv(t, before, nil)
	w := projReq(e.p, "DELETE", issuePath, "u1", "")
	require.Equal(t, 204, w.Code)
	require.Len(t, e.act.acts, 1)
	assert.Equal(t, "deleted", e.act.acts[0].Kind)
	assert.JSONEq(t, `{}`, string(e.act.acts[0].Changes))
	assert.Equal(t, []string{acNew}, e.act.recipients[0])
	assert.Equal(t, []string{issueID}, e.refs.deleted)
}

func TestStoreFailuresLoggedResponsesUnchanged(t *testing.T) {
	boom := errors.New("pq: secret")
	after := baseIssue()
	after.Title, after.UpdateAt = "x TSK-5", 2
	e := newAcEnv(t, baseIssue(), after)
	e.act.err, e.refs.resolveErr, e.refs.deleteErr = boom, boom, boom
	w := projReq(e.p, "PATCH", issuePath, "u1", `{}`)
	assert.Equal(t, http.StatusOK, w.Code)
	assert.NotContains(t, w.Body.String(), "secret")
	assert.Equal(t, http.StatusCreated, projReq(e.p, "POST", projIssues, "u1", `{"title":"T TSK-5","status_id":"s1"}`).Code)
	assert.Equal(t, http.StatusNoContent, projReq(e.p, "DELETE", issuePath, "u1", "").Code)
	assert.GreaterOrEqual(t, *e.logs, 5)

	e = newAcEnv(t, baseIssue(), after)
	e.refs.replaceErr = boom
	e.refs.resolved = map[string]string{}
	assert.Equal(t, http.StatusOK, projReq(e.p, "PATCH", issuePath, "u1", `{}`).Code)
	assert.Equal(t, 1, *e.logs)
}

func TestFailedStoreCallRecordsNothing(t *testing.T) {
	e := newAcEnv(t, baseIssue(), nil)
	e.iss.patchErr = store.ErrInvalid
	assert.Equal(t, 400, projReq(e.p, "PATCH", issuePath, "u1", `{"title":""}`).Code)
	assert.Empty(t, e.act.acts)
	assert.Empty(t, e.refs.replaced)
}

func TestNilActivityAndRefsStoresSkipQuietly(t *testing.T) {
	after := baseIssue()
	after.Title, after.UpdateAt = "x", 2
	p, fi, api := issuePlugin(t, true)
	fi.issue = baseIssue()
	p.issues = &patchIssues{fakeIssues: fi, updated: after}
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	// no LogError expectation: logging would fail the test
	assert.Equal(t, 200, projReq(p, "PATCH", issuePath, "u1", `{}`).Code)
	assert.Equal(t, 201, projReq(p, "POST", projIssues, "u1", `{"title":"T","status_id":"s1"}`).Code)
	assert.Equal(t, 204, projReq(p, "DELETE", issuePath, "u1", "").Code)
}
