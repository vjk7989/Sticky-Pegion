package store

import (
	"strconv"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func newIssueFile(issueID, name string) *IssueFile {
	return &IssueFile{IssueID: issueID, Name: name, FileInfoID: model.NewId(), MimeType: "text/plain", Size: 3, CreatedBy: model.NewId()}
}

func (e *issueEnv) fillIssueFiles(t *testing.T, issueID string, n int) {
	t.Helper()
	_, err := e.s.db.Exec(`INSERT INTO wb_issue_files (id, issue_id, name, file_info_id, size, created_by, create_at)
		SELECT substr(md5(random()::text), 1, 26), $1, 'f', 'x', 1, 'u', n FROM generate_series(1, $2::int) n`, issueID, n)
	require.NoError(t, err)
}

func TestIssueFileCreateListGetDelete(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "Title")

	empty, err := e.s.ListIssueFiles(e.ctx, i.ID)
	require.NoError(t, err)
	assert.NotNil(t, empty)
	assert.Empty(t, empty)

	a := newIssueFile(i.ID, " a.txt ")
	require.NoError(t, e.s.CreateIssueFile(e.ctx, a))
	assert.Equal(t, "a.txt", a.Name)
	_, err = e.s.db.Exec(`UPDATE wb_issue_files SET create_at = 1 WHERE id = $1`, a.ID)
	require.NoError(t, err)
	a.CreateAt = 1
	b := newIssueFile(i.ID, "a.txt")
	require.NoError(t, e.s.CreateIssueFile(e.ctx, b))

	list, err := e.s.ListIssueFiles(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, []*IssueFile{b, a}, list)
	got, err := e.s.GetIssueFile(e.ctx, a.ID)
	require.NoError(t, err)
	assert.Equal(t, a, got)

	for _, name := range []string{"..", "a/b", `a\b`, "  "} {
		assert.ErrorIs(t, e.s.CreateIssueFile(e.ctx, newIssueFile(i.ID, name)), ErrInvalid, name)
	}

	require.NoError(t, e.s.DeleteIssueFile(e.ctx, a.ID))
	assert.ErrorIs(t, e.s.DeleteIssueFile(e.ctx, a.ID), ErrNotFound)
	_, err = e.s.GetIssueFile(e.ctx, a.ID)
	assert.ErrorIs(t, err, ErrNotFound)

	require.NoError(t, e.s.DeleteIssue(e.ctx, i.ID))
	_, err = e.s.GetIssueFile(e.ctx, b.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.ListIssueFiles(e.ctx, i.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, e.s.CheckIssueFileRoom(e.ctx, i.ID), ErrNotFound)
	assert.ErrorIs(t, e.s.CreateIssueFile(e.ctx, newIssueFile(i.ID, "c")), ErrNotFound)
}

func TestIssueFileCap(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "Title")
	e.fillIssueFiles(t, i.ID, maxIssueFiles-1)

	require.NoError(t, e.s.CheckIssueFileRoom(e.ctx, i.ID))
	last := newIssueFile(i.ID, "fifty")
	require.NoError(t, e.s.CreateIssueFile(e.ctx, last))
	assert.ErrorIs(t, e.s.CheckIssueFileRoom(e.ctx, i.ID), ErrConflict)
	assert.ErrorIs(t, e.s.CreateIssueFile(e.ctx, newIssueFile(i.ID, "more")), ErrConflict)

	require.NoError(t, e.s.DeleteIssueFile(e.ctx, last.ID))
	require.NoError(t, e.s.CheckIssueFileRoom(e.ctx, i.ID))
}

func TestIssueFileCapRace(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	for n := range 10 {
		i := e.issue(t, "Title "+strconv.Itoa(n))
		e.fillIssueFiles(t, i.ID, maxIssueFiles-1)
		errs := make(chan error, 2)
		for range 2 {
			go func() { errs <- e.s.CreateIssueFile(e.ctx, newIssueFile(i.ID, "f")) }()
		}
		a, b := <-errs, <-errs
		if a != nil {
			a, b = b, a
		}
		require.NoError(t, a)
		require.ErrorIs(t, b, ErrConflict)
	}
}
