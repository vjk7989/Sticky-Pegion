package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// timeStore is the part of store.Store the time-report handlers use.
type timeStore interface {
	GetIssueTime(ctx context.Context, issueID string) (*store.IssueTime, error)
	SetIssueEstimate(ctx context.Context, issueID string, minutes int) error
	CreateTimeReport(ctx context.Context, r *store.TimeReport) error
	GetTimeReport(ctx context.Context, id string) (*store.TimeReport, error)
	PatchTimeReport(ctx context.Context, id string, p store.TimeReportPatch) (*store.TimeReport, error)
	DeleteTimeReport(ctx context.Context, id string) error
	ListProjectTime(ctx context.Context, projectID, from, to string) ([]*store.ProjectTimeRow, bool, error)
}

// withTime answers 503 when the time store is not configured.
func (p *Plugin) withTime(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.time == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// timeReportView is a TimeReport with whether the requester may change it.
type timeReportView struct {
	*store.TimeReport
	CanEdit bool `json:"can_edit"`
}

func (p *Plugin) handleGetIssueTime(w http.ResponseWriter, r *http.Request) {
	issue, proj := p.issueAccess(w, r)
	if issue == nil {
		return
	}
	it, err := p.time.GetIssueTime(r.Context(), issue.ID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	me := requestUser(r)
	admin := p.isTeamAdmin(me, proj.TeamID)
	reports := make([]timeReportView, 0, len(it.Reports))
	for _, rep := range it.Reports {
		reports = append(reports, timeReportView{TimeReport: rep, CanEdit: admin || rep.UserID == me})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"estimate_minutes":   it.EstimateMinutes,
		"reported_minutes":   it.ReportedMinutes,
		"can_log_for_others": admin,
		"reports":            reports,
	})
}

func (p *Plugin) handleSetIssueEstimate(w http.ResponseWriter, r *http.Request) {
	issue, _ := p.issueAccess(w, r)
	if issue == nil {
		return
	}
	var body struct {
		Minutes *int `json:"minutes"`
	}
	if !decodeBodyLimit(w, r, &body, true, 16<<10) {
		return
	}
	if body.Minutes == nil {
		writeError(w, http.StatusBadRequest, "minutes is required")
		return
	}
	if err := p.time.SetIssueEstimate(r.Context(), issue.ID, *body.Minutes); err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int{"estimate_minutes": *body.Minutes})
}

func (p *Plugin) handleCreateTimeReport(w http.ResponseWriter, r *http.Request) {
	issue, proj := p.issueAccess(w, r)
	if issue == nil {
		return
	}
	var body struct {
		UserID   string `json:"user_id"`
		WorkDate string `json:"work_date"`
		Minutes  int    `json:"minutes"`
		Note     string `json:"note"`
	}
	if !decodeBodyLimit(w, r, &body, true, 16<<10) {
		return
	}
	me := requestUser(r)
	if body.UserID == "" {
		body.UserID = me
	}
	if body.UserID != me && !p.isTeamAdmin(me, proj.TeamID) {
		writeError(w, http.StatusForbidden, "forbidden")
		return
	}
	if !p.requireTeamUser(w, proj.TeamID, body.UserID, "user") {
		return
	}
	rep := &store.TimeReport{IssueID: issue.ID, UserID: body.UserID, WorkDate: body.WorkDate, Minutes: body.Minutes, Note: body.Note, CreatedBy: me}
	if err := p.time.CreateTimeReport(r.Context(), rep); err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, timeReportView{TimeReport: rep, CanEdit: true})
}

// timeReportAccess validates the id, loads the report, checks project access,
// then requires the requester to own the report or manage the team. It writes
// the error and returns nil on failure.
func (p *Plugin) timeReportAccess(w http.ResponseWriter, r *http.Request) *store.TimeReport {
	id := mux.Vars(r)["report_id"]
	if !model.IsValidId(id) {
		writeError(w, http.StatusBadRequest, "invalid time report id")
		return nil
	}
	rep, err := p.time.GetTimeReport(r.Context(), id)
	if err == nil && rep == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	proj := p.projectAccess(w, r, rep.ProjectID)
	if proj == nil {
		return nil
	}
	if me := requestUser(r); rep.UserID != me && !p.isTeamAdmin(me, proj.TeamID) {
		writeError(w, http.StatusForbidden, "forbidden")
		return nil
	}
	return rep
}

func (p *Plugin) handlePatchTimeReport(w http.ResponseWriter, r *http.Request) {
	rep := p.timeReportAccess(w, r)
	if rep == nil {
		return
	}
	var body struct {
		WorkDate *string `json:"work_date"`
		Minutes  *int    `json:"minutes"`
		Note     *string `json:"note"`
	}
	if !decodeBodyLimit(w, r, &body, true, 16<<10) {
		return
	}
	out, err := p.time.PatchTimeReport(r.Context(), rep.ID, store.TimeReportPatch{WorkDate: body.WorkDate, Minutes: body.Minutes, Note: body.Note})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, timeReportView{TimeReport: out, CanEdit: true})
}

func (p *Plugin) handleDeleteTimeReport(w http.ResponseWriter, r *http.Request) {
	rep := p.timeReportAccess(w, r)
	if rep == nil {
		return
	}
	if err := p.time.DeleteTimeReport(r.Context(), rep.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (p *Plugin) handleProjectTime(w http.ResponseWriter, r *http.Request) {
	proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])
	if proj == nil {
		return
	}
	from, to := r.URL.Query().Get("from"), r.URL.Query().Get("to")
	if from == "" || to == "" {
		writeError(w, http.StatusBadRequest, "from and to are required")
		return
	}
	rows, truncated, err := p.time.ListProjectTime(r.Context(), proj.ID, from, to)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if rows == nil {
		rows = []*store.ProjectTimeRow{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"reports": rows, "truncated": truncated})
}
