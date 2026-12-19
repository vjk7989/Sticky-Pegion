package store

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
)

const (
	productCols  = `id, team_id, category_id, name, create_at, update_at`
	productLimit = 2000
	maxVariants  = 50
)

// ProductVariant is one sellable option of a product, e.g. "Red / XL". Position
// is the array index.
type ProductVariant struct {
	ID        string `json:"id"`
	ProductID string `json:"product_id"`
	Name      string `json:"name"`
	SKU       string `json:"sku"`
	Position  int    `json:"position"`
}

// Product belongs to one category and has up to 50 ordered variants.
type Product struct {
	ID         string            `json:"id"`
	TeamID     string            `json:"team_id"`
	CategoryID string            `json:"category_id"`
	Name       string            `json:"name"`
	Variants   []*ProductVariant `json:"variants"`
	CreateAt   int64             `json:"create_at"`
	UpdateAt   int64             `json:"update_at"`
}

func scanProduct(sc interface{ Scan(...any) error }) (*Product, error) {
	p := Product{Variants: []*ProductVariant{}}
	err := sc.Scan(&p.ID, &p.TeamID, &p.CategoryID, &p.Name, &p.CreateAt, &p.UpdateAt)
	return &p, err
}

// normalizeProduct trims and validates the name, category id and variants of p.
// Variant ids are left as given.
func normalizeProduct(p *Product) error {
	var err error
	if p.Name, err = contactText("name", p.Name, 1, 255); err != nil {
		return err
	}
	if !model.IsValidId(p.CategoryID) {
		return invalid("category_id", "must be a valid id")
	}
	if p.Variants == nil {
		p.Variants = []*ProductVariant{}
	}
	if len(p.Variants) > maxVariants {
		return invalid("variants", fmt.Sprintf("must have 0-%d entries", maxVariants))
	}
	names, skus := map[string]bool{}, map[string]bool{}
	for _, v := range p.Variants {
		if v == nil {
			return invalid("variants", "must not contain null")
		}
		if v.Name, err = contactText("variant name", v.Name, 1, 64); err != nil {
			return err
		}
		if v.SKU, err = contactText("sku", v.SKU, 0, 64); err != nil {
			return err
		}
		k := strings.ToLower(v.Name)
		if names[k] {
			return invalid("variant name", "must be unique within the product")
		}
		names[k] = true
		if v.SKU != "" {
			k = strings.ToLower(v.SKU)
			if skus[k] {
				return invalid("sku", "must be unique within the product")
			}
			skus[k] = true
		}
	}
	return nil
}

// lockProductCategory share-locks the product's category so a concurrent delete
// cannot orphan it.
func lockProductCategory(ctx context.Context, q dbq, teamID, categoryID string) error {
	var one int
	if err := q.QueryRowContext(ctx, `SELECT 1 FROM wb_product_categories WHERE id = $1 AND team_id = $2 FOR SHARE`, categoryID, teamID).Scan(&one); err != nil {
		if notFoundIf(err) == ErrNotFound {
			return invalid("category_id", "must be a category of this team")
		}
		return retryable(err)
	}
	return nil
}

func skuConflict(err error) error {
	var pqErr *pq.Error
	if errors.As(err, &pqErr) && pqErr.Code == "23505" {
		return fmt.Errorf("%w: sku already used", ErrConflict)
	}
	return retryable(err)
}

func loadProductVariants(ctx context.Context, q dbq, products []*Product) error {
	if len(products) == 0 {
		return nil
	}
	ids := make([]string, len(products))
	byID := make(map[string]*Product, len(products))
	for i, p := range products {
		ids[i] = p.ID
		byID[p.ID] = p
	}
	rows, err := q.QueryContext(ctx, `SELECT id, product_id, name, sku, position FROM wb_product_variants WHERE product_id = ANY($1) ORDER BY product_id, position`, pq.Array(ids))
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var v ProductVariant
		if err := rows.Scan(&v.ID, &v.ProductID, &v.Name, &v.SKU, &v.Position); err != nil {
			return err
		}
		byID[v.ProductID].Variants = append(byID[v.ProductID].Variants, &v)
	}
	return rows.Err()
}

// ListProducts returns a team's products (at most 2000) with their variants.
func (s *Store) ListProducts(ctx context.Context, teamID string) ([]*Product, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+productCols+` FROM wb_products WHERE team_id = $1 ORDER BY lower(name) COLLATE "C", id LIMIT $2`, teamID, productLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Product{}
	for rows.Next() {
		p, err := scanProduct(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	if err = loadProductVariants(ctx, s.db, out); err != nil {
		return nil, err
	}
	return out, nil
}

// GetProduct returns one product with its variants.
func (s *Store) GetProduct(ctx context.Context, id string) (*Product, error) {
	p, err := scanProduct(s.db.QueryRowContext(ctx, `SELECT `+productCols+` FROM wb_products WHERE id = $1`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	if err = loadProductVariants(ctx, s.db, []*Product{p}); err != nil {
		return nil, err
	}
	return p, nil
}

// CreateProduct validates p and inserts it with its variants (ids and positions
// are assigned). It fills ID, the timestamps and the variant fields.
func (s *Store) CreateProduct(ctx context.Context, p *Product) error {
	if !model.IsValidId(p.TeamID) {
		return invalid("team_id", "must be a valid id")
	}
	if err := normalizeProduct(p); err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err = lockProductCategory(ctx, tx, p.TeamID, p.CategoryID); err != nil {
		return err
	}
	p.ID = model.NewId()
	p.CreateAt = model.GetMillis()
	p.UpdateAt = p.CreateAt
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_products (`+productCols+`) VALUES ($1,$2,$3,$4,$5,$6)`,
		p.ID, p.TeamID, p.CategoryID, p.Name, p.CreateAt, p.UpdateAt); err != nil {
		return retryable(err)
	}
	for i, v := range p.Variants {
		v.ID, v.ProductID, v.Position = model.NewId(), p.ID, i
		if _, err = tx.ExecContext(ctx, `INSERT INTO wb_product_variants (id, team_id, product_id, name, sku, position, create_at, update_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$7)`,
			v.ID, p.TeamID, p.ID, v.Name, v.SKU, i, p.CreateAt); err != nil {
			return skuConflict(err)
		}
	}
	return tx.Commit()
}

// PutProduct replaces a product's name, category and variant list from in. A
// variant with an id of this product is kept (renamed, moved, new sku); a
// variant without id is new; a current variant that is missing is deleted.
func (s *Store) PutProduct(ctx context.Context, id string, in *Product) (*Product, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	p, err := scanProduct(tx.QueryRowContext(ctx, `SELECT `+productCols+` FROM wb_products WHERE id = $1 FOR UPDATE`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	if err = normalizeProduct(in); err != nil {
		return nil, err
	}
	if err = lockProductCategory(ctx, tx, p.TeamID, in.CategoryID); err != nil {
		return nil, err
	}
	if err = loadProductVariants(ctx, tx, []*Product{p}); err != nil {
		return nil, err
	}
	current := make(map[string]bool, len(p.Variants))
	for _, v := range p.Variants {
		current[v.ID] = true
	}
	kept := map[string]bool{}
	for _, v := range in.Variants {
		if v.ID == "" {
			continue
		}
		if !current[v.ID] || kept[v.ID] {
			return nil, invalid("variants", "id must be a distinct current variant of this product")
		}
		kept[v.ID] = true
	}
	for _, old := range p.Variants {
		if kept[old.ID] {
			continue
		}
		if _, err = tx.ExecContext(ctx, `DELETE FROM wb_product_variants WHERE id = $1`, old.ID); err != nil {
			return nil, retryable(err)
		}
	}
	// Clear kept skus first so skus can move between variants in one PUT.
	if _, err = tx.ExecContext(ctx, `UPDATE wb_product_variants SET sku = '' WHERE product_id = $1`, id); err != nil {
		return nil, retryable(err)
	}
	now := model.GetMillis()
	for i, v := range in.Variants {
		if v.ID == "" {
			v.ID = model.NewId()
			_, err = tx.ExecContext(ctx, `INSERT INTO wb_product_variants (id, team_id, product_id, name, sku, position, create_at, update_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$7)`,
				v.ID, p.TeamID, id, v.Name, v.SKU, i, now)
		} else {
			_, err = tx.ExecContext(ctx, `UPDATE wb_product_variants SET name=$2, sku=$3, position=$4, update_at=$5 WHERE id=$1`, v.ID, v.Name, v.SKU, i, now)
		}
		if err != nil {
			return nil, skuConflict(err)
		}
		v.ProductID, v.Position = id, i
	}
	p.Name, p.CategoryID, p.UpdateAt, p.Variants = in.Name, in.CategoryID, now, in.Variants
	if _, err = tx.ExecContext(ctx, `UPDATE wb_products SET name=$2, category_id=$3, update_at=$4 WHERE id=$1`, id, p.Name, p.CategoryID, now); err != nil {
		return nil, retryable(err)
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return p, nil
}

// DeleteProduct deletes a product and its variants.
func (s *Store) DeleteProduct(ctx context.Context, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var one int
	if err = tx.QueryRowContext(ctx, `SELECT 1 FROM wb_products WHERE id = $1 FOR UPDATE`, id).Scan(&one); err != nil {
		return notFoundIf(err)
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_product_variants WHERE product_id = $1`, id); err != nil {
		return retryable(err)
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_products WHERE id = $1`, id); err != nil {
		return retryable(err)
	}
	return tx.Commit()
}
