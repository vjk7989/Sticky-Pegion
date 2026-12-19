package store

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func peVariants(n int) []*ProductVariant {
	out := make([]*ProductVariant, n)
	for i := range out {
		out[i] = &ProductVariant{Name: fmt.Sprintf("v%02d", i)}
	}
	return out
}

func peGet(t *testing.T, s *Store, id string) *Product {
	t.Helper()
	p, err := s.GetProduct(context.Background(), id)
	require.NoError(t, err)
	return p
}

func pePositions(t *testing.T, p *Product) {
	t.Helper()
	for i, v := range p.Variants {
		assert.Equal(t, i, v.Position, "variant %s", v.Name)
		assert.Equal(t, p.ID, v.ProductID)
		assert.True(t, model.IsValidId(v.ID))
	}
}

func peVariantNames(p *Product) []string {
	out := []string{}
	for _, v := range p.Variants {
		out = append(out, v.Name)
	}
	return out
}

// peKeep copies a stored variant so it can be sent back in a PUT body.
func peKeep(v *ProductVariant, name, sku string) *ProductVariant {
	return &ProductVariant{ID: v.ID, Name: name, SKU: sku}
}

func peSetup(t *testing.T) (*Store, string, *ProductCategory) {
	s := newProjectStore(t)
	team := model.NewId()
	return s, team, newCategory(t, s, team, "Cat")
}

// ---- list order / isolation / never nil ----

func TestProductEdgeListCOrder(t *testing.T) {
	s, team, cat := peSetup(t)
	for _, n := range []string{"Éclair", "zeta", "Ac", "ab", "a-b", "_x", "e"} {
		newProduct(t, s, team, cat.ID, n)
	}
	list, err := s.ListProducts(context.Background(), team)
	require.NoError(t, err)
	names := []string{}
	for _, p := range list {
		names = append(names, p.Name)
	}
	assert.Equal(t, []string{"_x", "a-b", "ab", "Ac", "e", "zeta", "Éclair"}, names)
}

func TestProductEdgeListIsolationAndNeverNil(t *testing.T) {
	s, t1, c1 := peSetup(t)
	ctx := context.Background()
	t2 := model.NewId()
	c2 := newCategory(t, s, t2, "Cat")
	a := newProduct(t, s, t1, c1.ID, "A", pv("a1", "SKU"), pv("a2", ""))
	newProduct(t, s, t1, c1.ID, "Bare")
	newProduct(t, s, t2, c2.ID, "Other", pv("o1", "SKU"))

	list, err := s.ListProducts(ctx, t1)
	require.NoError(t, err)
	require.Len(t, list, 2)
	assert.Equal(t, a.ID, list[0].ID)
	assert.Equal(t, []string{"a1", "a2"}, peVariantNames(list[0]))
	pePositions(t, list[0])
	assert.NotNil(t, list[1].Variants)
	assert.Empty(t, list[1].Variants)
	for _, p := range list {
		assert.Equal(t, t1, p.TeamID)
	}

	list, err = s.ListProducts(ctx, t2)
	require.NoError(t, err)
	require.Len(t, list, 1)
	assert.Equal(t, []string{"o1"}, peVariantNames(list[0]))

	for _, team := range []string{model.NewId(), "", "nope"} {
		list, err = s.ListProducts(ctx, team)
		require.NoError(t, err)
		assert.NotNil(t, list)
		assert.Empty(t, list)
	}

	bare := &Product{TeamID: t1, CategoryID: c1.ID, Name: "Nil variants", Variants: nil}
	require.NoError(t, s.CreateProduct(ctx, bare))
	assert.NotNil(t, peGet(t, s, bare.ID).Variants)
}

func TestProductEdgePutNilVariantsReturnsNonNil(t *testing.T) {
	s, team, cat := peSetup(t)
	p := newProduct(t, s, team, cat.ID, "P", pv("a", "SKU-NIL"))
	got, err := s.PutProduct(context.Background(), p.ID, &Product{CategoryID: cat.ID, Name: "P", Variants: nil})
	require.NoError(t, err)
	assert.Empty(t, got.Variants)
	assert.NotNil(t, got.Variants, "PutProduct result Variants should never be nil")
	assert.NotNil(t, peGet(t, s, p.ID).Variants)
	assert.Zero(t, countRowsWhere(t, s, "wb_product_variants", "product_id", p.ID))
}

// ---- validation boundaries ----

func TestProductEdgeNameBoundaries(t *testing.T) {
	s, team, cat := peSetup(t)
	ctx := context.Background()
	p := newProduct(t, s, team, cat.ID, strings.Repeat("n", 255))
	assert.Len(t, p.Name, 255)
	newProduct(t, s, team, cat.ID, strings.Repeat("é", 255))
	for _, n := range []string{strings.Repeat("n", 256), strings.Repeat("é", 256), "", "   ", "\t\n", "a\x00b", "bad\xff"} {
		err := s.CreateProduct(ctx, &Product{TeamID: team, CategoryID: cat.ID, Name: n})
		assert.ErrorIs(t, err, ErrInvalid, "create %q", n)
		_, err = s.PutProduct(ctx, p.ID, &Product{CategoryID: cat.ID, Name: n})
		assert.ErrorIs(t, err, ErrInvalid, "put %q", n)
	}
	got, err := s.PutProduct(ctx, p.ID, &Product{CategoryID: cat.ID, Name: "  " + strings.Repeat("m", 255) + " "})
	require.NoError(t, err)
	assert.Equal(t, strings.Repeat("m", 255), got.Name)
}

func TestProductEdgeVariantNameAndSkuBoundaries(t *testing.T) {
	s, team, cat := peSetup(t)
	ctx := context.Background()
	p := newProduct(t, s, team, cat.ID, "P",
		pv(strings.Repeat("v", 64), strings.Repeat("s", 64)),
		pv(strings.Repeat("é", 64), strings.Repeat("ß", 64)))
	got := peGet(t, s, p.ID)
	assert.Equal(t, strings.Repeat("v", 64), got.Variants[0].Name)
	assert.Equal(t, strings.Repeat("ß", 64), got.Variants[1].SKU)

	bad := []*ProductVariant{
		pv(strings.Repeat("v", 65), ""),
		pv(strings.Repeat("é", 65), ""),
		pv("ok", strings.Repeat("s", 65)),
		pv("ok", strings.Repeat("ß", 65)),
		pv("", ""),
		pv("   ", ""),
		pv("a\x00b", ""),
		pv("ok", "s\x00k"),
		pv("ok", "\xff"),
	}
	for _, v := range bad {
		// normalizeProduct rewrites fields in place, so send copies.
		err := s.CreateProduct(ctx, &Product{TeamID: team, CategoryID: cat.ID, Name: "X", Variants: []*ProductVariant{{Name: v.Name, SKU: v.SKU}}})
		assert.ErrorIs(t, err, ErrInvalid, "create %q/%q", v.Name, v.SKU)
		_, err = s.PutProduct(ctx, p.ID, &Product{CategoryID: cat.ID, Name: "P", Variants: []*ProductVariant{{Name: v.Name, SKU: v.SKU}}})
		assert.ErrorIs(t, err, ErrInvalid, "put %q/%q", v.Name, v.SKU)
	}
	// Rejected PUTs left the product untouched.
	assert.Equal(t, peVariantNames(got), peVariantNames(peGet(t, s, p.ID)))

	// Whitespace-only sku trims to "" (no sku), names are trimmed.
	q := newProduct(t, s, team, cat.ID, "Q", pv("  x  ", "   "), pv("y", " SK "))
	q = peGet(t, s, q.ID)
	assert.Equal(t, "x", q.Variants[0].Name)
	assert.Equal(t, "", q.Variants[0].SKU)
	assert.Equal(t, "SK", q.Variants[1].SKU)
}

func TestProductEdgeVariantCountBoundaries(t *testing.T) {
	s, team, cat := peSetup(t)
	ctx := context.Background()
	p := newProduct(t, s, team, cat.ID, "Fifty", peVariants(50)...)
	got := peGet(t, s, p.ID)
	require.Len(t, got.Variants, 50)
	pePositions(t, got)

	err := s.CreateProduct(ctx, &Product{TeamID: team, CategoryID: cat.ID, Name: "51", Variants: peVariants(51)})
	assert.ErrorIs(t, err, ErrInvalid)

	_, err = s.PutProduct(ctx, p.ID, &Product{CategoryID: cat.ID, Name: "Fifty", Variants: peVariants(51)})
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Equal(t, 50, countRowsWhere(t, s, "wb_product_variants", "product_id", p.ID))

	// 49 kept + 1 new = 50 is ok.
	body := []*ProductVariant{}
	for _, v := range got.Variants[:49] {
		body = append(body, peKeep(v, v.Name, ""))
	}
	body = append(body, pv("new", ""))
	r, err := s.PutProduct(ctx, p.ID, &Product{CategoryID: cat.ID, Name: "Fifty", Variants: body})
	require.NoError(t, err)
	require.Len(t, r.Variants, 50)

	// 0 variants ok.
	r, err = s.PutProduct(ctx, p.ID, &Product{CategoryID: cat.ID, Name: "Fifty", Variants: []*ProductVariant{}})
	require.NoError(t, err)
	assert.Empty(t, r.Variants)
	assert.Zero(t, countRowsWhere(t, s, "wb_product_variants", "product_id", p.ID))
}

func TestProductEdgeNullVariantAndDuplicatesInBody(t *testing.T) {
	s, team, cat := peSetup(t)
	ctx := context.Background()
	p := newProduct(t, s, team, cat.ID, "P", pv("a", "A1"))
	bodies := [][]*ProductVariant{
		{nil},
		{pv("a", ""), nil},
		{pv("Red", ""), pv("red", "")},
		{pv("Red", ""), pv(" RED ", "")},
		{pv("a", "dup"), pv("b", "DUP")},
		{pv("a", "dup"), pv("b", " dup ")},
	}
	for i, vs := range bodies {
		err := s.CreateProduct(ctx, &Product{TeamID: team, CategoryID: cat.ID, Name: "X", Variants: vs})
		assert.ErrorIs(t, err, ErrInvalid, "create body %d", i)
		_, err = s.PutProduct(ctx, p.ID, &Product{CategoryID: cat.ID, Name: "P", Variants: vs})
		assert.ErrorIs(t, err, ErrInvalid, "put body %d", i)
	}
	// Many empty skus in one product are fine.
	q := newProduct(t, s, team, cat.ID, "Q", pv("a", ""), pv("b", ""), pv("c", ""))
	assert.Len(t, peGet(t, s, q.ID).Variants, 3)
	assert.Equal(t, "A1", peGet(t, s, p.ID).Variants[0].SKU)
}

func TestProductEdgeInvalidIDs(t *testing.T) {
	s, team, cat := peSetup(t)
	ctx := context.Background()
	for _, tid := range []string{"", "x", strings.Repeat("a", 27)} {
		err := s.CreateProduct(ctx, &Product{TeamID: tid, CategoryID: cat.ID, Name: "X"})
		assert.ErrorIs(t, err, ErrInvalid, "team %q", tid)
	}
	p := newProduct(t, s, team, cat.ID, "P")
	for _, cid := range []string{"", "x", strings.Repeat("a", 27)} {
		err := s.CreateProduct(ctx, &Product{TeamID: team, CategoryID: cid, Name: "X"})
		assert.ErrorIs(t, err, ErrInvalid, "create cat %q", cid)
		_, err = s.PutProduct(ctx, p.ID, &Product{CategoryID: cid, Name: "X"})
		assert.ErrorIs(t, err, ErrInvalid, "put cat %q", cid)
	}
	// Valid-looking but missing category.
	err := s.CreateProduct(ctx, &Product{TeamID: team, CategoryID: model.NewId(), Name: "X"})
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = s.PutProduct(ctx, p.ID, &Product{CategoryID: model.NewId(), Name: "X"})
	assert.ErrorIs(t, err, ErrInvalid)
}

// ---- foreign category ----

func TestProductEdgeForeignCategory(t *testing.T) {
	s, team, cat := peSetup(t)
	ctx := context.Background()
	other := newCategory(t, s, model.NewId(), "Foreign")
	err := s.CreateProduct(ctx, &Product{TeamID: team, CategoryID: other.ID, Name: "X"})
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Zero(t, countRowsWhere(t, s, "wb_products", "category_id", other.ID))

	p := newProduct(t, s, team, cat.ID, "P", pv("a", ""))
	_, err = s.PutProduct(ctx, p.ID, &Product{CategoryID: other.ID, Name: "Moved"})
	assert.ErrorIs(t, err, ErrInvalid)
	got := peGet(t, s, p.ID)
	assert.Equal(t, cat.ID, got.CategoryID)
	assert.Equal(t, "P", got.Name)
	assert.Len(t, got.Variants, 1, "rejected PUT kept variants")
	// The foreign category stays deletable.
	require.NoError(t, s.DeleteCategory(ctx, other.ID))
}

// ---- SKU uniqueness ----

func TestProductEdgeSkuTeamUniqueness(t *testing.T) {
	s, team, cat := peSetup(t)
	ctx := context.Background()
	a := newProduct(t, s, team, cat.ID, "A", pv("a", "Tee-Red"))
	for _, sku := range []string{"Tee-Red", "tee-red", "TEE-RED", " tee-RED "} {
		err := s.CreateProduct(ctx, &Product{TeamID: team, CategoryID: cat.ID, Name: "B", Variants: []*ProductVariant{pv("b", sku)}})
		assert.ErrorIs(t, err, ErrConflict, sku)
	}
	// The rolled-back creates left no product or variant behind.
	list, err := s.ListProducts(ctx, team)
	require.NoError(t, err)
	assert.Len(t, list, 1)

	// Another team may reuse it.
	t2 := model.NewId()
	c2 := newCategory(t, s, t2, "Cat")
	newProduct(t, s, t2, c2.ID, "A", pv("a", "TEE-RED"))

	// PUT of another product to the clashing sku conflicts and changes nothing.
	b := newProduct(t, s, team, cat.ID, "B", pv("b", "B-1"))
	bv := peGet(t, s, b.ID).Variants[0]
	_, err = s.PutProduct(ctx, b.ID, &Product{CategoryID: cat.ID, Name: "B2", Variants: []*ProductVariant{peKeep(bv, "b", "tee-red")}})
	assert.ErrorIs(t, err, ErrConflict)
	got := peGet(t, s, b.ID)
	assert.Equal(t, "B", got.Name)
	assert.Equal(t, "B-1", got.Variants[0].SKU, "rollback restores the cleared sku")
	// New variant in PUT clashing also conflicts.
	_, err = s.PutProduct(ctx, b.ID, &Product{CategoryID: cat.ID, Name: "B", Variants: []*ProductVariant{peKeep(bv, "b", "B-1"), pv("n", "TEE-red")}})
	assert.ErrorIs(t, err, ErrConflict)
	assert.Len(t, peGet(t, s, b.ID).Variants, 1)

	// Once A is deleted the sku is free.
	require.NoError(t, s.DeleteProduct(ctx, a.ID))
	newProduct(t, s, team, cat.ID, "C", pv("c", "tee-red"))

	// Many empty skus across products in a team are fine.
	newProduct(t, s, team, cat.ID, "E1", pv("x", ""), pv("y", ""))
	newProduct(t, s, team, cat.ID, "E2", pv("x", ""))
}

func TestProductEdgePutSkuMoves(t *testing.T) {
	s, team, cat := peSetup(t)
	ctx := context.Background()
	p := newProduct(t, s, team, cat.ID, "P", pv("a", "SKU-A"), pv("b", "SKU-B"), pv("c", "SKU-C"))
	p = peGet(t, s, p.ID)
	a, b, c := p.Variants[0], p.Variants[1], p.Variants[2]

	// Swap a and b skus (different case) in one PUT.
	got, err := s.PutProduct(ctx, p.ID, &Product{CategoryID: cat.ID, Name: "P", Variants: []*ProductVariant{
		peKeep(a, "a", "sku-b"), peKeep(b, "b", "SKU-A"), peKeep(c, "c", "SKU-C"),
	}})
	require.NoError(t, err)
	assert.Equal(t, "sku-b", got.Variants[0].SKU)
	r := peGet(t, s, p.ID)
	assert.Equal(t, "sku-b", r.Variants[0].SKU)
	assert.Equal(t, "SKU-A", r.Variants[1].SKU)
	assert.Equal(t, "SKU-C", r.Variants[2].SKU)

	// Removed variant's sku can be taken by a new variant in the same PUT.
	got, err = s.PutProduct(ctx, p.ID, &Product{CategoryID: cat.ID, Name: "P", Variants: []*ProductVariant{
		peKeep(a, "a", "sku-b"), pv("new", "sku-c"),
	}})
	require.NoError(t, err)
	require.Len(t, got.Variants, 2)
	assert.Equal(t, 1, countRowsWhere(t, s, "wb_product_variants", "id", a.ID))
	assert.Zero(t, countRowsWhere(t, s, "wb_product_variants", "id", b.ID))
	assert.Zero(t, countRowsWhere(t, s, "wb_product_variants", "id", c.ID))

	// Kept variant's sku moves to a new variant while it gets another.
	got, err = s.PutProduct(ctx, p.ID, &Product{CategoryID: cat.ID, Name: "P", Variants: []*ProductVariant{
		pv("first", "SKU-B"), peKeep(a, "a", "other"), peKeep(got.Variants[1], "new", "sku-c"),
	}})
	require.NoError(t, err)
	r = peGet(t, s, p.ID)
	assert.Equal(t, []string{"first", "a", "new"}, peVariantNames(r))
	assert.Equal(t, "SKU-B", r.Variants[0].SKU)
	assert.Equal(t, "other", r.Variants[1].SKU)
}

// ---- PUT variant identity ----

func TestProductEdgePutVariantIdentity(t *testing.T) {
	s, team, cat := peSetup(t)
	ctx := context.Background()
	p := newProduct(t, s, team, cat.ID, "P", pv("a", ""), pv("b", ""), pv("c", ""), pv("d", ""))
	p = peGet(t, s, p.ID)
	a, b, c, d := p.Variants[0], p.Variants[1], p.Variants[2], p.Variants[3]

	// Reverse, rename, drop b, add one at the front.
	got, err := s.PutProduct(ctx, p.ID, &Product{CategoryID: cat.ID, Name: "P", Variants: []*ProductVariant{
		pv("z", ""), peKeep(d, "D", ""), peKeep(c, "c", ""), peKeep(a, "a", ""),
	}})
	require.NoError(t, err)
	pePositions(t, got)
	r := peGet(t, s, p.ID)
	pePositions(t, r)
	assert.Equal(t, []string{"z", "D", "c", "a"}, peVariantNames(r))
	assert.Equal(t, d.ID, r.Variants[1].ID)
	assert.Equal(t, c.ID, r.Variants[2].ID)
	assert.Equal(t, a.ID, r.Variants[3].ID)
	assert.Equal(t, got.Variants[0].ID, r.Variants[0].ID)
	assert.Zero(t, countRowsWhere(t, s, "wb_product_variants", "id", b.ID), "removed variant deleted")
	assert.Equal(t, 4, countRowsWhere(t, s, "wb_product_variants", "product_id", p.ID))

	// Stored positions are exactly 0..n-1.
	rows, err := s.db.Query(`SELECT position FROM wb_product_variants WHERE product_id = $1 ORDER BY position`, p.ID)
	require.NoError(t, err)
	pos := []int{}
	for rows.Next() {
		var n int
		require.NoError(t, rows.Scan(&n))
		pos = append(pos, n)
	}
	require.NoError(t, rows.Close())
	assert.Equal(t, []int{0, 1, 2, 3}, pos)

	// A removed id cannot come back.
	_, err = s.PutProduct(ctx, p.ID, &Product{CategoryID: cat.ID, Name: "P", Variants: []*ProductVariant{peKeep(b, "b", "")}})
	assert.ErrorIs(t, err, ErrInvalid)
}

func TestProductEdgePutForeignAndRepeatedVariantIDs(t *testing.T) {
	s, team, cat := peSetup(t)
	ctx := context.Background()
	p := newProduct(t, s, team, cat.ID, "P", pv("a", "PA"), pv("b", ""))
	p = peGet(t, s, p.ID)
	q := newProduct(t, s, team, cat.ID, "Q", pv("q", "QQ"))
	q = peGet(t, s, q.ID)
	t2 := model.NewId()
	c2 := newCategory(t, s, t2, "Cat")
	o := newProduct(t, s, t2, c2.ID, "O", pv("o", ""))
	o = peGet(t, s, o.ID)

	bodies := map[string][]*ProductVariant{
		"other product":  {peKeep(p.Variants[0], "a", "PA"), peKeep(q.Variants[0], "q", "")},
		"other team":     {peKeep(o.Variants[0], "o", "")},
		"repeated":       {peKeep(p.Variants[0], "a", ""), peKeep(p.Variants[0], "a2", "")},
		"unknown id":     {{ID: model.NewId(), Name: "x"}},
		"malformed id":   {{ID: "junk", Name: "x"}},
		"repeat and new": {pv("n", ""), peKeep(p.Variants[1], "b", ""), peKeep(p.Variants[1], "b2", "")},
	}
	for label, vs := range bodies {
		_, err := s.PutProduct(ctx, p.ID, &Product{CategoryID: cat.ID, Name: "Changed", Variants: vs})
		assert.ErrorIs(t, err, ErrInvalid, label)
	}
	// Nothing moved: p keeps both variants, q keeps its own.
	got := peGet(t, s, p.ID)
	assert.Equal(t, "P", got.Name)
	assert.Equal(t, []string{"a", "b"}, peVariantNames(got))
	assert.Equal(t, "PA", got.Variants[0].SKU)
	gq := peGet(t, s, q.ID)
	assert.Equal(t, q.Variants[0].ID, gq.Variants[0].ID)
	assert.Equal(t, "QQ", gq.Variants[0].SKU)
	assert.Equal(t, q.ID, gq.Variants[0].ProductID)
}

// ---- create assigns ----

func TestProductEdgeCreateAssignsFields(t *testing.T) {
	s, team, cat := peSetup(t)
	given := model.NewId()
	vid := model.NewId()
	p := &Product{ID: given, TeamID: team, CategoryID: cat.ID, Name: "P", CreateAt: 1,
		Variants: []*ProductVariant{{ID: vid, ProductID: "junk", Name: "a", Position: 9}, {Name: "b", Position: -3}}}
	require.NoError(t, s.CreateProduct(context.Background(), p))
	assert.NotEqual(t, given, p.ID)
	assert.True(t, model.IsValidId(p.ID))
	assert.Greater(t, p.CreateAt, int64(1))
	assert.NotEqual(t, vid, p.Variants[0].ID)
	pePositions(t, p)
	got := peGet(t, s, p.ID)
	assert.Equal(t, p.Variants[0].ID, got.Variants[0].ID)
	pePositions(t, got)
}

// ---- unknown ids / delete ----

func TestProductEdgeUnknownIDs(t *testing.T) {
	s, _, cat := peSetup(t)
	ctx := context.Background()
	for _, id := range []string{model.NewId(), "", "x"} {
		_, err := s.GetProduct(ctx, id)
		assert.ErrorIs(t, err, ErrNotFound, id)
		_, err = s.PutProduct(ctx, id, &Product{CategoryID: cat.ID, Name: "X"})
		assert.ErrorIs(t, err, ErrNotFound, id)
		assert.ErrorIs(t, s.DeleteProduct(ctx, id), ErrNotFound, id)
	}
	// Unknown id wins over an invalid body.
	_, err := s.PutProduct(ctx, model.NewId(), &Product{Name: ""})
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestProductEdgeDeleteRemovesOnlyOwnVariants(t *testing.T) {
	s, team, cat := peSetup(t)
	ctx := context.Background()
	p := newProduct(t, s, team, cat.ID, "P", pv("a", "DEL-A"), pv("b", ""), pv("c", ""))
	q := newProduct(t, s, team, cat.ID, "Q", pv("q", "KEEP"))
	require.NoError(t, s.DeleteProduct(ctx, p.ID))
	assert.Zero(t, countRowsWhere(t, s, "wb_product_variants", "product_id", p.ID))
	assert.Zero(t, countRowsWhere(t, s, "wb_products", "id", p.ID))
	assert.Equal(t, 1, countRowsWhere(t, s, "wb_product_variants", "product_id", q.ID))
	assert.ErrorIs(t, s.DeleteProduct(ctx, p.ID), ErrNotFound)
	_, err := s.GetProduct(ctx, p.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	// The deleted product's sku is free again.
	newProduct(t, s, team, cat.ID, "R", pv("r", "del-a"))
}
