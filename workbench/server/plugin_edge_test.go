package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// serve sends a request with the header set verbatim (even when empty) if setHeader is true.
func serve(t *testing.T, method, target string, setHeader bool, userID string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, target, nil)
	if setHeader {
		req.Header.Set("Mattermost-User-ID", userID)
	}
	w := httptest.NewRecorder()
	(&Plugin{}).ServeHTTP(nil, w, req)
	return w
}

// assertJSON checks Content-Type and that the body is a single valid JSON object.
func assertJSON(t *testing.T, w *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
	var out map[string]any
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &out), "body: %q", w.Body.String())
	return out
}

func TestPingAuthEdges(t *testing.T) {
	cases := []struct {
		name      string
		setHeader bool
		userID    string
		want      int
	}{
		{"header absent", false, "", http.StatusUnauthorized},
		{"header present but empty", true, "", http.StatusUnauthorized},
		{"single char user id", true, "a", http.StatusOK},
		{"26 char model id", true, "abcdefghijklmnopqrstuvwxyz", http.StatusOK},
		{"very long user id", true, strings.Repeat("u", 64*1024), http.StatusOK},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w := serve(t, http.MethodGet, "/api/v1/ping", tc.setHeader, tc.userID)
			require.Equal(t, tc.want, w.Code)
			body := assertJSON(t, w)
			if tc.want == http.StatusOK {
				assert.Equal(t, map[string]any{"ok": true}, body)
			} else {
				assert.Equal(t, map[string]any{"error": "unauthorized"}, body)
			}
		})
	}
}

// Whitespace-only user IDs: documents actual behaviour. Mattermost core sets this
// header itself and strips client-sent values, so this is a defence-in-depth finding.
func TestPingWhitespaceUserID(t *testing.T) {
	for _, id := range []string{" ", "  ", "\t"} {
		w := serve(t, http.MethodGet, "/api/v1/ping", true, id)
		assertJSON(t, w)
		if w.Code == http.StatusOK {
			t.Logf("FINDING: whitespace-only Mattermost-User-ID %q is accepted (200)", id)
		}
		assert.Contains(t, []int{http.StatusOK, http.StatusUnauthorized}, w.Code, "%q", id)
	}
}

func TestPingHeaderCaseInsensitive(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/api/v1/ping", nil)
	req.Header["mattermost-user-id"] = []string{"user1"} // non-canonical raw key
	w := httptest.NewRecorder()
	(&Plugin{}).ServeHTTP(nil, w, req)
	// Raw non-canonical map keys are not seen by Header.Get; real HTTP parsing canonicalises.
	assert.Equal(t, http.StatusUnauthorized, w.Code)

	req = httptest.NewRequest(http.MethodGet, "/api/v1/ping", nil)
	req.Header.Set("mattermost-user-id", "user1") // Set canonicalises
	w = httptest.NewRecorder()
	(&Plugin{}).ServeHTTP(nil, w, req)
	assert.Equal(t, http.StatusOK, w.Code)
}

func TestPingQueryString(t *testing.T) {
	w := serve(t, http.MethodGet, "/api/v1/ping?x=1&y=%20", true, "user1")
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, map[string]any{"ok": true}, assertJSON(t, w))

	w = serve(t, http.MethodGet, "/api/v1/ping?Mattermost-User-ID=user1", false, "")
	require.Equal(t, http.StatusUnauthorized, w.Code, "user id must not be taken from the query")
	assertJSON(t, w)
}

func TestPingMethods(t *testing.T) {
	for _, m := range []string{http.MethodHead, http.MethodOptions, http.MethodPost, http.MethodPut, http.MethodDelete, http.MethodPatch} {
		t.Run(m, func(t *testing.T) {
			w := serve(t, m, "/api/v1/ping", true, "user1")
			assert.Equal(t, http.StatusMethodNotAllowed, w.Code)
			assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
			// httptest.ResponseRecorder records the body even for HEAD.
			assert.Equal(t, map[string]any{"error": "method not allowed"}, assertJSON(t, w))
		})
	}
}

// Wrong method without a user: auth middleware only wraps matched routes, so 405 wins over 401.
func TestPingWrongMethodNoUser(t *testing.T) {
	w := serve(t, http.MethodPost, "/api/v1/ping", false, "")
	assert.Equal(t, http.StatusMethodNotAllowed, w.Code)
	assertJSON(t, w)
}

func TestUnknownRoutesNoUser(t *testing.T) {
	for _, p := range []string{"/", "/nope", "/api/v1", "/api/v1/", "/api/v1/nope", "/api/v2/ping"} {
		w := serve(t, http.MethodGet, p, false, "")
		assert.Equal(t, http.StatusNotFound, w.Code, p)
		assert.Equal(t, map[string]any{"error": "not found"}, assertJSON(t, w), p)
	}
}

func TestPingPathVariants(t *testing.T) {
	cases := []struct {
		path string
		want int
	}{
		{"/api/v1/ping/", http.StatusNotFound}, // no StrictSlash: trailing slash is not ping
		{"/API/v1/ping", http.StatusNotFound},
		{"/api/V1/ping", http.StatusNotFound},
		{"/api/v1/PING", http.StatusNotFound},
		{"/api/v1/ping/extra", http.StatusNotFound},
	}
	for _, tc := range cases {
		t.Run(tc.path, func(t *testing.T) {
			w := serve(t, http.MethodGet, tc.path, true, "user1")
			assert.Equal(t, tc.want, w.Code)
			assertJSON(t, w)
		})
	}
}

// With SkipClean, unclean paths are not redirected; they reach the JSON 404 handler.
func TestPingUncleanPathNotFound(t *testing.T) {
	for _, p := range []string{"/api/v1//ping", "/api/v1/./ping", "/api/x/../v1/ping"} {
		w := serve(t, http.MethodGet, p, true, "user1")
		assert.Equal(t, http.StatusNotFound, w.Code, p)
		assert.Equal(t, map[string]any{"error": "not found"}, assertJSON(t, w), p)
	}
}

func TestPingNilContextAndZeroPlugin(t *testing.T) {
	var p Plugin // no API, no plugin.Context: ServeHTTP must not touch either
	w := httptest.NewRecorder()
	p.ServeHTTP(nil, w, httptest.NewRequest(http.MethodGet, "/api/v1/ping", nil))
	assert.Equal(t, http.StatusUnauthorized, w.Code)
	w = httptest.NewRecorder()
	r := httptest.NewRequest(http.MethodGet, "/api/v1/ping", nil)
	r.Header.Set("Mattermost-User-ID", "user1")
	p.ServeHTTP(nil, w, r)
	assert.Equal(t, http.StatusOK, w.Code)
}

func TestPingConcurrent(t *testing.T) {
	t.Parallel()
	p := &Plugin{}
	const n = 50
	var wg sync.WaitGroup
	errs := make(chan string, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			req := httptest.NewRequest(http.MethodGet, "/api/v1/ping", nil)
			want := http.StatusUnauthorized
			if i%2 == 0 {
				req.Header.Set("Mattermost-User-ID", fmt.Sprintf("user%d", i))
				want = http.StatusOK
			}
			w := httptest.NewRecorder()
			p.ServeHTTP(nil, w, req)
			var out map[string]any
			if w.Code != want || json.Unmarshal(w.Body.Bytes(), &out) != nil || w.Header().Get("Content-Type") != "application/json" {
				errs <- fmt.Sprintf("req %d: code %d body %q", i, w.Code, w.Body.String())
			}
		}(i)
	}
	wg.Wait()
	close(errs)
	for e := range errs {
		t.Error(e)
	}
}
