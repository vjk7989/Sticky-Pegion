package store

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxSurveys         = 100
	maxSurveyQuestions = 20
	maxSurveyOptions   = 20
)

var surveyKinds = []string{"one", "many", "text"}

// SurveyOption is one choice of a "one" or "many" question.
type SurveyOption struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

// SurveyQuestion is one question of a survey.
type SurveyQuestion struct {
	ID      string         `json:"id"`
	Text    string         `json:"text"`
	Kind    string         `json:"kind"`
	Options []SurveyOption `json:"options"`
}

// Survey is a team's set of questions. ClosedAt is 0 while it is open.
// Answered is about the user it was read for. Lists carry no Questions.
type Survey struct {
	ID          string           `json:"id"`
	TeamID      string           `json:"team_id"`
	Title       string           `json:"title"`
	Questions   []SurveyQuestion `json:"questions,omitempty"`
	Anonymous   bool             `json:"anonymous"`
	CreatedBy   string           `json:"created_by"`
	CreateAt    int64            `json:"create_at"`
	ClosedAt    int64            `json:"closed_at"`
	AnswerCount int              `json:"answer_count"`
	Answered    bool             `json:"answered"`
}

// surveySelect takes the reading user's id as $1.
const surveySelect = `SELECT s.id, s.team_id, s.title, s.anonymous, s.created_by, s.create_at, s.closed_at,
	(SELECT count(*) FROM wb_survey_voters v WHERE v.survey_id = s.id),
	EXISTS (SELECT 1 FROM wb_survey_voters v WHERE v.survey_id = s.id AND v.user_id = $1)`

func scanSurvey(sc interface{ Scan(...any) error }, extra ...any) (*Survey, error) {
	var v Survey
	err := sc.Scan(append([]any{&v.ID, &v.TeamID, &v.Title, &v.Anonymous, &v.CreatedBy, &v.CreateAt, &v.ClosedAt, &v.AnswerCount, &v.Answered}, extra...)...)
	return &v, err
}

// normalizeSurvey trims and validates the title and questions and assigns their ids.
func normalizeSurvey(v *Survey) error {
	var err error
	if v.Title, err = contactText("title", v.Title, 1, 128); err != nil {
		return err
	}
	if len(v.Questions) < 1 || len(v.Questions) > maxSurveyQuestions {
		return invalid("questions", fmt.Sprintf("must hold 1-%d entries", maxSurveyQuestions))
	}
	none := map[string]bool{}
	for i := range v.Questions {
		q := &v.Questions[i]
		if _, err = cardID("questions", &q.ID, none); err != nil {
			return err
		}
		if q.Text, err = contactText("questions", q.Text, 1, 255); err != nil {
			return err
		}
		if !slices.Contains(surveyKinds, q.Kind) {
			return invalid("kind", "must be one of "+strings.Join(surveyKinds, ", "))
		}
		if q.Kind == "text" && len(q.Options) > 0 {
			return invalid("options", "are not allowed for a text question")
		}
		if q.Kind != "text" && (len(q.Options) < 2 || len(q.Options) > maxSurveyOptions) {
			return invalid("options", fmt.Sprintf("must hold 2-%d entries", maxSurveyOptions))
		}
		if q.Options == nil {
			q.Options = []SurveyOption{}
		}
		labels := map[string]bool{}
		for j := range q.Options {
			o := &q.Options[j]
			if _, err = cardID("options", &o.ID, none); err != nil {
				return err
			}
			if o.Label, err = contactText("options", o.Label, 1, 128); err != nil {
				return err
			}
			if labels[strings.ToLower(o.Label)] {
				return invalid("options", "must be unique")
			}
			labels[strings.ToLower(o.Label)] = true
		}
	}
	return nil
}

// CreateSurvey validates v and inserts it as open and unanswered. It assigns
// every id (a sent one is ErrInvalid). A team at its limit is ErrConflict.
func (s *Store) CreateSurvey(ctx context.Context, v *Survey) (err error) {
	if !model.IsValidId(v.TeamID) {
		return invalid("team_id", "must be a valid id")
	}
	if !model.IsValidId(v.CreatedBy) {
		return invalid("created_by", "must be a valid id")
	}
	if v.ID != "" {
		return invalid("id", "must be empty")
	}
	if err = normalizeSurvey(v); err != nil {
		return err
	}
	questions, err := json.Marshal(v.Questions)
	if err != nil {
		return err
	}
	defer func() { err = retryable(err) }()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	// The team lock keeps concurrent creates from passing the limit together.
	if _, err = tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtext('wb_surveys:' || $1))`, v.TeamID); err != nil {
		return err
	}
	var n int
	if err = tx.QueryRowContext(ctx, `SELECT count(*) FROM wb_surveys WHERE team_id = $1`, v.TeamID).Scan(&n); err != nil {
		return err
	}
	if n >= maxSurveys {
		return fmt.Errorf("%w: a team has at most %d surveys", ErrConflict, maxSurveys)
	}
	v.ID, v.CreateAt = model.NewId(), model.GetMillis()
	v.ClosedAt, v.AnswerCount, v.Answered = 0, 0, false
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_surveys (id, team_id, title, questions, anonymous, created_by, create_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
		v.ID, v.TeamID, v.Title, questions, v.Anonymous, v.CreatedBy, v.CreateAt); err != nil {
		return err
	}
	return tx.Commit()
}

// ListSurveys returns a team's surveys, newest first, as read by userID.
func (s *Store) ListSurveys(ctx context.Context, teamID, userID string) ([]*Survey, error) {
	rows, err := s.db.QueryContext(ctx, surveySelect+` FROM wb_surveys s WHERE s.team_id = $2 ORDER BY s.create_at DESC, s.id DESC`, userID, teamID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Survey{}
	for rows.Next() {
		v, err := scanSurvey(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// GetSurvey returns one survey with its questions, as read by userID.
func (s *Store) GetSurvey(ctx context.Context, id, userID string) (*Survey, error) {
	var questions []byte
	v, err := scanSurvey(s.db.QueryRowContext(ctx, surveySelect+`, s.questions FROM wb_surveys s WHERE s.id = $2`, userID, id), &questions)
	if err != nil {
		return nil, notFoundIf(err)
	}
	return v, json.Unmarshal(questions, &v.Questions)
}

// CloseSurvey stops a survey taking answers. Closing again keeps the first time.
func (s *Store) CloseSurvey(ctx context.Context, id string) error {
	var one int
	return notFoundIf(s.db.QueryRowContext(ctx, `UPDATE wb_surveys SET closed_at = CASE WHEN closed_at = 0 THEN $2 ELSE closed_at END WHERE id = $1 RETURNING 1`,
		id, model.GetMillis()).Scan(&one))
}

// DeleteSurvey deletes a survey, its answers and its Inbox notices.
func (s *Store) DeleteSurvey(ctx context.Context, id string) (err error) {
	defer func() { err = retryable(err) }()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	// The survey row goes first: a notice batch still being written locks it,
	// so it either finishes before this or finds no survey.
	var one int
	if err = tx.QueryRowContext(ctx, `DELETE FROM wb_surveys WHERE id = $1 RETURNING 1`, id).Scan(&one); err != nil {
		return notFoundIf(err)
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_inbox WHERE survey_id = $1`, id); err != nil {
		return err
	}
	return tx.Commit()
}
