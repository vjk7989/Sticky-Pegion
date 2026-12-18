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
	drFolder  = "drfolderdrfolderdrfolder11"
	drForeign = "drforeigndrforeigndrforei1"
	drMissing = "drmissingdrmissingdrmissi1"
	drTeam2   = "drteam2drteam2drteam2drt11"
)

type fakeDrive struct {
	err      error
	calls    int
	created  *store.DriveFolder
	patch    store.DriveFolderPatch
	deleted  string
	listTeam string
	listFold string
	folders  map[string]*store.DriveFolder
	files    map[string]*store.DriveFile
	created2 *store.DriveFile
	fpatch   store.DriveFilePatch
	fdeleted string
}

func newFakeDrive() *fakeDrive {
	return &fakeDrive{folders: map[string]*store.DriveFolder{
		drFolder:  {ID: drFolder, TeamID: teamID, Name: "Docs"},
		drForeign: {ID: drForeign, TeamID: drTeam2, Name: "Other"},
	}}
}

func (f *fakeDrive) CreateDriveFolder(_ context.Context, d *store.DriveFolder) error {
	f.calls++
	if f.err != nil {
		return f.err
	}
	d.ID = "newfoldernewfoldernewfol11"
	f.created = d
	return nil
}

func (f *fakeDrive) GetDriveFolder(_ context.Context, id string) (*store.DriveFolder, error) {
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	if d, ok := f.folders[id]; ok {
		cp := *d
		return &cp, nil
	}
	return nil, store.ErrNotFound
}

func (f *fakeDrive) PatchDriveFolder(_ context.Context, id string, p store.DriveFolderPatch) (*store.DriveFolder, error) {
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	f.patch = p
	d := *f.folders[id]
	if p.Name != nil {
		d.Name = *p.Name
	}
	return &d, nil
}

func (f *fakeDrive) DeleteDriveFolder(_ context.Context, id string) error {
	f.calls++
	if f.err != nil {
		return f.err
	}
	f.deleted = id
	return nil
}

func (f *fakeDrive) ListDrive(_ context.Context, team, folder string) (*store.DriveListing, error) {
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	f.listTeam, f.listFold = team, folder
	return &store.DriveListing{Path: []*store.DriveFolder{}, Folders: []*store.DriveFolder{}, Files: []*store.DriveFile{}}, nil
}

func drivePlugin(t *testing.T, isMember bool) (*Plugin, *fakeDrive) {
	t.Helper()
	p, api := apiPlugin(t)
	fd := newFakeDrive()
	p.drive = fd
	p.blobs = &fakeBlobs{}
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(isMember).Maybe()
	api.On("HasPermissionToTeam", "u1", drTeam2, model.PermissionViewTeam).Return(false).Maybe()
	return p, fd
}

var driveRoutes = []struct {
	name, method, path, body string
	ok                       int
}{
	{"list", "GET", "/api/v1/teams/" + teamID + "/drive", "", 200},
	{"create", "POST", "/api/v1/teams/" + teamID + "/drive/folders", `{"name":"New"}`, 201},
	{"patch", "PATCH", "/api/v1/drive/folders/" + drFolder, `{"name":"x"}`, 200},
	{"delete", "DELETE", "/api/v1/drive/folders/" + drFolder, "", 204},
}

func TestDriveHappyPaths(t *testing.T) {
	for _, rt := range driveRoutes {
		t.Run(rt.name, func(t *testing.T) {
			p, _ := drivePlugin(t, true)
			assert.Equal(t, rt.ok, projReq(p, rt.method, rt.path, "u1", rt.body).Code)
		})
	}
}

func TestDriveHandlersPassArguments(t *testing.T) {
	p, fd := drivePlugin(t, true)
	require.Equal(t, 200, projReq(p, "GET", driveRoutes[0].path+"?folder_id="+drFolder, "u1", "").Code)
	assert.Equal(t, teamID, fd.listTeam)
	assert.Equal(t, drFolder, fd.listFold)
	require.Equal(t, 201, projReq(p, "POST", driveRoutes[1].path, "u1", `{"name":"N","parent_id":"`+drFolder+`"}`).Code)
	assert.Equal(t, &store.DriveFolder{ID: "newfoldernewfoldernewfol11", TeamID: teamID, ParentID: drFolder, Name: "N", CreatedBy: "u1"}, fd.created)
	require.Equal(t, 200, projReq(p, "PATCH", driveRoutes[2].path, "u1", `{"parent_id":""}`).Code)
	require.NotNil(t, fd.patch.ParentID)
	assert.Nil(t, fd.patch.Name)
	require.Equal(t, 204, projReq(p, "DELETE", driveRoutes[3].path, "u1", "").Code)
	assert.Equal(t, drFolder, fd.deleted)
}

func TestDriveAuthNonMemberAndReadiness(t *testing.T) {
	for _, rt := range driveRoutes {
		t.Run(rt.name, func(t *testing.T) {
			p, fd := drivePlugin(t, false)
			assert.Equal(t, 401, projReq(p, rt.method, rt.path, "", rt.body).Code)
			assert.Equal(t, 403, projReq(p, rt.method, rt.path, "u1", rt.body).Code)
			assert.Nil(t, fd.created)
			assert.Equal(t, "", fd.deleted)
			p.drive = nil
			assert.Equal(t, 503, projReq(p, rt.method, rt.path, "u1", rt.body).Code)
		})
	}
}

func TestDriveMalformedIDsNeverReachStore(t *testing.T) {
	p, fd := drivePlugin(t, true)
	for _, path := range []string{"/api/v1/drive/folders/bad"} {
		assert.Equal(t, 400, projReq(p, "PATCH", path, "u1", `{}`).Code)
		assert.Equal(t, 400, projReq(p, "DELETE", path, "u1", "").Code)
	}
	assert.Equal(t, 400, projReq(p, "GET", driveRoutes[0].path+"?folder_id=bad", "u1", "").Code)
	assert.Equal(t, 0, fd.calls)
}

func TestDriveForeignTeamFolderIs403(t *testing.T) {
	p, fd := drivePlugin(t, true)
	assert.Equal(t, 403, projReq(p, "PATCH", "/api/v1/drive/folders/"+drForeign, "u1", `{"name":"x"}`).Code)
	assert.Equal(t, 403, projReq(p, "DELETE", "/api/v1/drive/folders/"+drForeign, "u1", "").Code)
	assert.Equal(t, "", fd.deleted)
}

func TestDriveStoreErrorsAreMapped(t *testing.T) {
	for _, rt := range driveRoutes {
		for err, code := range map[error]int{store.ErrConflict: 409, store.ErrNotFound: 404} {
			t.Run(rt.name+"/"+err.Error(), func(t *testing.T) {
				p, fd := drivePlugin(t, true)
				fd.err = err
				assert.Equal(t, code, projReq(p, rt.method, rt.path, "u1", rt.body).Code)
			})
		}
	}
	p, _ := drivePlugin(t, true)
	assert.Equal(t, 404, projReq(p, "DELETE", "/api/v1/drive/folders/"+drMissing, "u1", "").Code)
}
