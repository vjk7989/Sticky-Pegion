package main

import (
	"context"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const prProduct = "prproductprproductprpro111"
const prForeign = "prforeignprforeignprfor111"

type fakeProducts struct {
	created *store.Product
	put     *store.Product
	deleted string
	err     error
}

func (f *fakeProducts) ListProducts(_ context.Context, _ string) ([]*store.Product, error) {
	return nil, f.err
}

func (f *fakeProducts) GetProduct(_ context.Context, id string) (*store.Product, error) {
	switch id {
	case prProduct:
		return &store.Product{ID: id, TeamID: teamID}, nil
	case prForeign:
		return &store.Product{ID: id, TeamID: "otherteamotherteamotherte1"}, nil
	}
	return nil, store.ErrNotFound
}

func (f *fakeProducts) CreateProduct(_ context.Context, p *store.Product) error {
	if f.err != nil {
		return f.err
	}
	p.ID = "newproductnewproductnewp11"
	f.created = p
	return nil
}

func (f *fakeProducts) PutProduct(_ context.Context, id string, in *store.Product) (*store.Product, error) {
	if f.err != nil {
		return nil, f.err
	}
	f.put = in
	return &store.Product{ID: id, TeamID: teamID, Name: in.Name}, nil
}

func (f *fakeProducts) DeleteProduct(_ context.Context, id string) error {
	if f.err != nil {
		return f.err
	}
	f.deleted = id
	return nil
}

func productPlugin(t *testing.T, isMember bool) (*Plugin, *fakeProducts) {
	t.Helper()
	p, api := apiPlugin(t)
	fp := &fakeProducts{}
	p.products = fp
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(isMember).Maybe()
	api.On("HasPermissionToTeam", "u1", "otherteamotherteamotherte1", model.PermissionViewTeam).Return(false).Maybe()
	return p, fp
}

const productTeamPath = "/api/v1/teams/" + teamID + "/products"

func TestProductsMemberCRUD(t *testing.T) {
	p, fp := productPlugin(t, true)
	rec := projReq(p, "GET", productTeamPath, "u1", "")
	assert.Equal(t, 200, rec.Code)
	assert.JSONEq(t, `[]`, rec.Body.String())
	require.Equal(t, 201, projReq(p, "POST", productTeamPath, "u1", `{"name":"Tee","category_id":"c1","variants":[{"id":"ignored","name":"Red","sku":"R1"}]}`).Code)
	assert.Equal(t, teamID, fp.created.TeamID)
	assert.Equal(t, "c1", fp.created.CategoryID)
	require.Len(t, fp.created.Variants, 1)
	assert.Equal(t, "", fp.created.Variants[0].ID)
	assert.Equal(t, "R1", fp.created.Variants[0].SKU)
	assert.Equal(t, 200, projReq(p, "PUT", "/api/v1/products/"+prProduct, "u1", `{"name":"T","category_id":"c1","variants":[{"id":"v1","name":"A","sku":"S"}]}`).Code)
	assert.Equal(t, "T", fp.put.Name)
	assert.Equal(t, "v1", fp.put.Variants[0].ID)
	assert.Equal(t, 204, projReq(p, "DELETE", "/api/v1/products/"+prProduct, "u1", "").Code)
	assert.Equal(t, prProduct, fp.deleted)
}

func TestProductsNilVariantsBecomeEmptySlice(t *testing.T) {
	p, fp := productPlugin(t, true)
	require.Equal(t, 201, projReq(p, "POST", productTeamPath, "u1", `{"name":"Tee","category_id":"c1"}`).Code)
	assert.NotNil(t, fp.created.Variants)
	assert.Empty(t, fp.created.Variants)
}

func TestProductsBadInput(t *testing.T) {
	p, fp := productPlugin(t, true)
	assert.Equal(t, 400, projReq(p, "POST", productTeamPath, "u1", `{"name":"x","bogus":1}`).Code)
	assert.Equal(t, 400, projReq(p, "POST", productTeamPath, "u1", `{"name":"x","team_id":"`+teamID+`"}`).Code)
	assert.Equal(t, 400, projReq(p, "PUT", "/api/v1/products/"+prProduct, "u1", `{"name":"x","team_id":"`+teamID+`"}`).Code)
	assert.Equal(t, 413, projReq(p, "POST", productTeamPath, "u1", `{"name":"`+strings.Repeat("a", 64<<10)+`"}`).Code)
	assert.Nil(t, fp.created)
	assert.Equal(t, 400, projReq(p, "PUT", "/api/v1/products/bad-id", "u1", `{"name":"x"}`).Code)
	assert.Equal(t, 400, projReq(p, "DELETE", "/api/v1/products/bad-id", "u1", "").Code)
	assert.Nil(t, fp.put)
	assert.Equal(t, 404, projReq(p, "PUT", "/api/v1/products/"+model.NewId(), "u1", `{"name":"x"}`).Code)
}

func TestProductsNonMemberForeignAndNilStore(t *testing.T) {
	p, fp := productPlugin(t, false)
	assert.Equal(t, 403, projReq(p, "GET", productTeamPath, "u1", "").Code)
	assert.Equal(t, 403, projReq(p, "POST", productTeamPath, "u1", `{"name":"x"}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", "/api/v1/products/"+prProduct, "u1", "").Code)
	assert.Equal(t, "", fp.deleted)

	p, fp = productPlugin(t, true)
	assert.Equal(t, 403, projReq(p, "PUT", "/api/v1/products/"+prForeign, "u1", `{"name":"x"}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", "/api/v1/products/"+prForeign, "u1", "").Code)
	assert.Nil(t, fp.put)
	assert.Equal(t, "", fp.deleted)

	p.products = nil
	assert.Equal(t, 503, projReq(p, "GET", productTeamPath, "u1", "").Code)
}

func TestProductsStoreErrors(t *testing.T) {
	p, fp := productPlugin(t, true)
	for _, tc := range []struct {
		err  error
		code int
	}{{store.ErrConflict, 409}, {store.ErrInvalid, 400}, {store.ErrNotFound, 404}} {
		fp.err = tc.err
		assert.Equal(t, tc.code, projReq(p, "POST", productTeamPath, "u1", `{"name":"x"}`).Code)
		assert.Equal(t, tc.code, projReq(p, "PUT", "/api/v1/products/"+prProduct, "u1", `{"name":"x"}`).Code)
		assert.Equal(t, tc.code, projReq(p, "DELETE", "/api/v1/products/"+prProduct, "u1", "").Code)
		assert.Equal(t, tc.code, projReq(p, "GET", productTeamPath, "u1", "").Code)
	}
}
