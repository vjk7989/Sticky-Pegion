package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- helpers ----

// surveyEdgeStored returns the saved answers of a survey that has just one.
func surveyEdgeStored(t *testing.T, s *Store, id string) map[string][]string {
	t.Helper()
	var raw []byte
	require.NoError(t, s.db.QueryRow(`SELECT answers FROM wb_survey_answers WHERE survey_id = $1`, id).Scan(&raw))
	out := map[string][]string{}
	require.NoError(t, json.Unmarshal(raw, &out))
	return out
}

// surveyEdgeFillAnswers adds n people who each wrote one text.
func surveyEdgeFillAnswers(t *testing.T, s *Store, v *Survey, n int) {
	t.Helper()
	cardEdgeExec(t, s.db, `INSERT INTO wb_survey_voters SELECT $1::text, lpad(i::text, 26, '0') FROM generate_series(1, $2::int) i`, v.ID, n)
	cardEdgeExec(t, s.db, `INSERT INTO wb_survey_answers (id, survey_id, user_id, answers)
		SELECT substr(md5($1::text || i), 1, 26), $1::text, lpad(i::text, 26, '0'), jsonb_build_object($3::text, jsonb_build_array('t' || i)) FROM generate_series(1, $2::int) i`,
		v.ID, n, v.Questions[0].ID)
}

// surveyEdgeAnswers returns n calls that answer v's first question, a text, as
// the given user or as a new person each.
func surveyEdgeAnswers(s *Store, v *Survey, n int, user string) []func() error {
	calls := []func() error{}
	for range n {
		who, answers := user, map[string][]string{v.Questions[0].ID: {"x"}}
		if who == "" {
			who = model.NewId()
		}
		calls = append(calls, func() error { return s.AnswerSurvey(context.Background(), v.ID, who, answers) })
	}
	return calls
}

// surveyEdgeKeys collects every object key of a JSON value.
func surveyEdgeKeys(v any, into map[string]bool) {
	switch x := v.(type) {
	case map[string]any:
		for k, child := range x {
			into[k] = true
			surveyEdgeKeys(child, into)
		}
	case []any:
		for _, child := range x {
			surveyEdgeKeys(child, into)
		}
	}
}

// ---- what an answer may hold ----

func TestSurveyEdgeAnswerRefused(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v := surveyEdgeNew(t, s, false, surveyEdgeChoice("one", "a", "b"), surveyEdgeChoice("many", "a", "b", "c"), surveyEdgeText("q"))
	other := surveyEdgeNew(t, s, false, surveyEdgeChoice("one", "a", "b"))
	one, many, text := v.Questions[0], v.Questions[1], v.Questions[2].ID
	user := model.NewId()
	for name, answers := range map[string]map[string][]string{
		"nil map":                        nil,
		"empty map":                      {},
		"nil lists":                      {one.ID: nil, many.ID: nil, text: nil},
		"all skipped":                    {one.ID: {}, many.ID: {}, text: {""}},
		"only spaces":                    {text: {" \t\n\u00a0"}},
		"unknown question":               {model.NewId(): {"x"}},
		"unknown question, no value":     {text: {"x"}, model.NewId(): nil},
		"empty question id":              {text: {"x"}, "": {"x"}},
		"question of another survey":     {other.Questions[0].ID: {other.Questions[0].Options[0].ID}},
		"unknown option":                 {one.ID: {model.NewId()}},
		"empty option":                   {one.ID: {""}},
		"empty option among several":     {many.ID: {many.Options[0].ID, ""}},
		"option label":                   {one.ID: {"a"}},
		"option id with a space":         {one.ID: {one.Options[0].ID + " "}},
		"option of another question":     {one.ID: {many.Options[0].ID}},
		"option of another, many":        {many.ID: {many.Options[0].ID, one.Options[0].ID}},
		"option of another survey":       {one.ID: {other.Questions[0].Options[0].ID}},
		"two values for one":             {one.ID: {one.Options[0].ID, one.Options[1].ID}},
		"the same value twice for one":   {one.ID: {one.Options[0].ID, one.Options[0].ID}},
		"repeated option":                {many.ID: {many.Options[0].ID, many.Options[1].ID, many.Options[0].ID}},
		"two texts":                      {text: {"x", "y"}},
		"an empty text and a real one":   {text: {"", "y"}},
		"good answer and a bad question": {one.ID: {one.Options[0].ID}, many.ID: {"x"}},
		"NUL":                            {text: {"a\x00b"}},
		"only NUL":                       {text: {"\x00"}},
		"broken UTF-8":                   {text: {"a\xffb"}},
		"broken option id":               {one.ID: {"\xff"}},
	} {
		assert.ErrorIs(t, s.AnswerSurvey(ctx, v.ID, user, answers), ErrInvalid, name)
	}
	good := map[string][]string{text: {"x"}}
	for _, bad := range []string{"", "user", user + "x"} {
		assert.ErrorIs(t, s.AnswerSurvey(ctx, v.ID, bad, good), ErrInvalid, "user %q", bad)
	}
	assert.ErrorIs(t, s.AnswerSurvey(ctx, "", user, good), ErrNotFound)
	assert.Equal(t, []int{0, 0}, surveyEdgeSaved(t, s, v.ID), "a refused answer saves nothing")

	// None of those tries used up the person's one answer.
	assert.NoError(t, s.AnswerSurvey(ctx, v.ID, user, good))
}

func TestSurveyEdgeAnswerStored(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v := surveyEdgeNew(t, s, false, surveyEdgeChoice("one", "a", "b"), surveyEdgeChoice("many", surveyEdgeLabels(20)...), surveyEdgeText("q"))
	one, many, text := v.Questions[0], v.Questions[1], v.Questions[2].ID
	all := []string{}
	for _, o := range many.Options {
		all = append(all, o.ID)
	}
	for name, c := range map[string]struct{ in, want map[string][]string }{
		"one":            {map[string][]string{one.ID: {one.Options[1].ID}}, map[string][]string{one.ID: {one.Options[1].ID}}},
		"one of many":    {map[string][]string{many.ID: {all[19]}}, map[string][]string{many.ID: {all[19]}}},
		"every option":   {map[string][]string{many.ID: all}, map[string][]string{many.ID: all}},
		"skips are left": {map[string][]string{one.ID: nil, many.ID: {}, text: {" x y\n"}}, map[string][]string{text: {"x y"}}},
		"blank text":     {map[string][]string{one.ID: {one.Options[0].ID}, text: {strings.Repeat(" ", 2000)}}, map[string][]string{one.ID: {one.Options[0].ID}}},
		"odd text":       {map[string][]string{text: {`\u0000 "null" <b>`}}, map[string][]string{text: {`\u0000 "null" <b>`}}},
	} {
		sent := surveyEdgeJSON(t, c.in)
		require.NoError(t, s.AnswerSurvey(ctx, v.ID, model.NewId(), c.in), name)
		assert.Equal(t, sent, surveyEdgeJSON(t, c.in), "%s: the caller's map is not changed", name)
		assert.Equal(t, c.want, surveyEdgeStored(t, s, v.ID), name)
		cardEdgeExec(t, s.db, `DELETE FROM wb_survey_answers`)
	}
}

func TestSurveyEdgeAnswerTextLimit(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v := surveyEdgeNew(t, s, false)
	q := v.Questions[0].ID
	want := []string{}
	for _, in := range []string{"x", strings.Repeat("a", 1000), strings.Repeat("日", 1000), strings.Repeat("😀", 1000), " " + strings.Repeat("é", 1000) + "\n"} {
		require.NoError(t, s.AnswerSurvey(ctx, v.ID, model.NewId(), map[string][]string{q: {in}}))
		want = append(want, strings.TrimSpace(in))
	}
	for _, r := range []string{"a", "é", "日", "😀"} {
		assert.ErrorIs(t, s.AnswerSurvey(ctx, v.ID, model.NewId(), map[string][]string{q: {strings.Repeat(r, 1001)}}), ErrInvalid, r)
	}
	got, err := s.SurveyResults(ctx, v.ID)
	require.NoError(t, err)
	texts := []string{}
	for _, x := range got.Questions[0].Texts {
		texts = append(texts, x.Text)
	}
	assert.ElementsMatch(t, want, texts)
}

func TestSurveyEdgeAnswerTotalSize(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	questions := []SurveyQuestion{surveyEdgeChoice("one", "a", "b")}
	for range 5 {
		questions = append(questions, surveyEdgeText("q"))
	}
	v := surveyEdgeNew(t, s, false, questions...)
	// Four texts of 4,000 bytes leave 384 bytes of the 16,384.
	answer := func(last string, pick bool) error {
		in := map[string][]string{v.Questions[5].ID: {last}}
		for _, q := range v.Questions[1:5] {
			in[q.ID] = []string{strings.Repeat("😀", 1000)}
		}
		if pick {
			in[v.Questions[0].ID] = []string{v.Questions[0].Options[0].ID}
		}
		return s.AnswerSurvey(ctx, v.ID, model.NewId(), in)
	}
	assert.NoError(t, answer(strings.Repeat("a", 384), false))
	assert.NoError(t, answer("  "+strings.Repeat("a", 384)+"  ", false), "outer spaces do not count")
	assert.ErrorIs(t, answer(strings.Repeat("a", 385), false), ErrInvalid)
	assert.ErrorIs(t, answer(strings.Repeat("é", 193), false), ErrInvalid, "bytes, not characters")
	assert.NoError(t, answer(strings.Repeat("a", 384-26), true))
	assert.ErrorIs(t, answer(strings.Repeat("a", 385-26), true), ErrInvalid, "a chosen option counts too")
}

// ---- one answer per person ----

func TestSurveyEdgeAnswerOncePerPerson(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	for _, anonymous := range []bool{false, true} {
		v, other := surveyEdgeNew(t, s, anonymous), surveyEdgeNew(t, s, anonymous)
		q, user := v.Questions[0].ID, model.NewId()
		require.NoError(t, s.AnswerSurvey(ctx, v.ID, user, map[string][]string{q: {"first"}}))
		err := s.AnswerSurvey(ctx, v.ID, user, map[string][]string{q: {"second"}})
		assert.ErrorIs(t, err, ErrConflict)
		assert.ErrorContains(t, err, "you have already answered")
		assert.Equal(t, map[string][]string{q: {"first"}}, surveyEdgeStored(t, s, v.ID))
		assert.NoError(t, surveyEdgeAnswers(s, other, 1, user)[0](), "another survey is separate")

		for round := range 4 {
			v = surveyEdgeNew(t, s, anonymous)
			errs := surveyEdgeAtOnce(t, surveyEdgeAnswers(s, v, 10, user)...)
			assert.Equal(t, 1, surveyEdgeWins(t, errs, ErrConflict), "round %d", round)
			assert.Equal(t, []int{1, 1}, surveyEdgeSaved(t, s, v.ID), "round %d", round)
		}
	}
}

func TestSurveyEdgeAnswerFailedInsertLeavesNothing(t *testing.T) {
	s := newProjectStore(t)
	v := surveyEdgeNew(t, s, false)
	answer := surveyEdgeAnswers(s, v, 1, "")[0]
	for _, table := range []string{"wb_survey_answers", "wb_survey_voters"} {
		cardEdgeExec(t, s.db, `ALTER TABLE `+table+` ADD CONSTRAINT survey_edge CHECK (false) NOT VALID`)
		feCheckCode(t, answer(), "23514")
		assert.Equal(t, []int{0, 0}, surveyEdgeSaved(t, s, v.ID), table)
		cardEdgeExec(t, s.db, `ALTER TABLE `+table+` DROP CONSTRAINT survey_edge`)
	}
	require.NoError(t, answer(), "the person can try again")
	assert.Equal(t, []int{1, 1}, surveyEdgeSaved(t, s, v.ID))
}

func TestSurveyEdgeAnswerLimit(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	for round := range 3 {
		v := surveyEdgeNew(t, s, false)
		surveyEdgeFillAnswers(t, s, v, 999)
		errs := surveyEdgeAtOnce(t, surveyEdgeAnswers(s, v, 10, "")...)
		assert.Equal(t, 1, surveyEdgeWins(t, errs, ErrConflict), "round %d", round)
		assert.Equal(t, []int{1000, 1000}, surveyEdgeSaved(t, s, v.ID), "round %d", round)
		assert.ErrorIs(t, surveyEdgeAnswers(s, v, 1, "")[0](), ErrConflict)

		got, err := s.SurveyResults(ctx, v.ID)
		require.NoError(t, err)
		assert.Equal(t, 1000, got.AnswerCount)
		assert.Len(t, got.Questions[0].Texts, 1000)
		assert.NoError(t, surveyEdgeAnswers(s, surveyEdgeNew(t, s, false), 1, "")[0](), "another survey has its own limit")
	}
}

// ---- answering while the survey is closed or deleted ----

func TestSurveyEdgeAnswerWaitsForCloseAndDelete(t *testing.T) {
	s := newProjectStore(t)
	for query, want := range map[string]error{
		`UPDATE wb_surveys SET closed_at = 5 WHERE id = $1`: ErrConflict,
		`DELETE FROM wb_surveys WHERE id = $1`:              ErrNotFound,
	} {
		v := surveyEdgeNew(t, s, false)
		answer := surveyEdgeAnswers(s, v, 1, "")[0]
		var err error
		cardEdgeHeld(t, s, func(tx *sql.Tx) { cardEdgeExec(t, tx, query, v.ID) }, func() { err = answer() })
		assert.ErrorIs(t, err, want)
		assert.Equal(t, []int{0, 0}, surveyEdgeSaved(t, s, v.ID))
	}
}

func TestSurveyEdgeAnswerAgainstClose(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	for round := range 12 {
		v := surveyEdgeNew(t, s, round%2 == 0)
		atClose := -1
		calls := append(surveyEdgeAnswers(s, v, 8, ""), func() error {
			if err := s.CloseSurvey(ctx, v.ID); err != nil {
				return err
			}
			return s.db.QueryRow(`SELECT count(*) FROM wb_survey_answers WHERE survey_id = $1`, v.ID).Scan(&atClose)
		})
		errs := surveyEdgeAtOnce(t, calls...)
		require.NoError(t, errs[8])
		assert.Equal(t, atClose, surveyEdgeWins(t, errs[:8], ErrConflict), "round %d", round)
		assert.Equal(t, []int{atClose, atClose}, surveyEdgeSaved(t, s, v.ID), "round %d: nothing is added once closed", round)
	}
}

func TestSurveyEdgeAnswerAgainstDelete(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	for round := range 12 {
		v := surveyEdgeNew(t, s, round%2 == 0)
		errs := surveyEdgeAtOnce(t, append(surveyEdgeAnswers(s, v, 8, ""), func() error { return s.DeleteSurvey(ctx, v.ID) })...)
		require.NoError(t, errs[8])
		surveyEdgeWins(t, errs[:8], ErrNotFound)
		assert.Equal(t, []int{0, 0}, surveyEdgeSaved(t, s, v.ID), "round %d", round)
	}
}

// ---- results ----

func TestSurveyEdgeResultsAnonymousHidden(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	for n, closed := range []string{
		`{"answer_count":0,"hidden":"few","questions":[]}`,
		`{"answer_count":1,"hidden":"few","questions":[]}`,
		`{"answer_count":2,"hidden":"few","questions":[]}`,
		"",
		"",
	} {
		v := surveyEdgeNew(t, s, true, surveyEdgeText("q"), surveyEdgeChoice("one", "a", "b"))
		for range n {
			require.NoError(t, s.AnswerSurvey(ctx, v.ID, model.NewId(), map[string][]string{v.Questions[1].ID: {v.Questions[1].Options[0].ID}}))
		}
		got, err := s.SurveyResults(ctx, v.ID)
		require.NoError(t, err)
		assert.Equal(t, SurveyResults{AnswerCount: n, Hidden: "open", Questions: []SurveyResultQuestion{}}, *got)

		require.NoError(t, s.CloseSurvey(ctx, v.ID))
		got, err = s.SurveyResults(ctx, v.ID)
		require.NoError(t, err)
		if closed != "" {
			assert.Equal(t, closed, surveyEdgeJSON(t, got))
			continue
		}
		assert.Equal(t, n, got.AnswerCount)
		assert.Empty(t, got.Hidden)
		require.Len(t, got.Questions, 2)
		assert.Equal(t, n, got.Questions[1].Options[0].Count)
		assert.Contains(t, surveyEdgeJSON(t, got), `"kind":"text","options":[],"texts":[]`)
	}
	_, err := s.SurveyResults(ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestSurveyEdgeResultsAnonymousTellNothing(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v := surveyEdgeNew(t, s, true, surveyEdgeText("q1"), surveyEdgeText("q2"), surveyEdgeChoice("many", "z", "y", "x"))
	q1, q2, pick := v.Questions[0].ID, v.Questions[1].ID, v.Questions[2]
	// A person's two texts are at different places in the two sorted lists.
	people := []map[string][]string{
		{q1: {"mango"}, q2: {"delta"}, pick.ID: {pick.Options[2].ID, pick.Options[0].ID}},
		{q1: {"apple"}, q2: {"zulu"}, pick.ID: {pick.Options[2].ID}},
		{q1: {"same"}, q2: {"alpha"}},
		{q1: {"zebra"}, q2: {"bravo"}},
		{q1: {"same"}},
	}
	users := []string{v.CreatedBy}
	run := func(order ...int) *SurveyResults {
		t.Helper()
		cardEdgeExec(t, s.db, `UPDATE wb_surveys SET closed_at = 0 WHERE id = $1`, v.ID)
		cardEdgeExec(t, s.db, `DELETE FROM wb_survey_voters`)
		cardEdgeExec(t, s.db, `DELETE FROM wb_survey_answers`)
		for _, i := range order {
			user := model.NewId()
			users = append(users, user)
			require.NoError(t, s.AnswerSurvey(ctx, v.ID, user, people[i]))
		}
		require.NoError(t, s.CloseSurvey(ctx, v.ID))
		got, err := s.SurveyResults(ctx, v.ID)
		require.NoError(t, err)
		return got
	}
	got := run(0, 1, 2, 3, 4)
	assert.Equal(t, []SurveyResultText{{Text: "apple"}, {Text: "mango"}, {Text: "same"}, {Text: "same"}, {Text: "zebra"}}, got.Questions[0].Texts)
	assert.Equal(t, []SurveyResultText{{Text: "alpha"}, {Text: "bravo"}, {Text: "delta"}, {Text: "zulu"}}, got.Questions[1].Texts)
	assert.Equal(t, []SurveyResultOption{
		{ID: pick.Options[0].ID, Label: "z", Count: 1},
		{ID: pick.Options[1].ID, Label: "y"},
		{ID: pick.Options[2].ID, Label: "x", Count: 2},
	}, got.Questions[2].Options)
	assert.Equal(t, got, run(4, 3, 2, 1, 0), "who came first must not show")
	assert.Equal(t, got, run(2, 0, 4, 1, 3), "who came first must not show")

	// Nothing but the plan's fields, and no id that points at a person or a row.
	raw := surveyEdgeJSON(t, got)
	var parsed any
	require.NoError(t, json.Unmarshal([]byte(raw), &parsed))
	keys, names := map[string]bool{}, []string{}
	surveyEdgeKeys(parsed, keys)
	for k := range keys {
		names = append(names, k)
	}
	assert.ElementsMatch(t, []string{"answer_count", "hidden", "questions", "id", "text", "kind", "options", "texts", "label", "count"}, names)
	assert.NotContains(t, raw, "null")
	var saved, ids string
	require.NoError(t, s.db.QueryRow(`SELECT string_agg(a::text, ' '), string_agg(id, ' ') FROM wb_survey_answers a`).Scan(&saved, &ids))
	for _, u := range users {
		assert.NotContains(t, raw, u)
		assert.NotContains(t, saved, u, "no user id is stored with an answer")
	}
	require.Len(t, strings.Fields(ids), len(people))
	for _, id := range strings.Fields(ids) {
		assert.NotContains(t, raw, id, "an answer id would group a person's answers")
	}
}

func TestSurveyEdgeResultsNamed(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v := surveyEdgeNew(t, s, false, surveyEdgeChoice("one", "z", "m", "a"), surveyEdgeText("why"), surveyEdgeChoice("many", "3", "1", "2"))
	one, why, many := v.Questions[0], v.Questions[1], v.Questions[2]

	// Shown at once: every option with no votes, in the survey's order.
	got, err := s.SurveyResults(ctx, v.ID)
	require.NoError(t, err)
	assert.Zero(t, got.AnswerCount)
	assert.Empty(t, got.Hidden)
	require.Len(t, got.Questions, 3)
	assert.Equal(t, SurveyResultQuestion{ID: one.ID, Text: "pick", Kind: "one", Texts: []SurveyResultText{},
		Options: []SurveyResultOption{{ID: one.Options[0].ID, Label: "z"}, {ID: one.Options[1].ID, Label: "m"}, {ID: one.Options[2].ID, Label: "a"}}}, got.Questions[0])
	assert.Equal(t, SurveyResultQuestion{ID: why.ID, Text: "why", Kind: "text", Options: []SurveyResultOption{}, Texts: []SurveyResultText{}}, got.Questions[1])
	assert.NotContains(t, surveyEdgeJSON(t, got), "null")

	// Answers of another survey must not be mixed in.
	require.NoError(t, surveyEdgeAnswers(s, surveyEdgeNew(t, s, false), 1, "")[0]())

	a, b, c, d := model.NewId(), model.NewId(), model.NewId(), model.NewId()
	for user, in := range map[string]map[string][]string{
		a: {one.ID: {one.Options[2].ID}, why.ID: {"same"}, many.ID: {many.Options[2].ID, many.Options[0].ID}},
		b: {one.ID: {one.Options[2].ID}, why.ID: {"same"}},
		c: {one.ID: {one.Options[0].ID}, many.ID: {many.Options[0].ID}},
		d: {why.ID: {"only text"}},
	} {
		require.NoError(t, s.AnswerSurvey(ctx, v.ID, user, in))
	}
	check := func() {
		t.Helper()
		got, err := s.SurveyResults(ctx, v.ID)
		require.NoError(t, err)
		assert.Equal(t, 4, got.AnswerCount)
		assert.Empty(t, got.Hidden)
		require.Len(t, got.Questions, 3)
		options := func(i int, from SurveyQuestion, want ...[]string) {
			t.Helper()
			require.Len(t, got.Questions[i].Options, len(want))
			for j, users := range want {
				o := got.Questions[i].Options[j]
				assert.Equal(t, from.Options[j], SurveyOption{ID: o.ID, Label: o.Label})
				assert.Equal(t, len(users), o.Count, o.Label)
				assert.ElementsMatch(t, users, o.UserIDs, o.Label)
			}
			assert.Empty(t, got.Questions[i].Texts)
		}
		options(0, one, []string{c}, nil, []string{a, b})
		options(2, many, []string{a, c}, nil, []string{a})
		assert.ElementsMatch(t, []SurveyResultText{{Text: "same", UserID: a}, {Text: "same", UserID: b}, {Text: "only text", UserID: d}}, got.Questions[1].Texts)
		assert.True(t, slices.IsSortedFunc(got.Questions[1].Texts, func(x, y SurveyResultText) int { return strings.Compare(x.UserID, y.UserID) }), "a fixed order")
		assert.NotContains(t, surveyEdgeJSON(t, got), "null")
	}
	check()
	require.NoError(t, s.CloseSurvey(ctx, v.ID))
	check()
}
