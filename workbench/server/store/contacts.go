package store

import (
	"context"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	contactCols  = `id, team_id, kind, name, organization_id, title, email, phone, location, notes, created_by, create_at, update_at`
	contactLimit = 5000

	ContactPerson       = "person"
	ContactOrganization = "organization"
)

// Contact is an external person or organization of a team. Kind never changes.
type Contact struct {
	ID             string `json:"id"`
	TeamID         string `json:"team_id"`
	Kind           string `json:"kind"`
	Name           string `json:"name"`
	OrganizationID string `json:"organization_id"`
	Title          string `json:"title"`
	Email          string `json:"email"`
	Phone          string `json:"phone"`
	Location       string `json:"location"`
	Notes          string `json:"notes"`
	CreatedBy      string `json:"created_by"`
	CreateAt       int64  `json:"create_at"`
	UpdateAt       int64  `json:"update_at"`
}

// ContactPatch updates only the non-nil fields.
type ContactPatch struct {
	Name           *string
	OrganizationID *string
	Title          *string
	Email          *string
	Phone          *string
	Location       *string
	Notes          *string
}

func scanContact(sc interface{ Scan(...any) error }) (*Contact, error) {
	var c Contact
	err := sc.Scan(&c.ID, &c.TeamID, &c.Kind, &c.Name, &c.OrganizationID, &c.Title, &c.Email, &c.Phone, &c.Location, &c.Notes, &c.CreatedBy, &c.CreateAt, &c.UpdateAt)
	return &c, err
}

func contactText(field, v string, min, max int) (string, error) {
	v = strings.TrimSpace(v)
	if n := utf8.RuneCountInString(v); n < min || n > max {
		return "", invalid(field, fmt.Sprintf("must be %d-%d characters", min, max))
	}
	return v, validText(field, v)
}

// normalizeContact trims and validates every field except the organization link.
func normalizeContact(c *Contact) error {
	var err error
	if c.Name, err = contactText("name", c.Name, 1, 255); err != nil {
		return err
	}
	if c.Title, err = contactText("title", c.Title, 0, 128); err != nil {
		return err
	}
	if c.Email, err = contactText("email", c.Email, 0, 254); err != nil {
		return err
	}
	c.Email = strings.ToLower(c.Email)
	if c.Email != "" && !model.IsValidEmail(c.Email) {
		return invalid("email", "is not a valid address")
	}
	if c.Phone, err = contactText("phone", c.Phone, 0, 64); err != nil {
		return err
	}
	if c.Location, err = contactText("location", c.Location, 0, 128); err != nil {
		return err
	}
	if c.Notes, err = contactText("notes", c.Notes, 0, 4000); err != nil {
		return err
	}
	return nil
}

// lockContactOrg checks the contact's organization link and share-locks the
// organization so a concurrent delete cannot orphan it.
func lockContactOrg(ctx context.Context, q dbq, c *Contact) error {
	if c.Kind == ContactOrganization {
		if c.OrganizationID != "" {
			return invalid("organization_id", "must be empty for an organization")
		}
		return nil
	}
	if c.OrganizationID == "" {
		return nil
	}
	if !model.IsValidId(c.OrganizationID) {
		return invalid("organization_id", "must be empty or a valid id")
	}
	var team, kind string
	if err := q.QueryRowContext(ctx, `SELECT team_id, kind FROM wb_contacts WHERE id = $1 FOR SHARE`, c.OrganizationID).Scan(&team, &kind); err != nil {
		if notFoundIf(err) == ErrNotFound {
			return invalid("organization_id", "does not exist")
		}
		return retryable(err)
	}
	if team != c.TeamID || kind != ContactOrganization {
		return invalid("organization_id", "must be an organization of the same team")
	}
	return nil
}

// ListContacts returns the team's contacts by name, never nil.
func (s *Store) ListContacts(ctx context.Context, teamID string) ([]*Contact, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+contactCols+` FROM wb_contacts WHERE team_id = $1 ORDER BY lower(name) COLLATE "C", id LIMIT $2`, teamID, contactLimit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*Contact{}
	for rows.Next() {
		c, err := scanContact(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// GetContact returns one contact.
func (s *Store) GetContact(ctx context.Context, id string) (*Contact, error) {
	c, err := scanContact(s.db.QueryRowContext(ctx, `SELECT `+contactCols+` FROM wb_contacts WHERE id = $1`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return c, nil
}

// CreateContact validates c and inserts it. It fills ID and the timestamps.
func (s *Store) CreateContact(ctx context.Context, c *Contact) error {
	if !model.IsValidId(c.TeamID) {
		return invalid("team_id", "must be a valid id")
	}
	if !model.IsValidId(c.CreatedBy) {
		return invalid("created_by", "must be a valid id")
	}
	if c.Kind != ContactPerson && c.Kind != ContactOrganization {
		return invalid("kind", "must be person or organization")
	}
	if err := normalizeContact(c); err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err = lockContactOrg(ctx, tx, c); err != nil {
		return err
	}
	c.ID = model.NewId()
	c.CreateAt = model.GetMillis()
	c.UpdateAt = c.CreateAt
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_contacts (`+contactCols+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
		c.ID, c.TeamID, c.Kind, c.Name, c.OrganizationID, c.Title, c.Email, c.Phone, c.Location, c.Notes, c.CreatedBy, c.CreateAt, c.UpdateAt); err != nil {
		return retryable(err)
	}
	return tx.Commit()
}

// PatchContact updates the non-nil fields of a contact.
func (s *Store) PatchContact(ctx context.Context, id string, p ContactPatch) (*Contact, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	c, err := scanContact(tx.QueryRowContext(ctx, `SELECT `+contactCols+` FROM wb_contacts WHERE id = $1 FOR UPDATE`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	orgChanged := p.OrganizationID != nil && *p.OrganizationID != c.OrganizationID
	for dst, src := range map[*string]*string{&c.Name: p.Name, &c.OrganizationID: p.OrganizationID, &c.Title: p.Title, &c.Email: p.Email, &c.Phone: p.Phone, &c.Location: p.Location, &c.Notes: p.Notes} {
		if src != nil {
			*dst = *src
		}
	}
	if err = normalizeContact(c); err != nil {
		return nil, err
	}
	if orgChanged || c.Kind == ContactOrganization {
		if err = lockContactOrg(ctx, tx, c); err != nil {
			return nil, err
		}
	}
	c.UpdateAt = model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_contacts SET name=$2, organization_id=$3, title=$4, email=$5, phone=$6, location=$7, notes=$8, update_at=$9 WHERE id=$1`,
		c.ID, c.Name, c.OrganizationID, c.Title, c.Email, c.Phone, c.Location, c.Notes, c.UpdateAt); err != nil {
		return nil, retryable(err)
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return c, nil
}

// DeleteContact deletes a contact. Deleting an organization clears the link of
// the people that belonged to it.
func (s *Store) DeleteContact(ctx context.Context, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var kind string
	if err = tx.QueryRowContext(ctx, `SELECT kind FROM wb_contacts WHERE id = $1 FOR UPDATE`, id).Scan(&kind); err != nil {
		return notFoundIf(err)
	}
	if kind == ContactOrganization {
		if _, err = tx.ExecContext(ctx, `UPDATE wb_contacts SET organization_id = '', update_at = $2 WHERE organization_id = $1`, id, model.GetMillis()); err != nil {
			return retryable(err)
		}
		if _, err = tx.ExecContext(ctx, `UPDATE wb_leads SET customer_id = '', update_at = $2 WHERE customer_id = $1`, id, model.GetMillis()); err != nil {
			return retryable(err)
		}
	} else {
		if _, err = tx.ExecContext(ctx, `DELETE FROM wb_applications WHERE candidate_id = $1`, id); err != nil {
			return retryable(err)
		}
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_contacts WHERE id = $1`, id); err != nil {
		return retryable(err)
	}
	return tx.Commit()
}
