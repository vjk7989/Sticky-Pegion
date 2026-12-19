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
	dpDept  = "dpdeptdpdeptdpdeptdpdept11"
	dpHead  = "dpheaddpheaddpheaddphead11"
	dpOther = "dpotherdpotherdpotherdpo11"
)

type fakeDepartments struct {
	err     error
	calls   int
	created *store.Department
	deleted string
}

func (f *fakeDepartments) ListDepartments(_ context.Context, _ string) ([]*store.Department, error) {
	f.calls++
	return nil, f.err
}

func (f *fakeDepartments) GetDepartment(_ context.Context, id string) (*store.Department, error) {
	f.calls++
	if id != dpDept {
		return nil, store.ErrNotFound
	}
	return &store.Department{ID: dpDept, TeamID: teamID, Name: "Eng"}, nil
}

func (f *fakeDepartments) CreateDepartment(_ context.Context, d *store.Department) error {
	f.calls++
	if f.err != nil {
		return f.err
	}
	d.ID = "newdeptnewdeptnewdeptnew11"
	f.created = d
	return nil
}

func (f *fakeDepartments) PatchDepartment(_ context.Context, id string, p store.DepartmentPatch) (*store.Department, error) {
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	d := store.Department{ID: id, TeamID: teamID, Name: "Eng"}
	if p.Name != nil {
		d.Name = *p.Name
	}
	return &d, nil
}

func (f *fakeDepartments) DeleteDepartment(_ context.Context, id string) error {
	f.calls++
	if f.err != nil {
		return f.err
	}
	f.deleted = id
	return nil
}

func deptPlugin(t *testing.T, isMember, isAdmin bool) (*Plugin, *fakeDepartments) {
	t.Helper()
	p, api := apiPlugin(t)
	fd := &fakeDepartments{}
	p.departments = fd
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(isMember).Maybe()
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionManageTeam).Return(isAdmin).Maybe()
	api.On("HasPermissionToTeam", dpOther, teamID, model.PermissionViewTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", dpHead, teamID, model.PermissionViewTeam).Return(true).Maybe()
	return p, fd
}

const deptTeamPath = "/api/v1/teams/" + teamID + "/departments"

func TestDepartmentsAdminCreate(t *testing.T) {
	p, fd := deptPlugin(t, true, true)
	require.Equal(t, 201, projReq(p, "POST", deptTeamPath, "u1", `{"name":"Eng","head_user_id":"`+dpHead+`"}`).Code)
	assert.Equal(t, &store.Department{ID: "newdeptnewdeptnewdeptnew11", TeamID: teamID, Name: "Eng", HeadUserID: dpHead}, fd.created)
}

func TestDepartmentsNonAdminWritesAre403(t *testing.T) {
	p, fd := deptPlugin(t, true, false)
	assert.Equal(t, 403, projReq(p, "POST", deptTeamPath, "u1", `{"name":"Eng"}`).Code)
	assert.Equal(t, 403, projReq(p, "PATCH", "/api/v1/departments/"+dpDept, "u1", `{"name":"x"}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", "/api/v1/departments/"+dpDept, "u1", "").Code)
	assert.Nil(t, fd.created)
	assert.Equal(t, "", fd.deleted)
}

func TestDepartmentsMemberListIsEmptyArray(t *testing.T) {
	p, _ := deptPlugin(t, true, false)
	rec := projReq(p, "GET", deptTeamPath, "u1", "")
	assert.Equal(t, 200, rec.Code)
	assert.JSONEq(t, `[]`, rec.Body.String())
}

func TestDepartmentsNonMemberIs403(t *testing.T) {
	p, fd := deptPlugin(t, false, false)
	assert.Equal(t, 403, projReq(p, "GET", deptTeamPath, "u1", "").Code)
	assert.Equal(t, 403, projReq(p, "DELETE", "/api/v1/departments/"+dpDept, "u1", "").Code)
	assert.Equal(t, 1, fd.calls)
}

func TestDepartmentsNilStoreIs503(t *testing.T) {
	p, _ := deptPlugin(t, true, true)
	p.departments = nil
	assert.Equal(t, 503, projReq(p, "GET", deptTeamPath, "u1", "").Code)
}

func TestDepartmentsHeadMustBeMemberAndIDsValidated(t *testing.T) {
	p, fd := deptPlugin(t, true, true)
	assert.Equal(t, 400, projReq(p, "POST", deptTeamPath, "u1", `{"name":"Eng","head_user_id":"`+dpOther+`"}`).Code)
	assert.Equal(t, 400, projReq(p, "POST", deptTeamPath, "u1", `{"name":"Eng","head_user_id":"bad"}`).Code)
	assert.Equal(t, 400, projReq(p, "PATCH", "/api/v1/departments/bad", "u1", `{}`).Code)
	assert.Nil(t, fd.created)
	assert.Equal(t, 0, fd.calls)
}

func TestDepartmentsConflictIs409(t *testing.T) {
	p, fd := deptPlugin(t, true, true)
	fd.err = store.ErrConflict
	assert.Equal(t, 409, projReq(p, "POST", deptTeamPath, "u1", `{"name":"Eng"}`).Code)
}
