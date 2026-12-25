package main

import (
	"context"
	"errors"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

var (
	ifList     = "/api/v1/issues/" + issueID + "/files"
	ifPath     = "/api/v1/issue_files/" + dfFile
	ifDownload = ifPath + "/download"
)

type fakeIssueFiles struct {
	uploader           string
	created            *store.IssueFile
	deleted            bool
	roomErr, createErr error
}

func (f *fakeIssueFiles) CheckIssueFileRoom(context.Context, string) error { return f.roomErr }
func (f *fakeIssueFiles) CreateIssueFile(_ context.Context, v *store.IssueFile) error {
	f.created = v
	return f.createErr
}
func (f *fakeIssueFiles) ListIssueFiles(context.Context, string) ([]*store.IssueFile, error) {
	return nil, nil
}
func (f *fakeIssueFiles) GetIssueFile(context.Context, string) (*store.IssueFile, error) {
	return &store.IssueFile{ID: dfFile, IssueID: issueID, Name: "x.html", FileInfoID: dfInfo, CreatedBy: f.uploader}, nil
}
func (f *fakeIssueFiles) DeleteIssueFile(context.Context, string) error {
	f.deleted = true
	return nil
}

func ifPlugin(t *testing.T, isMember bool) (*Plugin, *fakeIssueFiles, *fakeBlobs, icAPI) {
	p, _, api := issuePlugin(t, isMember)
	ff := &fakeIssueFiles{uploader: "u1"}
	fb := &fakeBlobs{stored: []byte("<b>hi</b>")}
	p.issueFiles, p.blobs = ff, fb
	api.On("GetConfig").Return(&model.Config{}).Maybe()
	return p, ff, fb, api
}

func TestIssueFileListAndUpload(t *testing.T) {
	p, ff, fb, api := ifPlugin(t, true)
	w := projReq(p, "GET", ifList, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.JSONEq(t, `[]`, w.Body.String())

	icEvent(api)
	w = projReq(p, "POST", ifList+"?name=a.txt", "u1", "data")
	require.Equal(t, 201, w.Code, w.Body.String())
	assert.Equal(t, "a.txt", fb.putName)
	assert.Equal(t, int64(4), ff.created.Size)
	assert.Equal(t, "u1", ff.created.CreatedBy)
	assert.NotContains(t, w.Body.String(), dfInfo)
}

func TestIssueFileUploadRefusals(t *testing.T) {
	for _, tc := range []struct {
		name, body string
		roomErr    error
		code       int
	}{
		{"", "data", nil, 400},
		{"a.txt", "", nil, 400},
		{"a.txt", "data", store.ErrConflict, 409},
		{"a.txt", "data", store.ErrNotFound, 404},
	} {
		p, ff, fb, _ := ifPlugin(t, true)
		ff.roomErr = tc.roomErr
		assert.Equal(t, tc.code, projReq(p, "POST", ifList+"?name="+tc.name, "u1", tc.body).Code, "%+v", tc)
		assert.Zero(t, fb.puts, "%+v", tc)
	}
}

func TestIssueFileTooLarge(t *testing.T) {
	p, _, api := issuePlugin(t, true)
	p.issueFiles, p.blobs = &fakeIssueFiles{}, &fakeBlobs{}
	limit := int64(3)
	api.On("GetConfig").Return(&model.Config{FileSettings: model.FileSettings{MaxFileSize: &limit}})
	assert.Equal(t, 413, projReq(p, "POST", ifList+"?name=a", "u1", "data").Code)
}

func TestIssueFileRowFailureLogsBlob(t *testing.T) {
	p, ff, _, api := ifPlugin(t, true)
	ff.createErr = errors.New("db down")
	api.On("LogWarn", mock.Anything, "file_info_id", dfInfo, "error", "db down").Return().Once()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Once()
	assert.Equal(t, 500, projReq(p, "POST", ifList+"?name=a", "u1", "data").Code)
}

func TestIssueFileDownloadHeaders(t *testing.T) {
	p, _, fb, _ := ifPlugin(t, true)
	w := projReq(p, "GET", ifDownload, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Equal(t, dfInfo, fb.getID)
	assert.Equal(t, "<b>hi</b>", w.Body.String())
	assert.Equal(t, "application/octet-stream", w.Header().Get("Content-Type"))
	assert.Equal(t, "nosniff", w.Header().Get("X-Content-Type-Options"))
	assert.Equal(t, "attachment; filename=x.html", w.Header().Get("Content-Disposition"))
}

func TestIssueFileDeleteRights(t *testing.T) {
	for _, tc := range []struct {
		uploader string
		admin    bool
		code     int
	}{{"u1", false, 204}, {"u2", true, 204}, {"u2", false, 403}} {
		p, ff, _, api := ifPlugin(t, true)
		ff.uploader = tc.uploader
		api.On("HasPermissionToTeam", "u1", teamID, model.PermissionManageTeam).Return(tc.admin).Maybe()
		if tc.code == 204 {
			icEvent(api)
		}
		assert.Equal(t, tc.code, projReq(p, "DELETE", ifPath, "u1", "").Code, "%+v", tc)
		assert.Equal(t, tc.code == 204, ff.deleted, "%+v", tc)
	}
}

func TestIssueFileNonMemberAndNotReady(t *testing.T) {
	for _, r := range []struct{ method, path string }{
		{"GET", ifList}, {"POST", ifList + "?name=a"}, {"GET", ifDownload}, {"DELETE", ifPath},
	} {
		p, ff, fb, _ := ifPlugin(t, false)
		assert.Equal(t, 403, projReq(p, r.method, r.path, "u1", "data").Code, r)
		assert.Zero(t, fb.puts, r)
		assert.Empty(t, fb.getID, r)
		assert.False(t, ff.deleted, r)

		p.issueFiles = nil // answers before the membership check
		assert.Equal(t, 503, projReq(p, r.method, r.path, "u1", "data").Code, r)
	}
}
