package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"slices"
	"strconv"

	"github.com/mattermost/mattermost/server/public/model"
)

// IssueComment is a plain-text comment on an issue.
type IssueComment struct {
	ID       string `json:"id"`
	IssueID  string `json:"issue_id"`
	UserID   string `json:"user_id"`
	Message  string `json:"message"`
	CreateAt int64  `json:"create_at"`
	UpdateAt int64  `json:"update_at"`
	DeleteAt int64  `json:"delete_at"`
}

const (
	issueCommentColsSQL = `c.id, c.issue_id, c.user_id, c.message, c.create_at, c.update_at, c.delete_at`
	// issueCommentFromSQL restricts comments c to live comments of live issues
	// in live projects.
	issueCommentFromSQL = ` FROM wb_issue_comments c
		JOIN wb_issues i ON i.id = c.issue_id AND i.delete_at = 0
		JOIN wb_projects p ON p.id = i.project_id AND p.delete_at = 0
		WHERE c.delete_at = 0 AND c.id = $1`
	liveIssueSQL = ` FROM wb_issues i JOIN wb_projects p ON p.id = i.project_id
		WHERE i.delete_at = 0 AND p.delete_at = 0 AND i.id = $1`
)

func scanIssueComment(sc interface{ Scan(...any) error }) (*IssueComment, error) {
	var c IssueComment
	err := sc.Scan(&c.ID, &c.IssueID, &c.UserID, &c.Message, &c.CreateAt, &c.UpdateAt, &c.DeleteAt)
	return &c, err
}

// CreateIssueComment adds a comment to a live issue.
func (s *Store) CreateIssueComment(ctx context.Context, issueID, userID, message string) (*IssueComment, error) {
	if !model.IsValidId(issueID) {
		return nil, ErrNotFound
	}
	if !model.IsValidId(userID) {
		return nil, invalid("user_id", "must be a valid id")
	}
	msg, err := commentMessage(message)
	if err != nil {
		return nil, err
	}
	now := model.GetMillis()
	c := &IssueComment{ID: model.NewId(), IssueID: issueID, UserID: userID, Message: msg, CreateAt: now, UpdateAt: now}
	res, err := s.db.ExecContext(ctx, `INSERT INTO wb_issue_comments (id, issue_id, user_id, message, create_at, update_at)
		SELECT $2, i.id, $3, $4, $5::bigint, $5::bigint`+liveIssueSQL, issueID, c.ID, userID, msg, now)
	if err != nil {
		return nil, err
	}
	if n, err := res.RowsAffected(); err != nil {
		return nil, err
	} else if n == 0 {
		return nil, ErrNotFound
	}
	return c, nil
}

// ListIssueComments returns the newest 200 live comments of a live issue, oldest
// first.
func (s *Store) ListIssueComments(ctx context.Context, issueID string) ([]*IssueComment, error) {
	var one int
	if err := s.db.QueryRowContext(ctx, `SELECT 1`+liveIssueSQL, issueID).Scan(&one); err != nil {
		return nil, notFoundIf(err)
	}
	rows, err := s.db.QueryContext(ctx, `SELECT `+issueCommentColsSQL+` FROM wb_issue_comments c
		WHERE c.issue_id = $1 AND c.delete_at = 0 ORDER BY c.create_at DESC, c.id DESC LIMIT $2`, issueID, maxDocComments)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*IssueComment{}
	for rows.Next() {
		c, err := scanIssueComment(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	slices.Reverse(out)
	return out, nil
}

// IssueCommentAuthors returns everyone with a live comment on the issue,
// including comments older than the ones ListIssueComments returns.
func (s *Store) IssueCommentAuthors(ctx context.Context, issueID string) ([]string, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT DISTINCT user_id FROM wb_issue_comments
		WHERE issue_id = $1 AND delete_at = 0 ORDER BY user_id`, issueID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// GetIssueComment returns a live comment whose issue and project are live.
func (s *Store) GetIssueComment(ctx context.Context, id string) (*IssueComment, error) {
	c, err := scanIssueComment(s.db.QueryRowContext(ctx, `SELECT `+issueCommentColsSQL+issueCommentFromSQL, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return c, nil
}

// PatchIssueComment changes the message and the snippet of the comment's
// notices; an unchanged message writes nothing. It returns the message as it was
// inside the locked transaction and whether the row was written.
func (s *Store) PatchIssueComment(ctx context.Context, id, message string) (_ *IssueComment, prev string, changed bool, err error) {
	defer func() { err = retryable(err) }()
	msg, err := commentMessage(message)
	if err != nil {
		return nil, "", false, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, "", false, err
	}
	defer func() { _ = tx.Rollback() }()
	c, err := scanIssueComment(tx.QueryRowContext(ctx, `SELECT `+issueCommentColsSQL+issueCommentFromSQL+` FOR UPDATE OF c`, id))
	if err != nil {
		return nil, "", false, notFoundIf(err)
	}
	prev = c.Message
	if prev == msg {
		return c, prev, false, nil
	}
	c.Message, c.UpdateAt = msg, model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_issue_comments SET message = $2, update_at = $3 WHERE id = $1`, id, c.Message, c.UpdateAt); err != nil {
		return nil, "", false, err
	}
	if _, err = tx.ExecContext(ctx, `UPDATE wb_inbox SET snippet = $2 WHERE comment_id = $1 AND comment_id <> ''`, id, truncRunes(msg, maxSnippetRunes)); err != nil {
		return nil, "", false, err
	}
	if err = tx.Commit(); err != nil {
		return nil, "", false, err
	}
	return c, prev, true, nil
}

// DeleteIssueComment soft-deletes a comment, removes its inbox items and returns
// the comment as it was.
func (s *Store) DeleteIssueComment(ctx context.Context, id string) (_ *IssueComment, err error) {
	defer func() { err = retryable(err) }()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	c, err := scanIssueComment(tx.QueryRowContext(ctx, `SELECT `+issueCommentColsSQL+issueCommentFromSQL+` FOR UPDATE OF c`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	now := model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_issue_comments SET delete_at = $2, update_at = $2 WHERE id = $1`, id, now); err != nil {
		return nil, err
	}
	if _, err = tx.ExecContext(ctx, `DELETE FROM wb_inbox WHERE comment_id = $1 AND comment_id <> ''`, id); err != nil {
		return nil, err
	}
	return c, tx.Commit()
}

// AddCommentNotices writes one "issue" inbox item per recipient other than the
// comment's author who has none for this comment yet, plus one "comment"
// activity when any item is written. It returns the new items with the issue
// key and title, and ErrNotFound when the comment is gone.
func (s *Store) AddCommentNotices(ctx context.Context, commentID string, recipients []string) (_ []*InboxItem, err error) {
	defer func() { err = retryable(err) }()
	for _, r := range recipients {
		if !model.IsValidId(r) {
			return nil, invalid("recipient", "must be a valid id")
		}
	}
	// A fixed order keeps two calls for one comment from deadlocking.
	rcpt := slices.Clone(recipients)
	slices.Sort(rcpt)
	rcpt = slices.Compact(rcpt)

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	// FOR SHARE holds off an edit or delete until the items are committed, so
	// it updates or removes them too.
	var issueID, teamID, actorID, message, identifier, title string
	var number int64
	if err = tx.QueryRowContext(ctx, `SELECT c.issue_id, p.team_id, c.user_id, c.message, p.identifier, i.number, i.title`+
		issueCommentFromSQL+` FOR SHARE OF c`, commentID).Scan(&issueID, &teamID, &actorID, &message, &identifier, &number, &title); err != nil {
		return nil, notFoundIf(err)
	}
	activityID, now := model.NewId(), model.GetMillis()
	snippet := truncRunes(message, maxSnippetRunes)
	items := []*InboxItem{}
	for _, r := range rcpt {
		if r == actorID {
			continue
		}
		it := &InboxItem{ID: model.NewId(), UserID: r, Kind: "issue", TeamID: teamID, ActivityID: activityID,
			ActorID: actorID, Snippet: snippet, CreateAt: now, Changes: json.RawMessage(`{}`), ActivityKind: "comment",
			IssueKey: identifier + "-" + strconv.FormatInt(number, 10), IssueTitle: title}
		var res sql.Result
		res, err = tx.ExecContext(ctx, `INSERT INTO wb_inbox (id, user_id, kind, team_id, activity_id, actor_id, snippet, comment_id, create_at)
			VALUES ($1, $2, 'issue', $3, $4, $5, $6, $7, $8) ON CONFLICT (comment_id, user_id) WHERE comment_id <> '' DO NOTHING`,
			it.ID, r, teamID, activityID, actorID, snippet, commentID, now)
		if err != nil {
			return nil, err
		}
		var n int64
		if n, err = res.RowsAffected(); err != nil {
			return nil, err
		}
		if n > 0 {
			items = append(items, it)
		}
	}
	if len(items) > 0 {
		if _, err = tx.ExecContext(ctx, `INSERT INTO wb_activity (id, issue_id, team_id, actor_id, kind, create_at)
			VALUES ($1, $2, $3, $4, 'comment', $5)`, activityID, issueID, teamID, actorID, now); err != nil {
			return nil, err
		}
	}
	if err = tx.Commit(); err != nil {
		return nil, err
	}
	return items, nil
}
