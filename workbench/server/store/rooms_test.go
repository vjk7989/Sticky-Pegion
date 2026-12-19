package store

import (
	"context"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func mkRoom(t *testing.T, s *Store, team string, x, y, w, h int) *Room {
	t.Helper()
	r := &Room{TeamID: team, ChannelID: model.NewId(), X: x, Y: y, W: w, H: h}
	require.NoError(t, s.CreateRoom(context.Background(), r))
	return r
}

func TestRoomsListOrderIsolationNeverNil(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	got, err := s.ListRooms(ctx, team)
	require.NoError(t, err)
	assert.NotNil(t, got)
	assert.Empty(t, got)
	b := mkRoom(t, s, team, 3, 2, 1, 1)
	a := mkRoom(t, s, team, 5, 0, 1, 1)
	c := mkRoom(t, s, team, 0, 2, 1, 1)
	mkRoom(t, s, model.NewId(), 3, 2, 1, 1)
	got, err = s.ListRooms(ctx, team)
	require.NoError(t, err)
	require.Len(t, got, 3)
	assert.Equal(t, []string{a.ID, c.ID, b.ID}, []string{got[0].ID, got[1].ID, got[2].ID})
}

func TestRoomsGeometryBounds(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	try := func(x, y, w, h int) error {
		return s.CreateRoom(ctx, &Room{TeamID: team, ChannelID: model.NewId(), X: x, Y: y, W: w, H: h})
	}
	assert.NoError(t, try(6, 0, 6, 6))  // x+w=12, w=6
	assert.NoError(t, try(0, 18, 6, 6)) // y+h=24
	assert.ErrorIs(t, try(7, 6, 6, 1), ErrInvalid)
	assert.ErrorIs(t, try(0, 7, 1, 18), ErrInvalid)
	assert.ErrorIs(t, try(0, 19, 1, 6), ErrInvalid)
	assert.ErrorIs(t, try(12, 6, 1, 1), ErrInvalid)
	assert.ErrorIs(t, try(0, 6, 7, 1), ErrInvalid)
	assert.ErrorIs(t, try(0, 6, 1, 7), ErrInvalid)
	assert.ErrorIs(t, try(0, 6, 0, 1), ErrInvalid)
	assert.ErrorIs(t, try(0, 6, 1, 0), ErrInvalid)
	assert.ErrorIs(t, try(-1, 6, 1, 1), ErrInvalid)
	assert.ErrorIs(t, try(0, -1, 1, 1), ErrInvalid)
	assert.ErrorIs(t, s.CreateRoom(ctx, &Room{TeamID: "x", ChannelID: model.NewId(), W: 1, H: 1}), ErrInvalid)
	assert.ErrorIs(t, s.CreateRoom(ctx, &Room{TeamID: team, ChannelID: "x", W: 1, H: 1}), ErrInvalid)
}

func TestRoomsOverlapCreateMove(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	a := mkRoom(t, s, team, 0, 0, 2, 2)
	try := func(x, y, w, h int) error {
		return s.CreateRoom(ctx, &Room{TeamID: team, ChannelID: model.NewId(), X: x, Y: y, W: w, H: h})
	}
	assert.ErrorIs(t, try(1, 1, 2, 2), ErrConflict)
	assert.ErrorIs(t, try(0, 0, 1, 1), ErrConflict)
	assert.NoError(t, try(2, 0, 1, 1)) // touching right
	assert.NoError(t, try(0, 2, 1, 1)) // touching bottom
	// other team is independent
	assert.NoError(t, s.CreateRoom(ctx, &Room{TeamID: model.NewId(), ChannelID: model.NewId(), W: 2, H: 2}))

	b := mkRoom(t, s, team, 5, 5, 2, 2)
	_, err := s.MoveRoom(ctx, b.ID, 1, 1, 2, 2)
	assert.ErrorIs(t, err, ErrConflict)
	got, err := s.MoveRoom(ctx, b.ID, 2, 1, 1, 1) // touches a
	require.NoError(t, err)
	assert.Equal(t, 2, got.X)
	assert.Equal(t, 1, got.Y)
	assert.Equal(t, 1, got.W)
	// into own current area
	got, err = s.MoveRoom(ctx, b.ID, 2, 1, 1, 1)
	require.NoError(t, err)
	assert.Equal(t, b.ID, got.ID)
	got, err = s.MoveRoom(ctx, b.ID, 2, 1, 1, 2) // grow over itself
	require.NoError(t, err)
	assert.Equal(t, 2, got.H)
	_, err = s.MoveRoom(ctx, b.ID, 13, 0, 1, 1)
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = s.MoveRoom(ctx, b.ID, 0, 0, 7, 1)
	assert.ErrorIs(t, err, ErrInvalid)
	stored, err := s.GetRoom(ctx, a.ID)
	require.NoError(t, err)
	assert.Equal(t, 0, stored.X)
}

func TestRoomsDuplicateChannelConflict(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	a := mkRoom(t, s, model.NewId(), 0, 0, 1, 1)
	err := s.CreateRoom(ctx, &Room{TeamID: model.NewId(), ChannelID: a.ChannelID, X: 3, Y: 3, W: 1, H: 1})
	assert.ErrorIs(t, err, ErrConflict)
}

func TestRoomsUnknownIDsAndDelete(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	_, err := s.GetRoom(ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = s.MoveRoom(ctx, model.NewId(), 0, 0, 1, 1)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, s.DeleteRoom(ctx, model.NewId()), ErrNotFound)

	team := model.NewId()
	a := mkRoom(t, s, team, 0, 0, 2, 2)
	assert.ErrorIs(t, s.CreateRoom(ctx, &Room{TeamID: team, ChannelID: model.NewId(), W: 1, H: 1}), ErrConflict)
	require.NoError(t, s.DeleteRoom(ctx, a.ID))
	assert.ErrorIs(t, s.DeleteRoom(ctx, a.ID), ErrNotFound)
	mkRoom(t, s, team, 0, 0, 2, 2)
}
