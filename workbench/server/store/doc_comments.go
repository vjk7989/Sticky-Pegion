package store

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxCommentRunes   = 4000
	maxDocComments    = 200
	maxDocBacklinks   = 50
	docCommentColsSQL = `c.id, c.doc_id, c.user_id, c.message, c.create_at, c.update_at, c.delete_at`
)

// DocComment is a comment on a document. The API layer checks authorship.
type DocComment struct {
	ID       string `json:"id"`
	DocID    string `json:"doc_id"`
	UserID   string `json:"user_id"`
	Message  string `json:"message"`
	CreateAt int64  `json:"create_at"`
	UpdateAt int64  `json:"update_at"`
	DeleteAt int64  `json:"delete_at"`
}

func scanDocComment(sc interface{ Scan(...any) error }) (*DocComment, error) {
	var c DocComment
	err := sc.Scan(&c.ID, &c.DocID, &c.UserID, &c.Message, &c.CreateAt, &c.UpdateAt, &c.DeleteAt)
	return &c, err
}

func commentMessage(v string) (string, error) {
	m := strings.TrimSpace(v)
	if m == "" || len([]rune(m)) > maxCommentRunes {
		return "", invalid("message", fmt.Sprintf("must be 1-%d characters", maxCommentRunes))
	}
	return m, validText("message", m)
}

// docLiveSQL restricts docs d to live docs in live teamspaces t.
const docLiveSQL = `d.delete_at = 0 AND t.delete_at = 0`

// CreateComment adds a comment to a live doc.
func (s *Store) CreateComment(ctx context.Context, docID, userID, message string) (*DocComment, error) {
	if !model.IsValidId(docID) {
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
	c := &DocComment{ID: model.NewId(), DocID: docID, UserID: userID, Message: msg, CreateAt: now, UpdateAt: now}
	res, err := s.db.ExecContext(ctx, `INSERT INTO wb_doc_comments (id, doc_id, user_id, message, create_at, update_at)
		SELECT $1, d.id, $3, $4, $5, $5 FROM wb_docs d JOIN wb_teamspaces t ON t.id = d.teamspace_id WHERE d.id = $2 AND `+docLiveSQL,
		c.ID, docID, userID, msg, now)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, ErrNotFound
	}
	return c, nil
}

// ListComments returns the newest 200 live comments of a live doc, oldest first.
func (s *Store) ListComments(ctx context.Context, docID string) ([]*DocComment, error) {
	if _, err := getDoc(ctx, s.db, docID, false); err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT `+docCommentColsSQL+` FROM wb_doc_comments c WHERE c.doc_id = $1 AND c.delete_at = 0
		ORDER BY c.create_at DESC, c.id DESC LIMIT $2`, docID, maxDocComments)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*DocComment{}
	for rows.Next() {
		c, err := scanDocComment(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	slices.Reverse(out) // newest 200 selected, returned oldest first
	return out, nil
}

// GetComment returns a live comment whose doc and teamspace are live.
func (s *Store) GetComment(ctx context.Context, id string) (*DocComment, error) {
	c, err := scanDocComment(s.db.QueryRowContext(ctx, `SELECT `+docCommentColsSQL+` FROM wb_doc_comments c
		JOIN wb_docs d ON d.id = c.doc_id JOIN wb_teamspaces t ON t.id = d.teamspace_id
		WHERE c.id = $1 AND c.delete_at = 0 AND `+docLiveSQL, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return c, nil
}

// PatchComment changes the message; an unchanged message writes nothing. It
// returns the message as it was inside the locked transaction and whether the
// row was actually written.
func (s *Store) PatchComment(ctx context.Context, id, message string) (*DocComment, string, bool, error) {
	msg, err := commentMessage(message)
	if err != nil {
		return nil, "", false, err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, "", false, err
	}
	defer func() { _ = tx.Rollback() }()
	c, err := scanDocComment(tx.QueryRowContext(ctx, `SELECT `+docCommentColsSQL+` FROM wb_doc_comments c
		JOIN wb_docs d ON d.id = c.doc_id JOIN wb_teamspaces t ON t.id = d.teamspace_id
		WHERE c.id = $1 AND c.delete_at = 0 AND `+docLiveSQL+` FOR UPDATE OF c`, id))
	if err != nil {
		return nil, "", false, notFoundIf(err)
	}
	prev := c.Message
	if prev == msg {
		return c, prev, false, nil
	}
	c.Message, c.UpdateAt = msg, model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_doc_comments SET message = $2, update_at = $3 WHERE id = $1`, id, c.Message, c.UpdateAt); err != nil {
		return nil, "", false, err
	}
	if err = tx.Commit(); err != nil {
		return nil, "", false, err
	}
	return c, prev, true, nil
}

// DeleteComment soft-deletes a comment and returns it as it was.
func (s *Store) DeleteComment(ctx context.Context, id string) (*DocComment, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	c, err := scanDocComment(tx.QueryRowContext(ctx, `SELECT `+docCommentColsSQL+` FROM wb_doc_comments c
		JOIN wb_docs d ON d.id = c.doc_id JOIN wb_teamspaces t ON t.id = d.teamspace_id
		WHERE c.id = $1 AND c.delete_at = 0 AND `+docLiveSQL+` FOR UPDATE OF c`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	now := model.GetMillis()
	if _, err = tx.ExecContext(ctx, `UPDATE wb_doc_comments SET delete_at = $2, update_at = $2 WHERE id = $1`, id, now); err != nil {
		return nil, err
	}
	return c, tx.Commit()
}

// ---- stars ----

// StarDoc stars a live doc for a user; starring twice is a no-op.
func (s *Store) StarDoc(ctx context.Context, userID, docID string) error {
	if !model.IsValidId(userID) {
		return invalid("user_id", "must be a valid id")
	}
	if !model.IsValidId(docID) {
		return ErrNotFound
	}
	res, err := s.db.ExecContext(ctx, `INSERT INTO wb_doc_stars (user_id, doc_id, create_at)
		SELECT $1, d.id, $3 FROM wb_docs d JOIN wb_teamspaces t ON t.id = d.teamspace_id WHERE d.id = $2 AND `+docLiveSQL+`
		ON CONFLICT DO NOTHING`, userID, docID, model.GetMillis())
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		// Either already starred or the doc is not live.
		_, err = getDoc(ctx, s.db, docID, false)
		return err
	}
	return nil
}

// UnstarDoc removes a user's star; unstarring twice, or a doc that is gone, is a no-op.
func (s *Store) UnstarDoc(ctx context.Context, userID, docID string) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM wb_doc_stars WHERE user_id = $1 AND doc_id = $2`, userID, docID)
	return err
}

// ---- backlinks ----

// ListDocBacklinks returns up to 50 live docs (in live teamspaces) that link to
// a live doc, newest link first.
func (s *Store) ListDocBacklinks(ctx context.Context, docID string) ([]*DocMeta, error) {
	target, err := getDoc(ctx, s.db, docID, false)
	if err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, `SELECT `+docMetaCols("d")+` FROM wb_doc_links l JOIN wb_docs d ON d.id = l.source_doc_id
		JOIN wb_teamspaces t ON t.id = d.teamspace_id WHERE l.target_doc_id = $1 AND l.source_doc_id <> l.target_doc_id AND d.team_id = $3 AND `+docLiveSQL+`
		ORDER BY l.create_at DESC, d.id LIMIT $2`, docID, maxDocBacklinks, target.TeamID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*DocMeta{}
	for rows.Next() {
		m, err := scanDocMeta(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}
