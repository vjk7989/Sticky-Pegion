package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxCardTypes         = 50
	maxCardFields        = 40
	maxCardVisibleFields = 20
	maxCardOptions       = 30
	maxCardStages        = 20
	maxCardLabel         = 64
)

var cardFieldKinds = []string{"text", "number", "date", "choice", "yesno", "person", "link"}

// CardOption is one entry of a choice field.
type CardOption struct {
	ID    string `json:"id"`
	Label string `json:"label"`
}

// CardField is one field of a card type. A hidden field keeps its values.
type CardField struct {
	ID      string       `json:"id"`
	Label   string       `json:"label"`
	Kind    string       `json:"kind"`
	Options []CardOption `json:"options"`
	Hidden  bool         `json:"hidden"`
}

// CardStage is one step a card of a type can be in.
type CardStage struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// CardType is a team's own kind of record. Array order is display order.
type CardType struct {
	ID        string      `json:"id"`
	TeamID    string      `json:"team_id"`
	Name      string      `json:"name"`
	Fields    []CardField `json:"fields"`
	Stages    []CardStage `json:"stages"`
	Version   int         `json:"version"`
	CreatedBy string      `json:"created_by"`
	UpdatedBy string      `json:"updated_by"`
	CreateAt  int64       `json:"create_at"`
	UpdateAt  int64       `json:"update_at"`
}

const cardTypeCols = `id, team_id, name, fields, stages, version, created_by, updated_by, create_at, update_at`

func scanCardType(sc interface{ Scan(...any) error }) (*CardType, error) {
	var t CardType
	var fields, stages []byte
	if err := sc.Scan(&t.ID, &t.TeamID, &t.Name, &fields, &stages, &t.Version, &t.CreatedBy, &t.UpdatedBy, &t.CreateAt, &t.UpdateAt); err != nil {
		return nil, err
	}
	if err := json.Unmarshal(fields, &t.Fields); err != nil {
		return nil, err
	}
	return &t, json.Unmarshal(stages, &t.Stages)
}

// cardLabel trims a name or label and, if seen is not nil, refuses one already
// in it ignoring case.
func cardLabel(field, v string, seen map[string]bool) (string, error) {
	v, err := contactText(field, v, 1, maxCardLabel)
	if err != nil || seen == nil {
		return v, err
	}
	if seen[strings.ToLower(v)] {
		return "", invalid(field, "must be unique")
	}
	seen[strings.ToLower(v)] = true
	return v, nil
}

// normalizeCardType trims and validates everything but the ids, and turns nil
// lists into empty ones.
func normalizeCardType(t *CardType) error {
	var err error
	if t.Name, err = cardLabel("name", t.Name, nil); err != nil {
		return err
	}
	if t.Fields == nil {
		t.Fields = []CardField{}
	}
	if t.Stages == nil {
		t.Stages = []CardStage{}
	}
	if len(t.Fields) > maxCardFields {
		return invalid("fields", fmt.Sprintf("must hold at most %d in total", maxCardFields))
	}
	visible := map[string]bool{}
	for i := range t.Fields {
		f := &t.Fields[i]
		seen := visible
		if f.Hidden {
			seen = nil
		}
		if f.Label, err = cardLabel("fields", f.Label, seen); err != nil {
			return err
		}
		if !slices.Contains(cardFieldKinds, f.Kind) {
			return invalid("kind", "must be one of "+strings.Join(cardFieldKinds, ", "))
		}
		if f.Kind == "choice" && (len(f.Options) < 1 || len(f.Options) > maxCardOptions) {
			return invalid("options", fmt.Sprintf("must hold 1-%d entries", maxCardOptions))
		}
		if f.Kind != "choice" && len(f.Options) > 0 {
			return invalid("options", "are only allowed for a choice field")
		}
		if f.Options == nil {
			f.Options = []CardOption{}
		}
		labels := map[string]bool{}
		for j := range f.Options {
			if f.Options[j].Label, err = cardLabel("options", f.Options[j].Label, labels); err != nil {
				return err
			}
		}
	}
	if len(visible) > maxCardVisibleFields {
		return invalid("fields", fmt.Sprintf("must hold at most %d visible", maxCardVisibleFields))
	}
	if len(t.Stages) > maxCardStages {
		return invalid("stages", fmt.Sprintf("must hold at most %d", maxCardStages))
	}
	names := map[string]bool{}
	for i := range t.Stages {
		if t.Stages[i].Name, err = cardLabel("stages", t.Stages[i].Name, names); err != nil {
			return err
		}
	}
	return nil
}

// cardID gives a new entry its id. A sent id must be in current and is removed
// from it, so what is left in current afterwards has been dropped.
func cardID[T any](field string, id *string, current map[string]T) (T, error) {
	var old T
	if *id == "" {
		*id = model.NewId()
		return old, nil
	}
	old, ok := current[*id]
	if !ok {
		return old, invalid(field, "id must be a distinct current one")
	}
	delete(current, *id)
	return old, nil
}

// ListCardTypes returns a team's card types by name.
func (s *Store) ListCardTypes(ctx context.Context, teamID string) ([]*CardType, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+cardTypeCols+` FROM wb_card_types WHERE team_id = $1 ORDER BY lower(name) COLLATE "C", id`, teamID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*CardType{}
	for rows.Next() {
		t, err := scanCardType(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// GetCardType returns one card type.
func (s *Store) GetCardType(ctx context.Context, id string) (*CardType, error) {
	t, err := scanCardType(s.db.QueryRowContext(ctx, `SELECT `+cardTypeCols+` FROM wb_card_types WHERE id = $1`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return t, nil
}

// CreateCardType validates t and inserts it. It assigns every id (a sent one is
// ErrInvalid) and fills Version, UpdatedBy and the timestamps. A used name or a
// team at its limit is ErrConflict.
func (s *Store) CreateCardType(ctx context.Context, t *CardType) (err error) {
	if !model.IsValidId(t.TeamID) {
		return invalid("team_id", "must be a valid id")
	}
	if !model.IsValidId(t.CreatedBy) {
		return invalid("created_by", "must be a valid id")
	}
	if t.ID != "" {
		return invalid("id", "must be empty")
	}
	if err = normalizeCardType(t); err != nil {
		return err
	}
	none := map[string]bool{}
	for i := range t.Fields {
		f := &t.Fields[i]
		if _, err = cardID("fields", &f.ID, none); err != nil {
			return err
		}
		for j := range f.Options {
			if _, err = cardID("options", &f.Options[j].ID, none); err != nil {
				return err
			}
		}
	}
	for i := range t.Stages {
		if _, err = cardID("stages", &t.Stages[i].ID, none); err != nil {
			return err
		}
	}
	fields, err := json.Marshal(t.Fields)
	if err != nil {
		return err
	}
	stages, err := json.Marshal(t.Stages)
	if err != nil {
		return err
	}
	defer func() { err = retryable(err) }()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	// The team lock keeps concurrent creates from passing the limit together.
	if _, err = tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtext('wb_card_types:' || $1))`, t.TeamID); err != nil {
		return err
	}
	var n int
	if err = tx.QueryRowContext(ctx, `SELECT count(*) FROM wb_card_types WHERE team_id = $1`, t.TeamID).Scan(&n); err != nil {
		return err
	}
	if n >= maxCardTypes {
		return fmt.Errorf("%w: a team has at most %d card types", ErrConflict, maxCardTypes)
	}
	t.ID, t.Version, t.UpdatedBy = model.NewId(), 1, t.CreatedBy
	t.CreateAt = model.GetMillis()
	t.UpdateAt = t.CreateAt
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_card_types (`+cardTypeCols+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
		t.ID, t.TeamID, t.Name, fields, stages, t.Version, t.CreatedBy, t.UpdatedBy, t.CreateAt, t.UpdateAt); err != nil {
		return metaErr(err, "card type")
	}
	return tx.Commit()
}

func cardsExist(ctx context.Context, tx *sql.Tx, where string, args ...any) (bool, error) {
	var ok bool
	err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM wb_cards WHERE `+where+`)`, args...).Scan(&ok)
	return ok, err
}

// PutCardType replaces a type's name, fields and stages from in, as
// in.UpdatedBy. Entries with an id are kept, those without are new. Every
// current field must be sent and keep its kind. A stale version, a used name or
// a removed option or stage that a card uses is ErrConflict.
func (s *Store) PutCardType(ctx context.Context, id string, version int, in *CardType) (_ *CardType, err error) {
	defer func() { err = retryable(err) }()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	t, err := scanCardType(tx.QueryRowContext(ctx, `SELECT `+cardTypeCols+` FROM wb_card_types WHERE id = $1 FOR UPDATE`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	if version != t.Version {
		return nil, fmt.Errorf("%w: card type changed", ErrConflict)
	}
	if !model.IsValidId(in.UpdatedBy) {
		return nil, invalid("updated_by", "must be a valid id")
	}
	if err = normalizeCardType(in); err != nil {
		return nil, err
	}

	fields := make(map[string]CardField, len(t.Fields))
	for _, f := range t.Fields {
		fields[f.ID] = f
	}
	for i := range in.Fields {
		f := &in.Fields[i]
		old, err := cardID("fields", &f.ID, fields)
		if err != nil {
			return nil, err
		}
		if old.ID != "" && old.Kind != f.Kind {
			return nil, invalid("kind", "of a field cannot change")
		}
		options := make(map[string]CardOption, len(old.Options))
		for _, o := range old.Options {
			options[o.ID] = o
		}
		for j := range f.Options {
			if _, err = cardID("options", &f.Options[j].ID, options); err != nil {
				return nil, err
			}
		}
		for _, o := range options {
			used, err := cardsExist(ctx, tx, `type_id = $1 AND field_values ->> $2::text = $3`, id, f.ID, o.ID)
			if err != nil {
				return nil, err
			}
			if used {
				return nil, fmt.Errorf("%w: option %q is used by cards", ErrConflict, o.Label)
			}
		}
	}
	if len(fields) > 0 {
		return nil, invalid("fields", "must hold every current field; hide one instead of removing it")
	}

	stages := make(map[string]CardStage, len(t.Stages))
	for _, st := range t.Stages {
		stages[st.ID] = st
	}
	for i := range in.Stages {
		if _, err = cardID("stages", &in.Stages[i].ID, stages); err != nil {
			return nil, err
		}
	}
	for _, st := range stages {
		used, err := cardsExist(ctx, tx, `type_id = $1 AND stage_id = $2`, id, st.ID)
		if err != nil {
			return nil, err
		}
		if used {
			return nil, fmt.Errorf("%w: stage %q is used by cards", ErrConflict, st.Name)
		}
	}
	if len(t.Stages) == 0 && len(in.Stages) > 0 {
		if _, err = tx.ExecContext(ctx, `UPDATE wb_cards SET stage_id = $2 WHERE type_id = $1`, id, in.Stages[0].ID); err != nil {
			return nil, err
		}
	}

	t.Name, t.Fields, t.Stages, t.UpdatedBy = in.Name, in.Fields, in.Stages, in.UpdatedBy
	t.Version++
	t.UpdateAt = model.GetMillis()
	newFields, err := json.Marshal(t.Fields)
	if err != nil {
		return nil, err
	}
	newStages, err := json.Marshal(t.Stages)
	if err != nil {
		return nil, err
	}
	if _, err = tx.ExecContext(ctx, `UPDATE wb_card_types SET name=$2, fields=$3, stages=$4, version=$5, updated_by=$6, update_at=$7 WHERE id=$1`,
		id, t.Name, newFields, newStages, t.Version, t.UpdatedBy, t.UpdateAt); err != nil {
		return nil, metaErr(err, "card type")
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return t, nil
}

// DeleteCardType deletes a card type unless it has cards.
func (s *Store) DeleteCardType(ctx context.Context, id string) (err error) {
	defer func() { err = retryable(err) }()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var one int
	if err = tx.QueryRowContext(ctx, `SELECT 1 FROM wb_card_types WHERE id = $1 FOR UPDATE`, id).Scan(&one); err != nil {
		return notFoundIf(err)
	}
	used, err := cardsExist(ctx, tx, `type_id = $1`, id)
	if err != nil {
		return err
	}
	if used {
		return fmt.Errorf("%w: card type has cards", ErrConflict)
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_card_types WHERE id = $1`, id); err != nil {
		return err
	}
	return tx.Commit()
}
