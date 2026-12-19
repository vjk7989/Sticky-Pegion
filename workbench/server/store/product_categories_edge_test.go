package store

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func pcNames(t *testing.T, s *Store, team string) []string {
	t.Helper()
	list, err := s.ListCategories(context.Background(), team)
	require.NoError(t, err)
	names := []string{}
	for _, c := range list {
		names = append(names, c.Name)
	}
	return names
}

// ---- list order / isolation ----

func TestCategoryEdgeListCOrder(t *testing.T) {
	s := newProjectStore(t)
	team := model.NewId()
	// Linguistic collations ignore '-' and '_' and put É next to e; C compares
	// bytes of lower(name): '-'(2d) < '_'(5f) < 'a'(61) < 'z' < 0xC3 (é).
	for _, n := range []string{"Éclair", "zeta", "ab", "Ac", "a-b", "_x", "e"} {
		newCategory(t, s, team, n)
	}
	assert.Equal(t, []string{"_x", "a-b", "ab", "Ac", "e", "zeta", "Éclair"}, pcNames(t, s, team))
}

func TestCategoryEdgeListTeamIsolationAndNeverNil(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	t1, t2 := model.NewId(), model.NewId()
	newCategory(t, s, t1, "Shared")
	newCategory(t, s, t1, "OnlyOne")
	newCategory(t, s, t2, "Shared")
	assert.Equal(t, []string{"OnlyOne", "Shared"}, pcNames(t, s, t1))
	assert.Equal(t, []string{"Shared"}, pcNames(t, s, t2))
	for _, team := range []string{model.NewId(), "", "not-an-id"} {
		list, err := s.ListCategories(ctx, team)
		require.NoError(t, err)
		assert.NotNil(t, list)
		assert.Empty(t, list)
	}
}

// ---- validation ----

func TestCategoryEdgeNameLengthBoundaries(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	c := newCategory(t, s, team, strings.Repeat("a", 64))
	assert.Len(t, c.Name, 64)
	err := s.CreateCategory(ctx, &ProductCategory{TeamID: team, Name: strings.Repeat("b", 65)})
	assert.ErrorIs(t, err, ErrInvalid)
	// Limit counts runes, not bytes: 64 two-byte runes fit VARCHAR(64).
	m := newCategory(t, s, team, strings.Repeat("é", 64))
	assert.Equal(t, strings.Repeat("é", 64), m.Name)
	err = s.CreateCategory(ctx, &ProductCategory{TeamID: team, Name: strings.Repeat("é", 65)})
	assert.ErrorIs(t, err, ErrInvalid)
	// Surrounding spaces are trimmed before the length check.
	p := newCategory(t, s, team, "  "+strings.Repeat("c", 64)+"  ")
	assert.Len(t, p.Name, 64)

	_, err = s.RenameCategory(ctx, c.ID, strings.Repeat("d", 65))
	assert.ErrorIs(t, err, ErrInvalid)
	r, err := s.RenameCategory(ctx, c.ID, strings.Repeat("d", 64))
	require.NoError(t, err)
	assert.Len(t, r.Name, 64)
}

func TestCategoryEdgeEmptyWhitespaceNULInvalid(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	c := newCategory(t, s, team, "Keep")
	for _, n := range []string{"", "   ", "\t\n ", "a\x00b", "\x00", "bad\xffutf8"} {
		err := s.CreateCategory(ctx, &ProductCategory{TeamID: team, Name: n})
		assert.ErrorIs(t, err, ErrInvalid, "create %q", n)
		_, err = s.RenameCategory(ctx, c.ID, n)
		assert.ErrorIs(t, err, ErrInvalid, "rename %q", n)
	}
	got, err := s.GetCategory(ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, "Keep", got.Name)
	assert.Equal(t, []string{"Keep"}, pcNames(t, s, team))
}

func TestCategoryEdgeInvalidTeamID(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	for _, team := range []string{"", "short", strings.Repeat("a", 27), model.NewId()[:25]} {
		err := s.CreateCategory(ctx, &ProductCategory{TeamID: team, Name: "X"})
		assert.ErrorIs(t, err, ErrInvalid, team)
	}
}

func TestCategoryEdgeCreateIgnoresGivenIDAndTimes(t *testing.T) {
	s := newProjectStore(t)
	given := model.NewId()
	c := &ProductCategory{ID: given, TeamID: model.NewId(), Name: "X", CreateAt: 1, UpdateAt: 2}
	require.NoError(t, s.CreateCategory(context.Background(), c))
	assert.NotEqual(t, given, c.ID)
	assert.True(t, model.IsValidId(c.ID))
	assert.Greater(t, c.CreateAt, int64(1))
	assert.Equal(t, c.CreateAt, c.UpdateAt)
}

// ---- duplicate names ----

func TestCategoryEdgeDuplicateNameAnyCase(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	a := newCategory(t, s, team, "Tools")
	b := newCategory(t, s, team, "Paint")
	for _, n := range []string{"tools", "TOOLS", " tOoLs "} {
		err := s.CreateCategory(ctx, &ProductCategory{TeamID: team, Name: n})
		assert.ErrorIs(t, err, ErrConflict, n)
	}
	_, err := s.RenameCategory(ctx, b.ID, "tOOLS")
	assert.ErrorIs(t, err, ErrConflict)
	got, err := s.GetCategory(ctx, b.ID)
	require.NoError(t, err)
	assert.Equal(t, "Paint", got.Name)

	// Renaming to the own name in another case is not a clash.
	r, err := s.RenameCategory(ctx, a.ID, "TOOLS")
	require.NoError(t, err)
	assert.Equal(t, "TOOLS", r.Name)
	// Same name with the same case: no-op rename succeeds.
	_, err = s.RenameCategory(ctx, a.ID, "TOOLS")
	require.NoError(t, err)

	// Other team may use the name.
	newCategory(t, s, model.NewId(), "tools")
	// After delete the name is free again.
	require.NoError(t, s.DeleteCategory(ctx, a.ID))
	newCategory(t, s, team, "tools")
}

// ---- unknown ids ----

func TestCategoryEdgeUnknownIDs(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	for _, id := range []string{model.NewId(), "", "x"} {
		_, err := s.GetCategory(ctx, id)
		assert.ErrorIs(t, err, ErrNotFound, id)
		_, err = s.RenameCategory(ctx, id, "Name")
		assert.ErrorIs(t, err, ErrNotFound, id)
		assert.ErrorIs(t, s.DeleteCategory(ctx, id), ErrNotFound, id)
	}
}

// ---- delete ----

func TestCategoryEdgeDeleteConflictThenFreed(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	c := newCategory(t, s, team, "Shirts")
	other := newCategory(t, s, team, "Other")
	p1 := newProduct(t, s, team, c.ID, "Tee")
	p2 := newProduct(t, s, team, c.ID, "Polo")

	assert.ErrorIs(t, s.DeleteCategory(ctx, c.ID), ErrConflict)
	_, err := s.GetCategory(ctx, c.ID)
	require.NoError(t, err, "row remains after conflict")

	require.NoError(t, s.DeleteProduct(ctx, p1.ID))
	assert.ErrorIs(t, s.DeleteCategory(ctx, c.ID), ErrConflict, "one product left")

	// Moving the last product away also frees the category.
	_, err = s.PutProduct(ctx, p2.ID, &Product{CategoryID: other.ID, Name: "Polo"})
	require.NoError(t, err)
	require.NoError(t, s.DeleteCategory(ctx, c.ID))
	_, err = s.GetCategory(ctx, c.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, s.DeleteCategory(ctx, c.ID), ErrNotFound, "second delete")

	require.NoError(t, s.DeleteProduct(ctx, p2.ID))
	require.NoError(t, s.DeleteCategory(ctx, other.ID), "after last product deleted")
	assert.Equal(t, []string{}, pcNames(t, s, team))
}

func TestCategoryEdgeDeleteIgnoresOtherCategoriesProducts(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	used := newCategory(t, s, team, "Used")
	empty := newCategory(t, s, team, "Empty")
	newProduct(t, s, team, used.ID, "P")
	require.NoError(t, s.DeleteCategory(ctx, empty.ID))
	assert.Equal(t, []string{"Used"}, pcNames(t, s, team))
}

// ---- concurrency: delete vs product create ----

func pcOrphans(t *testing.T, s *Store, team string) int {
	t.Helper()
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM wb_products p WHERE p.team_id = $1 AND NOT EXISTS (SELECT 1 FROM wb_product_categories c WHERE c.id = p.category_id)`, team).Scan(&n))
	return n
}

func TestCategoryEdgeConcurrentDeleteVsCreateNoOrphan(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	for i := 0; i < 20; i++ {
		c := newCategory(t, s, team, "Race "+model.NewId())
		var wg sync.WaitGroup
		var delErr, createErr error
		p := &Product{TeamID: team, CategoryID: c.ID, Name: "P", Variants: []*ProductVariant{{Name: "v"}}}
		wg.Add(2)
		go func() { defer wg.Done(); delErr = s.DeleteCategory(ctx, c.ID) }()
		go func() { defer wg.Done(); createErr = s.CreateProduct(ctx, p) }()
		wg.Wait()
		if createErr == nil {
			// Product made it: the delete must have lost.
			assert.ErrorIs(t, delErr, ErrConflict, "iteration %d", i)
			_, err := s.GetCategory(ctx, c.ID)
			assert.NoError(t, err)
		} else {
			if !assert.ErrorIs(t, createErr, ErrInvalid, "iteration %d", i) {
				t.Logf("create error: %v", createErr)
			}
			assert.NoError(t, delErr)
		}
		require.Zero(t, pcOrphans(t, s, team), "iteration %d", i)
	}
}

// Deterministic ordering: a delete that already holds the category lock and
// committed the delete must make a waiting CreateProduct fail.
func TestCategoryEdgeCreateWaitsForDeleteLock(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	c := newCategory(t, s, team, "Locked")
	tx, err := s.db.BeginTx(ctx, nil)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	_, err = tx.ExecContext(ctx, `SELECT 1 FROM wb_product_categories WHERE id = $1 FOR UPDATE`, c.ID)
	require.NoError(t, err)
	_, err = tx.ExecContext(ctx, `DELETE FROM wb_product_categories WHERE id = $1`, c.ID)
	require.NoError(t, err)

	done := make(chan error, 1)
	go func() {
		done <- s.CreateProduct(ctx, &Product{TeamID: team, CategoryID: c.ID, Name: "P"})
	}()
	time.Sleep(300 * time.Millisecond)
	require.NoError(t, tx.Commit())
	select {
	case err = <-done:
	case <-time.After(30 * time.Second):
		t.Fatal("CreateProduct did not return")
	}
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Zero(t, countRowsWhere(t, s, "wb_products", "category_id", c.ID))
}

// Deterministic ordering: a product insert holding a share lock on the
// category makes a waiting DeleteCategory see the product.
func TestCategoryEdgeDeleteWaitsForCreateLock(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	c := newCategory(t, s, team, "Shared lock")
	tx, err := s.db.BeginTx(ctx, nil)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	_, err = tx.ExecContext(ctx, `SELECT 1 FROM wb_product_categories WHERE id = $1 FOR SHARE`, c.ID)
	require.NoError(t, err)
	pid, now := model.NewId(), model.GetMillis()
	_, err = tx.ExecContext(ctx, `INSERT INTO wb_products (id, team_id, category_id, name, create_at, update_at) VALUES ($1,$2,$3,'P',$4,$4)`, pid, team, c.ID, now)
	require.NoError(t, err)

	done := make(chan error, 1)
	go func() { done <- s.DeleteCategory(ctx, c.ID) }()
	time.Sleep(300 * time.Millisecond)
	require.NoError(t, tx.Commit())
	select {
	case err = <-done:
	case <-time.After(30 * time.Second):
		t.Fatal("DeleteCategory did not return")
	}
	assert.ErrorIs(t, err, ErrConflict)
	_, err = s.GetCategory(ctx, c.ID)
	assert.NoError(t, err)
	assert.Zero(t, pcOrphans(t, s, team))
}
