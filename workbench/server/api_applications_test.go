package main

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const apApp = "apappapappapappapappapapp1"

type fakeApplications struct {
	created *store.Application
	patch   store.ApplicationPatch
	deleted string
}

func (f *fakeApplications) ListApplications(_ context.Context, _ string) ([]*store.Application, error) {
	return nil, nil
}

func (f *fakeApplications) GetApplication(_ context.Context, id string) (*store.Application, error) {
	if id == apApp {
		return &store.Application{ID: id, TeamID: teamID}, nil
	}
	return nil, store.ErrNotFound
}

func (f *fakeApplications) CreateApplication(_ context.Context, a *store.Application) error {
	a.ID = "newappnewappnewappnewapp111"
	f.created = a
	return nil
}

func (f *fakeApplications) PatchApplication(_ context.Context, id string, p store.ApplicationPatch) (*store.Application, error) {
	f.patch = p
	return &store.Application{ID: id, TeamID: teamID}, nil
}

func (f *fakeApplications) DeleteApplication(_ context.Context, id string) error {
	f.deleted = id
	return nil
}

func applicationPlugin(t *testing.T, isMember bool) (*Plugin, *fakeApplications) {
	t.Helper()
	p, api := apiPlugin(t)
	fa := &fakeApplications{}
	p.applications = fa
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(isMember).Maybe()
	return p, fa
}

const applicationTeamPath = "/api/v1/teams/" + teamID + "/applications"

func TestApplicationsMemberCRUD(t *testing.T) {
	p, fa := applicationPlugin(t, true)
	rec := projReq(p, "GET", applicationTeamPath, "u1", "")
	assert.Equal(t, 200, rec.Code)
	assert.JSONEq(t, `[]`, rec.Body.String())
	require.Equal(t, 201, projReq(p, "POST", applicationTeamPath, "u1", `{"vacancy_id":"v","candidate_id":"c","stage_id":"s"}`).Code)
	assert.Equal(t, "u1", fa.created.CreatedBy)
	assert.Equal(t, teamID, fa.created.TeamID)
	assert.Equal(t, "c", fa.created.CandidateID)
	assert.Equal(t, 200, projReq(p, "PATCH", "/api/v1/applications/"+apApp, "u1", `{"status":"hired","stage_id":"s2"}`).Code)
	assert.Equal(t, "hired", *fa.patch.Status)
	assert.Equal(t, "s2", *fa.patch.StageID)
	assert.Equal(t, 400, projReq(p, "PATCH", "/api/v1/applications/"+apApp, "u1", `{"vacancy_id":"x"}`).Code)
	assert.Equal(t, 400, projReq(p, "PATCH", "/api/v1/applications/"+apApp, "u1", `{"candidate_id":"x"}`).Code)
	assert.Equal(t, 204, projReq(p, "DELETE", "/api/v1/applications/"+apApp, "u1", "").Code)
	assert.Equal(t, apApp, fa.deleted)
}

func TestApplicationsNonMember403AndNilStore503(t *testing.T) {
	p, fa := applicationPlugin(t, false)
	assert.Equal(t, 403, projReq(p, "GET", applicationTeamPath, "u1", "").Code)
	assert.Equal(t, 403, projReq(p, "DELETE", "/api/v1/applications/"+apApp, "u1", "").Code)
	assert.Equal(t, "", fa.deleted)
	p.applications = nil
	assert.Equal(t, 503, projReq(p, "GET", applicationTeamPath, "u1", "").Code)
}
