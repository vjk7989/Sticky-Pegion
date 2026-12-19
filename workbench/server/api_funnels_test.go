package main

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const fnFunnel = "fnfunnelfnfunnelfnfunn1111"

type fakeFunnels struct {
	created *store.Funnel
	putName string
	putSt   []*store.FunnelStage
	deleted string
}

func (f *fakeFunnels) ListFunnels(_ context.Context, _ string) ([]*store.Funnel, error) {
	return nil, nil
}

func (f *fakeFunnels) GetFunnel(_ context.Context, id string) (*store.Funnel, error) {
	if id == fnFunnel {
		return &store.Funnel{ID: id, TeamID: teamID}, nil
	}
	return nil, store.ErrNotFound
}

func (f *fakeFunnels) CreateFunnel(_ context.Context, fn *store.Funnel) error {
	fn.ID = "newfunnelnewfunnelnewf11111"
	f.created = fn
	return nil
}

func (f *fakeFunnels) PutFunnel(_ context.Context, id, name string, st []*store.FunnelStage) (*store.Funnel, error) {
	f.putName, f.putSt = name, st
	return &store.Funnel{ID: id, TeamID: teamID, Name: name}, nil
}

func (f *fakeFunnels) DeleteFunnel(_ context.Context, id string) error {
	f.deleted = id
	return nil
}

func funnelPlugin(t *testing.T, isMember bool) (*Plugin, *fakeFunnels) {
	t.Helper()
	p, api := apiPlugin(t)
	ff := &fakeFunnels{}
	p.funnels = ff
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(isMember).Maybe()
	return p, ff
}

const funnelTeamPath = "/api/v1/teams/" + teamID + "/funnels"

func TestFunnelsMemberCRUD(t *testing.T) {
	p, ff := funnelPlugin(t, true)
	rec := projReq(p, "GET", funnelTeamPath, "u1", "")
	assert.Equal(t, 200, rec.Code)
	assert.JSONEq(t, `[]`, rec.Body.String())
	require.Equal(t, 201, projReq(p, "POST", funnelTeamPath, "u1", `{"name":"S","stages":[{"name":"New"}]}`).Code)
	assert.Equal(t, "u1", ff.created.CreatedBy)
	assert.Equal(t, teamID, ff.created.TeamID)
	assert.Equal(t, "New", ff.created.Stages[0].Name)
	assert.Equal(t, 200, projReq(p, "PUT", "/api/v1/funnels/"+fnFunnel, "u1", `{"name":"T","stages":[{"id":"s1","name":"A"}]}`).Code)
	assert.Equal(t, "T", ff.putName)
	assert.Equal(t, "s1", ff.putSt[0].ID)
	assert.Equal(t, 204, projReq(p, "DELETE", "/api/v1/funnels/"+fnFunnel, "u1", "").Code)
	assert.Equal(t, fnFunnel, ff.deleted)
}

func TestFunnelsNonMember403AndNilStore503(t *testing.T) {
	p, ff := funnelPlugin(t, false)
	assert.Equal(t, 403, projReq(p, "GET", funnelTeamPath, "u1", "").Code)
	assert.Equal(t, 403, projReq(p, "DELETE", "/api/v1/funnels/"+fnFunnel, "u1", "").Code)
	assert.Equal(t, "", ff.deleted)
	p.funnels = nil
	assert.Equal(t, 503, projReq(p, "GET", funnelTeamPath, "u1", "").Code)
}
