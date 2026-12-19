package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func reTry(s *Store, team string, x, y, w, h int) error {
	return s.CreateRoom(context.Background(), &Room{TeamID: team, ChannelID: model.NewId(), X: x, Y: y, W: w, H: h})
}

// reAssertNoOverlap fails when any two stored rooms of the team share area.
func reAssertNoOverlap(t *testing.T, s *Store, team, msg string) {
	t.Helper()
	list, err := s.ListRooms(context.Background(), team)
	require.NoError(t, err)
	for i := range list {
		for j := i + 1; j < len(list); j++ {
			a, b := list[i], list[j]
			assert.False(t, roomsOverlap(a.X, a.Y, a.W, a.H, b.X, b.Y, b.W, b.H),
				"%s: rooms %v and %v overlap", msg, *a, *b)
		}
	}
}

func reInsertRaw(t *testing.T, s *Store, id, team string, x, y int) {
	t.Helper()
	_, err := s.db.Exec(`INSERT INTO wb_rooms (`+roomCols+`) VALUES ($1,$2,$3,$4,$5,1,1,1,1)`, id, team, model.NewId(), x, y)
	require.NoError(t, err)
}

// ---- grid bounds (AC: 12x24 grid, w,h <= 6, ErrInvalid) ----

func TestRoomEdgeGeometryBoundaries(t *testing.T) {
	s := newProjectStore(t)
	for _, tc := range []struct {
		x, y, w, h int
		ok         bool
		what       string
	}{
		{11, 0, 1, 1, true, "x+w=12, last column"},
		{12, 0, 1, 1, false, "x=12 is off grid"},
		{7, 0, 6, 1, false, "x+w=13"},
		{6, 0, 6, 1, true, "x+w=12 with w=6"},
		{0, 23, 1, 1, true, "y+h=24, last row"},
		{0, 24, 1, 1, false, "y=24 is off grid"},
		{0, 19, 1, 6, false, "y+h=25"},
		{0, 18, 1, 6, true, "y+h=24 with h=6"},
		{0, 0, 0, 1, false, "w=0"},
		{0, 0, 1, 0, false, "h=0"},
		{0, 0, 1, 1, true, "w=h=1"},
		{0, 0, 7, 1, false, "w=7"},
		{0, 0, 1, 7, false, "h=7"},
		{0, 0, -1, 1, false, "w=-1"},
		{0, 0, 1, -1, false, "h=-1"},
		{-1, 0, 1, 1, false, "x=-1"},
		{0, -1, 1, 1, false, "y=-1"},
		{-1, -1, 6, 6, false, "both negative"},
		{1 << 30, 0, 1, 1, false, "huge x"},
		{0, 1 << 30, 1, 1, false, "huge y"},
		{0, 0, 1 << 30, 1, false, "huge w"},
	} {
		// a fresh team per case so overlap never masks a bounds result
		err := reTry(s, model.NewId(), tc.x, tc.y, tc.w, tc.h)
		if tc.ok {
			assert.NoError(t, err, tc.what)
		} else {
			assert.ErrorIs(t, err, ErrInvalid, tc.what)
		}
	}
	assert.Equal(t, 5, countRows(t, s, "wb_rooms"), "only the five valid cases are stored")
}

func TestRoomEdgeMoveBoundaries(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	r := mkRoom(t, s, team, 0, 0, 1, 1)
	for _, tc := range []struct {
		x, y, w, h int
		ok         bool
	}{
		{6, 0, 6, 6, true}, {7, 0, 6, 6, false}, {0, 18, 6, 6, true}, {0, 19, 6, 6, false},
		{0, 0, 7, 1, false}, {0, 0, 1, 7, false}, {0, 0, 0, 1, false}, {0, 0, 1, 0, false},
		{-1, 0, 1, 1, false}, {0, -1, 1, 1, false}, {11, 23, 1, 1, true}, {12, 23, 1, 1, false},
	} {
		got, err := s.MoveRoom(ctx, r.ID, tc.x, tc.y, tc.w, tc.h)
		if tc.ok {
			require.NoError(t, err, "%v", tc)
			assert.Equal(t, []int{tc.x, tc.y, tc.w, tc.h}, []int{got.X, got.Y, got.W, got.H})
		} else {
			assert.ErrorIs(t, err, ErrInvalid, "%v", tc)
			assert.Nil(t, got)
		}
	}
	stored, err := s.GetRoom(ctx, r.ID)
	require.NoError(t, err)
	assert.Equal(t, []int{11, 23, 1, 1}, []int{stored.X, stored.Y, stored.W, stored.H}, "rejected moves leave the last good box")
}

func TestRoomEdgeInvalidIDs(t *testing.T) {
	s := newProjectStore(t)
	for _, id := range []string{"", "x", strings.Repeat("a", 25), strings.Repeat("a", 27), "a-" + strings.Repeat("a", 24)} {
		assert.ErrorIs(t, s.CreateRoom(context.Background(), &Room{TeamID: id, ChannelID: model.NewId(), W: 1, H: 1}), ErrInvalid, "team %q", id)
		assert.ErrorIs(t, s.CreateRoom(context.Background(), &Room{TeamID: model.NewId(), ChannelID: id, W: 1, H: 1}), ErrInvalid, "channel %q", id)
	}
	assert.Zero(t, countRows(t, s, "wb_rooms"))
}

// ---- overlap matrix ----

func TestRoomEdgeOverlapMatrix(t *testing.T) {
	s := newProjectStore(t)
	// base box occupies columns 4..6, rows 4..6
	for _, tc := range []struct {
		x, y, w, h int
		ok         bool
		what       string
	}{
		{1, 1, 3, 3, true, "touches top-left corner"},
		{7, 1, 3, 3, true, "touches top-right corner"},
		{1, 7, 3, 3, true, "touches bottom-left corner"},
		{7, 7, 3, 3, true, "touches bottom-right corner"},
		{1, 4, 3, 3, true, "touches left edge"},
		{7, 4, 3, 3, true, "touches right edge"},
		{4, 1, 3, 3, true, "touches top edge"},
		{4, 7, 3, 3, true, "touches bottom edge"},
		{2, 2, 3, 3, false, "1-cell overlap top-left"},
		{6, 6, 3, 3, false, "1-cell overlap bottom-right"},
		{6, 2, 3, 3, false, "1-cell overlap top-right"},
		{2, 6, 3, 3, false, "1-cell overlap bottom-left"},
		{5, 5, 1, 1, false, "contained in base"},
		{3, 3, 5, 5, false, "contains base"},
		{4, 4, 3, 3, false, "identical"},
		{3, 5, 5, 1, false, "crosses horizontally"},
		{5, 3, 1, 5, false, "crosses vertically"},
	} {
		team := model.NewId()
		mkRoom(t, s, team, 4, 4, 3, 3)
		err := reTry(s, team, tc.x, tc.y, tc.w, tc.h)
		if tc.ok {
			assert.NoError(t, err, tc.what)
		} else {
			assert.ErrorIs(t, err, ErrConflict, tc.what)
		}
	}
}

func TestRoomEdgeMoveOverlapMatrix(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	base := mkRoom(t, s, team, 4, 4, 3, 3)
	mover := mkRoom(t, s, team, 0, 20, 1, 1)
	for _, tc := range []struct {
		x, y, w, h int
		ok         bool
	}{
		{1, 1, 3, 3, true}, {7, 4, 3, 3, true}, {4, 7, 3, 3, true},
		{2, 2, 3, 3, false}, {5, 5, 1, 1, false}, {3, 3, 5, 5, false}, {4, 4, 3, 3, false},
	} {
		_, err := s.MoveRoom(ctx, mover.ID, tc.x, tc.y, tc.w, tc.h)
		if tc.ok {
			assert.NoError(t, err, "%v", tc)
		} else {
			assert.ErrorIs(t, err, ErrConflict, "%v", tc)
		}
	}
	got, err := s.GetRoom(ctx, base.ID)
	require.NoError(t, err)
	assert.Equal(t, []int{4, 4, 3, 3}, []int{got.X, got.Y, got.W, got.H}, "base never moves")
	reAssertNoOverlap(t, s, team, "after moves")
}

func TestRoomEdgeMoveOverlappingOnlyItself(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	r := mkRoom(t, s, team, 2, 2, 3, 3)
	mkRoom(t, s, team, 5, 2, 1, 1)                // right neighbour
	got, err := s.MoveRoom(ctx, r.ID, 3, 3, 2, 2) // shrink into itself
	require.NoError(t, err)
	assert.Equal(t, []int{3, 3, 2, 2}, []int{got.X, got.Y, got.W, got.H})
	got, err = s.MoveRoom(ctx, r.ID, 1, 1, 4, 4) // grow around its old box, touching the neighbour
	require.NoError(t, err)
	assert.Equal(t, 4, got.W)
	_, err = s.MoveRoom(ctx, r.ID, 1, 1, 5, 4) // one column more hits the neighbour
	assert.ErrorIs(t, err, ErrConflict)
}

func TestRoomEdgeCellFreedByDelete(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	a := mkRoom(t, s, team, 0, 0, 2, 2)
	b := mkRoom(t, s, team, 4, 4, 2, 2)
	_, err := s.MoveRoom(ctx, b.ID, 0, 0, 2, 2)
	require.ErrorIs(t, err, ErrConflict)
	require.NoError(t, s.DeleteRoom(ctx, a.ID))
	got, err := s.MoveRoom(ctx, b.ID, 0, 0, 2, 2)
	require.NoError(t, err)
	assert.Equal(t, 0, got.X)
	assert.NoError(t, reTry(s, team, 4, 4, 2, 2), "b's old cell is free too")
}

func TestRoomEdgeMoveUpdatesTimestampsOnly(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	r := mkRoom(t, s, team, 0, 0, 1, 1)
	assert.True(t, model.IsValidId(r.ID))
	assert.Equal(t, r.CreateAt, r.UpdateAt)
	assert.NotZero(t, r.CreateAt)
	got, err := s.MoveRoom(ctx, r.ID, 1, 1, 2, 2)
	require.NoError(t, err)
	assert.Equal(t, r.ID, got.ID)
	assert.Equal(t, team, got.TeamID)
	assert.Equal(t, r.ChannelID, got.ChannelID)
	assert.Equal(t, r.CreateAt, got.CreateAt)
	assert.GreaterOrEqual(t, got.UpdateAt, r.UpdateAt)
}

// ---- channel uniqueness (unique index is global, not per team) ----

func TestRoomEdgeChannelUniqueGlobally(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	t1 := model.NewId()
	a := mkRoom(t, s, t1, 0, 0, 1, 1)
	err := s.CreateRoom(ctx, &Room{TeamID: t1, ChannelID: a.ChannelID, X: 5, Y: 5, W: 1, H: 1})
	assert.ErrorIs(t, err, ErrConflict, "same team, free cell")
	assert.Contains(t, err.Error(), "channel")
	err = s.CreateRoom(ctx, &Room{TeamID: model.NewId(), ChannelID: a.ChannelID, X: 0, Y: 0, W: 1, H: 1})
	assert.ErrorIs(t, err, ErrConflict, "other team")
	assert.Equal(t, 1, countRows(t, s, "wb_rooms"))
	// after delete the channel can back a room again
	require.NoError(t, s.DeleteRoom(ctx, a.ID))
	assert.NoError(t, s.CreateRoom(ctx, &Room{TeamID: t1, ChannelID: a.ChannelID, X: 0, Y: 0, W: 1, H: 1}))
}

// ---- list: isolation, never nil, ordering, cap ----

func TestRoomEdgeListIsolationAndNeverNil(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	t1, t2 := model.NewId(), model.NewId()
	for _, team := range []string{t1, model.NewId(), "", "not-an-id"} {
		got, err := s.ListRooms(ctx, team)
		require.NoError(t, err)
		assert.NotNil(t, got, "%q", team)
		assert.Empty(t, got)
	}
	a := mkRoom(t, s, t1, 0, 0, 1, 1)
	b := mkRoom(t, s, t2, 0, 0, 1, 1) // same cell in another team is fine
	got, err := s.ListRooms(ctx, t1)
	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, a.ID, got[0].ID)
	got, err = s.ListRooms(ctx, t2)
	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, b.ID, got[0].ID)
	require.NoError(t, s.DeleteRoom(ctx, a.ID))
	got, err = s.ListRooms(ctx, t1)
	require.NoError(t, err)
	assert.NotNil(t, got)
	assert.Empty(t, got)
}

func TestRoomEdgeListOrderYThenXThenID(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	idA := "a" + strings.Repeat("0", 25)
	idB := "b" + strings.Repeat("0", 25)
	idC := "c" + strings.Repeat("0", 25)
	idD := "d" + strings.Repeat("0", 25)
	// raw rows can share a cell, which isolates the id tiebreak
	reInsertRaw(t, s, idD, team, 0, 1)
	reInsertRaw(t, s, idC, team, 5, 0)
	reInsertRaw(t, s, idB, team, 2, 0)
	reInsertRaw(t, s, idA, team, 2, 0)
	got, err := s.ListRooms(ctx, team)
	require.NoError(t, err)
	ids := []string{}
	for _, r := range got {
		ids = append(ids, r.ID)
	}
	assert.Equal(t, []string{idA, idB, idC, idD}, ids, "y before x, x before id")
}

func TestRoomEdgeListCapsAt500(t *testing.T) {
	s := newProjectStore(t)
	team := model.NewId()
	_, err := s.db.Exec(`INSERT INTO wb_rooms (`+roomCols+`)
		SELECT lpad(g::text, 26, '0'), $1, lpad(g::text, 26, 'c'), g % 12, g / 12, 1, 1, 1, 1 FROM generate_series(0, 500) g`, team)
	require.NoError(t, err)
	got, err := s.ListRooms(context.Background(), team)
	require.NoError(t, err)
	require.Len(t, got, 500)
	assert.Equal(t, 0, got[0].Y)
	last := got[499]
	assert.Equal(t, []int{499 % 12, 499 / 12}, []int{last.X, last.Y}, "the 501st room by y,x is the one dropped")
}

// ---- unknown / delete ----

func TestRoomEdgeUnknownAndRepeatedDelete(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	for _, id := range []string{"", "x", model.NewId()} {
		_, err := s.GetRoom(ctx, id)
		assert.ErrorIs(t, err, ErrNotFound, "%q", id)
		_, err = s.MoveRoom(ctx, id, 0, 0, 1, 1)
		assert.ErrorIs(t, err, ErrNotFound, "%q", id)
		assert.ErrorIs(t, s.DeleteRoom(ctx, id), ErrNotFound, "%q", id)
	}
	// unknown id with bad geometry: not-found wins (row lookup comes first)
	_, err := s.MoveRoom(ctx, model.NewId(), -1, 0, 0, 0)
	assert.ErrorIs(t, err, ErrNotFound)
	team := model.NewId()
	keep := mkRoom(t, s, team, 3, 3, 1, 1)
	gone := mkRoom(t, s, team, 0, 0, 1, 1)
	require.NoError(t, s.DeleteRoom(ctx, gone.ID))
	_, err = s.MoveRoom(ctx, gone.ID, 6, 6, 1, 1)
	assert.ErrorIs(t, err, ErrNotFound)
	got, err := s.GetRoom(ctx, keep.ID)
	require.NoError(t, err)
	assert.Equal(t, keep.ChannelID, got.ChannelID, "delete removes only its own row")
}

// ---- concurrency ----

// reRace runs n creates of the same box into team at once.
func reRace(s *Store, team string, n int) []error {
	errs := make([]error, n)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			errs[i] = reTry(s, team, 2, 2, 2, 2)
		}(i)
	}
	close(start)
	wg.Wait()
	return errs
}

func reCountWins(t *testing.T, round int, errs []error) int {
	t.Helper()
	wins := 0
	for _, err := range errs {
		if err == nil {
			wins++
			continue
		}
		assert.True(t, errors.Is(err, ErrConflict) || errors.Is(err, ErrRetry), "round %d: %v", round, err)
	}
	return wins
}

// AC: overlap rejected in a transaction. Concurrent creates of the same box
// into a team that already has rooms (so FOR UPDATE has rows to lock).
func TestRoomEdgeConcurrentCreateSameCellPopulatedTeam(t *testing.T) {
	s := newProjectStore(t)
	for round := 0; round < 15; round++ {
		team := model.NewId()
		mkRoom(t, s, team, 10, 20, 1, 1)
		errs := reRace(s, team, 4)
		wins := reCountWins(t, round, errs)
		assert.LessOrEqual(t, wins, 1, "round %d: two creates of the same box both committed", round)
		reAssertNoOverlap(t, s, team, fmt.Sprintf("round %d", round))
	}
}

// Same race into an empty team: there are no rows for FOR UPDATE to lock.
func TestRoomEdgeConcurrentCreateSameCellEmptyTeam(t *testing.T) {
	s := newProjectStore(t)
	for round := 0; round < 15; round++ {
		team := model.NewId()
		errs := reRace(s, team, 4)
		wins := reCountWins(t, round, errs)
		assert.LessOrEqual(t, wins, 1, "round %d: two first-room creates of the same box both committed", round)
		reAssertNoOverlap(t, s, team, fmt.Sprintf("round %d", round))
	}
}

// Two moves of different rooms into the same free cell: at most one wins.
func TestRoomEdgeConcurrentMovesSameCell(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	for round := 0; round < 15; round++ {
		team := model.NewId()
		a := mkRoom(t, s, team, 0, 0, 1, 1)
		b := mkRoom(t, s, team, 11, 23, 1, 1)
		errs := make([]error, 2)
		var wg sync.WaitGroup
		start := make(chan struct{})
		for i, id := range []string{a.ID, b.ID} {
			wg.Add(1)
			go func(i int, id string) {
				defer wg.Done()
				<-start
				_, errs[i] = s.MoveRoom(ctx, id, 5, 5, 2, 2)
			}(i, id)
		}
		close(start)
		wg.Wait()
		wins := reCountWins(t, round, errs)
		assert.Equal(t, 1, wins, "round %d: exactly one move wins", round)
		reAssertNoOverlap(t, s, team, fmt.Sprintf("round %d", round))
	}
}

// A move and a create racing for the same cell never both commit.
func TestRoomEdgeConcurrentMoveVsCreate(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	for round := 0; round < 15; round++ {
		team := model.NewId()
		a := mkRoom(t, s, team, 0, 0, 1, 1)
		var moveErr, createErr error
		var wg sync.WaitGroup
		start := make(chan struct{})
		wg.Add(2)
		go func() { defer wg.Done(); <-start; _, moveErr = s.MoveRoom(ctx, a.ID, 2, 2, 2, 2) }()
		go func() { defer wg.Done(); <-start; createErr = reTry(s, team, 3, 3, 1, 1) }()
		close(start)
		wg.Wait()
		reCountWins(t, round, []error{moveErr, createErr})
		reAssertNoOverlap(t, s, team, fmt.Sprintf("round %d", round))
	}
}
