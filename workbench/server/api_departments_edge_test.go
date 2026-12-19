package main

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

var (
	dpeMe      = "dpeme" + strings.Repeat("a", 21)
	dpeHead    = "dpehead" + strings.Repeat("b", 19)
	dpeOut     = "dpeout" + strings.Repeat("c", 20)
	dpeTeam2   = "dpeteam2" + strings.Repeat("d", 18)
	dpeDept    = "dpedept" + strings.Repeat("e", 19)
	dpeForeign = "dpeforeign" + strings.Repeat("f", 16)
	dpeMissing = "dpemissing" + strings.Repeat("g", 16)
)

// dpeStore is a department store fake that counts every call.
type dpeStore struct {
	calls                                        int
	list                                         []*store.Department
	listErr, getErr, createErr, patchErr, delErr error
	created                                      *store.Department
	patched                                      *store.DepartmentPatch
	deleted                                      string
}

func (f *dpeStore) ListDepartments(_ context.Context, _ string) ([]*store.Department, error) {
	f.calls++
	return f.list, f.listErr
}

func (f *dpeStore) GetDepartment(_ context.Context, id string) (*store.Department, error) {
	f.calls++
	if f.getErr != nil {
		return nil, f.getErr
	}
	switch id {
	case dpeDept:
		return &store.Department{ID: id, TeamID: teamID, Name: "Eng"}, nil
	case dpeForeign:
		return &store.Department{ID: id, TeamID: dpeTeam2, Name: "Ops"}, nil
	}
	return nil, store.ErrNotFound
}

func (f *dpeStore) CreateDepartment(_ context.Context, d *store.Department) error {
	f.calls++
	if f.createErr != nil {
		return f.createErr
	}
	d.ID = "dpenew" + strings.Repeat("h", 20)
	f.created = d
	return nil
}

func (f *dpeStore) PatchDepartment(_ context.Context, id string, p store.DepartmentPatch) (*store.Department, error) {
	f.calls++
	if f.patchErr != nil {
		return nil, f.patchErr
	}
	f.patched = &p
	return &store.Department{ID: id, TeamID: teamID, Name: "Eng"}, nil
}

func (f *dpeStore) DeleteDepartment(_ context.Context, id string) error {
	f.calls++
	if f.delErr != nil {
		return f.delErr
	}
	f.deleted = id
	return nil
}

func dpeSetup(t *testing.T, member, admin bool) (*Plugin, *dpeStore) {
	t.Helper()
	p, api := apiPlugin(t)
	fs := &dpeStore{}
	p.departments = fs
	p.store = &fakeStore{}
	api.On("HasPermissionToTeam", dpeMe, teamID, model.PermissionViewTeam).Return(member).Maybe()
	api.On("HasPermissionToTeam", dpeMe, teamID, model.PermissionManageTeam).Return(admin).Maybe()
	api.On("HasPermissionToTeam", dpeMe, dpeTeam2, model.PermissionViewTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", dpeMe, dpeTeam2, model.PermissionManageTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", dpeHead, teamID, model.PermissionViewTeam).Return(true).Maybe()
	api.On("HasPermissionToTeam", dpeOut, teamID, model.PermissionViewTeam).Return(false).Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	return p, fs
}

const dpeTeamPath = "/api/v1/teams/" + teamID + "/departments"

func dpeByID(id string) string { return "/api/v1/departments/" + id }

type dpeRoute struct{ method, path, body string }

func dpeRoutes() []dpeRoute {
	return []dpeRoute{
		{"GET", dpeTeamPath, ""},
		{"POST", dpeTeamPath, `{"name":"Eng"}`},
		{"PATCH", dpeByID(dpeDept), `{"name":"X"}`},
		{"DELETE", dpeByID(dpeDept), ""},
	}
}

func TestDepartmentEdgeIDsAreValid(t *testing.T) {
	for _, id := range []string{dpeMe, dpeHead, dpeOut, dpeTeam2, dpeDept, dpeForeign, dpeMissing} {
		assert.True(t, model.IsValidId(id), id)
	}
}

func TestDepartmentEdgeNoUserIs401(t *testing.T) {
	for _, rt := range dpeRoutes() {
		p, fs := dpeSetup(t, true, true)
		assert.Equal(t, 401, projReq(p, rt.method, rt.path, "", rt.body).Code, rt.method+" "+rt.path)
		assert.Equal(t, 0, fs.calls, rt.method)
	}
}

func TestDepartmentEdgeNonMemberTeamRoutesSkipStore(t *testing.T) {
	p, fs := dpeSetup(t, false, false)
	assert.Equal(t, 403, projReq(p, "GET", dpeTeamPath, dpeMe, "").Code)
	assert.Equal(t, 403, projReq(p, "POST", dpeTeamPath, dpeMe, `{"name":"Eng"}`).Code)
	assert.Equal(t, 0, fs.calls)
}

func TestDepartmentEdgeNonMemberByIDNeverWrites(t *testing.T) {
	p, fs := dpeSetup(t, false, false)
	assert.Equal(t, 403, projReq(p, "PATCH", dpeByID(dpeDept), dpeMe, `{"name":"X"}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", dpeByID(dpeDept), dpeMe, "").Code)
	assert.Nil(t, fs.patched)
	assert.Equal(t, "", fs.deleted)
	assert.Equal(t, 2, fs.calls, "only the two loads")
}

func TestDepartmentEdgeOtherTeamDepartmentIs403EvenForAdmin(t *testing.T) {
	p, fs := dpeSetup(t, true, true)
	assert.Equal(t, 403, projReq(p, "PATCH", dpeByID(dpeForeign), dpeMe, `{"name":"X"}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", dpeByID(dpeForeign), dpeMe, "").Code)
	assert.Nil(t, fs.patched)
	assert.Equal(t, "", fs.deleted)
}

func TestDepartmentEdgeMalformedIDsAre400BeforeStore(t *testing.T) {
	bad := []string{"bad", strings.Repeat("a", 25), strings.Repeat("a", 27), strings.Repeat("a", 25) + "-", strings.Repeat("a", 25) + "_"}
	for _, id := range bad {
		p, fs := dpeSetup(t, true, true)
		assert.Equal(t, 400, projReq(p, "PATCH", dpeByID(id), dpeMe, `{"name":"X"}`).Code, id)
		assert.Equal(t, 400, projReq(p, "DELETE", dpeByID(id), dpeMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "GET", "/api/v1/teams/"+id+"/departments", dpeMe, "").Code, id)
		assert.Equal(t, 400, projReq(p, "POST", "/api/v1/teams/"+id+"/departments", dpeMe, `{"name":"X"}`).Code, id)
		assert.Equal(t, 0, fs.calls, id)
	}
}

func TestDepartmentEdgeNilStoresAre503(t *testing.T) {
	for _, rt := range dpeRoutes() {
		p, _ := dpeSetup(t, true, true)
		p.departments = nil
		assert.Equal(t, 503, projReq(p, rt.method, rt.path, dpeMe, rt.body).Code, rt.method)
		p, _ = dpeSetup(t, true, true)
		p.store = nil
		assert.Equal(t, 503, projReq(p, rt.method, rt.path, dpeMe, rt.body).Code, "nil p.store "+rt.method)
	}
}

func TestDepartmentEdgeBadBodiesAre400(t *testing.T) {
	for _, body := range []string{`{"name":"Eng","team_id":"` + teamID + `"}`, `{"name":"Eng","id":"x"}`, `{"name":"Eng"}{}`, ``, `[]`, `{"name":1}`} {
		p, fs := dpeSetup(t, true, true)
		assert.Equal(t, 400, projReq(p, "POST", dpeTeamPath, dpeMe, body).Code, body)
		assert.Nil(t, fs.created, body)
	}
	for _, body := range []string{`{"bogus":1}`, `{"team_id":"` + teamID + `"}`, `{"name":"X"} x`, ``} {
		p, fs := dpeSetup(t, true, true)
		assert.Equal(t, 400, projReq(p, "PATCH", dpeByID(dpeDept), dpeMe, body).Code, body)
		assert.Nil(t, fs.patched, body)
	}
}

func TestDepartmentEdgeStoreErrorsMap(t *testing.T) {
	cases := []struct {
		err  error
		code int
	}{{store.ErrInvalid, 400}, {store.ErrNotFound, 404}, {store.ErrConflict, 409}, {errors.New("boom"), 500}}
	for _, c := range cases {
		p, fs := dpeSetup(t, true, true)
		fs.listErr, fs.createErr, fs.patchErr, fs.delErr = c.err, c.err, c.err, c.err
		assert.Equal(t, c.code, projReq(p, "GET", dpeTeamPath, dpeMe, "").Code, "list %v", c.err)
		assert.Equal(t, c.code, projReq(p, "POST", dpeTeamPath, dpeMe, `{"name":"Eng"}`).Code, "create %v", c.err)
		assert.Equal(t, c.code, projReq(p, "PATCH", dpeByID(dpeDept), dpeMe, `{"name":"X"}`).Code, "patch %v", c.err)
		assert.Equal(t, c.code, projReq(p, "DELETE", dpeByID(dpeDept), dpeMe, "").Code, "delete %v", c.err)

		p, fs = dpeSetup(t, true, true)
		fs.getErr = c.err
		assert.Equal(t, c.code, projReq(p, "PATCH", dpeByID(dpeDept), dpeMe, `{"name":"X"}`).Code, "get %v", c.err)
		assert.Equal(t, c.code, projReq(p, "DELETE", dpeByID(dpeDept), dpeMe, "").Code, "get %v", c.err)
		assert.Nil(t, fs.patched)
	}
}

func TestDepartmentEdgeStoreErrorBodyHidesInternals(t *testing.T) {
	p, fs := dpeSetup(t, true, true)
	fs.createErr = errors.New("pq: relation wb_departments secret")
	rec := projReq(p, "POST", dpeTeamPath, dpeMe, `{"name":"Eng"}`)
	assert.Equal(t, 500, rec.Code)
	assert.NotContains(t, rec.Body.String(), "secret")
}

func TestDepartmentEdgeMissingIs404(t *testing.T) {
	p, fs := dpeSetup(t, true, true)
	assert.Equal(t, 404, projReq(p, "PATCH", dpeByID(dpeMissing), dpeMe, `{"name":"X"}`).Code)
	assert.Equal(t, 404, projReq(p, "DELETE", dpeByID(dpeMissing), dpeMe, "").Code)
	assert.Nil(t, fs.patched)
	assert.Equal(t, "", fs.deleted)
}

func TestDepartmentEdgeListShapes(t *testing.T) {
	p, fs := dpeSetup(t, true, false)
	fs.list = []*store.Department{}
	rec := projReq(p, "GET", dpeTeamPath, dpeMe, "")
	require.Equal(t, 200, rec.Code)
	assert.JSONEq(t, `[]`, rec.Body.String())

	fs.list = nil
	rec = projReq(p, "GET", dpeTeamPath, dpeMe, "")
	assert.Equal(t, "[]", strings.TrimSpace(rec.Body.String()))

	fs.list = []*store.Department{{ID: dpeDept, TeamID: teamID, Name: "Eng"}}
	rec = projReq(p, "GET", dpeTeamPath, dpeMe, "")
	assert.Contains(t, rec.Body.String(), dpeDept)
}

func TestDepartmentEdgeAdminCheckedBeforeBody(t *testing.T) {
	// A non-admin learns nothing about body validation or head membership.
	p, fs := dpeSetup(t, true, false)
	assert.Equal(t, 403, projReq(p, "POST", dpeTeamPath, dpeMe, `not json`).Code)
	assert.Equal(t, 403, projReq(p, "POST", dpeTeamPath, dpeMe, `{"name":"Eng","head_user_id":"`+dpeOut+`"}`).Code)
	assert.Equal(t, 403, projReq(p, "PATCH", dpeByID(dpeDept), dpeMe, `{"bogus":1}`).Code)
	assert.Equal(t, 403, projReq(p, "PATCH", dpeByID(dpeDept), dpeMe, `{"head_user_id":"`+dpeOut+`"}`).Code)
	assert.Nil(t, fs.created)
	assert.Nil(t, fs.patched)
}

func TestDepartmentEdgeAdminPatchAndDelete(t *testing.T) {
	p, fs := dpeSetup(t, true, true)
	require.Equal(t, 200, projReq(p, "PATCH", dpeByID(dpeDept), dpeMe, `{"name":"New","head_user_id":"`+dpeHead+`"}`).Code)
	require.NotNil(t, fs.patched)
	assert.Equal(t, "New", *fs.patched.Name)
	assert.Equal(t, dpeHead, *fs.patched.HeadUserID)
	assert.Nil(t, fs.patched.ParentID)
	assert.Equal(t, 204, projReq(p, "DELETE", dpeByID(dpeDept), dpeMe, "").Code)
	assert.Equal(t, dpeDept, fs.deleted)
}

func TestDepartmentEdgePatchHeadMembership(t *testing.T) {
	for _, head := range []string{dpeOut, "bad", strings.Repeat("z", 27)} {
		p, fs := dpeSetup(t, true, true)
		assert.Equal(t, 400, projReq(p, "PATCH", dpeByID(dpeDept), dpeMe, `{"head_user_id":"`+head+`"}`).Code, head)
		assert.Nil(t, fs.patched, head)
	}
	// Clearing the head (empty string) and omitting it (null) both pass through.
	p, fs := dpeSetup(t, true, true)
	require.Equal(t, 200, projReq(p, "PATCH", dpeByID(dpeDept), dpeMe, `{"head_user_id":""}`).Code)
	require.NotNil(t, fs.patched.HeadUserID)
	assert.Equal(t, "", *fs.patched.HeadUserID)
	require.Equal(t, 200, projReq(p, "PATCH", dpeByID(dpeDept), dpeMe, `{"head_user_id":null}`).Code)
	assert.Nil(t, fs.patched.HeadUserID)
}

func TestDepartmentEdgeCreateHeadNotMemberSkipsStore(t *testing.T) {
	p, fs := dpeSetup(t, true, true)
	assert.Equal(t, 400, projReq(p, "POST", dpeTeamPath, dpeMe, `{"name":"Eng","head_user_id":"`+dpeOut+`"}`).Code)
	assert.Equal(t, 0, fs.calls)
	require.Equal(t, 201, projReq(p, "POST", dpeTeamPath, dpeMe, `{"name":"Eng","parent_id":"`+dpeDept+`"}`).Code)
	assert.Equal(t, teamID, fs.created.TeamID, "team comes from the path")
	assert.Equal(t, dpeDept, fs.created.ParentID)
	assert.Equal(t, "", fs.created.HeadUserID)
}
