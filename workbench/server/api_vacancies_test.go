package main

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const vcVacancy = "vcvacancyvcvacancyvcvac111"
const vcManager = "vcmanagervcmanagervcmana11"

type fakeVacancies struct {
	created *store.Vacancy
	put     *store.Vacancy
	deleted string
}

func (f *fakeVacancies) ListVacancies(_ context.Context, _ string) ([]*store.Vacancy, error) {
	return nil, nil
}

func (f *fakeVacancies) GetVacancy(_ context.Context, id string) (*store.Vacancy, error) {
	if id == vcVacancy {
		return &store.Vacancy{ID: id, TeamID: teamID}, nil
	}
	return nil, store.ErrNotFound
}

func (f *fakeVacancies) CreateVacancy(_ context.Context, v *store.Vacancy) error {
	v.ID = "newvacancynewvacancynew11111"
	f.created = v
	return nil
}

func (f *fakeVacancies) PutVacancy(_ context.Context, id string, in *store.Vacancy) (*store.Vacancy, error) {
	f.put = in
	return &store.Vacancy{ID: id, TeamID: teamID, Title: in.Title}, nil
}

func (f *fakeVacancies) DeleteVacancy(_ context.Context, id string) error {
	f.deleted = id
	return nil
}

func vacancyPlugin(t *testing.T, isMember bool) (*Plugin, *fakeVacancies) {
	t.Helper()
	p, api := apiPlugin(t)
	fv := &fakeVacancies{}
	p.vacancies = fv
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(isMember).Maybe()
	api.On("HasPermissionToTeam", vcManager, teamID, model.PermissionViewTeam).Return(true).Maybe()
	return p, fv
}

const vacancyTeamPath = "/api/v1/teams/" + teamID + "/vacancies"

func TestVacanciesMemberCRUD(t *testing.T) {
	p, fv := vacancyPlugin(t, true)
	rec := projReq(p, "GET", vacancyTeamPath, "u1", "")
	assert.Equal(t, 200, rec.Code)
	assert.JSONEq(t, `[]`, rec.Body.String())
	require.Equal(t, 201, projReq(p, "POST", vacancyTeamPath, "u1", `{"title":"Eng","status":"open","hiring_manager_id":"`+vcManager+`","stages":[{"name":"Applied"}]}`).Code)
	assert.Equal(t, "u1", fv.created.CreatedBy)
	assert.Equal(t, teamID, fv.created.TeamID)
	assert.Equal(t, vcManager, fv.created.HiringManagerID)
	assert.Equal(t, "Applied", fv.created.Stages[0].Name)
	assert.Equal(t, 200, projReq(p, "PUT", "/api/v1/vacancies/"+vcVacancy, "u1", `{"title":"T","status":"closed","stages":[{"id":"s1","name":"A"}]}`).Code)
	assert.Equal(t, "T", fv.put.Title)
	assert.Equal(t, "s1", fv.put.Stages[0].ID)
	assert.Equal(t, 204, projReq(p, "DELETE", "/api/v1/vacancies/"+vcVacancy, "u1", "").Code)
	assert.Equal(t, vcVacancy, fv.deleted)
}

func TestVacanciesBadInput(t *testing.T) {
	p, fv := vacancyPlugin(t, true)
	assert.Equal(t, 400, projReq(p, "POST", vacancyTeamPath, "u1", `{"title":"x","bogus":1}`).Code)
	assert.Equal(t, 400, projReq(p, "POST", vacancyTeamPath, "u1", `{"title":"x","hiring_manager_id":"nope"}`).Code)
	assert.Nil(t, fv.created)
	assert.Equal(t, 404, projReq(p, "PUT", "/api/v1/vacancies/"+fnFunnel, "u1", `{"title":"x"}`).Code)
}

func TestVacanciesNonMember403AndNilStore503(t *testing.T) {
	p, fv := vacancyPlugin(t, false)
	assert.Equal(t, 403, projReq(p, "GET", vacancyTeamPath, "u1", "").Code)
	assert.Equal(t, 403, projReq(p, "DELETE", "/api/v1/vacancies/"+vcVacancy, "u1", "").Code)
	assert.Equal(t, "", fv.deleted)
	p.vacancies = nil
	assert.Equal(t, 503, projReq(p, "GET", vacancyTeamPath, "u1", "").Code)
}
