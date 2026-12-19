package store

import (
	"context"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	leadCols  = `id, team_id, funnel_id, stage_id, customer_id, title, owner_id, status, created_by, create_at, update_at`
	leadLimit = 5000
)

// Lead is a sales opportunity placed in one stage of one funnel. FunnelID
// never changes.
type Lead struct {
	ID         string `json:"id"`
	TeamID     string `json:"team_id"`
	FunnelID   string `json:"funnel_id"`
	StageID    string `json:"stage_id"`
	CustomerID string `json:"customer_id"`
	Title      string `json:"title"`
	OwnerID    string `json:"owner_id"`
	Status     string `json:"status"`
	CreatedBy  string `json:"created_by"`
	CreateAt   int64  `json:"create_at"`
	UpdateAt   int64  `json:"update_at"`
}

// LeadPatch updates only the non-nil fields.
type LeadPatch struct {
	Title      *string
	StageID    *string
	CustomerID *string
	OwnerID    *string
	Status     *string
}

func scanLead(sc interface{ Scan(...any) error }) (*Lead, error) {
	var l Lead
	err := sc.Scan(&l.ID, &l.TeamID, &l.FunnelID, &l.StageID, &l.CustomerID, &l.Title, &l.OwnerID, &l.Status, &l.CreatedBy, &l.CreateAt, &l.UpdateAt)
	return &l, err
}

// lockLeadRefs validates the lead's fields and share-locks the funnel, stage
// and customer rows so a concurrent delete cannot orphan the lead.
func lockLeadRefs(ctx context.Context, q dbq, l *Lead) error {
	var err error
	if l.Title, err = contactText("title", l.Title, 1, 255); err != nil {
		return err
	}
	if !model.IsValidId(l.OwnerID) {
		return invalid("owner_id", "must be a valid id")
	}
	switch l.Status {
	case "open", "won", "lost":
	default:
		return invalid("status", "must be open, won or lost")
	}
	var one int
	if !model.IsValidId(l.FunnelID) {
		return invalid("funnel_id", "must be a funnel of this team")
	}
	if err = q.QueryRowContext(ctx, `SELECT 1 FROM wb_funnels WHERE id = $1 AND team_id = $2 FOR SHARE`, l.FunnelID, l.TeamID).Scan(&one); err != nil {
		if notFoundIf(err) == ErrNotFound {
			return invalid("funnel_id", "must be a funnel of this team")
		}
		return retryable(err)
	}
	if !model.IsValidId(l.StageID) {
		return invalid("stage_id", "must be a stage of the funnel")
	}
	if err = q.QueryRowContext(ctx, `SELECT 1 FROM wb_funnel_stages WHERE id = $1 AND funnel_id = $2 FOR SHARE`, l.StageID, l.FunnelID).Scan(&one); err != nil {
		if notFoundIf(err) == ErrNotFound {
			return invalid("stage_id", "must be a stage of the funnel")
		}
		return retryable(err)
	}
	if l.CustomerID == "" {
		return nil
	}
	if !model.IsValidId(l.CustomerID) {
		return invalid("customer_id", "must be empty or an organization of this team")
	}
	if err = q.QueryRowContext(ctx, `SELECT 1 FROM wb_contacts WHERE id = $1 AND team_id = $2 AND kind = 'organization' FOR SHARE`, l.CustomerID, l.TeamID).Scan(&one); err != nil {
		if notFoundIf(err) == ErrNotFound {
			return invalid("customer_id", "must be empty or an organization of this team")
		}
		return retryable(err)
	}
	return nil
}

// ListLeads returns the team's leads oldest first, never nil.
func (s *Store) ListLeads(ctx context.Context, teamID string) ([]*Lead, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+leadCols+` FROM wb_leads WHERE team_id = $1 ORDER BY create_at, id LIMIT $2`, teamID, leadLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Lead{}
	for rows.Next() {
		l, err := scanLead(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// GetLead returns one lead.
func (s *Store) GetLead(ctx context.Context, id string) (*Lead, error) {
	l, err := scanLead(s.db.QueryRowContext(ctx, `SELECT `+leadCols+` FROM wb_leads WHERE id = $1`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return l, nil
}

// CreateLead validates l and inserts it. It fills ID and the timestamps.
func (s *Store) CreateLead(ctx context.Context, l *Lead) error {
	if !model.IsValidId(l.TeamID) {
		return invalid("team_id", "must be a valid id")
	}
	if !model.IsValidId(l.CreatedBy) {
		return invalid("created_by", "must be a valid id")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err = lockLeadRefs(ctx, tx, l); err != nil {
		return err
	}
	l.ID = model.NewId()
	l.CreateAt = model.GetMillis()
	l.UpdateAt = l.CreateAt
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_leads (`+leadCols+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
		l.ID, l.TeamID, l.FunnelID, l.StageID, l.CustomerID, l.Title, l.OwnerID, l.Status, l.CreatedBy, l.CreateAt, l.UpdateAt); err != nil {
		return retryable(err)
	}
	return tx.Commit()
}

// PatchLead updates the non-nil fields of a lead.
func (s *Store) PatchLead(ctx context.Context, id string, p LeadPatch) (*Lead, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	l, err := scanLead(tx.QueryRowContext(ctx, `SELECT `+leadCols+` FROM wb_leads WHERE id = $1 FOR UPDATE`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	for dst, src := range map[*string]*string{&l.Title: p.Title, &l.StageID: p.StageID, &l.CustomerID: p.CustomerID, &l.OwnerID: p.OwnerID, &l.Status: p.Status} {
		if src != nil {
			*dst = *src
		}
	}
	if err = lockLeadRefs(ctx, tx, l); err != nil {
		return nil, err
	}
	l.UpdateAt = model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_leads SET stage_id=$2, customer_id=$3, title=$4, owner_id=$5, status=$6, update_at=$7 WHERE id=$1`,
		l.ID, l.StageID, l.CustomerID, l.Title, l.OwnerID, l.Status, l.UpdateAt); err != nil {
		return nil, retryable(err)
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return l, nil
}

// DeleteLead deletes a lead.
func (s *Store) DeleteLead(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM wb_leads WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n == 0 {
		return ErrNotFound
	}
	return nil
}
