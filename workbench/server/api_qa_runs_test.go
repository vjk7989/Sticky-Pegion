package main

import (
	"context"
	"errors"
	"net/http"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

var (
	qaRunID    = model.NewId()
	qaResultID = model.NewId()
)

// fakeQARuns is the run half of fakeQA.
type fakeQARuns struct {
	runGetErr   error
	runErr      error
	runWrites   []string
	run         *store.TestRun
	suiteIDs    []string
	resultPatch *store.TestResultPatch
	patchedBy   string
}

func (f *fakeQA) CreateTestRun(_ context.Context, run *store.TestRun, suiteIDs []string) (*store.TestRunSummary, error) {
	f.runWrites, f.run, f.suiteIDs = append(f.runWrites, "create run"), run, suiteIDs
	return &store.TestRunSummary{TestRun: *run}, f.runErr
}

func (f *fakeQA) ListTestRuns(context.Context, string) ([]*store.TestRunSummary, error) {
	return []*store.TestRunSummary{}, f.runErr
}

func (f *fakeQA) GetTestRun(_ context.Context, id string) (*store.TestRunSummary, []*store.TestResult, error) {
	if f.runGetErr != nil || id != qaRunID {
		return nil, nil, errors.Join(f.runGetErr, store.ErrNotFound)
	}
	return &store.TestRunSummary{TestRun: store.TestRun{ID: id, ProjectID: projID}}, []*store.TestResult{}, f.runErr
}

func (f *fakeQA) DeleteTestRun(_ context.Context, id string) error {
	f.runWrites = append(f.runWrites, "delete run "+id)
	return f.runErr
}

func (f *fakeQA) GetTestResult(_ context.Context, id string) (*store.TestResult, error) {
	if f.runGetErr != nil || id != qaResultID {
		return nil, errors.Join(f.runGetErr, store.ErrNotFound)
	}
	return &store.TestResult{ID: id, ProjectID: projID}, nil
}

func (f *fakeQA) PatchTestResult(_ context.Context, id string, p store.TestResultPatch, userID string) (*store.TestResult, error) {
	f.runWrites, f.resultPatch, f.patchedBy = append(f.runWrites, "patch result "+id), &p, userID
	return &store.TestResult{ID: id, ProjectID: projID, UpdatedBy: userID}, f.runErr
}

func qaRunRoutes(runID, resultID string) []qaRoute {
	return []qaRoute{
		{http.MethodGet, "/api/v1/projects/" + projID + "/test-runs", "", 200},
		{http.MethodPost, "/api/v1/projects/" + projID + "/test-runs", `{"name":"R","suite_ids":["` + qaSuiteID + `"]}`, 201},
		{http.MethodGet, "/api/v1/test-runs/" + runID, "", 200},
		{http.MethodDelete, "/api/v1/test-runs/" + runID, "", 204},
		{http.MethodPatch, "/api/v1/test-results/" + resultID, `{"status":"failed","note":"n","issue_number":7}`, 200},
	}
}

func TestQARunHappyPaths(t *testing.T) {
	for _, c := range qaRunRoutes(qaRunID, qaResultID) {
		t.Run(c.method+" "+c.path, func(t *testing.T) {
			p, _, _ := qaTestPlugin(t)
			w := projReq(p, c.method, c.path, toMe, c.body)
			assert.Equal(t, c.want, w.Code, w.Body.String())
		})
	}
}

func TestQARunEmptyLists(t *testing.T) {
	p, _, _ := qaTestPlugin(t)
	w := projReq(p, http.MethodGet, "/api/v1/projects/"+projID+"/test-runs", toMe, "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.JSONEq(t, `{"runs":[]}`, w.Body.String())
	w = projReq(p, http.MethodGet, "/api/v1/test-runs/"+qaRunID, toMe, "")
	require.Equal(t, 200, w.Code, w.Body.String())
	assert.Contains(t, w.Body.String(), `"results":[]`)
	assert.Contains(t, w.Body.String(), `"run":{"id":"`+qaRunID+`"`)
}

func TestQARunStoreArguments(t *testing.T) {
	p, fq, _ := qaTestPlugin(t)
	for _, c := range qaRunRoutes(qaRunID, qaResultID) {
		projReq(p, c.method, c.path, toMe, c.body)
	}
	assert.Equal(t, []string{"create run", "delete run " + qaRunID, "patch result " + qaResultID}, fq.runWrites)
	assert.Equal(t, &store.TestRun{ProjectID: projID, Name: "R", CreatedBy: toMe}, fq.run)
	assert.Equal(t, []string{qaSuiteID}, fq.suiteIDs)
	status, note, number := "failed", "n", int64(7)
	assert.Equal(t, &store.TestResultPatch{Status: &status, Note: &note, IssueNumber: &number}, fq.resultPatch)
	assert.Equal(t, toMe, fq.patchedBy)
}

func TestQARunPartialPatchAndAllSuites(t *testing.T) {
	p, fq, _ := qaTestPlugin(t)
	w := projReq(p, http.MethodPatch, "/api/v1/test-results/"+qaResultID, toMe, `{"issue_number":0}`)
	require.Equal(t, 200, w.Code, w.Body.String())
	number := int64(0)
	assert.Equal(t, &store.TestResultPatch{IssueNumber: &number}, fq.resultPatch)
	w = projReq(p, http.MethodPost, "/api/v1/projects/"+projID+"/test-runs", toMe, `{"name":"R"}`)
	require.Equal(t, 201, w.Code, w.Body.String())
	assert.Empty(t, fq.suiteIDs)
}

func TestQARunNotReady(t *testing.T) {
	for _, c := range qaRunRoutes(qaRunID, qaResultID) {
		p, _, _ := qaTestPlugin(t)
		p.qa = nil
		assert.Equal(t, 503, projReq(p, c.method, c.path, toMe, c.body).Code, c.method+" "+c.path)
	}
}

func TestQARunNonMember(t *testing.T) {
	for _, c := range qaRunRoutes(qaRunID, qaResultID) {
		p, fq, _ := qaTestPlugin(t)
		w := projReq(p, c.method, c.path, tmGone, c.body)
		assert.Equal(t, 403, w.Code, c.method+" "+c.path)
		assert.NotContains(t, w.Body.String(), "results")
		assert.Empty(t, fq.runWrites)
	}
}

func TestQARunDeletedProject(t *testing.T) {
	for _, c := range qaRunRoutes(qaRunID, qaResultID) {
		p, fq, fs := qaTestPlugin(t)
		fs.project, fs.getErr = nil, store.ErrNotFound
		assert.Equal(t, 404, projReq(p, c.method, c.path, toMe, c.body).Code, c.method+" "+c.path)
		assert.Empty(t, fq.runWrites)
	}
}

func TestQARunMissingEntity(t *testing.T) {
	// The first two routes address a project, not a run or result.
	for _, c := range qaRunRoutes(model.NewId(), model.NewId())[2:] {
		p, fq, _ := qaTestPlugin(t)
		assert.Equal(t, 404, projReq(p, c.method, c.path, toMe, c.body).Code, c.method+" "+c.path)
		assert.Empty(t, fq.runWrites)
	}
}

func TestQARunBadID(t *testing.T) {
	for _, c := range qaRunRoutes("bad", "bad")[2:] {
		p, _, _ := qaTestPlugin(t)
		assert.Equal(t, 400, projReq(p, c.method, c.path, toMe, c.body).Code, c.method+" "+c.path)
	}
	p, _, _ := qaTestPlugin(t)
	assert.Equal(t, 400, projReq(p, http.MethodGet, "/api/v1/projects/bad/test-runs", toMe, "").Code)
	assert.Equal(t, 400, projReq(p, http.MethodPost, "/api/v1/projects/bad/test-runs", toMe, `{"name":"R"}`).Code)
}

func TestQARunBadBodies(t *testing.T) {
	create := "/api/v1/projects/" + projID + "/test-runs"
	patch := "/api/v1/test-results/" + qaResultID
	cases := []qaRoute{
		{http.MethodPost, create, `{"name":"R","created_by":"x"}`, 400},
		{http.MethodPost, create, `{"name":"R","suite_ids":"x"}`, 400},
		{http.MethodPost, create, `{"name":"R","suite_ids":[1]}`, 400},
		{http.MethodPost, create, `{`, 400},
		{http.MethodPatch, patch, `{"updated_by":"x"}`, 400},
		{http.MethodPatch, patch, `{"issue_number":"7"}`, 400},
		{http.MethodPatch, patch, `{}{}`, 400},
	}
	for _, c := range cases {
		p, fq, _ := qaTestPlugin(t)
		assert.Equal(t, c.want, projReq(p, c.method, c.path, toMe, c.body).Code, c.method+" "+c.body)
		assert.Empty(t, fq.runWrites)
	}
}

func TestQARunStoreErrors(t *testing.T) {
	cases := []struct {
		err  error
		want int
	}{{store.ErrInvalid, 400}, {store.ErrNotFound, 404}, {errors.New("pq: secret"), 500}}
	for _, c := range cases {
		for _, r := range qaRunRoutes(qaRunID, qaResultID) {
			p, fq, _ := qaTestPlugin(t)
			fq.runErr = c.err
			w := projReq(p, r.method, r.path, toMe, r.body)
			assert.Equal(t, c.want, w.Code, r.method+" "+r.path)
			assert.NotContains(t, w.Body.String(), "secret")
		}
	}
}
