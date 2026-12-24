package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// surveyStore is the part of store.Store the survey handlers use.
type surveyStore interface {
	ListSurveys(ctx context.Context, teamID, userID string) ([]*store.Survey, error)
	GetSurvey(ctx context.Context, id, userID string) (*store.Survey, error)
	CreateSurvey(ctx context.Context, v *store.Survey) error
	AnswerSurvey(ctx context.Context, surveyID, userID string, answers map[string][]string) error
	SurveyResults(ctx context.Context, id string) (*store.SurveyResults, error)
	CloseSurvey(ctx context.Context, id string) error
	DeleteSurvey(ctx context.Context, id string) error
}

// withSurveys answers 503 when the survey store is not configured.
func (p *Plugin) withSurveys(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.surveys == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// surveyAccess validates the id, loads the survey, then checks the user is in
// its team. It writes the error and returns nil on failure.
func (p *Plugin) surveyAccess(w http.ResponseWriter, r *http.Request) *store.Survey {
	id := mux.Vars(r)["survey_id"]
	if !validPathID(w, id, "survey") {
		return nil
	}
	v, err := p.surveys.GetSurvey(r.Context(), id, requestUser(r))
	if err == nil && v == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if !p.teamAccess(w, r, v.TeamID) {
		return nil
	}
	return v
}

// surveyManage is surveyAccess for the author or a team admin.
func (p *Plugin) surveyManage(w http.ResponseWriter, r *http.Request) *store.Survey {
	v := p.surveyAccess(w, r)
	if v == nil {
		return nil
	}
	if user := requestUser(r); v.CreatedBy != user && !p.isTeamAdmin(user, v.TeamID) {
		writeError(w, http.StatusForbidden, "forbidden")
		return nil
	}
	return v
}

type surveyBody struct {
	Title     string                 `json:"title"`
	Anonymous bool                   `json:"anonymous"`
	Questions []store.SurveyQuestion `json:"questions"`
}

type surveyAnswerBody struct {
	Answers map[string][]string `json:"answers"`
}

const maxSurveyBody = 256 << 10

func (p *Plugin) handleListSurveys(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	list, err := p.surveys.ListSurveys(r.Context(), teamID, requestUser(r))
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if list == nil {
		list = []*store.Survey{}
	}
	writeJSON(w, http.StatusOK, list)
}

func (p *Plugin) handleCreateSurvey(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	var body surveyBody
	if !decodeBodyLimit(w, r, &body, true, maxSurveyBody) {
		return
	}
	v := &store.Survey{TeamID: teamID, CreatedBy: requestUser(r), Title: body.Title, Anonymous: body.Anonymous, Questions: body.Questions}
	if err := p.surveys.CreateSurvey(r.Context(), v); err != nil {
		p.writeStoreError(w, err)
		return
	}
	p.notifySurveyAsync(v, v.CreatedBy)
	writeJSON(w, http.StatusCreated, v)
}

func (p *Plugin) handleGetSurvey(w http.ResponseWriter, r *http.Request) {
	if v := p.surveyAccess(w, r); v != nil {
		writeJSON(w, http.StatusOK, v)
	}
}

func (p *Plugin) handleAnswerSurvey(w http.ResponseWriter, r *http.Request) {
	v := p.surveyAccess(w, r)
	if v == nil {
		return
	}
	var body surveyAnswerBody
	if !decodeBodyLimit(w, r, &body, true, maxSurveyBody) {
		return
	}
	if err := p.surveys.AnswerSurvey(r.Context(), v.ID, requestUser(r), body.Answers); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleSurveyResults is for the author alone; team admins are refused too.
func (p *Plugin) handleSurveyResults(w http.ResponseWriter, r *http.Request) {
	v := p.surveyAccess(w, r)
	if v == nil {
		return
	}
	if v.CreatedBy != requestUser(r) {
		writeError(w, http.StatusForbidden, "forbidden")
		return
	}
	results, err := p.surveys.SurveyResults(r.Context(), v.ID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, results)
}

func (p *Plugin) handleCloseSurvey(w http.ResponseWriter, r *http.Request) {
	v := p.surveyManage(w, r)
	if v == nil {
		return
	}
	if err := p.surveys.CloseSurvey(r.Context(), v.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	closed, err := p.surveys.GetSurvey(r.Context(), v.ID, requestUser(r))
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, closed)
}

func (p *Plugin) handleDeleteSurvey(w http.ResponseWriter, r *http.Request) {
	v := p.surveyManage(w, r)
	if v == nil {
		return
	}
	if err := p.surveys.DeleteSurvey(r.Context(), v.ID); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
