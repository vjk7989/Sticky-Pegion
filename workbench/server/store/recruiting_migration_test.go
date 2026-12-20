package store

import (
	"context"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- migration 000009 (H10.1) ----

func TestRecruitingMigrationIdempotent(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	require.NoError(t, s.Migrate(ctx))
	require.NoError(t, s.Migrate(ctx))
	var max int64
	require.NoError(t, s.db.QueryRow(`SELECT max(version) FROM wb_schema_migrations`).Scan(&max))
	assert.EqualValues(t, 12, max)
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM wb_schema_migrations WHERE version = 9`).Scan(&n))
	assert.Equal(t, 1, n, "version 9 recorded once")
	for _, tbl := range []string{"wb_vacancies", "wb_vacancy_stages", "wb_applications"} {
		assert.Zero(t, countRows(t, s, tbl), tbl)
	}
}

func TestRecruitingMigrationVacancyStatusCheck(t *testing.T) {
	s := newProjectStore(t)
	ins := func(status string) error {
		_, err := s.db.Exec(`INSERT INTO wb_vacancies (id, team_id, title, status, created_by, create_at, update_at) VALUES ($1,$2,'t',$3,$2,1,1)`,
			model.NewId(), model.NewId(), status)
		return err
	}
	for _, st := range []string{"open", "closed"} {
		assert.NoError(t, ins(st), st)
	}
	for _, st := range []string{"OPEN", "Closed", "", "draft", "open "} {
		feCheckCode(t, ins(st), "23514")
	}
	// default is open
	id := model.NewId()
	_, err := s.db.Exec(`INSERT INTO wb_vacancies (id, team_id, title, created_by, create_at, update_at) VALUES ($1,$2,'t',$2,1,1)`, id, model.NewId())
	require.NoError(t, err)
	var status, dept, hm string
	require.NoError(t, s.db.QueryRow(`SELECT status, department_id, hiring_manager_id FROM wb_vacancies WHERE id=$1`, id).Scan(&status, &dept, &hm))
	assert.Equal(t, "open", status)
	assert.Equal(t, "", dept)
	assert.Equal(t, "", hm)
	_, err = s.db.Exec(`UPDATE wb_vacancies SET status='nope' WHERE id=$1`, id)
	feCheckCode(t, err, "23514")
}

func TestRecruitingMigrationStagePositionCheck(t *testing.T) {
	s := newProjectStore(t)
	vid := model.NewId()
	ins := func(pos int) error {
		_, err := s.db.Exec(`INSERT INTO wb_vacancy_stages (id, vacancy_id, name, position, create_at, update_at) VALUES ($1,$2,$3,$4,1,1)`,
			model.NewId(), vid, model.NewId(), pos)
		return err
	}
	feCheckCode(t, ins(-1), "23514")
	assert.NoError(t, ins(0))
	assert.NoError(t, ins(1))
	_, err := s.db.Exec(`UPDATE wb_vacancy_stages SET position=-5 WHERE vacancy_id=$1`, vid)
	feCheckCode(t, err, "23514")
}

func TestRecruitingMigrationApplicationChecks(t *testing.T) {
	s := newProjectStore(t)
	team, vid, sid := model.NewId(), model.NewId(), model.NewId()
	ins := func(vacancyID, candidateID, status string) error {
		_, err := s.db.Exec(`INSERT INTO wb_applications (id, team_id, vacancy_id, stage_id, candidate_id, status, created_by, create_at, update_at) VALUES ($1,$2,$3,$4,$5,$6,$2,1,1)`,
			model.NewId(), team, vacancyID, sid, candidateID, status)
		return err
	}
	for _, st := range []string{"active", "hired", "rejected"} {
		assert.NoError(t, ins(vid, model.NewId(), st), st)
	}
	for _, st := range []string{"ACTIVE", "Hired", "", "open", "closed"} {
		feCheckCode(t, ins(vid, model.NewId(), st), "23514")
	}
	// default status is active
	id := model.NewId()
	_, err := s.db.Exec(`INSERT INTO wb_applications (id, team_id, vacancy_id, stage_id, candidate_id, created_by, create_at, update_at) VALUES ($1,$2,$3,$4,$5,$2,1,1)`,
		id, team, vid, sid, model.NewId())
	require.NoError(t, err)
	var status string
	require.NoError(t, s.db.QueryRow(`SELECT status FROM wb_applications WHERE id=$1`, id).Scan(&status))
	assert.Equal(t, "active", status)
	_, err = s.db.Exec(`UPDATE wb_applications SET status='nope' WHERE id=$1`, id)
	feCheckCode(t, err, "23514")
}

func TestRecruitingMigrationApplicationPairUnique(t *testing.T) {
	s := newProjectStore(t)
	team, vid, cand := model.NewId(), model.NewId(), model.NewId()
	ins := func(vacancyID, candidateID string) error {
		_, err := s.db.Exec(`INSERT INTO wb_applications (id, team_id, vacancy_id, stage_id, candidate_id, created_by, create_at, update_at) VALUES ($1,$2,$3,$4,$5,$2,1,1)`,
			model.NewId(), team, vacancyID, model.NewId(), candidateID)
		return err
	}
	require.NoError(t, ins(vid, cand))
	feCheckCode(t, ins(vid, cand), "23505")
	// same candidate on another vacancy, and another candidate on the same vacancy, are fine
	assert.NoError(t, ins(model.NewId(), cand))
	assert.NoError(t, ins(vid, model.NewId()))
}
