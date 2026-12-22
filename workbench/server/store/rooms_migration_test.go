package store

import (
	"context"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- migration 000011 (H12.1) ----

func TestRoomsMigrationIdempotent(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	require.NoError(t, s.Migrate(ctx))
	require.NoError(t, s.Migrate(ctx))
	var max int64
	require.NoError(t, s.db.QueryRow(`SELECT max(version) FROM wb_schema_migrations`).Scan(&max))
	assert.EqualValues(t, 16, max)
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM wb_schema_migrations WHERE version = 11`).Scan(&n))
	assert.Equal(t, 1, n, "version 11 recorded once")
	assert.Zero(t, countRows(t, s, "wb_rooms"))
}

func TestRoomsMigrationGeometryCheck(t *testing.T) {
	s := newProjectStore(t)
	ins := func(x, y, w, h int) error {
		_, err := s.db.Exec(`INSERT INTO wb_rooms (id, team_id, channel_id, x, y, w, h, create_at, update_at) VALUES ($1,$2,$3,$4,$5,$6,$7,1,1)`,
			model.NewId(), model.NewId(), model.NewId(), x, y, w, h)
		return err
	}
	feCheckCode(t, ins(-1, 0, 1, 1), "23514")
	feCheckCode(t, ins(0, -1, 1, 1), "23514")
	feCheckCode(t, ins(0, 0, 0, 1), "23514")
	feCheckCode(t, ins(0, 0, 1, 0), "23514")
	assert.NoError(t, ins(0, 0, 1, 1))
}

func TestRoomsMigrationChannelUnique(t *testing.T) {
	s := newProjectStore(t)
	ch := model.NewId()
	ins := func(channel string) error {
		_, err := s.db.Exec(`INSERT INTO wb_rooms (id, team_id, channel_id, x, y, w, h, create_at, update_at) VALUES ($1,$2,$3,0,0,1,1,1,1)`,
			model.NewId(), model.NewId(), channel)
		return err
	}
	require.NoError(t, ins(ch))
	feCheckCode(t, ins(ch), "23505")
	assert.NoError(t, ins(model.NewId()))
}
