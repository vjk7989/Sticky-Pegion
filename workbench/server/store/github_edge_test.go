package store

import (
	"context"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

func ghEdgeRepo(p *Project, owner, repo string) *GithubRepo {
	return &GithubRepo{ProjectID: p.ID, Owner: owner, Repo: repo, TokenEnc: []byte("t"), SecretEnc: []byte("s"), HookID: 1, ConnectedBy: model.NewId()}
}

// Raw SQL bypasses the Go validation, so these prove the migration itself.
func TestGithubEdgeCheckCodes(t *testing.T) {
	s := newProjectStore(t)
	p := ghProject(t, s, "GEA")
	ghRepo(t, s, p, "o", "r")
	i := ghIssue(t, s, p)

	_, err := s.db.Exec(`UPDATE wb_github_repos SET hook_id = 0 WHERE project_id = $1`, p.ID)
	assert.Equal(t, "23514", pqCode(err), "hook_id = 0")
	_, err = s.db.Exec(`UPDATE wb_github_repos SET hook_id = -1 WHERE project_id = $1`, p.ID)
	assert.Equal(t, "23514", pqCode(err), "hook_id < 0")
	_, err = s.db.Exec(`UPDATE wb_github_repos SET hook_id = 1 WHERE project_id = $1`, p.ID)
	assert.NoError(t, err, "hook_id = 1 is the lowest valid value")

	for _, code := range []string{"unauthorized", "forbidden", "not_found", ""} {
		_, err = s.db.Exec(`UPDATE wb_github_repos SET last_error = $2 WHERE project_id = $1`, p.ID, code)
		assert.NoError(t, err, code)
	}
	for _, code := range []string{"Forbidden", "rate_limited", " "} {
		_, err = s.db.Exec(`UPDATE wb_github_repos SET last_error = $2 WHERE project_id = $1`, p.ID, code)
		assert.Equal(t, "23514", pqCode(err), "last_error %q", code)
	}

	_, err = s.db.Exec(`INSERT INTO wb_github_issue_links (issue_id, project_id, gh_number, create_at) VALUES ($1,$2,0,1)`, i.ID, p.ID)
	assert.Equal(t, "23514", pqCode(err), "gh_number = 0")
	_, err = s.db.Exec(`INSERT INTO wb_github_issue_links (issue_id, project_id, gh_number, create_at) VALUES ($1,$2,1,1)`, i.ID, p.ID)
	require.NoError(t, err, "gh_number = 1 is the lowest valid value")
	l, err := s.GetGithubLinkByIssue(context.Background(), i.ID)
	require.NoError(t, err)
	assert.EqualValues(t, 0, l.GHUpdatedAt, "gh_updated_at defaults to 0")
}

func TestGithubEdgeUniqueCodes(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	a := ghProject(t, s, "GEB")
	b := ghProject(t, s, "GEC")
	ghRepo(t, s, a, "Acme", "Widgets")

	_, err := s.db.Exec(`INSERT INTO wb_github_repos (project_id, owner, repo, token_enc, secret_enc, hook_id, connected_by, create_at, update_at)
		VALUES ($1,'aCmE','wIdGeTs','t','s',1,$2,1,1)`, b.ID, model.NewId())
	assert.Equal(t, "23505", pqCode(err), "raw insert of case-different owner/repo")

	for _, c := range [][2]string{{"ACME", "WIDGETS"}, {"acme", "widgets"}, {"Acme", "widgets"}, {"aCME", "Widgets"}} {
		err := s.CreateGithubRepo(ctx, ghEdgeRepo(b, c[0], c[1]))
		assert.ErrorIs(t, err, ErrConflict, "%s/%s", c[0], c[1])
		assert.NotErrorIs(t, err, ErrInvalid)
	}
	// Different repo under the same owner, and same repo name under another owner, are distinct.
	require.NoError(t, s.CreateGithubRepo(ctx, ghEdgeRepo(b, "ACME", "Widgets2")))
	c := ghProject(t, s, "GED")
	require.NoError(t, s.CreateGithubRepo(ctx, ghEdgeRepo(c, "Acme2", "Widgets")))
	// owner/repo concatenation must not collide: "ab"/"c" vs "a"/"bc".
	d := ghProject(t, s, "GEE")
	e := ghProject(t, s, "GEF")
	require.NoError(t, s.CreateGithubRepo(ctx, ghEdgeRepo(d, "ab", "c")))
	require.NoError(t, s.CreateGithubRepo(ctx, ghEdgeRepo(e, "a", "bc")))
	assert.Equal(t, 5, countRows(t, s, "wb_github_repos"))

	// Link uniqueness: (project_id, gh_number) raw insert is 23505.
	i1 := ghIssue(t, s, a)
	i2 := ghIssue(t, s, a)
	require.NoError(t, s.CreateGithubLink(ctx, &GithubLink{IssueID: i1.ID, ProjectID: a.ID, Number: 9}))
	_, err = s.db.Exec(`INSERT INTO wb_github_issue_links (issue_id, project_id, gh_number, create_at) VALUES ($1,$2,9,1)`, i2.ID, a.ID)
	assert.Equal(t, "23505", pqCode(err))
	// The same number in another project is fine.
	ib := ghIssue(t, s, b)
	require.NoError(t, s.CreateGithubLink(ctx, &GithubLink{IssueID: ib.ID, ProjectID: b.ID, Number: 9}))
}

func TestGithubEdgeNameLimits(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()

	p := ghProject(t, s, "GEG")
	r := ghEdgeRepo(p, strings.Repeat("o", 39), strings.Repeat("r", 100))
	require.NoError(t, s.CreateGithubRepo(ctx, r), "39-char owner and 100-char repo are allowed")
	got, err := s.GetGithubRepo(ctx, p.ID)
	require.NoError(t, err)
	assert.Len(t, got.Owner, 39)
	assert.Len(t, got.Repo, 100)

	q := ghProject(t, s, "GEH")
	err = s.CreateGithubRepo(ctx, ghEdgeRepo(q, strings.Repeat("o", 40), "r"))
	assert.ErrorIs(t, err, ErrInvalid, "40-char owner")
	err = s.CreateGithubRepo(ctx, ghEdgeRepo(q, "o", strings.Repeat("r", 101)))
	assert.ErrorIs(t, err, ErrInvalid, "101-char repo")
	err = s.CreateGithubRepo(ctx, ghEdgeRepo(q, "o", "\xff\xfe"))
	assert.ErrorIs(t, err, ErrInvalid, "invalid utf-8 repo")
	err = s.CreateGithubRepo(ctx, ghEdgeRepo(q, "o\x00", "r"))
	assert.ErrorIs(t, err, ErrInvalid, "nul owner")
	err = s.CreateGithubRepo(ctx, ghEdgeRepo(q, "\t\n", "r"))
	assert.ErrorIs(t, err, ErrInvalid, "whitespace-only owner")
	assert.Equal(t, 1, countRows(t, s, "wb_github_repos"))

	// Validation fills nothing on rejection; on success LastError is forced empty.
	ok := ghEdgeRepo(q, "x", "y")
	ok.LastError = "forbidden"
	require.NoError(t, s.CreateGithubRepo(ctx, ok))
	got, err = s.GetGithubRepo(ctx, q.ID)
	require.NoError(t, err)
	assert.Equal(t, "", got.LastError)
	assert.Equal(t, got.CreateAt, got.UpdateAt)
}

func TestGithubEdgeInvalidIDs(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	p := ghProject(t, s, "GEI")
	ghRepo(t, s, p, "o", "r")
	i := ghIssue(t, s, p)
	require.NoError(t, s.CreateGithubLink(ctx, &GithubLink{IssueID: i.ID, ProjectID: p.ID, Number: 4}))

	for _, bad := range []string{"", "x", p.ID[:25], p.ID + "a", "' OR '1'='1", strings.Repeat("-", 26)} {
		_, err := s.GetGithubRepo(ctx, bad)
		assert.ErrorIs(t, err, ErrNotFound, "get repo %q", bad)
		assert.ErrorIs(t, s.SetGithubRepoError(ctx, bad, "forbidden"), ErrNotFound, "set error %q", bad)
		assert.NoError(t, s.DeleteGithubRepo(ctx, bad), "delete repo %q", bad)
		_, err = s.GetGithubLinkByIssue(ctx, bad)
		assert.ErrorIs(t, err, ErrNotFound, "link by issue %q", bad)
		_, err = s.GetGithubLinkByNumber(ctx, bad, 4)
		assert.ErrorIs(t, err, ErrNotFound, "link by number %q", bad)
		assert.ErrorIs(t, s.SetGithubLinkUpdatedAt(ctx, bad, 99), ErrNotFound, "watermark %q", bad)
		assert.NoError(t, s.DeleteGithubLink(ctx, bad))
		assert.NoError(t, s.DeleteGithubLinkByNumber(ctx, bad, 4))
	}
	// A well-formed but unknown id: lookups are not found, the watermark is a no-op.
	unknown := model.NewId()
	_, err := s.GetGithubRepo(ctx, unknown)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, s.SetGithubRepoError(ctx, unknown, ""), ErrNotFound)
	assert.NoError(t, s.SetGithubLinkUpdatedAt(ctx, unknown, 99))

	// Invalid code is rejected before the id lookup.
	assert.ErrorIs(t, s.SetGithubRepoError(ctx, "x", "bogus"), ErrInvalid)

	for _, n := range []int64{0, -1} {
		_, err := s.GetGithubLinkByNumber(ctx, p.ID, n)
		assert.ErrorIs(t, err, ErrNotFound, "number %d", n)
		assert.NoError(t, s.DeleteGithubLinkByNumber(ctx, p.ID, n))
	}
	assert.ErrorIs(t, s.CreateGithubLink(ctx, &GithubLink{IssueID: model.NewId(), ProjectID: p.ID, Number: 5, GHUpdatedAt: -1}), ErrInvalid)

	// Nothing was removed by the rejected calls.
	assert.Equal(t, 1, countRows(t, s, "wb_github_repos"))
	assert.Equal(t, 1, countRows(t, s, "wb_github_issue_links"))
}

func TestGithubEdgeWatermarkForwardOnly(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	p := ghProject(t, s, "GEJ")
	ghRepo(t, s, p, "o", "r")
	i := ghIssue(t, s, p)
	require.NoError(t, s.CreateGithubLink(ctx, &GithubLink{IssueID: i.ID, ProjectID: p.ID, Number: 1, GHUpdatedAt: 1000}))

	read := func() int64 {
		l, err := s.GetGithubLinkByIssue(ctx, i.ID)
		require.NoError(t, err)
		return l.GHUpdatedAt
	}
	for _, c := range []struct{ ts, want int64 }{
		{1000, 1000}, // equal: no change
		{999, 1000},  // one below: no change
		{0, 1000},
		{-5, 1000},
		{1001, 1001}, // one above: moves
		{1001, 1001},
		{1 << 62, 1 << 62},
		{1<<62 - 1, 1 << 62},
	} {
		require.NoError(t, s.SetGithubLinkUpdatedAt(ctx, i.ID, c.ts))
		assert.Equal(t, c.want, read(), "after ts=%d", c.ts)
	}

	// A watermark update on another link leaves this one alone.
	i2 := ghIssue(t, s, p)
	require.NoError(t, s.CreateGithubLink(ctx, &GithubLink{IssueID: i2.ID, ProjectID: p.ID, Number: 2}))
	require.NoError(t, s.SetGithubLinkUpdatedAt(ctx, i2.ID, 5))
	assert.Equal(t, int64(1<<62), read())
}

func TestGithubEdgeCascades(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	a := ghProject(t, s, "GEK")
	b := ghProject(t, s, "GEL")
	ghRepo(t, s, a, "o", "a")
	ghRepo(t, s, b, "o", "b")
	ia, ib := ghIssue(t, s, a), ghIssue(t, s, b)
	require.NoError(t, s.CreateGithubLink(ctx, &GithubLink{IssueID: ia.ID, ProjectID: a.ID, Number: 1}))
	require.NoError(t, s.CreateGithubLink(ctx, &GithubLink{IssueID: ib.ID, ProjectID: b.ID, Number: 1}))

	// Disconnecting a drops only a's links.
	require.NoError(t, s.DeleteGithubRepo(ctx, a.ID))
	_, err := s.GetGithubLinkByIssue(ctx, ia.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = s.GetGithubLinkByIssue(ctx, ib.ID)
	assert.NoError(t, err, "other project's link survives")
	_, err = s.GetGithubRepo(ctx, b.ID)
	assert.NoError(t, err)

	// Reconnect after disconnect works (the unique index entry is gone).
	require.NoError(t, s.CreateGithubRepo(ctx, ghEdgeRepo(a, "O", "A")))

	// Deleting the issue drops its link; deleting the project drops the repo row and links.
	_, err = s.db.Exec(`DELETE FROM wb_issues WHERE id = $1`, ib.ID)
	require.NoError(t, err)
	_, err = s.GetGithubLinkByIssue(ctx, ib.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = s.GetGithubRepo(ctx, b.ID)
	assert.NoError(t, err, "issue delete does not drop the repo")

	// wb_statuses has no cascade, so clear it first; the repo row must go with the project.
	_, err = s.db.Exec(`DELETE FROM wb_statuses WHERE project_id = $1`, b.ID)
	require.NoError(t, err)
	_, err = s.db.Exec(`DELETE FROM wb_projects WHERE id = $1`, b.ID)
	require.NoError(t, err)
	_, err = s.GetGithubRepo(ctx, b.ID)
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestGithubEdgeLinkNeedsRepoRow(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	p := ghProject(t, s, "GEM")
	i := ghIssue(t, s, p)
	// No repo row for p: the FK rejects the link; it is not reported as a conflict.
	err := s.CreateGithubLink(ctx, &GithubLink{IssueID: i.ID, ProjectID: p.ID, Number: 1})
	require.Error(t, err)
	assert.NotErrorIs(t, err, ErrConflict)
	assert.Equal(t, 0, countRows(t, s, "wb_github_issue_links"))
}

func TestGithubEdgeRepoPrimaryKeyConflict(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	p := ghProject(t, s, "GEN")
	ghRepo(t, s, p, "o", "r")
	err := s.CreateGithubRepo(ctx, ghEdgeRepo(p, "other", "thing"))
	assert.ErrorIs(t, err, ErrConflict)
	got, err := s.GetGithubRepo(ctx, p.ID)
	require.NoError(t, err)
	assert.Equal(t, "o", got.Owner, "the first connection is unchanged")
}
