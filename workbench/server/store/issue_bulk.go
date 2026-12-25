package store

import (
	"context"
	"database/sql"
	"slices"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
)

const maxBulkIssues = 100

// BulkIssuePatch holds the fields BulkPatchIssues changes on every chosen
// issue; nil and empty fields are untouched. An empty AssigneeID, MilestoneID,
// ComponentID, DueDate or SprintID clears it.
type BulkIssuePatch struct {
	StatusID       *string
	Priority       *int
	AssigneeID     *string
	MilestoneID    *string
	ComponentID    *string
	DueDate        *string
	SprintID       *string
	AddLabelIDs    []string
	RemoveLabelIDs []string
}

// BulkIssueChange is one issue before and after a bulk edit. When Changed is
// false nothing was written and After equals Before.
type BulkIssueChange struct {
	Before  *Issue
	After   *Issue
	Changed bool
}

// validate checks the values alone and dedupes the label lists, so that a bad
// value fails whatever the issues hold now.
func (p *BulkIssuePatch) validate() (err error) {
	if p.StatusID == nil && p.Priority == nil && p.AssigneeID == nil && p.MilestoneID == nil &&
		p.ComponentID == nil && p.DueDate == nil && p.SprintID == nil && len(p.AddLabelIDs) == 0 && len(p.RemoveLabelIDs) == 0 {
		return invalid("patch", "must change something")
	}
	if p.StatusID != nil && !model.IsValidId(*p.StatusID) {
		return invalid("status", "must be a valid id")
	}
	if p.Priority != nil {
		if err = validPriority(*p.Priority); err != nil {
			return err
		}
	}
	if p.AssigneeID != nil {
		if err = validAssignee(*p.AssigneeID); err != nil {
			return err
		}
	}
	if p.MilestoneID != nil && *p.MilestoneID != "" && !model.IsValidId(*p.MilestoneID) {
		return invalid("milestone", "must be empty or a valid id")
	}
	if p.ComponentID != nil && *p.ComponentID != "" && !model.IsValidId(*p.ComponentID) {
		return invalid("component", "must be empty or a valid id")
	}
	if p.SprintID != nil && *p.SprintID != "" && !model.IsValidId(*p.SprintID) {
		return invalid("sprint", "must be empty or a valid id")
	}
	if p.DueDate != nil {
		if err = validDueDate(*p.DueDate); err != nil {
			return err
		}
	}
	if p.AddLabelIDs, err = normLabelIDs(p.AddLabelIDs); err != nil {
		return err
	}
	if p.RemoveLabelIDs, err = normLabelIDs(p.RemoveLabelIDs); err != nil {
		return err
	}
	for _, id := range p.AddLabelIDs {
		if slices.Contains(p.RemoveLabelIDs, id) {
			return invalid("label_ids", "cannot be both added and removed")
		}
	}
	return nil
}

// changesFor returns the part of p that differs from i.
func (p *BulkIssuePatch) changesFor(i *Issue) IssuePatch {
	differs := func(v *string, cur string) *string {
		if v == nil || *v == cur {
			return nil
		}
		return v
	}
	out := IssuePatch{
		StatusID:    differs(p.StatusID, i.StatusID),
		AssigneeID:  differs(p.AssigneeID, i.AssigneeID),
		MilestoneID: differs(p.MilestoneID, i.MilestoneID),
		ComponentID: differs(p.ComponentID, i.ComponentID),
		DueDate:     differs(p.DueDate, i.DueDate),
		SprintID:    differs(p.SprintID, i.SprintID),
	}
	if p.Priority != nil && *p.Priority != i.Priority {
		out.Priority = p.Priority
	}
	labels := []string{}
	for _, id := range i.LabelIDs {
		if !slices.Contains(p.RemoveLabelIDs, id) {
			labels = append(labels, id)
		}
	}
	for _, id := range p.AddLabelIDs {
		if !slices.Contains(labels, id) {
			labels = append(labels, id)
		}
	}
	slices.Sort(labels)
	if !slices.Equal(labels, i.LabelIDs) {
		out.LabelIDs = &labels
	}
	return out
}

// BulkPatchIssues applies p to up to 100 live issues of one project in one
// transaction, all or nothing. The result follows the order of ids, without
// duplicates. An issue of another project is ErrNotFound.
func (s *Store) BulkPatchIssues(ctx context.Context, projectID string, ids []string, p BulkIssuePatch) (_ []*BulkIssueChange, err error) {
	defer func() { err = retryable(err) }()
	if !model.IsValidId(projectID) {
		return nil, invalid("project_id", "must be a valid id")
	}
	unique := []string{}
	for _, id := range ids {
		if !model.IsValidId(id) {
			return nil, invalid("issue_ids", "must be valid ids")
		}
		if !slices.Contains(unique, id) {
			unique = append(unique, id)
		}
	}
	if len(unique) == 0 || len(unique) > maxBulkIssues {
		return nil, invalid("issue_ids", "must be 1-100 issues")
	}
	if err = p.validate(); err != nil {
		return nil, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	// Every issue row is locked, in id order, before any milestone, component or label.
	if err = lockIssues(ctx, tx, `SELECT id FROM wb_issues WHERE id = ANY($1) AND project_id = $2 AND delete_at = 0 ORDER BY id FOR UPDATE`,
		pq.Array(unique), projectID); err != nil {
		return nil, err
	}
	// Read in a new statement: labels seen by the locking one can be stale.
	before, err := issuesByID(ctx, tx, projectID, unique)
	if err != nil {
		return nil, err
	}
	if len(before) != len(unique) {
		return nil, ErrNotFound
	}
	out := make([]*BulkIssueChange, 0, len(unique))
	for _, id := range unique {
		c := &BulkIssueChange{Before: before[id], After: before[id]}
		if patch := p.changesFor(c.Before); patch != (IssuePatch{}) {
			if c.After, err = patchIssueTx(ctx, tx, id, patch); err != nil {
				return nil, err
			}
			c.Changed = true
		}
		out = append(out, c)
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return out, nil
}

func issuesByID(ctx context.Context, tx *sql.Tx, projectID string, ids []string) (map[string]*Issue, error) {
	rows, err := tx.QueryContext(ctx, `SELECT `+issueCols+` FROM wb_issues i WHERE i.id = ANY($1) AND i.project_id = $2 AND i.delete_at = 0`,
		pq.Array(ids), projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]*Issue{}
	for rows.Next() {
		i, err := scanIssue(rows)
		if err != nil {
			return nil, err
		}
		out[i.ID] = i
	}
	return out, rows.Err()
}
