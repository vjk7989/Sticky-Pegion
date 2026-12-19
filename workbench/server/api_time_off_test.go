package main

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	toMe    = "tomemetomemetomemetomeme11"
	toOther = "toothertoothertoothertoo11"
	toEntry = "toentrytoentrytoentryton11"
	toMine  = "tominetominetominetomine11"
)

type fakeTimeOff struct {
	created *store.TimeOff
	deleted string
	listed  bool
}

func (f *fakeTimeOff) ListTimeOff(_ context.Context, _, _, _ string) ([]*store.TimeOff, error) {
	f.listed = true
	return nil, nil
}

func (f *fakeTimeOff) GetTimeOff(_ context.Context, id string) (*store.TimeOff, error) {
	switch id {
	case toEntry:
		return &store.TimeOff{ID: id, TeamID: teamID, UserID: toOther}, nil
	case toMine:
		return &store.TimeOff{ID: id, TeamID: teamID, UserID: toMe}, nil
	}
	return nil, store.ErrNotFound
}

func (f *fakeTimeOff) CreateTimeOff(_ context.Context, t *store.TimeOff) error {
	t.ID = "newtimeoffnewtimeoffnewt11"
	f.created = t
	return nil
}

func (f *fakeTimeOff) PatchTimeOff(_ context.Context, id string, _ store.TimeOffPatch) (*store.TimeOff, error) {
	return &store.TimeOff{ID: id, TeamID: teamID}, nil
}

func (f *fakeTimeOff) DeleteTimeOff(_ context.Context, id string) error {
	f.deleted = id
	return nil
}

func timeOffPlugin(t *testing.T, isAdmin bool) (*Plugin, *fakeTimeOff) {
	t.Helper()
	p, api := apiPlugin(t)
	ft := &fakeTimeOff{}
	p.timeOff = ft
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	api.On("HasPermissionToTeam", toMe, teamID, model.PermissionViewTeam).Return(true).Maybe()
	api.On("HasPermissionToTeam", toMe, teamID, model.PermissionManageTeam).Return(isAdmin).Maybe()
	api.On("HasPermissionToTeam", toOther, teamID, model.PermissionViewTeam).Return(true).Maybe()
	return p, ft
}

const timeOffPath = "/api/v1/teams/" + teamID + "/time-off"

func TestTimeOffMemberCreatesOwn(t *testing.T) {
	p, ft := timeOffPlugin(t, false)
	require.Equal(t, 201, projReq(p, "POST", timeOffPath, toMe, `{"kind":"vacation","start_date":"2027-01-01","end_date":"2027-01-02"}`).Code)
	assert.Equal(t, toMe, ft.created.UserID)
	assert.Equal(t, toMe, ft.created.CreatedBy)
}

func TestTimeOffCreateForOtherNeedsAdmin(t *testing.T) {
	body := `{"user_id":"` + toOther + `","kind":"sick","start_date":"2027-01-01","end_date":"2027-01-01"}`
	p, ft := timeOffPlugin(t, false)
	assert.Equal(t, 403, projReq(p, "POST", timeOffPath, toMe, body).Code)
	assert.Nil(t, ft.created)
	p, ft = timeOffPlugin(t, true)
	require.Equal(t, 201, projReq(p, "POST", timeOffPath, toMe, body).Code)
	assert.Equal(t, toOther, ft.created.UserID)
	assert.Equal(t, toMe, ft.created.CreatedBy)
}

func TestTimeOffListNeedsFromAndTo(t *testing.T) {
	p, ft := timeOffPlugin(t, false)
	assert.Equal(t, 400, projReq(p, "GET", timeOffPath+"?to=2027-01-02", toMe, "").Code)
	assert.False(t, ft.listed)
	rec := projReq(p, "GET", timeOffPath+"?from=2027-01-01&to=2027-01-02", toMe, "")
	assert.Equal(t, 200, rec.Code)
	assert.JSONEq(t, `[]`, rec.Body.String())
}

func TestTimeOffOwnerPatchesOtherMemberCannot(t *testing.T) {
	p, _ := timeOffPlugin(t, false)
	assert.Equal(t, 200, projReq(p, "PATCH", "/api/v1/time-off/"+toMine, toMe, `{"note":"x"}`).Code)
	assert.Equal(t, 403, projReq(p, "PATCH", "/api/v1/time-off/"+toEntry, toMe, `{"note":"x"}`).Code)
	assert.Equal(t, 400, projReq(p, "PATCH", "/api/v1/time-off/"+toMine, toMe, `{"user_id":"`+toOther+`"}`).Code)
}

func TestTimeOffAdminDeletes(t *testing.T) {
	p, ft := timeOffPlugin(t, true)
	assert.Equal(t, 204, projReq(p, "DELETE", "/api/v1/time-off/"+toEntry, toMe, "").Code)
	assert.Equal(t, toEntry, ft.deleted)
	p, ft = timeOffPlugin(t, false)
	assert.Equal(t, 403, projReq(p, "DELETE", "/api/v1/time-off/"+toEntry, toMe, "").Code)
	assert.Equal(t, 400, projReq(p, "DELETE", "/api/v1/time-off/bad", toMe, "").Code)
	assert.Equal(t, "", ft.deleted)
}

func TestTimeOffBadUserAndNilStore(t *testing.T) {
	p, _ := timeOffPlugin(t, true)
	assert.Equal(t, 400, projReq(p, "POST", timeOffPath, toMe, `{"user_id":"bad","kind":"sick"}`).Code)
	p.timeOff = nil
	assert.Equal(t, 503, projReq(p, "GET", timeOffPath+"?from=a&to=b", toMe, "").Code)
}
