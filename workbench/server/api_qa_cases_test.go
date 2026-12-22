package main

import (
	"context"
	"errors"
	"net/http"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

var (
	qaSuiteID = model.NewId()
	qaCaseID  = model.NewId()
)

type fakeQA struct {
	fakeQARuns
	getErr  error
	err     error
	writes  []string
	suite   *store.TestSuite
	created *store.TestCase
	patched *store.TestCasePatch
}

func (f *fakeQA) ListTests(context.Context, string) ([]*store.TestSuite, []*store.TestCase, bool, error) {
	return []*store.TestSuite{}, []*store.TestCase{}, true, f.err
}

func (f *fakeQA) CreateTestSuite(_ context.Context, t *store.TestSuite) error {
	f.writes, f.suite = append(f.writes, "create suite"), t
	return f.err
}

func (f *fakeQA) GetTestSuite(_ context.Context, id string) (*store.TestSuite, error) {
	if f.getErr != nil || id != qaSuiteID {
		return nil, errors.Join(f.getErr, store.ErrNotFound)
	}
	return &store.TestSuite{ID: id, ProjectID: projID}, nil
}

func (f *fakeQA) RenameTestSuite(_ context.Context, id, name string) (*store.TestSuite, error) {
	f.writes = append(f.writes, "rename suite "+id)
	return &store.TestSuite{ID: id, ProjectID: projID, Name: name}, f.err
}

func (f *fakeQA) DeleteTestSuite(_ context.Context, id string) error {
	f.writes = append(f.writes, "delete suite "+id)
	return f.err
}

func (f *fakeQA) CreateTestCase(_ context.Context, c *store.TestCase) error {
	f.writes, f.created = append(f.writes, "create case"), c
	return f.err
}

func (f *fakeQA) GetTestCase(_ context.Context, id string) (*store.TestCase, error) {
	if f.getErr != nil || id != qaCaseID {
		return nil, errors.Join(f.getErr, store.ErrNotFound)
	}
	return &store.TestCase{ID: id, SuiteID: qaSuiteID, ProjectID: projID}, nil
}

func (f *fakeQA) PatchTestCase(_ context.Context, id string, p store.TestCasePatch) (*store.TestCase, error) {
	f.writes, f.patched = append(f.writes, "patch case "+id), &p
	return &store.TestCase{ID: id, ProjectID: projID}, f.err
}

func (f *fakeQA) DeleteTestCase(_ context.Context, id string) error {
	f.writes = append(f.writes, "delete case "+id)
	return f.err
}

func qaTestPlugin(t *testing.T) (*Plugin, *fakeQA, *fakeStore) {
	t.Helper()
	p, api := apiPlugin(t)
	fq := &fakeQA{}
	fs := &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	p.qa, p.store = fq, fs
	api.On("HasPermissionToTeam", toMe, teamID, model.PermissionViewTeam).Return(true).Maybe()
	api.On("HasPermissionToTeam", tmGone, teamID, model.PermissionViewTeam).Return(false).Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	return p, fq, fs
}

type qaRoute struct {
	method, path, body string
	want               int
}

func qaRoutes(suiteID, caseID string) []qaRoute {
	return []qaRoute{
		{http.MethodGet, "/api/v1/projects/" + projID + "/tests", "", 200},
		{http.MethodPost, "/api/v1/projects/" + projID + "/test-suites", `{"name":"S"}`, 201},
		{http.MethodPatch, "/api/v1/test-suites/" + suiteID, `{"name":"S2"}`, 200},
		{http.MethodDelete, "/api/v1/test-suites/" + suiteID, "", 204},
		{http.MethodPost, "/api/v1/test-suites/" + suiteID + "/cases", `{"title":"T","steps":"a"}`, 201},
		{http.MethodPatch, "/api/v1/test-cases/" + caseID, `{"title":"T2"}`, 200},
		{http.MethodDelete, "/api/v1/test-cases/" + caseID, "", 204},
	}
}

func TestQAHappyPaths(t *testing.T) {
	for _, c := range qaRoutes(qaSuiteID, qaCaseID) {
		t.Run(c.method+" "+c.path, func(t *testing.T) {
			p, _, _ := qaTestPlugin(t)
			w := projReq(p, c.method, c.path, toMe, c.body)
			assert.Equal(t, c.want, w.Code, w.Body.String())
		})
	}
}

func TestQAListBody(t *testing.T) {
	p, _, _ := qaTestPlugin(t)
	w := projReq(p, http.MethodGet, "/api/v1/projects/"+projID+"/tests", toMe, "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.JSONEq(t, `{"suites":[],"cases":[],"truncated":true}`, w.Body.String())
}

func TestQAStoreArguments(t *testing.T) {
	p, fq, _ := qaTestPlugin(t)
	routes := qaRoutes(qaSuiteID, qaCaseID)
	for _, c := range routes[1:] {
		projReq(p, c.method, c.path, toMe, c.body)
	}
	assert.Equal(t, []string{"create suite", "rename suite " + qaSuiteID, "delete suite " + qaSuiteID,
		"create case", "patch case " + qaCaseID, "delete case " + qaCaseID}, fq.writes)
	assert.Equal(t, &store.TestSuite{ProjectID: projID, Name: "S"}, fq.suite)
	assert.Equal(t, &store.TestCase{SuiteID: qaSuiteID, Title: "T", Steps: "a", CreatedBy: toMe}, fq.created)
	title := "T2"
	assert.Equal(t, &store.TestCasePatch{Title: &title}, fq.patched)
}

func TestQANotReady(t *testing.T) {
	for _, c := range qaRoutes(qaSuiteID, qaCaseID) {
		p, _, _ := qaTestPlugin(t)
		p.qa = nil
		assert.Equal(t, 503, projReq(p, c.method, c.path, toMe, c.body).Code, c.method+" "+c.path)
	}
}

func TestQANonMember(t *testing.T) {
	for _, c := range qaRoutes(qaSuiteID, qaCaseID) {
		p, fq, _ := qaTestPlugin(t)
		assert.Equal(t, 403, projReq(p, c.method, c.path, tmGone, c.body).Code, c.method+" "+c.path)
		assert.Empty(t, fq.writes)
	}
}

func TestQADeletedProject(t *testing.T) {
	for _, c := range qaRoutes(qaSuiteID, qaCaseID) {
		p, fq, fs := qaTestPlugin(t)
		fs.project, fs.getErr = nil, store.ErrNotFound
		assert.Equal(t, 404, projReq(p, c.method, c.path, toMe, c.body).Code, c.method+" "+c.path)
		assert.Empty(t, fq.writes)
	}
}

func TestQAMissingEntity(t *testing.T) {
	// The first two routes address a project, not a suite or case.
	for _, c := range qaRoutes(model.NewId(), model.NewId())[2:] {
		p, fq, _ := qaTestPlugin(t)
		assert.Equal(t, 404, projReq(p, c.method, c.path, toMe, c.body).Code, c.method+" "+c.path)
		assert.Empty(t, fq.writes)
	}
}

func TestQABadID(t *testing.T) {
	for _, c := range qaRoutes("bad", "bad")[2:] {
		p, _, _ := qaTestPlugin(t)
		assert.Equal(t, 400, projReq(p, c.method, c.path, toMe, c.body).Code, c.method+" "+c.path)
	}
	p, _, _ := qaTestPlugin(t)
	assert.Equal(t, 400, projReq(p, http.MethodGet, "/api/v1/projects/bad/tests", toMe, "").Code)
	assert.Equal(t, 400, projReq(p, http.MethodPost, "/api/v1/projects/bad/test-suites", toMe, `{"name":"S"}`).Code)
}

func TestQAStrictBodies(t *testing.T) {
	for _, c := range qaRoutes(qaSuiteID, qaCaseID) {
		if c.body == "" {
			continue
		}
		for _, body := range []string{`{"created_by":"x"}`, `{`, `{}{}`} {
			p, fq, _ := qaTestPlugin(t)
			assert.Equal(t, 400, projReq(p, c.method, c.path, toMe, body).Code, c.method+" "+c.path+" "+body)
			assert.Empty(t, fq.writes)
		}
	}
}

func TestQAStoreErrors(t *testing.T) {
	cases := []struct {
		err  error
		want int
	}{{store.ErrInvalid, 400}, {store.ErrNotFound, 404}, {errors.New("pq: secret"), 500}}
	for _, c := range cases {
		for _, r := range qaRoutes(qaSuiteID, qaCaseID) {
			p, fq, _ := qaTestPlugin(t)
			fq.err = c.err
			w := projReq(p, r.method, r.path, toMe, r.body)
			assert.Equal(t, c.want, w.Code, r.method+" "+r.path)
			assert.NotContains(t, w.Body.String(), "secret")
		}
	}
}
