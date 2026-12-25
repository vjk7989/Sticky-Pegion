package store

import (
	"context"
	"fmt"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxBlockers = 20
	maxBlocking = 100
)

// LinkedIssue is the other end of a blocked-by link.
type LinkedIssue struct {
	ID             string `json:"id"`
	Key            string `json:"key"`
	Title          string `json:"title"`
	StatusName     string `json:"status_name"`
	StatusCategory string `json:"status_category"`
}

// IssueBlocks are the live links of one issue.
type IssueBlocks struct {
	BlockedBy []*LinkedIssue `json:"blocked_by"`
	Blocking  []*LinkedIssue `json:"blocking"`
}

// ListIssueBlocks returns what blocks a live issue and what it blocks.
func (s *Store) ListIssueBlocks(ctx context.Context, issueID string) (*IssueBlocks, error) {
	var one int
	if err := s.db.QueryRowContext(ctx, `SELECT 1`+liveIssueSQL, issueID).Scan(&one); err != nil {
		return nil, notFoundIf(err)
	}
	blockedBy, err := s.linkedIssues(ctx, issueID, "blocked_by_id", "issue_id", maxBlockers)
	if err != nil {
		return nil, err
	}
	blocking, err := s.linkedIssues(ctx, issueID, "issue_id", "blocked_by_id", maxBlocking)
	if err != nil {
		return nil, err
	}
	return &IssueBlocks{BlockedBy: blockedBy, Blocking: blocking}, nil
}

// linkedIssues lists the live issues in column other of the links whose column
// own is issueID. Both column names come from ListIssueBlocks only.
func (s *Store) linkedIssues(ctx context.Context, issueID, other, own string, limit int) ([]*LinkedIssue, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT i.id, p.identifier || '-' || i.number::text, i.title, st.name, st.category
		FROM wb_issue_blocks b
		JOIN wb_issues i ON i.id = b.`+other+` AND i.delete_at = 0
		JOIN wb_projects p ON p.id = i.project_id AND p.delete_at = 0
		JOIN wb_statuses st ON st.id = i.status_id
		WHERE b.`+own+` = $1 ORDER BY b.create_at, i.id LIMIT $2`, issueID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*LinkedIssue{}
	for rows.Next() {
		var l LinkedIssue
		if err := rows.Scan(&l.ID, &l.Key, &l.Title, &l.StatusName, &l.StatusCategory); err != nil {
			return nil, err
		}
		out = append(out, &l)
	}
	return out, rows.Err()
}

// AddIssueBlock records that issueID is blocked by blockedByID. It reports false,
// without error, when the link already exists.
func (s *Store) AddIssueBlock(ctx context.Context, issueID, blockedByID, userID string) (added bool, err error) {
	defer func() { err = retryable(err) }()
	if !model.IsValidId(userID) {
		return false, invalid("user_id", "must be a valid id")
	}
	if issueID == blockedByID {
		return false, invalid("blocked_by", "cannot be the issue itself")
	}
	if !model.IsValidId(blockedByID) {
		return false, invalid("blocked_by", "does not exist")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback() }()
	var team, blockerTeam string
	if err = tx.QueryRowContext(ctx, `SELECT p.team_id`+liveIssueSQL, issueID).Scan(&team); err != nil {
		return false, notFoundIf(err)
	}
	if err = tx.QueryRowContext(ctx, `SELECT p.team_id`+liveIssueSQL, blockedByID).Scan(&blockerTeam); err != nil {
		if notFoundIf(err) == ErrNotFound {
			return false, invalid("blocked_by", "does not exist")
		}
		return false, err
	}
	if team != blockerTeam {
		return false, invalid("blocked_by", "belongs to another team")
	}
	// One writer of links per team, so two adds cannot close a loop between them.
	if _, err = tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtext('wb_issue_blocks:' || $1))`, team); err != nil {
		return false, err
	}
	var exists, loop bool
	var blockers int
	if err = tx.QueryRowContext(ctx, `WITH RECURSIVE up (id) AS (
			SELECT $2::text
			UNION
			SELECT b.blocked_by_id::text FROM up
			JOIN wb_issue_blocks b ON b.issue_id = up.id
			JOIN wb_issues i ON i.id = b.blocked_by_id AND i.delete_at = 0
			JOIN wb_projects p ON p.id = i.project_id AND p.delete_at = 0
		)
		SELECT EXISTS (SELECT 1 FROM wb_issue_blocks WHERE issue_id = $1 AND blocked_by_id = $2),
			EXISTS (SELECT 1 FROM up WHERE id = $1),
			(SELECT COUNT(*) FROM wb_issue_blocks b
				JOIN wb_issues i ON i.id = b.blocked_by_id AND i.delete_at = 0
				JOIN wb_projects p ON p.id = i.project_id AND p.delete_at = 0
				WHERE b.issue_id = $1)`, issueID, blockedByID).Scan(&exists, &loop, &blockers); err != nil {
		return false, err
	}
	switch {
	case exists:
		return false, nil
	case loop:
		return false, invalid("blocked_by", "would make a loop")
	case blockers >= maxBlockers:
		return false, fmt.Errorf("%w: an issue has at most %d blockers", ErrConflict, maxBlockers)
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_issue_blocks (issue_id, blocked_by_id, created_by, create_at) VALUES ($1, $2, $3, $4)`,
		issueID, blockedByID, userID, model.GetMillis()); err != nil {
		return false, err
	}
	if err = tx.Commit(); err != nil {
		return false, err
	}
	return true, nil
}

// RemoveIssueBlock removes one link.
func (s *Store) RemoveIssueBlock(ctx context.Context, issueID, blockedByID string) error {
	res, err := s.db.ExecContext(ctx, `DELETE FROM wb_issue_blocks WHERE issue_id = $1 AND blocked_by_id = $2`, issueID, blockedByID)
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
