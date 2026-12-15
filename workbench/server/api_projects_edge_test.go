package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// pjStore is a concurrency-safe fake projectStore that records every call.
type pjStore struct {
	mu                                  sync.Mutex
	createErr, getErr, listErr, statErr error
	project                             *store.Project
	projects                            []*store.Project
	created                             []store.Project
	getIDs, listTeams                   []string
	calls                               int
	seq                                 int
}

func (f *pjStore) CreateProject(_ context.Context, p *store.Project) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	if f.createErr != nil {
		return f.createErr
	}
	f.seq++
	p.ID = fmt.Sprintf("p%025d", f.seq)
	f.created = append(f.created, *p)
	return nil
}

func (f *pjStore) GetProject(_ context.Context, id string) (*store.Project, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	f.getIDs = append(f.getIDs, id)
	return f.project, f.getErr
}

func (f *pjStore) ListProjectsByTeam(_ context.Context, teamID string) ([]*store.Project, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	f.listTeams = append(f.listTeams, teamID)
	return f.projects, f.listErr
}

func (f *pjStore) ListStatuses(context.Context, string) ([]*store.Status, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls++
	if f.statErr != nil {
		return nil, f.statErr
	}
	return []*store.Status{{ID: "s1", ProjectID: projID, Name: "Todo"}}, nil
}

// pjReq sends a request with optional user header and content type.
func pjReq(p *Plugin, method, target, user, contentType, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	if user != "" {
		req.Header.Set("Mattermost-User-ID", user)
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	w := httptest.NewRecorder()
	p.ServeHTTP(nil, w, req)
	return w
}

// pjErrBody asserts the response is JSON with exactly one key, "error".
func pjErrBody(t *testing.T, w *httptest.ResponseRecorder) string {
	t.Helper()
	assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
	var out map[string]any
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &out), "body: %q", w.Body.String())
	require.Len(t, out, 1, "body: %q", w.Body.String())
	msg, ok := out["error"].(string)
	require.True(t, ok, "body: %q", w.Body.String())
	return msg
}

const pjPath = "/api/v1/projects/" + projID

func pjPublishOK(api interface {
	On(string, ...any) *mock.Call
}) {
	api.On("PublishWebSocketEvent", "project_created", mock.Anything, mock.Anything).Return()
}

// AC: team_id from URL, created_by from header; body server-controlled fields ignored.
func TestEdgeProjectCreateIgnoresServerControlledFields(t *testing.T) {
	p, api := apiPlugin(t)
	fs := &pjStore{}
	p.store = fs
	member(api, true)
	pjPublishOK(api)
	body := `{"identifier":"ABC","name":"Alpha","description":"d",
		"team_id":"zzzzzzzzzzzzzzzzzzzzzzzzzz","created_by":"attacker","id":"forgedid",
		"seq":99,"create_at":123,"update_at":456,"delete_at":789}`
	w := pjReq(p, http.MethodPost, teamProjects, "u1", "application/json", body)
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	require.Len(t, fs.created, 1)
	got := fs.created[0]
	assert.Equal(t, teamID, got.TeamID)
	assert.Equal(t, "u1", got.CreatedBy)
	assert.NotEqual(t, "forgedid", got.ID)
	assert.Zero(t, got.Seq)
	assert.Zero(t, got.CreateAt)
	assert.Zero(t, got.UpdateAt)
	assert.Zero(t, got.DeleteAt)
	var resp store.Project
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &resp))
	assert.Equal(t, got, resp, "response is the stored project")
	assert.Equal(t, "application/json", w.Header().Get("Content-Type"))
}

// created_by is the trimmed header value, matching the trimmed user requireUser accepts.
func TestEdgeProjectCreateTrimsUserHeader(t *testing.T) {
	p, api := apiPlugin(t)
	fs := &pjStore{}
	p.store = fs
	member(api, true)
	pjPublishOK(api)
	w := pjReq(p, http.MethodPost, teamProjects, "  u1\t", "", `{"identifier":"ABC","name":"A"}`)
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	assert.Equal(t, "u1", fs.created[0].CreatedBy)
}

// AC: publish "project_created" to exactly the team with the project in the payload.
func TestEdgeProjectCreatePublishExact(t *testing.T) {
	p, api := apiPlugin(t)
	fs := &pjStore{}
	p.store = fs
	member(api, true)
	var gotPayload map[string]any
	var gotBroadcast *model.WebsocketBroadcast
	api.On("PublishWebSocketEvent", "project_created", mock.Anything, mock.Anything).
		Run(func(args mock.Arguments) {
			gotPayload = args.Get(1).(map[string]any)
			gotBroadcast = args.Get(2).(*model.WebsocketBroadcast)
		}).Return().Once()
	w := pjReq(p, http.MethodPost, teamProjects, "u1", "application/json", `{"identifier":"ABC","name":"A"}`)
	require.Equal(t, http.StatusCreated, w.Code)
	require.NotNil(t, gotBroadcast)
	assert.Equal(t, model.WebsocketBroadcast{TeamId: teamID}, *gotBroadcast, "only TeamId set")
	require.Len(t, gotPayload, 1)
	assertWireEqual(t, &fs.created[0], gotPayload["project"])
}

// No publish on any failed create (plugintest fails on an unexpected PublishWebSocketEvent).
func TestEdgeProjectCreateNoPublishOnFailure(t *testing.T) {
	cases := []struct {
		name   string
		member bool
		err    error
		team   string
		body   string
		want   int
	}{
		{"forbidden", false, nil, teamID, `{"identifier":"ABC"}`, 403},
		{"invalid team", true, nil, "bad", `{"identifier":"ABC"}`, 400},
		{"bad json", true, nil, teamID, `{`, 400},
		{"invalid", true, fmt.Errorf("%w: name required", store.ErrInvalid), teamID, `{}`, 400},
		{"conflict", true, fmt.Errorf("%w: identifier taken", store.ErrConflict), teamID, `{"identifier":"ABC"}`, 409},
		{"unknown", true, errors.New("boom"), teamID, `{"identifier":"ABC"}`, 500},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, api := apiPlugin(t)
			p.store = &pjStore{createErr: c.err}
			if c.team == teamID {
				member(api, c.member)
			}
			if c.want == 500 {
				api.On("LogError", "workbench: store error", "error", "boom").Return().Once()
			}
			w := pjReq(p, http.MethodPost, "/api/v1/teams/"+c.team+"/projects", "u1", "", c.body)
			assert.Equal(t, c.want, w.Code, w.Body.String())
			pjErrBody(t, w)
			api.AssertNotCalled(t, "PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything)
		})
	}
}

// Body shapes: empty, array, null, scalar, trailing garbage.
func TestEdgeProjectCreateBodyShapes(t *testing.T) {
	invalid := fmt.Errorf("%w: identifier must be 2-5 uppercase letters", store.ErrInvalid)
	cases := []struct {
		name       string
		body       string
		want       int
		storeCalls int
	}{
		{"empty", ``, 400, 0},
		{"whitespace", "  \n", 400, 0},
		{"array", `[{"identifier":"ABC"}]`, 400, 0},
		{"string", `"ABC"`, 400, 0},
		{"wrong field type", `{"identifier":123}`, 400, 0},
		// null decodes into the zero struct without error; store validation then rejects it.
		{"null", `null`, 400, 1},
		// Trailing data after the first JSON value is rejected before the store.
		{"trailing garbage", `{"identifier":"abc"} trailing`, 400, 0},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, api := apiPlugin(t)
			fs := &pjStore{createErr: invalid}
			p.store = fs
			member(api, true)
			w := pjReq(p, http.MethodPost, teamProjects, "u1", "application/json", c.body)
			assert.Equal(t, c.want, w.Code, w.Body.String())
			msg := pjErrBody(t, w)
			if c.storeCalls == 0 {
				assert.Equal(t, "invalid JSON body", msg)
			} else {
				assert.Equal(t, invalid.Error(), msg)
			}
			assert.Equal(t, c.storeCalls, fs.calls)
		})
	}
}

// Boundary of the 64 KB body limit: an object of exactly maxBodyBytes passes, one byte more fails.
func TestEdgeProjectCreateBodyLimit(t *testing.T) {
	mk := func(size int) string {
		prefix, suffix := `{"identifier":"ABC","name":"A","description":"`, `"}`
		return prefix + strings.Repeat("x", size-len(prefix)-len(suffix)) + suffix
	}
	t.Run("exactly 64KB accepted", func(t *testing.T) {
		p, api := apiPlugin(t)
		fs := &pjStore{}
		p.store = fs
		member(api, true)
		pjPublishOK(api)
		body := mk(maxBodyBytes)
		require.Len(t, body, maxBodyBytes)
		w := pjReq(p, http.MethodPost, teamProjects, "u1", "", body)
		assert.Equal(t, http.StatusCreated, w.Code, "%.200s", w.Body.String())
	})
	t.Run("64KB+1 rejected with 413", func(t *testing.T) {
		p, api := apiPlugin(t)
		fs := &pjStore{}
		p.store = fs
		member(api, true)
		w := pjReq(p, http.MethodPost, teamProjects, "u1", "", mk(maxBodyBytes+1))
		assert.Equal(t, http.StatusRequestEntityTooLarge, w.Code)
		assert.Equal(t, "request body too large", pjErrBody(t, w))
		assert.Zero(t, fs.calls)
	})
	t.Run("1MB rejected", func(t *testing.T) {
		p, api := apiPlugin(t)
		fs := &pjStore{}
		p.store = fs
		member(api, true)
		w := pjReq(p, http.MethodPost, teamProjects, "u1", "", mk(1<<20))
		assert.Equal(t, http.StatusRequestEntityTooLarge, w.Code)
		assert.Zero(t, fs.calls)
	})
}

// FINDING: Content-Type is not checked; missing, text/plain and form types are accepted.
func TestEdgeProjectCreateContentTypeIgnored(t *testing.T) {
	for _, ct := range []string{"", "text/plain", "application/x-www-form-urlencoded", "application/json; charset=utf-8"} {
		t.Run("ct="+ct, func(t *testing.T) {
			p, api := apiPlugin(t)
			p.store = &pjStore{}
			member(api, true)
			pjPublishOK(api)
			w := pjReq(p, http.MethodPost, teamProjects, "u1", ct, `{"identifier":"ABC","name":"A"}`)
			assert.Equal(t, http.StatusCreated, w.Code, w.Body.String())
		})
	}
}

// Identifier/name pass through unchanged (no handler-side normalization); store ErrInvalid → 400 with its message.
func TestEdgeProjectCreatePassThroughAndUnicode(t *testing.T) {
	t.Run("lowercase identifier reaches store, 400 propagated", func(t *testing.T) {
		p, api := apiPlugin(t)
		fs := &pjStore{createErr: fmt.Errorf("%w: identifier must be 2-5 uppercase letters", store.ErrInvalid)}
		p.store = fs
		member(api, true)
		w := pjReq(p, http.MethodPost, teamProjects, "u1", "", `{"identifier":"abc","name":"A"}`)
		assert.Equal(t, 400, w.Code)
		assert.Equal(t, "invalid: identifier must be 2-5 uppercase letters", pjErrBody(t, w))
		assert.Equal(t, 1, fs.calls)
	})
	t.Run("unicode name round-trips", func(t *testing.T) {
		p, api := apiPlugin(t)
		fs := &pjStore{}
		p.store = fs
		member(api, true)
		pjPublishOK(api)
		name := "Projét 日本 \U0001F680"
		body, _ := json.Marshal(map[string]string{"identifier": "UNI", "name": name, "description": "ü<b>&"})
		w := pjReq(p, http.MethodPost, teamProjects, "u1", "", string(body))
		require.Equal(t, 201, w.Code, w.Body.String())
		assert.Equal(t, name, fs.created[0].Name)
		var resp store.Project
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &resp))
		assert.Equal(t, name, resp.Name)
		assert.Equal(t, "ü<b>&", resp.Description)
	})
}

// AC: ErrInvalid/ErrConflict messages reach the client; unknown errors are 500 generic without SQL.
func TestEdgeProjectStoreErrorMapping(t *testing.T) {
	sqlErr := errors.New(`pq: duplicate key value violates "wb_projects_pkey" SELECT * FROM wb_projects`)
	cases := []struct {
		name string
		err  error
		want int
		msg  string
	}{
		{"wrapped invalid", fmt.Errorf("%w: name too long", store.ErrInvalid), 400, "invalid: name too long"},
		{"wrapped conflict", fmt.Errorf("%w: identifier taken", store.ErrConflict), 409, "conflict: identifier taken"},
		{"bare conflict", store.ErrConflict, 409, "conflict"},
		{"not found on create", store.ErrNotFound, 404, "not found"},
		{"sql text", sqlErr, 500, "internal error"},
		{"context canceled", context.Canceled, 500, "internal error"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			p, api := apiPlugin(t)
			p.store = &pjStore{createErr: c.err}
			member(api, true)
			if c.want == 500 {
				api.On("LogError", "workbench: store error", "error", c.err.Error()).Return().Once()
			}
			w := pjReq(p, http.MethodPost, teamProjects, "u1", "", `{"identifier":"ABC","name":"A"}`)
			assert.Equal(t, c.want, w.Code)
			assert.Equal(t, c.msg, pjErrBody(t, w))
			assert.NotContains(t, w.Body.String(), "pq:")
			assert.NotContains(t, w.Body.String(), "SELECT")
		})
	}
}

// LogError carries only the store error, never the request body.
func TestEdgeProjectLogErrorOmitsRequestBody(t *testing.T) {
	p, api := apiPlugin(t)
	p.store = &pjStore{createErr: errors.New("db down")}
	member(api, true)
	var logged []any
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).
		Run(func(args mock.Arguments) { logged = args }).Return().Once()
	w := pjReq(p, http.MethodPost, teamProjects, "u1", "", `{"identifier":"ABC","name":"SECRET-BODY-MARKER"}`)
	require.Equal(t, 500, w.Code)
	require.NotNil(t, logged)
	for _, a := range logged {
		assert.NotContains(t, fmt.Sprint(a), "SECRET-BODY-MARKER")
	}
	assert.Equal(t, []any{"workbench: store error", "error", "db down"}, []any(logged))
}

// AC: 405 JSON before auth for PUT/DELETE/PATCH on every project route; store and API untouched.
func TestEdgeProjectWrongMethods405BeforeAuth(t *testing.T) {
	routes := map[string][]string{
		teamProjects: {http.MethodPut, http.MethodDelete, http.MethodPatch, http.MethodOptions},
		pjPath:       {http.MethodPut, http.MethodDelete, http.MethodPatch, http.MethodPost},
	}
	for path, methods := range routes {
		for _, m := range methods {
			t.Run(m+" "+path, func(t *testing.T) {
				p, _ := apiPlugin(t)
				fs := &pjStore{}
				p.store = fs
				w := pjReq(p, m, path, "", "", `{"identifier":"ABC"}`)
				assert.Equal(t, http.StatusMethodNotAllowed, w.Code)
				assert.Equal(t, "method not allowed", pjErrBody(t, w))
				assert.Zero(t, fs.calls)
			})
		}
	}
}

// AC: 401 without user on every listed method, before the store-nil (503) check.
func TestEdgeProject401BeforeStoreAndPermission(t *testing.T) {
	cases := []struct{ method, path string }{
		{http.MethodGet, teamProjects},
		{http.MethodPost, teamProjects},
		{http.MethodGet, pjPath},
	}
	for _, c := range cases {
		for _, withStore := range []bool{true, false} {
			t.Run(fmt.Sprintf("%s %s store=%v", c.method, c.path, withStore), func(t *testing.T) {
				p, _ := apiPlugin(t)
				fs := &pjStore{}
				if withStore {
					p.store = fs
				}
				w := pjReq(p, c.method, c.path, "   ", "", `{}`)
				assert.Equal(t, http.StatusUnauthorized, w.Code)
				assert.Equal(t, "unauthorized", pjErrBody(t, w))
				assert.Zero(t, fs.calls)
			})
		}
	}
}

// AC: 400 invalid team id on create and list; no permission call, no store call.
func TestEdgeProjectInvalidTeamID(t *testing.T) {
	bad := []string{"x", strings.Repeat("a", 25), strings.Repeat("a", 27), "abcdefghijklmnopqrstuvwxy-"}
	for _, team := range bad {
		for _, m := range []string{http.MethodGet, http.MethodPost} {
			t.Run(m+" "+team, func(t *testing.T) {
				p, _ := apiPlugin(t)
				fs := &pjStore{}
				p.store = fs
				w := pjReq(p, m, "/api/v1/teams/"+team+"/projects", "u1", "", `{"identifier":"ABC"}`)
				assert.Equal(t, http.StatusBadRequest, w.Code)
				assert.Equal(t, "invalid team id", pjErrBody(t, w))
				assert.Zero(t, fs.calls)
			})
		}
	}
}

// AC: 403 for non-members on team routes, with the exact permission args, body {"error"} only, before body decode.
func TestEdgeProjectTeamRoutesForbidden(t *testing.T) {
	for _, m := range []string{http.MethodGet, http.MethodPost} {
		t.Run(m, func(t *testing.T) {
			p, api := apiPlugin(t)
			fs := &pjStore{}
			p.store = fs
			api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(false).Once()
			// invalid JSON: membership is checked before the body is read.
			w := pjReq(p, m, teamProjects, "u1", "", `{`)
			assert.Equal(t, http.StatusForbidden, w.Code)
			assert.Equal(t, "forbidden", pjErrBody(t, w))
			assert.Zero(t, fs.calls)
		})
	}
}

// AC: 503 when the store is nil, on all three routes (user set, valid ids).
func TestEdgeProjectNoStore503AllRoutes(t *testing.T) {
	cases := []struct{ method, path string }{
		{http.MethodGet, teamProjects},
		{http.MethodPost, teamProjects},
		{http.MethodGet, pjPath},
		// store check precedes team-id validation
		{http.MethodGet, "/api/v1/teams/bad/projects"},
	}
	for _, c := range cases {
		t.Run(c.method+" "+c.path, func(t *testing.T) {
			p, _ := apiPlugin(t)
			w := pjReq(p, c.method, c.path, "u1", "", `{"identifier":"ABC"}`)
			assert.Equal(t, http.StatusServiceUnavailable, w.Code)
			assert.Equal(t, "workbench is not ready", pjErrBody(t, w))
		})
	}
}

// AC: list returns 200 with the store's projects for the URL team; [] for nil and for empty.
func TestEdgeProjectList(t *testing.T) {
	t.Run("items", func(t *testing.T) {
		p, api := apiPlugin(t)
		fs := &pjStore{projects: []*store.Project{{ID: "a", TeamID: teamID, Name: "A"}, {ID: "b", TeamID: teamID, Name: "B"}}}
		p.store = fs
		member(api, true)
		w := pjReq(p, http.MethodGet, teamProjects, "u1", "", "")
		require.Equal(t, 200, w.Code)
		var out []store.Project
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &out))
		require.Len(t, out, 2)
		assert.Equal(t, "a", out[0].ID)
		assert.Equal(t, []string{teamID}, fs.listTeams)
	})
	t.Run("empty slice", func(t *testing.T) {
		p, api := apiPlugin(t)
		p.store = &pjStore{projects: []*store.Project{}}
		member(api, true)
		w := pjReq(p, http.MethodGet, teamProjects, "u1", "", "")
		require.Equal(t, 200, w.Code)
		assert.JSONEq(t, `[]`, w.Body.String())
	})
	t.Run("store error 500", func(t *testing.T) {
		p, api := apiPlugin(t)
		p.store = &pjStore{listErr: errors.New("pq: list failed")}
		member(api, true)
		api.On("LogError", "workbench: store error", "error", "pq: list failed").Return().Once()
		w := pjReq(p, http.MethodGet, teamProjects, "u1", "", "")
		assert.Equal(t, 500, w.Code)
		assert.Equal(t, "internal error", pjErrBody(t, w))
	})
}

// AC: GET project returns {project, statuses} and checks membership of the project's own team.
func TestEdgeProjectGetShapeAndTeam(t *testing.T) {
	other := "zyxwvutsrqponmlkjihgfedcba"
	p, api := apiPlugin(t)
	fs := &pjStore{project: &store.Project{ID: projID, TeamID: other, Name: "Alpha"}}
	p.store = fs
	api.On("HasPermissionToTeam", "u1", other, model.PermissionViewTeam).Return(true).Once()
	w := pjReq(p, http.MethodGet, pjPath, "u1", "", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	var out struct {
		Project  store.Project   `json:"project"`
		Statuses []store.Status  `json:"statuses"`
		Extra    json.RawMessage `json:"extra"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &out))
	assert.Equal(t, "Alpha", out.Project.Name)
	require.Len(t, out.Statuses, 1)
	assert.Equal(t, []string{projID}, fs.getIDs)
	var keys map[string]any
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &keys))
	assert.Len(t, keys, 4) // project, statuses, milestones, components (H4.4)
}

// A project in a team the user is not in: 403 with only {"error"}; no project fields leak.
func TestEdgeProjectGetForbiddenNoLeak(t *testing.T) {
	p, api := apiPlugin(t)
	fs := &pjStore{project: &store.Project{ID: projID, TeamID: teamID, Name: "TopSecretName", Identifier: "SEC", Description: "hidden"}}
	p.store = fs
	member(api, false)
	w := pjReq(p, http.MethodGet, pjPath, "u1", "", "")
	assert.Equal(t, 403, w.Code)
	assert.Equal(t, "forbidden", pjErrBody(t, w))
	for _, s := range []string{"TopSecretName", "SEC", "hidden", teamID} {
		assert.NotContains(t, w.Body.String(), s)
	}
	assert.Equal(t, 1, fs.calls, "statuses must not be loaded for a non-member")
}

// Missing / soft-deleted (store returns ErrNotFound) is 404 for anyone; no permission call.
func TestEdgeProjectGetMissingAndSoftDeleted(t *testing.T) {
	for _, name := range []string{"missing", "soft-deleted"} {
		t.Run(name, func(t *testing.T) {
			p, _ := apiPlugin(t) // no HasPermissionToTeam expectation: calling it fails the test
			p.store = &pjStore{getErr: store.ErrNotFound}
			w := pjReq(p, http.MethodGet, pjPath, "u1", "", "")
			assert.Equal(t, 404, w.Code)
			assert.Equal(t, "not found", pjErrBody(t, w))
		})
	}
}

// Malformed project ids are rejected with 400 before the store is queried
// (uppercase 26-char ids pass model.IsValidId's length-only check and reach the store).
func TestEdgeProjectGetMalformedID(t *testing.T) {
	for _, id := range []string{"x", strings.Repeat("a", 27), strings.Repeat("a", 25), "%27%3B--"} {
		t.Run(id, func(t *testing.T) {
			p, _ := apiPlugin(t)
			fs := &pjStore{getErr: store.ErrNotFound}
			p.store = fs
			w := pjReq(p, http.MethodGet, "/api/v1/projects/"+id, "u1", "", "")
			assert.Equal(t, 400, w.Code)
			assert.Equal(t, "invalid project id", pjErrBody(t, w))
			assert.Zero(t, fs.calls)
		})
	}
}

// The GET project route takes only one path segment.
func TestEdgeProjectGetExtraSegmentIs404(t *testing.T) {
	p, _ := apiPlugin(t)
	fs := &pjStore{}
	p.store = fs
	w := pjReq(p, http.MethodGet, pjPath+"/extra", "u1", "", "")
	assert.Equal(t, 404, w.Code)
	assert.Zero(t, fs.calls)
}

// GET project: unknown store errors from GetProject or ListStatuses → 500 generic + LogError.
func TestEdgeProjectGetStoreErrors(t *testing.T) {
	t.Run("get fails", func(t *testing.T) {
		p, api := apiPlugin(t)
		p.store = &pjStore{getErr: errors.New("pq: get sql")}
		api.On("LogError", "workbench: store error", "error", "pq: get sql").Return().Once()
		w := pjReq(p, http.MethodGet, pjPath, "u1", "", "")
		assert.Equal(t, 500, w.Code)
		assert.Equal(t, "internal error", pjErrBody(t, w))
	})
	t.Run("statuses fail", func(t *testing.T) {
		p, api := apiPlugin(t)
		p.store = &pjStore{project: &store.Project{ID: projID, TeamID: teamID}, statErr: errors.New("pq: statuses sql")}
		member(api, true)
		api.On("LogError", "workbench: store error", "error", "pq: statuses sql").Return().Once()
		w := pjReq(p, http.MethodGet, pjPath, "u1", "", "")
		assert.Equal(t, 500, w.Code)
		assert.Equal(t, "internal error", pjErrBody(t, w))
	})
}

// Concurrent creates through one Plugin: every request succeeds, each gets a distinct id,
// and each store call gets its own team/user (no shared handler state).
func TestEdgeProjectConcurrentCreates(t *testing.T) {
	p, api := apiPlugin(t)
	fs := &pjStore{}
	p.store = fs
	const n = 32
	for i := 0; i < n; i++ {
		api.On("HasPermissionToTeam", fmt.Sprintf("u%d", i), teamID, model.PermissionViewTeam).Return(true)
	}
	pjPublishOK(api)
	var wg sync.WaitGroup
	codes := make([]int, n)
	ids := make([]string, n)
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			w := pjReq(p, http.MethodPost, teamProjects, fmt.Sprintf("u%d", i), "",
				fmt.Sprintf(`{"identifier":"ABC","name":"n%d"}`, i))
			codes[i] = w.Code
			var pr store.Project
			_ = json.Unmarshal(w.Body.Bytes(), &pr)
			ids[i] = pr.ID
			if pr.Name != fmt.Sprintf("n%d", i) || pr.CreatedBy != fmt.Sprintf("u%d", i) {
				codes[i] = -1
			}
		}(i)
	}
	wg.Wait()
	seen := map[string]bool{}
	for i := 0; i < n; i++ {
		assert.Equal(t, 201, codes[i], "request %d", i)
		assert.False(t, seen[ids[i]], "duplicate id %q", ids[i])
		seen[ids[i]] = true
	}
	require.Len(t, fs.created, n)
	for _, c := range fs.created {
		assert.Equal(t, teamID, c.TeamID)
	}
	api.AssertNumberOfCalls(t, "PublishWebSocketEvent", n)
}
