package store

import (
	"context"
	"fmt"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxIssueFiles = 50
	issueFileCols = `f.id, f.issue_id, f.name, f.file_info_id, f.mime_type, f.size, f.created_by, f.create_at`
	// issueFileFromSQL restricts files f to live files of live issues in live
	// projects.
	issueFileFromSQL = ` FROM wb_issue_files f
		JOIN wb_issues i ON i.id = f.issue_id AND i.delete_at = 0
		JOIN wb_projects p ON p.id = i.project_id AND p.delete_at = 0
		WHERE f.delete_at = 0`
)

// IssueFile is a file attached to an issue. FileInfoID points at the stored
// bytes and is never sent to clients.
type IssueFile struct {
	ID         string `json:"id"`
	IssueID    string `json:"issue_id"`
	Name       string `json:"name"`
	MimeType   string `json:"mime_type"`
	Size       int64  `json:"size"`
	CreatedBy  string `json:"created_by"`
	CreateAt   int64  `json:"create_at"`
	FileInfoID string `json:"-"`
}

func scanIssueFile(sc interface{ Scan(...any) error }) (*IssueFile, error) {
	var f IssueFile
	err := sc.Scan(&f.ID, &f.IssueID, &f.Name, &f.FileInfoID, &f.MimeType, &f.Size, &f.CreatedBy, &f.CreateAt)
	return &f, err
}

// issueFileRoom returns ErrConflict when the issue has no room for another file.
func issueFileRoom(ctx context.Context, q querier, issueID string) error {
	var n int
	if err := q.QueryRowContext(ctx, `SELECT COUNT(*) FROM wb_issue_files WHERE issue_id = $1 AND delete_at = 0`, issueID).Scan(&n); err != nil {
		return err
	}
	if n >= maxIssueFiles {
		return fmt.Errorf("%w: an issue has at most %d files", ErrConflict, maxIssueFiles)
	}
	return nil
}

// CheckIssueFileRoom reports, before an upload is read, whether the live issue
// can take another file. CreateIssueFile checks again under the issue lock.
func (s *Store) CheckIssueFileRoom(ctx context.Context, issueID string) error {
	var one int
	if err := s.db.QueryRowContext(ctx, `SELECT 1`+liveIssueSQL, issueID).Scan(&one); err != nil {
		return notFoundIf(err)
	}
	return issueFileRoom(ctx, s.db, issueID)
}

// CreateIssueFile validates f and inserts it. It fills ID, Name and CreateAt.
func (s *Store) CreateIssueFile(ctx context.Context, f *IssueFile) (err error) {
	defer func() { err = retryable(err) }()
	if !model.IsValidId(f.IssueID) {
		return ErrNotFound
	}
	if !model.IsValidId(f.CreatedBy) {
		return invalid("created_by", "must be a valid id")
	}
	if !model.IsValidId(f.FileInfoID) {
		return invalid("file_info_id", "must be a valid id")
	}
	name, err := validDriveName(f.Name)
	if err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	var one int
	if err = tx.QueryRowContext(ctx, `SELECT 1`+liveIssueSQL+` FOR UPDATE OF i`, f.IssueID).Scan(&one); err != nil {
		return notFoundIf(err)
	}
	if err = issueFileRoom(ctx, tx, f.IssueID); err != nil {
		return err
	}
	f.Name, f.ID, f.CreateAt = name, model.NewId(), model.GetMillis()
	if _, err = tx.ExecContext(ctx, `INSERT INTO wb_issue_files (id, issue_id, name, file_info_id, mime_type, size, created_by, create_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, f.ID, f.IssueID, f.Name, f.FileInfoID, f.MimeType, f.Size, f.CreatedBy, f.CreateAt); err != nil {
		return err
	}
	return tx.Commit()
}

// ListIssueFiles returns the live files of a live issue, newest first.
func (s *Store) ListIssueFiles(ctx context.Context, issueID string) ([]*IssueFile, error) {
	var one int
	if err := s.db.QueryRowContext(ctx, `SELECT 1`+liveIssueSQL, issueID).Scan(&one); err != nil {
		return nil, notFoundIf(err)
	}
	rows, err := s.db.QueryContext(ctx, `SELECT `+issueFileCols+issueFileFromSQL+` AND f.issue_id = $1 ORDER BY f.create_at DESC, f.id DESC`, issueID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*IssueFile{}
	for rows.Next() {
		f, err := scanIssueFile(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

// GetIssueFile returns a live file of a live issue, including FileInfoID.
func (s *Store) GetIssueFile(ctx context.Context, id string) (*IssueFile, error) {
	f, err := scanIssueFile(s.db.QueryRowContext(ctx, `SELECT `+issueFileCols+issueFileFromSQL+` AND f.id = $1`, id))
	if err != nil {
		return nil, notFoundIf(err)
	}
	return f, nil
}

// DeleteIssueFile soft-deletes a file. The stored bytes are left in place.
func (s *Store) DeleteIssueFile(ctx context.Context, id string) error {
	res, err := s.db.ExecContext(ctx, `UPDATE wb_issue_files SET delete_at = $2 WHERE id = $1 AND delete_at = 0`, id, model.GetMillis())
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
