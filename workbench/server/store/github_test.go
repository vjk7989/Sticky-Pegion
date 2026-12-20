package store

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

func ghProject(t *testing.T, s *Store, ident string) *Project {
	t.Helper()
	p := newProject(model.NewId(), ident)
	require.NoError(t, s.CreateProject(context.Background(), p))
	return p
}

func ghRepo(t *testing.T, s *Store, p *Project, owner, repo string) *GithubRepo {
	t.Helper()
	r := &GithubRepo{ProjectID: p.ID, Owner: owner, Repo: repo, TokenEnc: []byte("tok"), SecretEnc: []byte("sec"), HookID: 7, ConnectedBy: model.NewId()}
	require.NoError(t, s.CreateGithubRepo(context.Background(), r))
	return r
}

func ghIssue(t *testing.T, s *Store, p *Project) *Issue {
	t.Helper()
	sts, err := s.ListStatuses(context.Background(), p.ID)
	require.NoError(t, err)
	i := &Issue{ProjectID: p.ID, Title: "t", StatusID: sts[0].ID, Priority: 2, CreatedBy: model.NewId()}
	require.NoError(t, s.CreateIssue(context.Background(), i))
	return i
}

func TestGithubRepoCRUD(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	p := ghProject(t, s, "GHA")
	r := ghRepo(t, s, p, "Acme", "Widgets")

	got, err := s.GetGithubRepo(ctx, p.ID)
	require.NoError(t, err)
	assert.Equal(t, r.Owner, got.Owner)
	assert.Equal(t, r.Repo, got.Repo)
	assert.Equal(t, []byte("tok"), got.TokenEnc)
	assert.Equal(t, []byte("sec"), got.SecretEnc)
	assert.EqualValues(t, 7, got.HookID)
	assert.Equal(t, "", got.LastError)
	assert.NotZero(t, got.CreateAt)

	require.NoError(t, s.SetGithubRepoError(ctx, p.ID, "forbidden"))
	got, _ = s.GetGithubRepo(ctx, p.ID)
	assert.Equal(t, "forbidden", got.LastError)
	require.NoError(t, s.SetGithubRepoError(ctx, p.ID, ""))
	got, _ = s.GetGithubRepo(ctx, p.ID)
	assert.Equal(t, "", got.LastError)

	assert.ErrorIs(t, s.SetGithubRepoError(ctx, p.ID, "bogus"), ErrInvalid)
	assert.ErrorIs(t, s.SetGithubRepoError(ctx, model.NewId(), "forbidden"), ErrNotFound)

	require.NoError(t, s.DeleteGithubRepo(ctx, p.ID))
	_, err = s.GetGithubRepo(ctx, p.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.NoError(t, s.DeleteGithubRepo(ctx, p.ID))
	assert.NoError(t, s.DeleteGithubRepo(ctx, "bad"))
}

func TestGithubRepoNotFound(t *testing.T) {
	s := newProjectStore(t)
	_, err := s.GetGithubRepo(context.Background(), model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = s.GetGithubRepo(context.Background(), "bad")
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestGithubRepoConflicts(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	a := ghProject(t, s, "GHB")
	b := ghProject(t, s, "GHC")
	ghRepo(t, s, a, "Acme", "Widgets")

	dupProject := &GithubRepo{ProjectID: a.ID, Owner: "other", Repo: "repo", TokenEnc: []byte("t"), SecretEnc: []byte("s"), HookID: 1, ConnectedBy: model.NewId()}
	assert.ErrorIs(t, s.CreateGithubRepo(ctx, dupProject), ErrConflict)

	caseDiff := &GithubRepo{ProjectID: b.ID, Owner: "ACME", Repo: "widgets", TokenEnc: []byte("t"), SecretEnc: []byte("s"), HookID: 1, ConnectedBy: model.NewId()}
	assert.ErrorIs(t, s.CreateGithubRepo(ctx, caseDiff), ErrConflict)
}

func TestGithubRepoValidation(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	p := ghProject(t, s, "GHD")
	base := func() *GithubRepo {
		return &GithubRepo{ProjectID: p.ID, Owner: "o", Repo: "r", TokenEnc: []byte("t"), SecretEnc: []byte("s"), HookID: 1, ConnectedBy: model.NewId()}
	}
	for name, mut := range map[string]func(*GithubRepo){
		"bad project":   func(r *GithubRepo) { r.ProjectID = "x" },
		"bad by":        func(r *GithubRepo) { r.ConnectedBy = "" },
		"empty owner":   func(r *GithubRepo) { r.Owner = " " },
		"long owner":    func(r *GithubRepo) { r.Owner = string(make([]byte, 40)) },
		"nul repo":      func(r *GithubRepo) { r.Repo = "a\x00b" },
		"empty repo":    func(r *GithubRepo) { r.Repo = "" },
		"zero hook":     func(r *GithubRepo) { r.HookID = 0 },
		"negative hook": func(r *GithubRepo) { r.HookID = -3 },
	} {
		r := base()
		mut(r)
		assert.ErrorIs(t, s.CreateGithubRepo(ctx, r), ErrInvalid, name)
	}
	assert.Equal(t, 0, countRows(t, s, "wb_github_repos"))
}

func TestGithubChecksRejectBadRows(t *testing.T) {
	s := newProjectStore(t)
	p := ghProject(t, s, "GHE")
	ghRepo(t, s, p, "o", "r")
	i := ghIssue(t, s, p)

	_, err := s.db.Exec(`UPDATE wb_github_repos SET hook_id = 0 WHERE project_id = $1`, p.ID)
	assert.Error(t, err)
	_, err = s.db.Exec(`UPDATE wb_github_repos SET last_error = 'nope' WHERE project_id = $1`, p.ID)
	assert.Error(t, err)
	_, err = s.db.Exec(`INSERT INTO wb_github_issue_links (issue_id, project_id, gh_number, create_at) VALUES ($1,$2,0,1)`, i.ID, p.ID)
	assert.Error(t, err)
	_, err = s.db.Exec(`INSERT INTO wb_github_issue_links (issue_id, project_id, gh_number, create_at) VALUES ($1,$2,-1,1)`, i.ID, p.ID)
	assert.Error(t, err)
}

func TestGithubLinkCRUD(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	p := ghProject(t, s, "GHF")
	ghRepo(t, s, p, "o", "r")
	i := ghIssue(t, s, p)

	l := &GithubLink{IssueID: i.ID, ProjectID: p.ID, Number: 5, GHUpdatedAt: 100}
	require.NoError(t, s.CreateGithubLink(ctx, l))
	assert.NotZero(t, l.CreateAt)

	byIssue, err := s.GetGithubLinkByIssue(ctx, i.ID)
	require.NoError(t, err)
	assert.EqualValues(t, 5, byIssue.Number)
	assert.EqualValues(t, 100, byIssue.GHUpdatedAt)
	byNum, err := s.GetGithubLinkByNumber(ctx, p.ID, 5)
	require.NoError(t, err)
	assert.Equal(t, i.ID, byNum.IssueID)

	require.NoError(t, s.DeleteGithubLink(ctx, i.ID))
	_, err = s.GetGithubLinkByIssue(ctx, i.ID)
	assert.ErrorIs(t, err, ErrNotFound)

	require.NoError(t, s.CreateGithubLink(ctx, &GithubLink{IssueID: i.ID, ProjectID: p.ID, Number: 6}))
	require.NoError(t, s.DeleteGithubLinkByNumber(ctx, p.ID, 6))
	_, err = s.GetGithubLinkByNumber(ctx, p.ID, 6)
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestGithubLinkNotFoundAndMissingDeletes(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	_, err := s.GetGithubLinkByIssue(ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = s.GetGithubLinkByNumber(ctx, model.NewId(), 1)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = s.GetGithubLinkByNumber(ctx, model.NewId(), 0)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.NoError(t, s.DeleteGithubLink(ctx, model.NewId()))
	assert.NoError(t, s.DeleteGithubLinkByNumber(ctx, model.NewId(), 3))
	assert.NoError(t, s.SetGithubLinkUpdatedAt(ctx, model.NewId(), 10))
}

func TestGithubLinkConflictsAndValidation(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	p := ghProject(t, s, "GHG")
	ghRepo(t, s, p, "o", "r")
	i1, i2 := ghIssue(t, s, p), ghIssue(t, s, p)
	require.NoError(t, s.CreateGithubLink(ctx, &GithubLink{IssueID: i1.ID, ProjectID: p.ID, Number: 1}))

	assert.ErrorIs(t, s.CreateGithubLink(ctx, &GithubLink{IssueID: i1.ID, ProjectID: p.ID, Number: 2}), ErrConflict, "same issue twice")
	assert.ErrorIs(t, s.CreateGithubLink(ctx, &GithubLink{IssueID: i2.ID, ProjectID: p.ID, Number: 1}), ErrConflict, "same gh number")

	assert.ErrorIs(t, s.CreateGithubLink(ctx, &GithubLink{IssueID: i2.ID, ProjectID: p.ID, Number: 0}), ErrInvalid)
	assert.ErrorIs(t, s.CreateGithubLink(ctx, &GithubLink{IssueID: "x", ProjectID: p.ID, Number: 3}), ErrInvalid)
	assert.ErrorIs(t, s.CreateGithubLink(ctx, &GithubLink{IssueID: i2.ID, ProjectID: "x", Number: 3}), ErrInvalid)
}

func TestGithubWatermarkNeverMovesBackward(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	p := ghProject(t, s, "GHH")
	ghRepo(t, s, p, "o", "r")
	i := ghIssue(t, s, p)
	require.NoError(t, s.CreateGithubLink(ctx, &GithubLink{IssueID: i.ID, ProjectID: p.ID, Number: 1, GHUpdatedAt: 50}))

	for _, c := range []struct{ ts, want int64 }{{40, 50}, {50, 50}, {90, 90}, {60, 90}, {0, 90}} {
		require.NoError(t, s.SetGithubLinkUpdatedAt(ctx, i.ID, c.ts))
		l, err := s.GetGithubLinkByIssue(ctx, i.ID)
		require.NoError(t, err)
		assert.EqualValues(t, c.want, l.GHUpdatedAt, "after ts=%d", c.ts)
	}
}

func TestGithubRepoDeleteCascadesLinks(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	p := ghProject(t, s, "GHI")
	ghRepo(t, s, p, "o", "r")
	i := ghIssue(t, s, p)
	require.NoError(t, s.CreateGithubLink(ctx, &GithubLink{IssueID: i.ID, ProjectID: p.ID, Number: 1}))
	require.Equal(t, 1, countRows(t, s, "wb_github_issue_links"))

	require.NoError(t, s.DeleteGithubRepo(ctx, p.ID))
	assert.Equal(t, 0, countRows(t, s, "wb_github_issue_links"))
	_, err := s.GetIssue(ctx, i.ID)
	assert.NoError(t, err, "the issue itself survives disconnect")
}
