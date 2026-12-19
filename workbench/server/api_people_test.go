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
	pplMe    = "pplmepplmepplmepplmepplm11"
	pplOther = "pplotherpplotherpplother11"
	pplNon   = "pplnonmempplnonmempplnon11"
	pplDept  = "ppldeptppldeptppldeptppl11"
)

type fakePeople struct {
	err     error
	cur     *store.HRProfile
	saved   *store.HRProfile
	profile []*store.HRProfile
}

func (f *fakePeople) ListHRProfiles(_ context.Context, _ string) ([]*store.HRProfile, error) {
	return f.profile, f.err
}

func (f *fakePeople) GetHRProfile(_ context.Context, _, _ string) (*store.HRProfile, error) {
	if f.cur == nil {
		return nil, store.ErrNotFound
	}
	return f.cur, nil
}

func (f *fakePeople) PutHRProfile(_ context.Context, p *store.HRProfile) error {
	if f.err != nil {
		return f.err
	}
	f.saved = p
	return nil
}

func peoplePlugin(t *testing.T, isAdmin bool) (*Plugin, *fakePeople) {
	t.Helper()
	p, api := apiPlugin(t)
	fp := &fakePeople{}
	p.people = fp
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	api.On("HasPermissionToTeam", pplMe, teamID, model.PermissionViewTeam).Return(true).Maybe()
	api.On("HasPermissionToTeam", pplMe, teamID, model.PermissionManageTeam).Return(isAdmin).Maybe()
	api.On("HasPermissionToTeam", pplOther, teamID, model.PermissionViewTeam).Return(true).Maybe()
	api.On("HasPermissionToTeam", pplNon, teamID, model.PermissionViewTeam).Return(false).Maybe()
	return p, fp
}

const peoplePath = "/api/v1/teams/" + teamID + "/people"

func TestPeopleSelfEditsTitle(t *testing.T) {
	p, fp := peoplePlugin(t, false)
	require.Equal(t, 200, projReq(p, "PUT", peoplePath+"/"+pplMe, pplMe, `{"title":"Eng"}`).Code)
	assert.Equal(t, &store.HRProfile{TeamID: teamID, UserID: pplMe, Title: "Eng"}, fp.saved)
}

func TestPeopleSelfCannotChangeDepartmentButSameValueIsOK(t *testing.T) {
	p, fp := peoplePlugin(t, false)
	fp.cur = &store.HRProfile{TeamID: teamID, UserID: pplMe, DepartmentID: pplDept}
	assert.Equal(t, 403, projReq(p, "PUT", peoplePath+"/"+pplMe, pplMe, `{"department_id":""}`).Code)
	assert.Nil(t, fp.saved)
	assert.Equal(t, 200, projReq(p, "PUT", peoplePath+"/"+pplMe, pplMe, `{"title":"x","department_id":"`+pplDept+`"}`).Code)
}

func TestPeopleAdminEditsOthersNonAdminCannot(t *testing.T) {
	p, fp := peoplePlugin(t, true)
	assert.Equal(t, 200, projReq(p, "PUT", peoplePath+"/"+pplOther, pplMe, `{"department_id":"`+pplDept+`"}`).Code)
	assert.Equal(t, pplOther, fp.saved.UserID)
	p, fp = peoplePlugin(t, false)
	assert.Equal(t, 403, projReq(p, "PUT", peoplePath+"/"+pplOther, pplMe, `{}`).Code)
	assert.Nil(t, fp.saved)
}

func TestPeopleBadTargetOrManagerIs400(t *testing.T) {
	p, fp := peoplePlugin(t, true)
	assert.Equal(t, 400, projReq(p, "PUT", peoplePath+"/"+pplNon, pplMe, `{}`).Code)
	assert.Equal(t, 400, projReq(p, "PUT", peoplePath+"/bad", pplMe, `{}`).Code)
	assert.Equal(t, 400, projReq(p, "PUT", peoplePath+"/"+pplOther, pplMe, `{"manager_id":"`+pplNon+`"}`).Code)
	assert.Equal(t, 400, projReq(p, "PUT", peoplePath+"/"+pplOther, pplMe, `{"bogus":1}`).Code)
	assert.Nil(t, fp.saved)
}

func TestPeopleListCanAdminAndEmptyArray(t *testing.T) {
	p, _ := peoplePlugin(t, true)
	rec := projReq(p, "GET", peoplePath, pplMe, "")
	assert.Equal(t, 200, rec.Code)
	assert.JSONEq(t, `{"profiles":[],"can_admin":true}`, rec.Body.String())
	p, _ = peoplePlugin(t, false)
	assert.JSONEq(t, `{"profiles":[],"can_admin":false}`, projReq(p, "GET", peoplePath, pplMe, "").Body.String())
}

func TestPeopleNilStore503AndConflict409(t *testing.T) {
	p, fp := peoplePlugin(t, true)
	fp.err = store.ErrConflict
	assert.Equal(t, 409, projReq(p, "PUT", peoplePath+"/"+pplMe, pplMe, `{}`).Code)
	p.people = nil
	assert.Equal(t, 503, projReq(p, "GET", peoplePath, pplMe, "").Code)
}
