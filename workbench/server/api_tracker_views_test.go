package main

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	templateID = "templatetemplatetemplate01"
	viewID     = "viewviewviewviewviewview01"
)

var (
	tmplList = "/api/v1/projects/" + projID + "/issue-templates"
	tmplPath = "/api/v1/issue_templates/" + templateID
	viewList = "/api/v1/projects/" + projID + "/views"
	viewPath = "/api/v1/tracker_views/" + viewID
)

type fakeTrackerViews struct {
	view    *store.TrackerView
	created any
	patch   store.IssueTemplatePatch
	writes  int
}

func (f *fakeTrackerViews) ListIssueTemplates(context.Context, string) ([]*store.IssueTemplate, error) {
	return []*store.IssueTemplate{}, nil
}
func (f *fakeTrackerViews) GetIssueTemplate(context.Context, string) (*store.IssueTemplate, error) {
	return &store.IssueTemplate{ID: templateID, ProjectID: projID}, nil
}
func (f *fakeTrackerViews) CreateIssueTemplate(_ context.Context, t *store.IssueTemplate) error {
	f.writes++
	f.created = t
	return nil
}
func (f *fakeTrackerViews) PatchIssueTemplate(_ context.Context, _ string, p store.IssueTemplatePatch) (*store.IssueTemplate, error) {
	f.writes++
	f.patch = p
	return &store.IssueTemplate{ID: templateID}, nil
}
func (f *fakeTrackerViews) DeleteIssueTemplate(context.Context, string) error {
	f.writes++
	return nil
}
func (f *fakeTrackerViews) ListTrackerViews(context.Context, string, string) ([]*store.TrackerView, error) {
	return []*store.TrackerView{}, nil
}

// GetTrackerView hides someone else's private view, as the store does.
func (f *fakeTrackerViews) GetTrackerView(_ context.Context, _, userID string) (*store.TrackerView, error) {
	if f.view.UserID != userID && !f.view.Shared {
		return nil, store.ErrNotFound
	}
	return f.view, nil
}
func (f *fakeTrackerViews) CreateTrackerView(_ context.Context, v *store.TrackerView) error {
	f.writes++
	f.created = v
	return nil
}
func (f *fakeTrackerViews) DeleteTrackerView(context.Context, string) error {
	f.writes++
	return nil
}

// tvPlugin lets both u1 and u2 be asked for their team membership or not at all.
func tvPlugin(t *testing.T, isMember bool) (*Plugin, *fakeTrackerViews, icAPI) {
	p, api := apiPlugin(t)
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	for _, u := range []string{"u1", "u2"} {
		api.On("HasPermissionToTeam", u, teamID, model.PermissionViewTeam).Return(isMember).Maybe()
	}
	fv := &fakeTrackerViews{view: &store.TrackerView{ID: viewID, ProjectID: projID, UserID: "u1"}}
	p.trackerViews = fv
	return p, fv, api
}

func TestIssueTemplateRoutes(t *testing.T) {
	p, fv, _ := tvPlugin(t, true)

	w := projReq(p, "GET", tmplList, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.JSONEq(t, `[]`, w.Body.String())

	w = projReq(p, "POST", tmplList, "u1", `{"name":"Bug","title":"T","description":"D","priority":2,"label_ids":["l"]}`)
	require.Equal(t, 201, w.Code, w.Body.String())
	assert.Equal(t, &store.IssueTemplate{ProjectID: projID, Name: "Bug", Title: "T", Description: "D", Priority: 2,
		LabelIDs: []string{"l"}, CreatedBy: "u1"}, fv.created)

	w = projReq(p, "PATCH", tmplPath, "u1", `{"name":"New"}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	name := "New"
	assert.Equal(t, store.IssueTemplatePatch{Name: &name}, fv.patch)

	assert.Equal(t, 204, projReq(p, "DELETE", tmplPath, "u1", "").Code)
	assert.Equal(t, 3, fv.writes)

	for _, body := range []string{`{"name":"x","created_by":"u2"}`, `{"name":"x","project_id":"p"}`} {
		assert.Equal(t, 400, projReq(p, "POST", tmplList, "u1", body).Code, body)
		assert.Equal(t, 400, projReq(p, "PATCH", tmplPath, "u1", body).Code, body)
	}
	assert.Equal(t, 400, projReq(p, "PATCH", tmplPath, "u1", `null`).Code)
	assert.Equal(t, 3, fv.writes)
}

func TestTrackerViewListAndCreate(t *testing.T) {
	p, fv, _ := tvPlugin(t, true)

	w := projReq(p, "GET", viewList, "u1", "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.JSONEq(t, `[]`, w.Body.String())

	w = projReq(p, "POST", viewList, "u1", `{"name":"Mine","query":"q=a","view":"board","shared":true}`)
	require.Equal(t, 201, w.Code, w.Body.String())
	assert.Equal(t, &store.TrackerView{ProjectID: projID, UserID: "u1", Name: "Mine", Query: "q=a", View: "board", Shared: true}, fv.created)

	assert.Equal(t, 400, projReq(p, "POST", viewList, "u1", `{"name":"x","view":"list","user_id":"u2"}`).Code)
	assert.Equal(t, 1, fv.writes)
}

func TestTrackerViewDeleteRights(t *testing.T) {
	for _, c := range []struct {
		name                  string
		member, shared, admin bool
		user                  string
		code                  int
	}{
		{"owner of a private view", true, false, false, "u1", 204},
		{"owner of a shared view", true, true, false, "u1", 204},
		{"admin, shared view", true, true, true, "u2", 204},
		{"member, shared view", true, true, false, "u2", 403},
		{"admin, private view", true, false, true, "u2", 404},
		{"member, private view", true, false, false, "u2", 404},
		{"owner who left the team", false, false, false, "u1", 403},
	} {
		t.Run(c.name, func(t *testing.T) {
			p, fv, _ := tvPlugin(t, c.member)
			fv.view.Shared = c.shared
			p.API.(*plugintest.API).On("HasPermissionToTeam", c.user, teamID, model.PermissionManageTeam).Return(c.admin).Maybe()
			w := projReq(p, "DELETE", viewPath, c.user, "")
			assert.Equal(t, c.code, w.Code, w.Body.String())
			assert.Equal(t, c.code == 204, fv.writes == 1)
		})
	}
}

func TestTrackerViewAccessRefusals(t *testing.T) {
	for _, r := range []struct{ method, path string }{
		{"GET", tmplList}, {"POST", tmplList}, {"PATCH", tmplPath}, {"DELETE", tmplPath},
		{"GET", viewList}, {"POST", viewList}, {"DELETE", viewPath},
	} {
		p, fv, _ := tvPlugin(t, false)
		assert.Equal(t, 403, projReq(p, r.method, r.path, "u1", `{}`).Code, r)
		assert.Zero(t, fv.writes, r)

		p.trackerViews = nil
		assert.Equal(t, 503, projReq(p, r.method, r.path, "u1", `{}`).Code, r)
	}
}
