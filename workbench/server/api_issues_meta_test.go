package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// metaIssues is an issue store whose PatchIssue applies the patch to the
// current issue (bumping update_at only on a change), like the real one.
type metaIssues struct {
	*fakeIssues
	cur        *store.Issue
	created    *store.Issue
	patch      store.IssuePatch
	createErr  error
	patchErr   error
	patchCalls int
}

func (f *metaIssues) CreateIssue(_ context.Context, i *store.Issue) error {
	if f.createErr != nil {
		return f.createErr
	}
	i.ID = issueID
	if i.LabelIDs == nil {
		i.LabelIDs = []string{}
	}
	f.created = i
	return nil
}
func (f *metaIssues) GetIssue(context.Context, string) (*store.Issue, error) {
	c := *f.cur
	return &c, nil
}
func (f *metaIssues) PatchIssue(_ context.Context, _ string, p store.IssuePatch) (*store.Issue, error) {
	f.patchCalls++
	f.patch = p
	if f.patchErr != nil {
		return nil, f.patchErr
	}
	n := *f.cur
	if p.MilestoneID != nil && *p.MilestoneID != n.MilestoneID {
		n.MilestoneID, n.UpdateAt = *p.MilestoneID, n.UpdateAt+1
	}
	if p.ComponentID != nil && *p.ComponentID != n.ComponentID {
		n.ComponentID, n.UpdateAt = *p.ComponentID, n.UpdateAt+1
	}
	if p.LabelIDs != nil {
		ids := slices.Compact(sortedIDs(*p.LabelIDs))
		if fmt.Sprint(ids) != fmt.Sprint(sortedIDs(n.LabelIDs)) {
			n.UpdateAt++
		}
		n.LabelIDs = ids
	}
	return &n, nil
}

type metaEnv struct {
	p   *Plugin
	api interface {
		On(string, ...any) *mock.Call
	}
	iss  *metaIssues
	act  *fakeActivity
	pubs *[]map[string]any
}

func newMetaEnv(t *testing.T) *metaEnv {
	t.Helper()
	p, fi, api := issuePlugin(t, true)
	e := &metaEnv{p: p, api: api, act: &fakeActivity{}, pubs: &[]map[string]any{}}
	e.iss = &metaIssues{fakeIssues: fi, cur: &store.Issue{ID: issueID, ProjectID: projID, Title: "t", UpdateAt: 5, LabelIDs: []string{"b", "a"}, MilestoneID: "", ComponentID: ""}}
	p.issues = e.iss
	p.activity = e.act
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).
		Run(func(a mock.Arguments) {
			*e.pubs = append(*e.pubs, map[string]any{"event": a.String(0), "payload": a.Get(1)})
		}).Return().Maybe()
	return e
}

func (e *metaEnv) event(name string) map[string]any {
	for _, p := range *e.pubs {
		if p["event"] == name {
			return p["payload"].(map[string]any)
		}
	}
	return nil
}

func (e *metaEnv) changes(t *testing.T) map[string]any {
	t.Helper()
	require.Len(t, e.act.acts, 1)
	var m map[string]any
	require.NoError(t, json.Unmarshal(e.act.acts[0].Changes, &m))
	return m
}

func TestCreateIssueWithMetaFields(t *testing.T) {
	e := newMetaEnv(t)
	body := fmt.Sprintf(`{"title":"T","status_id":"s","milestone_id":%q,"component_id":%q,"label_ids":["l2","l1"]}`, mileID, compID)
	w := projReq(e.p, "POST", projIssues, "u1", body)
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	assert.Equal(t, mileID, e.iss.created.MilestoneID)
	assert.Equal(t, compID, e.iss.created.ComponentID)
	assert.Equal(t, []string{"l2", "l1"}, e.iss.created.LabelIDs)
	ev := e.event("issue_created")["issue"].(map[string]any)
	assert.Equal(t, mileID, ev["milestone_id"])
	assert.Equal(t, compID, ev["component_id"])
	assert.Equal(t, []any{"l2", "l1"}, ev["label_ids"])
}

func TestCreateIssueLabelIDsNeverNull(t *testing.T) {
	for _, body := range []string{`{"title":"T"}`, `{"title":"T","label_ids":null}`, `{"title":"T","label_ids":[]}`} {
		e := newMetaEnv(t)
		w := projReq(e.p, "POST", projIssues, "u1", body)
		require.Equal(t, 201, w.Code, body)
		assert.Contains(t, w.Body.String(), `"label_ids":[]`, body)
		assert.Contains(t, w.Body.String(), `"milestone_id":""`)
		assert.Equal(t, []any{}, e.event("issue_created")["issue"].(map[string]any)["label_ids"], body)
	}
}

func TestIssueMetaStoreErrors(t *testing.T) {
	cases := []struct {
		name string
		err  error
		want int
	}{
		{"cross-project milestone", fmt.Errorf("%w: milestone not found in this project", store.ErrInvalid), 400},
		{"21 labels", fmt.Errorf("%w: label_ids at most 20 labels", store.ErrInvalid), 400},
		{"retry", fmt.Errorf("%w: conflicting update: pq: deadlock detected", store.ErrRetry), 409},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			e := newMetaEnv(t)
			e.iss.createErr, e.iss.patchErr = c.err, c.err
			for _, req := range []struct{ m, path, body string }{
				{"POST", projIssues, `{"title":"T","milestone_id":"` + mileID + `"}`},
				{"PATCH", issuePath, `{"milestone_id":"` + mileID + `"}`},
			} {
				w := projReq(e.p, req.m, req.path, "u1", req.body)
				assert.Equal(t, c.want, w.Code, req.m)
				assert.NotContains(t, w.Body.String(), "deadlock")
			}
			assert.Empty(t, *e.pubs)
			assert.Empty(t, e.act.acts)
		})
	}
	e := newMetaEnv(t)
	e.iss.patchErr = fmt.Errorf("%w: x", store.ErrRetry)
	w := projReq(e.p, "PATCH", issuePath, "u1", `{"label_ids":["a"]}`)
	assert.Equal(t, 409, w.Code)
	assert.JSONEq(t, `{"error":"please retry"}`, w.Body.String())
}

func TestPatchIssueLabelIDsMissingEmptyNull(t *testing.T) {
	e := newMetaEnv(t)
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"title":"x"}`).Code)
	assert.Nil(t, e.iss.patch.LabelIDs, "missing leaves labels untouched")

	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"label_ids":[]}`).Code)
	require.NotNil(t, e.iss.patch.LabelIDs)
	assert.Empty(t, *e.iss.patch.LabelIDs)
	assert.NotNil(t, *e.iss.patch.LabelIDs)

	calls := e.iss.patchCalls
	for _, body := range []string{`{"label_ids":null}`, `{"label_ids":"a"}`, `{"label_ids":[1]}`, `{"label_ids":{}}`} {
		assert.Equal(t, 400, projReq(e.p, "PATCH", issuePath, "u1", body).Code, body)
	}
	assert.Equal(t, calls, e.iss.patchCalls, "rejected bodies never reach the store")

	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"label_ids":["x","y"]}`).Code)
	assert.Equal(t, []string{"x", "y"}, *e.iss.patch.LabelIDs)
}

func TestPatchIssueEachMetaFieldRecordsActivityAndEvent(t *testing.T) {
	t.Run("milestone", func(t *testing.T) {
		e := newMetaEnv(t)
		w := projReq(e.p, "PATCH", issuePath, "u1", `{"milestone_id":"`+mileID+`"}`)
		require.Equal(t, 200, w.Code, w.Body.String())
		assert.Equal(t, map[string]any{"milestone_id": map[string]any{"from": "", "to": mileID}}, e.changes(t))
		assert.Equal(t, mileID, e.event("issue_updated")["issue"].(map[string]any)["milestone_id"])
	})
	t.Run("component clear", func(t *testing.T) {
		e := newMetaEnv(t)
		e.iss.cur.ComponentID = compID
		w := projReq(e.p, "PATCH", issuePath, "u1", `{"component_id":""}`)
		require.Equal(t, 200, w.Code)
		assert.Equal(t, map[string]any{"component_id": map[string]any{"from": compID, "to": ""}}, e.changes(t))
	})
	t.Run("labels", func(t *testing.T) {
		e := newMetaEnv(t)
		w := projReq(e.p, "PATCH", issuePath, "u1", `{"label_ids":["c","a"]}`)
		require.Equal(t, 200, w.Code)
		assert.Equal(t, map[string]any{"label_ids": map[string]any{"from": []any{"a", "b"}, "to": []any{"a", "c"}}}, e.changes(t))
		assert.Equal(t, []any{"a", "c"}, e.event("issue_updated")["issue"].(map[string]any)["label_ids"])
	})
	t.Run("labels cleared encode as empty array", func(t *testing.T) {
		e := newMetaEnv(t)
		w := projReq(e.p, "PATCH", issuePath, "u1", `{"label_ids":[]}`)
		require.Equal(t, 200, w.Code)
		assert.Contains(t, w.Body.String(), `"label_ids":[]`)
		assert.Equal(t, map[string]any{"label_ids": map[string]any{"from": []any{"a", "b"}, "to": []any{}}}, e.changes(t))
	})
}

func TestPatchIssueSameLabelSetRecordsNothing(t *testing.T) {
	e := newMetaEnv(t)
	w := projReq(e.p, "PATCH", issuePath, "u1", `{"label_ids":["a","b","a"],"milestone_id":"","component_id":""}`)
	require.Equal(t, 200, w.Code)
	assert.Empty(t, e.act.acts)
	assert.Empty(t, *e.pubs)
	assert.Contains(t, w.Body.String(), `"label_ids":["a","b"]`)
}

func TestIssueDiffMeta(t *testing.T) {
	old := &store.Issue{LabelIDs: []string{"b", "a"}, MilestoneID: "m"}
	assert.Empty(t, issueDiff(old, &store.Issue{LabelIDs: []string{"a", "b"}, MilestoneID: "m"}))
	assert.Empty(t, issueDiff(&store.Issue{}, &store.Issue{LabelIDs: []string{}}), "nil and empty are the same set")
	d := issueDiff(old, &store.Issue{LabelIDs: nil, MilestoneID: "n", ComponentID: "c"})
	assert.Equal(t, map[string]any{"from": "m", "to": "n"}, d["milestone_id"])
	assert.Equal(t, map[string]any{"from": "", "to": "c"}, d["component_id"])
	assert.Equal(t, map[string]any{"from": []string{"a", "b"}, "to": []string{}}, d["label_ids"])
	assert.Len(t, d, 3)
}

func TestPatchIssueBodyNotAnObject(t *testing.T) {
	e := newMetaEnv(t)
	assert.Equal(t, 400, projReq(e.p, "PATCH", issuePath, "u1", `null`).Code)
	assert.Equal(t, 400, projReq(e.p, "PATCH", issuePath, "u1", `{"label_ids":[],"x":1}`).Code)
}

// bumpIssues returns an issue whose update_at moved but nothing visible changed.
type bumpIssues struct {
	*metaIssues
	sortChange bool
}

func (f *bumpIssues) PatchIssue(_ context.Context, _ string, p store.IssuePatch) (*store.Issue, error) {
	n := *f.cur
	n.UpdateAt++
	if f.sortChange {
		n.SortOrder = 2
	}
	return &n, nil
}

func TestPatchIssueEmptyDiffAnnouncesNothing(t *testing.T) {
	e := newMetaEnv(t)
	e.p.issues = &bumpIssues{metaIssues: e.iss}
	w := projReq(e.p, "PATCH", issuePath, "u1", `{"title":"t","label_ids":["a","b"]}`)
	require.Equal(t, 200, w.Code)
	assert.Contains(t, w.Body.String(), `"update_at":6`)
	assert.Empty(t, e.act.acts)
	assert.Empty(t, *e.pubs)

	// sort order is outside the diff but still a real change
	e = newMetaEnv(t)
	e.p.issues = &bumpIssues{metaIssues: e.iss, sortChange: true}
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"sort_order":2}`).Code)
	assert.NotNil(t, e.event("issue_updated"))
}

func TestIssueLabelIDsNullElementRejected(t *testing.T) {
	e := newMetaEnv(t)
	for _, body := range []string{`{"label_ids":["a",null]}`, `{"label_ids":[null]}`} {
		assert.Equal(t, 400, projReq(e.p, "PATCH", issuePath, "u1", body).Code, body)
		assert.Equal(t, 400, projReq(e.p, "POST", projIssues, "u1", `{"title":"T",`+body[1:]).Code, body)
	}
	assert.Zero(t, e.iss.patchCalls)
	assert.Nil(t, e.iss.created)
}
