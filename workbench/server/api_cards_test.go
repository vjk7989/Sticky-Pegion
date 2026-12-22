package main

import (
	"context"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	cardTypeID  = "cardtypecardtypecardtype11"
	cardID      = "cardcardcardcardcardcard11"
	cardLeftID  = "leftleftleftleftleftleft11"
	cardNewID   = "newnewnewnewnewnewnewnew11"
	cardOtherID = "otherteamotherteamotherte1"
)

// fakeCards records writes. Calls it does not override panic.
type fakeCards struct {
	cardStore
	teamID  string
	created *store.CardType
	put     *store.CardType
	card    *store.Card
	patch   *store.CardPatch
	deleted []string
	err     error
}

func (f *fakeCards) GetCardType(_ context.Context, id string) (*store.CardType, error) {
	if id != cardTypeID {
		return nil, store.ErrNotFound
	}
	return &store.CardType{ID: id, TeamID: f.teamID, Fields: []store.CardField{{ID: "who", Kind: "person"}, {ID: "note", Kind: "text"}}}, nil
}

func (f *fakeCards) GetCard(_ context.Context, id string) (*store.Card, error) {
	if id != cardID {
		return nil, store.ErrNotFound
	}
	return &store.Card{ID: id, TypeID: cardTypeID, TeamID: f.teamID, Values: map[string]string{"who": cardLeftID}}, nil
}

func (f *fakeCards) ListCardTypes(context.Context, string) ([]*store.CardType, error) {
	return nil, f.err
}

func (f *fakeCards) ListCards(context.Context, string) ([]*store.Card, error) { return nil, f.err }

func (f *fakeCards) CreateCardType(_ context.Context, t *store.CardType) error {
	f.created = t
	return f.err
}

func (f *fakeCards) PutCardType(_ context.Context, _ string, version int, in *store.CardType) (*store.CardType, error) {
	in.Version = version
	f.put = in
	return in, f.err
}

func (f *fakeCards) DeleteCardType(_ context.Context, id string) error {
	f.deleted = append(f.deleted, id)
	return f.err
}

func (f *fakeCards) CreateCard(_ context.Context, c *store.Card) (*store.StageEntry, error) {
	f.card = c
	return nil, f.err
}

func (f *fakeCards) PatchCard(_ context.Context, id string, patch store.CardPatch) (*store.Card, *store.StageEntry, error) {
	f.patch = &patch
	return &store.Card{ID: id}, nil, f.err
}

func (f *fakeCards) DeleteCard(_ context.Context, id string) error {
	f.deleted = append(f.deleted, id)
	return f.err
}

func cardPlugin(t *testing.T, isMember bool) (*Plugin, *fakeCards) {
	t.Helper()
	p, api := apiPlugin(t)
	fc := &fakeCards{teamID: teamID}
	p.cards = fc
	p.store = &fakeStore{project: &store.Project{ID: projID, TeamID: teamID}}
	api.On("HasPermissionToTeam", "u1", teamID, model.PermissionViewTeam).Return(isMember).Maybe()
	api.On("HasPermissionToTeam", "u1", cardOtherID, model.PermissionViewTeam).Return(false).Maybe()
	api.On("HasPermissionToTeam", cardNewID, teamID, model.PermissionViewTeam).Return(true).Maybe()
	api.On("HasPermissionToTeam", cardLeftID, teamID, model.PermissionViewTeam).Return(false).Maybe()
	return p, fc
}

const (
	cardTypesPath = "/api/v1/teams/" + teamID + "/card-types"
	cardTypePath  = "/api/v1/card-types/" + cardTypeID
	cardPath      = "/api/v1/cards/" + cardID
)

func TestCardAPIRoutes(t *testing.T) {
	p, fc := cardPlugin(t, true)
	for _, path := range []string{cardTypesPath, cardTypePath + "/cards"} {
		rec := projReq(p, "GET", path, "u1", "")
		assert.Equal(t, 200, rec.Code)
		assert.JSONEq(t, `[]`, rec.Body.String())
	}
	require.Equal(t, 201, projReq(p, "POST", cardTypesPath, "u1", `{"name":"Permits","fields":[{"label":"Who","kind":"person"}],"stages":[{"name":"New"}]}`).Code)
	assert.Equal(t, teamID, fc.created.TeamID)
	assert.Equal(t, "u1", fc.created.CreatedBy)
	require.Equal(t, 200, projReq(p, "PUT", cardTypePath, "u1", `{"version":3,"name":"Permits","fields":[],"stages":[]}`).Code)
	assert.Equal(t, 3, fc.put.Version)
	assert.Equal(t, "u1", fc.put.UpdatedBy)
	require.Equal(t, 201, projReq(p, "POST", cardTypePath+"/cards", "u1", `{"title":"Gate","values":{"who":"`+cardNewID+`"}}`).Code)
	assert.Equal(t, cardTypeID, fc.card.TypeID)
	assert.Equal(t, "u1", fc.card.CreatedBy)
	assert.Equal(t, 200, projReq(p, "GET", cardPath, "u1", "").Code)
	// The stored person has left the team and stays.
	require.Equal(t, 200, projReq(p, "PATCH", cardPath, "u1", `{"values":{"who":"`+cardLeftID+`","note":"n"}}`).Code)
	assert.Equal(t, "u1", fc.patch.UpdatedBy)
	assert.Nil(t, fc.patch.Title)
	assert.Equal(t, 204, projReq(p, "DELETE", cardPath, "u1", "").Code)
	assert.Equal(t, 204, projReq(p, "DELETE", cardTypePath, "u1", "").Code)
	assert.Equal(t, []string{cardID, cardTypeID}, fc.deleted)
}

func TestCardAPIRefusals(t *testing.T) {
	p, fc := cardPlugin(t, true)
	for _, c := range []struct {
		method, path, body string
		code               int
	}{
		{"POST", cardTypesPath, `{"name":"x","team_id":"` + teamID + `"}`, 400},
		{"PUT", cardTypePath, `{"name":"x","updated_by":"u2"}`, 400},
		{"POST", cardTypePath + "/cards", `{"title":"x","created_by":"u2"}`, 400},
		{"POST", cardTypePath + "/cards", `{"title":"x","values":{"who":"` + cardLeftID + `"}}`, 400},
		{"PATCH", cardPath, `{"values":{"who":"bob"}}`, 400},
		{"PATCH", cardPath, `{"team_id":"x"}`, 400},
		{"POST", cardTypePath + "/cards", `{"title":"` + strings.Repeat("a", 64<<10) + `"}`, 413},
		{"POST", cardTypesPath, `{"name":"` + strings.Repeat("a", 256<<10) + `"}`, 413},
		{"PUT", "/api/v1/card-types/bad", `{}`, 400},
		{"GET", "/api/v1/cards/bad", "", 400},
		{"DELETE", "/api/v1/card-types/" + model.NewId(), "", 404},
		{"PATCH", "/api/v1/cards/" + model.NewId(), `{}`, 404},
	} {
		assert.Equal(t, c.code, projReq(p, c.method, c.path, "u1", c.body).Code, "%s %s %.80s", c.method, c.path, c.body)
	}
	assert.Nil(t, fc.created)
	assert.Nil(t, fc.put)
	assert.Nil(t, fc.card)
	assert.Nil(t, fc.patch)
	assert.Empty(t, fc.deleted)

	fc.err = store.ErrConflict
	assert.Equal(t, 409, projReq(p, "DELETE", cardTypePath, "u1", "").Code)

	// Another team's objects and a non-member are refused.
	fc.teamID, fc.deleted = cardOtherID, nil
	assert.Equal(t, 403, projReq(p, "DELETE", cardTypePath, "u1", "").Code)
	assert.Equal(t, 403, projReq(p, "DELETE", cardPath, "u1", "").Code)
	p, fc = cardPlugin(t, false)
	assert.Equal(t, 403, projReq(p, "GET", cardTypesPath, "u1", "").Code)
	assert.Equal(t, 403, projReq(p, "POST", cardTypesPath, "u1", `{"name":"x"}`).Code)
	assert.Equal(t, 403, projReq(p, "PATCH", cardPath, "u1", `{}`).Code)
	assert.Nil(t, fc.created)
	assert.Nil(t, fc.patch)

	p.cards = nil
	assert.Equal(t, 503, projReq(p, "GET", cardTypesPath, "u1", "").Code)
}
