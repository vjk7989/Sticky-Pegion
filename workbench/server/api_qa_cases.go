package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// qaStore is the part of store.Store the test-management handlers use.
type qaStore interface {
	ListTests(ctx context.Context, projectID string) ([]*store.TestSuite, []*store.TestCase, bool, error)
	CreateTestSuite(ctx context.Context, t *store.TestSuite) error
	GetTestSuite(ctx context.Context, id string) (*store.TestSuite, error)
	RenameTestSuite(ctx context.Context, id, name string) (*store.TestSuite, error)
	DeleteTestSuite(ctx context.Context, id string) error
	CreateTestCase(ctx context.Context, c *store.TestCase) error
	GetTestCase(ctx context.Context, id string) (*store.TestCase, error)
	PatchTestCase(ctx context.Context, id string, p store.TestCasePatch) (*store.TestCase, error)
	DeleteTestCase(ctx context.Context, id string) error
	CreateTestRun(ctx context.Context, run *store.TestRun, suiteIDs []string) (*store.TestRunSummary, error)
	ListTestRuns(ctx context.Context, projectID string) ([]*store.TestRunSummary, error)
	GetTestRun(ctx context.Context, id string) (*store.TestRunSummary, []*store.TestResult, error)
	DeleteTestRun(ctx context.Context, id string) error
	GetTestResult(ctx context.Context, id string) (*store.TestResult, error)
	PatchTestResult(ctx context.Context, id string, p store.TestResultPatch, userID string) (*store.TestResult, error)
}

// withQA answers 503 when the test store is not configured.
func (p *Plugin) withQA(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.qa == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// testSuiteAccess validates the id, loads the suite and checks project access.
// It writes the error and returns nil on failure.
func (p *Plugin) testSuiteAccess(w http.ResponseWriter, r *http.Request) *store.TestSuite {
	id := mux.Vars(r)["suite_id"]
	if !model.IsValidId(id) {
		writeError(w, http.StatusBadRequest, "invalid test suite id")
		return nil
	}
	suite, err := p.qa.GetTestSuite(r.Context(), id)
	if err == nil && suite == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if p.projectAccess(w, r, suite.ProjectID) == nil {
		return nil
	}
	return suite
}

// testCaseAccess is testSuiteAccess for a test case.
func (p *Plugin) testCaseAccess(w http.ResponseWriter, r *http.Request) *store.TestCase {
	id := mux.Vars(r)["case_id"]
	if !model.IsValidId(id) {
		writeError(w, http.StatusBadRequest, "invalid test case id")
		return nil
	}
	c, err := p.qa.GetTestCase(r.Context(), id)
	if err == nil && c == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if p.projectAccess(w, r, c.ProjectID) == nil {
		return nil
	}
	return c
}

func (p *Plugin) handleListTests(w http.ResponseWriter, r *http.Request) {
	proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])
	if proj == nil {
		return
	}
	suites, cases, truncated, err := p.qa.ListTests(r.Context(), proj.ID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"suites": suites, "cases": cases, "truncated": truncated})
}

func (p *Plugin) handleCreateTestSuite(w http.ResponseWriter, r *http.Request) {
	proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])
	if proj == nil {
		return
	}
	var body struct {
		Name string `json:"name"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	suite := &store.TestSuite{ProjectID: proj.ID, Name: body.Name}
	if err := p.qa.CreateTestSuite(r.Context(), suite); err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, suite)
}

func (p *Plugin) handleRenameTestSuite(w http.ResponseWriter, r *http.Request) {
	suite := p.testSuiteAccess(w, r)
	if suite == nil {
		return
	}
	var body struct {
		Name string `json:"name"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	out, err := p.qa.RenameTestSuite(r.Context(), suite.ID, body.Name)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (p *Plugin) handleDeleteTestSuite(w http.ResponseWriter, r *http.Request) {
	suite := p.testSuiteAccess(w, r)
	if suite == nil {
		return
	}
	if err := p.qa.DeleteTestSuite(r.Context(), suite.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (p *Plugin) handleCreateTestCase(w http.ResponseWriter, r *http.Request) {
	suite := p.testSuiteAccess(w, r)
	if suite == nil {
		return
	}
	var body struct {
		Title string `json:"title"`
		Steps string `json:"steps"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	c := &store.TestCase{SuiteID: suite.ID, Title: body.Title, Steps: body.Steps, CreatedBy: requestUser(r)}
	if err := p.qa.CreateTestCase(r.Context(), c); err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, c)
}

func (p *Plugin) handlePatchTestCase(w http.ResponseWriter, r *http.Request) {
	c := p.testCaseAccess(w, r)
	if c == nil {
		return
	}
	var body struct {
		Title *string `json:"title"`
		Steps *string `json:"steps"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	out, err := p.qa.PatchTestCase(r.Context(), c.ID, store.TestCasePatch{Title: body.Title, Steps: body.Steps})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (p *Plugin) handleDeleteTestCase(w http.ResponseWriter, r *http.Request) {
	c := p.testCaseAccess(w, r)
	if c == nil {
		return
	}
	if err := p.qa.DeleteTestCase(r.Context(), c.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
