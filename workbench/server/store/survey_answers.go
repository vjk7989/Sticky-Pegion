package store

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"slices"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxSurveyAnswers     = 1000
	maxSurveyAnswerBytes = 16 << 10
	maxSurveyText        = 1000
	minAnonymousAnswers  = 3
)

// SurveyResults is what a survey's answers add up to. Hidden is "", "open" or
// "few"; Questions is empty unless it is "".
type SurveyResults struct {
	AnswerCount int                    `json:"answer_count"`
	Hidden      string                 `json:"hidden"`
	Questions   []SurveyResultQuestion `json:"questions"`
}

// SurveyResultQuestion holds Options for a "one" or "many" question and Texts
// for a "text" one.
type SurveyResultQuestion struct {
	ID      string               `json:"id"`
	Text    string               `json:"text"`
	Kind    string               `json:"kind"`
	Options []SurveyResultOption `json:"options"`
	Texts   []SurveyResultText   `json:"texts"`
}

// SurveyResultOption counts one option. UserIDs is empty when anonymous.
type SurveyResultOption struct {
	ID      string   `json:"id"`
	Label   string   `json:"label"`
	Count   int      `json:"count"`
	UserIDs []string `json:"user_ids,omitempty"`
}

// SurveyResultText is one written answer. UserID is "" when anonymous.
type SurveyResultText struct {
	Text   string `json:"text"`
	UserID string `json:"user_id,omitempty"`
}

// surveyAnswers validates in against questions and returns what to store.
func surveyAnswers(questions []SurveyQuestion, in map[string][]string) (map[string][]string, error) {
	byID := make(map[string]SurveyQuestion, len(questions))
	for _, q := range questions {
		byID[q.ID] = q
	}
	out := map[string][]string{}
	total := 0
	for id, values := range in {
		q, ok := byID[id]
		if !ok {
			return nil, invalid("answers", "hold an unknown question")
		}
		if len(values) == 0 {
			continue
		}
		if q.Kind != "many" && len(values) > 1 {
			return nil, invalid("answers", "must hold one value for this question")
		}
		if q.Kind == "text" {
			text, err := contactText("answers", values[0], 0, maxSurveyText)
			if err != nil {
				return nil, err
			}
			if text == "" {
				continue
			}
			values = []string{text}
		} else {
			seen := map[string]bool{}
			for _, v := range values {
				if seen[v] || !slices.ContainsFunc(q.Options, func(o SurveyOption) bool { return o.ID == v }) {
					return nil, invalid("answers", "must hold distinct options of the question")
				}
				seen[v] = true
			}
		}
		for _, v := range values {
			total += len(v)
		}
		out[id] = values
	}
	if len(out) == 0 {
		return nil, invalid("answers", "must answer at least one question")
	}
	if total > maxSurveyAnswerBytes {
		return nil, invalid("answers", fmt.Sprintf("must be at most %d bytes in total", maxSurveyAnswerBytes))
	}
	return out, nil
}

// AnswerSurvey saves userID's answers, keyed by question id, once. An anonymous
// survey does not record who wrote them. A closed or full survey, or a second
// answer, is ErrConflict.
func (s *Store) AnswerSurvey(ctx context.Context, surveyID, userID string, answers map[string][]string) (err error) {
	if !model.IsValidId(userID) {
		return invalid("user_id", "must be a valid id")
	}
	defer func() { err = retryable(err) }()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var raw []byte
	var anonymous bool
	var closedAt int64
	if err = tx.QueryRowContext(ctx, `SELECT questions, anonymous, closed_at FROM wb_surveys WHERE id = $1 FOR UPDATE`, surveyID).Scan(&raw, &anonymous, &closedAt); err != nil {
		return notFoundIf(err)
	}
	if closedAt != 0 {
		return fmt.Errorf("%w: survey is closed", ErrConflict)
	}
	var questions []SurveyQuestion
	if err = json.Unmarshal(raw, &questions); err != nil {
		return err
	}
	stored, err := surveyAnswers(questions, answers)
	if err != nil {
		return err
	}
	var n int
	if err = tx.QueryRowContext(ctx, `SELECT count(*) FROM wb_survey_voters WHERE survey_id = $1`, surveyID).Scan(&n); err != nil {
		return err
	}
	if n >= maxSurveyAnswers {
		return fmt.Errorf("%w: a survey takes at most %d answers", ErrConflict, maxSurveyAnswers)
	}
	res, err := tx.ExecContext(ctx, `INSERT INTO wb_survey_voters (survey_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, surveyID, userID)
	if err != nil {
		return err
	}
	added, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if added == 0 {
		return fmt.Errorf("%w: you have already answered", ErrConflict)
	}
	body, err := json.Marshal(stored)
	if err != nil {
		return err
	}
	author := userID
	if anonymous {
		author = ""
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_survey_answers (id, survey_id, user_id, answers) VALUES ($1,$2,$3,$4)`,
		model.NewId(), surveyID, author, body); err != nil {
		return err
	}
	return tx.Commit()
}

// SurveyResults adds up a survey's answers. Only the author may see them; the
// caller checks that.
func (s *Store) SurveyResults(ctx context.Context, id string) (*SurveyResults, error) {
	v, err := s.GetSurvey(ctx, id, "")
	if err != nil {
		return nil, err
	}
	// The order comes from random ids, never from who answered first.
	rows, err := s.db.QueryContext(ctx, `SELECT user_id, answers FROM wb_survey_answers WHERE survey_id = $1 ORDER BY user_id COLLATE "C", id COLLATE "C"`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := &SurveyResults{Questions: []SurveyResultQuestion{}}
	questions := make([]SurveyResultQuestion, len(v.Questions))
	for i, q := range v.Questions {
		questions[i] = SurveyResultQuestion{ID: q.ID, Text: q.Text, Kind: q.Kind, Options: []SurveyResultOption{}, Texts: []SurveyResultText{}}
		for _, o := range q.Options {
			questions[i].Options = append(questions[i].Options, SurveyResultOption{ID: o.ID, Label: o.Label})
		}
	}
	for rows.Next() {
		var userID string
		var raw []byte
		if err := rows.Scan(&userID, &raw); err != nil {
			return nil, err
		}
		var answers map[string][]string
		if err := json.Unmarshal(raw, &answers); err != nil {
			return nil, err
		}
		out.AnswerCount++
		for i := range questions {
			q := &questions[i]
			values := answers[q.ID]
			if q.Kind == "text" {
				for _, text := range values {
					q.Texts = append(q.Texts, SurveyResultText{Text: text, UserID: userID})
				}
				continue
			}
			for j := range q.Options {
				o := &q.Options[j]
				if !slices.Contains(values, o.ID) {
					continue
				}
				o.Count++
				if userID != "" {
					o.UserIDs = append(o.UserIDs, userID)
				}
			}
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	switch {
	case v.Anonymous && v.ClosedAt == 0:
		out.Hidden = "open"
	case v.Anonymous && out.AnswerCount < minAnonymousAnswers:
		out.Hidden = "few"
	default:
		if v.Anonymous {
			for _, q := range questions {
				slices.SortFunc(q.Texts, func(a, b SurveyResultText) int { return cmp.Compare(a.Text, b.Text) })
			}
		}
		out.Questions = questions
	}
	return out, nil
}
