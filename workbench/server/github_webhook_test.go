package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const whSecretText = "s3cret"

type whProjects struct {
	*fakeStore
	statuses []*store.Status
}

func (w *whProjects) ListStatuses(context.Context, string) ([]*store.Status, error) {
	return w.statuses, nil
}

// whIssues is an in-memory issueStore for the inbound sync tests.
type whIssues struct {
	issues  map[string]*store.Issue
	created int
	deleted []string
	patches int
}

func (f *whIssues) CreateIssue(_ context.Context, i *store.Issue) error {
	f.created++
	i.ID = fmt.Sprintf("iss%d", f.created)
	c := *i
	f.issues[i.ID] = &c
	return nil
}
func (f *whIssues) GetIssue(_ context.Context, id string) (*store.Issue, error) {
	i, ok := f.issues[id]
	if !ok {
		return nil, store.ErrNotFound
	}
	c := *i
	return &c, nil
}
func (f *whIssues) GetIssueByKey(context.Context, string, string) (*store.Issue, error) {
	return nil, store.ErrNotFound
}
func (f *whIssues) ListIssues(context.Context, string, store.IssueFilter) ([]*store.Issue, error) {
	return nil, nil
}
func (f *whIssues) PatchIssue(_ context.Context, id string, pt store.IssuePatch) (*store.Issue, error) {
	i, ok := f.issues[id]
	if !ok {
		return nil, store.ErrNotFound
	}
	f.patches++
	if pt.Title != nil {
		i.Title = *pt.Title
	}
	if pt.Description != nil {
		i.Description = *pt.Description
	}
	if pt.StatusID != nil {
		i.StatusID = *pt.StatusID
	}
	c := *i
	return &c, nil
}
func (f *whIssues) DeleteIssue(_ context.Context, id string) error {
	f.deleted = append(f.deleted, id)
	delete(f.issues, id)
	return nil
}

type whGH struct {
	*ghHarness
	fi *whIssues
}

func newWHGH(t *testing.T) *whGH {
	h := newGHHarness(t, true, "https://mm.example.com")
	h.api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	h.p.store = &whProjects{fakeStore: &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}, statuses: []*store.Status{
		{ID: "sBacklog", Category: "backlog"}, {ID: "sTodo", Category: "unstarted"}, {ID: "sProg", Category: "started"},
		{ID: "sDone", Category: "completed"}, {ID: "sCanc", Category: "canceled"},
	}}
	fi := &whIssues{issues: map[string]*store.Issue{}}
	h.p.issues = fi
	h.seedRepo()
	return &whGH{h, fi}
}

func whSign(body string) string {
	m := hmac.New(sha256.New, []byte(whSecretText))
	m.Write([]byte(body))
	return "sha256=" + hex.EncodeToString(m.Sum(nil))
}

type whEvent struct {
	action, state, reason, updated, repo string
	number                               int
	title                                string
	body                                 *string
	pr                                   bool
}

func (e whEvent) json() string {
	if e.state == "" {
		e.state = "open"
	}
	if e.repo == "" {
		e.repo = "Acme/Widgets"
	}
	if e.updated == "" {
		e.updated = "2026-01-02T03:04:05Z"
	}
	if e.number == 0 {
		e.number = 5
	}
	is := map[string]any{"number": e.number, "title": e.title, "body": e.body, "state": e.state, "state_reason": e.reason, "updated_at": e.updated}
	if e.pr {
		is["pull_request"] = map[string]any{"url": "x"}
	}
	b, _ := json.Marshal(map[string]any{"action": e.action, "issue": is, "repository": map[string]any{"full_name": e.repo}})
	return string(b)
}

func (w *whGH) post(event, sig, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/webhooks/github/"+projID, strings.NewReader(body))
	if event != "" {
		req.Header.Set("X-GitHub-Event", event)
	}
	if sig != "" {
		req.Header.Set("X-Hub-Signature-256", sig)
	}
	rec := httptest.NewRecorder()
	w.p.ServeHTTP(nil, rec, req)
	return rec
}

func (w *whGH) send(e whEvent) *httptest.ResponseRecorder {
	b := e.json()
	return w.post("issues", whSign(b), b)
}

func (w *whGH) link(issueID string, n, ghUpdated int64) {
	w.fs.links[issueID] = &store.GithubLink{IssueID: issueID, ProjectID: projID, Number: n, GHUpdatedAt: ghUpdated}
}

func (w *whGH) noGitHubCalls() { assert.Empty(w.t, w.called(), "inbound must not call GitHub") }

func TestGithubWebhookOrder(t *testing.T) {
	w := newWHGH(t)
	b := whEvent{action: "opened", title: "T"}.json()
	// method
	req := httptest.NewRequest(http.MethodGet, "/webhooks/github/"+projID, nil)
	rec := httptest.NewRecorder()
	w.p.ServeHTTP(nil, rec, req)
	assert.Equal(t, 405, rec.Code)
	// invalid id
	req = httptest.NewRequest(http.MethodPost, "/webhooks/github/short", strings.NewReader(b))
	rec = httptest.NewRecorder()
	w.p.ServeHTTP(nil, rec, req)
	assert.Equal(t, 404, rec.Code)
	// no repo row
	delete(w.fs.repos, projID)
	assert.Equal(t, 404, w.post("issues", whSign(b), b).Code)
	w.seedRepo()
	// repo lookup error
	w.fs.getErr = fmt.Errorf("pq: boom")
	rec = w.post("issues", whSign(b), b)
	assert.Equal(t, 500, rec.Code)
	assert.NotContains(t, rec.Body.String(), "pq")
	w.fs.getErr = nil
	// too large (before signature check)
	assert.Equal(t, 413, w.post("issues", "", strings.Repeat("x", 1<<20+1)).Code)
	// bad signatures
	assert.Equal(t, 401, w.post("issues", "", b).Code)
	assert.Equal(t, 401, w.post("issues", "sha1="+strings.Repeat("a", 40), b).Code)
	assert.Equal(t, 401, w.post("issues", "sha256=zz", b).Code)
	assert.Equal(t, 401, w.post("issues", "sha256="+strings.Repeat("g", 64), b).Code)
	flipped := []byte(whSign(b))
	flipped[len(flipped)-1] ^= 1
	assert.Equal(t, 401, w.post("issues", string(flipped), b).Code)
	assert.Equal(t, 401, w.post("issues", whSign(b+" "), b).Code)
	assert.Zero(t, w.fi.created)
	// undecryptable secret: 500 after a well-formed signature
	w.fs.repos[projID].SecretEnc = []byte("garbage")
	assert.Equal(t, 500, w.post("issues", whSign(b), b).Code)
	w.seedRepo()
	// not ready
	w.p.issues = nil
	assert.Equal(t, 503, w.post("issues", whSign(b), b).Code)
	w.noGitHubCalls()
}

func TestGithubWebhookValidAndPing(t *testing.T) {
	w := newWHGH(t)
	assert.Equal(t, 200, w.send(whEvent{action: "opened", title: "Hello"}).Code)
	assert.Equal(t, 1, w.fi.created)
	b := `{"zen":"hi"}`
	assert.Equal(t, 200, w.post("ping", whSign(b), b).Code)
	assert.Equal(t, 200, w.post("", whSign(b), b).Code)
	assert.Equal(t, 1, w.fi.created)
	w.noGitHubCalls()
}

func TestGithubWebhookOpenedCreates(t *testing.T) {
	w := newWHGH(t)
	body := "desc"
	require.Equal(t, 200, w.send(whEvent{action: "opened", title: "  Fix it  ", body: &body}).Code)
	require.Equal(t, 1, w.fi.created)
	i := w.fi.issues["iss1"]
	assert.Equal(t, "Fix it", i.Title)
	assert.Equal(t, "desc", i.Description)
	assert.Equal(t, "sTodo", i.StatusID)
	assert.Equal(t, "u1", i.CreatedBy)
	assert.Equal(t, projID, i.ProjectID)
	l := w.fs.links["iss1"]
	require.NotNil(t, l)
	assert.EqualValues(t, 5, l.Number)
	assert.EqualValues(t, 1767323045000, l.GHUpdatedAt)
	// the same event again is an echo
	require.Equal(t, 200, w.send(whEvent{action: "opened", title: "Fix it", body: &body}).Code)
	assert.Equal(t, 1, w.fi.created)
	assert.Equal(t, 0, w.fi.patches)
	w.noGitHubCalls()
}

func TestGithubWebhookNilBodyAndClosedNew(t *testing.T) {
	w := newWHGH(t)
	require.Equal(t, 200, w.send(whEvent{action: "closed", state: "closed", title: "Old"}).Code)
	i := w.fi.issues["iss1"]
	require.NotNil(t, i)
	assert.Equal(t, "", i.Description)
	assert.Equal(t, "sDone", i.StatusID)
	require.Equal(t, 200, w.send(whEvent{action: "closed", state: "closed", reason: "not_planned", title: "Nope", number: 6}).Code)
	assert.Equal(t, "sCanc", w.fi.issues["iss2"].StatusID)
}

func TestGithubWebhookEmptyTitleIgnored(t *testing.T) {
	w := newWHGH(t)
	assert.Equal(t, 200, w.send(whEvent{action: "opened", title: "   "}).Code)
	assert.Zero(t, w.fi.created)
	assert.Empty(t, w.fs.links)
}

func TestGithubWebhookIgnored(t *testing.T) {
	for name, e := range map[string]whEvent{
		"pull request":  {action: "opened", title: "T", pr: true},
		"repo mismatch": {action: "opened", title: "T", repo: "acme/other"},
		"other action":  {action: "labeled", title: "T"},
	} {
		t.Run(name, func(t *testing.T) {
			w := newWHGH(t)
			assert.Equal(t, 200, w.send(e).Code)
			assert.Zero(t, w.fi.created)
			assert.Empty(t, w.fs.links)
			w.noGitHubCalls()
		})
	}
	t.Run("repo case-insensitive match", func(t *testing.T) {
		w := newWHGH(t)
		w.send(whEvent{action: "opened", title: "T", repo: "ACME/WIDGETS"})
		assert.Equal(t, 1, w.fi.created)
	})
}

func TestGithubWebhookDeletedAndTransferred(t *testing.T) {
	for _, action := range []string{"deleted", "transferred"} {
		t.Run(action, func(t *testing.T) {
			w := newWHGH(t)
			w.fi.issues["iss9"] = &store.Issue{ID: "iss9", Title: "keep"}
			w.link("iss9", 5, 1)
			w.link("iss8", 6, 1)
			assert.Equal(t, 200, w.send(whEvent{action: action, title: "T"}).Code)
			assert.NotContains(t, w.fs.links, "iss9")
			assert.Contains(t, w.fs.links, "iss8")
			assert.Contains(t, w.fi.issues, "iss9")
			assert.Empty(t, w.fi.deleted)
			w.noGitHubCalls()
		})
	}
}

func TestGithubWebhookUpdateExisting(t *testing.T) {
	w := newWHGH(t)
	w.fi.issues["iss9"] = &store.Issue{ID: "iss9", Title: "old", Description: "d", StatusID: "sProg"}
	w.link("iss9", 5, 1000)
	d := "d"
	require.Equal(t, 200, w.send(whEvent{action: "edited", title: "new", body: &d}).Code)
	i := w.fi.issues["iss9"]
	assert.Equal(t, "new", i.Title)
	assert.Equal(t, "d", i.Description)
	assert.Equal(t, "sProg", i.StatusID, "open issue in an open category keeps its status")
	assert.EqualValues(t, 1767323045000, w.fs.links["iss9"].GHUpdatedAt)
	assert.Equal(t, 1, w.fi.patches)
	w.noGitHubCalls()
}

func TestGithubWebhookEchoSuppressed(t *testing.T) {
	w := newWHGH(t)
	w.fi.issues["iss9"] = &store.Issue{ID: "iss9", Title: "old", StatusID: "sTodo"}
	w.link("iss9", 5, 1767323045000)
	assert.Equal(t, 200, w.send(whEvent{action: "edited", title: "changed"}).Code)
	assert.Equal(t, "old", w.fi.issues["iss9"].Title)
	assert.Zero(t, w.fi.patches)
	w.noGitHubCalls()
}

func TestGithubWebhookNoChangeStillRaisesWatermark(t *testing.T) {
	w := newWHGH(t)
	w.fi.issues["iss9"] = &store.Issue{ID: "iss9", Title: "same", StatusID: "sTodo"}
	w.link("iss9", 5, 1)
	assert.Equal(t, 200, w.send(whEvent{action: "edited", title: "same"}).Code)
	assert.Zero(t, w.fi.patches)
	assert.EqualValues(t, 1767323045000, w.fs.links["iss9"].GHUpdatedAt)
}

func TestGithubWebhookStatusMapping(t *testing.T) {
	cases := []struct {
		name, cur string
		e         whEvent
		want      string
	}{
		{"closed not_planned", "sTodo", whEvent{action: "closed", state: "closed", reason: "not_planned", title: "T"}, "sCanc"},
		{"closed completed", "sProg", whEvent{action: "closed", state: "closed", reason: "completed", title: "T"}, "sDone"},
		{"closed no reason", "sTodo", whEvent{action: "closed", state: "closed", title: "T"}, "sDone"},
		{"closed while canceled stays", "sCanc", whEvent{action: "closed", state: "closed", title: "T"}, "sCanc"},
		{"closed while done stays", "sDone", whEvent{action: "closed", state: "closed", reason: "not_planned", title: "T"}, "sDone"},
		{"reopen of done", "sDone", whEvent{action: "reopened", title: "T"}, "sTodo"},
		{"reopen of canceled", "sCanc", whEvent{action: "reopened", title: "T"}, "sTodo"},
		{"open in backlog stays", "sBacklog", whEvent{action: "edited", title: "T"}, "sBacklog"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			w := newWHGH(t)
			w.fi.issues["iss9"] = &store.Issue{ID: "iss9", Title: "T", StatusID: c.cur}
			w.link("iss9", 5, 1)
			assert.Equal(t, 200, w.send(c.e).Code)
			assert.Equal(t, c.want, w.fi.issues["iss9"].StatusID)
			w.noGitHubCalls()
		})
	}
	t.Run("new open falls back to backlog then started", func(t *testing.T) {
		got := ghMapStatus([]*store.Status{{ID: "b", Category: "backlog"}, {ID: "s", Category: "started"}}, "", ghIssue{State: "open"})
		assert.Equal(t, "b", got)
		got = ghMapStatus([]*store.Status{{ID: "s", Category: "started"}}, "", ghIssue{State: "open"})
		assert.Equal(t, "s", got)
		got = ghMapStatus([]*store.Status{{ID: "d", Category: "completed"}}, "d", ghIssue{State: "closed"})
		assert.Equal(t, "", got)
	})
}

func TestGithubWebhookLinkToMissingIssueDropped(t *testing.T) {
	w := newWHGH(t)
	w.link("gone", 5, 1)
	assert.Equal(t, 200, w.send(whEvent{action: "edited", title: "T"}).Code)
	assert.NotContains(t, w.fs.links, "gone")
	assert.Zero(t, w.fi.created)
	w.noGitHubCalls()
}

func TestGithubWebhookLinkInsertFailureRollsBack(t *testing.T) {
	w := newWHGH(t)
	w.fs.links["other"] = &store.GithubLink{IssueID: "other", ProjectID: projID, Number: 99}
	// make CreateGithubLink conflict by pre-linking the id the fake will assign
	w.fs.links["iss1"] = &store.GithubLink{IssueID: "iss1", ProjectID: projID, Number: 98}
	assert.Equal(t, 200, w.send(whEvent{action: "opened", title: "T"}).Code)
	assert.Equal(t, 1, w.fi.created)
	assert.Equal(t, []string{"iss1"}, w.fi.deleted)
	w.noGitHubCalls()
}

func TestGithubWebhookBadUpdatedAtIgnored(t *testing.T) {
	w := newWHGH(t)
	assert.Equal(t, 200, w.send(whEvent{action: "opened", title: "T", updated: "yesterday"}).Code)
	assert.Zero(t, w.fi.created)
}

func TestGithubWebhookMalformedPayload(t *testing.T) {
	w := newWHGH(t)
	b := `{"action":`
	assert.Equal(t, 200, w.post("issues", whSign(b), b).Code)
	assert.Zero(t, w.fi.created)
}
