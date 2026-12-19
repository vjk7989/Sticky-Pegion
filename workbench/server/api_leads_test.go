package main

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const ldLead = "ldleadldleadldleadldlead11"
const ldUser = "lduserlduserlduserlduser11"

type fakeLeads struct {
	created *store.Lead
	patch   store.LeadPatch
	deleted string
}

func (f *fakeLeads) ListLeads(_ context.Context, _ string) ([]*store.Lead, error) { return nil, nil }

func (f *fakeLeads) GetLead(_ context.Context, id string) (*store.Lead, error) {
	if id == ldLead {
		return &store.Lead{ID: id, TeamID: teamID}, nil
	}
	return nil, store.ErrNotFound
}

func (f *fakeLeads) CreateLead(_ context.Context, l *store.Lead) error {
	l.ID = "newleadnewleadnewlead11111"
	f.created = l
	return nil
}

func (f *fakeLeads) PatchLead(_ context.Context, id string, p store.LeadPatch) (*store.Lead, error) {
	f.patch = p
	return &store.Lead{ID: id, TeamID: teamID}, nil
}

func (f *fakeLeads) DeleteLead(_ context.Context, id string) error {
	f.deleted = id
	return nil
}

func leadPlugin(t *testing.T, isMember bool) (*Plugin, *fakeLeads) {
	t.Helper()
	p, api := apiPlugin(t)
	fl := &fakeLeads{}
	p.leads = fl
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	api.On("HasPermissionToTeam", ldUser, teamID, model.PermissionViewTeam).Return(isMember).Maybe()
	return p, fl
}

const leadTeamPath = "/api/v1/teams/" + teamID + "/leads"

func TestLeadsMemberCRUD(t *testing.T) {
	p, fl := leadPlugin(t, true)
	rec := projReq(p, "GET", leadTeamPath, ldUser, "")
	assert.Equal(t, 200, rec.Code)
	assert.JSONEq(t, `[]`, rec.Body.String())
	require.Equal(t, 201, projReq(p, "POST", leadTeamPath, ldUser, `{"title":"L","funnel_id":"f","stage_id":"s"}`).Code)
	assert.Equal(t, ldUser, fl.created.OwnerID, "empty owner is the requester")
	assert.Equal(t, ldUser, fl.created.CreatedBy)
	assert.Equal(t, "open", fl.created.Status)
	assert.Equal(t, teamID, fl.created.TeamID)
	assert.Equal(t, 200, projReq(p, "PATCH", "/api/v1/leads/"+ldLead, ldUser, `{"status":"won","owner_id":"`+ldUser+`"}`).Code)
	assert.Equal(t, "won", *fl.patch.Status)
	assert.Equal(t, 400, projReq(p, "PATCH", "/api/v1/leads/"+ldLead, ldUser, `{"funnel_id":"x"}`).Code)
	assert.Equal(t, 400, projReq(p, "PATCH", "/api/v1/leads/"+ldLead, ldUser, `{"owner_id":""}`).Code)
	assert.Equal(t, 204, projReq(p, "DELETE", "/api/v1/leads/"+ldLead, ldUser, "").Code)
	assert.Equal(t, ldLead, fl.deleted)
}

func TestLeadsNonMember403AndNilStore503(t *testing.T) {
	p, fl := leadPlugin(t, false)
	assert.Equal(t, 403, projReq(p, "GET", leadTeamPath, ldUser, "").Code)
	assert.Equal(t, 403, projReq(p, "DELETE", "/api/v1/leads/"+ldLead, ldUser, "").Code)
	assert.Equal(t, "", fl.deleted)
	p.leads = nil
	assert.Equal(t, 503, projReq(p, "GET", leadTeamPath, ldUser, "").Code)
}
