package store

import (
	"context"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func newCategory(t *testing.T, s *Store, team, name string) *ProductCategory {
	t.Helper()
	c := &ProductCategory{TeamID: team, Name: name}
	require.NoError(t, s.CreateCategory(context.Background(), c))
	return c
}

func TestCategoryCRUD(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	c := newCategory(t, s, team, "  Tools  ")
	assert.Equal(t, "Tools", c.Name)
	assert.Len(t, c.ID, 26)
	assert.NotZero(t, c.CreateAt)

	got, err := s.GetCategory(ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, c, got)

	r, err := s.RenameCategory(ctx, c.ID, "Hardware")
	require.NoError(t, err)
	assert.Equal(t, "Hardware", r.Name)
	assert.Equal(t, team, r.TeamID)
	assert.GreaterOrEqual(t, r.UpdateAt, c.UpdateAt)

	_, err = s.GetCategory(ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = s.RenameCategory(ctx, model.NewId(), "x")
	assert.ErrorIs(t, err, ErrNotFound)

	list, err := s.ListCategories(ctx, model.NewId())
	require.NoError(t, err)
	assert.NotNil(t, list)
	assert.Empty(t, list)
}

func TestCategoryOrderCCollation(t *testing.T) {
	s := newProjectStore(t)
	team := model.NewId()
	for _, n := range []string{"Ac", "ab", "a-b", "_x"} {
		newCategory(t, s, team, n)
	}
	list, err := s.ListCategories(context.Background(), team)
	require.NoError(t, err)
	names := []string{}
	for _, c := range list {
		names = append(names, c.Name)
	}
	// byte order of lower(name): '-' < '_' < letters, and a prefix sorts first
	assert.Equal(t, []string{"_x", "a-b", "ab", "Ac"}, names)
}

func TestCategoryDuplicateNameConflict(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	a := newCategory(t, s, team, "Tools")
	err := s.CreateCategory(ctx, &ProductCategory{TeamID: team, Name: "tOOLS"})
	assert.ErrorIs(t, err, ErrConflict)
	b := newCategory(t, s, team, "Toys")
	_, err = s.RenameCategory(ctx, b.ID, "TOOLS")
	assert.ErrorIs(t, err, ErrConflict)
	// another team may reuse the name; renaming to its own name differing in case is fine
	newCategory(t, s, model.NewId(), "Tools")
	_, err = s.RenameCategory(ctx, a.ID, "tools")
	assert.NoError(t, err)
}

func TestCategoryInvalid(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	for _, n := range []string{"", "   ", "a\x00b", "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"} {
		assert.ErrorIs(t, s.CreateCategory(ctx, &ProductCategory{TeamID: team, Name: n}), ErrInvalid, "%q", n)
	}
	assert.ErrorIs(t, s.CreateCategory(ctx, &ProductCategory{TeamID: "short", Name: "ok"}), ErrInvalid)
	c := newCategory(t, s, team, "ok")
	_, err := s.RenameCategory(ctx, c.ID, "a\x00b")
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = s.RenameCategory(ctx, c.ID, "")
	assert.ErrorIs(t, err, ErrInvalid)
}

func TestCategoryDeleteWithProductConflict(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	c := newCategory(t, s, team, "Tools")
	_, err := s.db.Exec(`INSERT INTO wb_products (id, team_id, category_id, name, create_at, update_at) VALUES ($1,$2,$3,'p',1,1)`, model.NewId(), team, c.ID)
	require.NoError(t, err)
	assert.ErrorIs(t, s.DeleteCategory(ctx, c.ID), ErrConflict)
	_, err = s.GetCategory(ctx, c.ID)
	assert.NoError(t, err, "row stays")

	empty := newCategory(t, s, team, "Empty")
	require.NoError(t, s.DeleteCategory(ctx, empty.ID))
	_, err = s.GetCategory(ctx, empty.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, s.DeleteCategory(ctx, model.NewId()), ErrNotFound)
}
