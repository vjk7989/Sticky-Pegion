package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"sort"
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

// adID pads a readable prefix to a valid 26-char id.
func adID(prefix string) string { return prefix + strings.Repeat("a", 26-len(prefix)) }

var (
	adTeam2   = adID("teamtwo")
	adTS1     = adID("tsone")     // teamID, has doc1 + child1
	adTS2     = adID("tstwo")     // teamID, has doc2
	adTSEmpty = adID("tsempty")   // teamID, no docs
	adTSDel   = adID("tsdel")     // teamID, soft-deleted, has docDel
	adTSX     = adID("tsforeign") // adTeam2, has docX
	adDoc1    = adID("docone")
	adChild1  = adID("childone")
	adDoc2    = adID("doctwo")
	adDocDel  = adID("docdel")
	adDocX    = adID("docforeign")
)

const adBody = `{"type":"doc","content":[{"type":"text","text":"secret body"}]}`

// adDocs is an in-memory docStore that follows the store's rules: live-only
// reads, version-checked patches, parent in the same teamspace, unique
// teamspace names per team, and 409 on deleting a non-empty teamspace.
type adDocs struct {
	mu        sync.Mutex
	ts        map[string]*store.Teamspace
	docs      map[string]*store.Doc
	starred   map[string][]string
	patches   []store.DocPatch
	err       error // returned by every non-Get call when set
	getErr    error // returned by GetDoc / GetTeamspace when set
	deleteNil bool  // DeleteDoc returns nil ids
	clock     int64
}

func newADDocs() *adDocs {
	f := &adDocs{ts: map[string]*store.Teamspace{}, docs: map[string]*store.Doc{}, starred: map[string][]string{
		"u1": {adDoc1}, "u2": {adDoc2},
	}}
	for _, t := range []*store.Teamspace{
		{ID: adTS1, TeamID: teamID, Name: "General", UpdateAt: 5},
		{ID: adTS2, TeamID: teamID, Name: "Other", UpdateAt: 5},
		{ID: adTSEmpty, TeamID: teamID, Name: "Empty", UpdateAt: 5},
		{ID: adTSDel, TeamID: teamID, Name: "Gone", UpdateAt: 5, DeleteAt: 9},
		{ID: adTSX, TeamID: adTeam2, Name: "Foreign", UpdateAt: 5},
	} {
		f.ts[t.ID] = t
	}
	add := func(id, ts, team, parent, title string) {
		f.docs[id] = &store.Doc{DocMeta: store.DocMeta{ID: id, TeamspaceID: ts, TeamID: team, ParentID: parent, Title: title, Version: 3, UpdateAt: 5},
			Content: json.RawMessage(adBody)}
	}
	add(adDoc1, adTS1, teamID, "", "Doc One")
	add(adChild1, adTS1, teamID, adDoc1, "Child One")
	add(adDoc2, adTS2, teamID, "", "Doc Two")
	add(adDocDel, adTSDel, teamID, "", "Deleted Space Doc")
	add(adDocX, adTSX, adTeam2, "", "Foreign Secret Title")
	return f
}

func adInvalid(msg string) error { return fmt.Errorf("%w: %s", store.ErrInvalid, msg) }

func adValidContent(raw []byte) error {
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil || m == nil || m["type"] != "doc" {
		return adInvalid("content must be a ProseMirror doc")
	}
	return nil
}

func (f *adDocs) liveTS(id string) *store.Teamspace {
	t := f.ts[id]
	if t == nil || t.DeleteAt != 0 {
		return nil
	}
	return t
}

func (f *adDocs) liveDoc(id string) *store.Doc {
	d := f.docs[id]
	if d == nil || d.DeleteAt != 0 || f.liveTS(d.TeamspaceID) == nil {
		return nil
	}
	return d
}

func adCopyDoc(d *store.Doc) *store.Doc {
	c := *d
	c.Content = append(json.RawMessage(nil), d.Content...)
	return &c
}

func (f *adDocs) ListTeamDocs(_ context.Context, team, user string) (*store.DocNav, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return nil, f.err
	}
	nav := &store.DocNav{Teamspaces: []*store.Teamspace{}, Docs: []*store.DocMeta{}, Starred: append([]string{}, f.starred[user]...)}
	for _, t := range f.ts {
		if t.TeamID == team && t.DeleteAt == 0 {
			c := *t
			nav.Teamspaces = append(nav.Teamspaces, &c)
		}
	}
	for id := range f.docs {
		if d := f.liveDoc(id); d != nil && d.TeamID == team {
			m := d.DocMeta
			nav.Docs = append(nav.Docs, &m)
		}
	}
	return nav, nil
}

func (f *adDocs) CreateTeamspace(_ context.Context, t *store.Teamspace) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return f.err
	}
	for _, o := range f.ts {
		if o.TeamID == t.TeamID && o.DeleteAt == 0 && strings.EqualFold(o.Name, t.Name) {
			return fmt.Errorf("%w: a teamspace with this name exists", store.ErrConflict)
		}
	}
	f.clock++
	t.ID, t.CreateAt, t.UpdateAt = model.NewId(), 100+f.clock, 100+f.clock
	c := *t
	f.ts[t.ID] = &c
	return nil
}

func (f *adDocs) GetTeamspace(_ context.Context, id string) (*store.Teamspace, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.getErr != nil {
		return nil, f.getErr
	}
	t := f.liveTS(id)
	if t == nil {
		return nil, store.ErrNotFound
	}
	c := *t
	return &c, nil
}

func (f *adDocs) PatchTeamspace(_ context.Context, id string, p store.TeamspacePatch) (*store.Teamspace, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return nil, false, f.err
	}
	t := f.liveTS(id)
	if t == nil {
		return nil, false, store.ErrNotFound
	}
	changed := false
	if p.Name != nil && *p.Name != t.Name {
		t.Name, changed = *p.Name, true
	}
	if p.Description != nil && *p.Description != t.Description {
		t.Description, changed = *p.Description, true
	}
	if changed {
		f.clock++
		t.UpdateAt = 100 + f.clock
	}
	c := *t
	return &c, changed, nil
}

func (f *adDocs) DeleteTeamspace(_ context.Context, id string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return f.err
	}
	t := f.liveTS(id)
	if t == nil {
		return store.ErrNotFound
	}
	for _, d := range f.docs {
		if d.TeamspaceID == id && d.DeleteAt == 0 {
			return fmt.Errorf("%w: teamspace still has documents", store.ErrConflict)
		}
	}
	t.DeleteAt = 1
	return nil
}

func (f *adDocs) CreateDoc(_ context.Context, d *store.Doc) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return f.err
	}
	t := f.liveTS(d.TeamspaceID)
	if t == nil {
		return store.ErrNotFound
	}
	if d.ParentID != "" {
		if par := f.liveDoc(d.ParentID); par == nil || par.TeamspaceID != d.TeamspaceID {
			return adInvalid("parent must be a live doc in the same teamspace")
		}
	}
	if len(d.Content) == 0 {
		d.Content = json.RawMessage(`{"type":"doc","content":[]}`)
	} else if err := adValidContent(d.Content); err != nil {
		return err
	}
	f.clock++
	d.ID, d.TeamID, d.Version, d.UpdatedBy = model.NewId(), t.TeamID, 1, d.CreatedBy
	d.CreateAt, d.UpdateAt = 100+f.clock, 100+f.clock
	f.docs[d.ID] = adCopyDoc(d)
	return nil
}

func (f *adDocs) GetDoc(_ context.Context, id string) (*store.Doc, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.getErr != nil {
		return nil, f.getErr
	}
	d := f.liveDoc(id)
	if d == nil {
		return nil, store.ErrNotFound
	}
	return adCopyDoc(d), nil
}

func (f *adDocs) PatchDoc(_ context.Context, id, actor string, p store.DocPatch) (*store.Doc, string, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.patches = append(f.patches, p)
	if f.err != nil {
		return nil, "", false, f.err
	}
	d := f.liveDoc(id)
	if d == nil {
		return nil, "", false, store.ErrNotFound
	}
	if p.Title != nil || p.Content != nil {
		if p.BaseVersion == nil {
			return nil, "", false, adInvalid("base_version is required when changing title or content")
		}
		if *p.BaseVersion != d.Version {
			return nil, "", false, fmt.Errorf("%w: doc changed", store.ErrConflict)
		}
	}
	n := adCopyDoc(d)
	body, changed := false, false
	if p.Content != nil {
		if err := adValidContent(*p.Content); err != nil {
			return nil, "", false, err
		}
		if !bytes.Equal(*p.Content, n.Content) {
			n.Content, body = append(json.RawMessage(nil), *p.Content...), true
		}
	}
	if p.Title != nil && *p.Title != n.Title {
		n.Title, body = *p.Title, true
	}
	if p.IsTemplate != nil && *p.IsTemplate != n.IsTemplate {
		n.IsTemplate, changed = *p.IsTemplate, true
	}
	if p.ParentID != nil && *p.ParentID != n.ParentID {
		if *p.ParentID != "" {
			par := f.liveDoc(*p.ParentID)
			if *p.ParentID == id || par == nil || par.TeamspaceID != n.TeamspaceID {
				return nil, "", false, adInvalid("parent must be a live doc in the same teamspace")
			}
		}
		n.ParentID, changed = *p.ParentID, true
	}
	if p.SortOrder != nil && *p.SortOrder != n.SortOrder {
		n.SortOrder, changed = *p.SortOrder, true
	}
	if body {
		n.Version++
	}
	if body || changed {
		f.clock++
		n.UpdateAt, n.UpdatedBy = 100+f.clock, actor
	}
	f.docs[id] = n
	return adCopyDoc(n), "", body || changed, nil
}

func (f *adDocs) DeleteDoc(_ context.Context, id string) ([]string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return nil, f.err
	}
	if f.liveDoc(id) == nil {
		return nil, store.ErrNotFound
	}
	ids := []string{id}
	for i := 0; i < len(ids); i++ {
		for cid, c := range f.docs {
			if c.ParentID == ids[i] && c.DeleteAt == 0 {
				ids = append(ids, cid)
			}
		}
	}
	for _, x := range ids {
		f.docs[x].DeleteAt = 1
	}
	if f.deleteNil {
		return nil, nil
	}
	return ids, nil
}

type adEvent struct {
	name, team string
	payload    map[string]any
}

type adEvents struct {
	mu   sync.Mutex
	list []adEvent
}

func (e *adEvents) all() []adEvent {
	e.mu.Lock()
	defer e.mu.Unlock()
	return append([]adEvent(nil), e.list...)
}

// adMembers: u1 is in teamID; u2 is in teamID and adTeam2; anyone else is in none.
func adMember(user, team string) bool {
	switch user {
	case "u1":
		return team == teamID
	case "u2":
		return team == teamID || team == adTeam2
	}
	return false
}

func adPlugin(t *testing.T) (*Plugin, *adDocs, *plugintest.API, *adEvents) {
	t.Helper()
	p, api := apiPlugin(t)
	fd := newADDocs()
	p.docs = fd
	p.store = &fakeStore{}
	api.On("HasPermissionToTeam", mock.Anything, mock.Anything, model.PermissionViewTeam).
		Return(func(u, team string, _ *model.Permission) bool { return adMember(u, team) }).Maybe()
	evs := &adEvents{}
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		evs.mu.Lock()
		defer evs.mu.Unlock()
		evs.list = append(evs.list, adEvent{a.String(0), a.Get(2).(*model.WebsocketBroadcast).TeamId, a.Get(1).(map[string]any)})
	}).Return().Maybe()
	return p, fd, api, evs
}

func adJSON(t *testing.T, w *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	var m map[string]any
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &m), w.Body.String())
	return m
}

func adKeys(t *testing.T, v any) []string {
	t.Helper()
	var m map[string]any
	switch x := v.(type) {
	case map[string]any:
		m = x
	default:
		raw, err := json.Marshal(v)
		require.NoError(t, err)
		require.NoError(t, json.Unmarshal(raw, &m))
	}
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

func adDocPath(id string) string { return "/api/v1/docs/" + id }
func adTSPath(id string) string  { return "/api/v1/teamspaces/" + id }

// ---- doc PATCH body edge cases ----

// FINDING: content:null decodes to a nil *json.RawMessage, so the handler
// treats it as absent and the request is a silent 200 no-op. This pins the
// current behaviour; the spec would prefer 400.
func TestAdDocPatchContentNullIsRejected(t *testing.T) {
	p, fd, _, evs := adPlugin(t)
	w := projReq(p, "PATCH", adDocPath(adDoc1), "u1", `{"base_version":3,"content":null}`)
	assert.Equal(t, 400, w.Code, w.Body.String())
	require.Len(t, fd.patches, 1)
	require.NotNil(t, fd.patches[0].Content, "content:null reaches the store as the literal null")
	assert.Equal(t, "null", string(*fd.patches[0].Content))
	assert.Empty(t, evs.all(), "a rejected patch publishes nothing")
	assert.JSONEq(t, adBody, string(fd.docs[adDoc1].Content))
}

func TestAdDocPatchContentWrongTypeIs400(t *testing.T) {
	for name, content := range map[string]string{"string": `"hello"`, "number": `42`, "array": `[{"type":"doc"}]`, "bool": `true`, "object without type": `{}`} {
		t.Run(name, func(t *testing.T) {
			p, fd, _, evs := adPlugin(t)
			w := projReq(p, "PATCH", adDocPath(adDoc1), "u1", `{"base_version":3,"content":`+content+`}`)
			assert.Equal(t, 400, w.Code, w.Body.String())
			require.Len(t, fd.patches, 1, "the handler passes content through to the store")
			require.NotNil(t, fd.patches[0].Content)
			assert.JSONEq(t, content, string(*fd.patches[0].Content))
			assert.Empty(t, evs.all())
		})
	}
}

func TestAdDocPatchNullTitleAndTemplateUntouched(t *testing.T) {
	p, fd, _, evs := adPlugin(t)
	w := projReq(p, "PATCH", adDocPath(adDoc1), "u1", `{"title":null,"is_template":null}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	require.Len(t, fd.patches, 1)
	assert.Nil(t, fd.patches[0].Title)
	assert.Nil(t, fd.patches[0].IsTemplate)
	m := adJSON(t, w)
	assert.Equal(t, "Doc One", m["title"])
	assert.Equal(t, false, m["is_template"])
	assert.Empty(t, evs.all())
}

func TestAdDocPatchTypeErrorsAre400BeforeStore(t *testing.T) {
	for name, body := range map[string]string{
		"sort_order overflow":    `{"sort_order":1e400}`,
		"base_version as string": `{"base_version":"3","title":"x"}`,
		"base_version fraction":  `{"base_version":3.5,"title":"x"}`,
		"title as number":        `{"title":5}`,
		"parent_id as number":    `{"parent_id":1}`,
		"is_template as string":  `{"is_template":"true"}`,
		"empty body":             ``,
	} {
		t.Run(name, func(t *testing.T) {
			p, fd, _, evs := adPlugin(t)
			w := projReq(p, "PATCH", adDocPath(adDoc1), "u1", body)
			assert.Equal(t, 400, w.Code, w.Body.String())
			assert.JSONEq(t, `{"error":"invalid JSON body"}`, w.Body.String())
			assert.Empty(t, fd.patches)
			assert.Empty(t, evs.all())
		})
	}
}

func TestAdDocPatchParentEmptyMovesToRoot(t *testing.T) {
	p, fd, _, evs := adPlugin(t)
	w := projReq(p, "PATCH", adDocPath(adChild1), "u1", `{"parent_id":""}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	require.Len(t, fd.patches, 1)
	require.NotNil(t, fd.patches[0].ParentID)
	assert.Equal(t, "", *fd.patches[0].ParentID)
	assert.Equal(t, "", adJSON(t, w)["parent_id"])
	assert.Len(t, evs.all(), 1)
}

func TestAdDocPatchWithoutBaseVersionReachesStore(t *testing.T) {
	p, fd, _, evs := adPlugin(t)
	w := projReq(p, "PATCH", adDocPath(adDoc1), "u1", `{"title":"x"}`)
	assert.Equal(t, 400, w.Code, w.Body.String())
	require.Len(t, fd.patches, 1, "the handler does not require base_version itself")
	assert.Nil(t, fd.patches[0].BaseVersion)
	assert.Contains(t, w.Body.String(), "base_version")
	assert.Empty(t, evs.all())
}

// ---- body limits ----

func adPadded(prefix, suffix string, total int) string {
	return prefix + strings.Repeat("a", total-len(prefix)-len(suffix)) + suffix
}

func TestAdDocBodyLimitBoundary(t *testing.T) {
	cases := []struct {
		name, method, path, prefix string
		ok                         int
	}{
		{"create", "POST", adTSPath(adTS1) + "/docs", `{"title":"t","content":{"type":"doc","pad":"`, 201},
		{"patch", "PATCH", adDocPath(adDoc1), `{"base_version":3,"content":{"type":"doc","pad":"`, 200},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, _, _, _ := adPlugin(t)
			at := adPadded(c.prefix, `"}}`, maxDocBodyBytes)
			require.Len(t, at, maxDocBodyBytes)
			w := projReq(p, c.method, c.path, "u1", at)
			assert.Equal(t, c.ok, w.Code, "exactly at the limit")

			p, fd, _, evs := adPlugin(t)
			over := adPadded(c.prefix, `"}}`, maxDocBodyBytes+1)
			w = projReq(p, c.method, c.path, "u1", over)
			assert.Equal(t, 413, w.Code)
			assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
			assert.JSONEq(t, `{"error":"request body too large"}`, w.Body.String())
			assert.Empty(t, fd.patches)
			assert.Empty(t, evs.all())
		})
	}
}

func TestAdTeamspaceBodyLimitBoundary(t *testing.T) {
	cases := []struct {
		name, method, path string
		ok                 int
	}{
		{"create", "POST", "/api/v1/teams/" + teamID + "/teamspaces", 201},
		{"patch", "PATCH", adTSPath(adTS1), 200},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, _, _, _ := adPlugin(t)
			at := adPadded(`{"name":"Fresh","description":"`, `"}`, maxBodyBytes)
			assert.Equal(t, c.ok, projReq(p, c.method, c.path, "u1", at).Code, "exactly 64 KB")

			p, _, _, evs := adPlugin(t)
			w := projReq(p, c.method, c.path, "u1", adPadded(`{"name":"Fresh","description":"`, `"}`, maxBodyBytes+1))
			assert.Equal(t, 413, w.Code)
			assert.JSONEq(t, `{"error":"request body too large"}`, w.Body.String())
			assert.Empty(t, evs.all())
		})
	}
}

func TestAdGetIgnoresBody(t *testing.T) {
	p, _, _, _ := adPlugin(t)
	assert.Equal(t, 200, projReq(p, "GET", adDocPath(adDoc1), "u1", `{"garbage`).Code)
	assert.Equal(t, 200, projReq(p, "GET", "/api/v1/teams/"+teamID+"/docs", "u1", strings.Repeat("x", maxDocBodyBytes+10)).Code)
}

// ---- access ----

func TestAdNonMemberGets403WithoutLeak(t *testing.T) {
	cases := []struct {
		name, user, method, path, body, secret string
	}{
		{"outsider patches doc", "u3", "PATCH", adDocPath(adDoc1), `{"title":"x","base_version":3}`, "Doc One"},
		{"outsider gets doc", "u3", "GET", adDocPath(adDoc1), "", "Doc One"},
		{"outsider deletes doc", "u3", "DELETE", adDocPath(adDoc1), "", "Doc One"},
		{"member of other team patches foreign doc", "u1", "PATCH", adDocPath(adDocX), `{"title":"x","base_version":3}`, "Foreign Secret Title"},
		{"member of other team renames foreign teamspace", "u1", "PATCH", adTSPath(adTSX), `{"name":"x"}`, "Foreign"},
		{"member of other team deletes foreign teamspace", "u1", "DELETE", adTSPath(adTSX), "", "Foreign"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, fd, _, evs := adPlugin(t)
			w := projReq(p, c.method, c.path, c.user, c.body)
			assert.Equal(t, 403, w.Code)
			assert.JSONEq(t, `{"error":"forbidden"}`, w.Body.String())
			assert.NotContains(t, w.Body.String(), c.secret)
			assert.Empty(t, fd.patches)
			assert.Empty(t, evs.all())
			assert.Equal(t, int64(0), fd.docs[adDoc1].DeleteAt)
			assert.Equal(t, int64(0), fd.ts[adTSX].DeleteAt)
		})
	}
}

func TestAdSoftDeletedTeamspaceIs404(t *testing.T) {
	cases := []struct{ method, path, body string }{
		{"GET", adDocPath(adDocDel), ""},
		{"PATCH", adDocPath(adDocDel), `{"is_template":true}`},
		{"DELETE", adDocPath(adDocDel), ""},
		{"PATCH", adTSPath(adTSDel), `{"name":"x"}`},
		{"DELETE", adTSPath(adTSDel), ""},
		{"POST", adTSPath(adTSDel) + "/docs", `{"title":"x"}`},
	}
	for _, c := range cases {
		t.Run(c.method+" "+c.path, func(t *testing.T) {
			p, fd, _, evs := adPlugin(t)
			w := projReq(p, c.method, c.path, "u1", c.body)
			assert.Equal(t, 404, w.Code)
			assert.JSONEq(t, `{"error":"not found"}`, w.Body.String())
			assert.Empty(t, fd.patches)
			assert.Empty(t, evs.all())
		})
	}
}

func TestAdCreateIntoOtherTeamIs403(t *testing.T) {
	p, fd, _, evs := adPlugin(t)
	before := len(fd.docs)
	assert.Equal(t, 403, projReq(p, "POST", adTSPath(adTSX)+"/docs", "u1", `{"title":"x"}`).Code)
	assert.Equal(t, 403, projReq(p, "POST", "/api/v1/teams/"+adTeam2+"/teamspaces", "u1", `{"name":"x"}`).Code)
	assert.Equal(t, 403, projReq(p, "GET", "/api/v1/teams/"+adTeam2+"/docs", "u1", "").Code)
	assert.Len(t, fd.docs, before)
	assert.Len(t, fd.ts, 5)
	assert.Empty(t, evs.all())
}

func TestAdCreateDocParentFromOtherTeamspaceIs400(t *testing.T) {
	p, fd, _, evs := adPlugin(t)
	before := len(fd.docs)
	w := projReq(p, "POST", adTSPath(adTS1)+"/docs", "u1", `{"title":"x","parent_id":"`+adDoc2+`"}`)
	assert.Equal(t, 400, w.Code, w.Body.String())
	assert.Len(t, fd.docs, before)
	assert.Empty(t, evs.all())
	// the same through a move
	w = projReq(p, "PATCH", adDocPath(adChild1), "u1", `{"parent_id":"`+adDoc2+`"}`)
	assert.Equal(t, 400, w.Code, w.Body.String())
	assert.Empty(t, evs.all())
}

// ---- delete ----

func TestAdDeleteDocResponseAndEvent(t *testing.T) {
	p, _, _, evs := adPlugin(t)
	w := projReq(p, "DELETE", adDocPath(adDoc1), "u1", "")
	require.Equal(t, 200, w.Code)
	assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
	m := adJSON(t, w)
	assert.Equal(t, []string{"deleted_ids"}, adKeys(t, m))
	assert.ElementsMatch(t, []any{adDoc1, adChild1}, m["deleted_ids"])
	ev := evs.all()
	require.Len(t, ev, 1)
	assert.Equal(t, "doc_deleted", ev[0].name)
	assert.Equal(t, teamID, ev[0].team)
	assert.Equal(t, adTS1, ev[0].payload["teamspace_id"])
	assert.ElementsMatch(t, []any{adDoc1, adChild1}, ev[0].payload["ids"])
	// the deleted doc is gone for later reads
	assert.Equal(t, 404, projReq(p, "GET", adDocPath(adChild1), "u1", "").Code)
}

func TestAdDeleteDocNilIDsBecomeEmptyArray(t *testing.T) {
	p, fd, _, evs := adPlugin(t)
	fd.deleteNil = true
	w := projReq(p, "DELETE", adDocPath(adDoc2), "u1", "")
	require.Equal(t, 200, w.Code)
	assert.JSONEq(t, `{"deleted_ids":[]}`, w.Body.String())
	ev := evs.all()
	require.Len(t, ev, 1)
	assert.Equal(t, []any{}, ev[0].payload["ids"])
	assert.Equal(t, adTS2, ev[0].payload["teamspace_id"])
}

func TestAdDeleteTeamspace(t *testing.T) {
	p, fd, _, evs := adPlugin(t)
	w := projReq(p, "DELETE", adTSPath(adTS1), "u1", "")
	assert.Equal(t, 409, w.Code)
	assert.Contains(t, w.Body.String(), "still has documents")
	assert.Empty(t, evs.all())
	assert.Equal(t, int64(0), fd.ts[adTS1].DeleteAt)

	w = projReq(p, "DELETE", adTSPath(adTSEmpty), "u1", "")
	assert.Equal(t, 204, w.Code)
	assert.Empty(t, w.Body.String())
	ev := evs.all()
	require.Len(t, ev, 1)
	assert.Equal(t, "teamspace_deleted", ev[0].name)
	assert.Equal(t, map[string]any{"teamspace_id": adTSEmpty}, ev[0].payload)
	assert.Equal(t, teamID, ev[0].team)
}

func TestAdCreateTeamspaceDuplicateNameIs409(t *testing.T) {
	for _, name := range []string{"General", "general", "GENERAL"} {
		p, fd, _, evs := adPlugin(t)
		w := projReq(p, "POST", "/api/v1/teams/"+teamID+"/teamspaces", "u1", `{"name":"`+name+`"}`)
		assert.Equal(t, 409, w.Code, name)
		assert.Len(t, fd.ts, 5)
		assert.Empty(t, evs.all())
	}
	// the same name in another team is fine
	p, _, _, evs := adPlugin(t)
	assert.Equal(t, 201, projReq(p, "POST", "/api/v1/teams/"+adTeam2+"/teamspaces", "u2", `{"name":"General"}`).Code)
	ev := evs.all()
	require.Len(t, ev, 1)
	assert.Equal(t, adTeam2, ev[0].team)
	ts := ev[0].payload["teamspace"].(map[string]any)
	assert.Equal(t, adKeys(t, store.Teamspace{}), adKeys(t, ts))
	assert.Equal(t, "u2", ts["created_by"])
}

// ---- navigator ----

func TestAdNavigator(t *testing.T) {
	p, _, _, _ := adPlugin(t)
	w := projReq(p, "GET", "/api/v1/teams/"+teamID+"/docs", "u3", "")
	assert.Equal(t, 403, w.Code)
	assert.NotContains(t, w.Body.String(), "General")

	for user, star := range map[string]string{"u1": adDoc1, "u2": adDoc2} {
		w = projReq(p, "GET", "/api/v1/teams/"+teamID+"/docs", user, "")
		require.Equal(t, 200, w.Code)
		assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
		m := adJSON(t, w)
		assert.Equal(t, []string{"docs", "starred", "teamspaces"}, adKeys(t, m))
		assert.Equal(t, []any{star}, m["starred"], "starred is for the requesting user")
		tss, ok := m["teamspaces"].([]any)
		require.True(t, ok)
		assert.Len(t, tss, 3, "the soft-deleted teamspace and other teams' teamspaces are left out")
		docs, ok := m["docs"].([]any)
		require.True(t, ok)
		assert.Len(t, docs, 3)
		metaKeys := adKeys(t, store.DocMeta{})
		for _, d := range docs {
			assert.Equal(t, metaKeys, adKeys(t, d), "docs carry DocMeta only")
		}
		assert.NotContains(t, w.Body.String(), "secret body")
	}
	// a user with no stars gets [] not null
	p, fd, _, _ := adPlugin(t)
	delete(fd.starred, "u1")
	for id := range fd.ts {
		delete(fd.ts, id)
	}
	w = projReq(p, "GET", "/api/v1/teams/"+teamID+"/docs", "u1", "")
	require.Equal(t, 200, w.Code)
	assert.JSONEq(t, `{"teamspaces":[],"docs":[],"starred":[]}`, w.Body.String())
}

// ---- event payloads ----

func TestAdDocEventPayloads(t *testing.T) {
	metaKeys := adKeys(t, store.DocMeta{})
	stripContent := func(m map[string]any) map[string]any {
		out := map[string]any{}
		for k, v := range m {
			if k != "content" {
				out[k] = v
			}
		}
		return out
	}

	p, _, _, evs := adPlugin(t)
	w := projReq(p, "POST", adTSPath(adTS1)+"/docs", "u1", `{"title":"Fresh","parent_id":"`+adDoc1+`","content":`+adBody+`}`)
	require.Equal(t, 201, w.Code, w.Body.String())
	created := adJSON(t, w)
	ev := evs.all()
	require.Len(t, ev, 1)
	assert.Equal(t, "doc_created", ev[0].name)
	assert.Equal(t, teamID, ev[0].team)
	doc := ev[0].payload["doc"].(map[string]any)
	assert.Equal(t, metaKeys, adKeys(t, doc))
	assert.Equal(t, stripContent(created), doc)
	assert.JSONEq(t, adBody, mustMarshal(t, created["content"]), "the response still has the content")

	w = projReq(p, "PATCH", adDocPath(adDocX), "u2", `{"base_version":3,"title":"Renamed","content":{"type":"doc","content":[{"type":"text","text":"new secret"}]}}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	updated := adJSON(t, w)
	ev = evs.all()
	require.Len(t, ev, 2)
	assert.Equal(t, "doc_updated", ev[1].name)
	assert.Equal(t, adTeam2, ev[1].team, "events go to the doc's team")
	doc = ev[1].payload["doc"].(map[string]any)
	assert.Equal(t, metaKeys, adKeys(t, doc))
	assert.Equal(t, stripContent(updated), doc)
	assert.Equal(t, float64(4), doc["version"])
	assert.Equal(t, "u2", doc["updated_by"])
	for _, e := range ev {
		raw := mustMarshal(t, e.payload)
		assert.NotContains(t, raw, "secret")
		assert.NotContains(t, raw, `"content"`)
		assert.NotContains(t, raw, `"text"`)
		assert.NotContains(t, raw, "ref_text")
	}
}

func mustMarshal(t *testing.T, v any) string {
	t.Helper()
	raw, err := json.Marshal(v)
	require.NoError(t, err)
	return string(raw)
}

func TestAdNoopPatchesPublishNothing(t *testing.T) {
	p, _, _, evs := adPlugin(t)
	for _, c := range []struct{ path, body string }{
		{adDocPath(adDoc1), `{}`},
		{adDocPath(adDoc1), `{"base_version":3,"title":"Doc One"}`},
		{adDocPath(adDoc1), `{"is_template":false,"sort_order":0}`},
		{adDocPath(adChild1), `{"parent_id":"` + adDoc1 + `"}`},
		{adTSPath(adTS1), `{"name":"General"}`},
		{adTSPath(adTS1), `{}`},
	} {
		assert.Equal(t, 200, projReq(p, "PATCH", c.path, "u1", c.body).Code, c.body)
	}
	assert.Empty(t, evs.all())
}

// ---- concurrency ----

func TestAdConcurrentPatchesOneWins(t *testing.T) {
	p, fd, _, evs := adPlugin(t)
	const n = 20
	codes := make([]int, n)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			codes[i] = projReq(p, "PATCH", adDocPath(adDoc1), "u1", fmt.Sprintf(`{"base_version":3,"title":"T%d"}`, i)).Code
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
	assert.Equal(t, 1, ok, "%v", codes)
	assert.Equal(t, n-1, conflict, "%v", codes)
	ev := evs.all()
	require.Len(t, ev, 1)
	assert.Equal(t, "doc_updated", ev[0].name)
	assert.Equal(t, float64(4), ev[0].payload["doc"].(map[string]any)["version"])
	assert.Equal(t, int64(4), fd.docs[adDoc1].Version)
}

// ---- error bodies ----

func TestAdStoreSQLErrorIsGeneric500(t *testing.T) {
	sqlErr := errors.New(`pq: duplicate key value violates unique constraint "wb_docs_pkey" (SQLSTATE 23505)`)
	cases := []struct {
		name, method, path, body string
		get                      bool
	}{
		{"list", "GET", "/api/v1/teams/" + teamID + "/docs", "", false},
		{"create teamspace", "POST", "/api/v1/teams/" + teamID + "/teamspaces", `{"name":"x"}`, false},
		{"patch doc", "PATCH", adDocPath(adDoc1), `{"is_template":true}`, false},
		{"delete doc", "DELETE", adDocPath(adDoc1), "", false},
		{"get doc load", "GET", adDocPath(adDoc1), "", true},
		{"teamspace load", "PATCH", adTSPath(adTS1), `{"name":"x"}`, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, fd, api, evs := adPlugin(t)
			api.On("LogError", "workbench: store error", "error", sqlErr.Error()).Return().Once()
			if c.get {
				fd.getErr = sqlErr
			} else {
				fd.err = sqlErr
			}
			w := projReq(p, c.method, c.path, "u1", c.body)
			assert.Equal(t, 500, w.Code)
			assert.JSONEq(t, `{"error":"internal error"}`, w.Body.String())
			assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
			assert.Empty(t, evs.all())
		})
	}
}

func TestAdRetryAndConflictBodies(t *testing.T) {
	p, fd, _, _ := adPlugin(t)
	fd.err = fmt.Errorf("%w: pq: could not serialize access", store.ErrRetry)
	w := projReq(p, "PATCH", adDocPath(adDoc1), "u1", `{"is_template":true}`)
	assert.Equal(t, 409, w.Code)
	assert.JSONEq(t, `{"error":"please retry"}`, w.Body.String())

	fd.err = nil
	w = projReq(p, "PATCH", adDocPath(adDoc1), "u1", `{"base_version":2,"title":"x"}`)
	assert.Equal(t, 409, w.Code)
	assert.JSONEq(t, `{"error":"conflict: doc changed"}`, w.Body.String())
}

// ---- content type ----

func TestAdJSONContentTypeEverywhere(t *testing.T) {
	cases := []struct {
		name, user, method, path, body string
		setup                          func(*Plugin, *adDocs)
		want                           int
	}{
		{"405", "u1", "PUT", adDocPath(adDoc1), "", nil, 405},
		{"401", "", "GET", adDocPath(adDoc1), "", nil, 401},
		{"503", "u1", "GET", adDocPath(adDoc1), "", func(p *Plugin, _ *adDocs) { p.docs = nil }, 503},
		{"400 bad id", "u1", "GET", adDocPath("bad"), "", nil, 400},
		{"400 bad body", "u1", "PATCH", adDocPath(adDoc1), `{"nope":1}`, nil, 400},
		{"403", "u3", "GET", adDocPath(adDoc1), "", nil, 403},
		{"404", "u1", "GET", adDocPath(adID("missing")), "", nil, 404},
		{"409", "u1", "DELETE", adTSPath(adTS1), "", nil, 409},
		{"413", "u1", "POST", "/api/v1/teams/" + teamID + "/teamspaces", strings.Repeat(" ", maxBodyBytes+1), nil, 413},
		{"200 get", "u1", "GET", adDocPath(adDoc1), "", nil, 200},
		{"200 list", "u1", "GET", "/api/v1/teams/" + teamID + "/docs", "", nil, 200},
		{"200 patch ts", "u1", "PATCH", adTSPath(adTS1), `{"name":"New"}`, nil, 200},
		{"201 ts", "u1", "POST", "/api/v1/teams/" + teamID + "/teamspaces", `{"name":"New"}`, nil, 201},
		{"201 doc", "u1", "POST", adTSPath(adTS1) + "/docs", `{"title":"x"}`, nil, 201},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, fd, _, _ := adPlugin(t)
			if c.setup != nil {
				c.setup(p, fd)
			}
			w := projReq(p, c.method, c.path, c.user, c.body)
			require.Equal(t, c.want, w.Code, w.Body.String())
			assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
			assert.True(t, json.Valid(w.Body.Bytes()), w.Body.String())
		})
	}
}
