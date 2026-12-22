package main

import (
	"context"
	"net/http"

	"github.com/gorilla/mux"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// cardStore is the part of store.Store the card handlers use.
type cardStore interface {
	ListCardTypes(ctx context.Context, teamID string) ([]*store.CardType, error)
	GetCardType(ctx context.Context, id string) (*store.CardType, error)
	CreateCardType(ctx context.Context, t *store.CardType) error
	PutCardType(ctx context.Context, id string, version int, in *store.CardType) (*store.CardType, error)
	DeleteCardType(ctx context.Context, id string) error
	ListCards(ctx context.Context, typeID string) ([]*store.Card, error)
	GetCard(ctx context.Context, id string) (*store.Card, error)
	CreateCard(ctx context.Context, c *store.Card) (*store.StageEntry, error)
	PatchCard(ctx context.Context, id string, patch store.CardPatch) (*store.Card, *store.StageEntry, error)
	DeleteCard(ctx context.Context, id string) error
}

// withCards answers 503 when the card store is not configured.
func (p *Plugin) withCards(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.cards == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// cardTypeAccess validates the id, loads the card type, then checks the user is
// in its team. It writes the error and returns nil on failure.
func (p *Plugin) cardTypeAccess(w http.ResponseWriter, r *http.Request, id string) *store.CardType {
	if !validPathID(w, id, "card type") {
		return nil
	}
	t, err := p.cards.GetCardType(r.Context(), id)
	if err == nil && t == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if !p.teamAccess(w, r, t.TeamID) {
		return nil
	}
	return t
}

// cardAccess is cardTypeAccess for a card.
func (p *Plugin) cardAccess(w http.ResponseWriter, r *http.Request, id string) *store.Card {
	if !validPathID(w, id, "card") {
		return nil
	}
	c, err := p.cards.GetCard(r.Context(), id)
	if err == nil && c == nil {
		err = store.ErrNotFound
	}
	if err != nil {
		p.writeStoreError(w, err)
		return nil
	}
	if !p.teamAccess(w, r, c.TeamID) {
		return nil
	}
	return c
}

// requireCardPeople writes 400 unless every new person value is a team member.
// A value equal to the stored one stays, even if that person has left.
func (p *Plugin) requireCardPeople(w http.ResponseWriter, t *store.CardType, values, stored map[string]string) bool {
	checked := map[string]bool{}
	for _, f := range t.Fields {
		v := values[f.ID]
		if f.Kind != "person" || v == stored[f.ID] || checked[v] {
			continue
		}
		if !p.requireTeamUser(w, t.TeamID, v, "person") {
			return false
		}
		checked[v] = true
	}
	return true
}

type cardTypeBody struct {
	Name   string            `json:"name"`
	Fields []store.CardField `json:"fields"`
	Stages []store.CardStage `json:"stages"`
}

type cardTypePutBody struct {
	Version int `json:"version"`
	cardTypeBody
}

type cardBody struct {
	Title   string            `json:"title"`
	StageID string            `json:"stage_id"`
	Values  map[string]string `json:"values"`
}

type cardPatchBody struct {
	Title   *string           `json:"title"`
	StageID *string           `json:"stage_id"`
	Values  map[string]string `json:"values"`
}

const (
	maxCardTypeBody = 256 << 10
	maxCardBody     = 64 << 10
)

func (p *Plugin) handleListCardTypes(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	list, err := p.cards.ListCardTypes(r.Context(), teamID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if list == nil {
		list = []*store.CardType{}
	}
	writeJSON(w, http.StatusOK, list)
}

func (p *Plugin) handleCreateCardType(w http.ResponseWriter, r *http.Request) {
	teamID := mux.Vars(r)["team_id"]
	if !p.teamAccess(w, r, teamID) {
		return
	}
	var body cardTypeBody
	if !decodeBodyLimit(w, r, &body, true, maxCardTypeBody) {
		return
	}
	t := &store.CardType{TeamID: teamID, CreatedBy: requestUser(r), Name: body.Name, Fields: body.Fields, Stages: body.Stages}
	if err := p.cards.CreateCardType(r.Context(), t); err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, t)
}

func (p *Plugin) handlePutCardType(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["type_id"]
	if p.cardTypeAccess(w, r, id) == nil {
		return
	}
	var body cardTypePutBody
	if !decodeBodyLimit(w, r, &body, true, maxCardTypeBody) {
		return
	}
	t, err := p.cards.PutCardType(r.Context(), id, body.Version, &store.CardType{UpdatedBy: requestUser(r), Name: body.Name, Fields: body.Fields, Stages: body.Stages})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, t)
}

func (p *Plugin) handleDeleteCardType(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["type_id"]
	if p.cardTypeAccess(w, r, id) == nil {
		return
	}
	if err := p.cards.DeleteCardType(r.Context(), id); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (p *Plugin) handleListCards(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["type_id"]
	if p.cardTypeAccess(w, r, id) == nil {
		return
	}
	list, err := p.cards.ListCards(r.Context(), id)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if list == nil {
		list = []*store.Card{}
	}
	writeJSON(w, http.StatusOK, list)
}

func (p *Plugin) handleCreateCard(w http.ResponseWriter, r *http.Request) {
	t := p.cardTypeAccess(w, r, mux.Vars(r)["type_id"])
	if t == nil {
		return
	}
	var body cardBody
	if !decodeBodyLimit(w, r, &body, true, maxCardBody) {
		return
	}
	if !p.requireCardPeople(w, t, body.Values, nil) {
		return
	}
	c := &store.Card{TypeID: t.ID, CreatedBy: requestUser(r), Title: body.Title, StageID: body.StageID, Values: body.Values}
	entry, err := p.cards.CreateCard(r.Context(), c)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if entry != nil {
		p.notifyCardStage(r, c, entry)
	}
	writeJSON(w, http.StatusCreated, c)
}

func (p *Plugin) handleGetCard(w http.ResponseWriter, r *http.Request) {
	if c := p.cardAccess(w, r, mux.Vars(r)["card_id"]); c != nil {
		writeJSON(w, http.StatusOK, c)
	}
}

func (p *Plugin) handlePatchCard(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["card_id"]
	old := p.cardAccess(w, r, id)
	if old == nil {
		return
	}
	var body cardPatchBody
	if !decodeBodyLimit(w, r, &body, true, maxCardBody) {
		return
	}
	if len(body.Values) > 0 {
		t, err := p.cards.GetCardType(r.Context(), old.TypeID)
		if err != nil {
			p.writeStoreError(w, err)
			return
		}
		if !p.requireCardPeople(w, t, body.Values, old.Values) {
			return
		}
	}
	c, entry, err := p.cards.PatchCard(r.Context(), id, store.CardPatch{Title: body.Title, StageID: body.StageID, Values: body.Values, UpdatedBy: requestUser(r)})
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	if entry != nil {
		p.notifyCardStage(r, c, entry)
	}
	writeJSON(w, http.StatusOK, c)
}

func (p *Plugin) handleDeleteCard(w http.ResponseWriter, r *http.Request) {
	id := mux.Vars(r)["card_id"]
	if p.cardAccess(w, r, id) == nil {
		return
	}
	if err := p.cards.DeleteCard(r.Context(), id); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
