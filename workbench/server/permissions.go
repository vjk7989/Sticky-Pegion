package main

import (
	"net/http"

	"github.com/mattermost/mattermost/server/public/model"
)

// permError is an access failure that maps directly to an HTTP status.
type permError struct {
	status int
	msg    string
}

func (e *permError) Error() string { return e.msg }

// isTeamAdmin reports whether the user may manage the team.
func (p *Plugin) isTeamAdmin(userID, teamID string) bool {
	return p.API.HasPermissionToTeam(userID, teamID, model.PermissionManageTeam)
}

// requireTeamMember returns a *permError (400 invalid id, 403 not a member) or nil.
func (p *Plugin) requireTeamMember(userID, teamID string) error {
	if !model.IsValidId(teamID) {
		return &permError{status: http.StatusBadRequest, msg: "invalid team id"}
	}
	if !p.API.HasPermissionToTeam(userID, teamID, model.PermissionViewTeam) {
		return &permError{status: http.StatusForbidden, msg: "forbidden"}
	}
	return nil
}
