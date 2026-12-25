package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io/fs"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- helpers ----

func surveyEdgeChoice(kind string, labels ...string) SurveyQuestion {
	q := SurveyQuestion{Text: "pick", Kind: kind}
	for _, l := range labels {
		q.Options = append(q.Options, SurveyOption{Label: l})
	}
	return q
}

func surveyEdgeText(text string) SurveyQuestion {
	return SurveyQuestion{Text: text, Kind: "text"}
}

func surveyEdgeLabels(n int) []string {
	out := []string{}
	for i := range n {
		out = append(out, fmt.Sprintf("o%d", i))
	}
	return out
}

// surveyEdgeDraft is a valid survey that is not saved yet.
func surveyEdgeDraft(team string, questions ...SurveyQuestion) *Survey {
	if len(questions) == 0 {
		questions = []SurveyQuestion{surveyEdgeText("q")}
	}
	return &Survey{TeamID: team, Title: "Edge", CreatedBy: model.NewId(), Questions: questions}
}

// surveyEdgeNew saves a survey in a team of its own.
func surveyEdgeNew(t *testing.T, s *Store, anonymous bool, questions ...SurveyQuestion) *Survey {
	t.Helper()
	v := surveyEdgeDraft(model.NewId(), questions...)
	v.Anonymous = anonymous
	require.NoError(t, s.CreateSurvey(context.Background(), v))
	return v
}

func surveyEdgeInt(t *testing.T, s *Store, query string, args ...any) int {
	t.Helper()
	var n int
	require.NoError(t, s.db.QueryRow(query, args...).Scan(&n))
	return n
}

// surveyEdgeSaved counts a survey's voters and answers.
func surveyEdgeSaved(t *testing.T, s *Store, id string) []int {
	t.Helper()
	return []int{surveyEdgeInt(t, s, `SELECT count(*) FROM wb_survey_voters WHERE survey_id = $1`, id),
		surveyEdgeInt(t, s, `SELECT count(*) FROM wb_survey_answers WHERE survey_id = $1`, id)}
}

func surveyEdgeFillTeam(t *testing.T, s *Store, team string, n int) {
	t.Helper()
	cardEdgeExec(t, s.db, `INSERT INTO wb_surveys (id, team_id, title, questions, anonymous, created_by, create_at)
		SELECT substr(md5($1::text || i), 1, 26), $1::text, 'fill', '[]', false, $1::text, i FROM generate_series(1, $2::int) i`, team, n)
}

func surveyEdgeJSON(t *testing.T, v any) string {
	t.Helper()
	raw, err := json.Marshal(v)
	require.NoError(t, err)
	return string(raw)
}

// surveyEdgeAtOnce runs every call at the same moment and returns their errors.
func surveyEdgeAtOnce(t *testing.T, calls ...func() error) []error {
	t.Helper()
	errs := make([]error, len(calls))
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i, call := range calls {
		wg.Go(func() {
			<-start
			errs[i] = call()
		})
	}
	close(start)
	mtWithin(t, 10*time.Second, wg.Wait)
	return errs
}

// surveyEdgeWins counts the calls that succeeded; the others must be want.
func surveyEdgeWins(t *testing.T, errs []error, want error) int {
	t.Helper()
	n := 0
	for _, err := range errs {
		if err == nil {
			n++
			continue
		}
		assert.ErrorIs(t, err, want)
	}
	return n
}

// ---- migration 000017 ----

func TestSurveyEdgeMigration(t *testing.T) {
	s := &Store{db: newTestDB(t)}
	ctx := context.Background()
	old := fstest.MapFS{}
	entries, err := fs.ReadDir(migrationFiles, "migrations")
	require.NoError(t, err)
	for _, e := range entries {
		if e.Name() >= "000017" || !strings.HasSuffix(e.Name(), ".sql") {
			continue
		}
		body, err := fs.ReadFile(migrationFiles, "migrations/"+e.Name())
		require.NoError(t, err)
		old[e.Name()] = &fstest.MapFile{Data: body}
	}
	require.NoError(t, migrate(ctx, s.db, old))
	ins := `INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at, read_at) VALUES ($1, $1, $2, $1, 1, $3)`
	kinds := []string{"mention", "reply", "issue", "doc", "event", "card"}
	for i, k := range kinds {
		cardEdgeExec(t, s.db, ins, model.NewId(), k, i%2)
	}
	_, err = s.db.Exec(ins, model.NewId(), "survey", 0)
	feCheckCode(t, err, "23514")
	var before, after string
	dump := `SELECT string_agg((to_jsonb(n) - 'survey_id' - 'comment_id')::text, E'\n' ORDER BY id) FROM wb_inbox n`
	require.NoError(t, s.db.QueryRow(dump).Scan(&before))

	require.NoError(t, s.Migrate(ctx))
	require.NoError(t, s.db.QueryRow(dump).Scan(&after))
	assert.Equal(t, before, after, "old rows are untouched")
	assert.Equal(t, len(kinds), surveyEdgeInt(t, s, `SELECT count(*) FROM wb_inbox WHERE survey_id = ''`))

	for _, k := range append(kinds, "survey") {
		cardEdgeExec(t, s.db, ins, model.NewId(), k, 0)
	}
	for _, k := range []string{"", "Survey", "surveys", "survey ", "other"} {
		_, err = s.db.Exec(ins, model.NewId(), k, 0)
		feCheckCode(t, err, "23514")
	}

	v := surveyEdgeNew(t, s, false)
	require.NoError(t, s.AnswerSurvey(ctx, v.ID, model.NewId(), map[string][]string{v.Questions[0].ID: {"x"}}))
	require.NoError(t, s.Migrate(ctx))
	assert.Equal(t, 1, surveyEdgeInt(t, s, `SELECT count(*) FROM wb_schema_migrations WHERE version = 17`))
	assert.Equal(t, 13, countRows(t, s, "wb_inbox"))
	assert.Equal(t, []int{1, 1}, surveyEdgeSaved(t, s, v.ID), "a second run keeps the data")
}

// Neither table may hold anything, such as a time, that links a voter to an
// answer.
func TestSurveyEdgeTablesHoldNoLink(t *testing.T) {
	s := newProjectStore(t)
	for table, want := range map[string]string{
		"wb_survey_voters":  "survey_id,user_id",
		"wb_survey_answers": "answers,id,survey_id,user_id",
	} {
		var got string
		require.NoError(t, s.db.QueryRow(`SELECT string_agg(column_name, ',' ORDER BY column_name) FROM information_schema.columns
			WHERE table_schema = current_schema() AND table_name = $1`, table).Scan(&got))
		assert.Equal(t, want, got, table)
	}
}

func TestSurveyEdgeTableConstraints(t *testing.T) {
	s := newProjectStore(t)
	id, user := surveyEdgeNew(t, s, false).ID, model.NewId()
	cardEdgeExec(t, s.db, `INSERT INTO wb_survey_voters VALUES ($1, $2)`, id, user)
	_, err := s.db.Exec(`INSERT INTO wb_survey_voters VALUES ($1, $2)`, id, user)
	feCheckCode(t, err, "23505")
	_, err = s.db.Exec(`INSERT INTO wb_survey_voters VALUES ($1, $1)`, model.NewId())
	feCheckCode(t, err, "23503")
	_, err = s.db.Exec(`INSERT INTO wb_survey_answers (id, survey_id, answers) VALUES ($1, $1, '{}')`, model.NewId())
	feCheckCode(t, err, "23503")
}

// ---- creating ----

func TestSurveyEdgeTextLimits(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	places := []struct {
		name string
		max  int
		at   func(*Survey) *string
	}{
		{"title", 128, func(v *Survey) *string { return &v.Title }},
		{"question", 255, func(v *Survey) *string { return &v.Questions[0].Text }},
		{"text question", 255, func(v *Survey) *string { return &v.Questions[1].Text }},
		{"option", 128, func(v *Survey) *string { return &v.Questions[0].Options[1].Label }},
	}
	draft := func() *Survey {
		return surveyEdgeDraft(model.NewId(), surveyEdgeChoice("one", "first", "second"), surveyEdgeText("q"))
	}
	for _, p := range places {
		for in, want := range map[string]string{
			"x":                        "x",
			strings.Repeat("a", p.max): strings.Repeat("a", p.max),
			strings.Repeat("日", p.max): strings.Repeat("日", p.max),
			strings.Repeat("😀", p.max): strings.Repeat("😀", p.max),
			" \t" + strings.Repeat("é", p.max) + "\n": strings.Repeat("é", p.max),
			`a\u0000"<b>\`: `a\u0000"<b>\`,
		} {
			v := draft()
			*p.at(v) = in
			require.NoError(t, s.CreateSurvey(ctx, v), "%s %q", p.name, in)
			got, err := s.GetSurvey(ctx, v.ID, v.CreatedBy)
			require.NoError(t, err)
			assert.Equal(t, want, *p.at(got), p.name)
			assert.Equal(t, v, got, p.name)
		}
		saved := countRows(t, s, "wb_surveys")
		for _, in := range []string{"", " \t\n", strings.Repeat("a", p.max+1), strings.Repeat("日", p.max+1), strings.Repeat("😀", p.max+1), "a\x00b", "\x00", "a\xffb"} {
			v := draft()
			*p.at(v) = in
			assert.ErrorIs(t, s.CreateSurvey(ctx, v), ErrInvalid, "%s %q", p.name, in)
		}
		assert.Equal(t, saved, countRows(t, s, "wb_surveys"), "%s: a refused survey is not saved", p.name)
	}
}

func TestSurveyEdgeQuestionAndOptionCounts(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	questions := func(n, options int) []SurveyQuestion {
		out := []SurveyQuestion{}
		for range n {
			out = append(out, surveyEdgeChoice("many", surveyEdgeLabels(options)...))
		}
		return out
	}
	text := func(options []SurveyOption) []SurveyQuestion {
		return []SurveyQuestion{{Text: "q", Kind: "text", Options: options}}
	}
	for name, qs := range map[string][]SurveyQuestion{
		"1 question":         questions(1, 2),
		"one, 2 options":     {surveyEdgeChoice("one", surveyEdgeLabels(2)...)},
		"one, 20 options":    {surveyEdgeChoice("one", surveyEdgeLabels(20)...)},
		"text, empty list":   text([]SurveyOption{}),
		"same labels, twice": questions(2, 3),
	} {
		assert.NoError(t, s.CreateSurvey(ctx, surveyEdgeDraft(model.NewId(), qs...)), name)
	}
	saved := countRows(t, s, "wb_surveys")
	none := surveyEdgeDraft(model.NewId())
	none.Questions = nil
	assert.ErrorIs(t, s.CreateSurvey(ctx, none), ErrInvalid, "nil questions")
	none.Questions = []SurveyQuestion{}
	assert.ErrorIs(t, s.CreateSurvey(ctx, none), ErrInvalid, "no questions")
	for name, qs := range map[string][]SurveyQuestion{
		"21 questions":     questions(21, 2),
		"one, 0 options":   {surveyEdgeChoice("one")},
		"one, 1 option":    {surveyEdgeChoice("one", "a")},
		"one, 21 options":  {surveyEdgeChoice("one", surveyEdgeLabels(21)...)},
		"many, 1 option":   {surveyEdgeChoice("many", "a")},
		"many, 21 options": {surveyEdgeChoice("many", surveyEdgeLabels(21)...)},
		"text, 1 option":   text([]SurveyOption{{Label: "a"}}),
		"text, 2 options":  text([]SurveyOption{{Label: "a"}, {Label: "b"}}),
		"last one is bad":  append(questions(2, 2), surveyEdgeChoice("one", "a")),
	} {
		assert.ErrorIs(t, s.CreateSurvey(ctx, surveyEdgeDraft(model.NewId(), qs...)), ErrInvalid, name)
	}
	assert.Equal(t, saved, countRows(t, s, "wb_surveys"))

	// The largest survey: every id is its own, and the order is kept.
	v := surveyEdgeNew(t, s, false, questions(20, 20)...)
	got, err := s.GetSurvey(ctx, v.ID, "")
	require.NoError(t, err)
	assert.Equal(t, v, got)
	ids := map[string]bool{}
	for _, q := range got.Questions {
		ids[q.ID] = true
		for i, o := range q.Options {
			ids[o.ID] = true
			assert.Equal(t, fmt.Sprintf("o%d", i), o.Label)
		}
	}
	assert.Len(t, ids, 20+20*20)
	for id := range ids {
		assert.True(t, model.IsValidId(id), id)
	}
}

func TestSurveyEdgeOptionNamesUnique(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	for _, kind := range []string{"one", "many"} {
		for _, pair := range [][2]string{{"a", "a"}, {"Yes", "yES"}, {"a", " a\t"}, {"É", "é"}, {"ЖУК", "жук"}, {"\u00a0A", "a"}} {
			assert.ErrorIs(t, s.CreateSurvey(ctx, surveyEdgeDraft(model.NewId(), surveyEdgeChoice(kind, pair[0], "other", pair[1]))), ErrInvalid, "%s %q", kind, pair)
		}
		assert.NoError(t, s.CreateSurvey(ctx, surveyEdgeDraft(model.NewId(), surveyEdgeChoice(kind, "a", "á", "a b", "ab"))), kind)
	}
}

func TestSurveyEdgeRefusesClientValues(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	id := model.NewId()
	for name, change := range map[string]func(*Survey){
		"survey id":        func(v *Survey) { v.ID = id },
		"question id":      func(v *Survey) { v.Questions[1].ID = id },
		"blank id":         func(v *Survey) { v.Questions[0].ID = " " },
		"option id":        func(v *Survey) { v.Questions[0].Options[1].ID = id },
		"no team":          func(v *Survey) { v.TeamID = "" },
		"bad team":         func(v *Survey) { v.TeamID = "team" },
		"no author":        func(v *Survey) { v.CreatedBy = "" },
		"bad author":       func(v *Survey) { v.CreatedBy = id + "x" },
		"kind empty":       func(v *Survey) { v.Questions[1].Kind = "" },
		"kind upper case":  func(v *Survey) { v.Questions[1].Kind = "Text" },
		"kind with spaces": func(v *Survey) { v.Questions[0].Kind = "one " },
		"kind unknown":     func(v *Survey) { v.Questions[0].Kind = "rating" },
		"kind with NUL":    func(v *Survey) { v.Questions[0].Kind = "one\x00" },
	} {
		v := surveyEdgeDraft(model.NewId(), surveyEdgeChoice("one", "a", "b"), surveyEdgeText("q"))
		change(v)
		assert.ErrorIs(t, s.CreateSurvey(ctx, v), ErrInvalid, name)
	}
	assert.Zero(t, countRows(t, s, "wb_surveys"))

	// What the server owns is overwritten, not trusted.
	v := surveyEdgeDraft(model.NewId())
	v.CreateAt, v.ClosedAt, v.AnswerCount, v.Answered = 1, 2, 3, true
	start := model.GetMillis()
	require.NoError(t, s.CreateSurvey(ctx, v))
	got, err := s.GetSurvey(ctx, v.ID, v.CreatedBy)
	require.NoError(t, err)
	assert.Equal(t, v, got)
	assert.GreaterOrEqual(t, got.CreateAt, start)
	assert.Zero(t, got.ClosedAt)
	assert.Zero(t, got.AnswerCount)
	assert.False(t, got.Answered)
}

func TestSurveyEdgeTeamLimitAtOnce(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	// A slow insert keeps each create open long enough for the others to count.
	cardEdgeExec(t, s.db, `CREATE FUNCTION survey_edge_slow() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.05); RETURN NEW; END $$`)
	cardEdgeExec(t, s.db, `CREATE TRIGGER survey_edge BEFORE INSERT ON wb_surveys FOR EACH ROW WHEN (NEW.title <> 'fill') EXECUTE FUNCTION survey_edge_slow()`)
	for round := range 5 {
		team := model.NewId()
		surveyEdgeFillTeam(t, s, team, 98)
		calls := []func() error{}
		for range 8 {
			v := surveyEdgeDraft(team)
			calls = append(calls, func() error { return s.CreateSurvey(ctx, v) })
		}
		assert.Equal(t, 2, surveyEdgeWins(t, surveyEdgeAtOnce(t, calls...), ErrConflict), "round %d", round)
		list, err := s.ListSurveys(ctx, team, "")
		require.NoError(t, err)
		require.Len(t, list, 100)

		// Another team has its own limit, and a closed survey still counts.
		assert.NoError(t, s.CreateSurvey(ctx, surveyEdgeDraft(model.NewId())))
		require.NoError(t, s.CloseSurvey(ctx, list[0].ID))
		assert.ErrorIs(t, s.CreateSurvey(ctx, surveyEdgeDraft(team)), ErrConflict)
		require.NoError(t, s.DeleteSurvey(ctx, list[0].ID))
		assert.NoError(t, s.CreateSurvey(ctx, surveyEdgeDraft(team)), "deleting frees a place")
	}
}

// ---- reading ----

func TestSurveyEdgeListOrderAndShape(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	empty, err := s.ListSurveys(ctx, model.NewId(), model.NewId())
	require.NoError(t, err)
	assert.Equal(t, "[]", surveyEdgeJSON(t, empty))

	team := model.NewId()
	surveyEdgeFillTeam(t, s, model.NewId(), 3)
	for _, at := range []int{20, 30, 10, 20, 20} {
		v := surveyEdgeDraft(team, surveyEdgeText("secret question"))
		require.NoError(t, s.CreateSurvey(ctx, v))
		cardEdgeExec(t, s.db, `UPDATE wb_surveys SET create_at = $2 WHERE id = $1`, v.ID, at)
	}
	list, err := s.ListSurveys(ctx, team, model.NewId())
	require.NoError(t, err)
	require.Len(t, list, 5, "only this team")
	times := []int64{}
	for _, v := range list {
		assert.Equal(t, team, v.TeamID)
		times = append(times, v.CreateAt)
	}
	assert.Equal(t, []int64{30, 20, 20, 20, 10}, times)
	raw := surveyEdgeJSON(t, list)
	assert.NotContains(t, raw, "question")
	assert.NotContains(t, raw, "null")
}

func TestSurveyEdgeAnsweredPerReader(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team, both, one, nobody := model.NewId(), model.NewId(), model.NewId(), model.NewId()
	named, anonymous := surveyEdgeDraft(team), surveyEdgeDraft(team)
	anonymous.Anonymous = true
	require.NoError(t, s.CreateSurvey(ctx, named))
	require.NoError(t, s.CreateSurvey(ctx, anonymous))
	answer := func(v *Survey, user string) {
		require.NoError(t, s.AnswerSurvey(ctx, v.ID, user, map[string][]string{v.Questions[0].ID: {"x"}}))
	}
	answer(named, both)
	answer(anonymous, both)
	answer(anonymous, one)

	check := func() {
		t.Helper()
		for user, want := range map[string][2]bool{both: {true, true}, one: {false, true}, nobody: {}, named.CreatedBy: {}, "": {}} {
			list, err := s.ListSurveys(ctx, team, user)
			require.NoError(t, err)
			require.Len(t, list, 2)
			if list[0].ID != named.ID {
				list[0], list[1] = list[1], list[0]
			}
			for i, v := range []*Survey{named, anonymous} {
				got, err := s.GetSurvey(ctx, v.ID, user)
				require.NoError(t, err)
				assert.Len(t, got.Questions, 1)
				got.Questions = nil
				assert.Equal(t, got, list[i], "the list and the survey agree")
				assert.Equal(t, i+1, got.AnswerCount)
				assert.Equal(t, want[i], got.Answered, "%s %d", user, i)
			}
		}
	}
	check()
	require.NoError(t, s.CloseSurvey(ctx, named.ID))
	require.NoError(t, s.CloseSurvey(ctx, anonymous.ID))
	check()

	for _, id := range []string{"", model.NewId()} {
		_, err := s.GetSurvey(ctx, id, both)
		assert.ErrorIs(t, err, ErrNotFound)
	}
}

// ---- closing and deleting ----

func TestSurveyEdgeCloseTwice(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v, other := surveyEdgeNew(t, s, false), surveyEdgeNew(t, s, false)
	closedAt := func(id string) int64 {
		got, err := s.GetSurvey(ctx, id, "")
		require.NoError(t, err)
		return got.ClosedAt
	}
	before := model.GetMillis()
	calls := []func() error{}
	for range 6 {
		calls = append(calls, func() error { return s.CloseSurvey(ctx, v.ID) })
	}
	for _, err := range surveyEdgeAtOnce(t, calls...) {
		assert.NoError(t, err)
	}
	first := closedAt(v.ID)
	assert.GreaterOrEqual(t, first, before)
	assert.LessOrEqual(t, first, model.GetMillis())
	time.Sleep(5 * time.Millisecond)
	require.NoError(t, s.CloseSurvey(ctx, v.ID))
	assert.Equal(t, first, closedAt(v.ID))
	assert.Zero(t, closedAt(other.ID), "the other survey stays open")
	assert.ErrorIs(t, s.CloseSurvey(ctx, ""), ErrNotFound)
	require.NoError(t, s.DeleteSurvey(ctx, v.ID))
	assert.ErrorIs(t, s.CloseSurvey(ctx, v.ID), ErrNotFound)
}

func TestSurveyEdgeDelete(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v, kept := surveyEdgeNew(t, s, false), surveyEdgeNew(t, s, true)
	user := model.NewId()
	for _, x := range []*Survey{v, kept} {
		for _, u := range []string{user, model.NewId()} {
			require.NoError(t, s.AnswerSurvey(ctx, x.ID, u, map[string][]string{x.Questions[0].ID: {"x"}}))
		}
	}
	notice := func(survey, kind string, readAt int) {
		cardEdgeExec(t, s.db, `INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at, survey_id, read_at) VALUES ($1,$2,$3,$1,1,$4,$5)`,
			model.NewId(), user, kind, survey, readAt)
	}
	for _, readAt := range []int{0, 7} {
		notice(v.ID, "survey", readAt)
		notice(kept.ID, "survey", readAt)
		notice("", "mention", readAt)
	}
	rest := `SELECT string_agg(n::text, E'\n' ORDER BY id) FROM wb_inbox n WHERE survey_id <> $1`
	var before, after string
	require.NoError(t, s.db.QueryRow(rest, v.ID).Scan(&before))

	// A failure half way leaves everything.
	cardEdgeExec(t, s.db, `CREATE FUNCTION survey_edge_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'edge'; END $$`)
	cardEdgeExec(t, s.db, `CREATE TRIGGER survey_edge BEFORE DELETE ON wb_inbox FOR EACH ROW EXECUTE FUNCTION survey_edge_fail()`)
	require.Error(t, s.DeleteSurvey(ctx, v.ID))
	assert.Equal(t, []int{2, 2}, surveyEdgeSaved(t, s, v.ID))
	assert.Equal(t, 6, countRows(t, s, "wb_inbox"))
	_, err := s.GetSurvey(ctx, v.ID, user)
	require.NoError(t, err)
	cardEdgeExec(t, s.db, `DROP TRIGGER survey_edge ON wb_inbox`)

	require.NoError(t, s.DeleteSurvey(ctx, v.ID))
	assert.Equal(t, []int{0, 0}, surveyEdgeSaved(t, s, v.ID))
	assert.Equal(t, []int{2, 2}, surveyEdgeSaved(t, s, kept.ID))
	assert.Zero(t, surveyEdgeInt(t, s, `SELECT count(*) FROM wb_inbox WHERE survey_id = $1`, v.ID))
	require.NoError(t, s.db.QueryRow(rest, v.ID).Scan(&after))
	assert.Equal(t, before, after, "other notices stay as they were")

	// An empty id must not match the notices that belong to no survey.
	assert.ErrorIs(t, s.DeleteSurvey(ctx, ""), ErrNotFound)
	assert.Equal(t, 4, countRows(t, s, "wb_inbox"))
	_, err = s.SurveyResults(ctx, v.ID)
	assert.ErrorIs(t, err, ErrNotFound)
}

// A notice batch that holds the survey when the delete starts is cleaned up too.
func TestSurveyEdgeDeleteWaitsForNotices(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v := surveyEdgeNew(t, s, false)
	var err error
	cardEdgeHeld(t, s, func(tx *sql.Tx) {
		cardEdgeExec(t, tx, `SELECT 1 FROM wb_surveys WHERE id = $1 FOR SHARE`, v.ID)
		cardEdgeExec(t, tx, `INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at, survey_id) VALUES ($1,$1,'survey',$1,1,$1)`, v.ID)
	}, func() { err = s.DeleteSurvey(ctx, v.ID) })
	require.NoError(t, err)
	assert.Zero(t, countRows(t, s, "wb_inbox"))
}
