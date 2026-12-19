package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
)

const (
	vacancyCols  = `id, team_id, title, department_id, hiring_manager_id, status, created_by, create_at, update_at`
	vacancyLimit = 200

	VacancyOpen   = "open"
	VacancyClosed = "closed"
)

// VacancyStage is one ordered hiring step of a vacancy. Position is the array index.
type VacancyStage struct {
	ID        string `json:"id"`
	VacancyID string `json:"vacancy_id"`
	Name      string `json:"name"`
	Position  int    `json:"position"`
}

// Vacancy is an open position with its own ordered list of hiring stages.
type Vacancy struct {
	ID              string          `json:"id"`
	TeamID          string          `json:"team_id"`
	Title           string          `json:"title"`
	DepartmentID    string          `json:"department_id"`
	HiringManagerID string          `json:"hiring_manager_id"`
	Status          string          `json:"status"`
	Stages          []*VacancyStage `json:"stages"`
	CreatedBy       string          `json:"created_by"`
	CreateAt        int64           `json:"create_at"`
	UpdateAt        int64           `json:"update_at"`
}

func scanVacancy(sc interface{ Scan(...any) error }) (*Vacancy, error) {
	v := Vacancy{Stages: []*VacancyStage{}}
	err := sc.Scan(&v.ID, &v.TeamID, &v.Title, &v.DepartmentID, &v.HiringManagerID, &v.Status, &v.CreatedBy, &v.CreateAt, &v.UpdateAt)
	return &v, err
}

// normalizeVacancy trims and validates the title, status and stage names of v.
// Stage ids are left as given.
func normalizeVacancy(v *Vacancy) error {
	var err error
	if v.Title, err = contactText("title", v.Title, 1, 255); err != nil {
		return err
	}
	switch v.Status {
	case "":
		v.Status = VacancyOpen
	case VacancyOpen, VacancyClosed:
	default:
		return invalid("status", "must be open or closed")
	}
	if v.DepartmentID != "" && !model.IsValidId(v.DepartmentID) {
		return invalid("department_id", "must be empty or a valid id")
	}
	if v.HiringManagerID != "" && !model.IsValidId(v.HiringManagerID) {
		return invalid("hiring_manager_id", "must be empty or a valid id")
	}
	if len(v.Stages) < 1 || len(v.Stages) > maxStages {
		return invalid("stages", fmt.Sprintf("must have 1-%d entries", maxStages))
	}
	seen := map[string]bool{}
	for _, st := range v.Stages {
		if st == nil {
			return invalid("stages", "must not contain null")
		}
		if st.Name, err = contactText("stage name", st.Name, 1, 64); err != nil {
			return err
		}
		k := strings.ToLower(st.Name)
		if seen[k] {
			return invalid("stage name", "must be unique within the vacancy")
		}
		seen[k] = true
	}
	return nil
}

// lockVacancyDept share-locks the vacancy's department so a concurrent delete
// cannot orphan it. An empty id passes.
func lockVacancyDept(ctx context.Context, q dbq, teamID, deptID string) error {
	if deptID == "" {
		return nil
	}
	var one int
	if err := q.QueryRowContext(ctx, `SELECT 1 FROM wb_departments WHERE id = $1 AND team_id = $2 FOR SHARE`, deptID, teamID).Scan(&one); err != nil {
		if notFoundIf(err) == ErrNotFound {
			return invalid("department_id", "must be a department of this team")
		}
		return retryable(err)
	}
	return nil
}

func loadVacancyStages(ctx context.Context, q dbq, vacancies []*Vacancy) error {
	if len(vacancies) == 0 {
		return nil
	}
	ids := make([]string, len(vacancies))
	byID := make(map[string]*Vacancy, len(vacancies))
	for i, v := range vacancies {
		ids[i] = v.ID
		byID[v.ID] = v
	}
	rows, err := q.QueryContext(ctx, `SELECT id, vacancy_id, name, position FROM wb_vacancy_stages WHERE vacancy_id = ANY($1) ORDER BY vacancy_id, position`, pq.Array(ids))
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var st VacancyStage
		if err := rows.Scan(&st.ID, &st.VacancyID, &st.Name, &st.Position); err != nil {
			return err
		}
		byID[st.VacancyID].Stages = append(byID[st.VacancyID].Stages, &st)
	}
	return rows.Err()
}

// ListVacancies returns a team's vacancies (at most 200) with their stages.
func (s *Store) ListVacancies(ctx context.Context, teamID string) ([]*Vacancy, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+vacancyCols+` FROM wb_vacancies WHERE team_id = $1 ORDER BY lower(title) COLLATE "C", id LIMIT $2`, teamID, vacancyLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Vacancy{}
	for rows.Next() {
		v, err := scanVacancy(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	if err = loadVacancyStages(ctx, s.db, out); err != nil {
		return nil, err
	}
	return out, nil
}

// GetVacancy returns one vacancy with its stages.
func (s *Store) GetVacancy(ctx context.Context, id string) (*Vacancy, error) {
	v, err := scanVacancy(s.db.QueryRowContext(ctx, `SELECT `+vacancyCols+` FROM wb_vacancies WHERE id = $1`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	if err = loadVacancyStages(ctx, s.db, []*Vacancy{v}); err != nil {
		return nil, err
	}
	return v, nil
}

// CreateVacancy validates v and inserts it with its stages (Stages[i].Name is
// used; ids and positions are assigned). It fills ID, the timestamps and the
// stage fields.
func (s *Store) CreateVacancy(ctx context.Context, v *Vacancy) error {
	if !model.IsValidId(v.TeamID) {
		return invalid("team_id", "must be a valid id")
	}
	if !model.IsValidId(v.CreatedBy) {
		return invalid("created_by", "must be a valid id")
	}
	if err := normalizeVacancy(v); err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err = lockVacancyDept(ctx, tx, v.TeamID, v.DepartmentID); err != nil {
		return err
	}
	v.ID = model.NewId()
	v.CreateAt = model.GetMillis()
	v.UpdateAt = v.CreateAt
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_vacancies (`+vacancyCols+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
		v.ID, v.TeamID, v.Title, v.DepartmentID, v.HiringManagerID, v.Status, v.CreatedBy, v.CreateAt, v.UpdateAt); err != nil {
		return retryable(err)
	}
	for i, st := range v.Stages {
		st.ID, st.VacancyID, st.Position = model.NewId(), v.ID, i
		if _, err = tx.ExecContext(ctx, `INSERT INTO wb_vacancy_stages (id, vacancy_id, name, position, create_at, update_at) VALUES ($1,$2,$3,$4,$5,$5)`,
			st.ID, v.ID, st.Name, i, v.CreateAt); err != nil {
			return retryable(err)
		}
	}
	return tx.Commit()
}

func stageHasApplications(ctx context.Context, tx *sql.Tx, stageID string) (bool, error) {
	var one int
	err := tx.QueryRowContext(ctx, `SELECT 1 FROM wb_applications WHERE stage_id = $1 LIMIT 1`, stageID).Scan(&one)
	if err == sql.ErrNoRows {
		return false, nil
	}
	return err == nil, err
}

// PutVacancy replaces a vacancy's title, department, hiring manager, status and
// stage list from in. A stage with an id of this vacancy is kept (renamed,
// moved); a stage without id is new; a current stage that is missing is deleted
// unless an application is in it (ErrConflict).
func (s *Store) PutVacancy(ctx context.Context, id string, in *Vacancy) (*Vacancy, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	v, err := scanVacancy(tx.QueryRowContext(ctx, `SELECT `+vacancyCols+` FROM wb_vacancies WHERE id = $1 FOR UPDATE`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	if err = normalizeVacancy(in); err != nil {
		return nil, err
	}
	if err = lockVacancyDept(ctx, tx, v.TeamID, in.DepartmentID); err != nil {
		return nil, err
	}
	if err = loadVacancyStages(ctx, tx, []*Vacancy{v}); err != nil {
		return nil, err
	}
	current := make(map[string]bool, len(v.Stages))
	for _, st := range v.Stages {
		current[st.ID] = true
	}
	kept := map[string]bool{}
	for _, st := range in.Stages {
		if st.ID == "" {
			continue
		}
		if !current[st.ID] || kept[st.ID] {
			return nil, invalid("stages", "id must be a distinct current stage of this vacancy")
		}
		kept[st.ID] = true
	}
	for _, old := range v.Stages {
		if kept[old.ID] {
			continue
		}
		has, err := stageHasApplications(ctx, tx, old.ID)
		if err != nil {
			return nil, retryable(err)
		}
		if has {
			return nil, fmt.Errorf("%w: stage has applications", ErrConflict)
		}
		if _, err = tx.ExecContext(ctx, `DELETE FROM wb_vacancy_stages WHERE id = $1`, old.ID); err != nil {
			return nil, retryable(err)
		}
	}
	now := model.GetMillis()
	for i, st := range in.Stages {
		if st.ID == "" {
			st.ID = model.NewId()
			_, err = tx.ExecContext(ctx, `INSERT INTO wb_vacancy_stages (id, vacancy_id, name, position, create_at, update_at) VALUES ($1,$2,$3,$4,$5,$5)`, st.ID, id, st.Name, i, now)
		} else {
			_, err = tx.ExecContext(ctx, `UPDATE wb_vacancy_stages SET name=$2, position=$3, update_at=$4 WHERE id=$1`, st.ID, st.Name, i, now)
		}
		if err != nil {
			return nil, retryable(err)
		}
		st.VacancyID, st.Position = id, i
	}
	v.Title, v.DepartmentID, v.HiringManagerID, v.Status, v.UpdateAt, v.Stages = in.Title, in.DepartmentID, in.HiringManagerID, in.Status, now, in.Stages
	if _, err = tx.ExecContext(ctx, `UPDATE wb_vacancies SET title=$2, department_id=$3, hiring_manager_id=$4, status=$5, update_at=$6 WHERE id=$1`,
		id, v.Title, v.DepartmentID, v.HiringManagerID, v.Status, now); err != nil {
		return nil, retryable(err)
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return v, nil
}

// DeleteVacancy deletes a vacancy and its stages unless an application belongs to it.
func (s *Store) DeleteVacancy(ctx context.Context, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var one int
	if err = tx.QueryRowContext(ctx, `SELECT 1 FROM wb_vacancies WHERE id = $1 FOR UPDATE`, id).Scan(&one); err != nil {
		return notFoundIf(err)
	}
	err = tx.QueryRowContext(ctx, `SELECT 1 FROM wb_applications WHERE vacancy_id = $1 LIMIT 1`, id).Scan(&one)
	if err == nil {
		return fmt.Errorf("%w: vacancy has applications", ErrConflict)
	}
	if err != sql.ErrNoRows {
		return retryable(err)
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_vacancy_stages WHERE vacancy_id = $1`, id); err != nil {
		return retryable(err)
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_vacancies WHERE id = $1`, id); err != nil {
		return retryable(err)
	}
	return tx.Commit()
}
