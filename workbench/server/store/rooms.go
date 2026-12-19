package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
)

const (
	roomCols    = "id, team_id, channel_id, x, y, w, h, create_at, update_at"
	gridCols    = 12
	gridRows    = 24
	maxRoomSide = 6
	roomLimit   = 500
)

// Room is a rectangle on a team's office grid that maps to one channel.
type Room struct {
	ID        string `json:"id"`
	TeamID    string `json:"team_id"`
	ChannelID string `json:"channel_id"`
	X         int    `json:"x"`
	Y         int    `json:"y"`
	W         int    `json:"w"`
	H         int    `json:"h"`
	CreateAt  int64  `json:"create_at"`
	UpdateAt  int64  `json:"update_at"`
}

func scanRoom(sc interface{ Scan(...any) error }) (*Room, error) {
	var r Room
	err := sc.Scan(&r.ID, &r.TeamID, &r.ChannelID, &r.X, &r.Y, &r.W, &r.H, &r.CreateAt, &r.UpdateAt)
	return &r, err
}

func roomGeometry(x, y, w, h int) error {
	switch {
	case x < 0 || y < 0:
		return invalid("room", "x and y must not be negative")
	case w < 1 || h < 1 || w > maxRoomSide || h > maxRoomSide:
		return invalid("room", fmt.Sprintf("w and h must be 1 to %d", maxRoomSide))
	case x+w > gridCols || y+h > gridRows:
		return invalid("room", fmt.Sprintf("must fit a %dx%d grid", gridCols, gridRows))
	}
	return nil
}

// roomsOverlap reports whether two boxes share area; touching edges do not.
func roomsOverlap(ax, ay, aw, ah, bx, by, bw, bh int) bool {
	return ax < bx+bw && bx < ax+aw && ay < by+bh && by < ay+ah
}

// ListRooms returns a team's rooms (at most 500), never nil.
func (s *Store) ListRooms(ctx context.Context, teamID string) ([]*Room, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+roomCols+` FROM wb_rooms WHERE team_id = $1 ORDER BY y, x, id LIMIT $2`, teamID, roomLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Room{}
	for rows.Next() {
		r, err := scanRoom(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// GetRoom returns a room or ErrNotFound.
func (s *Store) GetRoom(ctx context.Context, id string) (*Room, error) {
	r, err := scanRoom(s.db.QueryRowContext(ctx, `SELECT `+roomCols+` FROM wb_rooms WHERE id = $1`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return r, nil
}

// CreateRoom validates r and inserts it. It fills ID and the timestamps. An
// overlap with a team room or a channel that is already a room is ErrConflict.
func (s *Store) CreateRoom(ctx context.Context, r *Room) (err error) {
	if !model.IsValidId(r.TeamID) {
		return invalid("team_id", "must be a valid id")
	}
	if !model.IsValidId(r.ChannelID) {
		return invalid("channel_id", "must be a valid id")
	}
	if err = roomGeometry(r.X, r.Y, r.W, r.H); err != nil {
		return err
	}
	defer func() { err = retryable(err) }()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err = lockTeamRooms(ctx, tx, r.TeamID); err != nil {
		return err
	}
	if err = lockRoomOverlap(ctx, tx, r.TeamID, "", r.X, r.Y, r.W, r.H); err != nil {
		return err
	}
	r.ID = model.NewId()
	r.CreateAt = model.GetMillis()
	r.UpdateAt = r.CreateAt
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_rooms (`+roomCols+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
		r.ID, r.TeamID, r.ChannelID, r.X, r.Y, r.W, r.H, r.CreateAt, r.UpdateAt); err != nil {
		var pqErr *pq.Error
		if errors.As(err, &pqErr) && pqErr.Code == "23505" {
			return fmt.Errorf("%w: channel already a room", ErrConflict)
		}
		return err
	}
	return tx.Commit()
}

type roomQuerier interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

// lockRoomOverlap row-locks the team's rooms and returns ErrConflict if the
// box overlaps any room other than skipID.
func lockRoomOverlap(ctx context.Context, tx roomQuerier, teamID, skipID string, x, y, w, h int) error {
	rows, err := tx.QueryContext(ctx, `SELECT `+roomCols+` FROM wb_rooms WHERE team_id = $1 FOR UPDATE`, teamID)
	if err != nil {
		return err
	}
	defer rows.Close()
	clash := false
	for rows.Next() {
		o, err := scanRoom(rows)
		if err != nil {
			return err
		}
		if o.ID != skipID && roomsOverlap(x, y, w, h, o.X, o.Y, o.W, o.H) {
			clash = true
		}
	}
	if err = rows.Err(); err != nil {
		return err
	}
	if clash {
		return fmt.Errorf("%w: room overlaps", ErrConflict)
	}
	return nil
}

// MoveRoom sets a room's box. An overlap with another room is ErrConflict.
func (s *Store) MoveRoom(ctx context.Context, id string, x, y, w, h int) (_ *Room, err error) {
	defer func() { err = retryable(err) }()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	var team string
	if err = tx.QueryRowContext(ctx, `SELECT team_id FROM wb_rooms WHERE id = $1`, id).Scan(&team); err != nil {
		return nil, notFoundIf(err)
	}
	if err = roomGeometry(x, y, w, h); err != nil {
		return nil, err
	}
	if err = lockTeamRooms(ctx, tx, team); err != nil {
		return nil, err
	}
	if err = lockRoomOverlap(ctx, tx, team, id, x, y, w, h); err != nil {
		return nil, err
	}
	r, err := scanRoom(tx.QueryRowContext(ctx, `UPDATE wb_rooms SET x = $2, y = $3, w = $4, h = $5, update_at = $6 WHERE id = $1 RETURNING `+roomCols,
		id, x, y, w, h, model.GetMillis()))
	if err != nil {
		return nil, notFoundIf(err)
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return r, nil
}

// DeleteRoom deletes a room or returns ErrNotFound.
func (s *Store) DeleteRoom(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM wb_rooms WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err == nil && n == 0 {
		return ErrNotFound
	}
	return nil
}

// lockTeamRooms serializes room writes per team for the transaction, so
// concurrent creates and moves cannot both pass the overlap check.
func lockTeamRooms(ctx context.Context, tx *sql.Tx, teamID string) error {
	_, err := tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtext('wb_rooms:' || $1))`, teamID)
	return err
}
