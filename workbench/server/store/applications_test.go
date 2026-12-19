package store

import (
	"context"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestApplicationsLifecycle(t *testing.T) {
	e := newContactEnv(t)
	s, ctx := e.s, context.Background()
	v := newVacancy(t, s, e.team, "Dev", "Applied", "Offer")
	other := newVacancy(t, s, e.team, "Ops", "Applied")
	p := e.contact(t, ContactPerson, "Pat", "")
	org := e.contact(t, ContactOrganization, "Acme", "")

	list, err := s.ListApplications(ctx, e.team)
	require.NoError(t, err)
	assert.NotNil(t, list)
	assert.Empty(t, list)

	a := &Application{TeamID: e.team, VacancyID: v.ID, StageID: v.Stages[0].ID, CandidateID: p.ID, CreatedBy: e.user}
	require.NoError(t, s.CreateApplication(ctx, a))
	assert.Equal(t, ApplicationActive, a.Status)

	dup := &Application{TeamID: e.team, VacancyID: v.ID, StageID: v.Stages[1].ID, CandidateID: p.ID, CreatedBy: e.user}
	assert.ErrorIs(t, s.CreateApplication(ctx, dup), ErrConflict)
	bad := []*Application{
		{TeamID: e.team, VacancyID: v.ID, StageID: other.Stages[0].ID, CandidateID: p.ID},
		{TeamID: e.team, VacancyID: model.NewId(), StageID: v.Stages[0].ID, CandidateID: p.ID},
		{TeamID: e.team, VacancyID: other.ID, StageID: other.Stages[0].ID, CandidateID: org.ID},
		{TeamID: e.team, VacancyID: other.ID, StageID: other.Stages[0].ID, CandidateID: p.ID, Status: "bogus"},
		{TeamID: model.NewId(), VacancyID: other.ID, StageID: other.Stages[0].ID, CandidateID: p.ID},
	}
	for i, b := range bad {
		b.CreatedBy = e.user
		assert.ErrorIs(t, s.CreateApplication(ctx, b), ErrInvalid, "case %d", i)
	}

	hired, rejected := ApplicationHired, "bogus"
	got, err := s.PatchApplication(ctx, a.ID, ApplicationPatch{StageID: &v.Stages[1].ID, Status: &hired})
	require.NoError(t, err)
	assert.Equal(t, v.Stages[1].ID, got.StageID)
	assert.Equal(t, ApplicationHired, got.Status)
	_, err = s.PatchApplication(ctx, a.ID, ApplicationPatch{Status: &rejected})
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = s.PatchApplication(ctx, a.ID, ApplicationPatch{StageID: &other.Stages[0].ID})
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = s.PatchApplication(ctx, model.NewId(), ApplicationPatch{})
	assert.ErrorIs(t, err, ErrNotFound)

	require.NoError(t, s.DeleteApplication(ctx, a.ID))
	assert.ErrorIs(t, s.DeleteApplication(ctx, a.ID), ErrNotFound)
	_, err = s.GetApplication(ctx, a.ID)
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestDeleteContactPersonRemovesApplications(t *testing.T) {
	e := newContactEnv(t)
	s, ctx := e.s, context.Background()
	v := newVacancy(t, s, e.team, "Dev", "Applied")
	p := e.contact(t, ContactPerson, "Pat", "")
	a := &Application{TeamID: e.team, VacancyID: v.ID, StageID: v.Stages[0].ID, CandidateID: p.ID, CreatedBy: e.user}
	require.NoError(t, s.CreateApplication(ctx, a))

	require.NoError(t, s.DeleteContact(ctx, p.ID))
	_, err := s.GetApplication(ctx, a.ID)
	assert.ErrorIs(t, err, ErrNotFound)
}
