package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
)

const (
	githubRepoCols = "project_id, owner, repo, token_enc, secret_enc, hook_id, last_error, connected_by, create_at, update_at"
	githubLinkCols = "issue_id, project_id, gh_number, gh_updated_at, create_at"
)

// GithubRepo connects one project to one GitHub repository.
type GithubRepo struct {
	ProjectID   string
	Owner       string
	Repo        string
	TokenEnc    []byte
	SecretEnc   []byte
	HookID      int64
	LastError   string
	ConnectedBy string
	CreateAt    int64
	UpdateAt    int64
}

// GithubLink maps one issue to a GitHub issue number. GHUpdatedAt (ms) is the
// newest GitHub updated_at pushed or applied.
type GithubLink struct {
	IssueID     string
	ProjectID   string
	Number      int64
	GHUpdatedAt int64
	CreateAt    int64
}

func validGithubName(field, v string, max int) error {
	if strings.TrimSpace(v) == "" || len(v) > max {
		return invalid(field, fmt.Sprintf("must be 1-%d characters", max))
	}
	return validText(field, v)
}

func validGithubID(field, v string) error {
	if !model.IsValidId(v) {
		return invalid(field, "must be a valid id")
	}
	return nil
}

func isUniqueViolation(err error) bool {
	var pqErr *pq.Error
	return errors.As(err, &pqErr) && pqErr.Code == "23505"
}

// CreateGithubRepo validates r and inserts it. It fills the timestamps.
func (s *Store) CreateGithubRepo(ctx context.Context, r *GithubRepo) error {
	if err := validGithubID("project", r.ProjectID); err != nil {
		return err
	}
	if err := validGithubID("connected_by", r.ConnectedBy); err != nil {
		return err
	}
	if err := validGithubName("owner", r.Owner, 39); err != nil {
		return err
	}
	if err := validGithubName("repo", r.Repo, 100); err != nil {
		return err
	}
	if r.HookID <= 0 {
		return invalid("hook_id", "must be positive")
	}
	r.LastError = ""
	r.CreateAt = model.GetMillis()
	r.UpdateAt = r.CreateAt
	_, err := s.db.ExecContext(ctx, `INSERT INTO wb_github_repos (`+githubRepoCols+`) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
		r.ProjectID, r.Owner, r.Repo, r.TokenEnc, r.SecretEnc, r.HookID, r.LastError, r.ConnectedBy, r.CreateAt, r.UpdateAt)
	if isUniqueViolation(err) {
		return fmt.Errorf("%w: project or repository already connected", ErrConflict)
	}
	return err
}

// GetGithubRepo returns the repo connected to a project, or ErrNotFound.
func (s *Store) GetGithubRepo(ctx context.Context, projectID string) (*GithubRepo, error) {
	if !model.IsValidId(projectID) {
		return nil, ErrNotFound
	}
	r := &GithubRepo{}
	err := s.db.QueryRowContext(ctx, `SELECT `+githubRepoCols+` FROM wb_github_repos WHERE project_id = $1`, projectID).
		Scan(&r.ProjectID, &r.Owner, &r.Repo, &r.TokenEnc, &r.SecretEnc, &r.HookID, &r.LastError, &r.ConnectedBy, &r.CreateAt, &r.UpdateAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return r, err
}

// DeleteGithubRepo removes the connection; its links cascade. A missing row is not an error.
func (s *Store) DeleteGithubRepo(ctx context.Context, projectID string) error {
	if !model.IsValidId(projectID) {
		return nil
	}
	_, err := s.db.ExecContext(ctx, `DELETE FROM wb_github_repos WHERE project_id = $1`, projectID)
	return err
}

// SetGithubRepoError records the last GitHub failure code ("" clears it).
func (s *Store) SetGithubRepoError(ctx context.Context, projectID, code string) error {
	switch code {
	case "", "unauthorized", "forbidden", "not_found":
	default:
		return invalid("last_error", "must be empty, unauthorized, forbidden or not_found")
	}
	if !model.IsValidId(projectID) {
		return ErrNotFound
	}
	res, err := s.db.ExecContext(ctx, `UPDATE wb_github_repos SET last_error = $2, update_at = $3 WHERE project_id = $1`,
		projectID, code, model.GetMillis())
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func scanGithubLink(row *sql.Row) (*GithubLink, error) {
	l := &GithubLink{}
	err := row.Scan(&l.IssueID, &l.ProjectID, &l.Number, &l.GHUpdatedAt, &l.CreateAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return l, err
}

// GetGithubLinkByIssue returns the link of an issue, or ErrNotFound.
func (s *Store) GetGithubLinkByIssue(ctx context.Context, issueID string) (*GithubLink, error) {
	if !model.IsValidId(issueID) {
		return nil, ErrNotFound
	}
	return scanGithubLink(s.db.QueryRowContext(ctx, `SELECT `+githubLinkCols+` FROM wb_github_issue_links WHERE issue_id = $1`, issueID))
}

// GetGithubLinkByNumber returns the link of a GitHub issue number, or ErrNotFound.
func (s *Store) GetGithubLinkByNumber(ctx context.Context, projectID string, number int64) (*GithubLink, error) {
	if !model.IsValidId(projectID) || number <= 0 {
		return nil, ErrNotFound
	}
	return scanGithubLink(s.db.QueryRowContext(ctx, `SELECT `+githubLinkCols+` FROM wb_github_issue_links WHERE project_id = $1 AND gh_number = $2`, projectID, number))
}

// CreateGithubLink validates l and inserts it. It fills CreateAt.
func (s *Store) CreateGithubLink(ctx context.Context, l *GithubLink) error {
	if err := validGithubID("issue", l.IssueID); err != nil {
		return err
	}
	if err := validGithubID("project", l.ProjectID); err != nil {
		return err
	}
	if l.Number <= 0 {
		return invalid("number", "must be positive")
	}
	if l.GHUpdatedAt < 0 {
		return invalid("gh_updated_at", "must not be negative")
	}
	l.CreateAt = model.GetMillis()
	_, err := s.db.ExecContext(ctx, `INSERT INTO wb_github_issue_links (`+githubLinkCols+`) VALUES ($1,$2,$3,$4,$5)`,
		l.IssueID, l.ProjectID, l.Number, l.GHUpdatedAt, l.CreateAt)
	if isUniqueViolation(err) {
		return fmt.Errorf("%w: issue or GitHub number already linked", ErrConflict)
	}
	return err
}

// SetGithubLinkUpdatedAt raises the watermark to ts; it never moves backward.
func (s *Store) SetGithubLinkUpdatedAt(ctx context.Context, issueID string, ts int64) error {
	if !model.IsValidId(issueID) {
		return ErrNotFound
	}
	_, err := s.db.ExecContext(ctx, `UPDATE wb_github_issue_links SET gh_updated_at = $2 WHERE issue_id = $1 AND gh_updated_at < $2`, issueID, ts)
	return err
}

// DeleteGithubLink removes an issue's link. A missing row is not an error.
func (s *Store) DeleteGithubLink(ctx context.Context, issueID string) error {
	if !model.IsValidId(issueID) {
		return nil
	}
	_, err := s.db.ExecContext(ctx, `DELETE FROM wb_github_issue_links WHERE issue_id = $1`, issueID)
	return err
}

// DeleteGithubLinkByNumber removes a link by GitHub number. A missing row is not an error.
func (s *Store) DeleteGithubLinkByNumber(ctx context.Context, projectID string, number int64) error {
	if !model.IsValidId(projectID) || number <= 0 {
		return nil
	}
	_, err := s.db.ExecContext(ctx, `DELETE FROM wb_github_issue_links WHERE project_id = $1 AND gh_number = $2`, projectID, number)
	return err
}
