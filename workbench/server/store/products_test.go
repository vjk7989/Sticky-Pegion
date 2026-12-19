package store

import (
	"context"
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func pv(name, sku string) *ProductVariant { return &ProductVariant{Name: name, SKU: sku} }

func newProduct(t *testing.T, s *Store, team, cat, name string, vs ...*ProductVariant) *Product {
	t.Helper()
	p := &Product{TeamID: team, CategoryID: cat, Name: name, Variants: vs}
	require.NoError(t, s.CreateProduct(context.Background(), p))
	return p
}

func TestProductCreateGet(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	cat := newCategory(t, s, team, "Shirts")
	p := newProduct(t, s, team, cat.ID, "  Tee ", pv("Red / XL", "tee-1"), pv("Blue / M", ""))
	assert.Equal(t, "Tee", p.Name)
	require.Len(t, p.Variants, 2)
	assert.Equal(t, 0, p.Variants[0].Position)
	assert.Equal(t, 1, p.Variants[1].Position)
	assert.Equal(t, p.ID, p.Variants[1].ProductID)

	got, err := s.GetProduct(ctx, p.ID)
	require.NoError(t, err)
	assert.Equal(t, p, got)
	_, err = s.GetProduct(ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)

	// zero variants ok; Variants never nil
	z := newProduct(t, s, team, cat.ID, "Bare")
	got, err = s.GetProduct(ctx, z.ID)
	require.NoError(t, err)
	assert.NotNil(t, got.Variants)
	assert.Empty(t, got.Variants)
	list, err := s.ListProducts(ctx, team)
	require.NoError(t, err)
	for _, x := range list {
		assert.NotNil(t, x.Variants)
	}
	empty, err := s.ListProducts(ctx, model.NewId())
	require.NoError(t, err)
	assert.NotNil(t, empty)
}

func TestProductCategoryMustBelongToTeam(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	foreign := newCategory(t, s, model.NewId(), "Other")
	for _, cid := range []string{foreign.ID, model.NewId(), "", "bad"} {
		err := s.CreateProduct(ctx, &Product{TeamID: team, CategoryID: cid, Name: "p"})
		assert.ErrorIs(t, err, ErrInvalid, cid)
	}
	cat := newCategory(t, s, team, "Mine")
	p := newProduct(t, s, team, cat.ID, "p")
	_, err := s.PutProduct(ctx, p.ID, &Product{CategoryID: foreign.ID, Name: "p"})
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = s.PutProduct(ctx, p.ID, &Product{CategoryID: model.NewId(), Name: "p"})
	assert.ErrorIs(t, err, ErrInvalid)
	assert.ErrorIs(t, s.CreateProduct(ctx, &Product{TeamID: "x", CategoryID: cat.ID, Name: "p"}), ErrInvalid)
}

func TestProductValidation(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	cat := newCategory(t, s, team, "C")
	bad := [][]*ProductVariant{
		{nil},
		{pv("", "")},
		{pv("a\x00", "")},
		{pv("a", "s\x00")},
		{pv(strings.Repeat("x", 65), "")},
		{pv("a", strings.Repeat("x", 65))},
		{pv("Red", ""), pv("red", "")},
		{pv("a", "S1"), pv("b", "s1")},
	}
	for i, vs := range bad {
		err := s.CreateProduct(ctx, &Product{TeamID: team, CategoryID: cat.ID, Name: "p", Variants: vs})
		assert.ErrorIs(t, err, ErrInvalid, "case %d", i)
	}
	assert.ErrorIs(t, s.CreateProduct(ctx, &Product{TeamID: team, CategoryID: cat.ID, Name: ""}), ErrInvalid)
	assert.ErrorIs(t, s.CreateProduct(ctx, &Product{TeamID: team, CategoryID: cat.ID, Name: "a\x00"}), ErrInvalid)

	many := func(n int) []*ProductVariant {
		out := []*ProductVariant{}
		for i := 0; i < n; i++ {
			out = append(out, pv("v"+string(rune('A'+i/26))+string(rune('a'+i%26)), ""))
		}
		return out
	}
	assert.ErrorIs(t, s.CreateProduct(ctx, &Product{TeamID: team, CategoryID: cat.ID, Name: "p", Variants: many(51)}), ErrInvalid)
	assert.NoError(t, s.CreateProduct(ctx, &Product{TeamID: team, CategoryID: cat.ID, Name: "p", Variants: many(50)}))
	// empty skus repeat freely
	assert.NoError(t, s.CreateProduct(ctx, &Product{TeamID: team, CategoryID: cat.ID, Name: "q", Variants: []*ProductVariant{pv("a", ""), pv("b", "")}}))
}

func TestProductSkuUniquePerTeam(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	cat := newCategory(t, s, team, "C")
	newProduct(t, s, team, cat.ID, "one", pv("a", "SKU-1"))
	err := s.CreateProduct(ctx, &Product{TeamID: team, CategoryID: cat.ID, Name: "two", Variants: []*ProductVariant{pv("a", "sku-1")}})
	assert.ErrorIs(t, err, ErrConflict)
	list, err := s.ListProducts(ctx, team)
	require.NoError(t, err)
	assert.Len(t, list, 1, "failed create rolled back")

	team2 := model.NewId()
	cat2 := newCategory(t, s, team2, "C")
	newProduct(t, s, team2, cat2.ID, "one", pv("a", "SKU-1"))

	// a PUT adding a clashing sku on another product conflicts and changes nothing
	two := newProduct(t, s, team, cat.ID, "two", pv("a", "other"))
	_, err = s.PutProduct(ctx, two.ID, &Product{CategoryID: cat.ID, Name: "two", Variants: []*ProductVariant{{ID: two.Variants[0].ID, Name: "a", SKU: "Sku-1"}}})
	assert.ErrorIs(t, err, ErrConflict)
	got, err := s.GetProduct(ctx, two.ID)
	require.NoError(t, err)
	assert.Equal(t, "other", got.Variants[0].SKU)
}

func TestProductPutKeepsIdsAndSwapsSkus(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	cat := newCategory(t, s, team, "C")
	cat2 := newCategory(t, s, team, "D")
	p := newProduct(t, s, team, cat.ID, "p", pv("a", "S1"), pv("b", "S2"), pv("c", ""))
	a, b, c := p.Variants[0].ID, p.Variants[1].ID, p.Variants[2].ID

	// swap skus, reorder, drop c, add d, change category
	in := &Product{CategoryID: cat2.ID, Name: " p2 ", Variants: []*ProductVariant{
		{ID: b, Name: "b", SKU: "S1"},
		{ID: a, Name: "a2", SKU: "S2"},
		{Name: "d", SKU: ""},
	}}
	out, err := s.PutProduct(ctx, p.ID, in)
	require.NoError(t, err)
	assert.Equal(t, "p2", out.Name)
	assert.Equal(t, cat2.ID, out.CategoryID)
	assert.Equal(t, team, out.TeamID)
	require.Len(t, out.Variants, 3)
	assert.Equal(t, b, out.Variants[0].ID)
	assert.Equal(t, a, out.Variants[1].ID)
	for i, v := range out.Variants {
		assert.Equal(t, i, v.Position)
		assert.Equal(t, p.ID, v.ProductID)
	}
	got, err := s.GetProduct(ctx, p.ID)
	require.NoError(t, err)
	assert.Equal(t, out, got)
	assert.Equal(t, "S1", got.Variants[0].SKU)
	assert.Equal(t, "S2", got.Variants[1].SKU)
	assert.Equal(t, "a2", got.Variants[1].Name)
	assert.NotEqual(t, c, got.Variants[2].ID)
	assert.Zero(t, countRowsWhere(t, s, "wb_product_variants", "id", c))

	// zero variants removes all
	out, err = s.PutProduct(ctx, p.ID, &Product{CategoryID: cat2.ID, Name: "p2"})
	require.NoError(t, err)
	assert.Empty(t, out.Variants)
	assert.Zero(t, countRowsWhere(t, s, "wb_product_variants", "product_id", p.ID))

	_, err = s.PutProduct(ctx, model.NewId(), &Product{CategoryID: cat.ID, Name: "x"})
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestProductPutVariantIdsInvalid(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	cat := newCategory(t, s, team, "C")
	p := newProduct(t, s, team, cat.ID, "p", pv("a", "S1"))
	other := newProduct(t, s, team, cat.ID, "o", pv("z", "S9"))
	a := p.Variants[0].ID
	for name, vs := range map[string][]*ProductVariant{
		"foreign":  {{ID: other.Variants[0].ID, Name: "z"}},
		"unknown":  {{ID: model.NewId(), Name: "z"}},
		"repeated": {{ID: a, Name: "a"}, {ID: a, Name: "b"}},
	} {
		_, err := s.PutProduct(ctx, p.ID, &Product{CategoryID: cat.ID, Name: "p", Variants: vs})
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	got, err := s.GetProduct(ctx, p.ID)
	require.NoError(t, err)
	assert.Equal(t, p, got)
	ov, err := s.GetProduct(ctx, other.ID)
	require.NoError(t, err)
	assert.Equal(t, other, ov)
}

func TestProductDeleteRemovesVariants(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	cat := newCategory(t, s, team, "C")
	p := newProduct(t, s, team, cat.ID, "p", pv("a", "S1"), pv("b", "S2"))
	keep := newProduct(t, s, team, cat.ID, "k", pv("a", "K1"))
	require.NoError(t, s.DeleteProduct(ctx, p.ID))
	_, err := s.GetProduct(ctx, p.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.Zero(t, countRowsWhere(t, s, "wb_product_variants", "product_id", p.ID))
	assert.ErrorIs(t, s.DeleteProduct(ctx, p.ID), ErrNotFound)
	got, err := s.GetProduct(ctx, keep.ID)
	require.NoError(t, err)
	assert.Len(t, got.Variants, 1)
	// sku is free again, and the category can now be deleted only after all products go
	newProduct(t, s, team, cat.ID, "again", pv("a", "S1"))
	assert.ErrorIs(t, s.DeleteCategory(ctx, cat.ID), ErrConflict)
}

func TestProductOrderCCollation(t *testing.T) {
	s := newProjectStore(t)
	team := model.NewId()
	cat := newCategory(t, s, team, "C")
	for _, n := range []string{"Ac", "ab", "a-b", "_x"} {
		newProduct(t, s, team, cat.ID, n)
	}
	list, err := s.ListProducts(context.Background(), team)
	require.NoError(t, err)
	names := []string{}
	for _, p := range list {
		names = append(names, p.Name)
	}
	assert.Equal(t, []string{"_x", "a-b", "ab", "Ac"}, names)
}

func countRowsWhere(t *testing.T, s *Store, table, col, val string) int {
	t.Helper()
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM `+table+` WHERE `+col+` = $1`, val).Scan(&n))
	return n
}
