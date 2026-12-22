package store

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func newCardType(t *testing.T, s *Store, team, name string) *CardType {
	t.Helper()
	ct := &CardType{
		TeamID: team, Name: name, CreatedBy: model.NewId(),
		Fields: []CardField{
			{Label: "Owner", Kind: "person"},
			{Label: "State", Kind: "choice", Options: []CardOption{{Label: "Open"}, {Label: "Closed"}}},
		},
	}
	require.NoError(t, s.CreateCardType(context.Background(), ct))
	return ct
}

func insertCard(t *testing.T, s *Store, ct *CardType, values string) string {
	t.Helper()
	id := model.NewId()
	_, err := s.db.Exec(`INSERT INTO wb_cards (id, type_id, team_id, title, field_values, created_by, updated_by, create_at, update_at) VALUES ($1,$2,$3,'c',$4,$5,$5,1,1)`,
		id, ct.ID, ct.TeamID, values, ct.CreatedBy)
	require.NoError(t, err)
	return id
}

func TestCardTypeCreateListGetDelete(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()

	empty, err := s.ListCardTypes(ctx, team)
	require.NoError(t, err)
	assert.NotNil(t, empty)
	assert.Empty(t, empty)

	b := newCardType(t, s, team, " beta ")
	a := newCardType(t, s, team, "Alpha")
	assert.Equal(t, "beta", b.Name)
	assert.Equal(t, 1, a.Version)
	assert.Equal(t, a.CreatedBy, a.UpdatedBy)
	assert.NotNil(t, a.Stages)
	assert.NotNil(t, a.Fields[0].Options)
	assert.True(t, model.IsValidId(a.Fields[1].Options[0].ID))

	list, err := s.ListCardTypes(ctx, team)
	require.NoError(t, err)
	require.Len(t, list, 2)
	assert.Equal(t, a, list[0])
	got, err := s.GetCardType(ctx, b.ID)
	require.NoError(t, err)
	assert.Equal(t, b, got)
	raw, err := json.Marshal(newCardType(t, s, model.NewId(), "json"))
	require.NoError(t, err)
	for _, want := range []string{`"stages":[]`, `"kind":"person","options":[],"hidden":false`} {
		assert.Contains(t, string(raw), want)
	}

	dup := &CardType{TeamID: team, Name: "ALPHA", CreatedBy: model.NewId()}
	assert.ErrorIs(t, s.CreateCardType(ctx, dup), ErrConflict)
	sent := &CardType{TeamID: team, Name: "x", CreatedBy: model.NewId(), Stages: []CardStage{{ID: model.NewId(), Name: "n"}}}
	assert.ErrorIs(t, s.CreateCardType(ctx, sent), ErrInvalid)

	card := insertCard(t, s, a, `{}`)
	assert.ErrorIs(t, s.DeleteCardType(ctx, a.ID), ErrConflict)
	_, err = s.db.Exec(`DELETE FROM wb_cards WHERE id = $1`, card)
	require.NoError(t, err)
	require.NoError(t, s.DeleteCardType(ctx, a.ID))
	_, err = s.GetCardType(ctx, a.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, s.DeleteCardType(ctx, a.ID), ErrNotFound)
}

func TestCardTypePut(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct := newCardType(t, s, model.NewId(), "Contracts")
	owner, state := ct.Fields[0], ct.Fields[1]
	card := insertCard(t, s, ct, `{"`+state.ID+`":"`+state.Options[0].ID+`"}`)

	put := func(version int, fields []CardField, stages []CardStage) (*CardType, error) {
		return s.PutCardType(ctx, ct.ID, version, &CardType{Name: ct.Name, Fields: fields, Stages: stages, UpdatedBy: ct.CreatedBy})
	}
	_, err := put(2, ct.Fields, nil)
	assert.ErrorIs(t, err, ErrConflict)
	_, err = put(1, []CardField{owner}, nil)
	assert.ErrorIs(t, err, ErrInvalid)
	changed := owner
	changed.Kind = "text"
	_, err = put(1, []CardField{changed, state}, nil)
	assert.ErrorIs(t, err, ErrInvalid)

	used := state
	used.Options = []CardOption{state.Options[1]}
	used.Hidden = true
	_, err = put(1, []CardField{owner, used}, nil)
	assert.ErrorIs(t, err, ErrConflict)
	assert.ErrorContains(t, err, "Open")

	unused := state
	unused.Options = []CardOption{state.Options[0]}
	got, err := put(1, []CardField{unused, owner}, []CardStage{{Name: "New"}, {Name: "Done"}})
	require.NoError(t, err)
	assert.Equal(t, 2, got.Version)
	var stage string
	require.NoError(t, s.db.QueryRow(`SELECT stage_id FROM wb_cards WHERE id = $1`, card).Scan(&stage))
	assert.Equal(t, got.Stages[0].ID, stage)

	_, err = put(2, got.Fields, got.Stages[1:])
	assert.ErrorIs(t, err, ErrConflict)
	_, err = put(2, got.Fields, nil)
	assert.ErrorIs(t, err, ErrConflict)
	got, err = put(2, got.Fields, got.Stages[:1])
	require.NoError(t, err)
	stored, err := s.GetCardType(ctx, ct.ID)
	require.NoError(t, err)
	assert.Equal(t, got, stored)
}
