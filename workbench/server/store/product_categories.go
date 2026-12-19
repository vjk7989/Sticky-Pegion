package store

import (
	"context"
	"database/sql"
	"fmt"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	categoryCols  = "id, team_id, name, create_at, update_at"
	categoryLimit = 1000
)

// ProductCategory is a flat, team-wide grouping of products. Names are unique
// per team ignoring case.
type ProductCategory struct {
	ID       string `json:"id"`
	TeamID   string `json:"team_id"`
	Name     string `json:"name"`
	CreateAt int64  `json:"create_at"`
	UpdateAt int64  `json:"update_at"`
}

func scanCategory(sc interface{ Scan(...any) error }) (*ProductCategory, error) {
	var c ProductCategory
	err := sc.Scan(&c.ID, &c.TeamID, &c.Name, &c.CreateAt, &c.UpdateAt)
	return &c, err
}

// ListCategories returns a team's categories (at most 1000), never nil.
func (s *Store) ListCategories(ctx context.Context, teamID string) ([]*ProductCategory, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+categoryCols+` FROM wb_product_categories WHERE team_id = $1 ORDER BY lower(name) COLLATE "C", id LIMIT $2`, teamID, categoryLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*ProductCategory{}
	for rows.Next() {
		c, err := scanCategory(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// GetCategory returns a category or ErrNotFound.
func (s *Store) GetCategory(ctx context.Context, id string) (*ProductCategory, error) {
	c, err := scanCategory(s.db.QueryRowContext(ctx, `SELECT `+categoryCols+` FROM wb_product_categories WHERE id = $1`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return c, nil
}

// CreateCategory validates c and inserts it. It fills ID and the timestamps.
func (s *Store) CreateCategory(ctx context.Context, c *ProductCategory) error {
	if !model.IsValidId(c.TeamID) {
		return invalid("team_id", "must be a valid id")
	}
	var err error
	if c.Name, err = contactText("name", c.Name, 1, 64); err != nil {
		return err
	}
	c.ID = model.NewId()
	c.CreateAt = model.GetMillis()
	c.UpdateAt = c.CreateAt
	if _, err = s.db.ExecContext(ctx, `INSERT INTO wb_product_categories (`+categoryCols+`) VALUES ($1,$2,$3,$4,$5)`,
		c.ID, c.TeamID, c.Name, c.CreateAt, c.UpdateAt); err != nil {
		return retryable(metaErr(err, "category"))
	}
	return nil
}

// RenameCategory sets a category's name.
func (s *Store) RenameCategory(ctx context.Context, id, name string) (*ProductCategory, error) {
	name, err := contactText("name", name, 1, 64)
	if err != nil {
		return nil, err
	}
	c, err := scanCategory(s.db.QueryRowContext(ctx, `UPDATE wb_product_categories SET name = $2, update_at = $3 WHERE id = $1 RETURNING `+categoryCols,
		id, name, model.GetMillis()))
	if err != nil {
		return nil, notFoundIf(metaErr(err, "category"))
	}
	return c, nil
}

// DeleteCategory deletes a category unless a product belongs to it (ErrConflict).
func (s *Store) DeleteCategory(ctx context.Context, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var team string
	if err = tx.QueryRowContext(ctx, `SELECT team_id FROM wb_product_categories WHERE id = $1 FOR UPDATE`, id).Scan(&team); err != nil {
		return notFoundIf(err)
	}
	var one int
	err = tx.QueryRowContext(ctx, `SELECT 1 FROM wb_products WHERE category_id = $1 LIMIT 1`, id).Scan(&one)
	if err == nil {
		return fmt.Errorf("%w: category has products", ErrConflict)
	}
	if err != sql.ErrNoRows {
		return retryable(err)
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_product_categories WHERE id = $1`, id); err != nil {
		return retryable(err)
	}
	return tx.Commit()
}
