package main

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/gorilla/mux"
)

func newRouter(p *Plugin) *mux.Router {
	router := mux.NewRouter()
	router.SkipClean(true)
	router.NotFoundHandler = http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusNotFound, "not found")
	})
	router.MethodNotAllowedHandler = http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusMethodNotAllowed, "method not allowed")
	})

	router.HandleFunc("/webhooks/telegram", p.handleTelegramWebhook)
	router.HandleFunc("/webhooks/github/{project_id}", p.handleGithubWebhook)
	router.HandleFunc("/mcp", func(w http.ResponseWriter, r *http.Request) {
		if p.agentsMCP == nil {
			writeError(w, http.StatusServiceUnavailable, "mcp unavailable")
			return
		}
		p.agentsMCP.ServeHTTP(w, r)
	})
	api := router.PathPrefix("/api/v1").Subrouter()
	api.HandleFunc("/ping", route(map[string]http.HandlerFunc{http.MethodGet: handlePing}))
	api.HandleFunc("/teams/{team_id}/access", route(map[string]http.HandlerFunc{http.MethodGet: p.handleTeamAccess}))
	api.HandleFunc("/teams/{team_id}/projects", route(map[string]http.HandlerFunc{
		http.MethodGet:  p.handleListProjects,
		http.MethodPost: p.handleCreateProject,
	}))
	api.HandleFunc("/projects/{project_id}", route(map[string]http.HandlerFunc{http.MethodGet: p.handleGetProject}))
	api.HandleFunc("/projects/{project_id}/sprints", route(map[string]http.HandlerFunc{
		http.MethodPost:   p.handleEnableSprints,
		http.MethodPatch:  p.handlePatchSprints,
		http.MethodDelete: p.handleDisableSprints,
	}))
	api.HandleFunc("/projects/{project_id}/issues", route(map[string]http.HandlerFunc{
		http.MethodGet:  p.withIssues(p.handleListIssues),
		http.MethodPost: p.withIssues(p.handleCreateIssue),
	}))
	api.HandleFunc("/projects/{project_id}/issues/bulk", route(map[string]http.HandlerFunc{http.MethodPost: p.withIssueBulk(p.handleBulkIssues)}))
	api.HandleFunc("/issues/{issue_id}", route(map[string]http.HandlerFunc{
		http.MethodGet:    p.withIssues(p.handleGetIssue),
		http.MethodPatch:  p.withIssues(p.handlePatchIssue),
		http.MethodDelete: p.withIssues(p.handleDeleteIssue),
	}))
	api.HandleFunc("/issues/{issue_id}/backlinks", route(map[string]http.HandlerFunc{http.MethodGet: p.withIssues(p.withInboxAPI(p.handleBacklinks))}))
	ic := p.withIssueComments
	api.HandleFunc("/issues/{issue_id}/comments", route(map[string]http.HandlerFunc{
		http.MethodGet:  ic(p.handleListIssueComments),
		http.MethodPost: ic(p.handleCreateIssueComment),
	}))
	api.HandleFunc("/issue_comments/{comment_id}", route(map[string]http.HandlerFunc{
		http.MethodPatch:  ic(p.handlePatchIssueComment),
		http.MethodDelete: ic(p.handleDeleteIssueComment),
	}))
	f := p.withIssueFiles
	api.HandleFunc("/issues/{issue_id}/files", route(map[string]http.HandlerFunc{
		http.MethodGet:  f(p.handleListIssueFiles),
		http.MethodPost: f(p.handleUploadIssueFile),
	}))
	api.HandleFunc("/issue_files/{file_id}/download", route(map[string]http.HandlerFunc{http.MethodGet: f(p.handleDownloadIssueFile)}))
	api.HandleFunc("/issue_files/{file_id}", route(map[string]http.HandlerFunc{http.MethodDelete: f(p.handleDeleteIssueFile)}))
	b := p.withIssueBlocks
	api.HandleFunc("/issues/{issue_id}/blocks", route(map[string]http.HandlerFunc{
		http.MethodGet:  b(p.handleListIssueBlocks),
		http.MethodPost: b(p.handleAddIssueBlock),
	}))
	api.HandleFunc("/issues/{issue_id}/blocks/{blocked_by_id}", route(map[string]http.HandlerFunc{http.MethodDelete: b(p.handleRemoveIssueBlock)}))
	tv := p.withTrackerViews
	api.HandleFunc("/projects/{project_id}/issue-templates", route(map[string]http.HandlerFunc{
		http.MethodGet:  tv(p.handleListIssueTemplates),
		http.MethodPost: tv(p.handleCreateIssueTemplate),
	}))
	api.HandleFunc("/issue_templates/{template_id}", route(map[string]http.HandlerFunc{
		http.MethodPatch:  tv(p.handlePatchIssueTemplate),
		http.MethodDelete: tv(p.handleDeleteIssueTemplate),
	}))
	api.HandleFunc("/projects/{project_id}/views", route(map[string]http.HandlerFunc{
		http.MethodGet:  tv(p.handleListTrackerViews),
		http.MethodPost: tv(p.handleCreateTrackerView),
	}))
	api.HandleFunc("/tracker_views/{view_id}", route(map[string]http.HandlerFunc{http.MethodDelete: tv(p.handleDeleteTrackerView)}))
	api.HandleFunc("/inbox", route(map[string]http.HandlerFunc{http.MethodGet: p.withInboxAPI(p.handleListInbox)}))
	api.HandleFunc("/inbox/read", route(map[string]http.HandlerFunc{http.MethodPost: p.withInboxAPI(p.handleMarkRead)}))
	api.HandleFunc("/inbox/read_all", route(map[string]http.HandlerFunc{http.MethodPost: p.withInboxAPI(p.handleMarkAllRead)}))
	api.HandleFunc("/teams/{team_id}/issues/key/{key}", route(map[string]http.HandlerFunc{http.MethodGet: p.withIssues(p.handleGetIssueByKey)}))
	api.HandleFunc("/teams/{team_id}/issues/assigned", route(map[string]http.HandlerFunc{http.MethodGet: p.handleAssignedIssues}))
	api.HandleFunc("/teams/{team_id}/issues/search", route(map[string]http.HandlerFunc{http.MethodGet: p.handleSearchIssues}))
	d := p.withDocs
	api.HandleFunc("/teams/{team_id}/docs", route(map[string]http.HandlerFunc{http.MethodGet: d(p.handleListDocs)}))
	api.HandleFunc("/teams/{team_id}/teamspaces", route(map[string]http.HandlerFunc{http.MethodPost: d(p.handleCreateTeamspace)}))
	api.HandleFunc("/teamspaces/{teamspace_id}", route(map[string]http.HandlerFunc{
		http.MethodPatch:  d(p.handlePatchTeamspace),
		http.MethodDelete: d(p.handleDeleteTeamspace),
	}))
	api.HandleFunc("/teamspaces/{teamspace_id}/docs", route(map[string]http.HandlerFunc{http.MethodPost: d(p.handleCreateDoc)}))
	api.HandleFunc("/docs/{doc_id}", route(map[string]http.HandlerFunc{
		http.MethodGet:    d(p.handleGetDoc),
		http.MethodPatch:  d(p.handlePatchDoc),
		http.MethodDelete: d(p.handleDeleteDoc),
	}))
	x := p.withDocExtras
	api.HandleFunc("/teams/{team_id}/docs/search", route(map[string]http.HandlerFunc{http.MethodGet: x(p.handleSearchDocs)}))
	api.HandleFunc("/docs/{doc_id}/versions", route(map[string]http.HandlerFunc{http.MethodGet: x(p.handleListVersions)}))
	api.HandleFunc("/docs/{doc_id}/versions/{version_id}", route(map[string]http.HandlerFunc{http.MethodGet: x(p.handleGetVersion)}))
	api.HandleFunc("/docs/{doc_id}/comments", route(map[string]http.HandlerFunc{
		http.MethodGet:  x(p.handleListDocComments),
		http.MethodPost: x(p.handleCreateDocComment),
	}))
	api.HandleFunc("/doc_comments/{comment_id}", route(map[string]http.HandlerFunc{
		http.MethodPatch:  x(p.handlePatchDocComment),
		http.MethodDelete: x(p.handleDeleteDocComment),
	}))
	api.HandleFunc("/docs/{doc_id}/star", route(map[string]http.HandlerFunc{
		http.MethodPost:   x(p.handleStarDoc),
		http.MethodDelete: x(p.handleUnstarDoc),
	}))
	api.HandleFunc("/docs/{doc_id}/backlinks", route(map[string]http.HandlerFunc{http.MethodGet: x(p.handleDocBacklinks)}))
	m := p.withMeta
	api.HandleFunc("/teams/{team_id}/labels", route(map[string]http.HandlerFunc{
		http.MethodGet:  m(p.handleListLabels),
		http.MethodPost: m(p.handleCreateLabel),
	}))
	api.HandleFunc("/labels/{label_id}", route(map[string]http.HandlerFunc{
		http.MethodPatch:  m(p.handlePatchLabel),
		http.MethodDelete: m(p.handleDeleteLabel),
	}))
	api.HandleFunc("/projects/{project_id}/milestones", route(map[string]http.HandlerFunc{http.MethodPost: m(p.handleCreateMilestone)}))
	api.HandleFunc("/milestones/{milestone_id}", route(map[string]http.HandlerFunc{
		http.MethodPatch:  m(p.handlePatchMilestone),
		http.MethodDelete: m(p.handleDeleteMilestone),
	}))
	api.HandleFunc("/projects/{project_id}/components", route(map[string]http.HandlerFunc{http.MethodPost: m(p.handleCreateComponent)}))
	api.HandleFunc("/components/{component_id}", route(map[string]http.HandlerFunc{
		http.MethodPatch:  m(p.handlePatchComponent),
		http.MethodDelete: m(p.handleDeleteComponent),
	}))
	c := p.withCalendar
	api.HandleFunc("/teams/{team_id}/calendars", route(map[string]http.HandlerFunc{
		http.MethodGet:  c(p.handleListCalendars),
		http.MethodPost: c(p.handleCreateCalendar),
	}))
	api.HandleFunc("/calendars/{calendar_id}", route(map[string]http.HandlerFunc{
		http.MethodPatch:  c(p.handlePatchCalendar),
		http.MethodDelete: c(p.handleDeleteCalendar),
	}))
	api.HandleFunc("/teams/{team_id}/events", route(map[string]http.HandlerFunc{http.MethodGet: c(p.handleListEvents)}))
	api.HandleFunc("/calendars/{calendar_id}/events", route(map[string]http.HandlerFunc{http.MethodPost: c(p.handleCreateEvent)}))
	api.HandleFunc("/events/{event_id}", route(map[string]http.HandlerFunc{
		http.MethodGet:    c(p.handleGetEvent),
		http.MethodPatch:  c(p.handlePatchEvent),
		http.MethodDelete: c(p.handleDeleteEvent),
	}))
	v := p.withDrive
	api.HandleFunc("/teams/{team_id}/drive", route(map[string]http.HandlerFunc{http.MethodGet: v(p.handleListDrive)}))
	api.HandleFunc("/teams/{team_id}/drive/folders", route(map[string]http.HandlerFunc{http.MethodPost: v(p.handleCreateDriveFolder)}))
	api.HandleFunc("/drive/folders/{folder_id}", route(map[string]http.HandlerFunc{
		http.MethodPatch:  v(p.handlePatchDriveFolder),
		http.MethodDelete: v(p.handleDeleteDriveFolder),
	}))
	api.HandleFunc("/teams/{team_id}/drive/files", route(map[string]http.HandlerFunc{http.MethodPost: v(p.handleUploadDriveFile)}))
	api.HandleFunc("/drive/files/{file_id}", route(map[string]http.HandlerFunc{
		http.MethodPatch:  v(p.handlePatchDriveFile),
		http.MethodDelete: v(p.handleDeleteDriveFile),
	}))
	api.HandleFunc("/drive/files/{file_id}/download", route(map[string]http.HandlerFunc{http.MethodGet: v(p.handleDownloadDriveFile)}))
	dp := p.withDepartments
	api.HandleFunc("/teams/{team_id}/departments", route(map[string]http.HandlerFunc{http.MethodGet: dp(p.handleListDepartments), http.MethodPost: dp(p.handleCreateDepartment)}))
	api.HandleFunc("/departments/{department_id}", route(map[string]http.HandlerFunc{http.MethodPatch: dp(p.handlePatchDepartment), http.MethodDelete: dp(p.handleDeleteDepartment)}))
	ct := p.withContacts
	api.HandleFunc("/teams/{team_id}/contacts", route(map[string]http.HandlerFunc{http.MethodGet: ct(p.handleListContacts), http.MethodPost: ct(p.handleCreateContact)}))
	api.HandleFunc("/contacts/{contact_id}", route(map[string]http.HandlerFunc{http.MethodPatch: ct(p.handlePatchContact), http.MethodDelete: ct(p.handleDeleteContact)}))
	pe := p.withPeople
	api.HandleFunc("/teams/{team_id}/people", route(map[string]http.HandlerFunc{http.MethodGet: pe(p.handleListPeople)}))
	api.HandleFunc("/teams/{team_id}/people/{user_id}", route(map[string]http.HandlerFunc{http.MethodPut: pe(p.handlePutPerson)}))
	to := p.withTimeOff
	api.HandleFunc("/teams/{team_id}/time-off", route(map[string]http.HandlerFunc{http.MethodGet: to(p.handleListTimeOff), http.MethodPost: to(p.handleCreateTimeOff)}))
	api.HandleFunc("/time-off/{time_off_id}", route(map[string]http.HandlerFunc{http.MethodPatch: to(p.handlePatchTimeOff), http.MethodDelete: to(p.handleDeleteTimeOff)}))
	tm := func(h http.HandlerFunc) http.HandlerFunc { return p.withIssues(p.withTime(h)) }
	api.HandleFunc("/issues/{issue_id}/time", route(map[string]http.HandlerFunc{http.MethodGet: tm(p.handleGetIssueTime), http.MethodPost: tm(p.handleCreateTimeReport)}))
	api.HandleFunc("/issues/{issue_id}/estimate", route(map[string]http.HandlerFunc{http.MethodPut: tm(p.handleSetIssueEstimate)}))
	api.HandleFunc("/time/{report_id}", route(map[string]http.HandlerFunc{http.MethodPatch: p.withTime(p.handlePatchTimeReport), http.MethodDelete: p.withTime(p.handleDeleteTimeReport)}))
	api.HandleFunc("/projects/{project_id}/time", route(map[string]http.HandlerFunc{http.MethodGet: p.withTime(p.handleProjectTime)}))
	qa := p.withQA
	api.HandleFunc("/projects/{project_id}/tests", route(map[string]http.HandlerFunc{http.MethodGet: qa(p.handleListTests)}))
	api.HandleFunc("/projects/{project_id}/test-suites", route(map[string]http.HandlerFunc{http.MethodPost: qa(p.handleCreateTestSuite)}))
	api.HandleFunc("/test-suites/{suite_id}", route(map[string]http.HandlerFunc{http.MethodPatch: qa(p.handleRenameTestSuite), http.MethodDelete: qa(p.handleDeleteTestSuite)}))
	api.HandleFunc("/test-suites/{suite_id}/cases", route(map[string]http.HandlerFunc{http.MethodPost: qa(p.handleCreateTestCase)}))
	api.HandleFunc("/test-cases/{case_id}", route(map[string]http.HandlerFunc{http.MethodPatch: qa(p.handlePatchTestCase), http.MethodDelete: qa(p.handleDeleteTestCase)}))
	api.HandleFunc("/projects/{project_id}/test-runs", route(map[string]http.HandlerFunc{http.MethodGet: qa(p.handleListTestRuns), http.MethodPost: qa(p.handleCreateTestRun)}))
	api.HandleFunc("/test-runs/{run_id}", route(map[string]http.HandlerFunc{http.MethodGet: qa(p.handleGetTestRun), http.MethodDelete: qa(p.handleDeleteTestRun)}))
	api.HandleFunc("/test-results/{result_id}", route(map[string]http.HandlerFunc{http.MethodPatch: qa(p.handlePatchTestResult)}))
	dc := p.withDocControl
	api.HandleFunc("/docs/{doc_id}/releases", route(map[string]http.HandlerFunc{http.MethodGet: dc(p.handleListDocReleases), http.MethodPost: dc(p.handleSubmitDocRelease)}))
	api.HandleFunc("/doc-releases/{release_id}", route(map[string]http.HandlerFunc{http.MethodGet: dc(p.handleGetDocRelease)}))
	api.HandleFunc("/doc-releases/{release_id}/readers", route(map[string]http.HandlerFunc{http.MethodGet: dc(p.handleListDocReaders)}))
	api.HandleFunc("/doc-releases/{release_id}/sign", route(map[string]http.HandlerFunc{http.MethodPost: dc(p.handleSignDocRelease)}))
	api.HandleFunc("/doc-releases/{release_id}/close", route(map[string]http.HandlerFunc{http.MethodPost: dc(p.handleCloseDocRelease)}))
	fu := p.withFunnels
	api.HandleFunc("/teams/{team_id}/funnels", route(map[string]http.HandlerFunc{http.MethodGet: fu(p.handleListFunnels), http.MethodPost: fu(p.handleCreateFunnel)}))
	api.HandleFunc("/funnels/{funnel_id}", route(map[string]http.HandlerFunc{http.MethodPut: fu(p.handlePutFunnel), http.MethodDelete: fu(p.handleDeleteFunnel)}))
	le := p.withLeads
	api.HandleFunc("/teams/{team_id}/leads", route(map[string]http.HandlerFunc{http.MethodGet: le(p.handleListLeads), http.MethodPost: le(p.handleCreateLead)}))
	api.HandleFunc("/leads/{lead_id}", route(map[string]http.HandlerFunc{http.MethodPatch: le(p.handlePatchLead), http.MethodDelete: le(p.handleDeleteLead)}))
	va := p.withVacancies
	api.HandleFunc("/teams/{team_id}/vacancies", route(map[string]http.HandlerFunc{http.MethodGet: va(p.handleListVacancies), http.MethodPost: va(p.handleCreateVacancy)}))
	api.HandleFunc("/vacancies/{vacancy_id}", route(map[string]http.HandlerFunc{http.MethodPut: va(p.handlePutVacancy), http.MethodDelete: va(p.handleDeleteVacancy)}))
	ap := p.withApplications
	api.HandleFunc("/teams/{team_id}/applications", route(map[string]http.HandlerFunc{http.MethodGet: ap(p.handleListApplications), http.MethodPost: ap(p.handleCreateApplication)}))
	api.HandleFunc("/applications/{application_id}", route(map[string]http.HandlerFunc{http.MethodPatch: ap(p.handlePatchApplication), http.MethodDelete: ap(p.handleDeleteApplication)}))
	pc := p.withProductCategories
	api.HandleFunc("/teams/{team_id}/product-categories", route(map[string]http.HandlerFunc{http.MethodGet: pc(p.handleListCategories), http.MethodPost: pc(p.handleCreateCategory)}))
	api.HandleFunc("/product-categories/{category_id}", route(map[string]http.HandlerFunc{http.MethodPatch: pc(p.handleRenameCategory), http.MethodDelete: pc(p.handleDeleteCategory)}))
	pr := p.withProducts
	api.HandleFunc("/teams/{team_id}/products", route(map[string]http.HandlerFunc{http.MethodGet: pr(p.handleListProducts), http.MethodPost: pr(p.handleCreateProduct)}))
	api.HandleFunc("/products/{product_id}", route(map[string]http.HandlerFunc{http.MethodPut: pr(p.handlePutProduct), http.MethodDelete: pr(p.handleDeleteProduct)}))
	ro := p.withRooms
	api.HandleFunc("/teams/{team_id}/rooms", route(map[string]http.HandlerFunc{http.MethodGet: ro(p.handleListRooms), http.MethodPost: ro(p.handleCreateRoom)}))
	api.HandleFunc("/rooms/{room_id}", route(map[string]http.HandlerFunc{http.MethodPatch: ro(p.handleMoveRoom), http.MethodDelete: ro(p.handleDeleteRoom)}))
	cd := p.withCards
	api.HandleFunc("/teams/{team_id}/card-types", route(map[string]http.HandlerFunc{http.MethodGet: cd(p.handleListCardTypes), http.MethodPost: cd(p.handleCreateCardType)}))
	api.HandleFunc("/card-types/{type_id}", route(map[string]http.HandlerFunc{http.MethodPut: cd(p.handlePutCardType), http.MethodDelete: cd(p.handleDeleteCardType)}))
	api.HandleFunc("/card-types/{type_id}/cards", route(map[string]http.HandlerFunc{http.MethodGet: cd(p.handleListCards), http.MethodPost: cd(p.handleCreateCard)}))
	api.HandleFunc("/cards/{card_id}", route(map[string]http.HandlerFunc{http.MethodGet: cd(p.handleGetCard), http.MethodPatch: cd(p.handlePatchCard), http.MethodDelete: cd(p.handleDeleteCard)}))
	sv := p.withSurveys
	api.HandleFunc("/teams/{team_id}/surveys", route(map[string]http.HandlerFunc{http.MethodGet: sv(p.handleListSurveys), http.MethodPost: sv(p.handleCreateSurvey)}))
	api.HandleFunc("/surveys/{survey_id}", route(map[string]http.HandlerFunc{http.MethodGet: sv(p.handleGetSurvey), http.MethodDelete: sv(p.handleDeleteSurvey)}))
	api.HandleFunc("/surveys/{survey_id}/answers", route(map[string]http.HandlerFunc{http.MethodPost: sv(p.handleAnswerSurvey)}))
	api.HandleFunc("/surveys/{survey_id}/results", route(map[string]http.HandlerFunc{http.MethodGet: sv(p.handleSurveyResults)}))
	api.HandleFunc("/surveys/{survey_id}/close", route(map[string]http.HandlerFunc{http.MethodPost: sv(p.handleCloseSurvey)}))
	api.HandleFunc("/telegram", route(map[string]http.HandlerFunc{http.MethodGet: p.handleTelegramStatus, http.MethodDelete: p.handleTelegramUnlink}))
	api.HandleFunc("/telegram/link", route(map[string]http.HandlerFunc{http.MethodPost: p.handleTelegramLink}))
	api.HandleFunc("/projects/{project_id}/github", route(map[string]http.HandlerFunc{http.MethodGet: p.handleGithubStatus, http.MethodPut: p.handleGithubConnect, http.MethodDelete: p.handleGithubDisconnect}))
	return router
}

// route dispatches by HTTP method: an unlisted method gets 405 JSON before
// authentication, a listed one runs behind requireUser. It replaces mux's
// Methods(): in gorilla/mux 1.8.1 a method mismatch on one route is turned
// into a 404 once a later sibling route does not match the path.
func route(handlers map[string]http.HandlerFunc) http.HandlerFunc {
	authed := make(map[string]http.Handler, len(handlers))
	for m, h := range handlers {
		authed[m] = requireUser(h)
	}
	return func(w http.ResponseWriter, r *http.Request) {
		h, ok := authed[r.Method]
		if !ok {
			writeError(w, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		h.ServeHTTP(w, r)
	}
}

func requireUser(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.TrimSpace(r.Header.Get("Mattermost-User-ID")) == "" {
			writeError(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func handlePing(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (p *Plugin) handleTeamAccess(w http.ResponseWriter, r *http.Request) {
	userID := strings.TrimSpace(r.Header.Get("Mattermost-User-ID"))
	if err := p.requireTeamMember(userID, mux.Vars(r)["team_id"]); err != nil {
		pe := err.(*permError) // requireTeamMember returns only *permError
		writeError(w, pe.status, pe.msg)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// writeError writes {"error": msg}. msg must be safe for any client: no paths or SQL errors.
func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
