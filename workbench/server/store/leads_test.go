package store

import (
	"context"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestLeadsCoreFlow(t *testing.T) {
	e := newContactEnv(t)
	s, ctx := e.s, context.Background()
	f := newFunnel(t, s, e.team, "Sales", "New", "Won")
	other := newFunnel(t, s, e.team, "Other", "X")
	org := e.contact(t, ContactOrganization, "Acme", "")
	person := e.contact(t, ContactPerson, "Pat", "")
	mk := func(title, customer string) (*Lead, error) {
		l := &Lead{TeamID: e.team, FunnelID: f.ID, StageID: f.Stages[0].ID, CustomerID: customer, Title: title, OwnerID: e.user, Status: "open", CreatedBy: e.user}
		return l, s.CreateLead(ctx, l)
	}

	empty, err := s.ListLeads(ctx, e.team)
	require.NoError(t, err)
	assert.NotNil(t, empty)
	assert.Empty(t, empty)

	l1, err := mk("  First ", org.ID)
	require.NoError(t, err)
	assert.Equal(t, "First", l1.Title)
	l2, err := mk("Second", "")
	require.NoError(t, err)
	list, err := s.ListLeads(ctx, e.team)
	require.NoError(t, err)
	require.Len(t, list, 2)
	assert.Equal(t, []string{l1.ID, l2.ID}, []string{list[0].ID, list[1].ID})

	_, err = mk("p", person.ID)
	assert.ErrorIs(t, err, ErrInvalid)

	won := f.Stages[1].ID
	p, err := s.PatchLead(ctx, l1.ID, LeadPatch{StageID: &won})
	require.NoError(t, err)
	assert.Equal(t, won, p.StageID)
	bad := other.Stages[0].ID
	_, err = s.PatchLead(ctx, l1.ID, LeadPatch{StageID: &bad})
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = s.PatchLead(ctx, model.NewId(), LeadPatch{StageID: &won})
	assert.ErrorIs(t, err, ErrNotFound)

	require.NoError(t, s.DeleteContact(ctx, org.ID))
	g, err := s.GetLead(ctx, l1.ID)
	require.NoError(t, err)
	assert.Equal(t, "", g.CustomerID)

	require.NoError(t, s.DeleteLead(ctx, l2.ID))
	assert.ErrorIs(t, s.DeleteLead(ctx, l2.ID), ErrNotFound)
	_, err = s.GetLead(ctx, l2.ID)
	assert.ErrorIs(t, err, ErrNotFound)
}
