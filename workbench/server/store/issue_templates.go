package store

import (
	"context"
	"database/sql"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxIssueTemplates      = 50
	maxTemplateDescription = 20000
)

// IssueTemplate pre-fills new issues of a project.
type IssueTemplate struct {
	ID          string   `json:"id"`
	ProjectID   string   `json:"project_id"`
	Name        string   `json:"name"`
	Title       string   `json:"title"`
	Description string   `json:"description"`
	Priority    int      `json:"priority"`
	LabelIDs    []string `json:"label_ids"`
	CreatedBy   string   `json:"created_by"`
	CreateAt    int64    `json:"create_at"`
	UpdateAt    int64    `json:"update_at"`
}

// IssueTemplatePatch updates only the non-nil fields.
type IssueTemplatePatch struct {
	Name        *string
	Title       *string
	Description *string
	Priority    *int
	LabelIDs    *[]string
}

// issueTemplateSelect reads only the labels that still exist.
const issueTemplateSelect = `SELECT t.id, t.project_id, t.name, t.title, t.description, t.priority,
	ARRAY(SELECT l.id FROM wb_labels l WHERE l.id = ANY(t.label_ids) ORDER BY l.id),
	t.created_by, t.create_at, t.update_at FROM wb_issue_templates t`

func scanIssueTemplate(sc interface{ Scan(...any) error }) (*IssueTemplate, error) {
	t := IssueTemplate{LabelIDs: []string{}}
	err := sc.Scan(&t.ID, &t.ProjectID, &t.Name, &t.Title, &t.Description, &t.Priority,
		pq.Array(&t.LabelIDs), &t.CreatedBy, &t.CreateAt, &t.UpdateAt)
	return &t, err
}

// normalize validates the editable fields, trimming name and title and
// deduping and sorting the labels.
func (t *IssueTemplate) normalize() (err error) {
	if t.Name, err = metaName(t.Name, 64); err != nil {
		return err
	}
	t.Title = strings.TrimSpace(t.Title)
	if utf8.RuneCountInString(t.Title) > 256 {
		return invalid("title", "must be at most 256 characters")
	}
	if err = validText("title", t.Title); err != nil {
		return err
	}
	if utf8.RuneCountInString(t.Description) > maxTemplateDescription {
		return invalid("description", fmt.Sprintf("must be at most %d characters", maxTemplateDescription))
	}
	if err = validText("description", t.Description); err != nil {
		return err
	}
	if err = validPriority(t.Priority); err != nil {
		return err
	}
	t.LabelIDs, err = normLabelIDs(t.LabelIDs)
	return err
}

// ListIssueTemplates returns a project's templates ordered by lower(name).
func (s *Store) ListIssueTemplates(ctx context.Context, projectID string) ([]*IssueTemplate, error) {
	if !model.IsValidId(projectID) {
		return nil, invalid("project_id", "must be a valid id")
	}
	rows, err := s.db.QueryContext(ctx, issueTemplateSelect+` WHERE t.project_id = $1 ORDER BY lower(t.name), t.id`, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*IssueTemplate{}
	for rows.Next() {
		t, err := scanIssueTemplate(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// GetIssueTemplate returns one template.
func (s *Store) GetIssueTemplate(ctx context.Context, id string) (*IssueTemplate, error) {
	if !model.IsValidId(id) {
		return nil, invalid("id", "must be a valid id")
	}
	t, err := scanIssueTemplate(s.db.QueryRowContext(ctx, issueTemplateSelect+` WHERE t.id = $1`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return t, nil
}

// CreateIssueTemplate validates t and inserts it. It fills ID and the timestamps.
func (s *Store) CreateIssueTemplate(ctx context.Context, t *IssueTemplate) (err error) {
	defer func() { err = retryable(err) }()
	if !model.IsValidId(t.ProjectID) {
		return invalid("project_id", "must be a valid id")
	}
	if !model.IsValidId(t.CreatedBy) {
		return invalid("created_by", "must be a valid id")
	}
	if err = t.normalize(); err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if _, err = tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtext('wb_issue_templates:' || $1))`, t.ProjectID); err != nil {
		return err
	}
	if err = s.projectExists(ctx, tx, t.ProjectID); err != nil {
		return err
	}
	var n int
	if err = tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM wb_issue_templates WHERE project_id = $1`, t.ProjectID).Scan(&n); err != nil {
		return err
	}
	if n >= maxIssueTemplates {
		return fmt.Errorf("%w: a project has at most %d templates", ErrConflict, maxIssueTemplates)
	}
	if err = checkMeta(ctx, tx, t.ProjectID, "", "", t.LabelIDs); err != nil {
		return err
	}
	t.ID = model.NewId()
	t.CreateAt = model.GetMillis()
	t.UpdateAt = t.CreateAt
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_issue_templates (id, project_id, name, title, description, priority, label_ids, created_by, create_at, update_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, t.ID, t.ProjectID, t.Name, t.Title, t.Description, t.Priority,
		pq.Array(t.LabelIDs), t.CreatedBy, t.CreateAt, t.UpdateAt); err != nil {
		return metaErr(err, "template")
	}
	return tx.Commit()
}

// PatchIssueTemplate updates the non-nil fields. A patch that changes nothing
// writes nothing and leaves update_at unchanged.
func (s *Store) PatchIssueTemplate(ctx context.Context, id string, p IssueTemplatePatch) (_ *IssueTemplate, err error) {
	defer func() { err = retryable(err) }()
	if !model.IsValidId(id) {
		return nil, invalid("id", "must be a valid id")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	t, err := scanIssueTemplate(tx.QueryRowContext(ctx, issueTemplateSelect+` WHERE t.id = $1 FOR UPDATE OF t`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	orig := *t
	if p.Name != nil {
		t.Name = *p.Name
	}
	if p.Title != nil {
		t.Title = *p.Title
	}
	if p.Description != nil {
		t.Description = *p.Description
	}
	if p.Priority != nil {
		t.Priority = *p.Priority
	}
	if p.LabelIDs != nil {
		t.LabelIDs = *p.LabelIDs
	}
	if err = t.normalize(); err != nil {
		return nil, err
	}
	if t.Name == orig.Name && t.Title == orig.Title && t.Description == orig.Description &&
		t.Priority == orig.Priority && slices.Equal(t.LabelIDs, orig.LabelIDs) {
		return t, nil
	}
	if p.LabelIDs != nil {
		if err = checkMeta(ctx, tx, t.ProjectID, "", "", t.LabelIDs); err != nil {
			return nil, err
		}
	}
	t.UpdateAt = model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_issue_templates SET name=$2, title=$3, description=$4, priority=$5, label_ids=$6, update_at=$7 WHERE id=$1`,
		t.ID, t.Name, t.Title, t.Description, t.Priority, pq.Array(t.LabelIDs), t.UpdateAt); err != nil {
		return nil, metaErr(err, "template")
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return t, nil
}

// DeleteIssueTemplate removes a template.
func (s *Store) DeleteIssueTemplate(ctx context.Context, id string) error {
	if !model.IsValidId(id) {
		return invalid("id", "must be a valid id")
	}
	res, err := s.db.ExecContext(ctx, `DELETE FROM wb_issue_templates WHERE id = $1`, id)
	if err != nil {
		return err
	}
	return oneRow(res)
}

// oneRow maps a write that matched nothing to ErrNotFound.
func oneRow(res sql.Result) error {
	n, err := res.RowsAffected()
	if err == nil && n == 0 {
		err = ErrNotFound
	}
	return err
}
