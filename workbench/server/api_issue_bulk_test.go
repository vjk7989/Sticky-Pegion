package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

var bulkPath = "/api/v1/projects/" + projID + "/issues/bulk"

type fakeBulk struct {
	changes        []*store.BulkIssueChange
	err, noticeErr error

	projectID string
	ids       []string
	patch     store.BulkIssuePatch

	acts       []*store.Activity
	recipients [][]string
	snippets   map[string]string
}

func (f *fakeBulk) BulkPatchIssues(_ context.Context, projectID string, ids []string, p store.BulkIssuePatch) ([]*store.BulkIssueChange, error) {
	f.projectID, f.ids, f.patch = projectID, ids, p
	return f.changes, f.err
}

func (f *fakeBulk) AddActivities(_ context.Context, acts []*store.Activity, rcpt [][]string, snippets map[string]string) ([]*store.InboxItem, error) {
	f.acts, f.recipients, f.snippets = acts, rcpt, snippets
	if f.noticeErr != nil {
		return nil, f.noticeErr
	}
	var items []*store.InboxItem
	for _, users := range rcpt {
		for _, u := range users {
			items = append(items, &store.InboxItem{UserID: u, Kind: "issue", Snippet: snippets[u]})
		}
	}
	return items, nil
}

// bulkChange moves the assignee from one user to another; equal values with no
// status change leave the issue unchanged.
func bulkChange(id, from, to string) *store.BulkIssueChange {
	before := &store.Issue{ID: id, ProjectID: projID, AssigneeID: from, StatusID: "s-open"}
	after := *before
	after.AssigneeID = to
	return &store.BulkIssueChange{Before: before, After: &after, Changed: from != to}
}

func bulkPlugin(t *testing.T, changes ...*store.BulkIssueChange) (*Plugin, *fakeBulk, icAPI) {
	p, _, api := issuePlugin(t, true)
	fb := &fakeBulk{changes: changes}
	p.issueBulk = fb
	return p, fb, api
}

func bulkEvents(api icAPI, updated, notices int) {
	if updated > 0 {
		api.On("PublishWebSocketEvent", "issue_updated", mock.Anything,
			mock.MatchedBy(func(b *model.WebsocketBroadcast) bool { return b.TeamId == teamID })).Return().Times(updated)
	}
	if notices > 0 {
		api.On("PublishWebSocketEvent", "inbox_item", mock.Anything, mock.Anything).Return().Times(notices)
	}
}

func TestBulkIssuesMixed(t *testing.T) {
	p, fb, api := bulkPlugin(t,
		bulkChange("i1", "ann", "bob"),
		bulkChange("i2", "bob", "bob"), // unchanged
		bulkChange("i3", "u1", "bob"),  // the actor hears nothing
		bulkChange("i4", "", "bob"),
		bulkChange("i5", "ann", "cat"),
	)
	bulkEvents(api, 4, 3)
	w := projReq(p, "POST", bulkPath, "u1", `{"issue_ids":["i1","i2"],"assignee_id":"bob","priority":2,"status_id":"s","milestone_id":"m","component_id":"c","due_date":"","add_label_ids":["a"],"remove_label_ids":["r"]}`)
	require.Equal(t, 200, w.Code, w.Body.String())

	assert.Equal(t, projID, fb.projectID)
	assert.Equal(t, []string{"i1", "i2"}, fb.ids)
	bob, prio, status, mile, comp, due := "bob", 2, "s", "m", "c", ""
	assert.Equal(t, store.BulkIssuePatch{AssigneeID: &bob, Priority: &prio, StatusID: &status, MilestoneID: &mile,
		ComponentID: &comp, DueDate: &due, AddLabelIDs: []string{"a"}, RemoveLabelIDs: []string{"r"}}, fb.patch)

	var out struct{ Issues []*store.Issue }
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &out))
	var got []string
	for _, i := range out.Issues {
		got = append(got, i.ID)
	}
	assert.Equal(t, []string{"i1", "i2", "i3", "i4", "i5"}, got)

	require.Len(t, fb.acts, 4)
	assert.Equal(t, "i1", fb.acts[0].IssueID)
	assert.Equal(t, "u1", fb.acts[0].ActorID)
	assert.Equal(t, "updated", fb.acts[0].Kind)
	assert.JSONEq(t, `{"assignee_id":{"from":"ann","to":"bob"}}`, string(fb.acts[0].Changes))
	// each person once, on their first issue
	assert.Equal(t, [][]string{{"bob", "ann"}, nil, nil, {"cat"}}, fb.recipients)
	assert.Equal(t, map[string]string{"bob": "and 2 more issues", "ann": "and 1 more issue"}, fb.snippets)
}

func TestBulkIssuesHundredGiveOneNotice(t *testing.T) {
	var changes []*store.BulkIssueChange
	for n := range 100 {
		changes = append(changes, bulkChange(fmt.Sprintf("i%d", n), "", "bob"))
	}
	p, fb, api := bulkPlugin(t, changes...)
	bulkEvents(api, 100, 1)
	require.Equal(t, 200, projReq(p, "POST", bulkPath, "u1", `{}`).Code)
	assert.Len(t, fb.acts, 100)
	assert.Equal(t, map[string]string{"bob": "and 99 more issues"}, fb.snippets)
}

func TestBulkIssuesRefusalsAndErrors(t *testing.T) {
	// nothing changed: an empty list is [], and nothing is announced
	p, fb, _ := bulkPlugin(t)
	w := projReq(p, "POST", bulkPath, "u1", `{}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.JSONEq(t, `{"issues":[]}`, w.Body.String())
	assert.Nil(t, fb.acts)

	p, fb, api := bulkPlugin(t, bulkChange("i1", "", "bob"))
	fb.err = store.ErrNotFound
	assert.Equal(t, 404, projReq(p, "POST", bulkPath, "u1", `{}`).Code)
	assert.Nil(t, fb.acts)
	api.AssertNotCalled(t, "PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything)

	// a failed notice does not change the response
	p, fb, api = bulkPlugin(t, bulkChange("i1", "", "bob"))
	fb.noticeErr = errors.New("boom")
	bulkEvents(api, 1, 0)
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Once()
	assert.Equal(t, 200, projReq(p, "POST", bulkPath, "u1", `{}`).Code)

	p, fb, _ = bulkPlugin(t)
	assert.Equal(t, 400, projReq(p, "POST", bulkPath, "u1", `{"issue_ids":[],"title":"x"}`).Code)
	assert.Empty(t, fb.projectID)
	p.issueBulk = nil
	assert.Equal(t, 503, projReq(p, "POST", bulkPath, "u1", `{}`).Code)

	p, _, api = issuePlugin(t, false)
	fb = &fakeBulk{}
	p.issueBulk = fb
	assert.Equal(t, 403, projReq(p, "POST", bulkPath, "u1", `{}`).Code)
	assert.Empty(t, fb.projectID)
}

// bulkSync serves one stored issue per id to the GitHub push.
type bulkSync struct {
	*syncIssues
}

func (bulkSync) GetIssue(_ context.Context, id string) (*store.Issue, error) {
	return &store.Issue{ID: id, ProjectID: projID, Title: id, StatusID: "s-done"}, nil
}

func TestBulkGithubPushesStatusChangesInOrder(t *testing.T) {
	done := func(id string) *store.BulkIssueChange {
		c := bulkChange(id, "", "")
		c.After.StatusID, c.Changed = "s-done", true
		return c
	}
	for _, connected := range []bool{true, false} {
		e := newSyncEnv(t, connected)
		e.p.issues = bulkSync{e.is}
		e.p.issueBulk = &fakeBulk{changes: []*store.BulkIssueChange{done("first"), bulkChange("assigned", "", "u1"), done("second")}}
		e.p.ghPause = time.Millisecond
		require.Equal(t, http.StatusOK, projReq(e.p, "POST", bulkPath, "u1", `{}`).Code)
		if !connected {
			e.noCalls()
			continue
		}
		// each new link is created, then closed
		calls := e.waitCalls(4)
		time.Sleep(50 * time.Millisecond)
		require.Len(t, e.gh.snapshot(), 4)
		assert.Equal(t, "first", calls[0].body["title"])
		assert.Equal(t, "first", calls[1].body["title"])
		assert.Equal(t, "second", calls[2].body["title"])
		assert.Equal(t, "second", calls[3].body["title"])
	}
}
