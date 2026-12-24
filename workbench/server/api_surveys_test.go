package main

import (
	"context"
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

type fakeSurveys struct {
	survey   store.Survey
	err      error
	created  *store.Survey
	answered string
	answers  map[string][]string
	closed   string
	deleted  string
}

func (f *fakeSurveys) ListSurveys(context.Context, string, string) ([]*store.Survey, error) {
	return nil, f.err
}

func (f *fakeSurveys) GetSurvey(_ context.Context, id, _ string) (*store.Survey, error) {
	if id != f.survey.ID {
		return nil, store.ErrNotFound
	}
	v := f.survey
	return &v, nil
}

func (f *fakeSurveys) CreateSurvey(_ context.Context, v *store.Survey) error {
	f.created = v
	return f.err
}

func (f *fakeSurveys) AnswerSurvey(_ context.Context, _, userID string, answers map[string][]string) error {
	f.answered, f.answers = userID, answers
	return f.err
}

func (f *fakeSurveys) SurveyResults(context.Context, string) (*store.SurveyResults, error) {
	return &store.SurveyResults{Questions: []store.SurveyResultQuestion{}}, f.err
}

func (f *fakeSurveys) CloseSurvey(_ context.Context, id string) error {
	f.closed = id
	return f.err
}

func (f *fakeSurveys) DeleteSurvey(_ context.Context, id string) error {
	f.deleted = id
	return f.err
}

var surveyID = model.NewId()

// surveyPlugin has a survey by u1; u2 is a plain member, u3 a team admin.
func surveyPlugin(t *testing.T) (*Plugin, *fakeSurveys) {
	t.Helper()
	p, api := apiPlugin(t)
	fs := &fakeSurveys{survey: store.Survey{ID: surveyID, TeamID: teamID, CreatedBy: "u1"}}
	p.surveys = fs
	p.store = &fakeStore{}
	for _, u := range []string{"u1", "u2", "u3"} {
		api.On("HasPermissionToTeam", u, teamID, model.PermissionViewTeam).Return(true).Maybe()
		api.On("HasPermissionToTeam", u, teamID, model.PermissionManageTeam).Return(u == "u3").Maybe()
	}
	api.On("HasPermissionToTeam", "gone", teamID, model.PermissionViewTeam).Return(false).Maybe()
	return p, fs
}

var (
	surveysPath = "/api/v1/teams/" + teamID + "/surveys"
	surveyPath  = "/api/v1/surveys/" + surveyID
)

func TestSurveyAPIRoutes(t *testing.T) {
	p, fs := surveyPlugin(t)
	rec := projReq(p, "GET", surveysPath, "u2", "")
	assert.Equal(t, 200, rec.Code)
	assert.JSONEq(t, `[]`, rec.Body.String())
	require.Equal(t, 201, projReq(p, "POST", surveysPath, "u2", `{"title":"t","anonymous":true,"questions":[{"text":"q","kind":"text"}]}`).Code)
	assert.Equal(t, teamID, fs.created.TeamID)
	assert.Equal(t, "u2", fs.created.CreatedBy)
	assert.True(t, fs.created.Anonymous)
	assert.Equal(t, 200, projReq(p, "GET", surveyPath, "u2", "").Code)
	assert.Equal(t, 204, projReq(p, "POST", surveyPath+"/answers", "u2", `{"answers":{"q":["x"]}}`).Code)
	assert.Equal(t, "u2", fs.answered)
	assert.Equal(t, map[string][]string{"q": {"x"}}, fs.answers)
	assert.Equal(t, 200, projReq(p, "GET", surveyPath+"/results", "u1", "").Code)
	assert.Equal(t, 200, projReq(p, "POST", surveyPath+"/close", "u1", "").Code)
	assert.Equal(t, surveyID, fs.closed)
	assert.Equal(t, 204, projReq(p, "DELETE", surveyPath, "u3", "").Code)
	assert.Equal(t, surveyID, fs.deleted)
}

func TestSurveyAPIRefusals(t *testing.T) {
	p, fs := surveyPlugin(t)
	for _, c := range []struct {
		method, path, user, body string
		code                     int
	}{
		{"GET", surveyPath + "/results", "u2", "", 403},
		{"GET", surveyPath + "/results", "u3", "", 403},
		{"POST", surveyPath + "/close", "u2", "", 403},
		{"DELETE", surveyPath, "u2", "", 403},
		{"GET", surveysPath, "gone", "", 403},
		{"POST", surveysPath, "gone", `{}`, 403},
		{"POST", surveyPath + "/answers", "gone", `{}`, 403},
		{"POST", surveysPath, "u1", `{"title":"t","team_id":"x"}`, 400},
		{"POST", surveysPath, "u1", `{"title":"t","created_by":"u2"}`, 400},
		{"POST", surveyPath + "/answers", "u1", `{"answers":{},"user_id":"u2"}`, 400},
		{"POST", surveysPath, "u1", `{"title":"` + strings.Repeat("a", 256<<10) + `"}`, 413},
		{"GET", "/api/v1/surveys/bad", "u1", "", 400},
		{"DELETE", "/api/v1/surveys/" + model.NewId(), "u1", "", 404},
	} {
		assert.Equal(t, c.code, projReq(p, c.method, c.path, c.user, c.body).Code, "%s %s %s %.80s", c.method, c.path, c.user, c.body)
	}
	assert.Nil(t, fs.created)
	assert.Empty(t, fs.answered+fs.closed+fs.deleted)

	fs.err = store.ErrConflict
	assert.Equal(t, 409, projReq(p, "POST", surveyPath+"/answers", "u2", `{"answers":{}}`).Code)

	// An author who has left the team.
	fs.survey.CreatedBy = "gone"
	assert.Equal(t, 403, projReq(p, "GET", surveyPath+"/results", "gone", "").Code)

	p.surveys = nil
	assert.Equal(t, 503, projReq(p, "GET", surveysPath, "u1", "").Code)
}
