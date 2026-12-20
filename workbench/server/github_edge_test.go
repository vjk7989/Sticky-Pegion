package main

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ghEdgeClean asserts that err carries none of the token, auth scheme, host or body marker.
func ghEdgeClean(t *testing.T, err error, srvURL string) {
	t.Helper()
	require.Error(t, err)
	msg := err.Error()
	for _, bad := range []string{ghTestToken, "Bearer", "SECRET", "127.0.0.1", "localhost", "http", "BODYMARK"} {
		assert.NotContains(t, msg, bad)
	}
	if srvURL != "" {
		assert.NotContains(t, msg, strings.TrimPrefix(srvURL, "http://"))
	}
	var ue interface{ Unwrap() error }
	assert.False(t, errors.As(err, &ue), "error must not wrap an inner error: %v", err)
}

// ghEdgeOps calls every client method once and returns their errors keyed by op.
func ghEdgeOps(ctx context.Context, c *ghClient) map[string]error {
	errs := map[string]error{}
	_, errs["getRepo"] = c.getRepo(ctx, "o", "r")
	_, errs["createHook"] = c.createHook(ctx, "o", "r", "https://x/y", "hooksecret")
	errs["deleteHook"] = c.deleteHook(ctx, "o", "r", 1)
	_, errs["createIssue"] = c.createIssue(ctx, "o", "r", "t", "b")
	_, errs["updateIssue"] = c.updateIssue(ctx, "o", "r", 1, "t", "b", "open", "")
	return errs
}

func TestGithubEdgeTokenAbsentEveryOp(t *testing.T) {
	ctx := context.Background()
	leaky := func(status int, body string) *httptest.Server {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("X-Echo", r.Header.Get("Authorization"))
			w.WriteHeader(status)
			_, _ = io.WriteString(w, body)
		}))
		t.Cleanup(srv.Close)
		return srv
	}
	cases := map[string]struct {
		url      string
		wantText string
	}{
		"non-2xx 401 echoing auth": {leaky(401, `{"message":"BODYMARK Bearer `+ghTestToken+`"}`).URL, "status 401"},
		"non-2xx 500":              {leaky(500, `BODYMARK`).URL, "status 500"},
		"bad json":                 {leaky(200, `BODYMARK `+ghTestToken).URL, "bad response"},
		"truncated json":           {leaky(200, `{"full_name":"BODYMARK`).URL, "bad response"},
		"transport":                {"http://127.0.0.1:1", "request failed"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			for op, err := range ghEdgeOps(ctx, newGHClient(tc.url, ghTestToken)) {
				if tc.wantText == "bad response" && op == "deleteHook" {
					assert.NoError(t, err, "deleteHook ignores the body")
					continue
				}
				ghEdgeClean(t, err, tc.url)
				assert.Equal(t, "github "+op+": "+tc.wantText, err.Error())
			}
		})
	}
}

func TestGithubEdgeOversizeEveryDecodingOp(t *testing.T) {
	ctx := context.Background()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"id":1,"number":1,"title":"`)
		_, _ = io.WriteString(w, strings.Repeat("A", 1<<20))
		_, _ = io.WriteString(w, `"}`)
	}))
	defer srv.Close()
	for op, err := range ghEdgeOps(ctx, newGHClient(srv.URL, ghTestToken)) {
		if op == "deleteHook" {
			assert.NoError(t, err)
			continue
		}
		ghEdgeClean(t, err, srv.URL)
		assert.Equal(t, "github "+op+": bad response", err.Error())
	}
}

func TestGithubEdgeReadCapBoundary(t *testing.T) {
	ctx := context.Background()
	// A JSON object of exactly size bytes: {"full_name":"AAA...A"}
	body := func(size int) string {
		pre, post := `{"full_name":"`, `"}`
		return pre + strings.Repeat("A", size-len(pre)-len(post)) + post
	}
	for _, c := range []struct {
		size int
		ok   bool
	}{{1 << 20, true}, {1<<20 + 1, false}} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = io.WriteString(w, body(c.size))
		}))
		name, err := newGHClient(srv.URL, ghTestToken).getRepo(ctx, "o", "r")
		srv.Close()
		if c.ok {
			require.NoError(t, err, "size %d", c.size)
			assert.Len(t, name, c.size-16)
		} else {
			assert.EqualError(t, err, "github getRepo: bad response", "size %d", c.size)
		}
	}
}

func TestGithubEdgeRateLimitMatrix(t *testing.T) {
	ctx := context.Background()
	cases := []struct {
		name    string
		status  int
		headers map[string]string
		want    bool
	}{
		{"429 retry-after", 429, map[string]string{"Retry-After": "30"}, true},
		{"429 remaining 5", 429, map[string]string{"X-RateLimit-Remaining": "5"}, true},
		{"403 retry-after 0", 403, map[string]string{"Retry-After": "0"}, true},
		{"403 remaining 0 and retry-after", 403, map[string]string{"X-RateLimit-Remaining": "0", "Retry-After": "5"}, true},
		{"403 remaining 5 and retry-after", 403, map[string]string{"X-RateLimit-Remaining": "5", "Retry-After": "5"}, true},
		{"403 remaining 00", 403, map[string]string{"X-RateLimit-Remaining": "00"}, false},
		{"403 remaining 1", 403, map[string]string{"X-RateLimit-Remaining": "1"}, false},
		{"403 remaining empty", 403, map[string]string{"X-RateLimit-Remaining": ""}, false},
		{"403 remaining missing", 403, map[string]string{"X-RateLimit-Limit": "60"}, false},
		{"401 remaining 0", 401, map[string]string{"X-RateLimit-Remaining": "0"}, false},
		{"422 retry-after", 422, map[string]string{"Retry-After": "1"}, false},
		{"503 retry-after", 503, map[string]string{"Retry-After": "1"}, false},
		{"200 remaining 0", 200, map[string]string{"X-RateLimit-Remaining": "0"}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				for k, v := range tc.headers {
					w.Header()[k] = []string{v}
				}
				w.WriteHeader(tc.status)
			}))
			defer srv.Close()
			err := newGHClient(srv.URL, ghTestToken).deleteHook(ctx, "o", "r", 1)
			if tc.status == 200 {
				assert.NoError(t, err)
				return
			}
			st, rl := ghStatus(err)
			assert.Equal(t, tc.status, st)
			assert.Equal(t, tc.want, rl)
			ghEdgeClean(t, err, srv.URL)
		})
	}
}

// 1xx cannot be sent as a final status by net/http, so the lower edge is 200.
func TestGithubEdgeStatusBoundaries(t *testing.T) {
	ctx := context.Background()
	for _, c := range []struct {
		status int
		ok     bool
	}{{200, true}, {201, true}, {204, true}, {299, true}, {300, false}, {304, false}} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(c.status)
		}))
		err := newGHClient(srv.URL, ghTestToken).deleteHook(ctx, "o", "r", 1)
		srv.Close()
		if c.ok {
			assert.NoError(t, err, "status %d", c.status)
			continue
		}
		st, _ := ghStatus(err)
		assert.Equal(t, c.status, st, "status %d", c.status)
	}
}

func TestGithubEdgePathEscapeOddNames(t *testing.T) {
	ctx := context.Background()
	var got ghReq
	srv := ghServer(t, &got, 200, `{"full_name":"x"}`)
	c := newGHClient(srv.URL, ghTestToken)
	for _, tc := range []struct{ owner, repo, raw, decoded string }{
		{"a?b", "c#d", "/repos/a%3Fb/c%23d", "/repos/a?b/c#d"},
		{"a%2Fb", "r", "/repos/a%252Fb/r", "/repos/a%2Fb/r"},
		{"..", "..", "/repos/../..", "/repos/../.."},
		{"ü", "日本", "/repos/%C3%BC/%E6%97%A5%E6%9C%AC", "/repos/ü/日本"},
		{"a b", "c+d", "/repos/a%20b/c+d", "/repos/a b/c+d"},
		{"o", "r/hooks", "/repos/o/r%2Fhooks", "/repos/o/r/hooks"},
	} {
		_, err := c.getRepo(ctx, tc.owner, tc.repo)
		require.NoError(t, err, "%s/%s", tc.owner, tc.repo)
		assert.Equal(t, tc.raw, got.rawPath, "%s/%s", tc.owner, tc.repo)
		assert.Equal(t, tc.decoded, got.path, "%s/%s", tc.owner, tc.repo)
	}
	// Escaping holds on the sub-resource paths too.
	_, err := c.createIssue(ctx, "a/b", "c?d", "t", "b")
	require.NoError(t, err)
	assert.Equal(t, "/repos/a%2Fb/c%3Fd/issues", got.rawPath)
	require.NoError(t, c.deleteHook(ctx, "a/b", "c", 9))
	assert.Equal(t, "/repos/a%2Fb/c/hooks/9", got.rawPath)
	_, err = c.updateIssue(ctx, "o", "r#x", 12, "t", "", "", "")
	require.NoError(t, err)
	assert.Equal(t, "/repos/o/r%23x/issues/12", got.rawPath)
}

func TestGithubEdgeTokenNeverInURL(t *testing.T) {
	ctx := context.Background()
	var urls []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		urls = append(urls, r.URL.String(), r.RequestURI)
		_, _ = io.WriteString(w, `{}`)
	}))
	defer srv.Close()
	_ = ghEdgeOps(ctx, newGHClient(srv.URL, ghTestToken))
	require.Len(t, urls, 10)
	for _, u := range urls {
		assert.NotContains(t, u, ghTestToken)
		assert.NotContains(t, u, "?")
	}
}

func TestGithubEdgeNilAndNullBody(t *testing.T) {
	ctx := context.Background()
	var got ghReq
	srv := ghServer(t, &got, 201, `{"number":3,"title":"T","body":null,"state":"open","pull_request":null}`)
	c := newGHClient(srv.URL, ghTestToken)
	is, err := c.createIssue(ctx, "o", "r", "T", "")
	require.NoError(t, err)
	assert.Nil(t, is.Body, "null body stays nil")
	assert.EqualValues(t, 3, is.Number)
	// createIssue always sends body, even empty.
	assert.Equal(t, map[string]any{"title": "T", "body": ""}, got.body)

	// GET and DELETE send no body and no Content-Type.
	_, err = c.getRepo(ctx, "o", "r")
	require.NoError(t, err)
	assert.Nil(t, got.body)
	assert.Empty(t, got.header.Get("Content-Type"))

	// An all-empty update still sends a JSON object, never null or no body.
	// (Which empty fields are included is the sync layer's contract, not pinned here.)
	_, err = c.updateIssue(ctx, "o", "r", 3, "", "", "", "")
	require.NoError(t, err)
	assert.NotNil(t, got.body)
	assert.Equal(t, "application/json", got.header.Get("Content-Type"))

	// Empty 2xx body on a decoding op is a bad response, not a zero-value success.
	empty := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(200) }))
	defer empty.Close()
	_, err = newGHClient(empty.URL, ghTestToken).createHook(ctx, "o", "r", "https://x", "s")
	assert.EqualError(t, err, "github createHook: bad response")
}

func TestGithubEdgeContextCancel(t *testing.T) {
	var hits atomic.Int32
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	defer srv.Close()
	defer close(release)

	t.Run("already cancelled", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		_, err := newGHClient(srv.URL, ghTestToken).getRepo(ctx, "o", "r")
		assert.EqualError(t, err, "github getRepo: request failed")
		assert.False(t, errors.Is(err, context.Canceled), "must not wrap the context error")
		ghEdgeClean(t, err, srv.URL)
	})

	t.Run("cancel in flight", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		go func() { time.Sleep(100 * time.Millisecond); cancel() }()
		start := time.Now()
		_, err := newGHClient(srv.URL, ghTestToken).createIssue(ctx, "o", "r", "t", "b")
		assert.EqualError(t, err, "github createIssue: request failed")
		assert.Less(t, time.Since(start), 5*time.Second, "cancel returns promptly")
		ghEdgeClean(t, err, srv.URL)
	})

	t.Run("deadline", func(t *testing.T) {
		ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
		defer cancel()
		err := newGHClient(srv.URL, ghTestToken).deleteHook(ctx, "o", "r", 1)
		assert.EqualError(t, err, "github deleteHook: request failed")
		assert.False(t, errors.Is(err, context.DeadlineExceeded))
	})
}

func TestGithubEdgeBadTokenAndBase(t *testing.T) {
	ctx := context.Background()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, `{}`) }))
	defer srv.Close()
	// A token with a newline cannot be put in a header; the error stays generic.
	_, err := newGHClient(srv.URL, ghTestToken+"\r\nX-Evil: 1").getRepo(ctx, "o", "r")
	ghEdgeClean(t, err, srv.URL)
	assert.Equal(t, "github getRepo: request failed", err.Error())
	// An unparsable base URL fails generically, without echoing the base.
	_, err = newGHClient("http://[::1:bad", ghTestToken).getRepo(ctx, "o", "r")
	require.Error(t, err)
	assert.Equal(t, "github getRepo: request failed", err.Error())
	assert.NotContains(t, err.Error(), "::1")
}

func TestGithubEdgeCrossHostRedirectDropsToken(t *testing.T) {
	ctx := context.Background()
	var leaked atomic.Value
	var reached atomic.Bool
	leaked.Store("")
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reached.Store(true)
		leaked.Store(r.Header.Get("Authorization"))
		_, _ = io.WriteString(w, `{"full_name":"x/y"}`)
	}))
	defer other.Close()
	// Same port, different host name ("localhost" vs "127.0.0.1").
	target := strings.Replace(other.URL, "127.0.0.1", "localhost", 1)
	redir := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, target+r.URL.Path, http.StatusMovedPermanently)
	}))
	defer redir.Close()
	_, _ = newGHClient(redir.URL, ghTestToken).getRepo(ctx, "o", "r")
	require.True(t, reached.Load(), "redirect was followed")
	assert.NotContains(t, leaked.Load().(string), ghTestToken)
}
