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
	preMe      = "preme" + strings.Repeat("a", 21)
	preTeam2   = "preteam2" + strings.Repeat("d", 18)
	preProduct = "preproduct" + strings.Repeat("e", 16)
	preForeign = "preforeign" + strings.Repeat("f", 16)
	preMissing = "premissing" + strings.Repeat("g", 16)
	preNew     = "prenew" + strings.Repeat("h", 20)
	preCat     = "precat" + strings.Repeat("i", 20)
)

// preStore is a product store fake that counts every call.
type preStore struct {
	calls, writes                              int
	list                                       []*store.Product
	listErr, getErr, createErr, putErr, delErr error
	nilGet                                     bool
	created                                    *store.Product
	putID                                      string
	put                                        *store.Product
	deleted                                    string
}

func (f *preStore) ListProducts(_ context.Context, _ string) ([]*store.Product, error) {
	f.calls++
	return f.list, f.listErr
}

func (f *preStore) GetProduct(_ context.Context, id string) (*store.Product, error) {
	f.calls++
	if f.getErr != nil {
		return nil, f.getErr
	}
	if f.nilGet {
		return nil, nil
	}
	switch id {
	case preProduct:
		return &store.Product{ID: id, TeamID: teamID, CategoryID: preCat, Name: "Tee", Variants: []*store.ProductVariant{}}, nil
	case preForeign:
		return &store.Product{ID: id, TeamID: preTeam2, Name: "SecretTee", Variants: []*store.ProductVariant{}}, nil
	}
	return nil, store.ErrNotFound
}

func (f *preStore) CreateProduct(_ context.Context, p *store.Product) error {
	f.calls++
	f.writes++
	if f.createErr != nil {
		return f.createErr
	}
	p.ID = preNew
	f.created = p
	return nil
}

func (f *preStore) PutProduct(_ context.Context, id string, in *store.Product) (*store.Product, error) {
	f.calls++
	f.writes++
	if f.putErr != nil {
		return nil, f.putErr
	}
	f.putID, f.put = id, in
	// Like the real store: team comes from the stored row, never from in.
	return &store.Product{ID: id, TeamID: teamID, CategoryID: in.CategoryID, Name: in.Name, Variants: in.Variants}, nil
}

func (f *preStore) DeleteProduct(_ context.Context, id string) error {
	f.calls++
	f.writes++
	if f.delErr != nil {
		return f.delErr
	}
	f.deleted = id
	return nil
}

// preSetup builds a plugin where preMe is a plain member of teamID when member
// is true, and never a member of preTeam2.
func preSetup(t *testing.T, member bool) (*Plugin, *preStore) {
	t.Helper()
	p, api := apiPlugin(t)
	ps := &preStore{}
	p.products = ps
	p.store = &fakeStore{}
	api.On("HasPermissionToTeam", preMe, teamID, model.PermissionViewTeam).Return(member).Maybe()
	api.On("HasPermissionToTeam", preMe, preTeam2, model.PermissionViewTeam).Return(false).Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	return p, ps
}

const preTeamPath = "/api/v1/teams/" + teamID + "/products"

func preByID(id string) string { return "/api/v1/products/" + id }

var preBody = `{"name":"Tee","category_id":"` + preCat + `","variants":[{"name":"Red","sku":"R1"}]}`

type preRoute struct{ method, path, body string }

func preRoutes() []preRoute {
	return []preRoute{
		{"GET", preTeamPath, ""},
		{"POST", preTeamPath, preBody},
		{"PUT", preByID(preProduct), preBody},
		{"DELETE", preByID(preProduct), ""},
	}
}

// preSizedBody returns a valid product body exactly n bytes long.
func preSizedBody(n int) string {
	head, tail := `{"category_id":"`+preCat+`","name":"`, `"}`
	return head + strings.Repeat("a", n-len(head)-len(tail)) + tail
}

func TestProductEdgeIDsAreValid(t *testing.T) {
	for _, id := range []string{preMe, preTeam2, preProduct, preForeign, preMissing, preNew, preCat} {
		assert.True(t, model.IsValidId(id), id)
	}
	assert.Len(t, preSizedBody(64<<10), 64<<10)
}

// AC: member 2xx on all four routes; any member may write.
func TestProductEdgePlainMemberMayWriteEverything(t *testing.T) {
	p, ps := preSetup(t, true)
	want := map[string]int{"GET": 200, "POST": 201, "PUT": 200, "DELETE": 204}
	for _, rt := range preRoutes() {
		assert.Equal(t, want[rt.method], projReq(p, rt.method, rt.path, preMe, rt.body).Code, rt.method)
	}
	require.NotNil(t, ps.created)
	assert.Equal(t, preProduct, ps.putID)
	assert.Equal(t, preProduct, ps.deleted)
}

func TestProductEdgeNoUserIs401BeforeStore(t *testing.T) {
	for _, rt := range preRoutes() {
		p, ps := preSetup(t, true)
		assert.Equal(t, 401, projReq(p, rt.method, rt.path, "", rt.body).Code, rt.method)
		assert.Equal(t, 401, projReq(p, rt.method, rt.path, " \t", rt.body).Code, "blank "+rt.method)
		assert.Equal(t, 0, ps.calls, rt.method)
	}
}

// AC: non-member 403 on every route; team routes refuse before the body is read.
func TestProductEdgeNonMember403BeforeDecode(t *testing.T) {
	p, ps := preSetup(t, false)
	assert.Equal(t, 403, projReq(p, "GET", preTeamPath, preMe, "").Code)
	for _, body := range []string{preBody, "", "{garbage", `{"team_id":"x"}`, preSizedBody(64<<10 + 1)} {
		assert.Equal(t, 403, projReq(p, "POST", preTeamPath, preMe, body).Code, "post %.20q", body)
	}
	assert.Equal(t, 0, ps.calls)
	assert.Equal(t, 403, projReq(p, "PUT", preByID(preProduct), preMe, "{garbage").Code)
	assert.Equal(t, 403, projReq(p, "DELETE", preByID(preProduct), preMe, "").Code)
	assert.Equal(t, 0, ps.writes)
	assert.Equal(t, 2, ps.calls, "only the two loads")
}

// AC: another team's product is 403 on by-id routes; nothing written, nothing leaked.
func TestProductEdgeForeignProduct403(t *testing.T) {
	p, ps := preSetup(t, true)
	rec := projReq(p, "PUT", preByID(preForeign), preMe, preBody)
	assert.Equal(t, 403, rec.Code)
	assert.NotContains(t, rec.Body.String(), "SecretTee")
	assert.Equal(t, 403, projReq(p, "PUT", preByID(preForeign), preMe, "{garbage").Code, "access before decode")
	assert.Equal(t, 403, projReq(p, "DELETE", preByID(preForeign), preMe, "").Code)
	assert.Equal(t, 0, ps.writes)
	assert.Nil(t, ps.put)
	assert.Equal(t, "", ps.deleted)
}

func TestProductEdgeForeignTeamPath403(t *testing.T) {
	p, ps := preSetup(t, true)
	path := "/api/v1/teams/" + preTeam2 + "/products"
	assert.Equal(t, 403, projReq(p, "GET", path, preMe, "").Code)
	assert.Equal(t, 403, projReq(p, "POST", path, preMe, preBody).Code)
	assert.Equal(t, 0, ps.calls)
}

// AC: unknown product 404 before any write; a nil row without error is 404 too.
func TestProductEdgeUnknownProduct404(t *testing.T) {
	p, ps := preSetup(t, true)
	assert.Equal(t, 404, projReq(p, "PUT", preByID(preMissing), preMe, preBody).Code)
	assert.Equal(t, 404, projReq(p, "PUT", preByID(preMissing), preMe, "{garbage").Code, "load before decode")
	assert.Equal(t, 404, projReq(p, "DELETE", preByID(preMissing), preMe, "").Code)
	assert.Equal(t, 0, ps.writes)

	p, ps = preSetup(t, true)
	ps.nilGet = true
	assert.Equal(t, 404, projReq(p, "PUT", preByID(preProduct), preMe, preBody).Code)
	assert.Equal(t, 404, projReq(p, "DELETE", preByID(preProduct), preMe, "").Code)
	assert.Equal(t, 0, ps.writes)
}

// AC: malformed id is 400 before the store is touched.
func TestProductEdgeMalformedIDs400BeforeStore(t *testing.T) {
	for _, id := range []string{"bad-id", strings.Repeat("a", 25), strings.Repeat("a", 27), "preproduct" + strings.Repeat("e", 15) + "-"} {
		p, ps := preSetup(t, true)
		assert.Equal(t, 400, projReq(p, "PUT", preByID(id), preMe, preBody).Code, id)
		assert.Equal(t, 400, projReq(p, "DELETE", preByID(id), preMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "GET", "/api/v1/teams/"+id+"/products", preMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "POST", "/api/v1/teams/"+id+"/products", preMe, preBody).Code, id)
		assert.Equal(t, 0, ps.calls, id)
	}
}

// AC: nil store 503 on every route; nil p.store (teamAccess) is 503 and never writes.
func TestProductEdgeNilStores503(t *testing.T) {
	for _, rt := range preRoutes() {
		p, _ := preSetup(t, true)
		p.products = nil
		rec := projReq(p, rt.method, rt.path, preMe, rt.body)
		assert.Equal(t, 503, rec.Code, rt.method)
		assert.Contains(t, rec.Body.String(), "not ready", rt.method)

		p, ps := preSetup(t, true)
		p.store = nil
		assert.Equal(t, 503, projReq(p, rt.method, rt.path, preMe, rt.body).Code, "nil p.store "+rt.method)
		assert.Equal(t, 0, ps.writes, "nil p.store never writes "+rt.method)
	}
}

// AC: strict decode on POST and PUT, including inside variants.
func TestProductEdgeStrictDecode(t *testing.T) {
	for _, body := range []string{
		"",
		`{"name":"x","bogus":1}`,
		`{"name":"x","team_id":"` + teamID + `"}`,
		`{"name":"x","id":"` + preNew + `"}`,
		`{"name":"x","create_at":5}`,
		`{"name":"x","update_at":5}`,
		`{"name":"x","variants":[{"name":"a","position":1}]}`,
		`{"name":"x","variants":[{"name":"a","product_id":"` + preProduct + `"}]}`,
		`{"name":"x","variants":[{"name":"a","price":5}]}`,
		`{"name":"x"}{}`,
		`{"name":"x"} trailing`,
		`{"name":"x"`,
		`{"name":1}`,
		`{"category_id":7}`,
		`{"variants":{}}`,
		`{"variants":"a"}`,
		`{"variants":[1]}`,
		`{"variants":[{"sku":5}]}`,
		`{"variants":[{"id":5}]}`,
		`[]`,
		`"x"`,
	} {
		p, ps := preSetup(t, true)
		assert.Equal(t, 400, projReq(p, "POST", preTeamPath, preMe, body).Code, "post %q", body)
		assert.Nil(t, ps.created, body)
		assert.Equal(t, 400, projReq(p, "PUT", preByID(preProduct), preMe, body).Code, "put %q", body)
		assert.Equal(t, 0, ps.writes, body)
	}
}

// A JSON null body decodes as an empty object and reaches the store, which owns
// field validation; variants still arrive as [] and team still from the path.
func TestProductEdgeNullBody(t *testing.T) {
	p, ps := preSetup(t, true)
	assert.Equal(t, 201, projReq(p, "POST", preTeamPath, preMe, `null`).Code)
	require.NotNil(t, ps.created)
	assert.Equal(t, teamID, ps.created.TeamID)
	assert.NotNil(t, ps.created.Variants)
	assert.Empty(t, ps.created.Variants)
	assert.Equal(t, 200, projReq(p, "PUT", preByID(preProduct), preMe, `null`).Code)
	assert.NotNil(t, ps.put.Variants)
}

func TestProductEdgeBodyLimitBoundary(t *testing.T) {
	p, ps := preSetup(t, true)
	assert.Equal(t, 201, projReq(p, "POST", preTeamPath, preMe, preSizedBody(64<<10)).Code, "exactly 64 KiB")
	ps.created = nil
	assert.Equal(t, 413, projReq(p, "POST", preTeamPath, preMe, preSizedBody(64<<10+1)).Code, "64 KiB + 1")
	assert.Nil(t, ps.created)
	assert.Equal(t, 200, projReq(p, "PUT", preByID(preProduct), preMe, preSizedBody(64<<10)).Code)
	ps.put = nil
	assert.Equal(t, 413, projReq(p, "PUT", preByID(preProduct), preMe, preSizedBody(64<<10+1)).Code)
	assert.Nil(t, ps.put)
}

// AC: POST clears every client variant id, keeps order, and takes the team from the path.
func TestProductEdgeCreateClearsVariantIDsTeamFromPath(t *testing.T) {
	p, ps := preSetup(t, true)
	rec := projReq(p, "POST", preTeamPath, preMe, `{"name":"Tee","category_id":"`+preCat+`","variants":[`+
		`{"id":"`+preProduct+`","name":"Red","sku":"R1"},{"id":"v2","name":"Blue","sku":""},{"name":"Green","sku":"G1"}]}`)
	require.Equal(t, 201, rec.Code)
	assert.Equal(t, teamID, ps.created.TeamID)
	assert.Equal(t, "Tee", ps.created.Name)
	assert.Equal(t, preCat, ps.created.CategoryID)
	require.Len(t, ps.created.Variants, 3)
	for i, want := range []struct{ name, sku string }{{"Red", "R1"}, {"Blue", ""}, {"Green", "G1"}} {
		v := ps.created.Variants[i]
		assert.Equal(t, "", v.ID, i)
		assert.Equal(t, "", v.ProductID, i)
		assert.Equal(t, 0, v.Position, i)
		assert.Equal(t, want.name, v.Name, i)
		assert.Equal(t, want.sku, v.SKU, i)
	}
	assert.NotContains(t, rec.Body.String(), `"id":"v2"`)
}

// AC: PUT passes variant ids through as sent ("" = new) and never sets a team.
func TestProductEdgePutPassesIDsAndNoTeam(t *testing.T) {
	p, ps := preSetup(t, true)
	rec := projReq(p, "PUT", preByID(preProduct), preMe, `{"name":"Tee2","category_id":"c2","variants":[`+
		`{"id":"v1","name":"A","sku":"S1"},{"id":"","name":"B","sku":"S2"},{"name":"C"}]}`)
	require.Equal(t, 200, rec.Code)
	assert.Equal(t, preProduct, ps.putID)
	assert.Equal(t, "", ps.put.TeamID, "team comes from the stored product, not the request")
	assert.Equal(t, "", ps.put.ID)
	assert.Equal(t, "Tee2", ps.put.Name)
	assert.Equal(t, "c2", ps.put.CategoryID)
	require.Len(t, ps.put.Variants, 3)
	assert.Equal(t, []string{"v1", "", ""}, []string{ps.put.Variants[0].ID, ps.put.Variants[1].ID, ps.put.Variants[2].ID})
	assert.Equal(t, "S2", ps.put.Variants[1].SKU)
	assert.Equal(t, "C", ps.put.Variants[2].Name)
	var got store.Product
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
	assert.Equal(t, teamID, got.TeamID)
	assert.Len(t, got.Variants, 3)
}

// AC: missing or null variants reach the store as an empty slice and answer "variants":[].
func TestProductEdgeMissingVariantsIsEmptySlice(t *testing.T) {
	for _, body := range []string{`{"name":"Tee","category_id":"c1"}`, `{"name":"Tee","category_id":"c1","variants":null}`, `{"name":"Tee","category_id":"c1","variants":[]}`} {
		p, ps := preSetup(t, true)
		rec := projReq(p, "POST", preTeamPath, preMe, body)
		require.Equal(t, 201, rec.Code, body)
		assert.NotNil(t, ps.created.Variants, body)
		assert.Empty(t, ps.created.Variants, body)
		assert.Contains(t, rec.Body.String(), `"variants":[]`, body)
		assert.NotContains(t, rec.Body.String(), `"variants":null`, body)

		rec = projReq(p, "PUT", preByID(preProduct), preMe, body)
		require.Equal(t, 200, rec.Code, body)
		assert.NotNil(t, ps.put.Variants, body)
		assert.Contains(t, rec.Body.String(), `"variants":[]`, body)
	}
}

func TestProductEdgeResponseSnakeCase(t *testing.T) {
	p, _ := preSetup(t, true)
	rec := projReq(p, "POST", preTeamPath, preMe, preBody)
	require.Equal(t, 201, rec.Code)
	var got map[string]any
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &got))
	for _, k := range []string{"id", "team_id", "category_id", "name", "variants", "create_at", "update_at"} {
		assert.Contains(t, got, k)
	}
	assert.Len(t, got, 7)
	assert.Equal(t, preNew, got["id"])
	assert.Equal(t, teamID, got["team_id"])
	vs, ok := got["variants"].([]any)
	require.True(t, ok)
	require.Len(t, vs, 1)
	v := vs[0].(map[string]any)
	for _, k := range []string{"id", "product_id", "name", "sku", "position"} {
		assert.Contains(t, v, k)
	}
	assert.Len(t, v, 5)
	assert.Equal(t, "R1", v["sku"])
	for _, k := range []string{"TeamID", "CategoryID", "SKU", "ProductID"} {
		assert.NotContains(t, rec.Body.String(), `"`+k+`"`)
	}
	rec = projReq(p, "DELETE", preByID(preProduct), preMe, "")
	assert.Equal(t, 204, rec.Code)
	assert.Equal(t, 0, rec.Body.Len())
}

func TestProductEdgeListShape(t *testing.T) {
	p, ps := preSetup(t, true)
	assert.JSONEq(t, `[]`, projReq(p, "GET", preTeamPath, preMe, "").Body.String(), "nil list is []")
	ps.list = []*store.Product{{ID: preProduct, TeamID: teamID, CategoryID: preCat, Name: "Tee", Variants: []*store.ProductVariant{
		{ID: "v1", ProductID: preProduct, Name: "Red", SKU: "R1", Position: 0},
	}, CreateAt: 1, UpdateAt: 2}}
	assert.JSONEq(t, `[{"id":"`+preProduct+`","team_id":"`+teamID+`","category_id":"`+preCat+`","name":"Tee","variants":[`+
		`{"id":"v1","product_id":"`+preProduct+`","name":"Red","sku":"R1","position":0}],"create_at":1,"update_at":2}]`,
		projReq(p, "GET", preTeamPath, preMe, "").Body.String())
}

// AC: store errors map through writeStoreError on every route.
func TestProductEdgeStoreErrorsMap(t *testing.T) {
	for _, c := range []struct {
		err  error
		code int
	}{{store.ErrInvalid, 400}, {store.ErrNotFound, 404}, {store.ErrConflict, 409}, {store.ErrRetry, 409}, {errors.New("boom"), 500}} {
		p, ps := preSetup(t, true)
		ps.listErr, ps.createErr, ps.putErr, ps.delErr = c.err, c.err, c.err, c.err
		assert.Equal(t, c.code, projReq(p, "GET", preTeamPath, preMe, "").Code, "list %v", c.err)
		assert.Equal(t, c.code, projReq(p, "POST", preTeamPath, preMe, preBody).Code, "create %v", c.err)
		assert.Equal(t, c.code, projReq(p, "PUT", preByID(preProduct), preMe, preBody).Code, "put %v", c.err)
		assert.Equal(t, c.code, projReq(p, "DELETE", preByID(preProduct), preMe, "").Code, "delete %v", c.err)
	}
	p, ps := preSetup(t, true)
	ps.putErr = store.ErrRetry
	assert.Contains(t, projReq(p, "PUT", preByID(preProduct), preMe, preBody).Body.String(), "please retry")
}

func TestProductEdgeMessagesPassThroughAndInternalHidden(t *testing.T) {
	p, ps := preSetup(t, true)
	ps.createErr = fmt.Errorf("%w: category belongs to another team", store.ErrInvalid)
	ps.putErr = fmt.Errorf("%w: sku already used", store.ErrConflict)
	rec := projReq(p, "POST", preTeamPath, preMe, preBody)
	assert.Equal(t, 400, rec.Code)
	assert.Contains(t, rec.Body.String(), "category belongs to another team")
	rec = projReq(p, "PUT", preByID(preProduct), preMe, preBody)
	assert.Equal(t, 409, rec.Code)
	assert.Contains(t, rec.Body.String(), "sku already used")

	p, ps = preSetup(t, true)
	ps.getErr = errors.New("db down secret")
	rec = projReq(p, "PUT", preByID(preProduct), preMe, preBody)
	assert.Equal(t, 500, rec.Code)
	assert.NotContains(t, rec.Body.String(), "db down")
	assert.Equal(t, 500, projReq(p, "DELETE", preByID(preProduct), preMe, "").Code)
	assert.Equal(t, 0, ps.writes)
}

// Unlisted methods are 405 from route(), before auth and before the store.
// PATCH is not a product route: products are replaced with PUT.
func TestProductEdgeWrongMethod405(t *testing.T) {
	for _, rt := range []preRoute{
		{"PUT", preTeamPath, preBody},
		{"PATCH", preTeamPath, preBody},
		{"DELETE", preTeamPath, ""},
		{"GET", preByID(preProduct), ""},
		{"PATCH", preByID(preProduct), `{"name":"x","team_id":"` + teamID + `"}`},
		{"POST", preByID(preProduct), preBody},
	} {
		p, ps := preSetup(t, true)
		assert.Equal(t, 405, projReq(p, rt.method, rt.path, preMe, rt.body).Code, rt.method+" "+rt.path)
		assert.Equal(t, 405, projReq(p, rt.method, rt.path, "", rt.body).Code, "no user "+rt.method+" "+rt.path)
		assert.Equal(t, 0, ps.calls)
	}
}
