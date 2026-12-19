package store

import (
	"context"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func stageNames(f *Funnel) []string {
	out := []string{}
	for _, st := range f.Stages {
		out = append(out, st.Name)
	}
	return out
}

func newFunnel(t *testing.T, s *Store, team, name string, stages ...string) *Funnel {
	t.Helper()
	f := &Funnel{TeamID: team, Name: name, CreatedBy: model.NewId()}
	for _, n := range stages {
		f.Stages = append(f.Stages, &FunnelStage{Name: n})
	}
	require.NoError(t, s.CreateFunnel(context.Background(), f))
	return f
}

func TestFunnelsCreateListPutDelete(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()

	empty, err := s.ListFunnels(ctx, team)
	require.NoError(t, err)
	assert.NotNil(t, empty)
	assert.Empty(t, empty)

	b := newFunnel(t, s, team, "beta", "New", "Won")
	a := newFunnel(t, s, team, "Alpha", "Only")
	list, err := s.ListFunnels(ctx, team)
	require.NoError(t, err)
	require.Len(t, list, 2)
	assert.Equal(t, a.ID, list[0].ID)
	assert.Equal(t, []string{"New", "Won"}, stageNames(list[1]))
	assert.Equal(t, 1, list[1].Stages[1].Position)

	_, err = s.CreateFunnelErr(ctx, team, "ALPHA")
	assert.ErrorIs(t, err, ErrConflict)

	got, err := s.GetFunnel(ctx, b.ID)
	require.NoError(t, err)
	won, nw := got.Stages[1], got.Stages[0]
	put, err := s.PutFunnel(ctx, b.ID, "Beta2", []*FunnelStage{{ID: won.ID, Name: "Closed"}, {Name: "Mid"}, {ID: nw.ID, Name: "New"}})
	require.NoError(t, err)
	assert.Equal(t, []string{"Closed", "Mid", "New"}, stageNames(put))
	got, err = s.GetFunnel(ctx, b.ID)
	require.NoError(t, err)
	assert.Equal(t, "Beta2", got.Name)
	assert.Equal(t, []string{"Closed", "Mid", "New"}, stageNames(got))
	assert.Equal(t, won.ID, got.Stages[0].ID)

	_, err = s.PutFunnel(ctx, b.ID, "x", []*FunnelStage{{ID: model.NewId(), Name: "a"}})
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = s.PutFunnel(ctx, model.NewId(), "x", []*FunnelStage{{Name: "a"}})
	assert.ErrorIs(t, err, ErrNotFound)

	_, err = s.db.Exec(`INSERT INTO wb_leads (id, team_id, funnel_id, stage_id, title, owner_id, created_by, create_at, update_at) VALUES ($1,$2,$3,$4,'t',$5,$5,1,1)`,
		model.NewId(), team, b.ID, won.ID, model.NewId())
	require.NoError(t, err)
	_, err = s.PutFunnel(ctx, b.ID, "Beta2", []*FunnelStage{{ID: nw.ID, Name: "New"}})
	assert.ErrorIs(t, err, ErrConflict)
	assert.ErrorIs(t, s.DeleteFunnel(ctx, b.ID), ErrConflict)

	require.NoError(t, s.DeleteFunnel(ctx, a.ID))
	assert.ErrorIs(t, s.DeleteFunnel(ctx, a.ID), ErrNotFound)
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM wb_funnel_stages WHERE funnel_id = $1`, a.ID).Scan(&n))
	assert.Zero(t, n)
}

func (s *Store) CreateFunnelErr(ctx context.Context, team, name string) (*Funnel, error) {
	f := &Funnel{TeamID: team, Name: name, CreatedBy: model.NewId(), Stages: []*FunnelStage{{Name: "s"}}}
	return f, s.CreateFunnel(ctx, f)
}
