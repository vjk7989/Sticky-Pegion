package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"time"
	"unicode/utf8"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxCardsPerType   = 2000
	maxCardValueBytes = 16 << 10
)

var cardNumber = regexp.MustCompile(`^-?[0-9]{1,15}(\.[0-9]{1,6})?$`)

// Card is one record of a card type. Values is keyed by field id.
type Card struct {
	ID        string            `json:"id"`
	TypeID    string            `json:"type_id"`
	TeamID    string            `json:"team_id"`
	Title     string            `json:"title"`
	StageID   string            `json:"stage_id"`
	Values    map[string]string `json:"values"`
	CreatedBy string            `json:"created_by"`
	UpdatedBy string            `json:"updated_by"`
	CreateAt  int64             `json:"create_at"`
	UpdateAt  int64             `json:"update_at"`
}

// CardPatch changes the fields that are not nil and the value keys it holds.
type CardPatch struct {
	Title     *string
	StageID   *string
	Values    map[string]string
	UpdatedBy string
}

// StageEntry says that a card entered a stage. UserIDs are the distinct people
// in its visible person fields, in field order.
type StageEntry struct {
	StageName string
	Created   bool
	UserIDs   []string
}

const cardCols = `id, type_id, team_id, title, stage_id, field_values, created_by, updated_by, create_at, update_at`

func scanCard(sc interface{ Scan(...any) error }) (*Card, error) {
	var c Card
	var values []byte
	if err := sc.Scan(&c.ID, &c.TypeID, &c.TeamID, &c.Title, &c.StageID, &values, &c.CreatedBy, &c.UpdatedBy, &c.CreateAt, &c.UpdateAt); err != nil {
		return nil, err
	}
	return &c, json.Unmarshal(values, &c.Values)
}

// lockCardType reads a type and row-locks it, so its fields and stages cannot
// change before the card is written.
func lockCardType(ctx context.Context, tx *sql.Tx, id, lock string) (*CardType, error) {
	t, err := scanCardType(tx.QueryRowContext(ctx, `SELECT `+cardTypeCols+` FROM wb_card_types WHERE id = $1 `+lock, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return t, nil
}

// cardValue checks a non-empty value of a field that is not text.
func cardValue(f CardField, v string) error {
	ok := false
	switch f.Kind {
	case "number":
		ok = cardNumber.MatchString(v)
	case "date":
		_, err := time.Parse("2006-01-02", v)
		ok = err == nil
	case "choice":
		ok = slices.ContainsFunc(f.Options, func(o CardOption) bool { return o.ID == v })
	case "yesno":
		ok = v == "yes" || v == "no"
	case "person":
		ok = model.IsValidId(v)
	case "link":
		u, err := url.Parse(v)
		ok = err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Hostname() != "" && utf8.RuneCountInString(v) <= 1000 && validText("values", v) == nil
	}
	if !ok {
		return invalid("values", fmt.Sprintf("holds an invalid %s for %q", f.Kind, f.Label))
	}
	return nil
}

// setCardValues checks the sent values against t and writes them into stored.
// An empty string removes the key.
func setCardValues(t *CardType, stored, sent map[string]string) error {
	if len(sent) == 0 {
		return nil
	}
	fields := map[string]CardField{}
	for _, f := range t.Fields {
		if !f.Hidden {
			fields[f.ID] = f
		}
	}
	for id, v := range sent {
		f, ok := fields[id]
		if !ok {
			return invalid("values", "holds an unknown field")
		}
		if v == "" {
			delete(stored, id)
			continue
		}
		var err error
		if f.Kind == "text" {
			v, err = contactText("values", v, 1, 1000)
		} else {
			err = cardValue(f, v)
		}
		if err != nil {
			return err
		}
		stored[id] = v
	}
	total := 0
	for _, v := range stored {
		total += len(v)
	}
	if total > maxCardValueBytes {
		return invalid("values", fmt.Sprintf("must be at most %d bytes in total", maxCardValueBytes))
	}
	return nil
}

// hideCardValues drops the values of fields that are not visible in t.
func hideCardValues(t *CardType, c *Card) {
	visible := map[string]string{}
	for _, f := range t.Fields {
		if v, ok := c.Values[f.ID]; ok && !f.Hidden {
			visible[f.ID] = v
		}
	}
	c.Values = visible
}

// stageEntry describes c entering its stage. It is nil if t has no stages.
func stageEntry(t *CardType, c *Card, created bool) *StageEntry {
	i := slices.IndexFunc(t.Stages, func(s CardStage) bool { return s.ID == c.StageID })
	if i < 0 {
		return nil
	}
	e := &StageEntry{StageName: t.Stages[i].Name, Created: created, UserIDs: []string{}}
	for _, f := range t.Fields {
		if v := c.Values[f.ID]; f.Kind == "person" && !f.Hidden && v != "" && !slices.Contains(e.UserIDs, v) {
			e.UserIDs = append(e.UserIDs, v)
		}
	}
	return e
}

func checkCardStage(t *CardType, stageID string) error {
	if len(t.Stages) == 0 && stageID == "" {
		return nil
	}
	if !slices.ContainsFunc(t.Stages, func(s CardStage) bool { return s.ID == stageID }) {
		return invalid("stage_id", "must be a stage of this card type")
	}
	return nil
}

// ListCards returns a type's cards, newest first.
func (s *Store) ListCards(ctx context.Context, typeID string) ([]*Card, error) {
	t, err := s.GetCardType(ctx, typeID)
	if err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT `+cardCols+` FROM wb_cards WHERE type_id = $1 ORDER BY create_at DESC, id`, typeID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Card{}
	for rows.Next() {
		c, err := scanCard(rows)
		if err != nil {
			return nil, err
		}
		hideCardValues(t, c)
		out = append(out, c)
	}
	return out, rows.Err()
}

// GetCard returns one card.
func (s *Store) GetCard(ctx context.Context, id string) (*Card, error) {
	c, err := scanCard(s.db.QueryRowContext(ctx, `SELECT `+cardCols+` FROM wb_cards WHERE id = $1`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	t, err := s.GetCardType(ctx, c.TypeID)
	if err != nil {
		return nil, err
	}
	hideCardValues(t, c)
	return c, nil
}

// CreateCard validates c and inserts it in the type's team. It fills ID, TeamID,
// UpdatedBy, the timestamps and, if none is given, the first stage. A type at
// its card limit is ErrConflict. The entry is nil if the type has no stages.
func (s *Store) CreateCard(ctx context.Context, c *Card) (_ *StageEntry, err error) {
	if !model.IsValidId(c.CreatedBy) {
		return nil, invalid("created_by", "must be a valid id")
	}
	if c.Title, err = contactText("title", c.Title, 1, 255); err != nil {
		return nil, err
	}
	defer func() { err = retryable(err) }()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	// FOR UPDATE also keeps concurrent creates from passing the limit together.
	t, err := lockCardType(ctx, tx, c.TypeID, "FOR UPDATE")
	if err != nil {
		return nil, err
	}
	var n int
	if err = tx.QueryRowContext(ctx, `SELECT count(*) FROM wb_cards WHERE type_id = $1`, t.ID).Scan(&n); err != nil {
		return nil, err
	}
	if n >= maxCardsPerType {
		return nil, fmt.Errorf("%w: a card type has at most %d cards", ErrConflict, maxCardsPerType)
	}
	if c.StageID == "" && len(t.Stages) > 0 {
		c.StageID = t.Stages[0].ID
	}
	if err = checkCardStage(t, c.StageID); err != nil {
		return nil, err
	}
	stored := map[string]string{}
	if err = setCardValues(t, stored, c.Values); err != nil {
		return nil, err
	}
	values, err := json.Marshal(stored)
	if err != nil {
		return nil, err
	}
	c.ID, c.TeamID, c.Values, c.UpdatedBy = model.NewId(), t.TeamID, stored, c.CreatedBy
	c.CreateAt = model.GetMillis()
	c.UpdateAt = c.CreateAt
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_cards (`+cardCols+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
		c.ID, c.TypeID, c.TeamID, c.Title, c.StageID, values, c.CreatedBy, c.UpdatedBy, c.CreateAt, c.UpdateAt); err != nil {
		return nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return stageEntry(t, c, true), nil
}

// PatchCard applies patch. Only the keys sent are checked and changed. The entry
// is nil unless the card moved to another stage.
func (s *Store) PatchCard(ctx context.Context, id string, patch CardPatch) (_ *Card, _ *StageEntry, err error) {
	if !model.IsValidId(patch.UpdatedBy) {
		return nil, nil, invalid("updated_by", "must be a valid id")
	}
	defer func() { err = retryable(err) }()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, nil, err
	}
	defer func() { _ = tx.Rollback() }()
	// Lock order is type, then card, so the type id is read before both.
	var typeID string
	if err = tx.QueryRowContext(ctx, `SELECT type_id FROM wb_cards WHERE id = $1`, id).Scan(&typeID); err != nil {
		return nil, nil, notFoundIf(err)
	}
	t, err := lockCardType(ctx, tx, typeID, "FOR SHARE")
	if err != nil {
		return nil, nil, err
	}
	c, err := scanCard(tx.QueryRowContext(ctx, `SELECT `+cardCols+` FROM wb_cards WHERE id = $1 FOR UPDATE`, id))
	if err != nil {
		return nil, nil, notFoundIf(err)
	}
	if patch.Title != nil {
		if c.Title, err = contactText("title", *patch.Title, 1, 255); err != nil {
			return nil, nil, err
		}
	}
	moved := false
	if patch.StageID != nil {
		if err = checkCardStage(t, *patch.StageID); err != nil {
			return nil, nil, err
		}
		moved = *patch.StageID != c.StageID
		c.StageID = *patch.StageID
	}
	if err = setCardValues(t, c.Values, patch.Values); err != nil {
		return nil, nil, err
	}
	values, err := json.Marshal(c.Values)
	if err != nil {
		return nil, nil, err
	}
	c.UpdatedBy, c.UpdateAt = patch.UpdatedBy, model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_cards SET title=$2, stage_id=$3, field_values=$4, updated_by=$5, update_at=$6 WHERE id=$1`,
		id, c.Title, c.StageID, values, c.UpdatedBy, c.UpdateAt); err != nil {
		return nil, nil, err
	}
	if err = tx.Commit(); err != nil {
		return nil, nil, err
	}
	hideCardValues(t, c)
	var entry *StageEntry
	if moved {
		entry = stageEntry(t, c, false)
	}
	return c, entry, nil
}

// DeleteCard permanently deletes a card and its inbox items.
func (s *Store) DeleteCard(ctx context.Context, id string) (err error) {
	defer func() { err = retryable(err) }()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	res, err := tx.ExecContext(ctx, `DELETE FROM wb_cards WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return ErrNotFound
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_inbox WHERE card_id = $1`, id); err != nil {
		return err
	}
	return tx.Commit()
}
