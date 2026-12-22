package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin/plugintest"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

var (
	qaEdgeOtherProj = model.NewId()
	qaEdgeOtherTeam = model.NewId()
)

// qaEdgeSpy wraps fakeQA, records every store call and can make the loaded
// suite, case, run or result belong to another project, be missing (nil, nil)
// or fail.
type qaEdgeSpy struct {
	inner   qaStore
	calls   []string
	project string
	nilGet  bool
	getErr  error
}

func (s *qaEdgeSpy) writes() []string {
	var out []string
	for _, c := range s.calls {
		for _, pre := range []string{"Create", "Rename", "Delete", "Patch"} {
			if strings.HasPrefix(c, pre) {
				out = append(out, c)
			}
		}
	}
	return out
}

// get records a read and reports whether the read short-circuits.
func (s *qaEdgeSpy) get(name string) (bool, error) {
	s.calls = append(s.calls, name)
	if s.getErr != nil {
		return true, s.getErr
	}
	return s.nilGet, nil
}

func (s *qaEdgeSpy) ListTests(ctx context.Context, id string) ([]*store.TestSuite, []*store.TestCase, bool, error) {
	s.calls = append(s.calls, "ListTests")
	return s.inner.ListTests(ctx, id)
}

func (s *qaEdgeSpy) CreateTestSuite(ctx context.Context, t *store.TestSuite) error {
	s.calls = append(s.calls, "CreateTestSuite")
	return s.inner.CreateTestSuite(ctx, t)
}

func (s *qaEdgeSpy) GetTestSuite(ctx context.Context, id string) (*store.TestSuite, error) {
	if stop, err := s.get("GetTestSuite"); stop {
		return nil, err
	}
	t, err := s.inner.GetTestSuite(ctx, id)
	if t != nil && s.project != "" {
		t.ProjectID = s.project
	}
	return t, err
}

func (s *qaEdgeSpy) RenameTestSuite(ctx context.Context, id, name string) (*store.TestSuite, error) {
	s.calls = append(s.calls, "RenameTestSuite")
	return s.inner.RenameTestSuite(ctx, id, name)
}

func (s *qaEdgeSpy) DeleteTestSuite(ctx context.Context, id string) error {
	s.calls = append(s.calls, "DeleteTestSuite")
	return s.inner.DeleteTestSuite(ctx, id)
}

func (s *qaEdgeSpy) CreateTestCase(ctx context.Context, c *store.TestCase) error {
	s.calls = append(s.calls, "CreateTestCase")
	return s.inner.CreateTestCase(ctx, c)
}

func (s *qaEdgeSpy) GetTestCase(ctx context.Context, id string) (*store.TestCase, error) {
	if stop, err := s.get("GetTestCase"); stop {
		return nil, err
	}
	c, err := s.inner.GetTestCase(ctx, id)
	if c != nil && s.project != "" {
		c.ProjectID = s.project
	}
	return c, err
}

func (s *qaEdgeSpy) PatchTestCase(ctx context.Context, id string, p store.TestCasePatch) (*store.TestCase, error) {
	s.calls = append(s.calls, "PatchTestCase")
	return s.inner.PatchTestCase(ctx, id, p)
}

func (s *qaEdgeSpy) DeleteTestCase(ctx context.Context, id string) error {
	s.calls = append(s.calls, "DeleteTestCase")
	return s.inner.DeleteTestCase(ctx, id)
}

func (s *qaEdgeSpy) CreateTestRun(ctx context.Context, run *store.TestRun, suiteIDs []string) (*store.TestRunSummary, error) {
	s.calls = append(s.calls, "CreateTestRun")
	return s.inner.CreateTestRun(ctx, run, suiteIDs)
}

func (s *qaEdgeSpy) ListTestRuns(ctx context.Context, id string) ([]*store.TestRunSummary, error) {
	s.calls = append(s.calls, "ListTestRuns")
	return s.inner.ListTestRuns(ctx, id)
}

func (s *qaEdgeSpy) GetTestRun(ctx context.Context, id string) (*store.TestRunSummary, []*store.TestResult, error) {
	if stop, err := s.get("GetTestRun"); stop {
		return nil, nil, err
	}
	run, results, err := s.inner.GetTestRun(ctx, id)
	if run != nil && s.project != "" {
		run.ProjectID = s.project
	}
	return run, results, err
}

func (s *qaEdgeSpy) DeleteTestRun(ctx context.Context, id string) error {
	s.calls = append(s.calls, "DeleteTestRun")
	return s.inner.DeleteTestRun(ctx, id)
}

func (s *qaEdgeSpy) GetTestResult(ctx context.Context, id string) (*store.TestResult, error) {
	if stop, err := s.get("GetTestResult"); stop {
		return nil, err
	}
	res, err := s.inner.GetTestResult(ctx, id)
	if res != nil && s.project != "" {
		res.ProjectID = s.project
	}
	return res, err
}

func (s *qaEdgeSpy) PatchTestResult(ctx context.Context, id string, p store.TestResultPatch, userID string) (*store.TestResult, error) {
	s.calls = append(s.calls, "PatchTestResult")
	return s.inner.PatchTestResult(ctx, id, p, userID)
}

// qaEdgeProjects is a projectStore that records the project ids asked for.
type qaEdgeProjects struct {
	ids        []string
	projects   map[string]*store.Project
	nilMissing bool
}

func (f *qaEdgeProjects) CreateProject(context.Context, *store.Project) error { return nil }
func (f *qaEdgeProjects) GetProject(_ context.Context, id string) (*store.Project, error) {
	f.ids = append(f.ids, id)
	if p, ok := f.projects[id]; ok {
		return p, nil
	}
	if f.nilMissing {
		return nil, nil
	}
	return nil, store.ErrNotFound
}
func (f *qaEdgeProjects) ListProjectsByTeam(context.Context, string) ([]*store.Project, error) {
	return nil, nil
}
func (f *qaEdgeProjects) ListStatuses(context.Context, string) ([]*store.Status, error) {
	return nil, nil
}

// qaEdgeActivity counts AddActivity calls; QA handlers must make none.
type qaEdgeActivity struct{ n int }

func (a *qaEdgeActivity) AddActivity(context.Context, *store.Activity, []string) ([]*store.InboxItem, error) {
	a.n++
	return nil, nil
}

type qaEdgeEnv struct {
	p        *Plugin
	api      *plugintest.API
	fq       *fakeQA
	spy      *qaEdgeSpy
	projects *qaEdgeProjects
	act      *qaEdgeActivity
}

func qaEdgePlugin(t *testing.T) *qaEdgeEnv {
	t.Helper()
	p, api := apiPlugin(t)
	fq := &fakeQA{}
	e := &qaEdgeEnv{p: p, api: api, fq: fq, spy: &qaEdgeSpy{inner: fq}, act: &qaEdgeActivity{}}
	e.projects = &qaEdgeProjects{projects: map[string]*store.Project{
		projID:          {ID: projID, TeamID: teamID},
		qaEdgeOtherProj: {ID: qaEdgeOtherProj, TeamID: qaEdgeOtherTeam},
	}}
	p.qa, p.store, p.activity = e.spy, e.projects, e.act
	api.On("HasPermissionToTeam", toMe, teamID, model.PermissionViewTeam).Return(true).Maybe()
	api.On("HasPermissionToTeam", tmGone, teamID, model.PermissionViewTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", toMe, qaEdgeOtherTeam, model.PermissionViewTeam).Return(false).Maybe()
	api.On("LogError", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	api.On("PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything).Return().Maybe()
	return e
}

// qaEdgeRoutes is all twelve QA routes with valid bodies.
func qaEdgeRoutes(suiteID, caseID, runID, resultID string) []qaRoute {
	return append(qaRoutes(suiteID, caseID), qaRunRoutes(runID, resultID)...)
}

func qaEdgeIsChild(path string) bool {
	return !strings.HasPrefix(path, "/api/v1/projects/")
}

func qaEdgeName(c qaRoute) string { return c.method + " " + c.path }

func TestQAEdgeAPITwelveRoutes(t *testing.T) {
	routes := qaEdgeRoutes(qaSuiteID, qaCaseID, qaRunID, qaResultID)
	require.Len(t, routes, 12)
	seen := map[string]bool{}
	for _, c := range routes {
		seen[qaEdgeName(c)] = true
	}
	assert.Len(t, seen, 12, "routes must be distinct")
}

func TestQAEdgeAPIUnauthenticated(t *testing.T) {
	for _, c := range qaEdgeRoutes(qaSuiteID, qaCaseID, qaRunID, qaResultID) {
		for _, user := range []string{"", " ", "\t "} {
			for _, nilQA := range []bool{false, true} {
				e := qaEdgePlugin(t)
				if nilQA {
					e.p.qa = nil
				}
				w := projReq(e.p, c.method, c.path, user, c.body)
				assert.Equal(t, http.StatusUnauthorized, w.Code, "%s user=%q nilQA=%v", qaEdgeName(c), user, nilQA)
				assert.JSONEq(t, `{"error":"unauthorized"}`, w.Body.String())
				assert.Empty(t, e.spy.calls, qaEdgeName(c))
				assert.Empty(t, e.projects.ids, qaEdgeName(c))
			}
		}
	}
}

func TestQAEdgeAPINotOnRootRouter(t *testing.T) {
	for _, c := range qaEdgeRoutes(qaSuiteID, qaCaseID, qaRunID, qaResultID) {
		e := qaEdgePlugin(t)
		path := strings.TrimPrefix(c.path, "/api/v1")
		w := projReq(e.p, c.method, path, toMe, c.body)
		assert.Equal(t, http.StatusNotFound, w.Code, c.method+" "+path)
		assert.Empty(t, e.spy.calls, c.method+" "+path)
		// Other version prefixes do not reach the handlers either.
		w = projReq(e.p, c.method, "/api/v2"+path, toMe, c.body)
		assert.Equal(t, http.StatusNotFound, w.Code, c.method+" /api/v2"+path)
		// Trailing slash is not cleaned into a match.
		w = projReq(e.p, c.method, c.path+"/", toMe, c.body)
		assert.Equal(t, http.StatusNotFound, w.Code, c.method+" "+c.path+"/")
		assert.Empty(t, e.spy.calls)
	}
}

func TestQAEdgeAPIWrongMethod(t *testing.T) {
	s, cs, r, res := qaSuiteID, qaCaseID, qaRunID, qaResultID
	cases := []qaRoute{
		{http.MethodPost, "/api/v1/projects/" + projID + "/tests", `{}`, 405},
		{http.MethodDelete, "/api/v1/projects/" + projID + "/tests", "", 405},
		{http.MethodGet, "/api/v1/projects/" + projID + "/test-suites", "", 405},
		{http.MethodGet, "/api/v1/test-suites/" + s, "", 405},
		{http.MethodPut, "/api/v1/test-suites/" + s, `{"name":"S"}`, 405},
		{http.MethodGet, "/api/v1/test-suites/" + s + "/cases", "", 405},
		{http.MethodGet, "/api/v1/test-cases/" + cs, "", 405},
		{http.MethodPut, "/api/v1/test-cases/" + cs, `{"title":"T"}`, 405},
		{http.MethodDelete, "/api/v1/projects/" + projID + "/test-runs", "", 405},
		{http.MethodPatch, "/api/v1/test-runs/" + r, `{"name":"R"}`, 405},
		{http.MethodGet, "/api/v1/test-results/" + res, "", 405},
		{http.MethodDelete, "/api/v1/test-results/" + res, "", 405},
	}
	for _, c := range cases {
		for _, user := range []string{toMe, ""} {
			e := qaEdgePlugin(t)
			w := projReq(e.p, c.method, c.path, user, c.body)
			assert.Equal(t, c.want, w.Code, "%s user=%q", qaEdgeName(c), user)
			assert.Empty(t, e.spy.calls, qaEdgeName(c))
		}
	}
}

func TestQAEdgeAPIStoreNil(t *testing.T) {
	for _, c := range qaEdgeRoutes(qaSuiteID, qaCaseID, qaRunID, qaResultID) {
		e := qaEdgePlugin(t)
		e.p.qa = nil
		w := projReq(e.p, c.method, c.path, toMe, c.body)
		assert.Equal(t, http.StatusServiceUnavailable, w.Code, "qa nil "+qaEdgeName(c))
		assert.Empty(t, e.projects.ids, "qa nil must stop before the project lookup: "+qaEdgeName(c))

		e = qaEdgePlugin(t)
		e.p.store = nil
		w = projReq(e.p, c.method, c.path, toMe, c.body)
		assert.Equal(t, http.StatusServiceUnavailable, w.Code, "project store nil "+qaEdgeName(c))
		assert.Empty(t, e.spy.writes(), "project store nil "+qaEdgeName(c))
	}
}

func TestQAEdgeAPIMalformedIDNoStoreCall(t *testing.T) {
	bad := []string{
		"bad",
		strings.Repeat("a", 25),
		strings.Repeat("a", 27),
		strings.Repeat("a", 25) + "-",
		strings.Repeat("a", 25) + "_",
		strings.Repeat("a", 25) + ".",
	}
	for _, id := range bad {
		for _, c := range qaEdgeRoutes(id, id, id, id) {
			if !qaEdgeIsChild(c.path) {
				continue
			}
			e := qaEdgePlugin(t)
			w := projReq(e.p, c.method, c.path, toMe, c.body)
			assert.Equal(t, http.StatusBadRequest, w.Code, qaEdgeName(c))
			assert.Empty(t, e.spy.calls, "no store call for a malformed id: "+qaEdgeName(c))
			assert.Empty(t, e.projects.ids, qaEdgeName(c))
		}
		for _, c := range qaEdgeRoutes(qaSuiteID, qaCaseID, qaRunID, qaResultID) {
			if qaEdgeIsChild(c.path) {
				continue
			}
			path := strings.Replace(c.path, projID, id, 1)
			e := qaEdgePlugin(t)
			w := projReq(e.p, c.method, path, toMe, c.body)
			assert.Equal(t, http.StatusBadRequest, w.Code, c.method+" "+path)
			assert.Empty(t, e.spy.calls, c.method+" "+path)
			assert.Empty(t, e.projects.ids, c.method+" "+path)
		}
	}
}

func TestQAEdgeAPIMissingEntity(t *testing.T) {
	variants := []struct {
		name string
		set  func(e *qaEdgeEnv)
	}{
		{"not found", func(e *qaEdgeEnv) { e.spy.getErr = store.ErrNotFound }},
		{"nil nil", func(e *qaEdgeEnv) { e.spy.nilGet = true }},
	}
	for _, v := range variants {
		for _, c := range qaEdgeRoutes(qaSuiteID, qaCaseID, qaRunID, qaResultID) {
			if !qaEdgeIsChild(c.path) {
				continue
			}
			e := qaEdgePlugin(t)
			v.set(e)
			w := projReq(e.p, c.method, c.path, toMe, c.body)
			assert.Equal(t, http.StatusNotFound, w.Code, v.name+" "+qaEdgeName(c))
			assert.Len(t, e.spy.calls, 1, v.name+" "+qaEdgeName(c))
			assert.Empty(t, e.spy.writes(), v.name+" "+qaEdgeName(c))
			assert.Empty(t, e.projects.ids, "no project lookup for a missing entity: "+qaEdgeName(c))
		}
	}
}

func TestQAEdgeAPIEntityLoadErrorHidden(t *testing.T) {
	for _, c := range qaEdgeRoutes(qaSuiteID, qaCaseID, qaRunID, qaResultID) {
		if !qaEdgeIsChild(c.path) {
			continue
		}
		e := qaEdgePlugin(t)
		e.spy.getErr = errors.New("pq: secret relation wb_test_suites")
		w := projReq(e.p, c.method, c.path, toMe, c.body)
		assert.Equal(t, http.StatusInternalServerError, w.Code, qaEdgeName(c))
		assert.NotContains(t, w.Body.String(), "secret")
		assert.NotContains(t, w.Body.String(), "wb_")
		assert.Empty(t, e.spy.writes(), qaEdgeName(c))
	}
}

// The child routes check access on the loaded entity's project, not on any
// project named elsewhere.
func TestQAEdgeAPIEntityProjectAccess(t *testing.T) {
	variants := []struct {
		name string
		want int
		set  func(e *qaEdgeEnv)
	}{
		{"non-member of entity's project", http.StatusForbidden, func(*qaEdgeEnv) {}},
		{"entity's project gone", http.StatusNotFound, func(e *qaEdgeEnv) { delete(e.projects.projects, qaEdgeOtherProj) }},
		{"entity's project nil", http.StatusNotFound, func(e *qaEdgeEnv) {
			delete(e.projects.projects, qaEdgeOtherProj)
			e.projects.nilMissing = true
		}},
	}
	for _, v := range variants {
		for _, c := range qaEdgeRoutes(qaSuiteID, qaCaseID, qaRunID, qaResultID) {
			if !qaEdgeIsChild(c.path) {
				continue
			}
			e := qaEdgePlugin(t)
			e.spy.project = qaEdgeOtherProj
			v.set(e)
			w := projReq(e.p, c.method, c.path, toMe, c.body)
			assert.Equal(t, v.want, w.Code, v.name+" "+qaEdgeName(c))
			assert.Equal(t, []string{qaEdgeOtherProj}, e.projects.ids, v.name+" "+qaEdgeName(c))
			assert.Empty(t, e.spy.writes(), v.name+" "+qaEdgeName(c))
			assert.NotContains(t, w.Body.String(), `"results"`)
			assert.NotContains(t, w.Body.String(), `"run"`)
		}
	}
}

func TestQAEdgeAPIPathProjectAccess(t *testing.T) {
	variants := []struct {
		name string
		user string
		want int
		set  func(e *qaEdgeEnv)
	}{
		{"non-member", tmGone, http.StatusForbidden, func(*qaEdgeEnv) {}},
		{"project gone", toMe, http.StatusNotFound, func(e *qaEdgeEnv) { delete(e.projects.projects, projID) }},
		{"project nil", toMe, http.StatusNotFound, func(e *qaEdgeEnv) {
			delete(e.projects.projects, projID)
			e.projects.nilMissing = true
		}},
	}
	for _, v := range variants {
		for _, c := range qaEdgeRoutes(qaSuiteID, qaCaseID, qaRunID, qaResultID) {
			e := qaEdgePlugin(t)
			v.set(e)
			w := projReq(e.p, c.method, c.path, v.user, c.body)
			assert.Equal(t, v.want, w.Code, v.name+" "+qaEdgeName(c))
			assert.Equal(t, []string{projID}, e.projects.ids, v.name+" "+qaEdgeName(c))
			assert.Empty(t, e.spy.writes(), v.name+" "+qaEdgeName(c))
			if !qaEdgeIsChild(c.path) {
				assert.Empty(t, e.spy.calls, "project routes check access before any QA store call: "+qaEdgeName(c))
			}
		}
	}
}

func TestQAEdgeAPIStrictBodies(t *testing.T) {
	suites := "/api/v1/projects/" + projID + "/test-suites"
	suite := "/api/v1/test-suites/" + qaSuiteID
	cases := suite + "/cases"
	tcase := "/api/v1/test-cases/" + qaCaseID
	runs := "/api/v1/projects/" + projID + "/test-runs"
	result := "/api/v1/test-results/" + qaResultID
	common := []string{"", "   ", "\n", "[]", `"x"`, "1", "true", `{`, `{}{}`, `{} x`, `[{}]`}
	perRoute := []struct {
		method, path string
		bodies       []string
	}{
		{http.MethodPost, suites, []string{
			`{"name":1}`, `{"name":true}`, `{"name":["S"]}`, `{"name":{}}`,
			`{"name":"S","created_by":"` + tmGone + `"}`, `{"name":"S","project_id":"` + qaEdgeOtherProj + `"}`,
			`{"name":"S","id":"` + model.NewId() + `"}`, `{"name":"S","create_at":1}`, `{"name":"S"}{"name":"T"}`,
		}},
		{http.MethodPatch, suite, []string{
			`{"name":1}`, `{"name":false}`, `{"name":"S","project_id":"` + qaEdgeOtherProj + `"}`,
			`{"name":"S","updated_by":"x"}`, `{"title":"S"}`,
		}},
		{http.MethodPost, cases, []string{
			`{"title":1,"steps":"a"}`, `{"title":"T","steps":1}`, `{"title":"T","steps":["a"]}`,
			`{"title":"T","steps":"a","created_by":"` + tmGone + `"}`, `{"title":"T","steps":"a","suite_id":"` + model.NewId() + `"}`,
			`{"title":"T","steps":"a","project_id":"` + qaEdgeOtherProj + `"}`, `{"name":"T"}`,
		}},
		{http.MethodPatch, tcase, []string{
			`{"title":1}`, `{"steps":false}`, `{"title":"T","updated_by":"x"}`, `{"title":"T","created_by":"x"}`,
			`{"suite_id":"` + model.NewId() + `"}`,
		}},
		{http.MethodPost, runs, []string{
			`{"name":1}`, `{"name":"R","suite_ids":"x"}`, `{"name":"R","suite_ids":[1]}`, `{"name":"R","suite_ids":{}}`,
			`{"name":"R","created_by":"` + tmGone + `"}`, `{"name":"R","project_id":"` + qaEdgeOtherProj + `"}`,
			`{"name":"R","case_ids":[]}`,
		}},
		{http.MethodPatch, result, []string{
			`{"status":1}`, `{"note":[]}`, `{"issue_number":"7"}`, `{"issue_number":1.5}`,
			`{"issue_number":1e40}`, `{"issue_number":true}`, `{"status":"passed","updated_by":"` + tmGone + `"}`,
			`{"status":"passed","case_title":"x"}`, `{"issue_id":"` + model.NewId() + `"}`,
		}},
	}
	for _, r := range perRoute {
		for _, body := range append(append([]string{}, common...), r.bodies...) {
			e := qaEdgePlugin(t)
			w := projReq(e.p, r.method, r.path, toMe, body)
			assert.Equal(t, http.StatusBadRequest, w.Code, "%s %s body=%q", r.method, r.path, body)
			assert.Empty(t, e.spy.writes(), "%s %s body=%q", r.method, r.path, body)
		}
	}
}

func TestQAEdgeAPIOversizedBody(t *testing.T) {
	big := strings.Repeat("a", maxBodyBytes+1)
	for _, c := range []qaRoute{
		{http.MethodPost, "/api/v1/projects/" + projID + "/test-suites", `{"name":"` + big + `"}`, 413},
		{http.MethodPost, "/api/v1/test-suites/" + qaSuiteID + "/cases", `{"title":"T","steps":"` + big + `"}`, 413},
		{http.MethodPatch, "/api/v1/test-results/" + qaResultID, `{"note":"` + big + `"}`, 413},
	} {
		e := qaEdgePlugin(t)
		w := projReq(e.p, c.method, c.path, toMe, c.body)
		assert.Equal(t, c.want, w.Code, c.method+" "+c.path)
		assert.Empty(t, e.spy.writes())
	}
	// Steps at the 4000-rune limit of 4-byte runes fits the body cap.
	e := qaEdgePlugin(t)
	steps := strings.Repeat("😀", 4000)
	w := projReq(e.p, http.MethodPost, "/api/v1/test-suites/"+qaSuiteID+"/cases", toMe, `{"title":"T","steps":"`+steps+`"}`)
	require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
	assert.Equal(t, steps, e.fq.created.Steps)
}

// Optional-field patches accept an empty object and pass an all-nil patch.
func TestQAEdgeAPIEmptyPatchObjects(t *testing.T) {
	e := qaEdgePlugin(t)
	w := projReq(e.p, http.MethodPatch, "/api/v1/test-cases/"+qaCaseID, toMe, `{}`)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	assert.Equal(t, &store.TestCasePatch{}, e.fq.patched)
	w = projReq(e.p, http.MethodPatch, "/api/v1/test-results/"+qaResultID, toMe, `{}`)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	assert.Equal(t, &store.TestResultPatch{}, e.fq.resultPatch)
	// Empty strings are values, not omissions.
	w = projReq(e.p, http.MethodPatch, "/api/v1/test-cases/"+qaCaseID, toMe, `{"steps":""}`)
	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	empty := ""
	assert.Equal(t, &store.TestCasePatch{Steps: &empty}, e.fq.patched)
}

func TestQAEdgeAPICallerIdentity(t *testing.T) {
	for _, user := range []string{toMe, " " + toMe + " ", "\t" + toMe} {
		e := qaEdgePlugin(t)
		w := projReq(e.p, http.MethodPost, "/api/v1/test-suites/"+qaSuiteID+"/cases", user, `{"title":"T","steps":"a"}`)
		require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
		assert.Equal(t, toMe, e.fq.created.CreatedBy, "%q", user)
		var got store.TestCase
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &got))
		assert.Equal(t, toMe, got.CreatedBy)
		assert.Equal(t, qaSuiteID, got.SuiteID, "suite comes from the path")

		w = projReq(e.p, http.MethodPost, "/api/v1/projects/"+projID+"/test-runs", user, `{"name":"R"}`)
		require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
		assert.Equal(t, toMe, e.fq.run.CreatedBy, "%q", user)
		assert.Equal(t, projID, e.fq.run.ProjectID, "project comes from the path")
		var run store.TestRunSummary
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &run))
		assert.Equal(t, toMe, run.CreatedBy)

		w = projReq(e.p, http.MethodPatch, "/api/v1/test-results/"+qaResultID, user, `{"status":"passed"}`)
		require.Equal(t, http.StatusOK, w.Code, w.Body.String())
		assert.Equal(t, toMe, e.fq.patchedBy, "%q", user)

		w = projReq(e.p, http.MethodPost, "/api/v1/projects/"+projID+"/test-suites", user, `{"name":"S"}`)
		require.Equal(t, http.StatusCreated, w.Code, w.Body.String())
		assert.Equal(t, projID, e.fq.suite.ProjectID, "project comes from the path")
		assert.Empty(t, e.fq.suite.ID, "id is assigned by the store, not the handler")
	}
}

func TestQAEdgeAPIEmptyListsAreArrays(t *testing.T) {
	e := qaEdgePlugin(t)
	raw := func(path, key string) string {
		w := projReq(e.p, http.MethodGet, path, toMe, "")
		require.Equal(t, http.StatusOK, w.Code, w.Body.String())
		var m map[string]json.RawMessage
		require.NoError(t, json.Unmarshal(w.Body.Bytes(), &m))
		require.Contains(t, m, key)
		return string(m[key])
	}
	assert.Equal(t, "[]", raw("/api/v1/projects/"+projID+"/tests", "suites"))
	assert.Equal(t, "[]", raw("/api/v1/projects/"+projID+"/tests", "cases"))
	assert.Equal(t, "[]", raw("/api/v1/projects/"+projID+"/test-runs", "runs"))
	assert.Equal(t, "[]", raw("/api/v1/test-runs/"+qaRunID, "results"))
}

func TestQAEdgeAPIStatusAndShape(t *testing.T) {
	for _, c := range qaEdgeRoutes(qaSuiteID, qaCaseID, qaRunID, qaResultID) {
		e := qaEdgePlugin(t)
		w := projReq(e.p, c.method, c.path, toMe, c.body)
		require.Equal(t, c.want, w.Code, qaEdgeName(c)+" "+w.Body.String())
		switch c.want {
		case http.StatusNoContent:
			assert.Empty(t, w.Body.String(), qaEdgeName(c))
		case http.StatusCreated, http.StatusOK:
			assert.Equal(t, "application/json", w.Header().Get("Content-Type"), qaEdgeName(c))
			var m map[string]any
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &m), qaEdgeName(c))
			assert.NotContains(t, m, "error", qaEdgeName(c))
		}
		if c.method == http.MethodPost {
			assert.Equal(t, http.StatusCreated, c.want, "every create answers 201: "+qaEdgeName(c))
		}
		if c.method == http.MethodPatch || c.method == http.MethodGet {
			assert.Equal(t, http.StatusOK, c.want, qaEdgeName(c))
		}
		if c.method == http.MethodDelete {
			assert.Equal(t, http.StatusNoContent, c.want, qaEdgeName(c))
		}
	}
	e := qaEdgePlugin(t)
	w := projReq(e.p, http.MethodGet, "/api/v1/test-runs/"+qaRunID, toMe, "")
	require.Equal(t, http.StatusOK, w.Code)
	var m map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &m))
	assert.ElementsMatch(t, []string{"run", "results"}, qaEdgeKeys(m))
	w = projReq(e.p, http.MethodGet, "/api/v1/projects/"+projID+"/tests", toMe, "")
	require.Equal(t, http.StatusOK, w.Code)
	m = nil
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &m))
	assert.ElementsMatch(t, []string{"suites", "cases", "truncated"}, qaEdgeKeys(m))
}

func qaEdgeKeys(m map[string]json.RawMessage) []string {
	var out []string
	for k := range m {
		out = append(out, k)
	}
	return out
}

func TestQAEdgeAPINoSideEffects(t *testing.T) {
	for _, c := range qaEdgeRoutes(qaSuiteID, qaCaseID, qaRunID, qaResultID) {
		e := qaEdgePlugin(t)
		w := projReq(e.p, c.method, c.path, toMe, c.body)
		require.Equal(t, c.want, w.Code, qaEdgeName(c))
		e.api.AssertNotCalled(t, "PublishWebSocketEvent", mock.Anything, mock.Anything, mock.Anything)
		assert.Zero(t, e.act.n, "no activity from "+qaEdgeName(c))
	}
}

// Writes act on the entity the store loaded, once.
func TestQAEdgeAPIOneWritePerRequest(t *testing.T) {
	want := map[string][]string{
		"POST /api/v1/projects/" + projID + "/test-suites": {"CreateTestSuite"},
		"PATCH /api/v1/test-suites/" + qaSuiteID:           {"GetTestSuite", "RenameTestSuite"},
		"DELETE /api/v1/test-suites/" + qaSuiteID:          {"GetTestSuite", "DeleteTestSuite"},
		"POST /api/v1/test-suites/" + qaSuiteID + "/cases": {"GetTestSuite", "CreateTestCase"},
		"PATCH /api/v1/test-cases/" + qaCaseID:             {"GetTestCase", "PatchTestCase"},
		"DELETE /api/v1/test-cases/" + qaCaseID:            {"GetTestCase", "DeleteTestCase"},
		"GET /api/v1/projects/" + projID + "/tests":        {"ListTests"},
		"GET /api/v1/projects/" + projID + "/test-runs":    {"ListTestRuns"},
		"POST /api/v1/projects/" + projID + "/test-runs":   {"CreateTestRun"},
		"GET /api/v1/test-runs/" + qaRunID:                 {"GetTestRun"},
		"DELETE /api/v1/test-runs/" + qaRunID:              {"GetTestRun", "DeleteTestRun"},
		"PATCH /api/v1/test-results/" + qaResultID:         {"GetTestResult", "PatchTestResult"},
	}
	for _, c := range qaEdgeRoutes(qaSuiteID, qaCaseID, qaRunID, qaResultID) {
		e := qaEdgePlugin(t)
		projReq(e.p, c.method, c.path, toMe, c.body)
		assert.Equal(t, want[qaEdgeName(c)], e.spy.calls, qaEdgeName(c))
	}
}
