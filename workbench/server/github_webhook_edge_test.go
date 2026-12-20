package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// Edge cases for the inbound webhook (H13b.7, plan §3.6). They reuse the fakes
// in github_webhook_test.go (newWHGH, whEvent, whSign, whIssues, whProjects).
// Every test ends with noGitHubCalls: inbound never calls GitHub.

func gweWH(t *testing.T) *whGH {
	w := newWHGH(t)
	gaeLogMore(w.ghHarness)
	return w
}

// gwePost sends body with the given header values; each sig entry is added as
// a separate X-Hub-Signature-256 header line.
func (w *whGH) gwePost(body string, sigs ...string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/webhooks/github/"+projID, strings.NewReader(body))
	req.Header.Set("X-GitHub-Event", "issues")
	for _, s := range sigs {
		req.Header.Add("X-Hub-Signature-256", s)
	}
	rec := httptest.NewRecorder()
	w.p.ServeHTTP(nil, rec, req)
	return rec
}

func (w *whGH) gwePublishes() int {
	n := 0
	for _, c := range w.api.Calls {
		if c.Method == "PublishWebSocketEvent" {
			n++
		}
	}
	return n
}

func (w *whGH) gweLogs() string {
	w.mu.Lock()
	defer w.mu.Unlock()
	return strings.Join(w.logs, "\n")
}

func gweHex(body string) string {
	m := hmac.New(sha256.New, []byte(whSecretText))
	m.Write([]byte(body))
	return hex.EncodeToString(m.Sum(nil))
}

// The HMAC covers the exact raw bytes: the same event re-serialized (key order
// and spacing changed) does not verify.
func TestGithubWebhookEdgeSignatureRawBytes(t *testing.T) {
	w := gweWH(t)
	raw := `{ "repository" : {"full_name":"acme/widgets"}, "issue": {"number":5,"title":"T","state":"open","updated_at":"2026-01-02T03:04:05Z"}, "action":"opened" }`
	var v any
	require.NoError(t, json.Unmarshal([]byte(raw), &v))
	reser, _ := json.Marshal(v)
	require.NotEqual(t, raw, string(reser))

	assert.Equal(t, 401, w.gwePost(string(reser), whSign(raw)).Code, "signature of the original over re-serialized bytes")
	assert.Zero(t, w.fi.created)
	assert.Equal(t, 200, w.gwePost(raw, whSign(raw)).Code)
	assert.Equal(t, 1, w.fi.created)
	w.noGitHubCalls()
}

// Decided behaviour: the hex is decoded and compared with hmac.Equal on bytes,
// so upper- or mixed-case hex digits verify. The "sha256=" prefix itself is
// case-sensitive.
func TestGithubWebhookEdgeSignatureHexCase(t *testing.T) {
	w := gweWH(t)
	b := whEvent{action: "opened", title: "Upper"}.json()
	h := gweHex(b)
	assert.Equal(t, 200, w.gwePost(b, "sha256="+strings.ToUpper(h)).Code)
	assert.Equal(t, 1, w.fi.created)

	b2 := whEvent{action: "opened", title: "Mixed", number: 6}.json()
	mixed := []byte(gweHex(b2))
	for i := range mixed {
		if i%2 == 0 {
			mixed[i] = strings.ToUpper(string(mixed[i]))[0]
		}
	}
	assert.Equal(t, 200, w.gwePost(b2, "sha256="+string(mixed)).Code)
	assert.Equal(t, 2, w.fi.created)

	b3 := whEvent{action: "opened", title: "Prefix", number: 7}.json()
	assert.Equal(t, 401, w.gwePost(b3, "SHA256="+gweHex(b3)).Code)
	assert.Equal(t, 2, w.fi.created)
	w.noGitHubCalls()
}

func TestGithubWebhookEdgeSignatureLength(t *testing.T) {
	w := gweWH(t)
	b := whEvent{action: "opened", title: "T"}.json()
	h := gweHex(b)
	for name, sig := range map[string]string{
		"63 hex":          "sha256=" + h[:63],
		"65 hex":          "sha256=" + h + "0",
		"66 hex (33 B)":   "sha256=" + h + "00",
		"62 hex (31 B)":   "sha256=" + h[:62],
		"prefix only":     "sha256=",
		"no prefix":       h,
		"space after =":   "sha256= " + h[:63],
		"trailing space":  "sha256=" + h + " ",
		"double prefix":   "sha256=sha256=" + h,
		"sha1 of correct": "sha1=" + h,
	} {
		t.Run(name, func(t *testing.T) {
			assert.Equal(t, 401, w.gwePost(b, sig).Code)
		})
	}
	assert.Zero(t, w.fi.created)
	w.noGitHubCalls()
}

// Decided behaviour: with the header twice, only the first value is read
// (http.Header.Get).
func TestGithubWebhookEdgeSignatureHeaderTwice(t *testing.T) {
	w := gweWH(t)
	b := whEvent{action: "opened", title: "T"}.json()
	bad := "sha256=" + strings.Repeat("0", 64)
	assert.Equal(t, 401, w.gwePost(b, bad, whSign(b)).Code, "a bad first value fails even if the second is valid")
	assert.Zero(t, w.fi.created)
	assert.Equal(t, 200, w.gwePost(b, whSign(b), bad).Code)
	assert.Equal(t, 1, w.fi.created)
	w.noGitHubCalls()
}

// 1 MiB exactly is read and processed; 1 MiB + 1 is 413 even when signed.
func TestGithubWebhookEdgeBodyLimit(t *testing.T) {
	w := gweWH(t)
	base := whEvent{action: "opened", title: "Big"}.json()
	exact := base + strings.Repeat(" ", 1<<20-len(base))
	require.Len(t, exact, 1<<20)
	assert.Equal(t, 200, w.gwePost(exact, whSign(exact)).Code)
	assert.Equal(t, 1, w.fi.created)

	over := exact + " "
	assert.Equal(t, 413, w.gwePost(over, whSign(over)).Code)
	assert.Equal(t, 1, w.fi.created)
	w.noGitHubCalls()
}

// An empty signed body and a JSON null are accepted (200) and do nothing.
func TestGithubWebhookEdgeEmptyAndNullPayload(t *testing.T) {
	w := gweWH(t)
	for _, b := range []string{"", "null", "{}", "[]"} {
		assert.Equal(t, 200, w.gwePost(b, whSign(b)).Code, "%q", b)
	}
	assert.Zero(t, w.fi.created)
	assert.Empty(t, w.fs.links)
	w.noGitHubCalls()
}

// A null issue body maps to "" on create and clears an existing description.
func TestGithubWebhookEdgeNullBodyClearsDescription(t *testing.T) {
	w := gweWH(t)
	w.fi.issues["iss9"] = &store.Issue{ID: "iss9", Title: "T", Description: "old text", StatusID: "sTodo"}
	w.link("iss9", 5, 1)
	assert.Equal(t, 200, w.send(whEvent{action: "edited", title: "T"}).Code)
	assert.Equal(t, "", w.fi.issues["iss9"].Description)
	assert.Equal(t, 1, w.fi.patches)
	w.noGitHubCalls()
}

func TestGithubWebhookEdgeWhitespaceTitle(t *testing.T) {
	t.Run("new issue is skipped and logged", func(t *testing.T) {
		w := gweWH(t)
		assert.Equal(t, 200, w.send(whEvent{action: "opened", title: " \t\n "}).Code)
		assert.Zero(t, w.fi.created)
		assert.Empty(t, w.fs.links)
		assert.Contains(t, w.gweLogs(), "empty title")
		assert.Zero(t, w.gwePublishes())
		w.noGitHubCalls()
	})
	t.Run("linked issue keeps its title, other fields still sync", func(t *testing.T) {
		w := gweWH(t)
		w.fi.issues["iss9"] = &store.Issue{ID: "iss9", Title: "Keep", StatusID: "sTodo"}
		w.link("iss9", 5, 1)
		d := "new desc"
		assert.Equal(t, 200, w.send(whEvent{action: "edited", title: "   ", body: &d}).Code)
		assert.Equal(t, "Keep", w.fi.issues["iss9"].Title)
		assert.Equal(t, "new desc", w.fi.issues["iss9"].Description)
		w.noGitHubCalls()
	})
}

func TestGithubWebhookEdgeStatusTransitions(t *testing.T) {
	cases := []struct {
		name, cur string
		e         whEvent
		want      string
	}{
		{"open started closed not_planned -> Canceled", "sProg", whEvent{action: "closed", state: "closed", reason: "not_planned", title: "T"}, "sCanc"},
		{"open backlog closed not_planned -> Canceled", "sBacklog", whEvent{action: "closed", state: "closed", reason: "not_planned", title: "T"}, "sCanc"},
		{"reopen Done -> Todo", "sDone", whEvent{action: "reopened", state: "open", reason: "reopened", title: "T"}, "sTodo"},
		{"closed completed while Canceled stays Canceled", "sCanc", whEvent{action: "closed", state: "closed", reason: "completed", title: "T"}, "sCanc"},
		{"closed not_planned while Canceled stays Canceled", "sCanc", whEvent{action: "closed", state: "closed", reason: "not_planned", title: "T"}, "sCanc"},
		{"edited open while In Progress stays", "sProg", whEvent{action: "edited", title: "T"}, "sProg"},
		{"unknown current status, open keeps it", "sGone", whEvent{action: "edited", title: "T"}, "sGone"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			w := gweWH(t)
			w.fi.issues["iss9"] = &store.Issue{ID: "iss9", Title: "T", StatusID: c.cur}
			w.link("iss9", 5, 1)
			assert.Equal(t, 200, w.send(c.e).Code)
			assert.Equal(t, c.want, w.fi.issues["iss9"].StatusID)
			w.noGitHubCalls()
		})
	}
	t.Run("project without a canceled status keeps the status on not_planned", func(t *testing.T) {
		w := gweWH(t)
		w.p.store.(*whProjects).statuses = []*store.Status{{ID: "sTodo", Category: "unstarted"}, {ID: "sDone", Category: "completed"}}
		w.fi.issues["iss9"] = &store.Issue{ID: "iss9", Title: "T", StatusID: "sTodo"}
		w.link("iss9", 5, 1)
		assert.Equal(t, 200, w.send(whEvent{action: "closed", state: "closed", reason: "not_planned", title: "T"}).Code)
		assert.Equal(t, "sTodo", w.fi.issues["iss9"].StatusID)
		w.noGitHubCalls()
	})
}

// "edited" with values equal to the Tracker issue patches nothing and
// publishes nothing, but still raises the watermark.
func TestGithubWebhookEdgeSameValuesNoPublish(t *testing.T) {
	w := gweWH(t)
	d := "desc"
	w.fi.issues["iss9"] = &store.Issue{ID: "iss9", Title: "Same", Description: "desc", StatusID: "sProg"}
	w.link("iss9", 5, 1)
	assert.Equal(t, 200, w.send(whEvent{action: "edited", title: "  Same  ", body: &d}).Code)
	assert.Zero(t, w.fi.patches)
	assert.Zero(t, w.gwePublishes())
	assert.EqualValues(t, 1767323045000, w.fs.links["iss9"].GHUpdatedAt)

	// a real change publishes exactly once
	d2 := "desc2"
	assert.Equal(t, 200, w.send(whEvent{action: "edited", title: "Same", body: &d2, updated: "2026-01-02T03:04:06Z"}).Code)
	assert.Equal(t, 1, w.fi.patches)
	assert.Equal(t, 1, w.gwePublishes())
	w.noGitHubCalls()
}

// Watermark boundaries: updated_at equal to gh_updated_at is ignored, one
// second later is applied, one second earlier is ignored.
func TestGithubWebhookEdgeWatermark(t *testing.T) {
	const wm = 1767323045000 // 2026-01-02T03:04:05Z
	for _, c := range []struct {
		name, updated string
		applied       bool
	}{
		{"equal", "2026-01-02T03:04:05Z", false},
		{"minus 1 s", "2026-01-02T03:04:04Z", false},
		{"plus 1 s", "2026-01-02T03:04:06Z", true},
		{"equal, other zone", "2026-01-02T08:34:05+05:30", false},
		{"plus 1 s, other zone", "2026-01-02T08:34:06+05:30", true},
	} {
		t.Run(c.name, func(t *testing.T) {
			w := gweWH(t)
			w.fi.issues["iss9"] = &store.Issue{ID: "iss9", Title: "old", StatusID: "sTodo"}
			w.link("iss9", 5, wm)
			assert.Equal(t, 200, w.send(whEvent{action: "edited", title: "new", updated: c.updated}).Code)
			if c.applied {
				assert.Equal(t, "new", w.fi.issues["iss9"].Title)
				assert.EqualValues(t, wm+1000, w.fs.links["iss9"].GHUpdatedAt)
				assert.Equal(t, 1, w.gwePublishes())
			} else {
				assert.Equal(t, "old", w.fi.issues["iss9"].Title)
				assert.EqualValues(t, wm, w.fs.links["iss9"].GHUpdatedAt)
				assert.Zero(t, w.gwePublishes())
			}
			w.noGitHubCalls()
		})
	}
}

// A link whose Tracker issue was soft-deleted is dropped; the event neither
// recreates the issue nor patches anything.
func TestGithubWebhookEdgeSoftDeletedIssue(t *testing.T) {
	w := gweWH(t)
	w.fi.issues["iss9"] = &store.Issue{ID: "iss9", Title: "T", StatusID: "sTodo"}
	w.link("iss9", 5, 1)
	require.NoError(t, w.fi.DeleteIssue(context.Background(), "iss9"))
	assert.Equal(t, 200, w.send(whEvent{action: "edited", title: "Back?"}).Code)
	assert.NotContains(t, w.fs.links, "iss9")
	assert.Zero(t, w.fi.created)
	assert.Zero(t, w.fi.patches)
	assert.Zero(t, w.gwePublishes())
	// the next event for that number links afresh (link-on-touch)
	assert.Equal(t, 200, w.send(whEvent{action: "edited", title: "Again", updated: "2026-01-02T03:04:06Z"}).Code)
	assert.Equal(t, 1, w.fi.created)
	w.noGitHubCalls()
}

// transferred unlinks but keeps the Tracker issue; a later event for the same
// number in this repo creates a new issue (no backfill of the old one).
func TestGithubWebhookEdgeTransferredKeepsIssue(t *testing.T) {
	w := gweWH(t)
	w.fi.issues["iss9"] = &store.Issue{ID: "iss9", Title: "Stay", StatusID: "sProg"}
	w.link("iss9", 5, 1)
	assert.Equal(t, 200, w.send(whEvent{action: "transferred", title: "Stay"}).Code)
	assert.NotContains(t, w.fs.links, "iss9")
	require.Contains(t, w.fi.issues, "iss9")
	assert.Equal(t, "Stay", w.fi.issues["iss9"].Title)
	assert.Equal(t, "sProg", w.fi.issues["iss9"].StatusID)
	assert.Empty(t, w.fi.deleted)
	assert.Zero(t, w.fi.patches)
	assert.Zero(t, w.gwePublishes())
	// transferred/deleted for an unknown number is a no-op
	assert.Equal(t, 200, w.send(whEvent{action: "deleted", title: "x", number: 42}).Code)
	w.noGitHubCalls()
}

// Disconnect removes the row; a webhook after that is 404 and changes nothing.
func TestGithubWebhookEdgeAfterDisconnect(t *testing.T) {
	w := gweWH(t)
	b := whEvent{action: "opened", title: "Late"}.json()
	require.Equal(t, 204, w.do(http.MethodDelete, "").Code)
	w.mu.Lock()
	w.calls = nil // the disconnect's deleteHook is the only outbound call
	w.mu.Unlock()
	rec := w.gwePost(b, whSign(b))
	assert.Equal(t, 404, rec.Code)
	assert.JSONEq(t, `{"error":"not found"}`, rec.Body.String())
	assert.Zero(t, w.fi.created)
	w.noGitHubCalls()
}

// gweFKStore refuses a link whose repo row is gone, like the FK from
// wb_github_issue_links.project_id to wb_github_repos.
type gweFKStore struct{ *fakeGithubStore }

func (f gweFKStore) CreateGithubLink(ctx context.Context, l *store.GithubLink) error {
	f.mu.Lock()
	_, ok := f.repos[l.ProjectID]
	f.mu.Unlock()
	if !ok {
		return store.ErrNotFound
	}
	return f.fakeGithubStore.CreateGithubLink(ctx, l)
}

// The repo row disappears while the event waits for the project lock (a
// disconnect holds it). The event still answers 200 (signature was valid) and
// leaves no live issue, no link and no publish behind.
func TestGithubWebhookEdgeRepoDeletedMidFlight(t *testing.T) {
	w := gweWH(t)
	w.p.github = gweFKStore{w.fs}
	b := whEvent{action: "opened", title: "Racing"}.json()
	unlock := w.p.ghLock(projID)
	var rec *httptest.ResponseRecorder
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		rec = w.gwePost(b, whSign(b))
	}()
	time.Sleep(100 * time.Millisecond) // the handler is now blocked in ghInbound
	w.fs.mu.Lock()
	delete(w.fs.repos, projID)
	w.fs.mu.Unlock()
	unlock()
	wg.Wait()
	assert.Equal(t, 200, rec.Code)
	assert.Empty(t, w.fs.links)
	assert.Empty(t, w.fi.issues, "the issue created before the link failed is rolled back")
	assert.Zero(t, w.gwePublishes())
	w.noGitHubCalls()
}

// Events for issue number 0, negative numbers or a missing issue are ignored.
func TestGithubWebhookEdgeBadNumbers(t *testing.T) {
	w := gweWH(t)
	for _, b := range []string{
		`{"action":"opened","issue":{"number":0,"title":"T","state":"open","updated_at":"2026-01-02T03:04:05Z"},"repository":{"full_name":"acme/widgets"}}`,
		`{"action":"opened","issue":{"number":-3,"title":"T","state":"open","updated_at":"2026-01-02T03:04:05Z"},"repository":{"full_name":"acme/widgets"}}`,
		`{"action":"opened","repository":{"full_name":"acme/widgets"}}`,
		`{"action":"opened","issue":{"number":5,"title":"T","state":"open","updated_at":"2026-01-02T03:04:05Z"}}`,
	} {
		assert.Equal(t, 200, w.gwePost(b, whSign(b)).Code)
	}
	assert.Zero(t, w.fi.created)
	w.noGitHubCalls()
}

// Decided behaviour: the event header is compared exactly; "Issues" is ignored.
func TestGithubWebhookEdgeEventHeaderCase(t *testing.T) {
	w := gweWH(t)
	b := whEvent{action: "opened", title: "T"}.json()
	assert.Equal(t, 200, w.post("Issues", whSign(b), b).Code)
	assert.Zero(t, w.fi.created)
	w.noGitHubCalls()
}

// A webhook for another project's id never touches this project's data: the
// signature is checked with that project's secret.
func TestGithubWebhookEdgeWrongProjectSecret(t *testing.T) {
	w := gweWH(t)
	sec, err := w.p.ghSeal(gaeProj2, "secret", []byte("other-secret"))
	require.NoError(t, err)
	w.fs.repos[gaeProj2] = &store.GithubRepo{ProjectID: gaeProj2, Owner: "acme", Repo: "other", SecretEnc: sec, HookID: 1, ConnectedBy: "u1"}
	b := whEvent{action: "opened", title: "T", repo: "acme/other"}.json()
	req := httptest.NewRequest(http.MethodPost, "/webhooks/github/"+gaeProj2, strings.NewReader(b))
	req.Header.Set("X-GitHub-Event", "issues")
	req.Header.Set("X-Hub-Signature-256", whSign(b)) // signed with projID's secret
	rec := httptest.NewRecorder()
	w.p.ServeHTTP(nil, rec, req)
	assert.Equal(t, 401, rec.Code)
	// a secret sealed for projID does not open under gaeProj2's AAD
	w.fs.repos[gaeProj2].SecretEnc = w.fs.repos[projID].SecretEnc
	rec = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/webhooks/github/"+gaeProj2, strings.NewReader(b))
	req.Header.Set("X-Hub-Signature-256", whSign(b))
	w.p.ServeHTTP(nil, rec, req)
	assert.Equal(t, 500, rec.Code)
	assert.Zero(t, w.fi.created)
	w.noGitHubCalls()
}
