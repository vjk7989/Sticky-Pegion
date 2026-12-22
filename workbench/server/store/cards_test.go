package store

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// newStagedType has the fields text, number, date, choice, yesno, person,
// person and link, in that order, and two stages.
func newStagedType(t *testing.T, s *Store) *CardType {
	t.Helper()
	ct := &CardType{TeamID: model.NewId(), Name: "Permits", CreatedBy: model.NewId(), Stages: []CardStage{{Name: "Requested"}, {Name: "Approved"}}}
	for _, kind := range []string{"text", "number", "date", "choice", "yesno", "person", "person", "link"} {
		f := CardField{Label: kind + model.NewId(), Kind: kind}
		if kind == "choice" {
			f.Options = []CardOption{{Label: "A"}, {Label: "B"}}
		}
		ct.Fields = append(ct.Fields, f)
	}
	require.NoError(t, s.CreateCardType(context.Background(), ct))
	return ct
}

func putCardTypeAs(s *Store, ct *CardType) (*CardType, error) {
	in := *ct
	return s.PutCardType(context.Background(), ct.ID, ct.Version, &in)
}

func TestCardCreatePatchDelete(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct := newStagedType(t, s)
	f, actor, person := ct.Fields, ct.CreatedBy, model.NewId()

	good := []string{"line\nline", "-12.5", "2026-02-28", f[3].Options[0].ID, "no", person, person, "https://example.com/x"}
	bad := []string{strings.Repeat("x", 1001), "1,5", "2026-02-30", model.NewId(), "maybe", "bob", "bob", "javascript:alert(1)"}
	values := map[string]string{}
	for i := range f {
		values[f[i].ID] = good[i]
		c := &Card{TypeID: ct.ID, Title: "bad", CreatedBy: actor, Values: map[string]string{f[i].ID: bad[i]}}
		_, err := s.CreateCard(ctx, c)
		assert.ErrorIs(t, err, ErrInvalid, f[i].Kind)
	}

	c := &Card{TypeID: ct.ID, Title: " Gate ", CreatedBy: actor, Values: values}
	entry, err := s.CreateCard(ctx, c)
	require.NoError(t, err)
	assert.Equal(t, &StageEntry{StageName: "Requested", Created: true, UserIDs: []string{person}}, entry)
	assert.Equal(t, ct.TeamID, c.TeamID)
	assert.Equal(t, "Gate", c.Title)
	got, err := s.GetCard(ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, c, got)

	patch := func(p CardPatch) (*Card, *StageEntry, error) {
		p.UpdatedBy = actor
		return s.PatchCard(ctx, c.ID, p)
	}
	got, entry, err = patch(CardPatch{StageID: &ct.Stages[0].ID, Values: map[string]string{f[0].ID: ""}})
	require.NoError(t, err)
	assert.Nil(t, entry)
	assert.NotContains(t, got.Values, f[0].ID)
	assert.Equal(t, "-12.5", got.Values[f[1].ID])
	empty := ""
	_, _, err = patch(CardPatch{StageID: &empty})
	assert.ErrorIs(t, err, ErrInvalid)
	other := model.NewId()
	_, entry, err = patch(CardPatch{StageID: &ct.Stages[1].ID, Values: map[string]string{f[6].ID: other}})
	require.NoError(t, err)
	assert.Equal(t, &StageEntry{StageName: "Approved", UserIDs: []string{person, other}}, entry)

	ct.Fields[5].Hidden = true
	ct, err = putCardTypeAs(s, ct)
	require.NoError(t, err)
	_, _, err = patch(CardPatch{Values: map[string]string{f[5].ID: other}})
	assert.ErrorIs(t, err, ErrInvalid)
	got, entry, err = patch(CardPatch{StageID: &ct.Stages[0].ID})
	require.NoError(t, err)
	assert.Equal(t, []string{other}, entry.UserIDs)
	assert.NotContains(t, got.Values, f[5].ID)
	list, err := s.ListCards(ctx, ct.ID)
	require.NoError(t, err)
	require.Len(t, list, 1)
	assert.Equal(t, got, list[0])
	ct.Fields[5].Hidden = false
	_, err = putCardTypeAs(s, ct)
	require.NoError(t, err)
	got, err = s.GetCard(ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, person, got.Values[f[5].ID])

	_, err = s.db.Exec(`INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at, card_id) VALUES ($1,$2,'card',$2,1,$3)`, model.NewId(), person, c.ID)
	require.NoError(t, err)
	require.NoError(t, s.DeleteCard(ctx, c.ID))
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM wb_inbox`).Scan(&n))
	assert.Zero(t, n)
	assert.ErrorIs(t, s.DeleteCard(ctx, c.ID), ErrNotFound)
	_, err = s.GetCard(ctx, c.ID)
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestCardValuesSizeAndNoStages(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct := &CardType{TeamID: model.NewId(), Name: "Big", CreatedBy: model.NewId()}
	for i := range 17 {
		ct.Fields = append(ct.Fields, CardField{Label: strings.Repeat("f", i+1), Kind: "text"})
	}
	require.NoError(t, s.CreateCardType(ctx, ct))
	values := map[string]string{}
	for _, f := range ct.Fields[:16] {
		values[f.ID] = strings.Repeat("x", 1000)
	}
	c := &Card{TypeID: ct.ID, Title: "c", CreatedBy: ct.CreatedBy, Values: values}
	entry, err := s.CreateCard(ctx, c)
	require.NoError(t, err)
	assert.Nil(t, entry)

	// Hidden values count towards the limit.
	ct.Fields[0].Hidden = true
	_, err = putCardTypeAs(s, ct)
	require.NoError(t, err)
	_, _, err = s.PatchCard(ctx, c.ID, CardPatch{Values: map[string]string{ct.Fields[16].ID: strings.Repeat("x", 1000)}, UpdatedBy: ct.CreatedBy})
	assert.ErrorIs(t, err, ErrInvalid)
}

func TestCardOptionRemovalRacesSave(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	for range 10 {
		ct := &CardType{TeamID: model.NewId(), Name: "Race", CreatedBy: model.NewId(),
			Fields: []CardField{{Label: "c", Kind: "choice", Options: []CardOption{{Label: "A"}, {Label: "B"}}}}}
		require.NoError(t, s.CreateCardType(ctx, ct))
		c := &Card{TypeID: ct.ID, Title: "c", CreatedBy: ct.CreatedBy}
		_, err := s.CreateCard(ctx, c)
		require.NoError(t, err)
		field, option := ct.Fields[0].ID, ct.Fields[0].Options[0].ID
		ct.Fields[0].Options = ct.Fields[0].Options[1:]

		var wg sync.WaitGroup
		var saveErr, putErr error
		wg.Go(func() {
			_, _, saveErr = s.PatchCard(ctx, c.ID, CardPatch{Values: map[string]string{field: option}, UpdatedBy: ct.CreatedBy})
		})
		wg.Go(func() { _, putErr = putCardTypeAs(s, ct) })
		wg.Wait()
		if saveErr == nil {
			assert.ErrorIs(t, putErr, ErrConflict)
		} else {
			assert.ErrorIs(t, saveErr, ErrInvalid)
			assert.NoError(t, putErr)
		}
	}
}

func TestCardLimitWithConcurrentCreates(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct := newCardType(t, s, model.NewId(), "Full")
	_, err := s.db.Exec(`INSERT INTO wb_cards (id, type_id, team_id, title, created_by, updated_by, create_at, update_at)
		SELECT 'card' || n, $1, $2, 'c', $3, $3, n, n FROM generate_series(1, $4::int) n`, ct.ID, ct.TeamID, ct.CreatedBy, maxCardsPerType-1)
	require.NoError(t, err)

	var wg sync.WaitGroup
	errs := make([]error, 2)
	for i := range errs {
		wg.Go(func() {
			_, errs[i] = s.CreateCard(ctx, &Card{TypeID: ct.ID, Title: "c", CreatedBy: ct.CreatedBy})
		})
	}
	wg.Wait()
	assert.ErrorIs(t, errors.Join(errs...), ErrConflict)
	assert.True(t, errs[0] == nil || errs[1] == nil)
	list, err := s.ListCards(ctx, ct.ID)
	require.NoError(t, err)
	assert.Len(t, list, maxCardsPerType)
}
