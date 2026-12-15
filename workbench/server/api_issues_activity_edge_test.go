package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// Edge tests for H3.5: tracker activity and description refs recorded by the
// issue create/patch/delete handlers. All fakes are mutex-protected.

const (
	avA     = "assigneeaassigneeaassign1"
	avB     = "assigneebassigneebassign1"
	avCarol = "carolcarolcarolcarolcaro2"
	avTgt   = "targettargettargettarge02"
)

// avSeq is an ordered, shared log of side effects.
type avSeq struct {
	mu  sync.Mutex
	evs []string
}

func (s *avSeq) add(e string) { s.mu.Lock(); s.evs = append(s.evs, e); s.mu.Unlock() }
func (s *avSeq) list() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.evs...)
}

type avActivity struct {
	mu     sync.Mutex
	acts   []*store.Activity
	rcpts  [][]string
	items  func(a *store.Activity, rcpt []string) []*store.InboxItem
	err    error
	panics bool
	seq    *avSeq
}

func (f *avActivity) AddActivity(_ context.Context, a *store.Activity, rcpt []string) ([]*store.InboxItem, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.seq.add("act")
	if f.panics {
		panic("avActivity boom")
	}
	f.acts = append(f.acts, a)
	f.rcpts = append(f.rcpts, append([]string(nil), rcpt...))
	if f.err != nil {
		return nil, f.err
	}
	if f.items != nil {
		return f.items(a, rcpt), nil
	}
	// Like the real store: the actor is dropped.
	var out []*store.InboxItem
	for _, r := range rcpt {
		if r != a.ActorID {
			out = append(out, &store.InboxItem{ID: "i-" + r, UserID: r, Kind: "issue", ActorID: a.ActorID})
		}
	}
	return out, nil
}

func (f *avActivity) snapshot() ([]*store.Activity, [][]string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]*store.Activity(nil), f.acts...), append([][]string(nil), f.rcpts...)
}

// avIssues returns before from GetIssue. PatchIssue returns after when set,
// otherwise before with the patch applied and update_at bumped.
type avIssues struct {
	mu        sync.Mutex
	before    *store.Issue
	after     *store.Issue
	getErr    error
	patchErr  error
	deleteErr error
}

func (f *avIssues) CreateIssue(_ context.Context, i *store.Issue) error {
	i.ID = issueID
	return nil
}
func (f *avIssues) GetIssue(context.Context, string) (*store.Issue, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.before == nil {
		return nil, f.getErr
	}
	c := *f.before
	return &c, f.getErr
}
func (f *avIssues) GetIssueByKey(context.Context, string, string) (*store.Issue, error) {
	return nil, store.ErrNotFound
}
func (f *avIssues) ListIssues(context.Context, string, store.IssueFilter) ([]*store.Issue, error) {
	return nil, nil
}
func (f *avIssues) PatchIssue(_ context.Context, _ string, p store.IssuePatch) (*store.Issue, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.patchErr != nil {
		return nil, f.patchErr
	}
	if f.after != nil {
		c := *f.after
		return &c, nil
	}
	c := *f.before
	if p.Title != nil {
		c.Title = *p.Title
	}
	if p.Description != nil {
		c.Description = *p.Description
	}
	if p.StatusID != nil {
		c.StatusID = *p.StatusID
	}
	if p.AssigneeID != nil {
		c.AssigneeID = *p.AssigneeID
	}
	if p.Priority != nil {
		c.Priority = *p.Priority
	}
	c.UpdateAt++
	return &c, nil
}
func (f *avIssues) DeleteIssue(context.Context, string) error { return f.deleteErr }

// avRefs resolves keys only within the team they were registered for.
type avRefs struct {
	mu          sync.Mutex
	byTeam      map[string]map[string]string
	resolveTeam []string
	resolveKeys [][]string
	replaced    []replaceCall
	deleted     []string
	deleteErr   error
	seq         *avSeq
}

func (f *avRefs) ResolveIssueKeys(_ context.Context, team string, keys []string) (map[string]string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.resolveTeam = append(f.resolveTeam, team)
	f.resolveKeys = append(f.resolveKeys, append([]string(nil), keys...))
	out := map[string]string{}
	for _, k := range keys {
		if id, ok := f.byTeam[team][k]; ok {
			out[k] = id
		}
	}
	return out, nil
}
func (f *avRefs) ReplaceRefs(_ context.Context, kind, src, team, ch string, ids []string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.seq.add("refs")
	f.replaced = append(f.replaced, replaceCall{kind, src, team, ch, ids})
	return nil
}
func (f *avRefs) DeleteRefsBySource(_ context.Context, _, id string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.deleted = append(f.deleted, id)
	return f.deleteErr
}

type avPub struct {
	event   string
	userID  string
	teamID  string
	payload map[string]any
}

type avEnv struct {
	p   *Plugin
	api interface {
		On(string, ...any) *mock.Call
	}
	iss  *avIssues
	act  *avActivity
	refs *avRefs
	seq  *avSeq

	mu   sync.Mutex
	pubs []avPub
	logs int
}

func (e *avEnv) inbox() []avPub {
	e.mu.Lock()
	defer e.mu.Unlock()
	var out []avPub
	for _, p := range e.pubs {
		if p.event == "inbox_item" {
			out = append(out, p)
		}
	}
	return out
}

func (e *avEnv) inboxUsers() []string {
	var out []string
	for _, p := range e.inbox() {
		out = append(out, p.userID)
	}
	return out
}

func (e *avEnv) logCount() int { e.mu.Lock(); defer e.mu.Unlock(); return e.logs }

// newAvEnv wires a plugin whose members are users; before is the stored issue.
func newAvEnv(t *testing.T, before, after *store.Issue, users ...string) *avEnv {
	t.Helper()
	p, api := apiPlugin(t)
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	seq := &avSeq{}
	e := &avEnv{p: p, api: api, seq: seq,
		iss:  &avIssues{before: before, after: after},
		act:  &avActivity{seq: seq},
		refs: &avRefs{byTeam: map[string]map[string]string{}, seq: seq},
	}
	p.issues, p.activity, p.refs = e.iss, e.act, e.refs
	if len(users) == 0 {
		users = []string{"u1"}
	}
	for _, u := range users {
		api.On("HasPermissionToTeam", u, teamID, model.PermissionViewTeam).Return(true).Maybe()
	}
	for n := 1; n <= 7; n++ {
		args := make([]any, n)
		for i := range args {
			args[i] = mock.Anything
		}
		api.On("LogError", args...).Run(func(mock.Arguments) { e.mu.Lock(); e.logs++; e.mu.Unlock() }).Return().Maybe()
	}
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		b := a.Get(2).(*model.WebsocketBroadcast)
		e.mu.Lock()
		e.pubs = append(e.pubs, avPub{a.String(0), b.UserId, b.TeamId, a.Get(1).(map[string]any)})
		e.mu.Unlock()
		seq.add("pub:" + a.String(0))
	}).Return().Maybe()
	return e
}

func avIssue() *store.Issue {
	return &store.Issue{ID: issueID, ProjectID: projID, Title: "T", Description: "D", StatusID: "s1", Priority: 1, UpdateAt: 1}
}

func avChanges(t *testing.T, a *store.Activity) map[string]any {
	t.Helper()
	var m map[string]any
	require.NoError(t, json.Unmarshal(a.Changes, &m))
	return m
}

func avOnlyAct(t *testing.T, e *avEnv) (*store.Activity, []string) {
	t.Helper()
	acts, rcpts := e.act.snapshot()
	require.Len(t, acts, 1)
	return acts[0], rcpts[0]
}

// --- diff values ------------------------------------------------------------

func TestAvSameTitleNotInDiff(t *testing.T) {
	e := newAvEnv(t, avIssue(), nil)
	w := projReq(e.p, "PATCH", issuePath, "u1", `{"title":"T","status_id":"s2"}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	a, _ := avOnlyAct(t, e)
	assert.Equal(t, map[string]any{"status_id": map[string]any{"from": "s1", "to": "s2"}}, avChanges(t, a))
	assert.Empty(t, e.refs.replaced, "status-only change does not touch refs")
}

func TestAvDescriptionEmptyBoundariesAreTrue(t *testing.T) {
	for name, c := range map[string][2]string{"empty to x": {"", "x"}, "x to empty": {"x", ""}} {
		t.Run(name, func(t *testing.T) {
			before := avIssue()
			before.Description = c[0]
			e := newAvEnv(t, before, nil)
			body, _ := json.Marshal(map[string]string{"description": c[1]})
			require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", string(body)).Code)
			a, _ := avOnlyAct(t, e)
			assert.Equal(t, map[string]any{"description": true}, avChanges(t, a))
			require.Len(t, e.refs.replaced, 1, "description change re-syncs refs")
			assert.Empty(t, e.refs.replaced[0].ids)
		})
	}
}

func TestAvDescriptionSecretNeverInChanges(t *testing.T) {
	before := avIssue()
	before.Description = "password=hunter2"
	e := newAvEnv(t, before, nil, "u1")
	e.act.items = func(a *store.Activity, _ []string) []*store.InboxItem {
		return []*store.InboxItem{{ID: "i1", UserID: avA, Kind: "issue", Changes: a.Changes}}
	}
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"description":"password=hunter3"}`).Code)
	a, _ := avOnlyAct(t, e)
	assert.NotContains(t, string(a.Changes), "hunter")
	assert.JSONEq(t, `{"description":true}`, string(a.Changes))
	for _, p := range e.inbox() {
		b, _ := json.Marshal(p.payload)
		assert.NotContains(t, string(b), "hunter", "inbox payload carries no description text")
	}
}

// The real issue store rejects NUL and invalid UTF-8 titles (validText), so
// these values cannot reach recordActivity in production. If they did:
// NUL is encoded as \u0000, which store.validChanges rejects (activity lost,
// logged); invalid UTF-8 is silently replaced by U+FFFD by encoding/json.
func TestAvTitleNulAndInvalidUTF8(t *testing.T) {
	t.Run("nul", func(t *testing.T) {
		after := avIssue()
		after.Title, after.UpdateAt = "a\x00b", 2
		e := newAvEnv(t, avIssue(), after)
		require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{}`).Code)
		a, _ := avOnlyAct(t, e)
		assert.Contains(t, string(a.Changes), `\u0000`, "NUL reaches the store escaped; validChanges would reject it")
		assert.Equal(t, "a\x00b", avChanges(t, a)["title"].(map[string]any)["to"])
	})
	t.Run("invalid utf8", func(t *testing.T) {
		after := avIssue()
		after.Title, after.UpdateAt = "bad\xff", 2
		e := newAvEnv(t, avIssue(), after)
		require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{}`).Code)
		a, _ := avOnlyAct(t, e)
		assert.Equal(t, "bad�", avChanges(t, a)["title"].(map[string]any)["to"], "encoding/json coerces invalid UTF-8")
	})
	t.Run("store rejection is logged and response unchanged", func(t *testing.T) {
		after := avIssue()
		after.Title, after.UpdateAt = "a\x00b", 2
		e := newAvEnv(t, avIssue(), after)
		e.act.err = fmt.Errorf("%w: changes: must not contain NUL or invalid UTF-8", store.ErrInvalid)
		w := projReq(e.p, "PATCH", issuePath, "u1", `{}`)
		assert.Equal(t, 200, w.Code)
		assert.NotContains(t, w.Body.String(), "NUL")
		assert.Equal(t, 1, e.logCount())
		assert.Empty(t, e.inbox())
	})
}

func TestAvPriorityBoundaries(t *testing.T) {
	for _, c := range [][2]int{{0, 4}, {4, 0}, {0, 1}} {
		t.Run(fmt.Sprintf("%d to %d", c[0], c[1]), func(t *testing.T) {
			before := avIssue()
			before.Priority = c[0]
			e := newAvEnv(t, before, nil)
			require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", fmt.Sprintf(`{"priority":%d}`, c[1])).Code)
			a, _ := avOnlyAct(t, e)
			assert.Equal(t, map[string]any{"priority": map[string]any{"from": float64(c[0]), "to": float64(c[1])}}, avChanges(t, a))
		})
	}
}

func TestAvAssigneeEmptySides(t *testing.T) {
	t.Run("empty to user", func(t *testing.T) {
		e := newAvEnv(t, avIssue(), nil)
		require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"assignee_id":"`+avA+`"}`).Code)
		a, rcpt := avOnlyAct(t, e)
		assert.Equal(t, map[string]any{"assignee_id": map[string]any{"from": "", "to": avA}}, avChanges(t, a))
		assert.Equal(t, []string{avA}, rcpt, "empty previous assignee dropped")
		assert.Equal(t, []string{avA}, e.inboxUsers())
	})
	t.Run("user to empty", func(t *testing.T) {
		before := avIssue()
		before.AssigneeID = avA
		e := newAvEnv(t, before, nil)
		require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"assignee_id":""}`).Code)
		a, rcpt := avOnlyAct(t, e)
		assert.Equal(t, map[string]any{"assignee_id": map[string]any{"from": avA, "to": ""}}, avChanges(t, a))
		assert.Equal(t, []string{avA}, rcpt, "previous assignee notified of unassignment")
		assert.Equal(t, []string{avA}, e.inboxUsers())
	})
}

func TestAvStatusFromOtherProjectRejected(t *testing.T) {
	e := newAvEnv(t, avIssue(), nil)
	e.iss.patchErr = fmt.Errorf("%w: status belongs to another project", store.ErrInvalid)
	w := projReq(e.p, "PATCH", issuePath, "u1", `{"status_id":"foreignstatus"}`)
	assert.Equal(t, 400, w.Code)
	acts, _ := e.act.snapshot()
	assert.Empty(t, acts)
	assert.Empty(t, e.pubs)
	assert.Empty(t, e.refs.replaced)
}

// --- recipients ---------------------------------------------------------------

func TestAvActorAssignsSelf(t *testing.T) {
	e := newAvEnv(t, avIssue(), nil)
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"assignee_id":"u1"}`).Code)
	_, rcpt := avOnlyAct(t, e)
	assert.Equal(t, []string{"u1"}, rcpt, "handler passes the actor; the store drops it")
	assert.Empty(t, e.inbox(), "nothing published for the actor")
}

func TestAvAssigneeToActorNotifiesOnlyPrevious(t *testing.T) {
	before := avIssue()
	before.AssigneeID = avA
	e := newAvEnv(t, before, nil)
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"assignee_id":"u1"}`).Code)
	_, rcpt := avOnlyAct(t, e)
	assert.Equal(t, []string{"u1", avA}, rcpt)
	assert.Equal(t, []string{avA}, e.inboxUsers())
}

func TestAvDeleteUnassignedNoRecipients(t *testing.T) {
	e := newAvEnv(t, avIssue(), nil)
	require.Equal(t, 204, projReq(e.p, "DELETE", issuePath, "u1", "").Code)
	a, rcpt := avOnlyAct(t, e)
	assert.Equal(t, "deleted", a.Kind)
	assert.JSONEq(t, `{}`, string(a.Changes))
	assert.Empty(t, rcpt)
	assert.Empty(t, e.inbox())
}

func TestAvOnlyReturnedItemsPublished(t *testing.T) {
	before := avIssue()
	before.AssigneeID = avA
	e := newAvEnv(t, before, nil)
	e.act.items = func(*store.Activity, []string) []*store.InboxItem {
		return []*store.InboxItem{{ID: "ic", UserID: avCarol, Kind: "issue"}}
	}
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"priority":3}`).Code)
	_, rcpt := avOnlyAct(t, e)
	assert.Equal(t, []string{avA}, rcpt)
	pubs := e.inbox()
	require.Len(t, pubs, 1)
	assert.Equal(t, avCarol, pubs[0].userID)
	assert.Empty(t, pubs[0].teamID, "inbox events are user-scoped")
	item, ok := pubs[0].payload["item"].(map[string]any)
	require.True(t, ok, "payload has an item object: %v", pubs[0].payload)
	assert.Equal(t, "ic", item["id"])
	assert.Equal(t, avCarol, item["user_id"])
}

func TestAvReturnedItemWithoutUserNotBroadcast(t *testing.T) {
	e := newAvEnv(t, avIssue(), nil)
	e.act.items = func(*store.Activity, []string) []*store.InboxItem {
		return []*store.InboxItem{{ID: "ix", UserID: ""}}
	}
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"priority":3}`).Code)
	assert.Empty(t, e.inbox(), "an empty user id must not broadcast server-wide")
	assert.Equal(t, 1, e.logCount())
}

func TestAvCreateRecipientsDedupedAndEmptyDropped(t *testing.T) {
	e := newAvEnv(t, nil, nil)
	require.Equal(t, 201, projReq(e.p, "POST", projIssues, "u1", `{"title":"T","status_id":"s1"}`).Code)
	a, rcpt := avOnlyAct(t, e)
	assert.Equal(t, "created", a.Kind)
	assert.JSONEq(t, `{}`, string(a.Changes))
	assert.Empty(t, rcpt, "unassigned create has no recipients")
	require.Len(t, e.refs.replaced, 1, "create always syncs refs, even with no keys")
	assert.Empty(t, e.refs.replaced[0].ids)
	assert.Empty(t, e.refs.resolveKeys, "no keys, no resolve call")
}

// --- refs -------------------------------------------------------------------------

func TestAvOtherTeamKeyNotResolved(t *testing.T) {
	e := newAvEnv(t, nil, nil)
	e.refs.byTeam = map[string]map[string]string{
		teamID:   {"TSK-5": avTgt},
		"other1": {"OTH-9": "foreignissueforeignissue1"},
	}
	require.Equal(t, 201, projReq(e.p, "POST", projIssues, "u1", `{"title":"see OTH-9 and TSK-5","status_id":"s1"}`).Code)
	require.Equal(t, []string{teamID}, e.refs.resolveTeam, "resolution scoped to the project's team")
	require.Len(t, e.refs.replaced, 1)
	assert.Equal(t, replaceCall{"issue", issueID, teamID, "", []string{avTgt}}, e.refs.replaced[0])
}

func TestAvSelfKeyDropped(t *testing.T) {
	before := avIssue()
	e := newAvEnv(t, before, nil)
	e.refs.byTeam[teamID] = map[string]string{"TSK-1": issueID}
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"title":"TSK-1 refers to TSK-1"}`).Code)
	require.Len(t, e.refs.replaced, 1)
	assert.Empty(t, e.refs.replaced[0].ids, "self reference dropped, ReplaceRefs still called")
}

func TestAvKeysCappedAt50(t *testing.T) {
	e := newAvEnv(t, avIssue(), nil)
	var keys []string
	m := map[string]string{}
	for i := 1; i <= 60; i++ {
		k := fmt.Sprintf("AB-%d", i)
		keys = append(keys, k)
		m[k] = fmt.Sprintf("id%024d", i)
	}
	e.refs.byTeam[teamID] = m
	body, _ := json.Marshal(map[string]string{"description": strings.Join(keys, " ")})
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", string(body)).Code)
	require.Len(t, e.refs.resolveKeys, 1)
	assert.Len(t, e.refs.resolveKeys[0], 50)
	assert.Equal(t, "AB-50", e.refs.resolveKeys[0][49], "first-seen order kept")
	require.Len(t, e.refs.replaced, 1)
	assert.Len(t, e.refs.replaced[0].ids, 50)
}

func TestAvKeysInCodeIgnored(t *testing.T) {
	e := newAvEnv(t, avIssue(), nil)
	e.refs.byTeam[teamID] = map[string]string{"TSK-7": "a", "TSK-8": "b", "TSK-9": avTgt}
	desc := "```\nTSK-7\n```\nand `TSK-8` but TSK-9"
	body, _ := json.Marshal(map[string]string{"description": desc})
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", string(body)).Code)
	require.Len(t, e.refs.resolveKeys, 1)
	assert.Equal(t, []string{"TSK-9"}, e.refs.resolveKeys[0])
	assert.Equal(t, []string{avTgt}, e.refs.replaced[0].ids)
}

func TestAvTitleAndDescriptionJoinedByNewline(t *testing.T) {
	// "TSK" at the end of the title and "-5" at the start of the description
	// must not merge into a key across the join.
	e := newAvEnv(t, nil, nil)
	e.refs.byTeam[teamID] = map[string]string{"TSK-5": avTgt}
	require.Equal(t, 201, projReq(e.p, "POST", projIssues, "u1", `{"title":"TSK","description":"-5","status_id":"s1"}`).Code)
	require.Len(t, e.refs.replaced, 1)
	assert.Empty(t, e.refs.replaced[0].ids)
}

// --- failure and ordering ------------------------------------------------------

func TestAvFailedPatchRecordsNothing(t *testing.T) {
	cases := map[string]struct {
		code  int
		setup func(e *avEnv)
	}{
		"404 get":   {404, func(e *avEnv) { e.iss.getErr = store.ErrNotFound }},
		"404 patch": {404, func(e *avEnv) { e.iss.patchErr = store.ErrNotFound }},
		"400":       {400, func(e *avEnv) { e.iss.patchErr = store.ErrInvalid }},
		"500":       {500, func(e *avEnv) { e.iss.patchErr = errors.New("pq: down") }},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			e := newAvEnv(t, avIssue(), nil)
			c.setup(e)
			assert.Equal(t, c.code, projReq(e.p, "PATCH", issuePath, "u1", `{"title":"X TSK-5"}`).Code)
			acts, _ := e.act.snapshot()
			assert.Empty(t, acts)
			assert.Empty(t, e.pubs)
			assert.Empty(t, e.refs.replaced)
		})
	}
	t.Run("403 non-member", func(t *testing.T) {
		e := newAvEnv(t, avIssue(), nil, "u1")
		e.api.On("HasPermissionToTeam", "u9", teamID, model.PermissionViewTeam).Return(false)
		assert.Equal(t, 403, projReq(e.p, "PATCH", issuePath, "u9", `{"title":"X"}`).Code)
		assert.Equal(t, 403, projReq(e.p, "DELETE", issuePath, "u9", "").Code)
		acts, _ := e.act.snapshot()
		assert.Empty(t, acts)
		assert.Empty(t, e.pubs)
		assert.Empty(t, e.refs.replaced)
		assert.Empty(t, e.refs.deleted)
	})
	t.Run("failed delete", func(t *testing.T) {
		e := newAvEnv(t, avIssue(), nil)
		e.iss.deleteErr = store.ErrNotFound
		assert.Equal(t, 404, projReq(e.p, "DELETE", issuePath, "u1", "").Code)
		acts, _ := e.act.snapshot()
		assert.Empty(t, acts)
		assert.Empty(t, e.refs.deleted)
	})
}

func TestAvConcurrentPatchesEachRecordOwnDiff(t *testing.T) {
	e := newAvEnv(t, avIssue(), nil, "u1", "u2")
	const n = 20
	var wg sync.WaitGroup
	codes := make(chan int, 2*n)
	for i := 0; i < n; i++ {
		wg.Add(2)
		go func() {
			defer wg.Done()
			codes <- projReq(e.p, "PATCH", issuePath, "u1", `{"title":"T by u1"}`).Code
		}()
		go func() {
			defer wg.Done()
			codes <- projReq(e.p, "PATCH", issuePath, "u2", `{"priority":3}`).Code
		}()
	}
	wg.Wait()
	close(codes)
	for c := range codes {
		require.Equal(t, 200, c)
	}
	acts, _ := e.act.snapshot()
	require.Len(t, acts, 2*n)
	per := map[string]int{}
	for _, a := range acts {
		per[a.ActorID]++
		switch a.ActorID {
		case "u1":
			assert.Equal(t, map[string]any{"title": map[string]any{"from": "T", "to": "T by u1"}}, avChanges(t, a))
		case "u2":
			assert.Equal(t, map[string]any{"priority": map[string]any{"from": float64(1), "to": float64(3)}}, avChanges(t, a))
		default:
			t.Fatalf("unexpected actor %q", a.ActorID)
		}
	}
	assert.Equal(t, map[string]int{"u1": n, "u2": n}, per)
	e.refs.mu.Lock()
	assert.Len(t, e.refs.replaced, n, "only title patches sync refs")
	e.refs.mu.Unlock()
}

func TestAvActivityAfterIssueEvent(t *testing.T) {
	before := avIssue()
	before.AssigneeID = avA
	e := newAvEnv(t, before, nil)
	require.Equal(t, 200, projReq(e.p, "PATCH", issuePath, "u1", `{"title":"New"}`).Code)
	assert.Equal(t, []string{"pub:issue_updated", "act", "pub:inbox_item", "refs"}, e.seq.list())

	e = newAvEnv(t, before, nil)
	require.Equal(t, 204, projReq(e.p, "DELETE", issuePath, "u1", "").Code)
	assert.Equal(t, []string{"pub:issue_deleted", "act", "pub:inbox_item"}, e.seq.list())
}

func TestAvDeleteRefsFailureStill204(t *testing.T) {
	before := avIssue()
	before.AssigneeID = avA
	e := newAvEnv(t, before, nil)
	e.refs.deleteErr = errors.New("pq: secret path /var/x")
	w := projReq(e.p, "DELETE", issuePath, "u1", "")
	assert.Equal(t, 204, w.Code)
	assert.Empty(t, w.Body.String())
	assert.Equal(t, []string{issueID}, e.refs.deleted)
	assert.Equal(t, 1, e.logCount())
	a, rcpt := avOnlyAct(t, e)
	assert.Equal(t, "deleted", a.Kind)
	assert.Equal(t, []string{avA}, rcpt)
}

// A panic in the activity store is recovered and logged; the handler still
// writes its normal response.
func TestAvActivityPanicRecovered(t *testing.T) {
	e := newAvEnv(t, avIssue(), nil)
	e.act.panics = true
	var w *httptest.ResponseRecorder
	require.NotPanics(t, func() { w = projReq(e.p, "PATCH", issuePath, "u1", `{"title":"New"}`) })
	assert.Equal(t, 200, w.Code)
	assert.Equal(t, 1, e.logCount())
	assert.Equal(t, []string{"pub:issue_updated", "act", "refs"}, e.seq.list(), "refs sync still runs after the recovered panic")
}

// --- response shape -------------------------------------------------------------

func TestAvPatchResponseIdenticalWithoutActivityStore(t *testing.T) {
	before := avIssue()
	before.AssigneeID = avA
	body := `{"title":"New TSK-5","priority":0,"assignee_id":"` + avB + `"}`
	with := newAvEnv(t, before, nil)
	with.refs.byTeam[teamID] = map[string]string{"TSK-5": avTgt}
	without := newAvEnv(t, before, nil)
	without.p.activity = nil
	w1 := projReq(with.p, "PATCH", issuePath, "u1", body)
	w2 := projReq(without.p, "PATCH", issuePath, "u1", body)
	require.Equal(t, 200, w1.Code)
	require.Equal(t, 200, w2.Code)
	assert.True(t, bytes.Equal(w1.Body.Bytes(), w2.Body.Bytes()), "with:\n%s\nwithout:\n%s", w1.Body, w2.Body)
	acts, _ := with.act.snapshot()
	assert.Len(t, acts, 1)
	assert.Empty(t, without.inbox())

	// and with the activity store failing
	failing := newAvEnv(t, before, nil)
	failing.act.err = errors.New("pq: boom")
	w3 := projReq(failing.p, "PATCH", issuePath, "u1", body)
	assert.True(t, bytes.Equal(w1.Body.Bytes(), w3.Body.Bytes()))
}
