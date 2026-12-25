package store

import (
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func (e *issueEnv) comment(t *testing.T, issueID, message string) *IssueComment {
	t.Helper()
	c, err := e.s.CreateIssueComment(e.ctx, issueID, model.NewId(), message)
	require.NoError(t, err)
	return c
}

func TestIssueCommentCreateListGet(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "Title")

	empty, err := e.s.ListIssueComments(e.ctx, i.ID)
	require.NoError(t, err)
	assert.NotNil(t, empty)
	assert.Empty(t, empty)

	c := e.comment(t, i.ID, " one\ntwo ")
	assert.Equal(t, "one\ntwo", c.Message)
	got, err := e.s.GetIssueComment(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, c, got)

	e.comment(t, i.ID, strings.Repeat("é", 4000))
	for _, bad := range []string{strings.Repeat("é", 4001), "  ", "a\x00"} {
		_, err = e.s.CreateIssueComment(e.ctx, i.ID, c.UserID, bad)
		assert.ErrorIs(t, err, ErrInvalid)
	}
	_, err = e.s.CreateIssueComment(e.ctx, model.NewId(), c.UserID, "x")
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestIssueCommentNewest200OldestFirst(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "Title")
	first := e.comment(t, i.ID, "first")
	_, err := e.s.db.Exec(`UPDATE wb_issue_comments SET create_at = 1 WHERE id = $1`, first.ID)
	require.NoError(t, err)
	_, err = e.s.db.Exec(`INSERT INTO wb_issue_comments (id, issue_id, user_id, message, create_at, update_at)
		SELECT lpad(n::text, 26, '0'), $1, $2, 'm', n + 1, n + 1 FROM generate_series(1, 200) n`, i.ID, first.UserID)
	require.NoError(t, err)

	list, err := e.s.ListIssueComments(e.ctx, i.ID)
	require.NoError(t, err)
	require.Len(t, list, 200)
	assert.Equal(t, int64(2), list[0].CreateAt)
	assert.Equal(t, int64(201), list[199].CreateAt)

	// The author of a comment past the list limit is still told.
	other := e.comment(t, i.ID, "other")
	authors, err := e.s.IssueCommentAuthors(e.ctx, i.ID)
	require.NoError(t, err)
	assert.ElementsMatch(t, []string{first.UserID, other.UserID}, authors)
	_, err = e.s.DeleteIssueComment(e.ctx, other.ID)
	require.NoError(t, err)
	authors, err = e.s.IssueCommentAuthors(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{first.UserID}, authors)
}

func TestIssueCommentDeletedIssueOrProject(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	for _, remove := range []func(*Issue) error{
		func(i *Issue) error { return e.s.DeleteIssue(e.ctx, i.ID) },
		func(i *Issue) error { return e.s.DeleteProject(e.ctx, i.ProjectID) },
	} {
		i := e.issue(t, "Title")
		c := e.comment(t, i.ID, "x")
		require.NoError(t, remove(i))

		_, err := e.s.ListIssueComments(e.ctx, i.ID)
		assert.ErrorIs(t, err, ErrNotFound)
		_, err = e.s.CreateIssueComment(e.ctx, i.ID, c.UserID, "y")
		assert.ErrorIs(t, err, ErrNotFound)
		_, err = e.s.GetIssueComment(e.ctx, c.ID)
		assert.ErrorIs(t, err, ErrNotFound)
		_, _, _, err = e.s.PatchIssueComment(e.ctx, c.ID, "y")
		assert.ErrorIs(t, err, ErrNotFound)
		_, err = e.s.DeleteIssueComment(e.ctx, c.ID)
		assert.ErrorIs(t, err, ErrNotFound)
		_, err = e.s.AddCommentNotices(e.ctx, c.ID, []string{model.NewId()})
		assert.ErrorIs(t, err, ErrNotFound)
	}
}

func TestCommentNoticeOncePerPersonAndEditDelete(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "Title")
	c := e.comment(t, i.ID, strings.Repeat("é", 301))
	a, b := model.NewId(), model.NewId()

	none, err := e.s.AddCommentNotices(e.ctx, c.ID, []string{c.UserID})
	require.NoError(t, err)
	assert.Empty(t, none)
	assert.Zero(t, countRows(t, e.s, "wb_activity"))

	items, err := e.s.AddCommentNotices(e.ctx, c.ID, []string{a, a, c.UserID})
	require.NoError(t, err)
	require.Len(t, items, 1)
	assert.Equal(t, a, items[0].UserID)
	items, err = e.s.AddCommentNotices(e.ctx, c.ID, []string{a, b})
	require.NoError(t, err)
	require.Len(t, items, 1)
	assert.Equal(t, b, items[0].UserID)
	items2, err := e.s.AddCommentNotices(e.ctx, c.ID, []string{a, b})
	require.NoError(t, err)
	assert.Empty(t, items2)
	assert.Equal(t, 2, countRows(t, e.s, "wb_inbox"))
	assert.Equal(t, 2, countRows(t, e.s, "wb_activity"))

	// The live item matches what the inbox lists.
	list, err := e.s.ListInbox(e.ctx, b, 0, 0)
	require.NoError(t, err)
	require.Len(t, list, 1)
	assert.Equal(t, items[0], list[0])
	assert.Equal(t, "issue", list[0].Kind)
	assert.Equal(t, "comment", list[0].ActivityKind)
	assert.Equal(t, "ABC-1", list[0].IssueKey)
	assert.Equal(t, strings.Repeat("é", 300), list[0].Snippet)

	_, prev, changed, err := e.s.PatchIssueComment(e.ctx, c.ID, c.Message)
	require.NoError(t, err)
	assert.False(t, changed)
	assert.Equal(t, c.Message, prev)
	edited, prev, changed, err := e.s.PatchIssueComment(e.ctx, c.ID, " new ")
	require.NoError(t, err)
	assert.True(t, changed)
	assert.Equal(t, c.Message, prev)
	assert.Equal(t, "new", edited.Message)
	list, err = e.s.ListInbox(e.ctx, a, 0, 0)
	require.NoError(t, err)
	require.Len(t, list, 1)
	assert.Equal(t, "new", list[0].Snippet)

	// Another comment's items survive the delete.
	keep := e.comment(t, i.ID, "keep")
	_, err = e.s.AddCommentNotices(e.ctx, keep.ID, []string{a})
	require.NoError(t, err)
	_, err = e.s.DeleteIssueComment(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, 1, countRows(t, e.s, "wb_inbox"))
	_, err = e.s.GetIssueComment(e.ctx, c.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.DeleteIssueComment(e.ctx, c.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.AddCommentNotices(e.ctx, c.ID, []string{b})
	assert.ErrorIs(t, err, ErrNotFound)

	_, err = e.s.AddCommentNotices(e.ctx, keep.ID, []string{"bad"})
	assert.ErrorIs(t, err, ErrInvalid)
}

func TestCommentNoticeRacingDeleteLeavesNone(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "Title")
	users := []string{model.NewId(), model.NewId(), model.NewId()}
	for range 30 {
		c := e.comment(t, i.ID, "x")
		done := make(chan error, 1)
		go func() {
			_, err := e.s.AddCommentNotices(e.ctx, c.ID, users)
			done <- err
		}()
		_, err := e.s.DeleteIssueComment(e.ctx, c.ID)
		require.NoError(t, err)
		if err := <-done; err != nil {
			require.ErrorIs(t, err, ErrNotFound)
		}
	}
	assert.Zero(t, countRows(t, e.s, "wb_inbox"))
}
