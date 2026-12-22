package store

import (
	"context"
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestInboxCardItems(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct := newCardType(t, s, model.NewId(), "Contracts")
	card := insertCard(t, s, ct, "{}")
	u1, u2, actor := model.NewId(), model.NewId(), model.NewId()
	item := func(user string) *InboxItem {
		return &InboxItem{UserID: user, Kind: "card", TeamID: ct.TeamID, CardID: card, ActorID: actor, Snippet: "Moved to Signed"}
	}

	added, err := s.AddCardItems(ctx, []*InboxItem{item(u1), item(u2)})
	require.NoError(t, err)
	require.Len(t, added, 2)
	assert.NotEmpty(t, added[0].ID)
	assert.NotZero(t, added[0].CreateAt)

	list := func() *InboxItem {
		got, err := s.ListInbox(ctx, u1, 0, 0)
		require.NoError(t, err)
		require.Len(t, got, 1)
		return got[0]
	}
	it := list()
	assert.Equal(t, added[0].ID, it.ID)
	assert.Equal(t, "card", it.Kind)
	assert.Equal(t, ct.TeamID, it.TeamID)
	assert.Equal(t, actor, it.ActorID)
	assert.Equal(t, "Moved to Signed", it.Snippet)
	assert.Equal(t, card, it.CardID)
	assert.Equal(t, "c", it.CardTitle)

	_, err = s.db.Exec(`UPDATE wb_cards SET title = 'Renamed' WHERE id = $1`, card)
	require.NoError(t, err)
	assert.Equal(t, "Renamed", list().CardTitle)

	_, err = s.db.Exec(`DELETE FROM wb_cards WHERE id = $1`, card)
	require.NoError(t, err)
	it = list()
	assert.Equal(t, card, it.CardID)
	assert.Empty(t, it.CardTitle)
}

func TestInboxCardItemsAllOrNothing(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	good := func() *InboxItem {
		return &InboxItem{UserID: model.NewId(), Kind: "card", TeamID: model.NewId(), CardID: model.NewId(), ActorID: model.NewId()}
	}
	for name, spoil := range map[string]func(*InboxItem){
		"kind":    func(it *InboxItem) { it.Kind = "doc" },
		"card":    func(it *InboxItem) { it.CardID = "" },
		"team":    func(it *InboxItem) { it.TeamID = "" },
		"user":    func(it *InboxItem) { it.UserID = "bad" },
		"actor":   func(it *InboxItem) { it.ActorID = "" },
		"snippet": func(it *InboxItem) { it.Snippet = "a\x00b" },
	} {
		bad := good()
		spoil(bad)
		_, err := s.AddCardItems(ctx, []*InboxItem{good(), bad})
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	_, err := s.AddCardItems(ctx, []*InboxItem{good(), nil})
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Zero(t, countRows(t, s, "wb_inbox"))

	long := good()
	long.Snippet = strings.Repeat("é", maxSnippetRunes+1)
	_, err = s.AddCardItems(ctx, []*InboxItem{long})
	require.NoError(t, err)
	assert.Equal(t, strings.Repeat("é", maxSnippetRunes), long.Snippet)
}
