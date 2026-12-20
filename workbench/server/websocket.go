package main

import (
	"encoding/json"
	"strings"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// publishToTeam sends a plugin websocket event to every member of the team.
// An empty team id would broadcast server-wide, so it is refused.
func (p *Plugin) publishToTeam(event, teamID string, payload map[string]any) {
	if strings.TrimSpace(teamID) == "" {
		p.API.LogError("workbench: publishToTeam called without team id", "event", event)
		return
	}
	p.API.PublishWebSocketEvent(event, wirePayload(payload), &model.WebsocketBroadcast{TeamId: teamID})
}

// publishToTeamExcept is publishToTeam without the listed users, who get a
// different event instead (so they never see two events for one change).
func (p *Plugin) publishToTeamExcept(event, teamID string, payload map[string]any, omit []string) {
	if strings.TrimSpace(teamID) == "" {
		p.API.LogError("workbench: publishToTeamExcept called without team id", "event", event)
		return
	}
	b := &model.WebsocketBroadcast{TeamId: teamID}
	if len(omit) > 0 {
		b.OmitUsers = make(map[string]bool, len(omit))
		for _, u := range omit {
			b.OmitUsers[u] = true
		}
	}
	p.API.PublishWebSocketEvent(event, wirePayload(payload), b)
}

// wirePayload makes the payload safe for the plugin RPC, which gob-encodes it:
// gob only knows primitives, map[string]any and []any, and an unregistered
// struct such as *store.Issue fails the encode and corrupts the connection.
// The whole payload goes through its JSON form, so structs nested inside maps
// and slices are converted too (numbers become float64). If some value cannot
// be marshaled, each key is converted on its own and only the bad keys become
// nil, so one bad value does not drop the event.
func wirePayload(payload map[string]any) map[string]any {
	if payload == nil {
		return nil
	}
	if raw, err := json.Marshal(payload); err == nil {
		var out map[string]any
		if err := json.Unmarshal(raw, &out); err == nil {
			return out
		}
	}
	out := make(map[string]any, len(payload))
	for k, v := range payload {
		switch v.(type) {
		case nil, string, bool, int, int64, float64, map[string]any, []any:
			out[k] = v
			continue
		}
		raw, err := json.Marshal(v)
		if err != nil {
			out[k] = nil
			continue
		}
		var generic any
		if err := json.Unmarshal(raw, &generic); err != nil {
			out[k] = nil
			continue
		}
		out[k] = generic
	}
	return out
}

// publishToUser sends a plugin websocket event to one user's connections.
// An empty user id would broadcast server-wide, so it is refused.
func (p *Plugin) publishToUser(event, userID string, payload map[string]any) {
	if strings.TrimSpace(userID) == "" {
		p.API.LogError("workbench: publishToUser called without user id", "event", event)
		return
	}
	if event == "inbox_item" {
		if it, ok := payload["item"].(*store.InboxItem); ok {
			go p.forwardTelegram(userID, it)
		}
	}
	p.API.PublishWebSocketEvent(event, wirePayload(payload), &model.WebsocketBroadcast{UserId: userID})
}
