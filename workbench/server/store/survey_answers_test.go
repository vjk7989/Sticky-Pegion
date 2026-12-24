package store

import (
	"context"
	"encoding/json"
	"sync"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSurveyResultsNamed(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v := newSurvey(t, s, model.NewId())
	where, why, out := v.Questions[0].ID, v.Questions[1].ID, v.Questions[0].Options[1].ID
	user := model.NewId()

	assert.ErrorIs(t, s.AnswerSurvey(ctx, v.ID, user, map[string][]string{why: {"  "}, where: {}}), ErrInvalid)
	require.NoError(t, s.AnswerSurvey(ctx, v.ID, user, map[string][]string{where: {out}, why: {" sun "}}))
	assert.ErrorIs(t, s.AnswerSurvey(ctx, v.ID, user, map[string][]string{where: {out}}), ErrConflict)

	got, err := s.SurveyResults(ctx, v.ID)
	require.NoError(t, err)
	assert.Equal(t, 1, got.AnswerCount)
	assert.Empty(t, got.Hidden)
	assert.Zero(t, got.Questions[0].Options[0].Count)
	assert.Equal(t, []string{user}, got.Questions[0].Options[1].UserIDs)
	assert.Equal(t, []SurveyResultText{{Text: "sun", UserID: user}}, got.Questions[1].Texts)
	raw, err := json.Marshal(got)
	require.NoError(t, err)
	assert.NotContains(t, string(raw), "null")

	require.NoError(t, s.CloseSurvey(ctx, v.ID))
	assert.ErrorIs(t, s.AnswerSurvey(ctx, v.ID, model.NewId(), map[string][]string{where: {out}}), ErrConflict)
	assert.ErrorIs(t, s.AnswerSurvey(ctx, model.NewId(), user, nil), ErrNotFound)
}

func TestSurveyResultsAnonymous(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v := &Survey{TeamID: model.NewId(), Title: "t", Anonymous: true, CreatedBy: model.NewId(), Questions: []SurveyQuestion{
		{Text: "q", Kind: "text"},
		{Text: "o", Kind: "one", Options: []SurveyOption{{Label: "a"}, {Label: "b"}}},
	}}
	require.NoError(t, s.CreateSurvey(ctx, v))
	q, o, a := v.Questions[0].ID, v.Questions[1].ID, v.Questions[1].Options[0].ID
	answer := func(text string) {
		require.NoError(t, s.AnswerSurvey(ctx, v.ID, model.NewId(), map[string][]string{q: {text}, o: {a}}))
	}
	hidden := func(want string, count int) {
		got, err := s.SurveyResults(ctx, v.ID)
		require.NoError(t, err)
		assert.Equal(t, &SurveyResults{AnswerCount: count, Hidden: want, Questions: []SurveyResultQuestion{}}, got)
	}

	answer("c")
	answer("a")
	hidden("open", 2)
	require.NoError(t, s.CloseSurvey(ctx, v.ID))
	hidden("few", 2)
	_, err := s.db.Exec(`UPDATE wb_surveys SET closed_at = 0 WHERE id = $1`, v.ID)
	require.NoError(t, err)
	answer("b")
	require.NoError(t, s.CloseSurvey(ctx, v.ID))

	got, err := s.SurveyResults(ctx, v.ID)
	require.NoError(t, err)
	assert.Equal(t, []SurveyResultText{{Text: "a"}, {Text: "b"}, {Text: "c"}}, got.Questions[0].Texts)
	assert.Equal(t, 3, got.Questions[1].Options[0].Count)
	raw, err := json.Marshal(got)
	require.NoError(t, err)
	assert.NotContains(t, string(raw), "user_id")
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM wb_survey_answers WHERE user_id <> ''`).Scan(&n))
	assert.Zero(t, n)
}

func TestSurveyAnswerTwiceAtOnce(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v := newSurvey(t, s, model.NewId())
	answers := map[string][]string{v.Questions[1].ID: {"x"}}
	user := model.NewId()

	errs := make([]error, 2)
	var wg sync.WaitGroup
	for i := range errs {
		wg.Go(func() { errs[i] = s.AnswerSurvey(ctx, v.ID, user, answers) })
	}
	wg.Wait()

	if errs[0] != nil {
		errs[0], errs[1] = errs[1], errs[0]
	}
	require.NoError(t, errs[0])
	assert.ErrorIs(t, errs[1], ErrConflict)
	var voters, rows int
	require.NoError(t, s.db.QueryRow(`SELECT (SELECT count(*) FROM wb_survey_voters), (SELECT count(*) FROM wb_survey_answers)`).Scan(&voters, &rows))
	assert.Equal(t, 1, voters)
	assert.Equal(t, 1, rows)
}
