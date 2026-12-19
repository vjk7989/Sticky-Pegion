package store

import (
	"context"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func vacancyStageNames(v *Vacancy) []string {
	out := []string{}
	for _, st := range v.Stages {
		out = append(out, st.Name)
	}
	return out
}

func newVacancy(t *testing.T, s *Store, team, title string, stages ...string) *Vacancy {
	t.Helper()
	v := &Vacancy{TeamID: team, Title: title, CreatedBy: model.NewId()}
	for _, n := range stages {
		v.Stages = append(v.Stages, &VacancyStage{Name: n})
	}
	require.NoError(t, s.CreateVacancy(context.Background(), v))
	return v
}

func TestVacanciesCreateListPutDelete(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()

	empty, err := s.ListVacancies(ctx, team)
	require.NoError(t, err)
	assert.NotNil(t, empty)
	assert.Empty(t, empty)

	b := newVacancy(t, s, team, "beta", "Applied", "Offer")
	a := newVacancy(t, s, team, "Alpha", "Only")
	assert.Equal(t, VacancyOpen, a.Status)
	list, err := s.ListVacancies(ctx, team)
	require.NoError(t, err)
	require.Len(t, list, 2)
	assert.Equal(t, a.ID, list[0].ID)
	assert.Equal(t, []string{"Applied", "Offer"}, vacancyStageNames(list[1]))
	assert.Equal(t, 1, list[1].Stages[1].Position)

	got, err := s.GetVacancy(ctx, b.ID)
	require.NoError(t, err)
	offer, applied := got.Stages[1], got.Stages[0]
	put, err := s.PutVacancy(ctx, b.ID, &Vacancy{Title: "Beta2", Status: VacancyClosed, Stages: []*VacancyStage{{ID: offer.ID, Name: "Closed"}, {Name: "Mid"}, {ID: applied.ID, Name: "Applied"}}})
	require.NoError(t, err)
	assert.Equal(t, []string{"Closed", "Mid", "Applied"}, vacancyStageNames(put))
	got, err = s.GetVacancy(ctx, b.ID)
	require.NoError(t, err)
	assert.Equal(t, "Beta2", got.Title)
	assert.Equal(t, VacancyClosed, got.Status)
	assert.Equal(t, []string{"Closed", "Mid", "Applied"}, vacancyStageNames(got))
	assert.Equal(t, offer.ID, got.Stages[0].ID)

	_, err = s.PutVacancy(ctx, b.ID, &Vacancy{Title: "x", Stages: []*VacancyStage{{ID: model.NewId(), Name: "a"}}})
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = s.PutVacancy(ctx, b.ID, &Vacancy{Title: "x", Status: "bogus", Stages: []*VacancyStage{{Name: "a"}}})
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = s.PutVacancy(ctx, b.ID, &Vacancy{Title: "x", Stages: []*VacancyStage{{Name: "a"}, {Name: "A"}}})
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = s.PutVacancy(ctx, model.NewId(), &Vacancy{Title: "x", Stages: []*VacancyStage{{Name: "a"}}})
	assert.ErrorIs(t, err, ErrNotFound)

	_, err = s.db.Exec(`INSERT INTO wb_applications (id, team_id, vacancy_id, stage_id, candidate_id, created_by, create_at, update_at) VALUES ($1,$2,$3,$4,$5,$5,1,1)`,
		model.NewId(), team, b.ID, offer.ID, model.NewId())
	require.NoError(t, err)
	_, err = s.PutVacancy(ctx, b.ID, &Vacancy{Title: "Beta2", Stages: []*VacancyStage{{ID: applied.ID, Name: "Applied"}}})
	assert.ErrorIs(t, err, ErrConflict)
	assert.ErrorIs(t, s.DeleteVacancy(ctx, b.ID), ErrConflict)

	require.NoError(t, s.DeleteVacancy(ctx, a.ID))
	assert.ErrorIs(t, s.DeleteVacancy(ctx, a.ID), ErrNotFound)
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM wb_vacancy_stages WHERE vacancy_id = $1`, a.ID).Scan(&n))
	assert.Zero(t, n)
}

func TestVacancyDepartmentLockedAndClearedOnDelete(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()

	d := &Department{TeamID: team, Name: "Eng"}
	require.NoError(t, s.CreateDepartment(ctx, d))
	v := &Vacancy{TeamID: team, Title: "Dev", DepartmentID: d.ID, CreatedBy: model.NewId(), Stages: []*VacancyStage{{Name: "Applied"}}}
	require.NoError(t, s.CreateVacancy(ctx, v))

	foreign := &Department{TeamID: model.NewId(), Name: "Other"}
	require.NoError(t, s.CreateDepartment(ctx, foreign))
	bad := &Vacancy{TeamID: team, Title: "Dev", DepartmentID: foreign.ID, CreatedBy: model.NewId(), Stages: []*VacancyStage{{Name: "Applied"}}}
	assert.ErrorIs(t, s.CreateVacancy(ctx, bad), ErrInvalid)

	require.NoError(t, s.DeleteDepartment(ctx, d.ID))
	got, err := s.GetVacancy(ctx, v.ID)
	require.NoError(t, err)
	assert.Empty(t, got.DepartmentID)
}
