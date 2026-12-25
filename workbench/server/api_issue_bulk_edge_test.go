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

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const bulkEdgeSecret = "pq: secret detail"

// bulkEdgeStore answers like fakeBulk and can panic or give items of its own.
type bulkEdgeStore struct {
	fakeBulk
	patches, notices int
	panics           bool
}

func (s *bulkEdgeStore) BulkPatchIssues(ctx context.Context, projectID string, ids []string, p store.BulkIssuePatch) ([]*store.BulkIssueChange, error) {
	s.patches++
	return s.fakeBulk.BulkPatchIssues(ctx, projectID, ids, p)
}

func (s *bulkEdgeStore) AddActivities(ctx context.Context, acts []*store.Activity, rcpt [][]string, snippets map[string]string) ([]*store.InboxItem, error) {
	s.notices++
	if s.panics {
		panic(bulkEdgeSecret)
	}
	return s.fakeBulk.AddActivities(ctx, acts, rcpt, snippets)
}

type bulkEdgeEnv struct {
	p      *Plugin
	st     *bulkEdgeStore
	events []string // "event who/what", in order
	logs   []string
}

func bulkEdgeSetup(t *testing.T, changes ...*store.BulkIssueChange) *bulkEdgeEnv {
	p, api := apiPlugin(t)
	e := &bulkEdgeEnv{p: p, st: &bulkEdgeStore{fakeBulk: fakeBulk{changes: changes}}}
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	p.issueBulk = e.st
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(true).Maybe()
	api.On("HasPermissionToTeam", "u2", teamID, model.PermissionViewTeam).Return(false).Maybe()
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		to := a.Get(2).(*model.WebsocketBroadcast)
		raw, err := json.Marshal(a.Get(1))
		require.NoError(t, err)
		var payload struct {
			Issue *store.Issue
			Item  *store.InboxItem
		}
		require.NoError(t, json.Unmarshal(raw, &payload))
		switch a.String(0) {
		case "issue_updated":
			i := payload.Issue
			e.events = append(e.events, "issue_updated "+i.ID+"="+i.StatusID+i.AssigneeID+" team "+fmt.Sprint(to.TeamId == teamID && to.UserId == ""))
		case "inbox_item":
			it := payload.Item
			e.events = append(e.events, "inbox_item "+it.UserID+" private "+fmt.Sprint(to.UserId == it.UserID && to.TeamId == ""))
		default:
			t.Errorf("unexpected event %s", a.String(0))
		}
	}).Return().Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) { e.logs = append(e.logs, a.String(0)) }).Return().Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) { e.logs = append(e.logs, a.String(0)) }).Return().Maybe()
	return e
}

func (e *bulkEdgeEnv) post(user, body string) (int, string) {
	w := projReq(e.p, "POST", bulkPath, user, body)
	return w.Code, w.Body.String()
}

// notes says who is told on which change, with the text.
func (e *bulkEdgeEnv) notes() []string {
	out := []string{}
	for n, users := range e.st.recipients {
		for _, u := range users {
			out = append(out, strings.TrimSpace(fmt.Sprintf("%s:%s %s", e.st.acts[n].IssueID, u, e.st.snippets[u])))
		}
	}
	return out
}

func bulkEdgeStatus(id string) *store.BulkIssueChange {
	c := bulkChange(id, "", "")
	c.After.StatusID, c.Changed = "s-done", true
	return c
}

func TestBulkIssuesEdgeAccess(t *testing.T) {
	body := `{"issue_ids":["a"],"priority":1}`
	e := bulkEdgeSetup(t)
	for user, want := range map[string]int{"": 401, "u2": 403, "u1": 200} {
		code, _ := e.post(user, body)
		assert.Equal(t, want, code, user)
	}
	assert.Equal(t, 1, e.st.patches)
	for _, id := range []string{"bad", strings.Repeat("a", 25), strings.Repeat("a", 27), strings.Repeat("a", 25) + "%00"} {
		assert.Equal(t, 400, projReq(e.p, "POST", strings.Replace(bulkPath, projID, id, 1), "u1", body).Code, id)
	}
	for _, m := range []string{"GET", "PUT", "PATCH", "DELETE"} {
		assert.Equal(t, 405, projReq(e.p, m, bulkPath, "u1", body).Code, m)
	}
	e.p.store = &fakeStore{getErr: store.ErrNotFound}
	code, _ := e.post("u1", body)
	assert.Equal(t, 404, code, "a deleted project")
	assert.Equal(t, 1, e.st.patches)
	assert.Empty(t, e.events)
}

// "bulk" is no issue id on the single-issue routes, and the project's own
// issue list is not shadowed.
func TestBulkIssuesEdgePathNeighbours(t *testing.T) {
	p, _, _ := issuePlugin(t, true)
	st := &bulkEdgeStore{}
	p.issueBulk = st
	assert.Equal(t, 200, projReq(p, "GET", projIssues, "u1", "").Code)
	assert.Equal(t, 400, projReq(p, "GET", "/api/v1/issues/bulk", "u1", "").Code)
	assert.Equal(t, 400, projReq(p, "PATCH", "/api/v1/issues/bulk", "u1", `{"priority":1}`).Code)
	assert.Equal(t, 405, projReq(p, "POST", "/api/v1/issues/bulk", "u1", `{}`).Code)
	assert.Equal(t, 404, projReq(p, "POST", bulkPath+"/x", "u1", `{}`).Code)
	assert.Zero(t, st.patches)
}

func TestBulkIssuesEdgeBodies(t *testing.T) {
	for _, body := range []string{"", "{", "[]", `["a"]`, `{"issue_ids":"a"}`, `{"priority":"1"}`, `{"add_label_ids":"a"}`, `{} {}`,
		`{"title":"x"}`, `{"description":"x"}`, `{"parent_id":""}`, `{"sort_order":1}`, `{"label_ids":[]}`, `{"project_id":"p"}`, `{"sprint_id":""}`} {
		e := bulkEdgeSetup(t)
		code, _ := e.post("u1", body)
		assert.Equal(t, 400, code, body)
		assert.Zero(t, e.st.patches, body)
	}
	e := bulkEdgeSetup(t)
	code, _ := e.post("u1", `{"issue_ids":["`+strings.Repeat("a", 64<<10)+`"]}`)
	assert.Equal(t, 413, code)
	assert.Zero(t, e.st.patches)

	// null asks for nothing: the store gets no ids and refuses.
	e = bulkEdgeSetup(t)
	e.st.err = fmt.Errorf("%w: issue_ids must be 1-100 issues", store.ErrInvalid)
	code, text := e.post("u1", `null`)
	assert.Equal(t, 400, code)
	assert.Contains(t, text, "1-100")
	assert.Empty(t, e.st.ids)

	// A field left out or null stays; an empty one clears.
	empty, zero := "", 0
	for body, want := range map[string]store.BulkIssuePatch{
		`{"issue_ids":["b","a","b"],"status_id":null,"priority":null,"assignee_id":null,"milestone_id":null,"component_id":null,"due_date":null,"add_label_ids":null}`: {},
		`{"issue_ids":["b","a","b"],"priority":0,"assignee_id":"","milestone_id":"","component_id":"","due_date":"","remove_label_ids":["x"]}`: {
			Priority: &zero, AssigneeID: &empty, MilestoneID: &empty, ComponentID: &empty, DueDate: &empty, RemoveLabelIDs: []string{"x"}},
	} {
		e := bulkEdgeSetup(t)
		code, _ := e.post("u1", body)
		require.Equal(t, 200, code)
		assert.Equal(t, want, e.st.patch)
		assert.Equal(t, []string{"b", "a", "b"}, e.st.ids)
		assert.Equal(t, projID, e.st.projectID)
	}
}

func TestBulkIssuesEdgeStoreErrors(t *testing.T) {
	for _, c := range []struct {
		err  error
		want int
		text string
	}{
		{fmt.Errorf("%w: label_ids at most 20 labels", store.ErrInvalid), 400, "at most 20 labels"},
		{store.ErrNotFound, 404, "not found"},
		{store.ErrRetry, 409, "retry"},
		{errors.New(bulkEdgeSecret), 500, "internal error"},
	} {
		// Even with changes beside the error nothing is announced.
		e := bulkEdgeSetup(t, bulkChange("i1", "ann", "bob"), bulkEdgeStatus("i2"))
		e.st.err = c.err
		code, text := e.post("u1", `{}`)
		assert.Equal(t, c.want, code)
		assert.Contains(t, text, c.text)
		assert.NotContains(t, text, "secret")
		assert.Empty(t, e.events)
		assert.Zero(t, e.st.notices)
	}
}

// Changed issues are announced in order with their new values, then the
// notices; the answer holds the unchanged ones too.
func TestBulkIssuesEdgeMixed(t *testing.T) {
	invisible := bulkChange("i4", "", "")
	invisible.After.UpdateAt, invisible.Changed = 9, true // nothing a person could see
	labels := bulkChange("i5", "", "")
	labels.After.LabelIDs, labels.Changed = []string{"l"}, true
	e := bulkEdgeSetup(t, bulkChange("i3", "bob", "bob"), bulkEdgeStatus("i2"), bulkChange("i1", "ann", "bob"), invisible, labels)
	code, text := e.post("u1", `{}`)
	require.Equal(t, 200, code)
	assert.Equal(t, []string{"issue_updated i2=s-done team true", "issue_updated i1=s-openbob team true", "issue_updated i5=s-open team true",
		"inbox_item bob private true", "inbox_item ann private true"}, e.events)
	var out struct {
		Issues []struct {
			ID         string `json:"id"`
			StatusID   string `json:"status_id"`
			AssigneeID string `json:"assignee_id"`
		} `json:"issues"`
	}
	require.NoError(t, json.Unmarshal([]byte(text), &out))
	require.Len(t, out.Issues, 5)
	got := []string{}
	for _, i := range out.Issues {
		got = append(got, i.ID+i.StatusID+i.AssigneeID)
	}
	assert.Equal(t, []string{"i3s-openbob", "i2s-done", "i1s-openbob", "i4s-open", "i5s-open"}, got)

	changes := []string{}
	for _, a := range e.st.acts {
		assert.Equal(t, []string{teamID, "u1", "updated"}, []string{a.TeamID, a.ActorID, a.Kind})
		changes = append(changes, a.IssueID+string(a.Changes))
	}
	assert.Equal(t, []string{`i2{"status_id":{"from":"s-open","to":"s-done"}}`, `i1{"assignee_id":{"from":"ann","to":"bob"}}`,
		`i5{"label_ids":{"from":[],"to":["l"]}}`}, changes)
	assert.Equal(t, 1, e.st.notices)

	// Nothing changed at all: no notice call either.
	e = bulkEdgeSetup(t, bulkChange("i1", "bob", "bob"))
	code, text = e.post("u1", `{}`)
	assert.Equal(t, 200, code)
	assert.Contains(t, text, `"id":"i1"`)
	assert.Empty(t, e.events)
	assert.Zero(t, e.st.notices)
}

func TestBulkIssuesEdgeWhoIsTold(t *testing.T) {
	held := func(id, user string) *store.BulkIssueChange { // same assignee, new status
		c := bulkEdgeStatus(id)
		c.Before.AssigneeID, c.After.AssigneeID = user, user
		return c
	}
	for name, c := range map[string]struct {
		changes []*store.BulkIssueChange
		want    []string
	}{
		"overlapping counts": {[]*store.BulkIssueChange{held("i1", "ann"), bulkChange("i2", "ann", "bob"), bulkChange("i3", "cat", "bob"), held("i4", "cat"), bulkChange("i5", "cat", "bob"), held("i6", "dan")},
			[]string{"i1:ann and 1 more issue", "i2:bob and 2 more issues", "i3:cat and 2 more issues", "i6:dan"}},
		"old and new on one": {[]*store.BulkIssueChange{bulkChange("i1", "ann", "bob")}, []string{"i1:bob", "i1:ann"}},
		"unassigned":         {[]*store.BulkIssueChange{bulkChange("i1", "ann", ""), bulkChange("i2", "ann", "")}, []string{"i1:ann and 1 more issue"}},
		"the actor":          {[]*store.BulkIssueChange{bulkChange("i1", "ann", "u1"), held("i2", "u1"), bulkChange("i3", "u1", "bob")}, []string{"i1:ann", "i3:bob"}},
		"only the actor":     {[]*store.BulkIssueChange{bulkChange("i1", "", "u1"), held("i2", "u1")}, []string{}},
		"nobody":             {[]*store.BulkIssueChange{bulkEdgeStatus("i1")}, []string{}},
		"unchanged ones do not count": {[]*store.BulkIssueChange{bulkChange("i1", "ann", "ann"), held("i2", "ann"), bulkChange("i3", "ann", "ann")},
			[]string{"i2:ann"}},
	} {
		e := bulkEdgeSetup(t, c.changes...)
		code, _ := e.post("u1", `{}`)
		require.Equal(t, 200, code)
		assert.Equal(t, c.want, e.notes(), name)
		assert.Len(t, e.st.recipients, len(e.st.acts), name)
		for u, text := range e.st.snippets {
			assert.NotEmpty(t, text, u)
		}
		told := 0
		for _, ev := range e.events {
			if strings.HasPrefix(ev, "inbox_item") {
				told++
			}
		}
		assert.Equal(t, len(c.want), told, name)
	}
}

// The edit is saved, so a notice that fails or panics leaves the answer and the
// issue events as they are, and only the log knows.
func TestBulkIssuesEdgeNoticeFails(t *testing.T) {
	for _, panics := range []bool{false, true} {
		e := bulkEdgeSetup(t, bulkChange("i1", "ann", "bob"))
		e.st.panics, e.st.noticeErr = panics, errors.New(bulkEdgeSecret)
		code, text := e.post("u1", `{}`)
		assert.Equal(t, http.StatusOK, code)
		assert.Contains(t, text, `"id":"i1"`)
		assert.NotContains(t, text, "secret")
		assert.Equal(t, []string{"issue_updated i1=s-openbob team true"}, e.events)
		assert.Len(t, e.logs, 1)
	}
}
