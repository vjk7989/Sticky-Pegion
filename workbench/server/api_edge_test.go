package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
)

// edgeReq sends method+target; the user header is set verbatim when setUser is true.
func edgeReq(p *Plugin, method, target string, setUser bool, user string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, nil)
	if setUser {
		req.Header.Set("Mattermost-User-ID", user)
	}
	w := httptest.NewRecorder()
	p.ServeHTTP(nil, w, req)
	return w
}

// edgeJSON asserts JSON Content-Type and a body that decodes to exactly one JSON object.
func edgeJSON(t *testing.T, w *httptest.ResponseRecorder) map[string]any {
	t.Helper()
	assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
	dec := json.NewDecoder(strings.NewReader(w.Body.String()))
	var out map[string]any
	require.NoError(t, dec.Decode(&out), "body: %q", w.Body.String())
	assert.False(t, dec.More(), "trailing data in body: %q", w.Body.String())
	return out
}

func accessPath(team string) string { return "/api/v1/teams/" + team + "/access" }

func TestEdgeAccessRequireUser(t *testing.T) {
	cases := []struct {
		name    string
		setUser bool
		user    string
	}{
		{"missing header", false, ""},
		{"empty header", true, ""},
		{"spaces", true, "   "},
		{"tab newline", true, "\t\n"},
		{"crlf-free vertical whitespace", true, "\v\f"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			p, _ := apiPlugin(t) // no expectations: HasPermissionToTeam must not be called
			w := edgeReq(p, http.MethodGet, accessPath(teamID), tc.setUser, tc.user)
			require.Equal(t, http.StatusUnauthorized, w.Code)
			assert.Equal(t, map[string]any{"error": "unauthorized"}, edgeJSON(t, w))
			api := p.API.(*plugintest.API)
			api.AssertNotCalled(t, "HasPermissionToTeam", mock.Anything, mock.Anything, mock.Anything)
			api.AssertNotCalled(t, "LogError", mock.Anything, mock.Anything, mock.Anything)
		})
	}
}

func TestEdgeAccessMethodGuardBeforeAuth(t *testing.T) {
	for _, m := range []string{http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete, http.MethodOptions, http.MethodHead} {
		t.Run(m, func(t *testing.T) {
			p, _ := apiPlugin(t)
			// no user header: 405 must win over 401
			w := edgeReq(p, m, accessPath(teamID), false, "")
			require.Equal(t, http.StatusMethodNotAllowed, w.Code)
			if m != http.MethodHead {
				assert.Equal(t, map[string]any{"error": "method not allowed"}, edgeJSON(t, w))
			}
			// with a user and invalid team id, still 405 (no 400, no permission lookup)
			w = edgeReq(p, m, accessPath("short"), true, "user1")
			require.Equal(t, http.StatusMethodNotAllowed, w.Code)
		})
	}
}

func TestEdgeAccessInvalidTeamIDs(t *testing.T) {
	cases := map[string]string{
		"25 chars":            strings.Repeat("a", 25),
		"27 chars":            strings.Repeat("a", 27),
		"26 with hyphen":      strings.Repeat("a", 25) + "-",
		"26 with underscore":  strings.Repeat("a", 25) + "_",
		"26 with dot":         strings.Repeat("a", 25) + ".",
		"26 with percent-enc": strings.Repeat("a", 25) + "%21", // decodes to 25 chars + '!'
		"26 with space enc":   strings.Repeat("a", 25) + "%20",
		"multibyte 26 runes":  strings.Repeat("a", 25) + "%C3%A9", // 26 runes, 27 bytes
	}
	for name, id := range cases {
		t.Run(name, func(t *testing.T) {
			p, api := apiPlugin(t)
			w := edgeReq(p, http.MethodGet, accessPath(id), true, "user1")
			require.Equal(t, http.StatusBadRequest, w.Code, "id %q", id)
			assert.Equal(t, map[string]any{"error": "invalid team id"}, edgeJSON(t, w))
			api.AssertNotCalled(t, "HasPermissionToTeam", mock.Anything, mock.Anything, mock.Anything)
		})
	}
}

// Encoded slash: mux matches on the decoded path, so the route does not match.
// Actual behaviour: 404 JSON, never a permission lookup.
func TestEdgeAccessEncodedSlashTeamID(t *testing.T) {
	for _, id := range []string{
		strings.Repeat("a", 12) + "%2F" + strings.Repeat("b", 13),
		strings.Repeat("a", 12) + "%2f" + strings.Repeat("b", 11),
	} {
		p, api := apiPlugin(t)
		w := edgeReq(p, http.MethodGet, accessPath(id), true, "user1")
		assert.Contains(t, []int{http.StatusBadRequest, http.StatusNotFound}, w.Code, "id %q", id)
		edgeJSON(t, w)
		api.AssertNotCalled(t, "HasPermissionToTeam", mock.Anything, mock.Anything, mock.Anything)
		assert.Equal(t, http.StatusNotFound, w.Code, "actual behaviour for %q", id)
	}
}

// model.IsValidId accepts any unicode letter/number, so 26 uppercase chars pass
// validation and reach HasPermissionToTeam (server then decides).
func TestEdgeAccessUppercaseTeamIDReachesPermissionCheck(t *testing.T) {
	upper := strings.ToUpper(teamID)
	p, api := apiPlugin(t)
	api.On("HasPermissionToTeam", "user1", upper, model.PermissionViewTeam).Return(false)
	w := edgeReq(p, http.MethodGet, accessPath(upper), true, "user1")
	require.Equal(t, http.StatusForbidden, w.Code)
	assert.Equal(t, map[string]any{"error": "forbidden"}, edgeJSON(t, w))
}

// Byte-length check: 13 x "é" is 26 bytes but 13 runes, all letters, so it passes
// model.IsValidId and reaches HasPermissionToTeam. Actual behaviour.
func TestEdgeAccessMultibyte26BytesReachesPermissionCheck(t *testing.T) {
	id := strings.Repeat("\u00e9", 13)
	p, api := apiPlugin(t)
	api.On("HasPermissionToTeam", "user1", id, model.PermissionViewTeam).Return(false)
	w := edgeReq(p, http.MethodGet, accessPath(strings.Repeat("%C3%A9", 13)), true, "user1")
	require.Equal(t, http.StatusForbidden, w.Code)
	assert.Equal(t, map[string]any{"error": "forbidden"}, edgeJSON(t, w))
}

func TestEdgeAccessPermissionArgs(t *testing.T) {
	p, api := apiPlugin(t)
	var gotUser, gotTeam string
	var gotPerm *model.Permission
	api.On("HasPermissionToTeam", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		gotUser = a.String(0)
		gotTeam = a.String(1)
		gotPerm = a.Get(2).(*model.Permission)
	}).Return(true).Once()
	w := edgeReq(p, http.MethodGet, accessPath(teamID), true, "  user1\t")
	require.Equal(t, http.StatusOK, w.Code)
	assert.Equal(t, map[string]any{"ok": true}, edgeJSON(t, w))
	assert.Equal(t, "user1", gotUser, "user id must be the trimmed header")
	assert.Equal(t, teamID, gotTeam)
	require.NotNil(t, gotPerm)
	assert.Same(t, model.PermissionViewTeam, gotPerm)
	assert.Equal(t, model.PermissionViewTeam.Id, gotPerm.Id)
	assert.NotEqual(t, model.PermissionManageTeam.Id, gotPerm.Id)
	api.AssertNotCalled(t, "LogError", mock.Anything, mock.Anything, mock.Anything)
}

func TestEdgeAccessForbiddenAndAllowedBodies(t *testing.T) {
	for _, allowed := range []bool{true, false} {
		p, api := apiPlugin(t)
		api.On("HasPermissionToTeam", "user1", teamID, model.PermissionViewTeam).Return(allowed).Once()
		w := edgeReq(p, http.MethodGet, accessPath(teamID)+"?x=1", true, "user1")
		body := edgeJSON(t, w)
		if allowed {
			assert.Equal(t, http.StatusOK, w.Code)
			assert.Equal(t, map[string]any{"ok": true}, body)
		} else {
			assert.Equal(t, http.StatusForbidden, w.Code)
			assert.Equal(t, map[string]any{"error": "forbidden"}, body)
		}
		api.AssertNotCalled(t, "LogError", mock.Anything, mock.Anything, mock.Anything)
	}
}

func TestEdgeAccessConcurrent(t *testing.T) {
	p, api := apiPlugin(t)
	other := strings.Repeat("z", 26)
	api.On("HasPermissionToTeam", "member", teamID, model.PermissionViewTeam).Return(true)
	api.On("HasPermissionToTeam", "member", other, model.PermissionViewTeam).Return(false)
	const n = 50
	var wg sync.WaitGroup
	codes := make([]int, n)
	bodies := make([]string, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			team := teamID
			if i%2 == 1 {
				team = other
			}
			w := edgeReq(p, http.MethodGet, accessPath(team), true, "member")
			codes[i], bodies[i] = w.Code, w.Body.String()
		}(i)
	}
	wg.Wait()
	for i := 0; i < n; i++ {
		if i%2 == 0 {
			assert.Equal(t, http.StatusOK, codes[i])
			assert.JSONEq(t, `{"ok":true}`, bodies[i])
		} else {
			assert.Equal(t, http.StatusForbidden, codes[i])
			assert.JSONEq(t, `{"error":"forbidden"}`, bodies[i])
		}
	}
	api.AssertNumberOfCalls(t, "HasPermissionToTeam", n)
}

func TestEdgeRequireTeamMemberDirect(t *testing.T) {
	t.Run("invalid id is 400 permError, no lookup", func(t *testing.T) {
		p, api := apiPlugin(t)
		for _, id := range []string{"", " ", strings.Repeat("a", 25), strings.Repeat("a", 27)} {
			err := p.requireTeamMember("user1", id)
			var pe *permError
			require.True(t, errors.As(err, &pe), "id %q", id)
			assert.Equal(t, http.StatusBadRequest, pe.status)
			assert.Equal(t, "invalid team id", pe.Error())
		}
		api.AssertNotCalled(t, "HasPermissionToTeam", mock.Anything, mock.Anything, mock.Anything)
	})
	t.Run("false is 403 permError", func(t *testing.T) {
		p, api := apiPlugin(t)
		api.On("HasPermissionToTeam", "u", teamID, model.PermissionViewTeam).Return(false)
		var pe *permError
		require.True(t, errors.As(p.requireTeamMember("u", teamID), &pe))
		assert.Equal(t, http.StatusForbidden, pe.status)
		assert.Equal(t, "forbidden", pe.msg)
	})
	t.Run("true is nil", func(t *testing.T) {
		p, api := apiPlugin(t)
		api.On("HasPermissionToTeam", "u", teamID, model.PermissionViewTeam).Return(true)
		assert.NoError(t, p.requireTeamMember("u", teamID))
	})
	t.Run("empty user id is passed through unchanged", func(t *testing.T) {
		// requireTeamMember does not itself reject an empty user; the router's requireUser does.
		p, api := apiPlugin(t)
		api.On("HasPermissionToTeam", "", teamID, model.PermissionViewTeam).Return(false)
		var pe *permError
		require.True(t, errors.As(p.requireTeamMember("", teamID), &pe))
		assert.Equal(t, http.StatusForbidden, pe.status)
	})
}

func TestEdgeWriteErrorShapes(t *testing.T) {
	for _, msg := range []string{"", "internal error", `quote " and <tag> & \ backslash`, "line\nbreak", "ünïcödé"} {
		w := httptest.NewRecorder()
		writeError(w, http.StatusInternalServerError, msg)
		assert.Equal(t, http.StatusInternalServerError, w.Code)
		body := edgeJSON(t, w)
		assert.Equal(t, map[string]any{"error": msg}, body, "exactly one key")
	}
}

func TestEdgeWriteErrorStatusCodes(t *testing.T) {
	for _, code := range []int{http.StatusBadRequest, http.StatusUnauthorized, http.StatusForbidden, http.StatusNotFound, http.StatusMethodNotAllowed, http.StatusInternalServerError} {
		w := httptest.NewRecorder()
		writeError(w, code, "x")
		assert.Equal(t, code, w.Code)
		assert.Equal(t, map[string]any{"error": "x"}, edgeJSON(t, w))
	}
}

func TestEdgeNotFoundIsJSON(t *testing.T) {
	p, _ := apiPlugin(t)
	for _, path := range []string{"/api/v1/teams/" + teamID, "/api/v1/teams//access", "/api/v1/teams/" + teamID + "/access/extra", "/nope"} {
		w := edgeReq(p, http.MethodGet, path, true, "user1")
		assert.Equal(t, http.StatusNotFound, w.Code, path)
		assert.Equal(t, map[string]any{"error": "not found"}, edgeJSON(t, w), path)
	}
}

func TestEdgePublishToTeamExactBroadcast(t *testing.T) {
	p, api := apiPlugin(t)
	payload := map[string]any{"id": "x", "n": 1}
	var got *model.WebsocketBroadcast
	// The payload goes through JSON, so numbers arrive as float64.
	api.On("PublishWebSocketEvent", "task_updated", map[string]any{"id": "x", "n": float64(1)}, mock.Anything).Run(func(a mock.Arguments) {
		got = a.Get(2).(*model.WebsocketBroadcast)
	}).Return().Once()
	p.publishToTeam("task_updated", teamID, payload)
	require.NotNil(t, got)
	assert.Equal(t, model.WebsocketBroadcast{TeamId: teamID}, *got, "only TeamId may be set")
}

func TestEdgePublishToTeamNilPayloadEmptyEvent(t *testing.T) {
	// Actual behaviour: no validation; values are forwarded verbatim.
	p, api := apiPlugin(t)
	var gotPayload map[string]any
	var gotEvent string
	var got *model.WebsocketBroadcast
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Run(func(a mock.Arguments) {
		gotEvent = a.String(0)
		gotPayload, _ = a.Get(1).(map[string]any)
		got = a.Get(2).(*model.WebsocketBroadcast)
	}).Return().Once()
	p.publishToTeam("", teamID, nil)
	assert.Equal(t, "", gotEvent)
	assert.Nil(t, gotPayload)
	require.NotNil(t, got)
	assert.Equal(t, model.WebsocketBroadcast{TeamId: teamID}, *got)
}

func TestEdgePublishToTeamEmptyTeam(t *testing.T) {
	// An empty or blank team id is refused: logged, never broadcast.
	for _, id := range []string{"", "  "} {
		p, api := apiPlugin(t)
		api.On("LogError", "workbench: publishToTeam called without team id", "event", "e").Return().Once()
		p.publishToTeam("e", id, map[string]any{})
		api.AssertNotCalled(t, "PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything)
		api.AssertCalled(t, "LogError", "workbench: publishToTeam called without team id", "event", "e")
	}
}
