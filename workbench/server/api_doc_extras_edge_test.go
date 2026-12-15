package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// Fixtures on top of the ad* harness (u1 in teamID; u2 in teamID and adTeam2;
// u3 in no team).
var (
	axCmtOwn      = adID("cmtown")      // adDoc1, by u1
	axCmtU2       = adID("cmtutwo")     // adDoc1, by u2
	axCmtForeign  = adID("cmtforeign")  // adDocX (adTeam2), by u2
	axCmtStranger = adID("cmtstranger") // adDoc1, by u3 (author, not a member)
	axCmtDelDoc   = adID("cmtdeldoc")   // adDocDel (teamspace deleted), by u1
	axCmtGone     = adID("cmtgone")     // does not exist
	axVer1        = adID("verone")      // adDoc1
	axVer2        = adID("vertwo")      // adDoc2
	axVerX        = adID("verforeign")  // adDocX
	axSrc         = adID("srcdoc")      // backlink source
)

// axDocs records the ids docAccess loads.
type axDocs struct {
	*adDocs
	gmu  sync.Mutex
	gets []string
}

func (d *axDocs) GetDoc(ctx context.Context, id string) (*store.Doc, error) {
	d.gmu.Lock()
	d.gets = append(d.gets, id)
	d.gmu.Unlock()
	return d.adDocs.GetDoc(ctx, id)
}

func (d *axDocs) loaded() []string {
	d.gmu.Lock()
	defer d.gmu.Unlock()
	return append([]string(nil), d.gets...)
}

// axExtras is an in-memory docExtraStore following the store's rules: live
// docs only, message trimmed and 1-4000 runes, unchanged message writes
// nothing, q 1-256 runes.
type axExtras struct {
	mu        sync.Mutex
	docs      *adDocs
	comments  map[string]*store.DocComment
	versions  map[string]*store.DocVersion
	stars     map[string]bool
	backlinks map[string][]*store.DocMeta
	hits      []*store.DocMeta
	clock     int64
	calls     map[string]int
	writes    int // comment patches that changed the row
	patched   []string
	deleted   []string
	search    struct {
		team, q   string
		page, per int
	}
	blErr         error // ListDocBacklinks
	patchErr      error // PatchComment
	deleteErr     error // DeleteComment
	ignoreDocLive bool  // GetComment ignores the doc's liveness (load/delete race)
	frozen        bool  // PatchComment leaves update_at as is (same millisecond)
	gateN         int   // PatchComment waits until gateN GetComment calls happened
	gate          chan struct{}
}

func newAXExtras(fd *adDocs) *axExtras {
	f := &axExtras{docs: fd, comments: map[string]*store.DocComment{}, versions: map[string]*store.DocVersion{},
		stars: map[string]bool{}, backlinks: map[string][]*store.DocMeta{}, calls: map[string]int{}}
	for _, c := range []*store.DocComment{
		{ID: axCmtOwn, DocID: adDoc1, UserID: "u1", Message: "own msg"},
		{ID: axCmtU2, DocID: adDoc1, UserID: "u2", Message: "u2 msg"},
		{ID: axCmtForeign, DocID: adDocX, UserID: "u2", Message: "foreign msg"},
		{ID: axCmtStranger, DocID: adDoc1, UserID: "u3", Message: "stranger msg"},
		{ID: axCmtDelDoc, DocID: adDocDel, UserID: "u1", Message: "deldoc msg"},
	} {
		c.CreateAt, c.UpdateAt = 5, 5
		f.comments[c.ID] = c
	}
	for _, v := range []*store.DocVersion{
		{ID: axVer1, DocID: adDoc1, Version: 2, Title: "Doc One v2", CreatedBy: "u1", CreateAt: 3, UpdateAt: 3},
		{ID: axVer2, DocID: adDoc2, Version: 2, Title: "Doc Two v2", CreatedBy: "u1", CreateAt: 3, UpdateAt: 3},
		{ID: axVerX, DocID: adDocX, Version: 2, Title: "Foreign v2", CreatedBy: "u2", CreateAt: 3, UpdateAt: 3},
	} {
		v.Content = json.RawMessage(adBody)
		f.versions[v.ID] = v
	}
	f.backlinks[adDoc1] = []*store.DocMeta{{ID: axSrc, TeamspaceID: adTS2, TeamID: teamID, ParentID: adDoc2, Title: "Source",
		Version: 9, CreatedBy: "u2", UpdatedBy: "u2", CreateAt: 1, UpdateAt: 2}}
	f.hits = []*store.DocMeta{{ID: adDoc1, TeamspaceID: adTS1, TeamID: teamID, Title: "Doc One", Version: 3, UpdateAt: 5}}
	return f
}

func (f *axExtras) live(docID string) bool {
	f.docs.mu.Lock()
	defer f.docs.mu.Unlock()
	return f.docs.liveDoc(docID) != nil
}

func (f *axExtras) count(name string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls[name]
}

func (f *axExtras) hit(name string) {
	f.mu.Lock()
	f.calls[name]++
	f.mu.Unlock()
}

func axMessage(v string) (string, error) {
	m := strings.TrimSpace(v)
	if m == "" || len([]rune(m)) > 4000 {
		return "", adInvalid("message must be 1-4000 characters")
	}
	return m, nil
}

func (f *axExtras) ListVersions(_ context.Context, docID string) ([]*store.DocVersion, error) {
	f.hit("ListVersions")
	if !f.live(docID) {
		return nil, store.ErrNotFound
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []*store.DocVersion
	for _, v := range f.versions {
		if v.DocID == docID {
			c := *v
			c.Content = nil // the store's list query does not select content
			out = append(out, &c)
		}
	}
	return out, nil
}

func (f *axExtras) GetVersion(_ context.Context, docID, versionID string) (*store.DocVersion, error) {
	f.hit("GetVersion")
	if !f.live(docID) {
		return nil, store.ErrNotFound
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	v := f.versions[versionID]
	if v == nil || v.DocID != docID {
		return nil, store.ErrNotFound
	}
	c := *v
	return &c, nil
}

func (f *axExtras) CreateComment(_ context.Context, docID, userID, message string) (*store.DocComment, error) {
	f.hit("CreateComment")
	if !f.live(docID) {
		return nil, store.ErrNotFound
	}
	msg, err := axMessage(message)
	if err != nil {
		return nil, err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.clock++
	c := &store.DocComment{ID: model.NewId(), DocID: docID, UserID: userID, Message: msg, CreateAt: 1000 + f.clock, UpdateAt: 1000 + f.clock}
	f.comments[c.ID] = c
	cp := *c
	return &cp, nil
}

func (f *axExtras) ListComments(_ context.Context, docID string) ([]*store.DocComment, error) {
	f.hit("ListComments")
	if !f.live(docID) {
		return nil, store.ErrNotFound
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []*store.DocComment
	for _, c := range f.comments {
		if c.DocID == docID && c.DeleteAt == 0 {
			cp := *c
			out = append(out, &cp)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil // nil when empty, so the handler must turn it into []
}

func (f *axExtras) GetComment(_ context.Context, id string) (*store.DocComment, error) {
	f.hit("GetComment")
	f.mu.Lock()
	c := f.comments[id]
	var cp store.DocComment
	ok := c != nil && c.DeleteAt == 0
	if ok {
		cp = *c
	}
	if f.gate != nil {
		f.gateN--
		if f.gateN == 0 {
			close(f.gate)
		}
	}
	ignore := f.ignoreDocLive
	f.mu.Unlock()
	if !ok || (!ignore && !f.live(cp.DocID)) {
		return nil, store.ErrNotFound
	}
	return &cp, nil
}

func (f *axExtras) PatchComment(_ context.Context, id, message string) (*store.DocComment, string, bool, error) {
	f.mu.Lock()
	gate := f.gate
	f.mu.Unlock()
	if gate != nil {
		select {
		case <-gate:
		case <-time.After(5 * time.Second):
		}
	}
	f.hit("PatchComment")
	msg, err := axMessage(message)
	if err != nil {
		return nil, "", false, err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.patched = append(f.patched, id)
	if f.patchErr != nil {
		return nil, "", false, f.patchErr
	}
	c := f.comments[id]
	if c == nil || c.DeleteAt != 0 {
		return nil, "", false, store.ErrNotFound
	}
	prev, wrote := c.Message, c.Message != msg
	if wrote {
		c.Message = msg
		if !f.frozen {
			f.clock++
			c.UpdateAt = 1000 + f.clock
		}
		f.writes++
	}
	cp := *c
	return &cp, prev, wrote, nil
}

func (f *axExtras) DeleteComment(_ context.Context, id string) (*store.DocComment, error) {
	f.hit("DeleteComment")
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.deleteErr != nil {
		return nil, f.deleteErr
	}
	c := f.comments[id]
	if c == nil || c.DeleteAt != 0 {
		return nil, store.ErrNotFound
	}
	f.deleted = append(f.deleted, id)
	cp := *c
	c.DeleteAt = 1
	return &cp, nil
}

func (f *axExtras) StarDoc(_ context.Context, userID, docID string) error {
	f.hit("StarDoc")
	if !f.live(docID) {
		return store.ErrNotFound
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.stars[userID+":"+docID] = true
	return nil
}

func (f *axExtras) UnstarDoc(_ context.Context, userID, docID string) error {
	f.hit("UnstarDoc")
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.stars, userID+":"+docID)
	return nil
}

func (f *axExtras) ListDocBacklinks(_ context.Context, docID string) ([]*store.DocMeta, error) {
	f.hit("ListDocBacklinks")
	if f.blErr != nil {
		return nil, f.blErr
	}
	if !f.live(docID) {
		return nil, store.ErrNotFound
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.backlinks[docID], nil
}

func (f *axExtras) SearchDocs(_ context.Context, teamID, q string, page, perPage int) ([]*store.DocMeta, error) {
	f.hit("SearchDocs")
	f.mu.Lock()
	defer f.mu.Unlock()
	f.search.team, f.search.q, f.search.page, f.search.per = teamID, q, page, perPage
	if n := len([]rune(strings.TrimSpace(q))); n == 0 || n > 256 {
		return nil, adInvalid("q must be 1-256 characters")
	}
	return f.hits, nil
}

func axPlugin(t *testing.T) (*Plugin, *axExtras, *axDocs, *plugintest.API, *adEvents) {
	t.Helper()
	p, fd, api, evs := adPlugin(t)
	dw := &axDocs{adDocs: fd}
	p.docs = dw
	fx := newAXExtras(fd)
	p.docExtras = fx
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	return p, fx, dw, api, evs
}

func axCmtPath(id string) string { return "/api/v1/doc_comments/" + id }
func axSearchPath(team, query string) string {
	return "/api/v1/teams/" + team + "/docs/search" + query
}

func axArray(t *testing.T, w interface{ Bytes() []byte }) []map[string]any {
	t.Helper()
	var out []map[string]any
	require.NoError(t, json.Unmarshal(w.Bytes(), &out), string(w.Bytes()))
	require.NotNil(t, out, "the response must be an array, never null")
	return out
}

func axCommentKeys() []string {
	return []string{"create_at", "delete_at", "doc_id", "id", "message", "update_at", "user_id"}
}

// ---- comment PATCH/DELETE: access order ----

func TestAxCommentNonMemberNonAuthorIs403WithoutLeak(t *testing.T) {
	for _, method := range []string{"PATCH", "DELETE"} {
		t.Run(method, func(t *testing.T) {
			p, fx, _, _, evs := axPlugin(t)
			body := ""
			if method == "PATCH" {
				body = `{"message":"hijack"}`
			}
			// u3 is in no team and did not write the comment.
			w := projReq(p, method, axCmtPath(axCmtOwn), "u3", body)
			assert.Equal(t, 403, w.Code)
			assert.JSONEq(t, `{"error":"forbidden"}`, w.Body.String(), "nothing about the comment or doc leaks")
			// u1 is a member but not the author; u1 is not in adTeam2.
			for _, id := range []string{axCmtU2, axCmtForeign} {
				w = projReq(p, method, axCmtPath(id), "u1", body)
				assert.Equal(t, 403, w.Code, id)
				assert.JSONEq(t, `{"error":"forbidden"}`, w.Body.String())
			}
			assert.Zero(t, fx.count("PatchComment"))
			assert.Zero(t, fx.count("DeleteComment"))
			assert.Equal(t, "own msg", fx.comments[axCmtOwn].Message)
			assert.Zero(t, fx.comments[axCmtOwn].DeleteAt)
			assert.Empty(t, evs.all())

			// A comment that does not exist answers 404 to anyone, before any team check.
			w = projReq(p, method, axCmtPath(axCmtGone), "u3", body)
			assert.Equal(t, 404, w.Code)
			assert.JSONEq(t, `{"error":"not found"}`, w.Body.String())
		})
	}
}

// The author who left the team cannot edit or delete: the team check comes first.
func TestAxCommentAuthorNoLongerMemberIs403(t *testing.T) {
	p, fx, _, _, evs := axPlugin(t)
	w := projReq(p, "PATCH", axCmtPath(axCmtStranger), "u3", `{"message":"edited"}`)
	assert.Equal(t, 403, w.Code)
	assert.JSONEq(t, `{"error":"forbidden"}`, w.Body.String())
	assert.Equal(t, 403, projReq(p, "DELETE", axCmtPath(axCmtStranger), "u3", "").Code)
	assert.Zero(t, fx.count("PatchComment"))
	assert.Zero(t, fx.count("DeleteComment"))
	assert.Equal(t, "stranger msg", fx.comments[axCmtStranger].Message)
	assert.Empty(t, evs.all())
}

func TestAxCommentOnDeletedDocIs404(t *testing.T) {
	t.Run("store hides comments of dead docs", func(t *testing.T) {
		p, fx, _, _, evs := axPlugin(t)
		assert.Equal(t, 404, projReq(p, "PATCH", axCmtPath(axCmtDelDoc), "u1", `{"message":"x"}`).Code)
		assert.Equal(t, 404, projReq(p, "DELETE", axCmtPath(axCmtDelDoc), "u1", "").Code)
		assert.Zero(t, fx.count("PatchComment")+fx.count("DeleteComment"))
		assert.Empty(t, evs.all())
	})
	t.Run("doc deleted between comment load and docAccess", func(t *testing.T) {
		p, fx, dw, _, evs := axPlugin(t)
		fx.ignoreDocLive = true
		dw.docs[adDoc1].DeleteAt = 1
		for _, m := range []string{"PATCH", "DELETE"} {
			w := projReq(p, m, axCmtPath(axCmtOwn), "u1", `{"message":"x"}`)
			assert.Equal(t, 404, w.Code, m)
			assert.JSONEq(t, `{"error":"not found"}`, w.Body.String())
		}
		assert.Zero(t, fx.count("PatchComment")+fx.count("DeleteComment"))
		assert.Empty(t, evs.all())
	})
}

func TestAxCommentMalformedIDIs400(t *testing.T) {
	for _, id := range []string{"bad", strings.Repeat("a", 25), strings.Repeat("a", 27), strings.Repeat("a", 25) + "-", strings.Repeat("a", 25) + "_"} {
		for _, m := range []string{"PATCH", "DELETE"} {
			p, fx, _, _, _ := axPlugin(t)
			w := projReq(p, m, axCmtPath(id), "u1", `{"message":"x"}`)
			assert.Equal(t, 400, w.Code, m+" "+id)
			assert.JSONEq(t, `{"error":"invalid comment id"}`, w.Body.String())
			assert.Zero(t, fx.count("GetComment"), "no store call for a malformed id")
		}
	}
}

// commentAccess replaces the URL vars with {doc_id} for docAccess. docAccess
// must load the comment's doc, and the write must still target the path id.
func TestAxCommentAccessLoadsCommentDocAndKeepsCommentID(t *testing.T) {
	p, fx, dw, _, evs := axPlugin(t)
	w := projReq(p, "PATCH", axCmtPath(axCmtOwn), "u1", `{"message":"edited"}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Equal(t, []string{adDoc1}, dw.loaded(), "docAccess loads exactly the comment's doc")
	assert.Equal(t, []string{axCmtOwn}, fx.patched, "the patch targets the path comment id")
	assert.Equal(t, axCmtOwn, adJSON(t, w)["id"])

	require.Equal(t, 204, projReq(p, "DELETE", axCmtPath(axCmtOwn), "u1", "").Code)
	assert.Equal(t, []string{adDoc1, adDoc1}, dw.loaded())
	assert.Equal(t, []string{axCmtOwn}, fx.deleted)

	// A comment in another team: docAccess sees that team's doc and events go there.
	require.Equal(t, 200, projReq(p, "PATCH", axCmtPath(axCmtForeign), "u2", `{"message":"edited foreign"}`).Code)
	assert.Equal(t, adDocX, dw.loaded()[2])
	ev := evs.all()
	require.Len(t, ev, 3)
	assert.Equal(t, adTeam2, ev[2].team)
}

// ---- comment bodies ----

func TestAxCommentBodiesRejected(t *testing.T) {
	bodies := map[string]string{
		"null message":   `{"message":null}`,
		"number":         `{"message":42}`,
		"array":          `{"message":["x"]}`,
		"empty":          `{"message":""}`,
		"blank":          `{"message":" \t\n "}`,
		"unknown field":  `{"message":"x","doc_id":"` + adDoc2 + `"}`,
		"only unknown":   `{"msg":"x"}`,
		"no body":        ``,
		"json null":      `null`,
		"trailing value": `{"message":"x"}{"message":"y"}`,
	}
	for name, body := range bodies {
		t.Run(name, func(t *testing.T) {
			p, fx, _, _, evs := axPlugin(t)
			before := len(fx.comments)
			w := projReq(p, "POST", adDocPath(adDoc1)+"/comments", "u1", body)
			// A literal null body decodes to the zero struct and reaches the
			// store as an empty message, which rejects it.
			assert.Equal(t, 400, w.Code, w.Body.String())
			assert.Equal(t, 400, projReq(p, "PATCH", axCmtPath(axCmtOwn), "u1", body).Code)
			assert.Len(t, fx.comments, before, "nothing created")
			assert.Equal(t, "own msg", fx.comments[axCmtOwn].Message)
			assert.Zero(t, fx.writes)
			assert.Empty(t, evs.all())
		})
	}
}

func TestAxCommentBodySizeBoundaries(t *testing.T) {
	p, fx, _, _, _ := axPlugin(t)
	// 4000 four-byte runes: 16000 bytes, inside both the rune and the byte limit.
	max := strings.Repeat("\U0001F600", 4000)
	w := projReq(p, "POST", adDocPath(adDoc1)+"/comments", "u1", `{"message":"`+max+`"}`)
	require.Equal(t, 201, w.Code, "4000 four-byte runes")
	assert.Equal(t, max, adJSON(t, w)["message"], "the message is stored byte for byte")
	assert.Equal(t, 200, projReq(p, "PATCH", axCmtPath(axCmtOwn), "u1", `{"message":"`+max+`"}`).Code)
	// 16 KB of ASCII bytes is over 4000 runes: the store, not the byte cap, rejects it.
	assert.Equal(t, 400, projReq(p, "POST", adDocPath(adDoc1)+"/comments", "u1", `{"message":"`+strings.Repeat("a", 16<<10)+`"}`).Code)
	// 4001 runes: one over.
	assert.Equal(t, 400, projReq(p, "POST", adDocPath(adDoc1)+"/comments", "u1", `{"message":"`+max+`a"}`).Code)
	assert.Equal(t, 400, projReq(p, "PATCH", axCmtPath(axCmtU2), "u2", `{"message":"`+max+`a"}`).Code)

	// The 64 KB byte cap: exactly maxBodyBytes decodes (and the store rejects the
	// length with 400); one byte more is 413.
	pad := maxBodyBytes - len(`{"message":""}`)
	exact := `{"message":"` + strings.Repeat("a", pad) + `"}`
	require.Len(t, exact, maxBodyBytes)
	for _, rt := range []struct{ method, path, user string }{
		{"POST", adDocPath(adDoc1) + "/comments", "u1"},
		{"PATCH", axCmtPath(axCmtOwn), "u1"},
	} {
		assert.Equal(t, 400, projReq(p, rt.method, rt.path, rt.user, exact).Code, rt.method+" exact limit")
		w := projReq(p, rt.method, rt.path, rt.user, `{"message":"`+strings.Repeat("a", pad+1)+`"}`)
		assert.Equal(t, 413, w.Code, rt.method+" limit+1")
		assert.JSONEq(t, `{"error":"request body too large"}`, w.Body.String())
	}
	assert.Len(t, fx.comments, 6, "only the 4000-rune create was stored")
}

// ---- events ----

func TestAxCommentCreatedEventShape(t *testing.T) {
	p, _, _, _, evs := axPlugin(t)
	w := projReq(p, "POST", adDocPath(adDoc1)+"/comments", "u1", `{"message":"  hello  "}`)
	require.Equal(t, 201, w.Code, w.Body.String())
	resp := adJSON(t, w)
	assert.Equal(t, axCommentKeys(), adKeys(t, resp))
	assert.Equal(t, "hello", resp["message"], "the store trims")
	assert.NotContains(t, w.Body.String(), "secret body")

	ev := evs.all()
	require.Len(t, ev, 1)
	assert.Equal(t, "doc_comment_created", ev[0].name)
	assert.Equal(t, teamID, ev[0].team)
	assert.Equal(t, []string{"comment"}, adKeys(t, ev[0].payload))
	cm, ok := ev[0].payload["comment"].(map[string]any)
	require.True(t, ok, "wirePayload turns the struct into a map")
	assert.Equal(t, axCommentKeys(), adKeys(t, cm))
	assert.Equal(t, resp, cm, "the event carries the same comment as the response")
	raw, _ := json.Marshal(ev[0].payload)
	assert.NotContains(t, string(raw), "secret body")
	assert.NotContains(t, string(raw), `"content"`)

	// A doc in another team publishes to that team.
	require.Equal(t, 201, projReq(p, "POST", adDocPath(adDocX)+"/comments", "u2", `{"message":"x"}`).Code)
	ev = evs.all()
	require.Len(t, ev, 2)
	assert.Equal(t, adTeam2, ev[1].team)
}

func TestAxCommentUpdatedAndDeletedEventShape(t *testing.T) {
	p, _, _, _, evs := axPlugin(t)
	w := projReq(p, "PATCH", axCmtPath(axCmtOwn), "u1", `{"message":"edited"}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	require.Equal(t, 204, projReq(p, "DELETE", axCmtPath(axCmtOwn), "u1", "").Code)
	w2 := projReq(p, "DELETE", axCmtPath(axCmtForeign), "u2", "")
	require.Equal(t, 204, w2.Code)
	assert.Empty(t, w2.Body.String())

	ev := evs.all()
	require.Len(t, ev, 3)
	assert.Equal(t, "doc_comment_updated", ev[0].name)
	assert.Equal(t, teamID, ev[0].team)
	assert.Equal(t, []string{"comment"}, adKeys(t, ev[0].payload))
	cm := ev[0].payload["comment"].(map[string]any)
	assert.Equal(t, axCommentKeys(), adKeys(t, cm))
	assert.Equal(t, "edited", cm["message"])
	assert.Equal(t, adJSON(t, w), cm)
	raw, _ := json.Marshal(ev[0].payload)
	assert.NotContains(t, string(raw), "secret body")

	assert.Equal(t, "doc_comment_deleted", ev[1].name)
	assert.Equal(t, teamID, ev[1].team)
	assert.Equal(t, map[string]any{"doc_id": adDoc1, "comment_id": axCmtOwn}, ev[1].payload)
	assert.Equal(t, "doc_comment_deleted", ev[2].name)
	assert.Equal(t, adTeam2, ev[2].team)
	assert.Equal(t, map[string]any{"doc_id": adDocX, "comment_id": axCmtForeign}, ev[2].payload)
}

func TestAxCommentNoopPatchPublishesNothing(t *testing.T) {
	p, fx, _, _, evs := axPlugin(t)
	for _, msg := range []string{"own msg", "  own msg\n"} { // the store trims, so both are unchanged
		w := projReq(p, "PATCH", axCmtPath(axCmtOwn), "u1", `{"message":`+fmt.Sprintf("%q", msg)+`}`)
		require.Equal(t, 200, w.Code, w.Body.String())
		assert.Equal(t, "own msg", adJSON(t, w)["message"])
	}
	assert.Zero(t, fx.writes)
	assert.Empty(t, evs.all())
}

func TestAxCommentWriteRaceNotFoundPublishesNothing(t *testing.T) {
	p, fx, _, _, evs := axPlugin(t)
	fx.patchErr = store.ErrNotFound
	fx.deleteErr = store.ErrNotFound
	assert.Equal(t, 404, projReq(p, "PATCH", axCmtPath(axCmtOwn), "u1", `{"message":"x"}`).Code)
	assert.Equal(t, 404, projReq(p, "DELETE", axCmtPath(axCmtOwn), "u1", "").Code)
	assert.Empty(t, evs.all())
}

func TestAxCommentListEmptyAndForeign(t *testing.T) {
	p, fx, _, _, _ := axPlugin(t)
	w := projReq(p, "GET", adDocPath(adDoc2)+"/comments", "u1", "")
	require.Equal(t, 200, w.Code)
	assert.Equal(t, "[]\n", w.Body.String())
	w = projReq(p, "GET", adDocPath(adDoc1)+"/comments", "u1", "")
	require.Equal(t, 200, w.Code)
	items := axArray(t, w.Body)
	require.Len(t, items, 3)
	for _, it := range items {
		assert.Equal(t, axCommentKeys(), adKeys(t, it))
	}
	assert.Equal(t, 403, projReq(p, "GET", adDocPath(adDocX)+"/comments", "u1", "").Code)
	assert.Equal(t, 403, projReq(p, "POST", adDocPath(adDocX)+"/comments", "u1", `{"message":"x"}`).Code)
	assert.Equal(t, 2, fx.count("ListComments"), "the foreign list never reached the store")
	assert.Zero(t, fx.count("CreateComment"))
}

// ---- versions ----

func TestAxVersionListHasNoContentKey(t *testing.T) {
	p, _, _, _, _ := axPlugin(t)
	w := projReq(p, "GET", adDocPath(adDoc1)+"/versions", "u1", "")
	require.Equal(t, 200, w.Code)
	items := axArray(t, w.Body)
	require.Len(t, items, 1)
	assert.Equal(t, []string{"create_at", "created_by", "doc_id", "id", "title", "update_at", "version"}, adKeys(t, items[0]))
	assert.NotContains(t, w.Body.String(), "secret body")
}

func TestAxVersionGetAndScoping(t *testing.T) {
	p, fx, _, _, _ := axPlugin(t)
	w := projReq(p, "GET", adDocPath(adDoc1)+"/versions/"+axVer1, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	m := adJSON(t, w)
	assert.Equal(t, axVer1, m["id"])
	raw, _ := json.Marshal(m["content"])
	assert.JSONEq(t, adBody, string(raw))

	// A version of another doc in the same team: 404, not the other doc's content.
	w = projReq(p, "GET", adDocPath(adDoc1)+"/versions/"+axVer2, "u1", "")
	assert.Equal(t, 404, w.Code)
	assert.JSONEq(t, `{"error":"not found"}`, w.Body.String())
	// A well-formed id that does not exist.
	assert.Equal(t, 404, projReq(p, "GET", adDocPath(adDoc1)+"/versions/"+adID("nover"), "u1", "").Code)
	// A version of a doc in another team, asked through that doc: docAccess 403.
	calls := fx.count("GetVersion")
	w = projReq(p, "GET", adDocPath(adDocX)+"/versions/"+axVerX, "u1", "")
	assert.Equal(t, 403, w.Code)
	assert.NotContains(t, w.Body.String(), "Foreign")
	assert.Equal(t, 403, projReq(p, "GET", adDocPath(adDocX)+"/versions", "u1", "").Code)
	// A foreign version asked through one's own doc: 404.
	assert.Equal(t, 404, projReq(p, "GET", adDocPath(adDoc1)+"/versions/"+axVerX, "u1", "").Code)
	assert.Equal(t, calls+1, fx.count("GetVersion"), "the 403s never reached the store")
	assert.Zero(t, fx.count("ListVersions"))
}

func TestAxVersionMalformedIDIs400(t *testing.T) {
	p, fx, _, _, _ := axPlugin(t)
	for _, vid := range []string{"bad", strings.Repeat("v", 25), strings.Repeat("v", 27), strings.Repeat("v", 25) + "-"} {
		w := projReq(p, "GET", adDocPath(adDoc1)+"/versions/"+vid, "u1", "")
		assert.Equal(t, 400, w.Code, vid)
		assert.JSONEq(t, `{"error":"invalid version id"}`, w.Body.String())
	}
	assert.Zero(t, fx.count("GetVersion"))
	// Access is checked before the version id: a foreign doc with a bad version id is 403.
	assert.Equal(t, 403, projReq(p, "GET", adDocPath(adDocX)+"/versions/bad", "u1", "").Code)
	// A deleted doc: 404 before the version id is looked at.
	assert.Equal(t, 404, projReq(p, "GET", adDocPath(adDocDel)+"/versions/bad", "u1", "").Code)
}

func TestAxVersionListEmptyIsArray(t *testing.T) {
	p, fx, _, _, _ := axPlugin(t)
	delete(fx.versions, axVer2)
	w := projReq(p, "GET", adDocPath(adDoc2)+"/versions", "u1", "")
	require.Equal(t, 200, w.Code)
	assert.Equal(t, "[]\n", w.Body.String())
	assert.Equal(t, 404, projReq(p, "GET", adDocPath(adDocDel)+"/versions", "u1", "").Code)
}

// ---- stars ----

func TestAxStarIdempotentEventless(t *testing.T) {
	p, fx, _, _, evs := axPlugin(t)
	for i := 0; i < 2; i++ {
		w := projReq(p, "POST", adDocPath(adDoc2)+"/star", "u1", "")
		assert.Equal(t, 204, w.Code)
		assert.Empty(t, w.Body.String())
	}
	assert.Equal(t, map[string]bool{"u1:" + adDoc2: true}, fx.stars)
	for i := 0; i < 2; i++ {
		w := projReq(p, "DELETE", adDocPath(adDoc2)+"/star", "u1", "")
		assert.Equal(t, 204, w.Code)
		assert.Empty(t, w.Body.String())
	}
	assert.Empty(t, fx.stars)
	// Unstarring a doc that was never starred is also 204.
	assert.Equal(t, 204, projReq(p, "DELETE", adDocPath(adDoc1)+"/star", "u2", "").Code)
	assert.Empty(t, evs.all())
}

func TestAxStarDeletedOrForeignDoc(t *testing.T) {
	p, fx, dw, _, evs := axPlugin(t)
	dw.docs[adDoc2].DeleteAt = 1 // soft-deleted doc; adDocDel sits in a deleted teamspace
	for _, id := range []string{adDoc2, adDocDel} {
		assert.Equal(t, 404, projReq(p, "POST", adDocPath(id)+"/star", "u1", "").Code, id)
		// FINDING (by design?): docAccess runs first, so a star on a doc that is
		// gone cannot be removed (the store would treat it as a no-op).
		assert.Equal(t, 404, projReq(p, "DELETE", adDocPath(id)+"/star", "u1", "").Code, id)
	}
	assert.Equal(t, 403, projReq(p, "POST", adDocPath(adDocX)+"/star", "u1", "").Code)
	assert.Equal(t, 403, projReq(p, "DELETE", adDocPath(adDocX)+"/star", "u1", "").Code)
	assert.Zero(t, fx.count("StarDoc")+fx.count("UnstarDoc"))
	assert.Empty(t, evs.all())
}

// ---- backlinks ----

func TestAxBacklinksShape(t *testing.T) {
	p, _, _, _, _ := axPlugin(t)
	w := projReq(p, "GET", adDocPath(adDoc1)+"/backlinks", "u1", "")
	require.Equal(t, 200, w.Code)
	items := axArray(t, w.Body)
	require.Len(t, items, 1)
	assert.Equal(t, []string{"doc_id", "teamspace_id", "title"}, adKeys(t, items[0]), "exactly three keys")
	assert.Equal(t, map[string]any{"doc_id": axSrc, "title": "Source", "teamspace_id": adTS2}, items[0])
	assert.NotContains(t, w.Body.String(), "content")
	assert.NotContains(t, w.Body.String(), "secret body")

	w = projReq(p, "GET", adDocPath(adDoc2)+"/backlinks", "u1", "")
	require.Equal(t, 200, w.Code)
	assert.Equal(t, "[]\n", w.Body.String())
	assert.Equal(t, 403, projReq(p, "GET", adDocPath(adDocX)+"/backlinks", "u1", "").Code)
	assert.Equal(t, 404, projReq(p, "GET", adDocPath(adDocDel)+"/backlinks", "u1", "").Code)
}

func TestAxBacklinksStoreErrorIsGeneric500(t *testing.T) {
	p, fx, _, api, _ := axPlugin(t)
	fx.blErr = fmt.Errorf("pq: relation wb_doc_links at /var/secret/path")
	w := projReq(p, "GET", adDocPath(adDoc1)+"/backlinks", "u1", "")
	assert.Equal(t, 500, w.Code)
	assert.JSONEq(t, `{"error":"internal error"}`, w.Body.String())
	api.AssertCalled(t, "LogError", "workbench: store error", "error", mock.Anything)
}

// ---- search ----

func TestAxDocSearchQueryLength(t *testing.T) {
	for _, c := range []struct {
		name string
		q    string
		want int
	}{
		{"256 ascii", strings.Repeat("a", 256), 200},
		{"257 ascii", strings.Repeat("a", 257), 400},
		{"256 two-byte runes", strings.Repeat("é", 256), 200},
		{"257 two-byte runes", strings.Repeat("é", 257), 400},
		{"256 runes with outer spaces", "  " + strings.Repeat("a", 256) + "  ", 200},
	} {
		t.Run(c.name, func(t *testing.T) {
			p, _, _, _, _ := axPlugin(t)
			w := projReq(p, "GET", axSearchPath(teamID, "?q="+axEscape(c.q)), "u1", "")
			assert.Equal(t, c.want, w.Code, w.Body.String())
		})
	}
}

func axEscape(s string) string {
	return strings.NewReplacer("%", "%25", " ", "%20", "&", "%26", "+", "%2B", "#", "%23").Replace(s)
}

func TestAxDocSearchLikeCharsPassThrough(t *testing.T) {
	p, fx, _, _, _ := axPlugin(t)
	require.Equal(t, 200, projReq(p, "GET", axSearchPath(teamID, "?q=50%25_off%5C"), "u1", "").Code)
	assert.Equal(t, `50%_off\`, fx.search.q, "the handler does not escape; the store does")
	assert.Equal(t, teamID, fx.search.team)
}

// Paging matches issue search: a bad page or per_page is 400; 0 and large
// values pass through for the store to default and cap.
func TestAxDocSearchPagingMatchesIssueSearch(t *testing.T) {
	for _, c := range []struct {
		query     string
		want      int
		page, per int
	}{
		{"&page=-1", 400, 0, 0},
		{"&page=abc", 400, 0, 0},
		{"&page=", 400, 0, 0},
		{"&page=1.5", 400, 0, 0},
		{"&page=99999999999999999999", 400, 0, 0},
		{"&per_page=-1", 400, 0, 0},
		{"&per_page=x", 400, 0, 0},
		{"&per_page=0", 200, 0, 0},
		{"&per_page=500", 200, 0, 500},
		{"&page=0", 200, 0, 0},
		{"&page=3&per_page=1", 200, 3, 1},
		{"", 200, 0, 0},
	} {
		t.Run(c.query, func(t *testing.T) {
			p, fx, _, _, _ := axPlugin(t)
			w := projReq(p, "GET", axSearchPath(teamID, "?q=x"+c.query), "u1", "")
			assert.Equal(t, c.want, w.Code, w.Body.String())
			if c.want == 200 {
				assert.Equal(t, c.page, fx.search.page)
				assert.Equal(t, c.per, fx.search.per, "per_page reaches the store unchanged; the store caps at its max")
			} else {
				assert.Zero(t, fx.count("SearchDocs"))
			}
			sp, _, _ := searchPlugin(t, true)
			assert.Equal(t, projReq(sp, "GET", searchPath+"?q=x"+c.query, "u1", "").Code, w.Code, "same status as issue search")
		})
	}
}

func TestAxDocSearchBlankOrMissingQ(t *testing.T) {
	p, fx, _, _, _ := axPlugin(t)
	for _, q := range []string{"", "?q=", "?q=%20%09%0A", "?page=1", "?Q=x"} {
		w := projReq(p, "GET", axSearchPath(teamID, q), "u1", "")
		assert.Equal(t, 400, w.Code, q)
		assert.JSONEq(t, `{"error":"q is required"}`, w.Body.String())
	}
	assert.Zero(t, fx.count("SearchDocs"))
}

func TestAxDocSearchAccessBeforeStore(t *testing.T) {
	p, fx, _, _, _ := axPlugin(t)
	assert.Equal(t, 403, projReq(p, "GET", axSearchPath(adTeam2, "?q=Foreign"), "u1", "").Code, "another team")
	assert.Equal(t, 403, projReq(p, "GET", axSearchPath(teamID, "?q=x"), "u3", "").Code, "non-member")
	// Access is checked before q: a non-member with a blank q still gets 403.
	assert.Equal(t, 403, projReq(p, "GET", axSearchPath(teamID, ""), "u3", "").Code)
	assert.Zero(t, fx.count("SearchDocs"))
}

func TestAxDocSearchResultShape(t *testing.T) {
	p, fx, _, _, _ := axPlugin(t)
	w := projReq(p, "GET", axSearchPath(teamID, "?q=doc"), "u1", "")
	require.Equal(t, 200, w.Code)
	items := axArray(t, w.Body)
	require.Len(t, items, 1)
	assert.NotContains(t, adKeys(t, items[0]), "content")
	assert.NotContains(t, adKeys(t, items[0]), "text")
	assert.NotContains(t, w.Body.String(), "secret body")

	fx.hits = nil
	w = projReq(p, "GET", axSearchPath(teamID, "?q=none"), "u1", "")
	require.Equal(t, 200, w.Code)
	assert.Equal(t, "[]\n", w.Body.String())
}

// ---- methods and readiness ----

var axRoutes = []struct {
	path    string
	allowed []string
}{
	{"/api/v1/teams/" + teamID + "/docs/search?q=x", []string{"GET"}},
	{"/api/v1/docs/" + adDoc1 + "/versions", []string{"GET"}},
	{"/api/v1/docs/" + adDoc1 + "/versions/" + axVer1, []string{"GET"}},
	{"/api/v1/docs/" + adDoc1 + "/comments", []string{"GET", "POST"}},
	{"/api/v1/doc_comments/" + axCmtOwn, []string{"PATCH", "DELETE"}},
	{"/api/v1/docs/" + adDoc1 + "/star", []string{"POST", "DELETE"}},
	{"/api/v1/docs/" + adDoc1 + "/backlinks", []string{"GET"}},
}

// An unlisted method is 405 before auth and before the readiness check: the
// plugin has no stores and no permission mock, so any later step would fail.
func TestAxUnlistedMethodIs405BeforeAuth(t *testing.T) {
	for _, rt := range axRoutes {
		for _, m := range []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"} {
			if axContains(rt.allowed, m) {
				continue
			}
			p, _ := apiPlugin(t)
			for _, user := range []string{"", "u3"} {
				w := projReq(p, m, rt.path, user, `{"message":"x"}`)
				assert.Equal(t, http.StatusMethodNotAllowed, w.Code, m+" "+rt.path)
				assert.JSONEq(t, `{"error":"method not allowed"}`, w.Body.String())
			}
		}
	}
}

func axContains(xs []string, s string) bool {
	for _, x := range xs {
		if x == s {
			return true
		}
	}
	return false
}

func TestAxWithDocExtras503WhenEitherStoreNil(t *testing.T) {
	for _, rt := range axRoutes {
		for _, m := range rt.allowed {
			p, _, _, _, _ := axPlugin(t)
			p.docs = nil
			w := projReq(p, m, rt.path, "u1", `{"message":"x"}`)
			assert.Equal(t, 503, w.Code, "docs nil: "+m+" "+rt.path)
			assert.JSONEq(t, `{"error":"workbench is not ready"}`, w.Body.String())

			p, _, _, _, _ = axPlugin(t)
			p.docExtras = nil
			assert.Equal(t, 503, projReq(p, m, rt.path, "u1", `{"message":"x"}`).Code, "extras nil: "+m+" "+rt.path)
		}
	}
}

// ---- concurrency ----

func TestAxConcurrentAuthorEditsEventCountMatchesWrites(t *testing.T) {
	p, fx, _, _, evs := axPlugin(t)
	const n = 10
	codes := make([]int, n)
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			msg := fmt.Sprintf("edit %d", i)
			if i%3 == 0 {
				msg = "own msg" // unchanged unless another edit got in first
			}
			codes[i] = projReq(p, "PATCH", axCmtPath(axCmtOwn), "u1", `{"message":"`+msg+`"}`).Code
		}(i)
	}
	wg.Wait()
	for i, c := range codes {
		assert.Equal(t, 200, c, i)
	}
	fx.mu.Lock()
	writes := fx.writes
	fx.mu.Unlock()
	assert.GreaterOrEqual(t, writes, 6, "at least the distinct messages were written")
	// Every published event must belong to a real write. Racing no-op edits can
	// see a stale update_at (see the deterministic test below), so only the
	// lower bound is exact here.
	ev := evs.all()
	assert.GreaterOrEqual(t, len(ev), writes)
	for _, e := range ev {
		assert.Equal(t, "doc_comment_updated", e.name)
		assert.Equal(t, teamID, e.team)
	}
}

// Ten identical edits that all loaded the comment before the first write: the
// store reports changed only for the one that wrote, so one write gives one
// event (the handler does not compare update_at with its stale copy).
func TestAxStaleNoopEditsPublishOneEvent(t *testing.T) {
	p, fx, _, _, evs := axPlugin(t)
	const n = 10
	fx.gateN, fx.gate = n, make(chan struct{})
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			assert.Equal(t, 200, projReq(p, "PATCH", axCmtPath(axCmtOwn), "u1", `{"message":"same new text"}`).Code)
		}()
	}
	wg.Wait()
	require.Equal(t, 1, fx.writes)
	assert.Len(t, evs.all(), fx.writes, "one real write, one event")
}

// An edit landing in the same millisecond as the previous write keeps update_at
// but still changes the message: the store's changed flag makes it announced.
func TestAxSameMillisecondEditIsAnnounced(t *testing.T) {
	p, fx, _, _, evs := axPlugin(t)
	fx.frozen = true
	w := projReq(p, "PATCH", axCmtPath(axCmtOwn), "u1", `{"message":"really changed"}`)
	require.Equal(t, 200, w.Code)
	require.Equal(t, 1, fx.writes)
	assert.Equal(t, "really changed", adJSON(t, w)["message"])
	assert.Len(t, evs.all(), 1, "a changed message must be announced")
}
