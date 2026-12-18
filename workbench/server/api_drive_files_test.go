package main

import (
	"context"
	"errors"
	"io"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	dfFile    = "dffiledffiledffiledffile11"
	dfForeign = "dfforeigndfforeigndfforei1"
	dfInfo    = "dfinfodfinfodfinfodfinfo11"
	dfUser    = "u1"
)

func (f *fakeDrive) CreateDriveFile(_ context.Context, d *store.DriveFile) error {
	f.calls++
	if f.err != nil {
		return f.err
	}
	d.ID = dfFile
	f.created2 = d
	return nil
}

func (f *fakeDrive) GetDriveFile(_ context.Context, id string) (*store.DriveFile, error) {
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	if d, ok := f.files[id]; ok {
		cp := *d
		return &cp, nil
	}
	return nil, store.ErrNotFound
}

func (f *fakeDrive) PatchDriveFile(_ context.Context, id string, p store.DriveFilePatch) (*store.DriveFile, error) {
	f.calls++
	if f.err != nil {
		return nil, f.err
	}
	f.fpatch = p
	d := *f.files[id]
	if p.Name != nil {
		d.Name = *p.Name
	}
	return &d, nil
}

func (f *fakeDrive) DeleteDriveFile(_ context.Context, id string) error {
	f.calls++
	if f.err != nil {
		return f.err
	}
	f.fdeleted = id
	return nil
}

type fakeBlobs struct {
	puts    int
	data    []byte
	putName string
	getID   string
	putErr  error
	getErr  error
	stored  []byte
}

func (b *fakeBlobs) Put(data []byte, name string) (string, string, error) {
	b.puts++
	b.putName = name
	b.data = data
	if b.putErr != nil {
		return "", "", b.putErr
	}
	return dfInfo, "text/html", nil
}

func (b *fakeBlobs) Get(id string) ([]byte, error) {
	b.getID = id
	return b.stored, b.getErr
}

func filePlugin(t *testing.T, member bool) (*Plugin, *fakeDrive, *fakeBlobs, *plugintest.API) {
	t.Helper()
	p, fd := drivePlugin(t, member)
	api := p.API.(*plugintest.API)
	fb := &fakeBlobs{stored: []byte("<b>hi</b>")}
	p.blobs = fb
	fd.files = map[string]*store.DriveFile{
		dfFile:    {ID: dfFile, TeamID: teamID, Name: "x.html", FileInfoID: dfInfo, MimeType: "text/html"},
		dfForeign: {ID: dfForeign, TeamID: drTeam2, Name: "o.txt", FileInfoID: dfInfo},
	}
	return p, fd, fb, api
}

func setMax(api *plugintest.API, max int64) {
	cfg := &model.Config{}
	cfg.SetDefaults()
	cfg.FileSettings.MaxFileSize = &max
	api.On("GetConfig").Return(cfg).Maybe()
}

const (
	upPath = "/api/v1/teams/" + teamID + "/drive/files"
	fPath  = "/api/v1/drive/files/" + dfFile
)

var fileRoutes = []struct{ name, method, path, body string }{
	{"upload", "POST", upPath + "?name=a.txt", "abc"},
	{"download", "GET", fPath + "/download", ""},
	{"patch", "PATCH", fPath, `{"name":"y"}`},
	{"delete", "DELETE", fPath, ""},
}

func TestDriveFileRoutesAuth(t *testing.T) {
	for _, rt := range fileRoutes {
		t.Run(rt.name+"/401", func(t *testing.T) {
			p, fd, fb, api := filePlugin(t, true)
			setMax(api, 100)
			assert.Equal(t, 401, projReq(p, rt.method, rt.path, "", rt.body).Code)
			assert.Zero(t, fd.calls)
			assert.Zero(t, fb.puts)
		})
		t.Run(rt.name+"/403", func(t *testing.T) {
			p, fd, fb, api := filePlugin(t, false)
			setMax(api, 100)
			assert.Equal(t, 403, projReq(p, rt.method, rt.path, dfUser, rt.body).Code)
			assert.Zero(t, fb.puts)
			assert.Nil(t, fd.created2)
			assert.Empty(t, fd.fdeleted)
		})
	}
}

func TestDriveFileMalformedID(t *testing.T) {
	p, fd, _, _ := filePlugin(t, true)
	for _, c := range [][2]string{{"GET", "/download"}, {"PATCH", ""}, {"DELETE", ""}} {
		assert.Equal(t, 400, projReq(p, c[0], "/api/v1/drive/files/bad"+c[1], dfUser, `{}`).Code)
	}
	assert.Zero(t, fd.calls)
}

func TestDriveUpload(t *testing.T) {
	p, fd, fb, api := filePlugin(t, true)
	setMax(api, 5)
	w := projReq(p, "POST", upPath+"?name=a.html&folder_id="+drFolder, dfUser, "12345")
	require.Equal(t, 201, w.Code, w.Body.String())
	assert.NotContains(t, w.Body.String(), "file_info_id")
	assert.NotContains(t, w.Body.String(), dfInfo)
	assert.Equal(t, "text/html", fd.created2.MimeType)
	assert.EqualValues(t, 5, fd.created2.Size)
	assert.Equal(t, dfInfo, fd.created2.FileInfoID)
	assert.Equal(t, drFolder, fd.created2.FolderID)
	assert.Equal(t, 1, fb.puts)

	fb.puts = 0
	w = projReq(p, "POST", upPath+"?name=a.html", dfUser, "123456")
	assert.Equal(t, 413, w.Code)
	assert.Zero(t, fb.puts)
}

func TestDriveUploadRejects(t *testing.T) {
	p, _, fb, api := filePlugin(t, true)
	setMax(api, 100)
	assert.Equal(t, 400, projReq(p, "POST", upPath+"?name=a", dfUser, "").Code)
	assert.Equal(t, 400, projReq(p, "POST", upPath+"?name=", dfUser, "x").Code)
	assert.Equal(t, 400, projReq(p, "POST", upPath+"?name=a&folder_id=bad", dfUser, "x").Code)
	assert.Equal(t, 404, projReq(p, "POST", upPath+"?name=a&folder_id="+drMissing, dfUser, "x").Code)
	assert.Equal(t, 404, projReq(p, "POST", upPath+"?name=a&folder_id="+drForeign, dfUser, "x").Code)
	assert.Zero(t, fb.puts)
}

func TestDriveUploadCreateFails(t *testing.T) {
	p, fd, fb, api := filePlugin(t, true)
	setMax(api, 100)
	api.On("LogWarn", mock.Anything, mock.Anything, dfInfo, mock.Anything, mock.Anything).Return().Once()
	fd.err = nil
	fd.files = nil
	// make only CreateDriveFile fail via a wrapper
	p.drive = failCreate{fd}
	assert.Equal(t, 409, projReq(p, "POST", upPath+"?name=a", dfUser, "x").Code)
	assert.Equal(t, 1, fb.puts)
}

type failCreate struct{ *fakeDrive }

func (failCreate) CreateDriveFile(context.Context, *store.DriveFile) error { return store.ErrConflict }

func TestDriveUploadBlobError(t *testing.T) {
	p, fd, fb, api := filePlugin(t, true)
	setMax(api, 100)
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Once()
	fb.putErr = errors.New("disk")
	assert.Equal(t, 500, projReq(p, "POST", upPath+"?name=a", dfUser, "x").Code)
	assert.Nil(t, fd.created2)
}

func TestDriveDownloadHeaders(t *testing.T) {
	p, _, fb, _ := filePlugin(t, true)
	w := projReq(p, "GET", fPath+"/download", dfUser, "")
	require.Equal(t, 200, w.Code)
	h := w.Header()
	assert.Equal(t, "application/octet-stream", h.Get("Content-Type"))
	assert.Equal(t, "nosniff", h.Get("X-Content-Type-Options"))
	assert.Equal(t, `attachment; filename=x.html`, h.Get("Content-Disposition"))
	assert.Equal(t, "9", h.Get("Content-Length"))
	assert.Equal(t, "<b>hi</b>", w.Body.String())
	assert.Equal(t, dfInfo, fb.getID)

	p.drive.(*fakeDrive).files[dfFile].Name = "résumé.html"
	w = projReq(p, "GET", fPath+"/download", dfUser, "")
	assert.Contains(t, w.Header().Get("Content-Disposition"), "filename*=utf-8''")
	assert.True(t, strings.HasPrefix(w.Header().Get("Content-Disposition"), "attachment;"))
}

func TestDriveDownloadErrors(t *testing.T) {
	p, _, fb, api := filePlugin(t, true)
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything, mock.Anything, mock.Anything).Return().Once()
	fb.getErr = errors.New("gone")
	assert.Equal(t, 500, projReq(p, "GET", fPath+"/download", dfUser, "").Code)
	assert.Equal(t, 403, projReq(p, "GET", "/api/v1/drive/files/"+dfForeign+"/download", dfUser, "").Code)
	assert.Equal(t, 404, projReq(p, "GET", "/api/v1/drive/files/"+drMissing+"/download", dfUser, "").Code)
}

func TestDrivePatchDelete(t *testing.T) {
	p, fd, _, _ := filePlugin(t, true)
	assert.Equal(t, 200, projReq(p, "PATCH", fPath, dfUser, `{"name":"n"}`).Code)
	assert.Equal(t, "n", *fd.fpatch.Name)
	assert.Equal(t, 200, projReq(p, "PATCH", fPath, dfUser, `{"folder_id":""}`).Code)
	assert.Equal(t, 200, projReq(p, "PATCH", fPath, dfUser, `{"folder_id":"`+drFolder+`"}`).Code)

	fd.fpatch = store.DriveFilePatch{}
	assert.Equal(t, 404, projReq(p, "PATCH", fPath, dfUser, `{"folder_id":"`+drMissing+`"}`).Code)
	assert.Equal(t, 404, projReq(p, "PATCH", fPath, dfUser, `{"folder_id":"`+drForeign+`"}`).Code)
	assert.Nil(t, fd.fpatch.FolderID)
	assert.Equal(t, 403, projReq(p, "PATCH", "/api/v1/drive/files/"+dfForeign, dfUser, `{}`).Code)

	fd.err = store.ErrConflict
	assert.Equal(t, 409, projReq(p, "DELETE", fPath, dfUser, "").Code)
	fd.err = nil
	assert.Equal(t, 204, projReq(p, "DELETE", fPath, dfUser, "").Code)
	assert.Equal(t, dfFile, fd.fdeleted)
	assert.Equal(t, 404, projReq(p, "DELETE", "/api/v1/drive/files/"+drMissing, dfUser, "").Code)
}

func TestDriveRoutes503WithoutBlobs(t *testing.T) {
	p, _, _, _ := filePlugin(t, true)
	p.blobs = nil
	assert.Equal(t, 503, projReq(p, "DELETE", fPath, dfUser, "").Code)
}

type noRead struct{ t *testing.T }

func (n noRead) Read([]byte) (int, error) {
	n.t.Error("body was read")
	return 0, io.EOF
}

func TestDriveUploadInvalidNameBeforeBody(t *testing.T) {
	p, _, fb, api := filePlugin(t, true)
	setMax(api, 100)
	req := httptest.NewRequest("POST", upPath+"?name=../x", noRead{t})
	req.Header.Set("Mattermost-User-ID", dfUser)
	w := httptest.NewRecorder()
	p.ServeHTTP(nil, w, req)
	assert.Equal(t, 400, w.Code)
	assert.Zero(t, fb.puts)
}
