package main

import (
	"net/http"

	"github.com/gorilla/mux"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// testRunAccess validates the id, loads the run with its results and checks
// project access. It writes the error and returns nils on failure.
func (p *Plugin) testRunAccess(w http.ResponseWriter, r *http.Request) (*store.TestRunSummary, []*store.TestResult) {
	id := mux.Vars(r)["run_id"]
	if !model.IsValidId(id) {
		writeError(w, http.StatusBadRequest, "invalid test run id")
		return nil, nil
	}
	run, results, err := p.qa.GetTestRun(r.Context(), id)
	if err == nil && run == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil, nil
	}
	if p.projectAccess(w, r, run.ProjectID) == nil {
		return nil, nil
	}
	return run, results
}

func (p *Plugin) handleListTestRuns(w http.ResponseWriter, r *http.Request) {
	proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])
	if proj == nil {
		return
	}
	runs, err := p.qa.ListTestRuns(r.Context(), proj.ID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"runs": runs})
}

func (p *Plugin) handleCreateTestRun(w http.ResponseWriter, r *http.Request) {
	proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])
	if proj == nil {
		return
	}
	var body struct {
		Name     string   `json:"name"`
		SuiteIDs []string `json:"suite_ids"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	run, err := p.qa.CreateTestRun(r.Context(), &store.TestRun{ProjectID: proj.ID, Name: body.Name, CreatedBy: requestUser(r)}, body.SuiteIDs)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, run)
}

func (p *Plugin) handleGetTestRun(w http.ResponseWriter, r *http.Request) {
	run, results := p.testRunAccess(w, r)
	if run == nil {
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"run": run, "results": results})
}

func (p *Plugin) handleDeleteTestRun(w http.ResponseWriter, r *http.Request) {
	run, _ := p.testRunAccess(w, r)
	if run == nil {
		return
	}
	if err := p.qa.DeleteTestRun(r.Context(), run.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (p *Plugin) handlePatchTestResult(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["result_id"]
	if !model.IsValidId(id) {
		writeError(w, http.StatusBadRequest, "invalid test result id")
		return
	}
	res, err := p.qa.GetTestResult(r.Context(), id)
	if err == nil && res == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if p.projectAccess(w, r, res.ProjectID) == nil {
		return
	}
	var body struct {
		Status      *string `json:"status"`
		Note        *string `json:"note"`
		IssueNumber *int64  `json:"issue_number"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	patch := store.TestResultPatch{Status: body.Status, Note: body.Note, IssueNumber: body.IssueNumber}
	out, err := p.qa.PatchTestResult(r.Context(), res.ID, patch, requestUser(r))
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}
