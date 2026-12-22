package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxDocReleaseNote = 500
	maxDocApprovers   = 20
	maxDocReleases    = 100
	// docReleaseSelect reads releases of live docs; $1 is the viewer.
	docReleaseSelect = `SELECT r.id, r.doc_id, d.team_id, r.number, r.status, r.title, r.change_note, r.submitted_by, r.create_at, r.effective_at, r.closed_by, r.closed_at,
		(SELECT COUNT(*) FROM wb_doc_signoffs s WHERE s.release_id = r.id AND s.role = 'approver'),
		(SELECT COUNT(*) FROM wb_doc_signoffs s WHERE s.release_id = r.id AND s.role = 'approver' AND s.state = 'approved'),
		(SELECT COUNT(*) FROM wb_doc_signoffs s WHERE s.release_id = r.id AND s.role = 'reader'),
		CASE
			WHEN r.status = 'review' AND EXISTS (SELECT 1 FROM wb_doc_signoffs s WHERE s.release_id = r.id AND s.role = 'approver' AND s.state = 'pending' AND s.user_id = $1) THEN 'approve'
			WHEN r.status = 'effective' AND NOT EXISTS (SELECT 1 FROM wb_doc_signoffs s WHERE s.release_id = r.id AND s.role = 'reader' AND s.user_id = $1) THEN 'read'
			ELSE ''
		END
		FROM wb_doc_releases r JOIN wb_docs d ON d.id = r.doc_id JOIN wb_teamspaces t ON t.id = d.teamspace_id
		WHERE ` + docLiveSQL
)

// DocRelease is a frozen copy of a doc that goes through approval, without its
// body. MyAction is what the viewer still has to do: approve, read or empty.
type DocRelease struct {
	ID          string `json:"id"`
	DocID       string `json:"doc_id"`
	TeamID      string `json:"team_id"`
	Number      int    `json:"number"`
	Status      string `json:"status"`
	Title       string `json:"title"`
	ChangeNote  string `json:"change_note"`
	SubmittedBy string `json:"submitted_by"`
	CreateAt    int64  `json:"create_at"`
	EffectiveAt int64  `json:"effective_at"`
	ClosedBy    string `json:"closed_by"`
	ClosedAt    int64  `json:"closed_at"`
	Approvers   int    `json:"approvers"`
	Approved    int    `json:"approved"`
	Confirmed   int    `json:"confirmed"`
	MyAction    string `json:"my_action"`
}

// DocSignoff is one person's approval or reading confirmation of a release.
type DocSignoff struct {
	UserID   string `json:"user_id"`
	Role     string `json:"role"`
	State    string `json:"state"`
	Note     string `json:"note"`
	SignedAt int64  `json:"signed_at"`
}

// DocReleaseDetail is a release with its frozen body and approver sign-offs.
type DocReleaseDetail struct {
	Release  *DocRelease     `json:"release"`
	Content  json.RawMessage `json:"content"`
	Signoffs []DocSignoff    `json:"signoffs"`
}

// DocReleaseInput submits version Version of a doc for approval.
type DocReleaseInput struct {
	DocID       string
	UserID      string
	Version     int64
	ChangeNote  string
	ApproverIDs []string
}

func scanDocRelease(sc interface{ Scan(...any) error }) (*DocRelease, error) {
	var r DocRelease
	err := sc.Scan(&r.ID, &r.DocID, &r.TeamID, &r.Number, &r.Status, &r.Title, &r.ChangeNote, &r.SubmittedBy, &r.CreateAt, &r.EffectiveAt, &r.ClosedBy, &r.ClosedAt,
		&r.Approvers, &r.Approved, &r.Confirmed, &r.MyAction)
	return &r, err
}

func getDocRelease(ctx context.Context, q dbq, id, userID string) (*DocRelease, error) {
	r, err := scanDocRelease(q.QueryRowContext(ctx, docReleaseSelect+` AND r.id = $2`, userID, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return r, nil
}

func docReleaseNote(field, v string) (string, error) {
	n := strings.TrimSpace(v)
	if utf8.RuneCountInString(n) > maxDocReleaseNote {
		return "", invalid(field, fmt.Sprintf("must be at most %d characters", maxDocReleaseNote))
	}
	return n, validText(field, n)
}

// SubmitDocRelease copies the title and body of a doc into a new release in
// review, with one pending sign-off per approver. A stale Version or a release
// already in review is ErrConflict.
func (s *Store) SubmitDocRelease(ctx context.Context, in DocReleaseInput) (*DocRelease, error) {
	if !model.IsValidId(in.UserID) {
		return nil, invalid("user", "must be a valid id")
	}
	note, err := docReleaseNote("change_note", in.ChangeNote)
	if err != nil {
		return nil, err
	}
	approvers := slices.Compact(slices.Sorted(slices.Values(in.ApproverIDs)))
	if len(approvers) < 1 || len(approvers) > maxDocApprovers {
		return nil, invalid("approver_ids", fmt.Sprintf("must hold 1-%d people", maxDocApprovers))
	}
	for _, id := range approvers {
		if !model.IsValidId(id) || id == in.UserID {
			return nil, invalid("approver_ids", "must be valid ids other than the submitter")
		}
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()

	// The doc row lock serializes submits and signs of one doc.
	d, err := getDoc(ctx, tx, in.DocID, true)
	if err != nil {
		return nil, err
	}
	if in.Version != d.Version {
		return nil, fmt.Errorf("%w: doc changed", ErrConflict)
	}
	var pending bool
	if err = tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM wb_doc_releases WHERE doc_id = $1 AND status = 'review')`, d.ID).Scan(&pending); err != nil {
		return nil, err
	}
	if pending {
		return nil, fmt.Errorf("%w: a release is already in review", ErrConflict)
	}
	id := model.NewId()
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_doc_releases (id, doc_id, title, content, change_note, submitted_by, create_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
		id, d.ID, d.Title, []byte(d.Content), note, in.UserID, model.GetMillis()); err != nil {
		return nil, err
	}
	for _, approver := range approvers {
		if _, err = tx.ExecContext(ctx, `INSERT INTO wb_doc_signoffs (release_id, user_id, role, state) VALUES ($1,$2,'approver','pending')`, id, approver); err != nil {
			return nil, err
		}
	}
	r, err := getDocRelease(ctx, tx, id, in.UserID)
	if err != nil {
		return nil, err
	}
	return r, tx.Commit()
}

// ListDocReleases returns the releases of a live doc, the ones in review or
// effective first, then newest first.
func (s *Store) ListDocReleases(ctx context.Context, docID, userID string) ([]*DocRelease, error) {
	if _, err := s.GetDoc(ctx, docID); err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, docReleaseSelect+` AND r.doc_id = $2
		ORDER BY r.status IN ('review','effective') DESC, r.create_at DESC, r.id LIMIT $3`, userID, docID, maxDocReleases)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*DocRelease{}
	for rows.Next() {
		r, err := scanDocRelease(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// GetDocRelease returns a release of a live doc with its body and approvers.
func (s *Store) GetDocRelease(ctx context.Context, id, userID string) (*DocReleaseDetail, error) {
	r, err := getDocRelease(ctx, s.db, id, userID)
	if err != nil {
		return nil, err
	}
	var content []byte
	if err = s.db.QueryRowContext(ctx, `SELECT content FROM wb_doc_releases WHERE id = $1`, id).Scan(&content); err != nil {
		return nil, notFoundIf(err)
	}
	signoffs, err := s.docSignoffs(ctx, id, "approver", "user_id")
	if err != nil {
		return nil, err
	}
	return &DocReleaseDetail{Release: r, Content: content, Signoffs: signoffs}, nil
}

// ListDocReaders returns who confirmed reading a release, oldest first.
func (s *Store) ListDocReaders(ctx context.Context, releaseID string) ([]DocSignoff, error) {
	return s.docSignoffs(ctx, releaseID, "reader", "signed_at, user_id")
}

// lockDocRelease locks the doc of a release, then reads the release, so that
// writes to one doc's releases run one at a time. Every write goes through it.
func lockDocRelease(ctx context.Context, tx *sql.Tx, id, userID string) (*DocRelease, error) {
	var docID string
	if err := tx.QueryRowContext(ctx, `SELECT doc_id FROM wb_doc_releases WHERE id = $1`, id).Scan(&docID); err != nil {
		return nil, notFoundIf(err)
	}
	if _, err := getDoc(ctx, tx, docID, true); err != nil {
		return nil, err
	}
	return getDocRelease(ctx, tx, id, userID)
}

// SignDocRelease records userID's decision on a release: approve or reject for
// a pending approver of a release in review, read for anyone on an effective
// one. Reject needs a note. One rejection closes the release; the last approval
// makes it effective under the next number and supersedes the previous one.
// Team membership is the caller's check.
func (s *Store) SignDocRelease(ctx context.Context, id, userID, decision, note string) (*DocRelease, error) {
	if !model.IsValidId(userID) {
		return nil, invalid("user", "must be a valid id")
	}
	state := map[string]string{"approve": "approved", "reject": "rejected", "read": "read"}[decision]
	if state == "" {
		return nil, invalid("decision", "must be approve, reject or read")
	}
	note, err := docReleaseNote("note", note)
	if err != nil {
		return nil, err
	}
	if decision == "reject" && note == "" {
		return nil, invalid("note", "is required to reject")
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	r, err := lockDocRelease(ctx, tx, id, userID)
	if err != nil {
		return nil, err
	}
	wanted := "review"
	if decision == "read" {
		wanted = "effective"
	}
	if r.Status != wanted {
		return nil, fmt.Errorf("%w: release is %s", ErrConflict, r.Status)
	}
	now := model.GetMillis()

	if decision == "read" {
		res, err := tx.ExecContext(ctx, `INSERT INTO wb_doc_signoffs (release_id, user_id, role, state, note, signed_at) VALUES ($1,$2,'reader',$3,$4,$5) ON CONFLICT DO NOTHING`,
			id, userID, state, note, now)
		if err != nil {
			return nil, err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return nil, err
		}
		if n == 0 {
			return nil, fmt.Errorf("%w: already confirmed", ErrConflict)
		}
	} else {
		var current string
		if err = tx.QueryRowContext(ctx, `SELECT state FROM wb_doc_signoffs WHERE release_id = $1 AND user_id = $2 AND role = 'approver'`, id, userID).Scan(&current); err != nil {
			return nil, notFoundIf(err)
		}
		if current != "pending" {
			return nil, fmt.Errorf("%w: already signed", ErrConflict)
		}
		if _, err = tx.ExecContext(ctx, `UPDATE wb_doc_signoffs SET state = $3, note = $4, signed_at = $5 WHERE release_id = $1 AND user_id = $2 AND role = 'approver'`,
			id, userID, state, note, now); err != nil {
			return nil, err
		}
		switch {
		case decision == "reject":
			if _, err = tx.ExecContext(ctx, `UPDATE wb_doc_releases SET status = 'rejected', closed_by = $2, closed_at = $3 WHERE id = $1`, id, userID, now); err != nil {
				return nil, err
			}
		case r.Approved+1 == r.Approvers:
			// The old version goes first: only one release per doc may be effective.
			if _, err = tx.ExecContext(ctx, `UPDATE wb_doc_releases SET status = 'superseded' WHERE doc_id = $1 AND status = 'effective'`, r.DocID); err != nil {
				return nil, err
			}
			if _, err = tx.ExecContext(ctx, `UPDATE wb_doc_releases SET status = 'effective', effective_at = $3,
				number = (SELECT MAX(number) + 1 FROM wb_doc_releases WHERE doc_id = $2) WHERE id = $1`, id, r.DocID, now); err != nil {
				return nil, err
			}
		}
	}
	if r, err = getDocRelease(ctx, tx, id, userID); err != nil {
		return nil, err
	}
	return r, tx.Commit()
}

// CloseDocRelease withdraws a release in review or retires an effective one.
// expected is the status the caller's rights were checked against; any other
// status is ErrConflict.
func (s *Store) CloseDocRelease(ctx context.Context, id, userID, expected string) (*DocRelease, error) {
	if !model.IsValidId(userID) {
		return nil, invalid("user", "must be a valid id")
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	r, err := lockDocRelease(ctx, tx, id, userID)
	if err != nil {
		return nil, err
	}
	closed := map[string]string{"review": "withdrawn", "effective": "retired"}[r.Status]
	if r.Status != expected || closed == "" {
		return nil, fmt.Errorf("%w: release is %s", ErrConflict, r.Status)
	}
	if _, err = tx.ExecContext(ctx, `UPDATE wb_doc_releases SET status = $2, closed_by = $3, closed_at = $4 WHERE id = $1`, id, closed, userID, model.GetMillis()); err != nil {
		return nil, err
	}
	if r, err = getDocRelease(ctx, tx, id, userID); err != nil {
		return nil, err
	}
	return r, tx.Commit()
}

// docSignoffs returns the sign-offs of one role. order is a trusted column list.
func (s *Store) docSignoffs(ctx context.Context, releaseID, role, order string) ([]DocSignoff, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT user_id, role, state, note, signed_at FROM wb_doc_signoffs
		WHERE release_id = $1 AND role = $2 ORDER BY `+order, releaseID, role)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DocSignoff{}
	for rows.Next() {
		var so DocSignoff
		if err := rows.Scan(&so.UserID, &so.Role, &so.State, &so.Note, &so.SignedAt); err != nil {
			return nil, err
		}
		out = append(out, so)
	}
	return out, rows.Err()
}
