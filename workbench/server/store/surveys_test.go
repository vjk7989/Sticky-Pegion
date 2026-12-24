package store

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func newSurvey(t *testing.T, s *Store, team string) *Survey {
	t.Helper()
	v := &Survey{TeamID: team, Title: " Lunch ", CreatedBy: model.NewId(), Questions: []SurveyQuestion{
		{Text: "Where?", Kind: "one", Options: []SurveyOption{{Label: "In"}, {Label: "Out"}}},
		{Text: "Why?", Kind: "text"},
	}}
	require.NoError(t, s.CreateSurvey(context.Background(), v))
	return v
}

func TestSurveyCreateGetList(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team, user := model.NewId(), model.NewId()

	empty, err := s.ListSurveys(ctx, team, user)
	require.NoError(t, err)
	assert.NotNil(t, empty)
	assert.Empty(t, empty)

	v := newSurvey(t, s, team)
	assert.Equal(t, "Lunch", v.Title)
	assert.True(t, model.IsValidId(v.Questions[0].Options[1].ID))
	got, err := s.GetSurvey(ctx, v.ID, user)
	require.NoError(t, err)
	assert.Equal(t, v, got)
	raw, err := json.Marshal(got)
	require.NoError(t, err)
	assert.Contains(t, string(raw), `"kind":"text","options":[]`)

	_, err = s.db.Exec(`INSERT INTO wb_survey_voters (survey_id, user_id) VALUES ($1,$2)`, v.ID, user)
	require.NoError(t, err)
	list, err := s.ListSurveys(ctx, team, user)
	require.NoError(t, err)
	require.Len(t, list, 1)
	assert.Nil(t, list[0].Questions)
	assert.Equal(t, 1, list[0].AnswerCount)
	assert.True(t, list[0].Answered)
	other, err := s.GetSurvey(ctx, v.ID, model.NewId())
	require.NoError(t, err)
	assert.Equal(t, 1, other.AnswerCount)
	assert.False(t, other.Answered)

	sent := &Survey{TeamID: team, Title: "x", CreatedBy: user, Questions: []SurveyQuestion{{ID: model.NewId(), Text: "q", Kind: "text"}}}
	assert.ErrorIs(t, s.CreateSurvey(ctx, sent), ErrInvalid)
	dup := &Survey{TeamID: team, Title: "x", CreatedBy: user, Questions: []SurveyQuestion{{Text: "q", Kind: "many", Options: []SurveyOption{{Label: "A"}, {Label: " a "}}}}}
	assert.ErrorIs(t, s.CreateSurvey(ctx, dup), ErrInvalid)
}

func TestSurveyTeamLimit(t *testing.T) {
	s := newProjectStore(t)
	team := model.NewId()
	for range maxSurveys {
		newSurvey(t, s, team)
	}
	v := &Survey{TeamID: team, Title: "x", CreatedBy: model.NewId(), Questions: []SurveyQuestion{{Text: "q", Kind: "text"}}}
	assert.ErrorIs(t, s.CreateSurvey(context.Background(), v), ErrConflict)
}

func TestSurveyClose(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v := newSurvey(t, s, model.NewId())

	require.NoError(t, s.CloseSurvey(ctx, v.ID))
	_, err := s.db.Exec(`UPDATE wb_surveys SET closed_at = 1 WHERE id = $1`, v.ID)
	require.NoError(t, err)
	require.NoError(t, s.CloseSurvey(ctx, v.ID))
	got, err := s.GetSurvey(ctx, v.ID, v.CreatedBy)
	require.NoError(t, err)
	assert.EqualValues(t, 1, got.ClosedAt)
	assert.ErrorIs(t, s.CloseSurvey(ctx, model.NewId()), ErrNotFound)
}

func TestSurveyDelete(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	v, kept := newSurvey(t, s, team), newSurvey(t, s, team)
	for _, id := range []string{v.ID, v.ID, kept.ID, ""} {
		_, err := s.db.Exec(`INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at, survey_id) VALUES ($1,$1,'survey',$1,1,$2)`, model.NewId(), id)
		require.NoError(t, err)
	}

	require.NoError(t, s.DeleteSurvey(ctx, v.ID))
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM wb_inbox`).Scan(&n))
	assert.Equal(t, 2, n)
	_, err := s.GetSurvey(ctx, v.ID, v.CreatedBy)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, s.DeleteSurvey(ctx, v.ID), ErrNotFound)
}
