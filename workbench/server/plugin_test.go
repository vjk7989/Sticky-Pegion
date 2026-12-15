package main

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func do(t *testing.T, method, path, userID string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, nil)
	if userID != "" {
		req.Header.Set("Mattermost-User-ID", userID)
	}
	w := httptest.NewRecorder()
	(&Plugin{}).ServeHTTP(nil, w, req)
	return w
}

func TestPing(t *testing.T) {
	t.Run("no user is 401", func(t *testing.T) {
		w := do(t, http.MethodGet, "/api/v1/ping", "")
		require.Equal(t, http.StatusUnauthorized, w.Code)
		assert.JSONEq(t, `{"error":"unauthorized"}`, w.Body.String())
	})
	t.Run("with user is 200", func(t *testing.T) {
		w := do(t, http.MethodGet, "/api/v1/ping", "user1")
		require.Equal(t, http.StatusOK, w.Code)
		assert.JSONEq(t, `{"ok":true}`, w.Body.String())
		assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
	})
	t.Run("wrong method is 405", func(t *testing.T) {
		w := do(t, http.MethodPost, "/api/v1/ping", "user1")
		assert.Equal(t, http.StatusMethodNotAllowed, w.Code)
	})
}

func TestUnknownRoute(t *testing.T) {
	for _, p := range []string{"/nope", "/api/v1/nope"} {
		w := do(t, http.MethodGet, p, "user1")
		assert.Equal(t, http.StatusNotFound, w.Code, p)
		assert.JSONEq(t, `{"error":"not found"}`, w.Body.String(), p)
	}
}

func TestOnActivate(t *testing.T) {
	require.NoError(t, (&Plugin{migrate: func() error { return nil }}).OnActivate())

	boom := errors.New("boom")
	require.ErrorIs(t, (&Plugin{migrate: func() error { return boom }}).OnActivate(), boom)
}
