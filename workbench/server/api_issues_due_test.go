package main

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// dueIssues adds due date and title patching to metaIssues.
type dueIssues struct{ *metaIssues }

func (f dueIssues) PatchIssue(_ context.Context, _ string, p store.IssuePatch) (*store.Issue, error) {
	n := *f.cur
	if p.DueDate != nil && *p.DueDate != n.DueDate {
		n.DueDate, n.UpdateAt = *p.DueDate, n.UpdateAt+1
	}
	if p.Title != nil && *p.Title != n.Title {
		n.Title, n.UpdateAt = *p.Title, n.UpdateAt+1
	}
	return &n, nil
}

// dueGithub reports each push that reaches the store.
type dueGithub struct {
	githubStore
	pushed chan struct{}
}

func (f dueGithub) GetGithubRepo(context.Context, string) (*store.GithubRepo, error) {
	f.pushed <- struct{}{}
	return nil, store.ErrNotFound
}

func TestPatchIssueDueDate(t *testing.T) {
	e := newMetaEnv(t)
	gh := dueGithub{pushed: make(chan struct{}, 2)}
	e.p.issues, e.p.github = dueIssues{e.iss}, gh

	w := projReq(e.p, "PATCH", issuePath, "u1", `{"due_date":"2026-03-01"}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Contains(t, w.Body.String(), `"due_date":"2026-03-01"`)
	assert.Equal(t, map[string]any{"due_date": map[string]any{"from": "", "to": "2026-03-01"}}, e.changes(t))
	assert.Equal(t, "2026-03-01", e.event("issue_updated")["issue"].(map[string]any)["due_date"])
	select {
	case <-gh.pushed:
		t.Fatal("a due date change reached GitHub")
	case <-time.After(200 * time.Millisecond):
	}

	// The same patch path does push a title change, so the silence above means something.
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"title":"x"}`).Code)
	select {
	case <-gh.pushed:
	case <-time.After(5 * time.Second):
		t.Fatal("a title change did not reach GitHub")
	}
}

func TestPatchIssueDueDateUnchangedOrBad(t *testing.T) {
	e := newMetaEnv(t)
	e.p.issues = dueIssues{e.iss}
	w := projReq(e.p, "PATCH", issuePath, "u1", `{"due_date":""}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Contains(t, w.Body.String(), `"due_date":""`)
	assert.Equal(t, 400, projReq(e.p, "PATCH", issuePath, "u1", `{"due_date":5}`).Code)
	iemNothingRecorded(t, e)
}
