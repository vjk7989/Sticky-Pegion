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

const pcCategory = "pccategorypccategorypcc111"
const pcForeign = "pcforeignpcforeignpcfor111"

type fakeCategories struct {
	created *store.ProductCategory
	renamed string
	deleted string
	err     error
}

func (f *fakeCategories) ListCategories(_ context.Context, _ string) ([]*store.ProductCategory, error) {
	return nil, f.err
}

func (f *fakeCategories) GetCategory(_ context.Context, id string) (*store.ProductCategory, error) {
	switch id {
	case pcCategory:
		return &store.ProductCategory{ID: id, TeamID: teamID}, nil
	case pcForeign:
		return &store.ProductCategory{ID: id, TeamID: "otherteamotherteamotherte1"}, nil
	}
	return nil, store.ErrNotFound
}

func (f *fakeCategories) CreateCategory(_ context.Context, c *store.ProductCategory) error {
	if f.err != nil {
		return f.err
	}
	c.ID = "newcategorynewcategorynw1"
	f.created = c
	return nil
}

func (f *fakeCategories) RenameCategory(_ context.Context, id, name string) (*store.ProductCategory, error) {
	if f.err != nil {
		return nil, f.err
	}
	f.renamed = name
	return &store.ProductCategory{ID: id, TeamID: teamID, Name: name}, nil
}

func (f *fakeCategories) DeleteCategory(_ context.Context, id string) error {
	if f.err != nil {
		return f.err
	}
	f.deleted = id
	return nil
}

func categoryPlugin(t *testing.T, isMember bool) (*Plugin, *fakeCategories) {
	t.Helper()
	p, api := apiPlugin(t)
	fc := &fakeCategories{}
	p.productCategories = fc
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(isMember).Maybe()
	api.On("HasPermissionToTeam", "u1", "otherteamotherteamotherte1", model.PermissionViewTeam).Return(false).Maybe()
	return p, fc
}

const categoryTeamPath = "/api/v1/teams/" + teamID + "/product-categories"

func TestCategoriesMemberCRUD(t *testing.T) {
	p, fc := categoryPlugin(t, true)
	rec := projReq(p, "GET", categoryTeamPath, "u1", "")
	assert.Equal(t, 200, rec.Code)
	assert.JSONEq(t, `[]`, rec.Body.String())
	require.Equal(t, 201, projReq(p, "POST", categoryTeamPath, "u1", `{"name":"Shirts"}`).Code)
	assert.Equal(t, teamID, fc.created.TeamID)
	assert.Equal(t, "Shirts", fc.created.Name)
	assert.Equal(t, 200, projReq(p, "PATCH", "/api/v1/product-categories/"+pcCategory, "u1", `{"name":"Tops"}`).Code)
	assert.Equal(t, "Tops", fc.renamed)
	assert.Equal(t, 204, projReq(p, "DELETE", "/api/v1/product-categories/"+pcCategory, "u1", "").Code)
	assert.Equal(t, pcCategory, fc.deleted)
}

func TestCategoriesBadInput(t *testing.T) {
	p, fc := categoryPlugin(t, true)
	assert.Equal(t, 400, projReq(p, "POST", categoryTeamPath, "u1", `{"name":"x","bogus":1}`).Code)
	assert.Equal(t, 413, projReq(p, "POST", categoryTeamPath, "u1", `{"name":"`+strings.Repeat("a", 64<<10)+`"}`).Code)
	assert.Nil(t, fc.created)
	assert.Equal(t, 400, projReq(p, "PATCH", "/api/v1/product-categories/bad-id", "u1", `{"name":"x"}`).Code)
	assert.Equal(t, 400, projReq(p, "PATCH", "/api/v1/product-categories/"+pcCategory, "u1", `{"name":"x","bogus":1}`).Code)
	assert.Equal(t, "", fc.renamed)
	assert.Equal(t, 404, projReq(p, "PATCH", "/api/v1/product-categories/"+model.NewId(), "u1", `{"name":"x"}`).Code)
}

func TestCategoriesNonMemberForeignAndNilStore(t *testing.T) {
	p, fc := categoryPlugin(t, false)
	assert.Equal(t, 403, projReq(p, "GET", categoryTeamPath, "u1", "").Code)
	assert.Equal(t, 403, projReq(p, "POST", categoryTeamPath, "u1", `{"name":"x"}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", "/api/v1/product-categories/"+pcCategory, "u1", "").Code)
	assert.Equal(t, "", fc.deleted)

	p, fc = categoryPlugin(t, true)
	assert.Equal(t, 403, projReq(p, "DELETE", "/api/v1/product-categories/"+pcForeign, "u1", "").Code)
	assert.Equal(t, 403, projReq(p, "PATCH", "/api/v1/product-categories/"+pcForeign, "u1", `{"name":"x"}`).Code)
	assert.Equal(t, "", fc.deleted)
	assert.Equal(t, "", fc.renamed)

	p.productCategories = nil
	assert.Equal(t, 503, projReq(p, "GET", categoryTeamPath, "u1", "").Code)
}

func TestCategoriesStoreErrors(t *testing.T) {
	p, fc := categoryPlugin(t, true)
	fc.err = store.ErrConflict
	assert.Equal(t, 409, projReq(p, "POST", categoryTeamPath, "u1", `{"name":"x"}`).Code)
	assert.Equal(t, 409, projReq(p, "PATCH", "/api/v1/product-categories/"+pcCategory, "u1", `{"name":"x"}`).Code)
	assert.Equal(t, 409, projReq(p, "DELETE", "/api/v1/product-categories/"+pcCategory, "u1", "").Code)
	fc.err = store.ErrNotFound
	assert.Equal(t, 404, projReq(p, "DELETE", "/api/v1/product-categories/"+pcCategory, "u1", "").Code)
	assert.Equal(t, 404, projReq(p, "GET", categoryTeamPath, "u1", "").Code)
}
