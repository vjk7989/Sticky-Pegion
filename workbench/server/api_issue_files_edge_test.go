package main

import (
	"errors"
	"io"
	"mime"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

func itEdgeUpload(name string) string { return ifList + "?name=" + url.QueryEscape(name) }

// itEdgeMax sets the server's upload limit.
func itEdgeMax(e *itEdgeEnv, limit int64) {
	itEdgeForget(e, "GetConfig")
	e.api.On("GetConfig").Return(&model.Config{FileSettings: model.FileSettings{MaxFileSize: &limit}})
}

func TestIssueFileEdgeNames(t *testing.T) {
	for name, stored := range map[string]string{ // "" is refused
		"":                              "",
		" \t ":                          "",
		".":                             "",
		"..":                            "",
		" .. ":                          "",
		"../etc/passwd":                 "",
		`..\boot.ini`:                   "",
		"a/b":                           "",
		`C:\a`:                          "",
		"/":                             "",
		"a\x00b":                        "",
		"a\nb":                          "",
		"a\r\nX-Evil: 1":                "",
		"a\tb":                          "",
		"a\x1fb":                        "",
		"a\x7f":                         "",
		"a\xffb":                        "",
		strings.Repeat("é", 256):        "",
		strings.Repeat("a", 5000):       "",
		strings.Repeat("😀", 255):        strings.Repeat("😀", 255),
		" " + strings.Repeat("é", 255):  strings.Repeat("é", 255),
		"  a b.txt ":                    "a b.txt",
		"...":                           "...",
		"..a":                           "..a",
		"a..b":                          "a..b",
		`<img src=x onerror=alert(1)>"`: `<img src=x onerror=alert(1)>"`,
	} {
		t.Run(strconv.Quote(name[:min(len(name), 12)]), func(t *testing.T) {
			e := itEdgeSetup(t)
			if stored == "" {
				body := &svEdgeBody{}
				w := svEdgeDo(e.p, "POST", itEdgeUpload(name), itEdgeOwner, body)
				assert.Equal(t, 400, w.Code, w.Body.String())
				e.nothing(t, w, body)
				return
			}
			w := e.do("POST", itEdgeUpload(name), itEdgeOwner, "data")
			require.Equal(t, 201, w.Code, w.Body.String())
			assert.Equal(t, stored, e.blobs.putName)
			assert.Equal(t, stored, e.st.file.Name)
		})
	}
	e := itEdgeSetup(t)
	assert.Equal(t, 400, e.do("POST", ifList, itEdgeOwner, "data").Code, "no name at all")
}

func TestIssueFileEdgeSizeLimit(t *testing.T) {
	for n, want := range map[int]int{0: 400, 1: 201, 5: 201, 6: 413, 5000: 413} {
		e := itEdgeSetup(t)
		itEdgeMax(e, 5)
		w := e.do("POST", itEdgeUpload("a"), itEdgeOwner, strings.Repeat("x", n))
		assert.Equal(t, want, w.Code, n)
		if want == 201 {
			assert.EqualValues(t, n, e.st.file.Size)
			assert.Len(t, e.blobs.data, n)
			continue
		}
		assert.Zero(t, e.blobs.puts, n)
		assert.Empty(t, e.st.wrote(), n)
		assert.Empty(t, e.events, n)
	}
}

type itEdgeCutBody struct{ sent bool }

func (b *itEdgeCutBody) Read(p []byte) (int, error) {
	if b.sent {
		return 0, io.ErrUnexpectedEOF
	}
	b.sent = true
	return copy(p, "half"), nil
}

// Half a file is not a file.
func TestIssueFileEdgeUploadCutOff(t *testing.T) {
	e := itEdgeSetup(t)
	assert.Equal(t, 400, svEdgeDo(e.p, "POST", itEdgeUpload("a"), itEdgeOwner, &itEdgeCutBody{}).Code)
	assert.Zero(t, e.blobs.puts)
	assert.Empty(t, e.st.wrote())
}

// A full issue answers before the upload is read.
func TestIssueFileEdgeFullIssueLeavesBody(t *testing.T) {
	for err, want := range map[error]int{store.ErrConflict: 409, store.ErrNotFound: 404, errors.New(itEdgeSecret): 500} {
		e := itEdgeSetup(t)
		e.st.errs["getroom"] = err
		body := &svEdgeBody{}
		w := svEdgeDo(e.p, "POST", itEdgeUpload("a"), itEdgeOwner, body)
		assert.Equal(t, want, w.Code)
		assert.Contains(t, e.st.calls, "getroom "+issueID)
		e.nothing(t, w, body)
	}
}

func TestIssueFileEdgeUploadFailures(t *testing.T) {
	e := itEdgeSetup(t)
	e.blobs.putErr = errors.New(itEdgeSecret)
	w := e.do("POST", itEdgeUpload("a"), itEdgeOwner, "data")
	assert.Equal(t, 500, w.Code)
	assert.JSONEq(t, `{"error":"internal error"}`, w.Body.String())
	assert.Empty(t, e.st.wrote(), "no row without the bytes")
	assert.Empty(t, e.events)
	assert.Len(t, e.logs(), 1)

	// The 51st file of two sent at once: the bytes are stored, so their id is logged.
	e = itEdgeSetup(t)
	e.st.errs["file"] = store.ErrConflict
	e.api.On("LogWarn", mock.Anything, "file_info_id", dfInfo, "error", mock.Anything).Return().Once()
	w = e.do("POST", itEdgeUpload("a"), itEdgeOwner, "data")
	assert.Equal(t, 409, w.Code)
	assert.NotContains(t, w.Body.String(), dfInfo)
	assert.Empty(t, e.events)
}

// The type comes from the server, the owner from the session, and the id of the
// stored bytes stays on the server.
func TestIssueFileEdgeShape(t *testing.T) {
	e := itEdgeSetup(t)
	w := e.do("POST", itEdgeUpload(" a.png "), itEdgeMember, "data")
	require.Equal(t, 201, w.Code)
	assert.JSONEq(t, `{"id":"`+dfFile+`","issue_id":"`+issueID+`","name":"a.png","mime_type":"text/html","size":4,"created_by":"`+itEdgeMember+`","create_at":7}`, w.Body.String())
	assert.Equal(t, dfInfo, e.st.file.FileInfoID)
	assert.Equal(t, "data", string(e.blobs.data))

	w = e.do("GET", ifList, itEdgeMember, "")
	require.Equal(t, 200, w.Code)
	assert.JSONEq(t, `[{"id":"`+dfFile+`","issue_id":"`+issueID+`","name":"x.html","mime_type":"text/html","size":9,"created_by":"`+itEdgeOwner+`","create_at":7}]`, w.Body.String())
}

func TestIssueFileEdgeDownloadHeaders(t *testing.T) {
	for _, name := range []string{
		"x.html", "x.svg", "a b.txt", `he said "hi".txt`, `"; filename=evil.exe; x="`, "a;b=c.txt", "100%.txt", "%0d%0aX: 1",
		"résumé 文件.pdf", "😀.png", "it's.txt", strings.Repeat("é", 255),
	} {
		e := itEdgeSetup(t)
		e.st.name = name
		w := e.do("GET", ifDownload, itEdgeMember, "")
		require.Equal(t, 200, w.Code, name)
		h := w.Header()
		assert.Equal(t, "application/octet-stream", h.Get("Content-Type"), name)
		assert.Equal(t, "nosniff", h.Get("X-Content-Type-Options"), name)
		assert.Equal(t, "9", h.Get("Content-Length"), name)
		assert.Equal(t, "<b>hi</b>", w.Body.String(), name)
		disp := h.Get("Content-Disposition")
		kind, params, err := mime.ParseMediaType(disp)
		require.NoError(t, err, disp)
		assert.Equal(t, "attachment", kind)
		assert.Equal(t, map[string]string{"filename": name}, params)
		assert.False(t, strings.ContainsFunc(disp, func(r rune) bool { return r < 0x20 || r > 0x7e }), disp)
		assert.Empty(t, e.events)
	}
}

func TestIssueFileEdgeDownloadWithoutBytes(t *testing.T) {
	e := itEdgeSetup(t)
	e.blobs.getErr = errors.New(itEdgeSecret)
	w := e.do("GET", ifDownload, itEdgeOwner, "")
	assert.Equal(t, 500, w.Code)
	assert.JSONEq(t, `{"error":"internal error"}`, w.Body.String())
	assert.Empty(t, w.Header().Get("Content-Disposition"))
	assert.NotContains(t, w.Body.String(), "<b>")
	assert.Len(t, e.logs(), 1)
}
