package main

import (
	"strings"

	"github.com/mattermost/mattermost/server/public/model"
)

// publishToTeam sends a plugin websocket event to every member of the team.
// An empty team id would broadcast server-wide, so it is refused.
func (p *Plugin) publishToTeam(event, teamID string, payload map[string]any) {
	if strings.TrimSpace(teamID) == "" {
		p.API.LogError("workbench: publishToTeam called without team id", "event", event)
		return
	}
	p.API.PublishWebSocketEvent(event, payload, &model.WebsocketBroadcast{TeamId: teamID})
}
