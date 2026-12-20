package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const ghTestToken = "ghp_SECRET123"

type ghReq struct {
	method, path, rawPath string
	body                  map[string]any
	header                http.Header
}

func ghServer(t *testing.T, got *ghReq, status int, resp string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got.method, got.path, got.rawPath, got.header = r.Method, r.URL.Path, r.URL.EscapedPath(), r.Header
		got.body = nil
		_ = json.NewDecoder(r.Body).Decode(&got.body)
		w.WriteHeader(status)
		_, _ = io.WriteString(w, resp)
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestGithubClientRequests(t *testing.T) {
	ctx := context.Background()
	var got ghReq

	t.Run("getRepo", func(t *testing.T) {
		srv := ghServer(t, &got, 200, `{"full_name":"o/r"}`)
		name, err := newGHClient(srv.URL, ghTestToken).getRepo(ctx, "o", "r")
		require.NoError(t, err)
		assert.Equal(t, "o/r", name)
		assert.Equal(t, http.MethodGet, got.method)
		assert.Equal(t, "/repos/o/r", got.path)
		assert.Equal(t, "Bearer "+ghTestToken, got.header.Get("Authorization"))
		assert.Equal(t, "application/vnd.github+json", got.header.Get("Accept"))
		assert.Equal(t, "2022-11-28", got.header.Get("X-GitHub-Api-Version"))
		assert.Equal(t, "sticky-pigeon-workbench", got.header.Get("User-Agent"))
		assert.Empty(t, got.header.Get("Content-Type"))
	})

	t.Run("createHook", func(t *testing.T) {
		srv := ghServer(t, &got, 201, `{"id":77}`)
		id, err := newGHClient(srv.URL, ghTestToken).createHook(ctx, "o", "r", "https://x/y", "sec")
		require.NoError(t, err)
		assert.EqualValues(t, 77, id)
		assert.Equal(t, http.MethodPost, got.method)
		assert.Equal(t, "/repos/o/r/hooks", got.path)
		assert.Equal(t, "application/json", got.header.Get("Content-Type"))
		assert.Equal(t, "Bearer "+ghTestToken, got.header.Get("Authorization"))
		assert.Equal(t, "web", got.body["name"])
		assert.Equal(t, true, got.body["active"])
		assert.Equal(t, []any{"issues"}, got.body["events"])
		assert.Equal(t, map[string]any{
			"url": "https://x/y", "content_type": "json", "secret": "sec", "insecure_ssl": "0",
		}, got.body["config"])
	})

	t.Run("deleteHook", func(t *testing.T) {
		srv := ghServer(t, &got, 204, "")
		require.NoError(t, newGHClient(srv.URL, ghTestToken).deleteHook(ctx, "o", "r", 77))
		assert.Equal(t, http.MethodDelete, got.method)
		assert.Equal(t, "/repos/o/r/hooks/77", got.path)
	})

	t.Run("createIssue", func(t *testing.T) {
		srv := ghServer(t, &got, 201, `{"number":5,"title":"T","body":"B","state":"open","updated_at":"2026-01-01T00:00:00Z"}`)
		is, err := newGHClient(srv.URL, ghTestToken).createIssue(ctx, "o", "r", "T", "B")
		require.NoError(t, err)
		assert.EqualValues(t, 5, is.Number)
		assert.Equal(t, "T", is.Title)
		require.NotNil(t, is.Body)
		assert.Equal(t, "B", *is.Body)
		assert.Equal(t, "open", is.State)
		assert.Equal(t, "2026-01-01T00:00:00Z", is.UpdatedAt)
		assert.Equal(t, http.MethodPost, got.method)
		assert.Equal(t, "/repos/o/r/issues", got.path)
		assert.Equal(t, map[string]any{"title": "T", "body": "B"}, got.body)
	})

	t.Run("updateIssue all fields", func(t *testing.T) {
		srv := ghServer(t, &got, 200, `{"number":5,"state":"closed","state_reason":"completed","body":null,"pull_request":{"url":"u"}}`)
		is, err := newGHClient(srv.URL, ghTestToken).updateIssue(ctx, "o", "r", 5, "T", "B", "closed", "completed")
		require.NoError(t, err)
		assert.Equal(t, "completed", is.StateReason)
		assert.Nil(t, is.Body)
		assert.NotEmpty(t, is.PullRequest)
		assert.Equal(t, http.MethodPatch, got.method)
		assert.Equal(t, "/repos/o/r/issues/5", got.path)
		assert.Equal(t, map[string]any{"title": "T", "body": "B", "state": "closed", "state_reason": "completed"}, got.body)
	})

	t.Run("updateIssue omits only empty state_reason", func(t *testing.T) {
		srv := ghServer(t, &got, 200, `{"number":5}`)
		_, err := newGHClient(srv.URL, ghTestToken).updateIssue(ctx, "o", "r", 5, "", "", "open", "")
		require.NoError(t, err)
		assert.Equal(t, map[string]any{"title": "", "body": "", "state": "open"}, got.body)
	})
}

func TestGithubClientPathEscape(t *testing.T) {
	var got ghReq
	srv := ghServer(t, &got, 200, `{"full_name":"x"}`)
	c := newGHClient(srv.URL, ghTestToken)
	_, err := c.getRepo(context.Background(), "a.b-c_d", "r.e-p_o")
	require.NoError(t, err)
	assert.Equal(t, "/repos/a.b-c_d/r.e-p_o", got.rawPath)

	_, err = c.getRepo(context.Background(), "a/b", "c d")
	require.NoError(t, err)
	assert.Equal(t, "/repos/a%2Fb/c%20d", got.rawPath)
}

func TestGithubClientDefaultBase(t *testing.T) {
	assert.Equal(t, githubAPI, newGHClient("", "t").base)
}

func TestGithubClientErrors(t *testing.T) {
	ctx := context.Background()

	t.Run("non-2xx", func(t *testing.T) {
		var got ghReq
		srv := ghServer(t, &got, 404, `{"message":"Not Found","secret":"leak"}`)
		_, err := newGHClient(srv.URL, ghTestToken).getRepo(ctx, "o", "r")
		var ge *ghError
		require.True(t, errors.As(err, &ge))
		assert.Equal(t, 404, ge.status)
		assert.False(t, ge.rateLimited)
		assert.Equal(t, "github getRepo: status 404", err.Error())
		st, rl := ghStatus(err)
		assert.Equal(t, 404, st)
		assert.False(t, rl)
	})

	t.Run("ghStatus other error", func(t *testing.T) {
		st, rl := ghStatus(errors.New("x"))
		assert.Equal(t, 0, st)
		assert.False(t, rl)
	})

	t.Run("rate limit matrix", func(t *testing.T) {
		cases := []struct {
			name    string
			status  int
			headers map[string]string
			want    bool
		}{
			{"429", 429, nil, true},
			{"403 remaining 0", 403, map[string]string{"X-RateLimit-Remaining": "0"}, true},
			{"403 retry-after", 403, map[string]string{"Retry-After": "60"}, true},
			{"403 remaining 5", 403, map[string]string{"X-RateLimit-Remaining": "5"}, false},
			{"403 plain", 403, nil, false},
			{"500 remaining 0", 500, map[string]string{"X-RateLimit-Remaining": "0"}, false},
			{"404 retry-after", 404, map[string]string{"Retry-After": "1"}, false},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
					for k, v := range tc.headers {
						w.Header().Set(k, v)
					}
					w.WriteHeader(tc.status)
				}))
				defer srv.Close()
				err := newGHClient(srv.URL, ghTestToken).deleteHook(ctx, "o", "r", 1)
				st, rl := ghStatus(err)
				assert.Equal(t, tc.status, st)
				assert.Equal(t, tc.want, rl)
			})
		}
	})

	assertClean := func(t *testing.T, err error, host string) {
		t.Helper()
		require.Error(t, err)
		msg := err.Error()
		assert.NotContains(t, msg, ghTestToken)
		assert.NotContains(t, msg, "Bearer")
		assert.NotContains(t, msg, "127.0.0.1")
		if host != "" {
			assert.NotContains(t, msg, host)
		}
	}

	t.Run("transport failure", func(t *testing.T) {
		_, err := newGHClient("http://127.0.0.1:1", ghTestToken).getRepo(ctx, "o", "r")
		assertClean(t, err, "")
		assert.Equal(t, "github getRepo: request failed", err.Error())
		var ue interface{ Unwrap() error }
		assert.False(t, errors.As(err, &ue))
	})

	t.Run("non-2xx no leak", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(500)
			_, _ = io.WriteString(w, "Bearer "+ghTestToken)
		}))
		defer srv.Close()
		_, err := newGHClient(srv.URL, ghTestToken).getRepo(ctx, "o", "r")
		assertClean(t, err, strings.TrimPrefix(srv.URL, "http://"))
	})

	t.Run("bad json", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = io.WriteString(w, `not json`)
		}))
		defer srv.Close()
		_, err := newGHClient(srv.URL, ghTestToken).getRepo(ctx, "o", "r")
		assertClean(t, err, strings.TrimPrefix(srv.URL, "http://"))
		assert.Equal(t, "github getRepo: bad response", err.Error())
	})

	t.Run("oversize response", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			_, _ = io.WriteString(w, `{"full_name":"`)
			_, _ = io.WriteString(w, strings.Repeat("a", 2<<20))
			_, _ = io.WriteString(w, `"}`)
		}))
		defer srv.Close()
		_, err := newGHClient(srv.URL, ghTestToken).getRepo(ctx, "o", "r")
		assertClean(t, err, strings.TrimPrefix(srv.URL, "http://"))
		assert.Equal(t, "github getRepo: bad response", err.Error())
	})
}
