package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/lib/pq"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// iemIssues extends metaIssues so a patched title is applied too (bumping
// update_at), letting a combined title + labels patch be checked end to end.
type iemIssues struct {
	*metaIssues
}

func (f *iemIssues) PatchIssue(ctx context.Context, id string, p store.IssuePatch) (*store.Issue, error) {
	n, err := f.metaIssues.PatchIssue(ctx, id, p)
	if err != nil {
		return nil, err
	}
	if p.Title != nil && *p.Title != n.Title {
		n.Title, n.UpdateAt = *p.Title, n.UpdateAt+1
	}
	return n, nil
}

func iemEnv(t *testing.T) *metaEnv {
	t.Helper()
	e := newMetaEnv(t)
	e.p.issues = &iemIssues{metaIssues: e.iss}
	return e
}

func iemPatch(e *metaEnv, body string) *httptest.ResponseRecorder {
	return projReq(e.p, "PATCH", issuePath, "u1", body)
}

// iemNothingRecorded asserts no activity row and no websocket event were produced.
func iemNothingRecorded(t *testing.T, e *metaEnv) {
	t.Helper()
	assert.Empty(t, e.act.acts, "no activity")
	assert.Empty(t, *e.pubs, "no event")
}

// ---- Patch label_ids bodies ----

func TestIemPatchClearLabelsWithTitleOneActivityTwoKeys(t *testing.T) {
	e := iemEnv(t)
	w := iemPatch(e, `{"label_ids":[],"title":"new title"}`)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	require.NotNil(t, e.iss.patch.LabelIDs)
	assert.Equal(t, []string{}, *e.iss.patch.LabelIDs)
	require.NotNil(t, e.iss.patch.Title)
	assert.Equal(t, "new title", *e.iss.patch.Title)
	assert.Equal(t, map[string]any{
		"title":     map[string]any{"from": "t", "to": "new title"},
		"label_ids": map[string]any{"from": []any{"a", "b"}, "to": []any{}},
	}, e.changes(t))
	assert.Len(t, *e.pubs, 1, "exactly one issue_updated event")
	assert.Contains(t, w.Body.String(), `"label_ids":[]`)
}

func TestIemPatchDuplicateLabelsPassedThroughNoSpuriousActivity(t *testing.T) {
	e := iemEnv(t)
	e.iss.cur.LabelIDs = []string{"a"}
	w := iemPatch(e, `{"label_ids":["a","a"]}`)
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, []string{"a", "a"}, *e.iss.patch.LabelIDs, "handler does not dedupe; the store does")
	iemNothingRecorded(t, e)

	// Duplicates that dedupe to a different set are a real change, diffed against the deduped result.
	e = iemEnv(t)
	w = iemPatch(e, `{"label_ids":["c","c","a"]}`)
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, map[string]any{"label_ids": map[string]any{"from": []any{"a", "b"}, "to": []any{"a", "c"}}}, e.changes(t))
}

func TestIemPatchLabelsReorderedIsNoOp(t *testing.T) {
	e := iemEnv(t) // stored ["b","a"]
	for _, body := range []string{`{"label_ids":["a","b"]}`, `{"label_ids":["b","a"]}`, `{"label_ids":["b","a","b"]}`} {
		w := iemPatch(e, body)
		require.Equal(t, http.StatusOK, w.Code, body)
	}
	iemNothingRecorded(t, e)
}

func TestIemPatchLabelIDsNonStringArraysRejected(t *testing.T) {
	bodies := []string{
		`{"label_ids":[1,2]}`,
		`{"label_ids":[[]]}`,
		`{"label_ids":[true]}`,
		`{"label_ids":[{}]}`,
		`{"label_ids":["a",1]}`,
		`{"label_ids":"a"}`,
		`{"label_ids":""}`,
		`{"label_ids":{}}`,
		`{"label_ids":5}`,
		`{"label_ids":false}`,
		`{"label_ids":null}`,
		`{"label_ids": null }`,
	}
	for _, body := range bodies {
		t.Run(body, func(t *testing.T) {
			e := iemEnv(t)
			w := iemPatch(e, body)
			assert.Equal(t, http.StatusBadRequest, w.Code)
			assert.JSONEq(t, `{"error":"label_ids must be an array of strings"}`, w.Body.String())
			assert.Zero(t, e.iss.patchCalls, "store not called")
			iemNothingRecorded(t, e)
		})
	}
}

// A JSON null inside the array is not a string. encoding/json decodes it into
// "" without error, so this asserts the brief's contract (400, no store call).
func TestIemPatchLabelIDsNullElementRejected(t *testing.T) {
	for _, body := range []string{`{"label_ids":[null]}`, `{"label_ids":["a",null]}`} {
		t.Run(body, func(t *testing.T) {
			e := iemEnv(t)
			w := iemPatch(e, body)
			assert.Equal(t, http.StatusBadRequest, w.Code)
			assert.Zero(t, e.iss.patchCalls, "store not called")
			iemNothingRecorded(t, e)
		})
	}
}

func TestIemPatchLabelIDsLargeArrays(t *testing.T) {
	// 10k full-length ids (~290 KB) exceed the 64 KB body cap: 413 before the store.
	big := make([]string, 10000)
	for i := range big {
		big[i] = fmt.Sprintf("%026d", i)
	}
	raw, err := json.Marshal(map[string]any{"label_ids": big})
	require.NoError(t, err)
	require.Greater(t, len(raw), maxBodyBytes)
	e := iemEnv(t)
	w := iemPatch(e, string(raw))
	assert.Equal(t, http.StatusRequestEntityTooLarge, w.Code)
	assert.Zero(t, e.iss.patchCalls)
	iemNothingRecorded(t, e)

	// 10k one-character ids (~40 KB) fit under the cap: the handler has no count
	// limit, so the store sees them all and its 20-label limit answers 400.
	small := make([]string, 10000)
	for i := range small {
		small[i] = "a"
	}
	raw, err = json.Marshal(map[string]any{"label_ids": small})
	require.NoError(t, err)
	require.Less(t, len(raw), maxBodyBytes)
	e = iemEnv(t)
	e.iss.patchErr = fmt.Errorf("%w: label_ids at most 20 labels", store.ErrInvalid)
	w = iemPatch(e, string(raw))
	assert.Equal(t, http.StatusBadRequest, w.Code)
	assert.Contains(t, w.Body.String(), "at most 20 labels")
	require.Equal(t, 1, e.iss.patchCalls)
	assert.Len(t, *e.iss.patch.LabelIDs, 10000)
	iemNothingRecorded(t, e)
}

// Duplicate keys: encoding/json keeps the last value, so a later key wins and
// can mask an earlier null.
func TestIemPatchLabelIDsDuplicateKeyLastWins(t *testing.T) {
	e := iemEnv(t)
	require.Equal(t, 200, iemPatch(e, `{"label_ids":["a"],"label_ids":[]}`).Code)
	assert.Equal(t, []string{}, *e.iss.patch.LabelIDs)

	e = iemEnv(t)
	assert.Equal(t, 400, iemPatch(e, `{"label_ids":[],"label_ids":null}`).Code)
	assert.Zero(t, e.iss.patchCalls)

	e = iemEnv(t)
	require.Equal(t, 200, iemPatch(e, `{"label_ids":null,"label_ids":["x"]}`).Code, "earlier null is masked")
	assert.Equal(t, []string{"x"}, *e.iss.patch.LabelIDs)
}

func TestIemPatchUnknownFieldsAndTrailingDataRejected(t *testing.T) {
	for _, body := range []string{
		`{"labels":["a"]}`,
		`{"label_ids":[],"milestone":"m"}`,
		`{"label_ids":[]} {}`,
		`{"label_ids":[]}x`,
		`{"label_ids":[]}[]`,
		`{"label_ids":[]`,
		`[]`,
		``,
	} {
		e := iemEnv(t)
		w := iemPatch(e, body)
		assert.Equal(t, 400, w.Code, body)
		assert.Zero(t, e.iss.patchCalls, body)
	}
}

// ---- Patch milestone_id / component_id ----

func TestIemPatchMilestoneComponentTypes(t *testing.T) {
	for _, body := range []string{`{"milestone_id":5}`, `{"component_id":5}`, `{"milestone_id":true}`, `{"component_id":[]}`, `{"milestone_id":{}}`} {
		e := iemEnv(t)
		assert.Equal(t, 400, iemPatch(e, body).Code, body)
		assert.Zero(t, e.iss.patchCalls, body)
	}

	e := iemEnv(t)
	e.iss.cur.MilestoneID, e.iss.cur.ComponentID = mileID, compID
	require.Equal(t, 200, iemPatch(e, `{"milestone_id":null,"component_id":null}`).Code)
	assert.Nil(t, e.iss.patch.MilestoneID, "null leaves milestone untouched")
	assert.Nil(t, e.iss.patch.ComponentID, "null leaves component untouched")
	iemNothingRecorded(t, e)

	require.Equal(t, 200, iemPatch(e, `{"milestone_id":"","component_id":""}`).Code)
	require.NotNil(t, e.iss.patch.MilestoneID)
	require.NotNil(t, e.iss.patch.ComponentID)
	assert.Equal(t, "", *e.iss.patch.MilestoneID)
	assert.Equal(t, "", *e.iss.patch.ComponentID)
	assert.Equal(t, map[string]any{
		"milestone_id": map[string]any{"from": mileID, "to": ""},
		"component_id": map[string]any{"from": compID, "to": ""},
	}, e.changes(t))
}

// ---- Create body ----

func TestIemCreateLabelIDsBodies(t *testing.T) {
	for _, body := range []string{
		`{"title":"T","label_ids":"a"}`,
		`{"title":"T","label_ids":{}}`,
		`{"title":"T","label_ids":[1]}`,
		`{"title":"T","label_ids":5}`,
		`{"title":"T","milestone_id":5}`,
		`{"title":"T","component_id":false}`,
	} {
		e := iemEnv(t)
		assert.Equal(t, 400, projReq(e.p, "POST", projIssues, "u1", body).Code, body)
		assert.Nil(t, e.iss.created, body)
		iemNothingRecorded(t, e)
	}

	e := iemEnv(t)
	w := projReq(e.p, "POST", projIssues, "u1", `{"title":"T","label_ids":[]}`)
	require.Equal(t, 201, w.Code)
	assert.Contains(t, w.Body.String(), `"label_ids":[]`)

	e = iemEnv(t)
	w = projReq(e.p, "POST", projIssues, "u1", `{"title":"T","label_ids":["x","y"],"component_id":"`+compID+`"}`)
	require.Equal(t, 201, w.Code)
	ev := e.event("issue_created")["issue"].(map[string]any)
	assert.Equal(t, []any{"x", "y"}, ev["label_ids"])
	assert.Equal(t, compID, ev["component_id"])
	assert.Equal(t, "", ev["milestone_id"])
	require.Len(t, e.act.acts, 1)
	assert.Equal(t, "created", e.act.acts[0].Kind)
}

// ---- Activity diff ----

func TestIemDiffMilestoneOnlyExact(t *testing.T) {
	e := iemEnv(t)
	e.iss.cur.ComponentID, e.iss.cur.StatusID, e.iss.cur.Priority = compID, "s1", 2
	require.Equal(t, 200, iemPatch(e, `{"milestone_id":"m1","component_id":"`+compID+`","label_ids":["a","b"]}`).Code)
	assert.Equal(t, map[string]any{"milestone_id": map[string]any{"from": "", "to": "m1"}}, e.changes(t))

	e = iemEnv(t)
	e.iss.cur.MilestoneID = "m1"
	require.Equal(t, 200, iemPatch(e, `{"milestone_id":""}`).Code)
	assert.Equal(t, map[string]any{"milestone_id": map[string]any{"from": "m1", "to": ""}}, e.changes(t))
}

func TestIemDiffLabelsClearedStoredAsEmptyArray(t *testing.T) {
	e := iemEnv(t)
	e.iss.cur.LabelIDs = []string{"a"}
	require.Equal(t, 200, iemPatch(e, `{"label_ids":[]}`).Code)
	require.Len(t, e.act.acts, 1)
	raw := string(e.act.acts[0].Changes)
	assert.JSONEq(t, `{"label_ids":{"from":["a"],"to":[]}}`, raw)
	assert.NotContains(t, raw, "null")

	// From an unset (nil) label list too.
	e = iemEnv(t)
	e.iss.cur.LabelIDs = nil
	require.Equal(t, 200, iemPatch(e, `{"label_ids":["a"]}`).Code)
	require.Len(t, e.act.acts, 1)
	assert.JSONEq(t, `{"label_ids":{"from":[],"to":["a"]}}`, string(e.act.acts[0].Changes))
}

func TestIemIssueDiffOnlyChangedFields(t *testing.T) {
	base := store.Issue{Title: "t", Description: "d", StatusID: "s", Priority: 1, AssigneeID: "u", MilestoneID: "m", ComponentID: "c", LabelIDs: []string{"b", "a"}}
	same := base
	same.LabelIDs = []string{"a", "b"}
	assert.Empty(t, issueDiff(&base, &same))

	for field, mut := range map[string]func(*store.Issue){
		"milestone_id": func(i *store.Issue) { i.MilestoneID = "" },
		"component_id": func(i *store.Issue) { i.ComponentID = "c2" },
		"label_ids":    func(i *store.Issue) { i.LabelIDs = []string{"a"} },
		"description":  func(i *store.Issue) { i.Description = "" },
	} {
		cur := base
		mut(&cur)
		d := issueDiff(&base, &cur)
		assert.Len(t, d, 1, field)
		assert.Contains(t, d, field)
	}
	// The diff does not mutate (sort) the caller's label slices.
	old := store.Issue{LabelIDs: []string{"b", "a"}}
	_ = issueDiff(&old, &store.Issue{LabelIDs: []string{"c"}})
	assert.Equal(t, []string{"b", "a"}, old.LabelIDs)
}

// ---- Store errors ----

func TestIemCreateRetryIs409Generic(t *testing.T) {
	e := iemEnv(t)
	e.iss.createErr = fmt.Errorf("%w: pq: could not serialize access due to concurrent update", store.ErrRetry)
	w := projReq(e.p, "POST", projIssues, "u1", `{"title":"T","label_ids":["a"]}`)
	assert.Equal(t, http.StatusConflict, w.Code)
	assert.JSONEq(t, `{"error":"please retry"}`, w.Body.String())
	assert.NotContains(t, w.Body.String(), "pq")
	assert.Nil(t, e.iss.created)
	iemNothingRecorded(t, e)
}

func TestIemPatchInvalidIs400NoSideEffects(t *testing.T) {
	e := iemEnv(t)
	e.iss.patchErr = fmt.Errorf("%w: label_ids must be valid ids", store.ErrInvalid)
	w := iemPatch(e, `{"label_ids":["bad"]}`)
	assert.Equal(t, http.StatusBadRequest, w.Code)
	assert.Contains(t, w.Body.String(), "label_ids must be valid ids")
	iemNothingRecorded(t, e)
}

// ---- Search ----

func iemSearch(p *Plugin, query string) *httptest.ResponseRecorder {
	return projReq(p, "GET", searchPath+query, "u1", "")
}

func TestIemSearchBlankQ(t *testing.T) {
	for _, q := range []string{"?q=+++", "?q=%09", "?q=%0A%0D", "?q=%20&page=1"} {
		p, fs, _ := searchPlugin(t, true)
		w := iemSearch(p, q)
		assert.Equal(t, 400, w.Code, q)
		assert.JSONEq(t, `{"error":"q is required"}`, w.Body.String(), q)
		assert.Zero(t, fs.calls, q)
	}
}

func TestIemSearchLongQPassedToStore(t *testing.T) {
	p, fs, _ := searchPlugin(t, true)
	fs.err = fmt.Errorf("%w: q must be 1-256 characters", store.ErrInvalid)
	long := strings.Repeat("x", 300)
	w := iemSearch(p, "?q="+long)
	assert.Equal(t, 400, w.Code)
	assert.Contains(t, w.Body.String(), "1-256")
	assert.Equal(t, long, fs.q)
}

func TestIemSearchQDecoded(t *testing.T) {
	p, fs, _ := searchPlugin(t, true)
	require.Equal(t, 200, iemSearch(p, "?q=50%25%26off").Code)
	assert.Equal(t, "50%&off", fs.q)
	require.Equal(t, 200, iemSearch(p, "?q=a%2Bb+c").Code)
	assert.Equal(t, "a+b c", fs.q)
	require.Equal(t, 200, iemSearch(p, "?q=%5C_%27%3B").Code)
	assert.Equal(t, `\_';`, fs.q)
}

func TestIemSearchBadPaging(t *testing.T) {
	for _, q := range []string{
		"?q=x&page=-1", "?q=x&page=1.5", "?q=x&page=99999999999999999999", "?q=x&page=", "?q=x&page=%201",
		"?q=x&page=1e2", "?q=x&page=0x10",
		"?q=x&per_page=-1", "?q=x&per_page=99999999999999999999", "?q=x&per_page=",
	} {
		p, fs, _ := searchPlugin(t, true)
		assert.Equal(t, 400, iemSearch(p, q).Code, q)
		assert.Zero(t, fs.calls, q)
	}
}

func TestIemSearchPagingPassedThrough(t *testing.T) {
	p, fs, _ := searchPlugin(t, true)
	require.Equal(t, 200, iemSearch(p, "?q=x&page=0&per_page=0").Code)
	assert.Equal(t, 0, fs.page)
	assert.Equal(t, 0, fs.perPage, "per_page=0 reaches the store, which defaults it")
	require.Equal(t, 200, iemSearch(p, "?q=x&per_page=500").Code)
	assert.Equal(t, 500, fs.perPage, "per_page=500 reaches the store, which clamps it")
	require.Equal(t, 200, iemSearch(p, "?q=x&page=%2B3").Code, "Atoi accepts a leading +")
	assert.Equal(t, 3, fs.page)
}

// Repeated q: Query().Get returns the first value; later ones are ignored.
func TestIemSearchRepeatedQFirstWins(t *testing.T) {
	p, fs, _ := searchPlugin(t, true)
	require.Equal(t, 200, iemSearch(p, "?q=first&q=second").Code)
	assert.Equal(t, "first", fs.q)
	assert.Equal(t, 400, iemSearch(p, "?q=&q=second").Code, "blank first q wins over a later one")
	assert.Equal(t, 1, fs.calls)
}

func TestIemSearchAuthorizationOrder(t *testing.T) {
	// Non-member: 403 before q/paging validation and before the store.
	p, fs, _ := searchPlugin(t, false)
	for _, q := range []string{"?q=x", "?q=", "?q=x&page=-1"} {
		assert.Equal(t, 403, iemSearch(p, q).Code, q)
	}
	assert.Zero(t, fs.calls)

	// Bad team id format: 400 from the id check, before any permission lookup
	// (no HasPermissionToTeam expectation is set, so a call would fail the mock).
	for _, path := range []string{"/api/v1/teams/short/issues/search?q=x", "/api/v1/teams/short/issues/search?q=", "/api/v1/teams/abcdefghijklmnopqrstuvwxy!/issues/search?q=x", "/api/v1/teams/abcdefghijklmnopqrstuvwxyz0/issues/search?q=x"} {
		p, _ := apiPlugin(t)
		fs := &fakeSearch{}
		p.search, p.store = fs, &fakeStore{}
		w := projReq(p, "GET", path, "u1", "")
		assert.Equal(t, 400, w.Code, path)
		assert.JSONEq(t, `{"error":"invalid team id"}`, w.Body.String(), path)
		assert.Zero(t, fs.calls)
	}

	// An upper-case 26-letter id passes model.IsValidId (letters of any case),
	// so it reaches the permission lookup and is answered 403, not 400.
	upper := "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
	pu, apiU := apiPlugin(t)
	fsU := &fakeSearch{}
	pu.search, pu.store = fsU, &fakeStore{}
	apiU.On("HasPermissionToTeam", "u1", upper, mock.Anything).Return(false).Once()
	assert.Equal(t, 403, projReq(pu, "GET", "/api/v1/teams/"+upper+"/issues/search?q=x", "u1", "").Code)
	assert.Zero(t, fsU.calls)

	// Nil search store: 503 before membership (no permission mock set).
	p2, _ := apiPlugin(t)
	p2.store = &fakeStore{}
	assert.Equal(t, 503, iemSearch(p2, "?q=").Code)
	// Search set but no project store: teamAccess answers 503.
	p3, _ := apiPlugin(t)
	fs3 := &fakeSearch{}
	p3.search = fs3
	assert.Equal(t, 503, iemSearch(p3, "?q=x").Code)
	assert.Zero(t, fs3.calls)
}

func TestIemSearchStoreErrorsGeneric(t *testing.T) {
	p, fs, api := searchPlugin(t, true)
	fs.err = fmt.Errorf("search: %w", &pq.Error{Code: "42601", Message: `syntax error at or near "SELECT i.id FROM wb_issues"`})
	api.On("LogError", "workbench: store error", "error", mock.Anything).Return().Once()
	w := iemSearch(p, "?q=x")
	assert.Equal(t, 500, w.Code)
	assert.JSONEq(t, `{"error":"internal error"}`, w.Body.String())
	assert.NotContains(t, w.Body.String(), "wb_issues")

	p, fs, _ = searchPlugin(t, true)
	fs.err = fmt.Errorf("%w: pq: deadlock detected", store.ErrRetry)
	w = iemSearch(p, "?q=x")
	assert.Equal(t, 409, w.Code)
	assert.JSONEq(t, `{"error":"please retry"}`, w.Body.String())
}

func TestIemSearchResponseNeverNull(t *testing.T) {
	p, fs, _ := searchPlugin(t, true)
	fs.res = nil
	w := iemSearch(p, "?q=x")
	require.Equal(t, 200, w.Code)
	assert.Equal(t, "[]", strings.TrimSpace(w.Body.String()))
	fs.res = []*store.Issue{}
	w = iemSearch(p, "?q=x")
	assert.Equal(t, "[]", strings.TrimSpace(w.Body.String()))
}

func TestIemSearchHeadOptions405(t *testing.T) {
	p, _ := apiPlugin(t) // no permission mock: 405 must come before auth
	fs := &fakeSearch{}
	p.search, p.store = fs, &fakeStore{}
	for _, m := range []string{http.MethodHead, http.MethodOptions, "TRACE", "CONNECT"} {
		assert.Equal(t, 405, projReq(p, m, searchPath+"?q=x", "", "").Code, m)
		assert.Equal(t, 405, projReq(p, m, searchPath+"?q=x", "u1", "").Code, m)
	}
	assert.Zero(t, fs.calls)
}
