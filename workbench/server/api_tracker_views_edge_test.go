package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const tvEdgeText = `../a/<script>\"é😀\n`

// tvEdgeStore holds one template and one view, notes every call with its ids,
// and fails the calls named in errs.
type tvEdgeStore struct {
	view  *store.TrackerView
	calls []string
	errs  map[string]error
	patch *store.IssueTemplatePatch
}

func (s *tvEdgeStore) note(name string, args ...string) error {
	s.calls = append(s.calls, strings.Join(append([]string{name}, args...), " "))
	return s.errs[name]
}

func tvEdgeTemplate() *store.IssueTemplate {
	return &store.IssueTemplate{ID: templateID, ProjectID: projID, Name: "n", Title: "t", Description: "d", Priority: 3, LabelIDs: []string{"l"}, CreatedBy: "u", CreateAt: 1, UpdateAt: 2}
}

const tvEdgeTemplateJSON = `{"id":"` + templateID + `","project_id":"` + projID + `","name":"n","title":"t","description":"d","priority":3,"label_ids":["l"],"created_by":"u","create_at":1,"update_at":2}`

func (s *tvEdgeStore) ListIssueTemplates(_ context.Context, projectID string) ([]*store.IssueTemplate, error) {
	return []*store.IssueTemplate{tvEdgeTemplate()}, s.note("templates", projectID)
}

func (s *tvEdgeStore) GetIssueTemplate(_ context.Context, id string) (*store.IssueTemplate, error) {
	return tvEdgeTemplate(), s.note("get template", id)
}

func (s *tvEdgeStore) CreateIssueTemplate(_ context.Context, v *store.IssueTemplate) error {
	err := s.note("add template", v.ProjectID, v.CreatedBy, fmt.Sprint(len(v.LabelIDs)))
	*v = *tvEdgeTemplate()
	return err
}

func (s *tvEdgeStore) PatchIssueTemplate(_ context.Context, id string, p store.IssueTemplatePatch) (*store.IssueTemplate, error) {
	s.patch = &p
	return tvEdgeTemplate(), s.note("patch template", id)
}

func (s *tvEdgeStore) DeleteIssueTemplate(_ context.Context, id string) error {
	return s.note("delete template", id)
}

func (s *tvEdgeStore) ListTrackerViews(_ context.Context, projectID, userID string) ([]*store.TrackerView, error) {
	return []*store.TrackerView{s.view}, s.note("views", projectID, userID)
}

func (s *tvEdgeStore) GetTrackerView(_ context.Context, id, userID string) (*store.TrackerView, error) {
	if err := s.note("get view", id, userID); err != nil {
		return nil, err
	}
	if s.view.UserID != userID && !s.view.Shared {
		return nil, store.ErrNotFound
	}
	return s.view, nil
}

func (s *tvEdgeStore) CreateTrackerView(_ context.Context, v *store.TrackerView) error {
	err := s.note("add view", v.ProjectID, v.UserID, v.View)
	v.ID = viewID
	return err
}

func (s *tvEdgeStore) DeleteTrackerView(_ context.Context, id string) error {
	return s.note("delete view", id)
}

// wrote reports the calls that change something.
func (s *tvEdgeStore) wrote() []string {
	out := []string{}
	for _, c := range s.calls {
		if !strings.HasPrefix(c, "get ") && !strings.HasPrefix(c, "templates ") && !strings.HasPrefix(c, "views ") {
			out = append(out, c)
		}
	}
	return out
}

// tvEdgeSetup has a view by "owner". A mate is in the team, an admin manages it,
// "far admin" manages another team only, "left" was in the team and still holds
// a role that may manage it, "owner left" is an owner no longer in the team.
func tvEdgeSetup(t *testing.T) (*Plugin, *tvEdgeStore) {
	p, api := apiPlugin(t)
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	for user, rights := range map[string][2]bool{ // view, manage
		"owner": {true, false}, "mate": {true, false}, "admin": {true, true},
		"far admin": {false, false}, "left": {false, true},
	} {
		api.On("HasPermissionToTeam", user, teamID, model.PermissionViewTeam).Return(rights[0]).Maybe()
		api.On("HasPermissionToTeam", user, teamID, model.PermissionManageTeam).Return(rights[1]).Maybe()
	}
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	s := &tvEdgeStore{errs: map[string]error{}, view: &store.TrackerView{ID: viewID, ProjectID: projID, UserID: "owner", Name: "v", Query: "a=1&b", View: "table", Shared: true, CreateAt: 4}}
	p.trackerViews = s
	return p, s
}

type tvEdgeRoute struct{ method, path, body string }

func tvEdgeRoutes() []tvEdgeRoute {
	return []tvEdgeRoute{
		{"GET", tmplList, ""}, {"POST", tmplList, `{"name":"x"}`}, {"PATCH", tmplPath, `{"name":"x"}`}, {"DELETE", tmplPath, ""},
		{"GET", viewList, ""}, {"POST", viewList, `{"name":"x","view":"list"}`}, {"DELETE", viewPath, ""},
	}
}

func TestTrackerViewEdgeRights(t *testing.T) {
	ok := map[string]int{"GET": 200, "POST": 201, "PATCH": 200, "DELETE": 204}
	for _, r := range tvEdgeRoutes() {
		for user, member := range map[string]bool{"owner": true, "mate": true, "admin": true, "far admin": false, "left": false} {
			p, s := tvEdgeSetup(t)
			want := 403
			if member && (r.path != viewPath || user != "mate") {
				want = ok[r.method]
			}
			w := projReq(p, r.method, r.path, user, r.body)
			assert.Equal(t, want, w.Code, "%v %s", r, user)
			assert.Equal(t, want < 300 && r.method != "GET", len(s.wrote()) == 1, "%v %s %v", r, user, s.calls)
			if want == 204 {
				assert.Empty(t, w.Body.String())
			}
		}
		p, s := tvEdgeSetup(t)
		assert.Equal(t, 401, projReq(p, r.method, r.path, "", r.body).Code, r)
		assert.Empty(t, s.calls, r)
	}
}

// A private view answers 404 to everybody but its owner; who left the team has
// lost the own one too.
func TestTrackerViewEdgePrivateView(t *testing.T) {
	for user, want := range map[string]int{"owner": 204, "mate": 404, "admin": 404, "far admin": 404, "left": 404} {
		p, s := tvEdgeSetup(t)
		s.view.Shared = false
		w := projReq(p, "DELETE", viewPath, user, "")
		assert.Equal(t, want, w.Code, user)
		if want == 404 {
			assert.JSONEq(t, `{"error":"not found"}`, w.Body.String())
			assert.Empty(t, s.wrote())
		}
	}
	p, s := tvEdgeSetup(t)
	s.view.UserID, s.view.Shared = "left", false
	assert.Equal(t, 403, projReq(p, "DELETE", viewPath, "left", "").Code)
	assert.Empty(t, s.wrote())
}

func TestTrackerViewEdgeIDsAndMethods(t *testing.T) {
	bad := []string{"bad", strings.Repeat("a", 25), strings.Repeat("a", 27), strings.Repeat("a", 25) + "'", strings.Repeat("a", 25) + "%00"}
	for _, r := range tvEdgeRoutes() {
		for _, id := range bad {
			p, s := tvEdgeSetup(t)
			path := strings.NewReplacer(projID, id, templateID, id, viewID, id).Replace(r.path)
			w := projReq(p, r.method, path, "owner", r.body)
			assert.Equal(t, 400, w.Code, "%s %s", r.method, path)
			assert.Empty(t, s.calls, path)
		}
		// The project is gone: nothing of it can be read or changed.
		p, s := tvEdgeSetup(t)
		p.store = &fakeStore{getErr: store.ErrNotFound}
		assert.Equal(t, 404, projReq(p, r.method, r.path, "owner", r.body).Code, r)
		assert.Empty(t, s.wrote(), r)
	}
	for path, allowed := range map[string]string{tmplList: "GET POST", tmplPath: "PATCH DELETE", viewList: "GET POST", viewPath: "DELETE"} {
		for _, m := range []string{"GET", "POST", "PUT", "PATCH", "DELETE"} {
			if strings.Contains(allowed, m) {
				continue
			}
			p, s := tvEdgeSetup(t)
			assert.Equal(t, 405, projReq(p, m, path, "owner", `{}`).Code, "%s %s", m, path)
			assert.Empty(t, s.calls)
		}
	}
}

func TestTrackerViewEdgeBodies(t *testing.T) {
	for _, r := range tvEdgeRoutes() {
		if r.body == "" {
			continue
		}
		for _, body := range []string{"", "{", "[]", `"x"`, `{"name":1}`, `{"name":"x"} {}`, `{"name":"x","id":"a"}`, `{"name":"x","create_at":1}`,
			`{"name":"x","project_id":"p"}`, `{"name":"x","sprint_id":""}`} {
			p, s := tvEdgeSetup(t)
			assert.Equal(t, 400, projReq(p, r.method, r.path, "mate", body).Code, "%v %s", r, body)
			assert.Empty(t, s.wrote(), body)
		}
		// 64 KB is the limit of a body.
		field := map[bool]string{true: "query", false: "description"}[r.path == viewList]
		for size, want := range map[int]int{64 << 10: 0, 64<<10 + 1: 413} {
			p, s := tvEdgeSetup(t)
			head := `{"` + field + `":"`
			w := projReq(p, r.method, r.path, "mate", head+strings.Repeat("x", size-len(head)-2)+`"}`)
			if want == 413 {
				assert.Equal(t, 413, w.Code, r)
				assert.Empty(t, s.wrote())
			} else {
				assert.Less(t, w.Code, 300, r)
				assert.Len(t, s.wrote(), 1)
			}
		}
	}
	// Fields of the other resource are unknown here.
	p, s := tvEdgeSetup(t)
	assert.Equal(t, 400, projReq(p, "POST", tmplList, "mate", `{"name":"x","status_id":"s"}`).Code)
	assert.Equal(t, 400, projReq(p, "POST", viewList, "mate", `{"name":"x","shared":"yes"}`).Code)
	assert.Empty(t, s.wrote())
}

// The exact answers, and what of the request reaches the store.
func TestTrackerViewEdgeShapes(t *testing.T) {
	view := `{"id":"` + viewID + `","project_id":"` + projID + `","user_id":"owner","name":"v","query":"a=1&b","view":"table","shared":true,"create_at":4}`
	for k, c := range []struct {
		r    tvEdgeRoute
		want string
		call string
	}{
		{tvEdgeRoute{"GET", tmplList, ""}, "[" + tvEdgeTemplateJSON + "]", "templates " + projID},
		{tvEdgeRoute{"POST", tmplList, `{"name":"x","label_ids":["a","b"]}`}, tvEdgeTemplateJSON, "add template " + projID + " mate 2"},
		{tvEdgeRoute{"PATCH", tmplPath, `{}`}, tvEdgeTemplateJSON, "patch template " + templateID},
		{tvEdgeRoute{"DELETE", tmplPath, ""}, "", "delete template " + templateID},
		{tvEdgeRoute{"GET", viewList, ""}, "[" + view + "]", "views " + projID + " mate"},
	} {
		p, s := tvEdgeSetup(t)
		w := projReq(p, c.r.method, c.r.path, "mate", c.r.body)
		require.Less(t, w.Code, 300, k)
		if c.want == "" {
			assert.Empty(t, w.Body.String())
		} else {
			assert.JSONEq(t, c.want, w.Body.String(), k)
		}
		assert.Equal(t, c.call, s.calls[len(s.calls)-1], k)
	}

	// Private unless asked otherwise, and always of the one who asks.
	for extra, shared := range map[string]bool{"": false, `,"shared":false`: false, `,"shared":true`: true} {
		p, s := tvEdgeSetup(t)
		w := projReq(p, "POST", viewList, "mate", `{"name":"`+tvEdgeText+`","query":" q&x ","view":"list"`+extra+`}`)
		require.Equal(t, 201, w.Code)
		var v store.TrackerView
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &v))
		assert.Equal(t, store.TrackerView{ID: viewID, ProjectID: projID, UserID: "mate", Name: "../a/<script>\"é😀\n", Query: " q&x ", View: "list", Shared: shared}, v)
		assert.Equal(t, []string{"add view " + projID + " mate list"}, s.calls)
	}
}

// A field left out or null stays; an empty one is sent on.
func TestIssueTemplateEdgePatchFields(t *testing.T) {
	empty, zero, none := "", 0, []string{}
	for body, want := range map[string]store.IssueTemplatePatch{
		`{}`: {},
		`{"name":null,"title":null,"description":null,"priority":null,"label_ids":null}`: {},
		`{"name":"","title":"","description":"","priority":0,"label_ids":[]}`:            {Name: &empty, Title: &empty, Description: &empty, Priority: &zero, LabelIDs: &none},
	} {
		p, s := tvEdgeSetup(t)
		require.Equal(t, 200, projReq(p, "PATCH", tmplPath, "mate", body).Code, body)
		assert.Equal(t, &want, s.patch, body)
	}
}

func TestTrackerViewEdgeStoreErrors(t *testing.T) {
	calls := map[string][]string{
		"GET " + tmplList: {"templates"}, "POST " + tmplList: {"add template"}, "PATCH " + tmplPath: {"get template", "patch template"},
		"DELETE " + tmplPath: {"get template", "delete template"}, "GET " + viewList: {"views"}, "POST " + viewList: {"add view"},
		"DELETE " + viewPath: {"get view", "delete view"},
	}
	for _, r := range tvEdgeRoutes() {
		names := calls[r.method+" "+r.path]
		for k, name := range names {
			for _, c := range []struct {
				err  error
				want int
				text string
			}{
				{fmt.Errorf("%w: name must be 1-64 characters", store.ErrInvalid), 400, "name must be 1-64 characters"},
				{fmt.Errorf("%w: a project has at most 50 templates", store.ErrConflict), 409, "at most 50"},
				{store.ErrRetry, 409, "retry"},
				{store.ErrNotFound, 404, "not found"},
				{errors.New("pq: secret detail"), 500, "internal error"},
			} {
				p, s := tvEdgeSetup(t)
				s.errs[name] = c.err
				w := projReq(p, r.method, r.path, "owner", r.body)
				assert.Equal(t, c.want, w.Code, "%v %s %v", r, name, c.err)
				assert.Contains(t, w.Body.String(), c.text)
				assert.NotContains(t, w.Body.String(), "secret")
				if k == 0 && len(names) > 1 {
					assert.Empty(t, s.wrote(), r)
				}
			}
		}
	}
}
