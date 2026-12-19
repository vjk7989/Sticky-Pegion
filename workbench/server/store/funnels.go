package store

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
)

const (
	funnelCols  = `id, team_id, name, created_by, create_at, update_at`
	funnelLimit = 200
	maxStages   = 20
)

// FunnelStage is one ordered step of a funnel. Position is the array index.
type FunnelStage struct {
	ID       string `json:"id"`
	FunnelID string `json:"funnel_id"`
	Name     string `json:"name"`
	Position int    `json:"position"`
}

// Funnel is a named, ordered list of stages that leads move through.
type Funnel struct {
	ID        string         `json:"id"`
	TeamID    string         `json:"team_id"`
	Name      string         `json:"name"`
	Stages    []*FunnelStage `json:"stages"`
	CreatedBy string         `json:"created_by"`
	CreateAt  int64          `json:"create_at"`
	UpdateAt  int64          `json:"update_at"`
}

func scanFunnel(sc interface{ Scan(...any) error }) (*Funnel, error) {
	f := Funnel{Stages: []*FunnelStage{}}
	err := sc.Scan(&f.ID, &f.TeamID, &f.Name, &f.CreatedBy, &f.CreateAt, &f.UpdateAt)
	return &f, err
}

// normalizeFunnel trims and validates the name and the stage names. Stage ids
// are left as given.
func normalizeFunnel(name string, stages []*FunnelStage) (string, error) {
	name, err := contactText("name", name, 1, 128)
	if err != nil {
		return "", err
	}
	if len(stages) < 1 || len(stages) > maxStages {
		return "", invalid("stages", fmt.Sprintf("must have 1-%d entries", maxStages))
	}
	seen := map[string]bool{}
	for _, st := range stages {
		if st == nil {
			return "", invalid("stages", "must not contain null")
		}
		if st.Name, err = contactText("stage name", st.Name, 1, 64); err != nil {
			return "", err
		}
		k := strings.ToLower(st.Name)
		if seen[k] {
			return "", invalid("stage name", "must be unique within the funnel")
		}
		seen[k] = true
	}
	return name, nil
}

func (s *Store) loadStages(ctx context.Context, q dbq, funnels []*Funnel) error {
	if len(funnels) == 0 {
		return nil
	}
	ids := make([]string, len(funnels))
	byID := make(map[string]*Funnel, len(funnels))
	for i, f := range funnels {
		ids[i] = f.ID
		byID[f.ID] = f
	}
	rows, err := q.QueryContext(ctx, `SELECT id, funnel_id, name, position FROM wb_funnel_stages WHERE funnel_id = ANY($1) ORDER BY funnel_id, position`, pq.Array(ids))
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var st FunnelStage
		if err := rows.Scan(&st.ID, &st.FunnelID, &st.Name, &st.Position); err != nil {
			return err
		}
		byID[st.FunnelID].Stages = append(byID[st.FunnelID].Stages, &st)
	}
	return rows.Err()
}

// ListFunnels returns a team's funnels (at most 200) with their stages.
func (s *Store) ListFunnels(ctx context.Context, teamID string) ([]*Funnel, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+funnelCols+` FROM wb_funnels WHERE team_id = $1 ORDER BY lower(name) COLLATE "C", id LIMIT $2`, teamID, funnelLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Funnel{}
	for rows.Next() {
		f, err := scanFunnel(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	if err = s.loadStages(ctx, s.db, out); err != nil {
		return nil, err
	}
	return out, nil
}

// GetFunnel returns one funnel with its stages.
func (s *Store) GetFunnel(ctx context.Context, id string) (*Funnel, error) {
	f, err := scanFunnel(s.db.QueryRowContext(ctx, `SELECT `+funnelCols+` FROM wb_funnels WHERE id = $1`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	if err = s.loadStages(ctx, s.db, []*Funnel{f}); err != nil {
		return nil, err
	}
	return f, nil
}

// CreateFunnel validates f and inserts it with its stages (Stages[i].Name is
// used; ids and positions are assigned). It fills ID, the timestamps and the
// stage fields.
func (s *Store) CreateFunnel(ctx context.Context, f *Funnel) error {
	if !model.IsValidId(f.TeamID) {
		return invalid("team_id", "must be a valid id")
	}
	if !model.IsValidId(f.CreatedBy) {
		return invalid("created_by", "must be a valid id")
	}
	name, err := normalizeFunnel(f.Name, f.Stages)
	if err != nil {
		return err
	}
	f.Name = name
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	f.ID = model.NewId()
	f.CreateAt = model.GetMillis()
	f.UpdateAt = f.CreateAt
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_funnels (`+funnelCols+`) VALUES ($1,$2,$3,$4,$5,$6)`,
		f.ID, f.TeamID, f.Name, f.CreatedBy, f.CreateAt, f.UpdateAt); err != nil {
		return retryable(metaErr(err, "funnel"))
	}
	for i, st := range f.Stages {
		st.ID, st.FunnelID, st.Position = model.NewId(), f.ID, i
		if _, err = tx.ExecContext(ctx, `INSERT INTO wb_funnel_stages (id, funnel_id, name, position, create_at, update_at) VALUES ($1,$2,$3,$4,$5,$5)`,
			st.ID, f.ID, st.Name, i, f.CreateAt); err != nil {
			return retryable(err)
		}
	}
	return tx.Commit()
}

func stageHasLeads(ctx context.Context, tx *sql.Tx, stageID string) (bool, error) {
	var one int
	err := tx.QueryRowContext(ctx, `SELECT 1 FROM wb_leads WHERE stage_id = $1 LIMIT 1`, stageID).Scan(&one)
	if err == sql.ErrNoRows {
		return false, nil
	}
	return err == nil, err
}

// PutFunnel replaces a funnel's name and stage list. A stage with an id of this
// funnel is kept (renamed, moved); a stage without id is new; a current stage
// that is missing is deleted unless a lead is in it (ErrConflict).
func (s *Store) PutFunnel(ctx context.Context, id, name string, stages []*FunnelStage) (*Funnel, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	f, err := scanFunnel(tx.QueryRowContext(ctx, `SELECT `+funnelCols+` FROM wb_funnels WHERE id = $1 FOR UPDATE`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	if name, err = normalizeFunnel(name, stages); err != nil {
		return nil, err
	}
	if err = s.loadStages(ctx, tx, []*Funnel{f}); err != nil {
		return nil, err
	}
	current := make(map[string]bool, len(f.Stages))
	for _, st := range f.Stages {
		current[st.ID] = true
	}
	kept := map[string]bool{}
	for _, st := range stages {
		if st.ID == "" {
			continue
		}
		if !current[st.ID] || kept[st.ID] {
			return nil, invalid("stages", "id must be a distinct current stage of this funnel")
		}
		kept[st.ID] = true
	}
	for _, old := range f.Stages {
		if kept[old.ID] {
			continue
		}
		has, err := stageHasLeads(ctx, tx, old.ID)
		if err != nil {
			return nil, retryable(err)
		}
		if has {
			return nil, fmt.Errorf("%w: stage has leads", ErrConflict)
		}
		if _, err = tx.ExecContext(ctx, `DELETE FROM wb_funnel_stages WHERE id = $1`, old.ID); err != nil {
			return nil, retryable(err)
		}
	}
	now := model.GetMillis()
	for i, st := range stages {
		if st.ID == "" {
			st.ID = model.NewId()
			_, err = tx.ExecContext(ctx, `INSERT INTO wb_funnel_stages (id, funnel_id, name, position, create_at, update_at) VALUES ($1,$2,$3,$4,$5,$5)`, st.ID, id, st.Name, i, now)
		} else {
			_, err = tx.ExecContext(ctx, `UPDATE wb_funnel_stages SET name=$2, position=$3, update_at=$4 WHERE id=$1`, st.ID, st.Name, i, now)
		}
		if err != nil {
			return nil, retryable(err)
		}
		st.FunnelID, st.Position = id, i
	}
	f.Name, f.UpdateAt, f.Stages = name, now, stages
	if _, err = tx.ExecContext(ctx, `UPDATE wb_funnels SET name=$2, update_at=$3 WHERE id=$1`, id, name, now); err != nil {
		return nil, retryable(metaErr(err, "funnel"))
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return f, nil
}

// DeleteFunnel deletes a funnel and its stages unless a lead belongs to it.
func (s *Store) DeleteFunnel(ctx context.Context, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var one int
	if err = tx.QueryRowContext(ctx, `SELECT 1 FROM wb_funnels WHERE id = $1 FOR UPDATE`, id).Scan(&one); err != nil {
		return notFoundIf(err)
	}
	err = tx.QueryRowContext(ctx, `SELECT 1 FROM wb_leads WHERE funnel_id = $1 LIMIT 1`, id).Scan(&one)
	if err == nil {
		return fmt.Errorf("%w: funnel has leads", ErrConflict)
	}
	if err != sql.ErrNoRows {
		return retryable(err)
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_funnel_stages WHERE funnel_id = $1`, id); err != nil {
		return retryable(err)
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_funnels WHERE id = $1`, id); err != nil {
		return retryable(err)
	}
	return tx.Commit()
}
