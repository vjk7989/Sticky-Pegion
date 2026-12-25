package main

import (
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// itEdgeDue is the setup of the due date tests: an issue with a date, assigned
// to acTarget.
func itEdgeDue(t *testing.T) (*metaEnv, dueGithub) {
	e := newMetaEnv(t)
	gh := dueGithub{pushed: make(chan struct{}, 8)}
	e.p.issues, e.p.github = dueIssues{e.iss}, gh
	e.iss.cur.DueDate, e.iss.cur.AssigneeID = "2026-03-01", acTarget
	return e, gh
}

func TestIssueDueEdgeChanges(t *testing.T) {
	for _, to := range []string{"2026-03-02", "2000-01-01", "2099-12-31", ""} {
		e, _ := itEdgeDue(t)
		w := projReq(e.p, "PATCH", issuePath, "u1", `{"due_date":"`+to+`"}`)
		require.Equal(t, 200, w.Code, w.Body.String())
		assert.Contains(t, w.Body.String(), `"due_date":"`+to+`"`)
		assert.Equal(t, map[string]any{"due_date": map[string]any{"from": "2026-03-01", "to": to}}, e.changes(t))
		assert.Equal(t, "updated", e.act.acts[0].Kind)
		assert.Equal(t, [][]string{{acTarget}}, e.act.recipients)
		assert.Equal(t, to, e.event("issue_updated")["issue"].(map[string]any)["due_date"])
		assert.Nil(t, e.event("issue_detail_changed"))
	}
}

func TestIssueDueEdgeNothingToDo(t *testing.T) {
	for _, body := range []string{`{"due_date":"2026-03-01"}`, `{"due_date":null}`, `{}`} {
		e, gh := itEdgeDue(t)
		w := projReq(e.p, "PATCH", issuePath, "u1", body)
		require.Equal(t, 200, w.Code, w.Body.String())
		assert.Contains(t, w.Body.String(), `"due_date":"2026-03-01"`, body)
		iemNothingRecorded(t, e)
		assert.Empty(t, gh.pushed)
	}
}

func TestIssueDueEdgeRefused(t *testing.T) {
	for _, body := range []string{`{"due_date":20260301}`, `{"due_date":["2026-03-01"]}`, `{"due_date":true}`, `{"due":"2026-03-01"}`, `{"due_date":"2026-03-02","overdue":true}`} {
		e, _ := itEdgeDue(t)
		assert.Equal(t, 400, projReq(e.p, "PATCH", issuePath, "u1", body).Code, body)
		iemNothingRecorded(t, e)
	}
	p, fi, _ := issuePlugin(t, true)
	fi.patchErr = store.ErrInvalid
	assert.Equal(t, 400, projReq(p, "PATCH", issuePath, "u1", `{"due_date":" 2026-03-01"}`).Code)
	require.NotNil(t, fi.patch.DueDate)
	assert.Equal(t, " 2026-03-01", *fi.patch.DueDate, "the store judges the text as it was sent")
	assert.Equal(t, store.IssuePatch{DueDate: fi.patch.DueDate}, fi.patch, "nothing else is patched")
}

func TestIssueDueEdgeOutsider(t *testing.T) {
	p, fi, _ := issuePlugin(t, false)
	assert.Equal(t, 403, projReq(p, "PATCH", issuePath, "u1", `{"due_date":"2026-03-01"}`).Code)
	assert.Nil(t, fi.patch.DueDate)
}

// A date goes to nobody at GitHub, set or cleared; with a new title, only the
// title makes the push, and it makes one.
func TestIssueDueEdgeGithub(t *testing.T) {
	e, gh := itEdgeDue(t)
	for _, to := range []string{"2026-03-02", ""} {
		require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"due_date":"`+to+`"}`).Code)
	}
	time.Sleep(200 * time.Millisecond) // a push runs in the background
	assert.Empty(t, gh.pushed)
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"title":"x","due_date":"2026-03-02"}`).Code)
	assert.Eventually(t, func() bool { return len(gh.pushed) == 1 }, 5*time.Second, 5*time.Millisecond)
}

func TestIssueDueEdgeActivityFailure(t *testing.T) {
	e, _ := itEdgeDue(t)
	e.act.err = errors.New("db down")
	logs := tgeLogs(e.p.API.(*plugintest.API))
	assert.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"due_date":"2026-03-02"}`).Code)
	assert.Len(t, logs(), 1)
	assert.NotNil(t, e.event("issue_updated"))
}

// The create route is unchanged: a date is set on an issue that exists.
func TestIssueDueEdgeReadAndCreate(t *testing.T) {
	p, fi, _ := issuePlugin(t, true)
	for _, due := range []string{"", "2026-03-01"} {
		fi.issue.DueDate = due
		w := projReq(p, "GET", issuePath, "u1", "")
		require.Equal(t, 200, w.Code)
		assert.Contains(t, w.Body.String(), `"due_date":"`+due+`"`)
	}
	assert.Equal(t, 400, projReq(p, "POST", projIssues, "u1", `{"title":"t","status_id":"s","due_date":"2026-03-01"}`).Code)
	assert.Nil(t, fi.created)
}
