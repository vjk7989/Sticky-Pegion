package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// notifyDocs gives the doc store fake a configurable body and previous ref_text.
type notifyDocs struct {
	*fakeDocs
	content json.RawMessage
	title   string
	oldRef  string
}

func (f *notifyDocs) CreateDoc(ctx context.Context, d *store.Doc) error {
	if err := f.fakeDocs.CreateDoc(ctx, d); err != nil {
		return err
	}
	d.Content, d.Title = f.content, f.title
	return nil
}

func (f *notifyDocs) PatchDoc(ctx context.Context, id, actor string, p store.DocPatch) (*store.Doc, string, bool, error) {
	d, _, changed, err := f.fakeDocs.PatchDoc(ctx, id, actor, p)
	if err != nil {
		return nil, "", false, err
	}
	d.Content, d.Title = f.content, f.title
	return d, f.oldRef, changed, nil
}

type resolveCall struct {
	team string
	keys []string
}

type docRefs struct {
	resolved   map[string]string
	resolves   []resolveCall
	replaced   []replaceCall
	resolveErr error
}

func (f *docRefs) ResolveIssueKeys(_ context.Context, team string, keys []string) (map[string]string, error) {
	f.resolves = append(f.resolves, resolveCall{team, keys})
	return f.resolved, f.resolveErr
}
func (f *docRefs) ReplaceRefs(_ context.Context, kind, src, team, ch string, ids []string) error {
	f.replaced = append(f.replaced, replaceCall{kind, src, team, ch, ids})
	return nil
}
func (f *docRefs) DeleteRefsBySource(context.Context, string, string) error { return nil }

type docInbox struct {
	items []*store.InboxItem
	err   error
}

func (f *docInbox) AddDocItems(_ context.Context, items []*store.InboxItem) ([]*store.InboxItem, error) {
	if f.err != nil {
		return nil, f.err
	}
	f.items = append(f.items, items...)
	for i, it := range items {
		it.ID = fmt.Sprintf("item%d", i)
	}
	return items, nil
}

var notifyUsers = map[string]*model.User{
	"alice": {Id: "alice-id", Username: "alice"},
	"bob":   {Id: "bob-id", Username: "bob"},
	"carol": {Id: "carol-id", Username: "carol"}, // not a team member
	"dave":  {Id: "dave-id", Username: "dave", IsBot: true},
	"eve":   {Id: "eve-id", Username: "eve", DeleteAt: 5},
	"me":    {Id: "u1", Username: "me"}, // the actor
}

type notifyEnv struct {
	p     *Plugin
	docs  *notifyDocs
	refs  *docRefs
	inbox *docInbox
	api   *plugintest.API
	ws    *[]map[string]any
	logs  *[]string
}

func newNotifyEnv(t *testing.T) *notifyEnv {
	t.Helper()
	p, fd, api := docsPlugin(t, true)
	e := &notifyEnv{p: p, docs: &notifyDocs{fakeDocs: fd, title: "Roadmap"}, refs: &docRefs{resolved: map[string]string{}}, inbox: &docInbox{}, api: api}
	e.ws, e.logs = &[]map[string]any{}, &[]string{}
	p.docs, p.refs, p.docInbox = e.docs, e.refs, e.inbox
	p.docExtras = &fakeExtras{}
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).
		Run(func(a mock.Arguments) {
			if b := a.Get(2).(*model.WebsocketBroadcast); b.UserId != "" {
				*e.ws = append(*e.ws, map[string]any{"event": a.String(0), "user": b.UserId, "payload": a.Get(1)})
			}
		}).Return().Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) { *e.logs = append(*e.logs, a.String(0)) }).Return().Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) { *e.logs = append(*e.logs, a.String(0)) }).Return().Maybe()
	api.On("GetUsersByUsernames", mock.Anything).Return(func(names []string) []*model.User {
		var out []*model.User
		for _, n := range names {
			if u, ok := notifyUsers[n]; ok {
				out = append(out, u)
			}
		}
		return out
	}, nil).Maybe()
	for _, u := range notifyUsers {
		api.On("HasPermissionToTeam", u.Id, teamID, model.PermissionViewTeam).Return(u.Id != "carol-id").Maybe()
	}
	return e
}

func docBodyJSON(text string, codeText ...string) json.RawMessage {
	nodes := []string{fmt.Sprintf(`{"type":"text","text":%q}`, text)}
	for _, c := range codeText {
		nodes = append(nodes, fmt.Sprintf(`{"type":"text","text":%q,"marks":[{"type":"code"}]}`, c))
	}
	return json.RawMessage(`{"type":"doc","content":[{"type":"paragraph","content":[` + strings.Join(nodes, ",") + `]}]}`)
}

func (e *notifyEnv) recipients() []string {
	var out []string
	for _, it := range e.inbox.items {
		out = append(out, it.UserID)
	}
	return out
}

func createReq(e *notifyEnv, content json.RawMessage) int {
	e.docs.content = content
	return projReq(e.p, "POST", "/api/v1/teamspaces/"+tsID+"/docs", "u1", `{"title":"x"}`).Code
}

func patchReq(e *notifyEnv, content json.RawMessage, oldRef string) int {
	e.docs.content, e.docs.oldRef = content, oldRef
	body := fmt.Sprintf(`{"base_version":3,"content":%s}`, content)
	return projReq(e.p, "PATCH", "/api/v1/docs/"+docIDc, "u1", body).Code
}

func TestDocCreateMentionsAndRecipientRules(t *testing.T) {
	e := newNotifyEnv(t)
	require.Equal(t, 201, createReq(e, docBodyJSON("hi @alice @me @carol @dave @eve @nobody @alice")))
	require.Len(t, e.inbox.items, 1, "actor, non-member, bot, deleted and unknown users are skipped; duplicates collapse")
	it := e.inbox.items[0]
	assert.Equal(t, "alice-id", it.UserID)
	assert.Equal(t, "doc", it.Kind)
	assert.Equal(t, docIDc, it.DocID)
	assert.Equal(t, teamID, it.TeamID, "the doc's own team")
	assert.Equal(t, "u1", it.ActorID)
	assert.Equal(t, "Roadmap", it.Snippet)
	require.Len(t, *e.ws, 1)
	assert.Equal(t, "inbox_item", (*e.ws)[0]["event"])
	assert.Equal(t, "alice-id", (*e.ws)[0]["user"])
	item := (*e.ws)[0]["payload"].(map[string]any)["item"].(map[string]any)
	assert.Equal(t, "doc", item["kind"])
	assert.Equal(t, docIDc, item["doc_id"])
}

func TestDocCreateUntitledSnippetAndNoMentions(t *testing.T) {
	e := newNotifyEnv(t)
	e.docs.title = ""
	require.Equal(t, 201, createReq(e, docBodyJSON("hello @alice")))
	assert.Equal(t, "Untitled", e.inbox.items[0].Snippet)

	e = newNotifyEnv(t)
	require.Equal(t, 201, createReq(e, docBodyJSON("nobody here")))
	assert.Empty(t, e.inbox.items)
	assert.Empty(t, *e.ws)
}

func TestDocMentionsInCodeAreIgnored(t *testing.T) {
	e := newNotifyEnv(t)
	require.Equal(t, 201, createReq(e, docBodyJSON("plain @alice", " @bob in code")))
	assert.Equal(t, []string{"alice-id"}, e.recipients(), "a code-marked @bob is not notified")

	e = newNotifyEnv(t)
	code := json.RawMessage(`{"type":"doc","content":[{"type":"codeBlock","content":[{"type":"text","text":"@alice ABC-9"}]}]}`)
	require.Equal(t, 201, createReq(e, code))
	assert.Empty(t, e.inbox.items)
	assert.Empty(t, e.refs.resolves, "keys in code blocks are not resolved")
}

func TestDocPatchNotifiesOnlyNewMentions(t *testing.T) {
	e := newNotifyEnv(t)
	require.Equal(t, 200, patchReq(e, docBodyJSON("@alice and @bob"), "@alice\n"))
	assert.Equal(t, []string{"bob-id"}, e.recipients())

	// removing a mention, or no new ones, notifies nobody
	e = newNotifyEnv(t)
	require.Equal(t, 200, patchReq(e, docBodyJSON("@alice only"), "@alice and @bob\n"))
	assert.Empty(t, e.inbox.items)
}

func TestDocPatchWithoutContentChangeDoesNothing(t *testing.T) {
	// no content field
	e := newNotifyEnv(t)
	require.Equal(t, 200, projReq(e.p, "PATCH", "/api/v1/docs/"+docIDc, "u1", `{"base_version":3,"title":"New"}`).Code)
	assert.Empty(t, e.refs.replaced)
	assert.Empty(t, e.refs.resolves)
	assert.Empty(t, e.inbox.items)

	// content sent but its ref_text equals the old one
	e = newNotifyEnv(t)
	require.Equal(t, 200, patchReq(e, docBodyJSON("same @alice ABC-1"), "same @alice ABC-1\n"))
	assert.Empty(t, e.refs.replaced)
	assert.Empty(t, e.refs.resolves)
	assert.Empty(t, e.inbox.items)
}

func TestDocIssueKeysUseTheDocsTeam(t *testing.T) {
	e := newNotifyEnv(t)
	e.refs.resolved = map[string]string{"ABC-1": "issue-id-1"}
	require.Equal(t, 201, createReq(e, docBodyJSON("see ABC-1 and XYZ-2")))
	require.Len(t, e.refs.resolves, 1)
	assert.Equal(t, teamID, e.refs.resolves[0].team)
	assert.Equal(t, []string{"ABC-1", "XYZ-2"}, e.refs.resolves[0].keys)
	require.Len(t, e.refs.replaced, 1)
	assert.Equal(t, replaceCall{"doc", docIDc, teamID, "", []string{"issue-id-1"}}, e.refs.replaced[0], "unresolved (other team) keys are dropped")

	// a patch replaces the set, also when it ends up empty
	e = newNotifyEnv(t)
	require.Equal(t, 200, patchReq(e, docBodyJSON("no keys now"), "see ABC-1\n"))
	require.Len(t, e.refs.replaced, 1)
	assert.Equal(t, replaceCall{"doc", docIDc, teamID, "", nil}, e.refs.replaced[0])
}

func TestDocNotifyFailuresAreNotFatal(t *testing.T) {
	e := newNotifyEnv(t)
	e.inbox.err = errors.New("pq: secret")
	e.refs.resolveErr = errors.New("pq: secret")
	e.docs.content = docBodyJSON("@alice ABC-1")
	w := projReq(e.p, "POST", "/api/v1/teamspaces/"+tsID+"/docs", "u1", `{"title":"x"}`)
	assert.Equal(t, 201, w.Code)
	assert.NotContains(t, w.Body.String(), "secret")
	assert.NotEmpty(t, *e.logs)
	assert.Empty(t, *e.ws)

	e = newNotifyEnv(t)
	e.refs.resolved = map[string]string{}
	api := e.api
	api.ExpectedCalls = nil // GetUsersByUsernames now fails
	api.On("GetUsersByUsernames", mock.Anything).Return(nil, model.NewAppError("x", "id", nil, "boom", 500))
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	api.On("HasPermissionToTeam", mock.Anything, mock.Anything, mock.Anything).Return(true).Maybe()
	assert.Equal(t, 200, patchReq(e, docBodyJSON("@alice"), ""))
}

func TestDocNilInboxOrRefsStoreIsSkipped(t *testing.T) {
	e := newNotifyEnv(t)
	e.p.docInbox, e.p.refs = nil, nil
	assert.Equal(t, 201, createReq(e, docBodyJSON("@alice ABC-1")))
}

func commentReq(e *notifyEnv, method, path, msg string) int {
	return projReq(e.p, method, path, "u1", fmt.Sprintf(`{"message":%q}`, msg)).Code
}

func TestCommentMentions(t *testing.T) {
	e := newNotifyEnv(t)
	require.Equal(t, 201, commentReq(e, "POST", "/api/v1/docs/"+docIDc+"/comments", "@alice @alice and @bob @me @dave"))
	assert.Equal(t, []string{"alice-id", "bob-id"}, e.recipients())
	assert.Equal(t, "doc", e.inbox.items[0].Kind)
	assert.Equal(t, docIDc, e.inbox.items[0].DocID)
	assert.Equal(t, teamID, e.inbox.items[0].TeamID)
	assert.Equal(t, "@alice @alice and @bob @me @dave", e.inbox.items[0].Snippet)
	assert.Len(t, *e.ws, 2)

	// code in a comment is ignored like in posts
	e = newNotifyEnv(t)
	require.Equal(t, 201, commentReq(e, "POST", "/api/v1/docs/"+docIDc+"/comments", "`@alice` ok"))
	assert.Empty(t, e.inbox.items)
}

func TestCommentEditNotifiesOnlyNewMentions(t *testing.T) {
	e := newNotifyEnv(t)
	// the fake comment's stored message is "old"; mention only in the edit
	require.Equal(t, 200, commentReq(e, "PATCH", "/api/v1/doc_comments/"+cmtID, "old @alice"))
	assert.Equal(t, []string{"alice-id"}, e.recipients())

	// a no-op edit notifies nobody
	e = newNotifyEnv(t)
	e.p.docExtras.(*fakeExtras).noop = true
	require.Equal(t, 200, commentReq(e, "PATCH", "/api/v1/doc_comments/"+cmtID, "old @alice"))
	assert.Empty(t, e.inbox.items)
}

func TestCommentNotifyErrorStillSucceeds(t *testing.T) {
	e := newNotifyEnv(t)
	e.inbox.err = errors.New("pq: secret")
	assert.Equal(t, 201, commentReq(e, "POST", "/api/v1/docs/"+docIDc+"/comments", "@alice"))
	assert.NotEmpty(t, *e.logs)
}
