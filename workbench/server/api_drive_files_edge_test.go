package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// readerReq sends body as the request body; user is always dfUser.
func readerReq(p *Plugin, method, path string, body io.Reader) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, body)
	req.Header.Set("Mattermost-User-ID", dfUser)
	w := httptest.NewRecorder()
	p.ServeHTTP(nil, w, req)
	return w
}

func errMsg(t *testing.T, w *httptest.ResponseRecorder) string {
	t.Helper()
	var m map[string]string
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &m), w.Body.String())
	return m["error"]
}

// createErr makes only CreateDriveFile fail, with a chosen error.
type createErr struct {
	*fakeDrive
	err     error
	creates int
}

func (c *createErr) CreateDriveFile(context.Context, *store.DriveFile) error {
	c.creates++
	return c.err
}

// softDeleteDrive removes the file from the fake on delete, so a second
// delete sees it as gone.
type softDeleteDrive struct{ *fakeDrive }

func (s softDeleteDrive) DeleteDriveFile(ctx context.Context, id string) error {
	if err := s.fakeDrive.DeleteDriveFile(ctx, id); err != nil {
		return err
	}
	delete(s.files, id)
	return nil
}

// zeroReader yields endless zero bytes without allocating them up front.
type zeroReader struct{}

func (zeroReader) Read(b []byte) (int, error) {
	for i := range b {
		b[i] = 0
	}
	return len(b), nil
}

// ---- upload: validation happens before the body is read or Put is called ----

func TestDriveUploadEdgeValidationBeforeBody(t *testing.T) {
	cases := []struct {
		name   string
		member bool
		query  string
		code   int
	}{
		{"invalid name", true, "?name=a%2Fb", 400},
		{"dotdot name", true, "?name=..", 400},
		{"empty name", true, "?name=", 400},
		{"blank name", true, "?name=%20%20", 400},
		{"missing name", true, "", 400},
		{"malformed folder_id", true, "?name=a.txt&folder_id=bad", 400},
		{"non-member", false, "?name=a.txt", 403},
		{"gone folder", true, "?name=a.txt&folder_id=" + drMissing, 404},
		{"other-team folder", true, "?name=a.txt&folder_id=" + drForeign, 404},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, fd, fb, api := filePlugin(t, c.member)
			setMax(api, 100)
			w := readerReq(p, "POST", upPath+c.query, noRead{t})
			assert.Equal(t, c.code, w.Code, w.Body.String())
			assert.Zero(t, fb.puts)
			assert.Nil(t, fd.created2)
		})
	}
}

// ---- upload: size ----

func TestDriveUploadEdgeSizeBoundary(t *testing.T) {
	p, fd, fb, api := filePlugin(t, true)
	setMax(api, 10)

	w := projReq(p, "POST", upPath+"?name=a.bin", dfUser, strings.Repeat("x", 10))
	require.Equal(t, 201, w.Code, w.Body.String())
	assert.Equal(t, 1, fb.puts)
	assert.Len(t, fb.data, 10)
	assert.EqualValues(t, 10, fd.created2.Size)

	fb.puts, fd.created2 = 0, nil
	w = projReq(p, "POST", upPath+"?name=a.bin", dfUser, strings.Repeat("x", 11))
	assert.Equal(t, 413, w.Code)
	assert.Equal(t, "file is too large", errMsg(t, w))
	assert.Zero(t, fb.puts)
	assert.Nil(t, fd.created2)
}

func TestDriveUploadEdgeEmptyBody(t *testing.T) {
	p, fd, fb, api := filePlugin(t, true)
	setMax(api, 10)
	w := projReq(p, "POST", upPath+"?name=a.bin", dfUser, "")
	assert.Equal(t, 400, w.Code)
	assert.Equal(t, "file is empty", errMsg(t, w))
	assert.Zero(t, fb.puts)
	assert.Nil(t, fd.created2)
}

func TestDriveUploadEdgeNilMaxFileSizeFallsBack(t *testing.T) {
	const fallback = int64(100 << 20)
	for _, nilConfig := range []bool{false, true} {
		t.Run("nilConfig="+strconv.FormatBool(nilConfig), func(t *testing.T) {
			p, fd, fb, api := filePlugin(t, true)
			if nilConfig {
				api.On("GetConfig").Return((*model.Config)(nil))
			} else {
				cfg := &model.Config{}
				cfg.SetDefaults()
				cfg.FileSettings.MaxFileSize = nil
				api.On("GetConfig").Return(cfg)
			}
			w := projReq(p, "POST", upPath+"?name=a.bin", dfUser, "abc")
			require.Equal(t, 201, w.Code, w.Body.String())
			assert.Equal(t, 1, fb.puts)

			fb.puts, fd.created2 = 0, nil
			w = readerReq(p, "POST", upPath+"?name=a.bin", io.LimitReader(zeroReader{}, fallback+1))
			assert.Equal(t, 413, w.Code)
			assert.Zero(t, fb.puts)
			assert.Nil(t, fd.created2)
		})
	}
}

// ---- upload: create after Put ----

func TestDriveUploadEdgePutFailsNoCreate(t *testing.T) {
	p, fd, fb, api := filePlugin(t, true)
	setMax(api, 100)
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Once()
	ce := &createErr{fakeDrive: fd}
	p.drive = ce
	fb.putErr = errors.New("disk full at /var/mm/data")
	w := projReq(p, "POST", upPath+"?name=a.txt", dfUser, "x")
	assert.Equal(t, 500, w.Code)
	assert.Equal(t, "internal error", errMsg(t, w))
	assert.NotContains(t, w.Body.String(), "/var/mm")
	assert.Zero(t, ce.creates)
}

func TestDriveUploadEdgeCreateConflictLogsOrphan(t *testing.T) {
	p, fd, fb, api := filePlugin(t, true)
	setMax(api, 100)
	api.On("LogWarn", mock.Anything, "file_info_id", dfInfo, "error", mock.Anything).Return().Once()
	ce := &createErr{fakeDrive: fd, err: store.ErrConflict}
	p.drive = ce
	assert.Equal(t, 409, projReq(p, "POST", upPath+"?name=a.txt", dfUser, "x").Code)
	assert.Equal(t, 1, fb.puts)
	assert.Equal(t, 1, ce.creates)
}

func TestDriveUploadEdgeCreateInvalid(t *testing.T) {
	p, fd, _, api := filePlugin(t, true)
	setMax(api, 100)
	api.On("LogWarn", mock.Anything, "file_info_id", dfInfo, "error", mock.Anything).Return().Once()
	p.drive = &createErr{fakeDrive: fd, err: store.ErrInvalid}
	assert.Equal(t, 400, projReq(p, "POST", upPath+"?name=a.txt", dfUser, "x").Code)
}

// ---- upload: response ----

func TestDriveUploadEdgeResponseShape(t *testing.T) {
	p, fd, fb, api := filePlugin(t, true)
	setMax(api, 100)
	w := projReq(p, "POST", upPath+"?name="+url.QueryEscape("  a.png  ")+"&folder_id="+drFolder, dfUser, "abc")
	require.Equal(t, 201, w.Code, w.Body.String())

	var m map[string]any
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &m))
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	assert.Equal(t, []string{"create_at", "created_by", "folder_id", "id", "mime_type", "name", "size", "team_id", "update_at"}, keys)
	assert.NotContains(t, w.Body.String(), dfInfo)

	// mime comes from Put (fake answers text/html), not from the name or request.
	assert.Equal(t, "text/html", m["mime_type"])
	assert.Equal(t, "text/html", fd.created2.MimeType)
	assert.Equal(t, "a.png", m["name"])
	assert.Equal(t, "a.png", fd.created2.Name)
	assert.Equal(t, "a.png", fb.putName)
	assert.Equal(t, teamID, m["team_id"])
	assert.Equal(t, drFolder, m["folder_id"])
	assert.Equal(t, dfUser, m["created_by"])
	assert.EqualValues(t, 3, m["size"])
}

// ---- download ----

func TestDriveDownloadEdgeAlwaysOctetStream(t *testing.T) {
	for _, name := range []string{"x.html", "x.svg", "x.png"} {
		t.Run(name, func(t *testing.T) {
			p, fd, _, _ := filePlugin(t, true)
			fd.files[dfFile].Name = name
			fd.files[dfFile].MimeType = "text/html"
			w := projReq(p, "GET", fPath+"/download", dfUser, "")
			require.Equal(t, 200, w.Code)
			h := w.Header()
			assert.Equal(t, "application/octet-stream", h.Get("Content-Type"))
			assert.Equal(t, "nosniff", h.Get("X-Content-Type-Options"))
			assert.True(t, strings.HasPrefix(h.Get("Content-Disposition"), "attachment"), h.Get("Content-Disposition"))
			d, params, err := mime.ParseMediaType(h.Get("Content-Disposition"))
			require.NoError(t, err)
			assert.Equal(t, "attachment", d)
			assert.Equal(t, name, params["filename"])
		})
	}
}

func TestDriveDownloadEdgeUnicodeFilename(t *testing.T) {
	p, fd, _, _ := filePlugin(t, true)
	fd.files[dfFile].Name = "résumé 文件.pdf"
	w := projReq(p, "GET", fPath+"/download", dfUser, "")
	require.Equal(t, 200, w.Code)
	cd := w.Header().Get("Content-Disposition")
	assert.Equal(t, "attachment; filename*=utf-8''r%C3%A9sum%C3%A9%20%E6%96%87%E4%BB%B6.pdf", cd)
	_, params, err := mime.ParseMediaType(cd)
	require.NoError(t, err)
	assert.Equal(t, "résumé 文件.pdf", params["filename"])
}

func TestDriveDownloadEdgeQuoteSemicolonSafe(t *testing.T) {
	for _, name := range []string{`a";b=c.txt`, `x.txt"; filename=evil.html`, `a;b.txt`, `a\"b.txt`} {
		t.Run(name, func(t *testing.T) {
			p, fd, _, _ := filePlugin(t, true)
			fd.files[dfFile].Name = name
			w := projReq(p, "GET", fPath+"/download", dfUser, "")
			require.Equal(t, 200, w.Code)
			cd := w.Header().Get("Content-Disposition")
			d, params, err := mime.ParseMediaType(cd)
			require.NoError(t, err, cd)
			assert.Equal(t, "attachment", d)
			assert.Equal(t, map[string]string{"filename": name}, params, cd)
		})
	}
}

func TestDriveDownloadEdgeNoCRLFInHeader(t *testing.T) {
	p, fd, _, _ := filePlugin(t, true)
	fd.files[dfFile].Name = "a\r\nX-Evil: 1\r\n.txt"
	w := projReq(p, "GET", fPath+"/download", dfUser, "")
	require.Equal(t, 200, w.Code)
	cd := w.Header().Get("Content-Disposition")
	assert.True(t, strings.HasPrefix(cd, "attachment"), cd)
	assert.NotContains(t, cd, "\r")
	assert.NotContains(t, cd, "\n")
	assert.Empty(t, w.Header().Get("X-Evil"))
}

func TestDriveDownloadEdgeContentLength(t *testing.T) {
	p, _, fb, _ := filePlugin(t, true)
	fb.stored = []byte(strings.Repeat("é", 700))
	w := projReq(p, "GET", fPath+"/download", dfUser, "")
	require.Equal(t, 200, w.Code)
	assert.Equal(t, strconv.Itoa(len(fb.stored)), w.Header().Get("Content-Length"))
	assert.Equal(t, len(fb.stored), w.Body.Len())
	assert.Equal(t, fb.stored, w.Body.Bytes())
}

func TestDriveDownloadEdgeDeletedFile(t *testing.T) {
	p, fd, fb, _ := filePlugin(t, true)
	delete(fd.files, dfFile)
	assert.Equal(t, 404, projReq(p, "GET", fPath+"/download", dfUser, "").Code)
	assert.Empty(t, fb.getID)
}

func TestDriveDownloadEdgeNonMemberNoGet(t *testing.T) {
	p, _, fb, _ := filePlugin(t, false)
	w := projReq(p, "GET", fPath+"/download", dfUser, "")
	assert.Equal(t, 403, w.Code)
	assert.Empty(t, fb.getID)
	assert.NotEqual(t, "application/octet-stream", w.Header().Get("Content-Type"))

	p2, _, fb2, _ := filePlugin(t, true)
	assert.Equal(t, 403, projReq(p2, "GET", "/api/v1/drive/files/"+dfForeign+"/download", dfUser, "").Code)
	assert.Empty(t, fb2.getID)
}

func TestDriveDownloadEdgeBlobError(t *testing.T) {
	p, _, fb, api := filePlugin(t, true)
	api.On("LogError", mock.Anything, "file_id", dfFile, "error", mock.Anything).Return().Once()
	fb.getErr = errors.New("s3 key /bucket/data/x")
	w := projReq(p, "GET", fPath+"/download", dfUser, "")
	assert.Equal(t, 500, w.Code)
	assert.NotContains(t, w.Body.String(), "/bucket")
	assert.Empty(t, w.Header().Get("Content-Disposition"))
}

// ---- PATCH ----

func TestDrivePatchFileEdgeBadTarget(t *testing.T) {
	for _, folder := range []string{drForeign, drMissing} {
		t.Run(folder, func(t *testing.T) {
			p, fd, _, _ := filePlugin(t, true)
			w := projReq(p, "PATCH", fPath, dfUser, `{"folder_id":"`+folder+`","name":"z"}`)
			assert.Equal(t, 404, w.Code)
			assert.Nil(t, fd.fpatch.FolderID)
			assert.Nil(t, fd.fpatch.Name)
		})
	}
}

func TestDrivePatchFileEdgeMalformedTarget(t *testing.T) {
	p, fd, _, _ := filePlugin(t, true)
	assert.Equal(t, 400, projReq(p, "PATCH", fPath, dfUser, `{"folder_id":"bad"}`).Code)
	assert.Nil(t, fd.fpatch.FolderID)
}

func TestDrivePatchFileEdgeMoveToRoot(t *testing.T) {
	p, fd, _, _ := filePlugin(t, true)
	fd.files[dfFile].FolderID = drFolder
	w := projReq(p, "PATCH", fPath, dfUser, `{"folder_id":""}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	require.NotNil(t, fd.fpatch.FolderID)
	assert.Equal(t, "", *fd.fpatch.FolderID)
	assert.Nil(t, fd.fpatch.Name)
	// GetDriveFile + PatchDriveFile only: no folder lookup for the root.
	assert.Equal(t, 2, fd.calls)
}

func TestDrivePatchFileEdgeNameOnly(t *testing.T) {
	p, fd, _, _ := filePlugin(t, true)
	w := projReq(p, "PATCH", fPath, dfUser, `{"name":"x"}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	require.NotNil(t, fd.fpatch.Name)
	assert.Equal(t, "x", *fd.fpatch.Name)
	assert.Nil(t, fd.fpatch.FolderID)
	var m map[string]any
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &m))
	assert.NotContains(t, m, "file_info_id")
}

func TestDrivePatchFileEdgeForeignFile(t *testing.T) {
	p, fd, _, _ := filePlugin(t, true)
	assert.Equal(t, 403, projReq(p, "PATCH", "/api/v1/drive/files/"+dfForeign, dfUser, `{"name":"x"}`).Code)
	assert.Nil(t, fd.fpatch.Name)
}

// ---- DELETE ----

func TestDriveDeleteFileEdge(t *testing.T) {
	p, fd, _, _ := filePlugin(t, true)
	p.drive = softDeleteDrive{fd}
	w := projReq(p, "DELETE", fPath, dfUser, "")
	assert.Equal(t, 204, w.Code)
	assert.Zero(t, w.Body.Len())
	assert.Equal(t, dfFile, fd.fdeleted)

	fd.fdeleted = ""
	assert.Equal(t, 404, projReq(p, "DELETE", fPath, dfUser, "").Code)
	assert.Empty(t, fd.fdeleted)
}

func TestDriveDeleteFileEdgeNonMember(t *testing.T) {
	p, fd, _, _ := filePlugin(t, false)
	assert.Equal(t, 403, projReq(p, "DELETE", fPath, dfUser, "").Code)
	assert.Empty(t, fd.fdeleted)

	p2, fd2, _, _ := filePlugin(t, true)
	assert.Equal(t, 403, projReq(p2, "DELETE", "/api/v1/drive/files/"+dfForeign, dfUser, "").Code)
	assert.Empty(t, fd2.fdeleted)
}

// ---- wiring ----

func TestDriveFileRoutesEdge503WithoutBlobs(t *testing.T) {
	for _, rt := range fileRoutes {
		t.Run(rt.name, func(t *testing.T) {
			p, fd, _, _ := filePlugin(t, true)
			p.blobs = nil
			w := projReq(p, rt.method, rt.path, dfUser, rt.body)
			assert.Equal(t, 503, w.Code)
			assert.Zero(t, fd.calls)
		})
	}
}

func TestDrivePluginBlobsAdapter(t *testing.T) {
	newP := func(t *testing.T) (*Plugin, *plugintest.API) {
		api := &plugintest.API{}
		t.Cleanup(func() { api.AssertExpectations(t) })
		p := &Plugin{}
		p.SetAPI(api)
		return p, api
	}

	t.Run("put ok gives untyped nil error", func(t *testing.T) {
		p, api := newP(t)
		api.On("UploadFile", []byte("data"), "", "n.txt").
			Return(&model.FileInfo{Id: "fi1", MimeType: "text/plain"}, (*model.AppError)(nil)).Once()
		id, mt, err := pluginBlobs{p}.Put([]byte("data"), "n.txt")
		assert.True(t, err == nil, "typed nil leaked: %#v", err)
		assert.Equal(t, "fi1", id)
		assert.Equal(t, "text/plain", mt)
	})
	t.Run("put error", func(t *testing.T) {
		p, api := newP(t)
		ae := model.NewAppError("UploadFile", "x", nil, "", http.StatusInternalServerError)
		api.On("UploadFile", mock.Anything, "", "n.txt").Return((*model.FileInfo)(nil), ae).Once()
		id, mt, err := pluginBlobs{p}.Put([]byte("d"), "n.txt")
		require.Error(t, err)
		var got *model.AppError
		assert.True(t, errors.As(err, &got))
		assert.Empty(t, id)
		assert.Empty(t, mt)
	})
	t.Run("get ok gives untyped nil error", func(t *testing.T) {
		p, api := newP(t)
		api.On("GetFile", "fi1").Return([]byte("bytes"), (*model.AppError)(nil)).Once()
		data, err := pluginBlobs{p}.Get("fi1")
		assert.True(t, err == nil, "typed nil leaked: %#v", err)
		assert.Equal(t, []byte("bytes"), data)
	})
	t.Run("get error", func(t *testing.T) {
		p, api := newP(t)
		ae := model.NewAppError("GetFile", "x", nil, "", http.StatusNotFound)
		api.On("GetFile", "fi1").Return([]byte(nil), ae).Once()
		data, err := pluginBlobs{p}.Get("fi1")
		require.Error(t, err)
		assert.Nil(t, data)
	})
}
