package main

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// sprintIssues applies a sprint patch to the current issue.
type sprintIssues struct{ *metaIssues }

func (f sprintIssues) PatchIssue(_ context.Context, _ string, p store.IssuePatch) (*store.Issue, error) {
	if f.patchErr != nil {
		return nil, f.patchErr
	}
	n := *f.cur
	if p.SprintID != nil && *p.SprintID != n.SprintID {
		n.SprintID, n.UpdateAt = *p.SprintID, n.UpdateAt+1
	}
	return &n, nil
}

func noPush(t *testing.T, gh dueGithub) {
	t.Helper()
	select {
	case <-gh.pushed:
		t.Fatal("a sprint change reached GitHub")
	case <-time.After(200 * time.Millisecond):
	}
}

func TestPatchIssueSprint(t *testing.T) {
	e := newMetaEnv(t)
	gh := dueGithub{pushed: make(chan struct{}, 2)}
	e.p.issues, e.p.github = sprintIssues{e.iss}, gh

	w := projReq(e.p, "PATCH", issuePath, "u1", `{"sprint_id":"sp1"}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Contains(t, w.Body.String(), `"sprint_id":"sp1"`)
	assert.Equal(t, map[string]any{"sprint_id": map[string]any{"from": "", "to": "sp1"}}, e.changes(t))
	assert.Equal(t, "sp1", e.event("issue_updated")["issue"].(map[string]any)["sprint_id"])
	noPush(t, gh)

	e.iss.patchErr = fmt.Errorf("%w: sprint is closed", store.ErrInvalid)
	assert.Equal(t, 400, projReq(e.p, "PATCH", issuePath, "u1", `{"sprint_id":"old"}`).Code)
	assert.Len(t, e.act.acts, 1)
}

func TestCreateIssueRefusesSprint(t *testing.T) {
	e := newMetaEnv(t)
	assert.Equal(t, 400, projReq(e.p, "POST", projIssues, "u1", `{"title":"T","sprint_id":"sp1"}`).Code)
	assert.Nil(t, e.iss.created)
}

func TestBulkIssuesSprint(t *testing.T) {
	change := &store.BulkIssueChange{
		Before:  &store.Issue{ID: "i1", ProjectID: projID, SprintID: "sp1"},
		After:   &store.Issue{ID: "i1", ProjectID: projID},
		Changed: true,
	}
	p, fb, api := bulkPlugin(t, change)
	gh := dueGithub{pushed: make(chan struct{}, 2)}
	p.github = gh
	bulkEvents(api, 1, 0)

	w := projReq(p, "POST", bulkPath, "u1", `{"issue_ids":["i1"],"sprint_id":""}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	empty := ""
	assert.Equal(t, store.BulkIssuePatch{SprintID: &empty}, fb.patch)
	require.Len(t, fb.acts, 1)
	assert.JSONEq(t, `{"sprint_id":{"from":"sp1","to":""}}`, string(fb.acts[0].Changes))
	noPush(t, gh)
}
