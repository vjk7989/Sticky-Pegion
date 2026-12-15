package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// Edge tests for H5.7: doc issue refs to wb_refs and doc/comment mentions to
// the inbox. The fakes here are stateful and thread-safe; helpers are dn*.

var dnTeam2 = "teamtwoaaaaaaaaaaaaaaaaaaa"

// ---- doc store fake -------------------------------------------------------

// dnDocs is a stateful docStore: one doc (docIDc) whose version and ref_text
// move like the real store's (base_version enforced, JSON-equal content is a
// no-op, oldRef is the ref_text before the save).
type dnDocs struct {
	mu         sync.Mutex
	getTeam    string // team GetDoc reports (used for the access check)
	storeTeam  string // team the store stamps on the doc it returns from a save
	title      string
	createdBy  string
	content    json.RawMessage
	ref        string
	version    int64
	updateAt   int64
	patchErr   error
	patchCalls int
}

func dnNewDocs() *dnDocs {
	return &dnDocs{getTeam: teamID, storeTeam: teamID, title: "Roadmap", createdBy: "alice-id",
		content: json.RawMessage(`{"type":"doc","content":[]}`), version: 3, updateAt: 5}
}

// seed sets the stored body (and its ref_text) without going through a patch.
func (f *dnDocs) seed(t *testing.T, content json.RawMessage) {
	t.Helper()
	dt, err := store.ExtractDoc(content)
	require.NoError(t, err)
	f.mu.Lock()
	defer f.mu.Unlock()
	f.content, f.ref = content, dt.RefText
}

func (f *dnDocs) snapshot(team string) *store.Doc {
	return &store.Doc{DocMeta: store.DocMeta{ID: docIDc, TeamspaceID: tsID, TeamID: team, Title: f.title,
		CreatedBy: f.createdBy, Version: f.version, UpdateAt: f.updateAt}, Content: f.content}
}

func (f *dnDocs) ListTeamDocs(context.Context, string, string) (*store.DocNav, error) {
	return &store.DocNav{}, nil
}
func (f *dnDocs) CreateTeamspace(context.Context, *store.Teamspace) error { return nil }
func (f *dnDocs) GetTeamspace(context.Context, string) (*store.Teamspace, error) {
	return &store.Teamspace{ID: tsID, TeamID: teamID, Name: "General"}, nil
}
func (f *dnDocs) PatchTeamspace(context.Context, string, store.TeamspacePatch) (*store.Teamspace, bool, error) {
	return nil, false, errors.New("unused")
}
func (f *dnDocs) DeleteTeamspace(context.Context, string) error { return nil }
func (f *dnDocs) CreateDoc(_ context.Context, d *store.Doc) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(d.Content) == 0 {
		d.Content = json.RawMessage(`{"type":"doc","content":[]}`)
	}
	dt, err := store.ExtractDoc(d.Content)
	if err != nil {
		return err
	}
	d.ID, d.TeamID, d.Version, d.UpdateAt = docIDc, f.storeTeam, 1, 1
	f.content, f.ref, f.title = d.Content, dt.RefText, d.Title
	return nil
}
func (f *dnDocs) GetDoc(context.Context, string) (*store.Doc, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.snapshot(f.getTeam), nil
}
func (f *dnDocs) PatchDoc(_ context.Context, id, _ string, p store.DocPatch) (*store.Doc, string, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.patchCalls++
	if f.patchErr != nil {
		return nil, "", false, f.patchErr
	}
	if p.Title != nil || p.Content != nil {
		if p.BaseVersion == nil {
			return nil, "", false, fmt.Errorf("%w: base_version is required", store.ErrInvalid)
		}
		if *p.BaseVersion != f.version {
			return nil, "", false, fmt.Errorf("%w: doc changed", store.ErrConflict)
		}
	}
	old := f.ref
	changedBody, changedMeta := false, false
	if p.Title != nil && *p.Title != f.title {
		f.title, changedBody = *p.Title, true
	}
	if p.Content != nil {
		dt, err := store.ExtractDoc(*p.Content)
		if err != nil {
			return nil, "", false, err
		}
		if !dnJSONEqual(f.content, *p.Content) {
			f.content, f.ref, changedBody = append(json.RawMessage(nil), *p.Content...), dt.RefText, true
		}
	}
	if p.IsTemplate != nil || p.ParentID != nil || p.SortOrder != nil {
		changedMeta = true
	}
	if changedBody {
		f.version++
	}
	if changedBody || changedMeta {
		f.updateAt++
	}
	return f.snapshot(f.storeTeam), old, changedBody || changedMeta, nil
}
func (f *dnDocs) DeleteDoc(_ context.Context, id string) ([]string, error) { return []string{id}, nil }

func dnJSONEqual(a, b json.RawMessage) bool {
	var x, y any
	if json.Unmarshal(a, &x) != nil || json.Unmarshal(b, &y) != nil {
		return false
	}
	return reflect.DeepEqual(x, y)
}

// ---- comment store fake ---------------------------------------------------

// dnExtras serves one comment whose stored message and author are configurable.
type dnExtras struct {
	*fakeExtras
	mu         sync.Mutex
	stored     string
	owner      string
	updateAt   int64
	patchCalls int
}

func (f *dnExtras) GetComment(context.Context, string) (*store.DocComment, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return &store.DocComment{ID: cmtID, DocID: docIDc, UserID: f.owner, Message: f.stored, UpdateAt: f.updateAt}, nil
}
func (f *dnExtras) PatchComment(_ context.Context, id, msg string) (*store.DocComment, string, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.patchCalls++
	prev, changed := f.stored, msg != f.stored
	if changed {
		f.stored, f.updateAt = msg, f.updateAt+1
	}
	return &store.DocComment{ID: id, DocID: docIDc, UserID: f.owner, Message: f.stored, UpdateAt: f.updateAt}, prev, changed, nil
}

// ---- refs and inbox fakes -------------------------------------------------

type dnRefs struct {
	mu       sync.Mutex
	resolved map[string]string
	resolves []resolveCall
	replaced []replaceCall
	panicMsg string
}

func (f *dnRefs) ResolveIssueKeys(_ context.Context, team string, keys []string) (map[string]string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.panicMsg != "" {
		panic(f.panicMsg)
	}
	f.resolves = append(f.resolves, resolveCall{team, append([]string(nil), keys...)})
	out := map[string]string{}
	for _, k := range keys {
		if id, ok := f.resolved[k]; ok {
			out[k] = id
		}
	}
	return out, nil
}
func (f *dnRefs) ReplaceRefs(_ context.Context, kind, src, team, ch string, ids []string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.replaced = append(f.replaced, replaceCall{kind, src, team, ch, append([]string(nil), ids...)})
	return nil
}
func (f *dnRefs) DeleteRefsBySource(context.Context, string, string) error { return nil }

type dnInbox struct {
	mu       sync.Mutex
	calls    int
	items    []*store.InboxItem
	err      error
	panicMsg string
	keep     func(*store.InboxItem) bool // which items the store "inserts"; nil = all
}

func (f *dnInbox) AddDocItems(_ context.Context, items []*store.InboxItem) ([]*store.InboxItem, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	if f.panicMsg != "" {
		panic(f.panicMsg)
	}
	if f.err != nil {
		return nil, f.err
	}
	f.items = append(f.items, items...)
	var out []*store.InboxItem
	for i, it := range items {
		if f.keep != nil && !f.keep(it) {
			continue
		}
		it.ID = fmt.Sprintf("item%d", i)
		out = append(out, it)
	}
	return out, nil
}

// ---- environment ----------------------------------------------------------

type dnEvent struct {
	event, user, team string
	payload           map[string]any
}

type dnPermCheck struct{ user, team string }

type dnEnv struct {
	p      *Plugin
	api    *plugintest.API
	docs   *dnDocs
	extras *dnExtras
	refs   *dnRefs
	inbox  *dnInbox

	mu          sync.Mutex
	users       map[string]*model.User
	noView      map[string]bool // user ids without view-team permission
	lookups     [][]string
	lookupErr   *model.AppError
	lookupPanic string
	permChecks  []dnPermCheck
	events      []dnEvent
	logs        []string
}

func dnUsers() map[string]*model.User {
	us := map[string]*model.User{
		"alice": {Id: "alice-id", Username: "alice"},
		"bob":   {Id: "bob-id", Username: "bob"},
		"frank": {Id: "frank-id", Username: "frank"}, // in the team, no view permission
		"dave":  {Id: "dave-id", Username: "dave", IsBot: true},
		"eve":   {Id: "eve-id", Username: "eve", DeleteAt: 5},
		"me":    {Id: "u1", Username: "me"}, // the actor
	}
	for i := 1; i <= 25; i++ {
		n := fmt.Sprintf("n%02d", i)
		us[n] = &model.User{Id: n + "-id", Username: n}
	}
	return us
}

func dnSetup(t *testing.T) *dnEnv {
	t.Helper()
	p, api := apiPlugin(t)
	e := &dnEnv{p: p, api: api, docs: dnNewDocs(), refs: &dnRefs{resolved: map[string]string{}}, inbox: &dnInbox{},
		users: dnUsers(), noView: map[string]bool{"frank-id": true}}
	e.extras = &dnExtras{fakeExtras: &fakeExtras{}, stored: "old", owner: "u1", updateAt: 5}
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	p.docs, p.docExtras, p.refs, p.docInbox = e.docs, e.extras, e.refs, e.inbox

	api.On("HasPermissionToTeam", mock.Anything, mock.Anything, mock.Anything).Return(func(u, team string, perm *model.Permission) bool {
		e.mu.Lock()
		defer e.mu.Unlock()
		if u != "u1" {
			e.permChecks = append(e.permChecks, dnPermCheck{u, team})
		}
		return perm.Id == model.PermissionViewTeam.Id && !e.noView[u] && (team == teamID || team == dnTeam2)
	}).Maybe()
	api.On("GetUsersByUsernames", mock.Anything).Return(func(names []string) ([]*model.User, *model.AppError) {
		e.mu.Lock()
		e.lookups = append(e.lookups, append([]string(nil), names...))
		lerr, lpanic := e.lookupErr, e.lookupPanic
		e.mu.Unlock()
		if lpanic != "" {
			panic(lpanic)
		}
		if lerr != nil {
			return nil, lerr
		}
		var out []*model.User
		for _, n := range names {
			if u, ok := e.users[n]; ok {
				out = append(out, u)
			}
		}
		return out, nil
	}).Maybe()
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		b := a.Get(2).(*model.WebsocketBroadcast)
		pl, _ := a.Get(1).(map[string]any)
		e.mu.Lock()
		e.events = append(e.events, dnEvent{a.String(0), b.UserId, b.TeamId, pl})
		e.mu.Unlock()
	}).Return().Maybe()
	logArgs := []any{mock.Anything}
	for n := 1; n <= 9; n += 2 {
		api.On("LogError", logArgs...).Run(func(a mock.Arguments) {
			e.mu.Lock()
			e.logs = append(e.logs, fmt.Sprint(a...))
			e.mu.Unlock()
		}).Return().Maybe()
		logArgs = append(logArgs, mock.Anything, mock.Anything)
	}
	return e
}

// inboxEvents returns the inbox_item events.
func (e *dnEnv) inboxEvents() []dnEvent {
	e.mu.Lock()
	defer e.mu.Unlock()
	var out []dnEvent
	for _, ev := range e.events {
		if ev.event == "inbox_item" {
			out = append(out, ev)
		}
	}
	return out
}

func (e *dnEnv) recipients() []string {
	e.inbox.mu.Lock()
	defer e.inbox.mu.Unlock()
	var out []string
	for _, it := range e.inbox.items {
		out = append(out, it.UserID)
	}
	return out
}

func (e *dnEnv) allLookups() [][]string {
	e.mu.Lock()
	defer e.mu.Unlock()
	return append([][]string(nil), e.lookups...)
}

func (e *dnEnv) logged(sub string) bool {
	e.mu.Lock()
	defer e.mu.Unlock()
	for _, l := range e.logs {
		if strings.Contains(l, sub) {
			return true
		}
	}
	return false
}

func dnCreate(e *dnEnv, title string, content json.RawMessage) *httptest.ResponseRecorder {
	body := fmt.Sprintf(`{"title":%q,"content":%s}`, title, content)
	return projReq(e.p, "POST", "/api/v1/teamspaces/"+tsID+"/docs", "u1", body)
}

// dnPatchContent patches the body with the current base_version.
func dnPatchContent(e *dnEnv, content json.RawMessage) *httptest.ResponseRecorder {
	e.docs.mu.Lock()
	v := e.docs.version
	e.docs.mu.Unlock()
	return projReq(e.p, "PATCH", "/api/v1/docs/"+docIDc, "u1", fmt.Sprintf(`{"base_version":%d,"content":%s}`, v, content))
}

func dnPatchRaw(e *dnEnv, body string) *httptest.ResponseRecorder {
	return projReq(e.p, "PATCH", "/api/v1/docs/"+docIDc, "u1", body)
}

// dnDoc wraps block nodes (JSON strings) in a doc.
func dnDoc(blocks ...string) json.RawMessage {
	return json.RawMessage(`{"type":"doc","content":[` + strings.Join(blocks, ",") + `]}`)
}

// dnPara builds a paragraph from inline nodes (JSON strings).
func dnPara(inline ...string) string {
	return `{"type":"paragraph","content":[` + strings.Join(inline, ",") + `]}`
}

// dnText builds a text node with optional mark JSON objects.
func dnText(s string, marks ...string) string {
	if len(marks) == 0 {
		return fmt.Sprintf(`{"type":"text","text":%q}`, s)
	}
	return fmt.Sprintf(`{"type":"text","text":%q,"marks":[%s]}`, s, strings.Join(marks, ","))
}

const (
	dnBold      = `{"type":"bold"}`
	dnCode      = `{"type":"code"}`
	dnHardBreak = `{"type":"hardBreak"}`
)

func dnLink(href string) string { return fmt.Sprintf(`{"type":"link","attrs":{"href":%q}}`, href) }

// ---- mention parsing ------------------------------------------------------

func TestDnMentionParsingInDocNodes(t *testing.T) {
	cases := []struct {
		name    string
		content json.RawMessage
		lookup  []string // nil = no lookup at all
	}{
		{"link text found, href ignored",
			dnDoc(dnPara(dnText("@alice", dnLink("https://example.com/@bob")))), []string{"alice"}},
		{"mention only inside an href is not found",
			dnDoc(dnPara(dnText("profile", dnLink("https://example.com/@bob")))), nil},
		{"punctuation around mentions",
			dnDoc(dnPara(dnText("hi @alice, (@bob) and @n01."))), []string{"alice", "bob", "n01"}},
		{"heading text",
			dnDoc(`{"type":"heading","attrs":{"level":2},"content":[` + dnText("@alice") + `]}`), []string{"alice"}},
		{"task item",
			dnDoc(`{"type":"taskList","content":[{"type":"taskItem","attrs":{"checked":false},"content":[` + dnPara(dnText("do it @alice")) + `]}]}`), []string{"alice"}},
		{"nested list",
			dnDoc(`{"type":"bulletList","content":[{"type":"listItem","content":[` + dnPara(dnText("outer")) +
				`,{"type":"bulletList","content":[{"type":"listItem","content":[` + dnPara(dnText("@alice")) + `]}]}]}]}`), []string{"alice"}},
		// FINDING (documented): text nodes are concatenated in ref_text, so a
		// mark splitting a name still yields the whole name.
		{"split by a bold mark joins into one name",
			dnDoc(dnPara(dnText("@al"), dnText("ice", dnBold))), []string{"alice"}},
		// a code mark drops its part, so only the prefix remains
		{"split by a code mark keeps only the prefix",
			dnDoc(dnPara(dnText("@al"), dnText("ice", dnCode))), []string{"al"}},
		// a hardBreak is a newline: the name ends at the break
		{"split by a hardBreak keeps only the prefix",
			dnDoc(dnPara(dnText("@al"), dnHardBreak, dnText("ice"))), []string{"al"}},
		{"email address is not a mention",
			dnDoc(dnPara(dnText("mail bob@alice.com now"))), nil},
		{"upper case is folded",
			dnDoc(dnPara(dnText("@ALICE"))), []string{"alice"}},
		{"broadcast keywords trigger no lookup",
			dnDoc(dnPara(dnText("@here @channel @all @HERE"))), nil},
		// a word directly before a marked mention glues to it like an email
		{"word glued before a marked mention is not a mention",
			dnDoc(dnPara(dnText("hi"), dnText("@alice", dnBold))), nil},
		// FINDING (documented): a plain paragraph whose text is a literal ```
		// fence hides every later mention, because StripCode runs on ref_text.
		{"literal fence text in a paragraph hides later mentions",
			dnDoc(dnPara(dnText("```")), dnPara(dnText("@alice"))), nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := dnSetup(t)
			require.Equal(t, 201, dnCreate(e, "Roadmap", tc.content).Code)
			if tc.lookup == nil {
				assert.Empty(t, e.allLookups())
				assert.Zero(t, e.inbox.calls)
				return
			}
			require.Len(t, e.allLookups(), 1)
			assert.Equal(t, tc.lookup, e.allLookups()[0])
		})
	}
}

func TestDnMentionUpperCaseNotifiesUser(t *testing.T) {
	e := dnSetup(t)
	require.Equal(t, 201, dnCreate(e, "Roadmap", dnDoc(dnPara(dnText("ping @ALICE")))).Code)
	assert.Equal(t, []string{"alice-id"}, e.recipients())
}

// ---- 20-mention cap -------------------------------------------------------

func dnNames(from, to int) []string {
	var out []string
	for i := from; i <= to; i++ {
		out = append(out, fmt.Sprintf("n%02d", i))
	}
	return out
}

func dnMentionText(names []string) string {
	return "@" + strings.Join(names, " @")
}

func TestDnMentionCapCreateFirst20ByAppearance(t *testing.T) {
	e := dnSetup(t)
	// appearance order differs from sort order: n21 first, then n20..n01
	order := []string{"n21"}
	for i := 20; i >= 1; i-- {
		order = append(order, fmt.Sprintf("n%02d", i))
	}
	require.Equal(t, 201, dnCreate(e, "Roadmap", dnDoc(dnPara(dnText(dnMentionText(order))))).Code)
	require.Len(t, e.allLookups(), 1)
	assert.Equal(t, order[:20], e.allLookups()[0], "the first 20 distinct names in order of appearance")
	assert.NotContains(t, e.allLookups()[0], "n01", "the 21st name is cut")
	assert.Len(t, e.recipients(), 20)
}

// ADR-033: a save notifies newly added mentions. The cap should bound the new
// set; today it bounds the whole doc before the diff, so a 21st name added at
// the end is never notified. Expected to FAIL until fixed.
func TestDnMentionCapPatchNewAfter20ExistingIsNotified(t *testing.T) {
	e := dnSetup(t)
	e.docs.seed(t, dnDoc(dnPara(dnText(dnMentionText(dnNames(1, 20))))))
	require.Equal(t, 200, dnPatchContent(e, dnDoc(dnPara(dnText(dnMentionText(dnNames(1, 21)))))).Code)
	assert.Equal(t, []string{"n21-id"}, e.recipients(), "the one newly added mention is notified")
}

// The cap on the old text has the mirror effect: a name present in the old
// text beyond the 20th looks "new" when an earlier name is removed. Expected
// to FAIL until fixed.
func TestDnMentionCapPatchRemovingOneOf21NotifiesNobody(t *testing.T) {
	e := dnSetup(t)
	e.docs.seed(t, dnDoc(dnPara(dnText(dnMentionText(dnNames(1, 21))))))
	require.Equal(t, 200, dnPatchContent(e, dnDoc(dnPara(dnText(dnMentionText(dnNames(2, 21)))))).Code)
	assert.Empty(t, e.recipients(), "n21 was already in the doc; nothing was added")
}

// ---- diffing --------------------------------------------------------------

func TestDnMentionMovedToAnotherParagraphNotifiesNobody(t *testing.T) {
	e := dnSetup(t)
	e.docs.seed(t, dnDoc(dnPara(dnText("intro @alice")), dnPara(dnText("tail"))))
	require.Equal(t, 200, dnPatchContent(e, dnDoc(dnPara(dnText("intro")), dnPara(dnText("tail @alice")))).Code)
	assert.Empty(t, e.allLookups())
	assert.Empty(t, e.inboxEvents())
	require.Len(t, e.refs.replaced, 1, "ref_text changed, so refs are still re-synced")
}

func TestDnMentionRemovedThenReaddedNotifiesAgain(t *testing.T) {
	e := dnSetup(t)
	e.docs.seed(t, dnDoc(dnPara(dnText("hi @alice"))))
	require.Equal(t, 200, dnPatchContent(e, dnDoc(dnPara(dnText("hi")))).Code)
	assert.Empty(t, e.allLookups(), "removal notifies nobody")
	require.Equal(t, 200, dnPatchContent(e, dnDoc(dnPara(dnText("hi again @alice")))).Code)
	assert.Equal(t, []string{"alice-id"}, e.recipients(), "re-added versus the previous ref_text is new (ADR-033)")
}

func TestDnMentionCaseChangeOnlyNotifiesNobody(t *testing.T) {
	e := dnSetup(t)
	e.docs.seed(t, dnDoc(dnPara(dnText("hi @Alice"))))
	require.Equal(t, 200, dnPatchContent(e, dnDoc(dnPara(dnText("hi @alice")))).Code)
	assert.Empty(t, e.allLookups())
	assert.Empty(t, e.recipients())
}

// ---- refs -----------------------------------------------------------------

func TestDnRefsCodeBlockKeyIsNotARef(t *testing.T) {
	e := dnSetup(t)
	code := dnDoc(`{"type":"codeBlock","content":[` + dnText("ABC-1") + `]}`)
	require.Equal(t, 201, dnCreate(e, "T", code).Code)
	assert.Empty(t, e.refs.resolves)
	assert.Empty(t, e.refs.replaced, "an all-code doc has an empty ref_text, equal to the create baseline")
}

func TestDnRefsInlineCodeKeyIsNotARef(t *testing.T) {
	e := dnSetup(t)
	e.refs.resolved["ABC-1"] = "issue-1"
	require.Equal(t, 201, dnCreate(e, "T", dnDoc(dnPara(dnText("see "), dnText("ABC-1", dnCode)))).Code)
	assert.Empty(t, e.refs.resolves)
	require.Len(t, e.refs.replaced, 1)
	assert.Empty(t, e.refs.replaced[0].ids)
}

func TestDnRefsKeyOnlyInLinkHrefIsNotARef(t *testing.T) {
	e := dnSetup(t)
	e.refs.resolved["ABC-1"] = "issue-1"
	require.Equal(t, 201, dnCreate(e, "T", dnDoc(dnPara(dnText("the ticket", dnLink("https://x.test/browse/ABC-1"))))).Code)
	assert.Empty(t, e.refs.resolves, "href is not part of ref_text")
	require.Len(t, e.refs.replaced, 1)
	assert.Empty(t, e.refs.replaced[0].ids)
}

func TestDnRefsSameKeyTwiceIsOneRef(t *testing.T) {
	e := dnSetup(t)
	e.refs.resolved["ABC-1"] = "issue-1"
	require.Equal(t, 201, dnCreate(e, "T", dnDoc(dnPara(dnText("ABC-1 and ABC-1")), dnPara(dnText("again ABC-1")))).Code)
	require.Len(t, e.refs.resolves, 1)
	assert.Equal(t, []string{"ABC-1"}, e.refs.resolves[0].keys)
	require.Len(t, e.refs.replaced, 1)
	assert.Equal(t, []string{"issue-1"}, e.refs.replaced[0].ids)
}

// The handler keeps exactly what ResolveIssueKeys returns; the store omits
// other-team and deleted issues, so both are dropped.
func TestDnRefsUnresolvedKeysAreDropped(t *testing.T) {
	e := dnSetup(t)
	e.refs.resolved["ABC-1"] = "issue-1" // OTH-1 (other team) and DEL-1 (deleted) unresolved
	require.Equal(t, 201, dnCreate(e, "T", dnDoc(dnPara(dnText("OTH-1 ABC-1 DEL-1")))).Code)
	require.Len(t, e.refs.resolves, 1)
	assert.Equal(t, []string{"OTH-1", "ABC-1", "DEL-1"}, e.refs.resolves[0].keys)
	require.Len(t, e.refs.replaced, 1)
	assert.Equal(t, replaceCall{"doc", docIDc, teamID, "", []string{"issue-1"}}, e.refs.replaced[0])
}

func TestDnRefsRemovingAllKeysReplacesWithEmptySet(t *testing.T) {
	e := dnSetup(t)
	e.refs.resolved["ABC-1"] = "issue-1"
	e.docs.seed(t, dnDoc(dnPara(dnText("see ABC-1"))))
	require.Equal(t, 200, dnPatchContent(e, dnDoc(dnPara(dnText("no keys left")))).Code)
	assert.Empty(t, e.refs.resolves, "no keys, nothing to resolve")
	require.Len(t, e.refs.replaced, 1)
	assert.Equal(t, "doc", e.refs.replaced[0].kind)
	assert.Equal(t, docIDc, e.refs.replaced[0].source)
	assert.Empty(t, e.refs.replaced[0].ids)
}

func TestDnRefsAndInboxUseStoredDocTeamOnCreate(t *testing.T) {
	e := dnSetup(t)
	e.docs.storeTeam = dnTeam2 // the store stamps a team other than the URL teamspace's
	e.refs.resolved["ABC-1"] = "issue-1"
	require.Equal(t, 201, dnCreate(e, "T", dnDoc(dnPara(dnText("ABC-1 @alice")))).Code)
	require.Len(t, e.refs.resolves, 1)
	assert.Equal(t, dnTeam2, e.refs.resolves[0].team)
	require.Len(t, e.refs.replaced, 1)
	assert.Equal(t, dnTeam2, e.refs.replaced[0].team)
	require.Len(t, e.inbox.items, 1)
	assert.Equal(t, dnTeam2, e.inbox.items[0].TeamID)
	assert.Equal(t, []dnPermCheck{{"alice-id", dnTeam2}}, e.permChecks)
}

func TestDnRefsAndInboxUseStoredDocTeamOnPatch(t *testing.T) {
	e := dnSetup(t)
	e.docs.getTeam, e.docs.storeTeam = teamID, dnTeam2 // the doc the save returns is in team 2
	e.refs.resolved["ABC-1"] = "issue-1"
	require.Equal(t, 200, dnPatchContent(e, dnDoc(dnPara(dnText("ABC-1 @alice")))).Code)
	require.Len(t, e.refs.resolves, 1)
	assert.Equal(t, dnTeam2, e.refs.resolves[0].team)
	require.Len(t, e.refs.replaced, 1)
	assert.Equal(t, dnTeam2, e.refs.replaced[0].team)
	require.Len(t, e.inbox.items, 1)
	assert.Equal(t, dnTeam2, e.inbox.items[0].TeamID)
	assert.Equal(t, []dnPermCheck{{"alice-id", dnTeam2}}, e.permChecks)
}

// ---- patch shapes ---------------------------------------------------------

func TestDnPatchWithoutContentRunsNoHook(t *testing.T) {
	bodies := map[string]string{
		"title only":       `{"base_version":3,"title":"Renamed @alice ABC-1"}`,
		"is_template only": `{"is_template":true}`,
		"sort_order only":  `{"sort_order":2.5}`,
		"parent_id only":   `{"parent_id":""}`,
	}
	for name, body := range bodies {
		t.Run(name, func(t *testing.T) {
			e := dnSetup(t)
			e.refs.resolved["ABC-1"] = "issue-1"
			e.docs.seed(t, dnDoc(dnPara(dnText("body @bob ABC-1"))))
			e.docs.ref = "stale" // a hook would see a ref change if it ran
			require.Equal(t, 200, dnPatchRaw(e, body).Code)
			assert.Empty(t, e.refs.resolves)
			assert.Empty(t, e.refs.replaced)
			assert.Empty(t, e.allLookups())
			assert.Empty(t, e.inboxEvents())
		})
	}
}

func TestDnPatchFailuresRunNoHook(t *testing.T) {
	content := dnDoc(dnPara(dnText("@alice ABC-1")))
	cases := []struct {
		name string
		body string
		code int
	}{
		{"stale base_version 409", fmt.Sprintf(`{"base_version":2,"content":%s}`, content), 409},
		{"invalid content 400", `{"base_version":3,"content":{"type":"paragraph"}}`, 400},
		{"null content 400", `{"base_version":3,"content":null}`, 400},
		{"missing base_version 400", fmt.Sprintf(`{"content":%s}`, content), 400},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			e := dnSetup(t)
			e.refs.resolved["ABC-1"] = "issue-1"
			require.Equal(t, tc.code, dnPatchRaw(e, tc.body).Code)
			assert.Empty(t, e.refs.resolves)
			assert.Empty(t, e.refs.replaced)
			assert.Empty(t, e.allLookups())
			assert.Zero(t, e.inbox.calls)
			assert.Empty(t, e.inboxEvents())
		})
	}
}

func TestDnPatchJSONEqualContentNotifiesNobody(t *testing.T) {
	e := dnSetup(t)
	e.refs.resolved["ABC-1"] = "issue-1"
	e.docs.seed(t, json.RawMessage(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"@alice ABC-1"}]}]}`))
	// same document, different key order and whitespace
	same := json.RawMessage(`{ "content": [ {"content":[{"text":"@alice ABC-1","type":"text"}], "type":"paragraph"} ], "type": "doc" }`)
	w := dnPatchContent(e, same)
	require.Equal(t, 200, w.Code)
	assert.Empty(t, e.refs.resolves)
	assert.Empty(t, e.refs.replaced)
	assert.Empty(t, e.allLookups())
	assert.Empty(t, e.inboxEvents())
}

// ---- comments -------------------------------------------------------------

func dnComment(e *dnEnv, method, path, msg string) int {
	return projReq(e.p, method, path, "u1", fmt.Sprintf(`{"message":%q}`, msg)).Code
}

func TestDnCommentMentioningDocAuthorNotifiesAuthor(t *testing.T) {
	e := dnSetup(t) // the doc's author is alice; the commenter is u1
	require.Equal(t, 201, dnComment(e, "POST", "/api/v1/docs/"+docIDc+"/comments", "@alice please review"))
	assert.Equal(t, []string{"alice-id"}, e.recipients())
	require.Len(t, e.inboxEvents(), 1)
	assert.Equal(t, "alice-id", e.inboxEvents()[0].user)
}

func TestDnCommentEditRemovingMentionNotifiesNobody(t *testing.T) {
	e := dnSetup(t)
	e.extras.stored = "hi @alice"
	require.Equal(t, 200, dnComment(e, "PATCH", "/api/v1/doc_comments/"+cmtID, "hi"))
	assert.Empty(t, e.allLookups())
	assert.Empty(t, e.recipients())
}

func TestDnCommentEditNotifiesOnlyAddedNames(t *testing.T) {
	e := dnSetup(t)
	e.extras.stored = "hi @alice"
	require.Equal(t, 200, dnComment(e, "PATCH", "/api/v1/doc_comments/"+cmtID, "hi @alice and @bob"))
	assert.Equal(t, [][]string{{"bob"}}, e.allLookups())
	assert.Equal(t, []string{"bob-id"}, e.recipients())
}

func TestDnCommentEditByNonAuthorIs403AndNotifiesNobody(t *testing.T) {
	e := dnSetup(t)
	e.extras.owner = "someone-else"
	require.Equal(t, 403, dnComment(e, "PATCH", "/api/v1/doc_comments/"+cmtID, "@alice"))
	assert.Zero(t, e.extras.patchCalls)
	assert.Empty(t, e.allLookups())
	assert.Empty(t, e.inboxEvents())
}

func TestDnCommentDeleteNotifiesNobody(t *testing.T) {
	e := dnSetup(t)
	e.extras.stored = "@alice @bob"
	require.Equal(t, 204, projReq(e.p, "DELETE", "/api/v1/doc_comments/"+cmtID, "u1", "").Code)
	assert.Empty(t, e.allLookups())
	assert.Zero(t, e.inbox.calls)
	assert.Empty(t, e.inboxEvents())
}

// The handler passes the comment through snippetOf, so the item it hands to
// AddDocItems is already cut to 300 runes (the store truncates again).
func TestDnCommentSnippetPassedToStore(t *testing.T) {
	e := dnSetup(t)
	msg := "@alice " + strings.Repeat("é", 400)
	require.Equal(t, 201, dnComment(e, "POST", "/api/v1/docs/"+docIDc+"/comments", msg))
	require.Len(t, e.inbox.items, 1)
	got := e.inbox.items[0].Snippet
	assert.Equal(t, 300, len([]rune(got)))
	assert.Equal(t, string([]rune(msg)[:300]), got)
}

// ---- recipients -----------------------------------------------------------

func TestDnRecipientsSkipped(t *testing.T) {
	cases := map[string]string{
		"member without view permission": "frank",
		"deleted user":                   "eve",
		"bot":                            "dave",
		"unknown username":               "ghost",
		"the actor":                      "me",
	}
	for name, user := range cases {
		t.Run(name, func(t *testing.T) {
			e := dnSetup(t)
			w := dnCreate(e, "T", dnDoc(dnPara(dnText("hey @"+user))))
			require.Equal(t, 201, w.Code)
			assert.Equal(t, [][]string{{user}}, e.allLookups())
			assert.Zero(t, e.inbox.calls, "no item, so the store is not called")
			assert.Empty(t, e.inboxEvents())
			assert.False(t, e.logged("failed"), "a skip is not an error")
		})
	}
}

func TestDnRecipientLookupErrorIsLoggedAndCreateSucceeds(t *testing.T) {
	e := dnSetup(t)
	e.lookupErr = model.NewAppError("GetUsersByUsernames", "id", nil, "db down", 500)
	w := dnCreate(e, "T", dnDoc(dnPara(dnText("@alice"))))
	assert.Equal(t, 201, w.Code)
	assert.NotContains(t, w.Body.String(), "db down")
	assert.True(t, e.logged("get mentioned users failed"))
	assert.Zero(t, e.inbox.calls)
	assert.Empty(t, e.inboxEvents())
}

// ---- events ---------------------------------------------------------------

func TestDnEventsOnePerInsertedRecipientUserScoped(t *testing.T) {
	e := dnSetup(t)
	require.Equal(t, 201, dnCreate(e, "T", dnDoc(dnPara(dnText("@alice @bob @alice")))).Code)
	evs := e.inboxEvents()
	require.Len(t, evs, 2)
	seen := map[string]int{}
	for _, ev := range evs {
		seen[ev.user]++
		assert.Empty(t, ev.team, "inbox_item is user-scoped, never team-wide")
		item, ok := ev.payload["item"].(map[string]any)
		require.True(t, ok, "payload carries item")
		assert.Equal(t, docIDc, item["doc_id"])
		assert.Equal(t, "doc", item["kind"])
		assert.Equal(t, ev.user, item["user_id"], "each user gets their own item")
	}
	assert.Equal(t, map[string]int{"alice-id": 1, "bob-id": 1}, seen)
}

func TestDnEventsOnlyForItemsTheStoreInserted(t *testing.T) {
	e := dnSetup(t)
	e.inbox.keep = func(it *store.InboxItem) bool { return it.UserID == "bob-id" }
	require.Equal(t, 201, dnCreate(e, "T", dnDoc(dnPara(dnText("@alice @bob")))).Code)
	evs := e.inboxEvents()
	require.Len(t, evs, 1)
	assert.Equal(t, "bob-id", evs[0].user)
}

func TestDnEventsNoneWhenAddDocItemsFails(t *testing.T) {
	e := dnSetup(t)
	e.inbox.err = errors.New("pq: secret")
	w := dnCreate(e, "T", dnDoc(dnPara(dnText("@alice @bob"))))
	assert.Equal(t, 201, w.Code)
	assert.NotContains(t, w.Body.String(), "secret")
	assert.Equal(t, 1, e.inbox.calls)
	assert.Empty(t, e.inboxEvents())
	assert.True(t, e.logged("add doc inbox items failed"))
}

// ---- nil stores -----------------------------------------------------------

func TestDnNilInboxStillSyncsRefs(t *testing.T) {
	e := dnSetup(t)
	e.p.docInbox = nil
	e.refs.resolved["ABC-1"] = "issue-1"
	require.Equal(t, 201, dnCreate(e, "T", dnDoc(dnPara(dnText("ABC-1 @alice")))).Code)
	require.Len(t, e.refs.replaced, 1)
	assert.Equal(t, []string{"issue-1"}, e.refs.replaced[0].ids)
	assert.Empty(t, e.allLookups(), "no inbox store, no lookup")
}

func TestDnNilRefsStillNotifies(t *testing.T) {
	e := dnSetup(t)
	e.p.refs = nil
	require.Equal(t, 201, dnCreate(e, "T", dnDoc(dnPara(dnText("ABC-1 @alice")))).Code)
	assert.Equal(t, []string{"alice-id"}, e.recipients())
}

// ---- panics ---------------------------------------------------------------

func TestDnPanicInAddDocItemsIsRecovered(t *testing.T) {
	e := dnSetup(t)
	e.inbox.panicMsg = "boom"
	w := dnCreate(e, "T", dnDoc(dnPara(dnText("@alice"))))
	assert.Equal(t, 201, w.Code)
	assert.True(t, e.logged("hook panicked"))
	assert.True(t, e.logged("notifyMentions"))
	assert.Empty(t, e.inboxEvents())
}

func TestDnPanicInUserLookupIsRecovered(t *testing.T) {
	e := dnSetup(t)
	e.lookupPanic = "lookup boom"
	assert.Equal(t, 201, dnCreate(e, "T", dnDoc(dnPara(dnText("@alice")))).Code)
	assert.True(t, e.logged("hook panicked"))
}

func TestDnPanicInCommentNotifyIsRecovered(t *testing.T) {
	e := dnSetup(t)
	e.inbox.panicMsg = "boom"
	assert.Equal(t, 201, dnComment(e, "POST", "/api/v1/docs/"+docIDc+"/comments", "@alice"))
	assert.True(t, e.logged("hook panicked"))
}

// A panic while syncing refs unwinds onDocSaved, so the mentions of that save
// are not notified (documented current behaviour).
func TestDnPanicInRefsIsRecoveredAndSkipsMentions(t *testing.T) {
	e := dnSetup(t)
	e.refs.panicMsg = "refs boom"
	assert.Equal(t, 201, dnCreate(e, "T", dnDoc(dnPara(dnText("ABC-1 @alice")))).Code)
	assert.True(t, e.logged("onDocSaved"))
	assert.Empty(t, e.allLookups())
}

// ---- concurrency ----------------------------------------------------------

func TestDnConcurrentContentPatchesHookOnlyTheWinner(t *testing.T) {
	e := dnSetup(t)
	e.refs.resolved["ABC-1"] = "issue-1"
	const n = 10
	codes := make([]int, n)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			body := fmt.Sprintf(`{"base_version":3,"content":%s}`, dnDoc(dnPara(dnText(fmt.Sprintf("v%d ABC-1 @alice", i)))))
			codes[i] = dnPatchRaw(e, body).Code
		}(i)
	}
	close(start)
	wg.Wait()
	ok, conflict := 0, 0
	for _, c := range codes {
		switch c {
		case 200:
			ok++
		case 409:
			conflict++
		}
	}
	assert.Equal(t, 1, ok)
	assert.Equal(t, n-1, conflict)
	assert.Equal(t, n, e.docs.patchCalls)
	assert.Len(t, e.refs.resolves, 1)
	assert.Len(t, e.refs.replaced, 1)
	assert.Len(t, e.allLookups(), 1)
	assert.Equal(t, []string{"alice-id"}, e.recipients())
	assert.Len(t, e.inboxEvents(), 1)
}
