package store

import (
	"context"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- migration 000010 (H11.1) ----

func TestInventoryMigrationIdempotent(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	require.NoError(t, s.Migrate(ctx))
	require.NoError(t, s.Migrate(ctx))
	var max int64
	require.NoError(t, s.db.QueryRow(`SELECT max(version) FROM wb_schema_migrations`).Scan(&max))
	assert.EqualValues(t, 14, max)
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM wb_schema_migrations WHERE version = 10`).Scan(&n))
	assert.Equal(t, 1, n, "version 10 recorded once")
	for _, tbl := range []string{"wb_product_categories", "wb_products", "wb_product_variants"} {
		assert.Zero(t, countRows(t, s, tbl), tbl)
	}
}

func TestInventoryMigrationVariantPositionCheck(t *testing.T) {
	s := newProjectStore(t)
	team, pid := model.NewId(), model.NewId()
	ins := func(pos int) error {
		_, err := s.db.Exec(`INSERT INTO wb_product_variants (id, team_id, product_id, name, position, create_at, update_at) VALUES ($1,$2,$3,$4,$5,1,1)`,
			model.NewId(), team, pid, model.NewId(), pos)
		return err
	}
	feCheckCode(t, ins(-1), "23514")
	assert.NoError(t, ins(0))
	assert.NoError(t, ins(1))
	_, err := s.db.Exec(`UPDATE wb_product_variants SET position=-5 WHERE product_id=$1`, pid)
	feCheckCode(t, err, "23514")
}

func TestInventoryMigrationCategoryNameUnique(t *testing.T) {
	s := newProjectStore(t)
	team := model.NewId()
	ins := func(team, name string) error {
		_, err := s.db.Exec(`INSERT INTO wb_product_categories (id, team_id, name, create_at, update_at) VALUES ($1,$2,$3,1,1)`,
			model.NewId(), team, name)
		return err
	}
	require.NoError(t, ins(team, "tools"))
	feCheckCode(t, ins(team, "Tools"), "23505")
	feCheckCode(t, ins(team, "tools"), "23505")
	assert.NoError(t, ins(team, "toolz"))
	assert.NoError(t, ins(model.NewId(), "Tools"))
}

func TestInventoryMigrationVariantSkuUnique(t *testing.T) {
	s := newProjectStore(t)
	team := model.NewId()
	ins := func(team, sku string) error {
		_, err := s.db.Exec(`INSERT INTO wb_product_variants (id, team_id, product_id, name, sku, position, create_at, update_at) VALUES ($1,$2,$3,$4,$5,0,1,1)`,
			model.NewId(), team, model.NewId(), model.NewId(), sku)
		return err
	}
	require.NoError(t, ins(team, "abc-1"))
	feCheckCode(t, ins(team, "ABC-1"), "23505")
	assert.NoError(t, ins(team, "abc-2"))
	assert.NoError(t, ins(model.NewId(), "ABC-1"))
	// empty sku is exempt from uniqueness
	for i := 0; i < 3; i++ {
		assert.NoError(t, ins(team, ""))
	}
}
