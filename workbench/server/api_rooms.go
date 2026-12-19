package main

import (
	"context"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/gorilla/mux"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// roomStore is the part of store.Store the office room handlers use.
type roomStore interface {
	ListRooms(ctx context.Context, teamID string) ([]*store.Room, error)
	GetRoom(ctx context.Context, id string) (*store.Room, error)
	CreateRoom(ctx context.Context, r *store.Room) error
	MoveRoom(ctx context.Context, id string, x, y, w, h int) (*store.Room, error)
	DeleteRoom(ctx context.Context, id string) error
}

// withRooms answers 503 when the room store is not configured.
func (p *Plugin) withRooms(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.rooms == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// roomAccess validates the id, loads the room, then checks the user is in its
// team. It writes the error and returns nil on failure.
func (p *Plugin) roomAccess(w http.ResponseWriter, r *http.Request, id string) *store.Room {
	if !validPathID(w, id, "room") {
		return nil
	}
	room, err := p.rooms.GetRoom(r.Context(), id)
	if err == nil && room == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if !p.teamAccess(w, r, room.TeamID) {
		return nil
	}
	return room
}

type roomGeometryBody struct {
	X int `json:"x"`
	Y int `json:"y"`
	W int `json:"w"`
	H int `json:"h"`
}

type roomCreateBody struct {
	Name string `json:"name"`
	roomGeometryBody
}

// roomView is a room plus its channel's names, which the web app cannot look up
// itself because most members have not joined the room's public channel.
type roomView struct {
	*store.Room
	Name        string `json:"name"`
	ChannelName string `json:"channel_name"`
}

// roomViewOf resolves the channel names; a missing, archived or failing channel
// gives empty names. A nil ch means "look it up".
func (p *Plugin) roomViewOf(room *store.Room, ch *model.Channel) roomView {
	v := roomView{Room: room}
	if ch == nil {
		var appErr *model.AppError
		if ch, appErr = p.API.GetChannel(room.ChannelID); appErr != nil {
			p.API.LogDebug("workbench: room channel not found", "channel_id", room.ChannelID, "error", appErr.Error())
			return v
		}
	}
	if ch != nil && ch.DeleteAt == 0 {
		v.Name, v.ChannelName = ch.DisplayName, ch.Name
	}
	return v
}

func (p *Plugin) handleListRooms(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	list, err := p.rooms.ListRooms(r.Context(), teamID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	views := make([]roomView, 0, len(list))
	for _, room := range list {
		views = append(views, p.roomViewOf(room, nil))
	}
	writeJSON(w, http.StatusOK, views)
}

// handleCreateRoom makes the room's public channel first, then the room row;
// if the row cannot be written the channel is deleted again.
func (p *Plugin) handleCreateRoom(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	var body roomCreateBody
	if !decodeBodyLimit(w, r, &body, true, 64<<10) {
		return
	}
	name := strings.TrimSpace(body.Name)
	if n := utf8.RuneCountInString(name); n < 1 || n > 64 || strings.ContainsRune(name, 0) || !utf8.ValidString(name) {
		writeError(w, http.StatusBadRequest, "name must be 1-64 characters without NUL")
		return
	}
	ch, appErr := p.API.CreateChannel(&model.Channel{
		TeamId:      teamID,
		Type:        model.ChannelTypeOpen,
		DisplayName: name,
		Name:        "room-" + model.NewId(),
		CreatorId:   requestUser(r),
	})
	if appErr != nil || ch == nil {
		if appErr != nil {
			p.API.LogError("workbench: create room channel failed", "error", appErr.Error())
		}
		writeError(w, http.StatusInternalServerError, "internal error")
		return
	}
	room := &store.Room{TeamID: teamID, ChannelID: ch.Id, X: body.X, Y: body.Y, W: body.W, H: body.H}
	if err := p.rooms.CreateRoom(r.Context(), room); err != nil {
		if delErr := p.API.DeleteChannel(ch.Id); delErr != nil {
			p.API.LogError("workbench: delete orphan room channel failed", "channel_id", ch.Id, "error", delErr.Error())
		}
		p.writeStoreError(w, err)
		return
	}
	p.publishToTeam("rooms_changed", teamID, map[string]any{"team_id": teamID})
	writeJSON(w, http.StatusCreated, p.roomViewOf(room, ch))
}

func (p *Plugin) handleMoveRoom(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["room_id"]
	cur := p.roomAccess(w, r, id)
	if cur == nil {
		return
	}
	var body roomGeometryBody
	if !decodeBodyLimit(w, r, &body, true, 64<<10) {
		return
	}
	room, err := p.rooms.MoveRoom(r.Context(), id, body.X, body.Y, body.W, body.H)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToTeam("rooms_changed", cur.TeamID, map[string]any{"team_id": cur.TeamID})
	writeJSON(w, http.StatusOK, p.roomViewOf(room, nil))
}

// handleDeleteRoom removes the room only; its channel is kept.
func (p *Plugin) handleDeleteRoom(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["room_id"]
	cur := p.roomAccess(w, r, id)
	if cur == nil {
		return
	}
	if err := p.rooms.DeleteRoom(r.Context(), id); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.publishToTeam("rooms_changed", cur.TeamID, map[string]any{"team_id": cur.TeamID})
	w.WriteHeader(http.StatusNoContent)
}
