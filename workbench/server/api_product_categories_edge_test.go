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

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

var (
	pceMe       = "pceme" + strings.Repeat("a", 21)
	pceTeam2    = "pceteam2" + strings.Repeat("d", 18)
	pceCategory = "pcecategory" + strings.Repeat("e", 15)
	pceForeign  = "pceforeign" + strings.Repeat("f", 16)
	pceMissing  = "pcemissing" + strings.Repeat("g", 16)
	pceNew      = "pcenew" + strings.Repeat("h", 20)
)

// pceStore is a product category store fake that counts every call.
type pceStore struct {
	calls, writes                                 int
	list                                          []*store.ProductCategory
	listErr, getErr, createErr, renameErr, delErr error
	nilGet                                        bool
	created                                       *store.ProductCategory
	renamedID, renamedTo                          string
	deleted                                       string
}

func (f *pceStore) ListCategories(_ context.Context, _ string) ([]*store.ProductCategory, error) {
	f.calls++
	return f.list, f.listErr
}

func (f *pceStore) GetCategory(_ context.Context, id string) (*store.ProductCategory, error) {
	f.calls++
	if f.getErr != nil {
		return nil, f.getErr
	}
	if f.nilGet {
		return nil, nil
	}
	switch id {
	case pceCategory:
		return &store.ProductCategory{ID: id, TeamID: teamID, Name: "Shirts"}, nil
	case pceForeign:
		return &store.ProductCategory{ID: id, TeamID: pceTeam2, Name: "SecretCat"}, nil
	}
	return nil, store.ErrNotFound
}

func (f *pceStore) CreateCategory(_ context.Context, c *store.ProductCategory) error {
	f.calls++
	f.writes++
	if f.createErr != nil {
		return f.createErr
	}
	c.ID = pceNew
	f.created = c
	return nil
}

func (f *pceStore) RenameCategory(_ context.Context, id, name string) (*store.ProductCategory, error) {
	f.calls++
	f.writes++
	if f.renameErr != nil {
		return nil, f.renameErr
	}
	f.renamedID, f.renamedTo = id, name
	return &store.ProductCategory{ID: id, TeamID: teamID, Name: name, CreateAt: 1, UpdateAt: 2}, nil
}

func (f *pceStore) DeleteCategory(_ context.Context, id string) error {
	f.calls++
	f.writes++
	if f.delErr != nil {
		return f.delErr
	}
	f.deleted = id
	return nil
}

// pceSetup builds a plugin where pceMe is a plain member of teamID when member
// is true, and never a member of pceTeam2.
func pceSetup(t *testing.T, member bool) (*Plugin, *pceStore) {
	t.Helper()
	p, api := apiPlugin(t)
	cs := &pceStore{}
	p.productCategories = cs
	p.store = &fakeStore{}
	api.On("HasPermissionToTeam", pceMe, teamID, model.PermissionViewTeam).Return(member).Maybe()
	api.On("HasPermissionToTeam", pceMe, pceTeam2, model.PermissionViewTeam).Return(false).Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	return p, cs
}

const pceTeamPath = "/api/v1/teams/" + teamID + "/product-categories"

func pceByID(id string) string { return "/api/v1/product-categories/" + id }

const pceBody = `{"name":"Shirts"}`

type pceRoute struct{ method, path, body string }

func pceRoutes() []pceRoute {
	return []pceRoute{
		{"GET", pceTeamPath, ""},
		{"POST", pceTeamPath, pceBody},
		{"PATCH", pceByID(pceCategory), pceBody},
		{"DELETE", pceByID(pceCategory), ""},
	}
}

// pceSizedBody returns a valid category body exactly n bytes long.
func pceSizedBody(n int) string {
	const head, tail = `{"name":"`, `"}`
	return head + strings.Repeat("a", n-len(head)-len(tail)) + tail
}

func TestCategoryEdgeIDsAreValid(t *testing.T) {
	for _, id := range []string{pceMe, pceTeam2, pceCategory, pceForeign, pceMissing, pceNew} {
		assert.True(t, model.IsValidId(id), id)
	}
	assert.Len(t, pceSizedBody(64<<10), 64<<10)
}

// AC: member 2xx on all four routes; any member may write (no admin check).
func TestCategoryEdgePlainMemberMayWriteEverything(t *testing.T) {
	p, cs := pceSetup(t, true)
	want := map[string]int{"GET": 200, "POST": 201, "PATCH": 200, "DELETE": 204}
	for _, rt := range pceRoutes() {
		assert.Equal(t, want[rt.method], projReq(p, rt.method, rt.path, pceMe, rt.body).Code, rt.method)
	}
	require.NotNil(t, cs.created)
	assert.Equal(t, pceCategory, cs.renamedID)
	assert.Equal(t, "Shirts", cs.renamedTo)
	assert.Equal(t, pceCategory, cs.deleted)
}

func TestCategoryEdgeNoUserIs401BeforeStore(t *testing.T) {
	for _, rt := range pceRoutes() {
		p, cs := pceSetup(t, true)
		assert.Equal(t, 401, projReq(p, rt.method, rt.path, "", rt.body).Code, rt.method)
		assert.Equal(t, 0, cs.calls, rt.method)
		// A whitespace-only header is no user either.
		assert.Equal(t, 401, projReq(p, rt.method, rt.path, "   ", rt.body).Code, rt.method)
		assert.Equal(t, 0, cs.calls, rt.method)
	}
}

// AC: non-member 403 on every route; team routes refuse before the body is read.
func TestCategoryEdgeNonMember403BeforeDecode(t *testing.T) {
	p, cs := pceSetup(t, false)
	assert.Equal(t, 403, projReq(p, "GET", pceTeamPath, pceMe, "").Code)
	for _, body := range []string{pceBody, "", "{garbage", `{"bogus":1}`, pceSizedBody(64<<10 + 1)} {
		assert.Equal(t, 403, projReq(p, "POST", pceTeamPath, pceMe, body).Code, "post %.20q", body)
	}
	assert.Equal(t, 0, cs.calls)
	assert.Equal(t, 403, projReq(p, "PATCH", pceByID(pceCategory), pceMe, "{garbage").Code)
	assert.Equal(t, 403, projReq(p, "DELETE", pceByID(pceCategory), pceMe, "").Code)
	assert.Equal(t, 0, cs.writes)
	assert.Equal(t, 2, cs.calls, "only the two loads")
}

// AC: another team's category is 403 on by-id routes; nothing written, nothing leaked.
func TestCategoryEdgeForeignCategory403(t *testing.T) {
	p, cs := pceSetup(t, true)
	rec := projReq(p, "PATCH", pceByID(pceForeign), pceMe, pceBody)
	assert.Equal(t, 403, rec.Code)
	assert.NotContains(t, rec.Body.String(), "SecretCat")
	assert.Equal(t, 403, projReq(p, "PATCH", pceByID(pceForeign), pceMe, "{garbage").Code, "access before decode")
	assert.Equal(t, 403, projReq(p, "DELETE", pceByID(pceForeign), pceMe, "").Code)
	assert.Equal(t, 0, cs.writes)
	assert.Equal(t, "", cs.renamedID+cs.deleted)
}

func TestCategoryEdgeForeignTeamPath403(t *testing.T) {
	p, cs := pceSetup(t, true)
	path := "/api/v1/teams/" + pceTeam2 + "/product-categories"
	assert.Equal(t, 403, projReq(p, "GET", path, pceMe, "").Code)
	assert.Equal(t, 403, projReq(p, "POST", path, pceMe, pceBody).Code)
	assert.Equal(t, 0, cs.calls)
}

// AC: unknown category 404 before any write; a nil row without error is 404 too.
func TestCategoryEdgeUnknownCategory404(t *testing.T) {
	p, cs := pceSetup(t, true)
	assert.Equal(t, 404, projReq(p, "PATCH", pceByID(pceMissing), pceMe, pceBody).Code)
	assert.Equal(t, 404, projReq(p, "PATCH", pceByID(pceMissing), pceMe, "{garbage").Code, "load before decode")
	assert.Equal(t, 404, projReq(p, "DELETE", pceByID(pceMissing), pceMe, "").Code)
	assert.Equal(t, 0, cs.writes)

	p, cs = pceSetup(t, true)
	cs.nilGet = true
	assert.Equal(t, 404, projReq(p, "PATCH", pceByID(pceCategory), pceMe, pceBody).Code)
	assert.Equal(t, 404, projReq(p, "DELETE", pceByID(pceCategory), pceMe, "").Code)
	assert.Equal(t, 0, cs.writes)
}

// AC: malformed id is 400 before the store is touched.
func TestCategoryEdgeMalformedIDs400BeforeStore(t *testing.T) {
	for _, id := range []string{"bad-id", strings.Repeat("a", 25), strings.Repeat("a", 27), "pcecategory" + strings.Repeat("e", 14) + "_"} {
		p, cs := pceSetup(t, true)
		assert.Equal(t, 400, projReq(p, "PATCH", pceByID(id), pceMe, pceBody).Code, id)
		assert.Equal(t, 400, projReq(p, "DELETE", pceByID(id), pceMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "GET", "/api/v1/teams/"+id+"/product-categories", pceMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "POST", "/api/v1/teams/"+id+"/product-categories", pceMe, pceBody).Code, id)
		assert.Equal(t, 0, cs.calls, id)
	}
}

// AC: nil store 503 on every route; nil p.store (teamAccess) is 503 and never writes.
func TestCategoryEdgeNilStores503(t *testing.T) {
	for _, rt := range pceRoutes() {
		p, _ := pceSetup(t, true)
		p.productCategories = nil
		rec := projReq(p, rt.method, rt.path, pceMe, rt.body)
		assert.Equal(t, 503, rec.Code, rt.method)
		assert.Contains(t, rec.Body.String(), "not ready", rt.method)

		p, cs := pceSetup(t, true)
		p.store = nil
		assert.Equal(t, 503, projReq(p, rt.method, rt.path, pceMe, rt.body).Code, "nil p.store "+rt.method)
		assert.Equal(t, 0, cs.writes, "nil p.store never writes "+rt.method)
	}
}

// AC: strict decode on POST and PATCH.
func TestCategoryEdgeStrictDecode(t *testing.T) {
	for _, body := range []string{
		"",
		`{"name":"x","bogus":1}`,
		`{"name":"x","team_id":"` + teamID + `"}`,
		`{"name":"x","id":"` + pceNew + `"}`,
		`{"name":"x","create_at":5}`,
		`{"name":"x","update_at":5}`,
		`{"name":"x"}{}`,
		`{"name":"x"} trailing`,
		`{"name":"x"`,
		`{"name":1}`,
		`{"name":true}`,
		`{"name":{}}`,
		`{"name":["x"]}`,
		`[]`,
		`"x"`,
		`5`,
	} {
		p, cs := pceSetup(t, true)
		assert.Equal(t, 400, projReq(p, "POST", pceTeamPath, pceMe, body).Code, "post %q", body)
		assert.Nil(t, cs.created, body)
		assert.Equal(t, 400, projReq(p, "PATCH", pceByID(pceCategory), pceMe, body).Code, "patch %q", body)
		assert.Equal(t, 0, cs.writes, body)
	}
}

// A JSON null body decodes as an empty object: the empty name goes to the
// store, which owns name validation. Trailing whitespace is not trailing data.
func TestCategoryEdgeNullBodyAndTrailingWhitespace(t *testing.T) {
	p, cs := pceSetup(t, true)
	assert.Equal(t, 201, projReq(p, "POST", pceTeamPath, pceMe, `null`).Code)
	require.NotNil(t, cs.created)
	assert.Equal(t, "", cs.created.Name)
	assert.Equal(t, teamID, cs.created.TeamID)
	assert.Equal(t, 200, projReq(p, "PATCH", pceByID(pceCategory), pceMe, "{\"name\":\"y\"}\n\t ").Code)
	assert.Equal(t, "y", cs.renamedTo)
}

func TestCategoryEdgeBodyLimitBoundary(t *testing.T) {
	p, cs := pceSetup(t, true)
	assert.Equal(t, 201, projReq(p, "POST", pceTeamPath, pceMe, pceSizedBody(64<<10)).Code, "exactly 64 KiB")
	cs.created = nil
	assert.Equal(t, 413, projReq(p, "POST", pceTeamPath, pceMe, pceSizedBody(64<<10+1)).Code, "64 KiB + 1")
	assert.Nil(t, cs.created)
	assert.Equal(t, 200, projReq(p, "PATCH", pceByID(pceCategory), pceMe, pceSizedBody(64<<10)).Code)
	cs.renamedID = ""
	assert.Equal(t, 413, projReq(p, "PATCH", pceByID(pceCategory), pceMe, pceSizedBody(64<<10+1)).Code)
	assert.Equal(t, "", cs.renamedID)
}

// POST takes the team from the path only; PATCH renames the path id.
func TestCategoryEdgeTeamFromPathAndResponseShape(t *testing.T) {
	p, cs := pceSetup(t, true)
	rec := projReq(p, "POST", pceTeamPath, pceMe, `{"name":"Hats"}`)
	require.Equal(t, 201, rec.Code)
	assert.Equal(t, teamID, cs.created.TeamID)
	assert.Equal(t, "Hats", cs.created.Name)
	var got map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
	assert.Equal(t, pceNew, got["id"])
	assert.Equal(t, teamID, got["team_id"])
	for _, k := range []string{"id", "team_id", "name", "create_at", "update_at"} {
		assert.Contains(t, got, k)
	}
	assert.Len(t, got, 5)
	assert.NotContains(t, got, "TeamID")

	rec = projReq(p, "PATCH", pceByID(pceCategory), pceMe, `{"name":"Caps"}`)
	require.Equal(t, 200, rec.Code)
	assert.Equal(t, pceCategory, cs.renamedID)
	assert.Equal(t, "Caps", cs.renamedTo)
	assert.Contains(t, rec.Body.String(), `"name":"Caps"`)
	assert.Contains(t, rec.Body.String(), `"team_id":"`+teamID+`"`)

	rec = projReq(p, "DELETE", pceByID(pceCategory), pceMe, "")
	assert.Equal(t, 204, rec.Code)
	assert.Equal(t, 0, rec.Body.Len())
}

func TestCategoryEdgeListShape(t *testing.T) {
	p, cs := pceSetup(t, true)
	rec := projReq(p, "GET", pceTeamPath, pceMe, "")
	assert.Equal(t, 200, rec.Code)
	assert.JSONEq(t, `[]`, rec.Body.String(), "nil list is []")
	cs.list = []*store.ProductCategory{}
	assert.JSONEq(t, `[]`, projReq(p, "GET", pceTeamPath, pceMe, "").Body.String())
	cs.list = []*store.ProductCategory{{ID: pceCategory, TeamID: teamID, Name: "Shirts", CreateAt: 1, UpdateAt: 2}}
	assert.JSONEq(t, `[{"id":"`+pceCategory+`","team_id":"`+teamID+`","name":"Shirts","create_at":1,"update_at":2}]`,
		projReq(p, "GET", pceTeamPath, pceMe, "").Body.String())
}

// AC: store errors map through writeStoreError on every route.
func TestCategoryEdgeStoreErrorsMap(t *testing.T) {
	for _, c := range []struct {
		err  error
		code int
	}{{store.ErrInvalid, 400}, {store.ErrNotFound, 404}, {store.ErrConflict, 409}, {store.ErrRetry, 409}, {errors.New("boom"), 500}} {
		p, cs := pceSetup(t, true)
		cs.listErr, cs.createErr, cs.renameErr, cs.delErr = c.err, c.err, c.err, c.err
		assert.Equal(t, c.code, projReq(p, "GET", pceTeamPath, pceMe, "").Code, "list %v", c.err)
		assert.Equal(t, c.code, projReq(p, "POST", pceTeamPath, pceMe, pceBody).Code, "create %v", c.err)
		assert.Equal(t, c.code, projReq(p, "PATCH", pceByID(pceCategory), pceMe, pceBody).Code, "rename %v", c.err)
		assert.Equal(t, c.code, projReq(p, "DELETE", pceByID(pceCategory), pceMe, "").Code, "delete %v", c.err)
	}
	p, cs := pceSetup(t, true)
	cs.delErr = store.ErrRetry
	assert.Contains(t, projReq(p, "DELETE", pceByID(pceCategory), pceMe, "").Body.String(), "please retry")
}

func TestCategoryEdgeMessagesPassThroughAndInternalHidden(t *testing.T) {
	p, cs := pceSetup(t, true)
	cs.createErr = fmt.Errorf("%w: name already used", store.ErrConflict)
	cs.delErr = fmt.Errorf("%w: category has products", store.ErrConflict)
	cs.renameErr = fmt.Errorf("%w: name must be 1-100 characters", store.ErrInvalid)
	assert.Contains(t, projReq(p, "POST", pceTeamPath, pceMe, pceBody).Body.String(), "name already used")
	rec := projReq(p, "DELETE", pceByID(pceCategory), pceMe, "")
	assert.Equal(t, 409, rec.Code)
	assert.Contains(t, rec.Body.String(), "category has products")
	assert.Contains(t, projReq(p, "PATCH", pceByID(pceCategory), pceMe, pceBody).Body.String(), "name must be 1-100")

	p, cs = pceSetup(t, true)
	cs.getErr = errors.New("db down secret")
	rec = projReq(p, "PATCH", pceByID(pceCategory), pceMe, pceBody)
	assert.Equal(t, 500, rec.Code)
	assert.NotContains(t, rec.Body.String(), "db down")
	assert.Equal(t, 500, projReq(p, "DELETE", pceByID(pceCategory), pceMe, "").Code)
	assert.Equal(t, 0, cs.writes)
}

// Unlisted methods are 405 from route(), before auth and before the store.
func TestCategoryEdgeWrongMethod405(t *testing.T) {
	for _, rt := range []pceRoute{
		{"PUT", pceTeamPath, pceBody},
		{"PATCH", pceTeamPath, pceBody},
		{"DELETE", pceTeamPath, ""},
		{"GET", pceByID(pceCategory), ""},
		{"PUT", pceByID(pceCategory), pceBody},
		{"POST", pceByID(pceCategory), pceBody},
	} {
		p, cs := pceSetup(t, true)
		assert.Equal(t, 405, projReq(p, rt.method, rt.path, pceMe, rt.body).Code, rt.method+" "+rt.path)
		assert.Equal(t, 405, projReq(p, rt.method, rt.path, "", rt.body).Code, "no user "+rt.method+" "+rt.path)
		assert.Equal(t, 0, cs.calls)
	}
}
