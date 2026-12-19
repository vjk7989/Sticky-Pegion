package store

import (
	"context"
	"errors"
	"fmt"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
)

const (
	applicationCols  = `id, team_id, vacancy_id, stage_id, candidate_id, status, created_by, create_at, update_at`
	applicationLimit = 5000

	ApplicationActive   = "active"
	ApplicationHired    = "hired"
	ApplicationRejected = "rejected"
)

// Application is one candidate (a person contact) applying to one vacancy and
// sitting in one stage of it. VacancyID and CandidateID never change.
type Application struct {
	ID          string `json:"id"`
	TeamID      string `json:"team_id"`
	VacancyID   string `json:"vacancy_id"`
	StageID     string `json:"stage_id"`
	CandidateID string `json:"candidate_id"`
	Status      string `json:"status"`
	CreatedBy   string `json:"created_by"`
	CreateAt    int64  `json:"create_at"`
	UpdateAt    int64  `json:"update_at"`
}

// ApplicationPatch updates only the non-nil fields.
type ApplicationPatch struct {
	StageID *string
	Status  *string
}

func scanApplication(sc interface{ Scan(...any) error }) (*Application, error) {
	var a Application
	err := sc.Scan(&a.ID, &a.TeamID, &a.VacancyID, &a.StageID, &a.CandidateID, &a.Status, &a.CreatedBy, &a.CreateAt, &a.UpdateAt)
	return &a, err
}

// lockApplicationRefs validates the application's fields and share-locks the
// vacancy, stage and candidate rows so a concurrent delete cannot orphan it.
func lockApplicationRefs(ctx context.Context, q dbq, a *Application) error {
	switch a.Status {
	case "":
		a.Status = ApplicationActive
	case ApplicationActive, ApplicationHired, ApplicationRejected:
	default:
		return invalid("status", "must be active, hired or rejected")
	}
	var one int
	if !model.IsValidId(a.VacancyID) {
		return invalid("vacancy_id", "must be a vacancy of this team")
	}
	if err := q.QueryRowContext(ctx, `SELECT 1 FROM wb_vacancies WHERE id = $1 AND team_id = $2 FOR SHARE`, a.VacancyID, a.TeamID).Scan(&one); err != nil {
		if notFoundIf(err) == ErrNotFound {
			return invalid("vacancy_id", "must be a vacancy of this team")
		}
		return retryable(err)
	}
	if !model.IsValidId(a.StageID) {
		return invalid("stage_id", "must be a stage of the vacancy")
	}
	if err := q.QueryRowContext(ctx, `SELECT 1 FROM wb_vacancy_stages WHERE id = $1 AND vacancy_id = $2 FOR SHARE`, a.StageID, a.VacancyID).Scan(&one); err != nil {
		if notFoundIf(err) == ErrNotFound {
			return invalid("stage_id", "must be a stage of the vacancy")
		}
		return retryable(err)
	}
	if !model.IsValidId(a.CandidateID) {
		return invalid("candidate_id", "must be a person of this team")
	}
	if err := q.QueryRowContext(ctx, `SELECT 1 FROM wb_contacts WHERE id = $1 AND team_id = $2 AND kind = 'person' FOR SHARE`, a.CandidateID, a.TeamID).Scan(&one); err != nil {
		if notFoundIf(err) == ErrNotFound {
			return invalid("candidate_id", "must be a person of this team")
		}
		return retryable(err)
	}
	return nil
}

// ListApplications returns the team's applications oldest first, never nil.
func (s *Store) ListApplications(ctx context.Context, teamID string) ([]*Application, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+applicationCols+` FROM wb_applications WHERE team_id = $1 ORDER BY create_at, id LIMIT $2`, teamID, applicationLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Application{}
	for rows.Next() {
		a, err := scanApplication(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// GetApplication returns one application.
func (s *Store) GetApplication(ctx context.Context, id string) (*Application, error) {
	a, err := scanApplication(s.db.QueryRowContext(ctx, `SELECT `+applicationCols+` FROM wb_applications WHERE id = $1`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return a, nil
}

// CreateApplication validates a and inserts it. It fills ID and the
// timestamps. A second application of the same candidate to the same vacancy
// is ErrConflict.
func (s *Store) CreateApplication(ctx context.Context, a *Application) error {
	if !model.IsValidId(a.TeamID) {
		return invalid("team_id", "must be a valid id")
	}
	if !model.IsValidId(a.CreatedBy) {
		return invalid("created_by", "must be a valid id")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err = lockApplicationRefs(ctx, tx, a); err != nil {
		return err
	}
	a.ID = model.NewId()
	a.CreateAt = model.GetMillis()
	a.UpdateAt = a.CreateAt
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_applications (`+applicationCols+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
		a.ID, a.TeamID, a.VacancyID, a.StageID, a.CandidateID, a.Status, a.CreatedBy, a.CreateAt, a.UpdateAt); err != nil {
		var pqErr *pq.Error
		if errors.As(err, &pqErr) && pqErr.Code == "23505" {
			return fmt.Errorf("%w: candidate already applied to this vacancy", ErrConflict)
		}
		return retryable(err)
	}
	return tx.Commit()
}

// PatchApplication updates the non-nil fields of an application.
func (s *Store) PatchApplication(ctx context.Context, id string, p ApplicationPatch) (*Application, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	a, err := scanApplication(tx.QueryRowContext(ctx, `SELECT `+applicationCols+` FROM wb_applications WHERE id = $1 FOR UPDATE`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	if p.StageID != nil {
		a.StageID = *p.StageID
	}
	if p.Status != nil {
		a.Status = *p.Status
	}
	if err = lockApplicationRefs(ctx, tx, a); err != nil {
		return nil, err
	}
	a.UpdateAt = model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_applications SET stage_id=$2, status=$3, update_at=$4 WHERE id=$1`,
		a.ID, a.StageID, a.Status, a.UpdateAt); err != nil {
		return nil, retryable(err)
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return a, nil
}

// DeleteApplication deletes an application.
func (s *Store) DeleteApplication(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM wb_applications WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return ErrNotFound
	}
	return nil
}
