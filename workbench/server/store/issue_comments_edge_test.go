package store

import (
	"context"
	"io/fs"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- helpers for the comment, file, link and due date tests ----

// itEdgeWaits starts call while another writer holds what hold wrote, checks
// that the call waits for it, lets that writer commit and returns call's error.
func itEdgeWaits(t *testing.T, s *Store, call func() error, hold string, args ...any) error {
	t.Helper()
	tx, err := s.db.Begin()
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	cardEdgeExec(t, tx, hold, args...)
	done := make(chan error, 1)
	go func() { done <- call() }()
	select {
	case err = <-done:
		t.Fatalf("did not wait for the other writer: %v", err)
	case <-time.After(300 * time.Millisecond):
	}
	require.NoError(t, tx.Commit())
	mtWithin(t, 10*time.Second, func() { err = <-done })
	return err
}

// itEdgeIn adds an issue to a project.
func (e *issueEnv) itEdgeIn(t *testing.T, p *Project) *Issue {
	t.Helper()
	i := &Issue{ProjectID: p.ID, Title: "T", StatusID: e.statuses(t, p)[0].ID, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, i))
	return i
}

func (e *issueEnv) itEdgeInbox(t *testing.T, user string) []*InboxItem {
	t.Helper()
	list, err := e.s.ListInbox(e.ctx, user, 0, 0)
	require.NoError(t, err)
	return list
}

// itEdgeTell adds notices for a comment and returns who got one, sorted.
func (e *issueEnv) itEdgeTell(t *testing.T, id string, users ...string) []string {
	t.Helper()
	items, err := e.s.AddCommentNotices(e.ctx, id, users)
	require.NoError(t, err)
	out := []string{}
	for _, it := range items {
		out = append(out, it.UserID)
	}
	slices.Sort(out)
	return out
}

// ---- migration 000018 ----

func TestIssueTalkEdgeMigration(t *testing.T) {
	s := &Store{db: newTestDB(t)}
	ctx := context.Background()
	old := fstest.MapFS{}
	entries, err := fs.ReadDir(migrationFiles, "migrations")
	require.NoError(t, err)
	for _, e := range entries {
		if e.Name() >= "000018" || !strings.HasSuffix(e.Name(), ".sql") {
			continue
		}
		body, err := fs.ReadFile(migrationFiles, "migrations/"+e.Name())
		require.NoError(t, err)
		old[e.Name()] = &fstest.MapFile{Data: body}
	}
	require.NoError(t, migrate(ctx, s.db, old))
	p := newProject(model.NewId(), "OLD")
	require.NoError(t, s.CreateProject(ctx, p))
	sts, err := s.ListStatuses(ctx, p.ID)
	require.NoError(t, err)
	id, user := model.NewId(), model.NewId()
	cardEdgeExec(t, s.db, `INSERT INTO wb_issues (`+issueInsCols+`) VALUES ($1, $2, 1, 'old', '', $3, 0, '', '', 0, $4, 5, 5, 0, '', '')`, id, p.ID, sts[0].ID, user)
	act := `INSERT INTO wb_activity (id, issue_id, team_id, actor_id, kind, create_at) VALUES ($1, $2, $3, $4, $5, 1)`
	inbox := `INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at) VALUES ($1, $2, 'issue', $2, 1)`
	for _, k := range []string{"created", "updated", "deleted"} {
		cardEdgeExec(t, s.db, act, model.NewId(), id, p.TeamID, user, k)
		cardEdgeExec(t, s.db, inbox, model.NewId(), user)
	}
	_, err = s.db.Exec(act, model.NewId(), id, p.TeamID, user, "comment")
	feCheckCode(t, err, "23514")
	var before, after string
	dump := `SELECT (SELECT string_agg((to_jsonb(n) - 'comment_id')::text, ',' ORDER BY id) FROM wb_inbox n) ||
		(SELECT string_agg((to_jsonb(i) - 'due_date' - 'sprint_id')::text, ',') FROM wb_issues i)`
	require.NoError(t, s.db.QueryRow(dump).Scan(&before))

	require.NoError(t, s.Migrate(ctx))
	require.NoError(t, s.db.QueryRow(dump).Scan(&after))
	assert.Equal(t, before, after, "old rows are untouched")
	assert.Equal(t, 3, surveyEdgeInt(t, s, `SELECT count(*) FROM wb_inbox WHERE comment_id = ''`))
	got, err := s.GetIssue(ctx, id)
	require.NoError(t, err)
	assert.Empty(t, got.DueDate)
	assert.Empty(t, got.SprintID)
	for _, k := range []string{"created", "updated", "deleted", "comment"} {
		cardEdgeExec(t, s.db, act, model.NewId(), id, p.TeamID, user, k)
	}
	for _, k := range []string{"", "commented", "Comment", "comments"} {
		_, err = s.db.Exec(act, model.NewId(), id, p.TeamID, user, k)
		feCheckCode(t, err, "23514")
	}
	cardEdgeExec(t, s.db, inbox, model.NewId(), user) // items without a comment may repeat
	require.NoError(t, s.Migrate(ctx))
	assert.Equal(t, 1, surveyEdgeInt(t, s, `SELECT count(*) FROM wb_schema_migrations WHERE version = 18`))
}

// The database refuses what the code should never send.
func TestIssueTalkEdgeConstraints(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i, other, user := e.issue(t, "A"), e.issue(t, "B"), model.NewId()
	com := `INSERT INTO wb_issue_comments (id, issue_id, user_id, message, create_at, update_at) VALUES ($1, $2, $3, $4, 1, 1)`
	link := `INSERT INTO wb_issue_blocks VALUES ($1, $2, $3, 1)`
	due := `UPDATE wb_issues SET due_date = $2 WHERE id = $1`
	note := `INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at, comment_id) VALUES ($1, $2, 'issue', $2, 1, $3)`
	cardEdgeExec(t, e.s.db, link, i.ID, other.ID, user)
	c := e.comment(t, i.ID, "x")
	cardEdgeExec(t, e.s.db, note, model.NewId(), user, c.ID)
	for _, bad := range []struct {
		code, query string
		args        []any
	}{
		{"23514", com, []any{model.NewId(), i.ID, user, ""}},
		{"23514", com, []any{model.NewId(), i.ID, user, strings.Repeat("é", 4001)}},
		{"23503", com, []any{model.NewId(), model.NewId(), user, "x"}},
		{"23514", link, []any{i.ID, i.ID, user}},
		{"23505", link, []any{i.ID, other.ID, user}},
		{"23503", link, []any{i.ID, model.NewId(), user}},
		{"23514", due, []any{i.ID, "1999-12-31"}},
		{"23514", due, []any{i.ID, "2100-01-01"}},
		{"23505", note, []any{model.NewId(), user, c.ID}},
	} {
		_, err := e.s.db.Exec(bad.query, bad.args...)
		feCheckCode(t, err, bad.code)
	}
	cardEdgeExec(t, e.s.db, com, model.NewId(), i.ID, user, strings.Repeat("😀", 4000))
	require.NoError(t, e.s.CreateIssueFile(e.ctx, newIssueFile(i.ID, "f")))
	cardEdgeExec(t, e.s.db, `DELETE FROM wb_issues WHERE id = $1`, i.ID)
	for _, table := range []string{"wb_issue_comments", "wb_issue_files", "wb_issue_blocks"} {
		assert.Zero(t, countRows(t, e.s, table), table)
	}
}

// ---- comments ----

func TestIssueCommentEdgeMessage(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "T")
	c := e.comment(t, i.ID, "x")
	for in, want := range map[string]string{ // "" is refused
		"a":                                   "a",
		strings.Repeat("😀", 4000):             strings.Repeat("😀", 4000),
		" \n" + strings.Repeat("a", 4000):     strings.Repeat("a", 4000),
		"\u00a0a\r\n\tb <b>&amp;</b> \x01 ":   "a\r\n\tb <b>&amp;</b> \x01",
		strings.Repeat("😀", 4001):             "",
		"":                                    "",
		" \n\t ":                              "",
		"a\x00b":                              "",
		"a\xffb":                              "",
		strings.Repeat("a", 3999) + "é" + "b": "",
	} {
		got, err := e.s.CreateIssueComment(e.ctx, i.ID, c.UserID, in)
		edited, _, _, editErr := e.s.PatchIssueComment(e.ctx, c.ID, in)
		if want == "" {
			assert.ErrorIs(t, err, ErrInvalid)
			assert.ErrorIs(t, editErr, ErrInvalid)
			continue
		}
		require.NoError(t, err)
		require.NoError(t, editErr)
		assert.Equal(t, want, got.Message)
		assert.Equal(t, want, edited.Message)
		for _, id := range []string{got.ID, edited.ID} {
			saved, err := e.s.GetIssueComment(e.ctx, id)
			require.NoError(t, err)
			assert.Equal(t, want, saved.Message)
		}
	}
	for _, id := range []string{"", "bad", i.ID + "x"} {
		_, err := e.s.CreateIssueComment(e.ctx, id, c.UserID, "x")
		assert.ErrorIs(t, err, ErrNotFound)
		_, err = e.s.CreateIssueComment(e.ctx, i.ID, id, "x")
		assert.ErrorIs(t, err, ErrInvalid)
	}
}

func TestIssueCommentEdgeListIsThisIssueOnly(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i, other := e.issue(t, "A"), e.issue(t, "B")
	foreign := e.comment(t, other.ID, "elsewhere")
	var want []string
	for range 6 {
		want = append(want, e.comment(t, i.ID, "x").ID)
	}
	// Six in the same millisecond keep one order.
	cardEdgeExec(t, e.s.db, `UPDATE wb_issue_comments SET create_at = 7`)
	slices.Sort(want)
	_, err := e.s.DeleteIssueComment(e.ctx, want[2])
	require.NoError(t, err)
	want = slices.Delete(want, 2, 3)
	list, err := e.s.ListIssueComments(e.ctx, i.ID)
	require.NoError(t, err)
	var got []string
	for _, c := range list {
		got = append(got, c.ID)
	}
	assert.Equal(t, want, got)
	authors, err := e.s.IssueCommentAuthors(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Len(t, authors, 5)
	assert.NotContains(t, authors, foreign.UserID)

	// One person who wrote twice is one author.
	_, err = e.s.CreateIssueComment(e.ctx, other.ID, foreign.UserID, "again")
	require.NoError(t, err)
	authors, err = e.s.IssueCommentAuthors(e.ctx, other.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{foreign.UserID}, authors)
}

// Deleted comments do not use up the 200.
func TestIssueCommentEdgeListLimitCountsLiveOnes(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "A")
	cardEdgeExec(t, e.s.db, `INSERT INTO wb_issue_comments (id, issue_id, user_id, message, create_at, update_at, delete_at)
		SELECT lpad(n::text, 26, '0'), $1::text, $1::text, 'm', n, n, CASE WHEN n > 200 THEN 1 ELSE 0 END FROM generate_series(1, 230) n`, i.ID)
	list, err := e.s.ListIssueComments(e.ctx, i.ID)
	require.NoError(t, err)
	require.Len(t, list, 200)
	assert.EqualValues(t, 1, list[0].CreateAt)
}

func TestIssueCommentEdgeEditAndDeleteTouchOneRow(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "A")
	c, other := e.comment(t, i.ID, "one"), e.comment(t, i.ID, "two")
	cardEdgeExec(t, e.s.db, `UPDATE wb_issue_comments SET create_at = 1, update_at = 1`)

	got, _, changed, err := e.s.PatchIssueComment(e.ctx, c.ID, " one ")
	require.NoError(t, err)
	assert.False(t, changed)
	assert.EqualValues(t, 1, got.UpdateAt)
	got, prev, changed, err := e.s.PatchIssueComment(e.ctx, c.ID, "ONE")
	require.NoError(t, err)
	assert.True(t, changed)
	assert.Equal(t, "one", prev)
	assert.EqualValues(t, 1, got.CreateAt)
	assert.Greater(t, got.UpdateAt, int64(1))
	saved, err := e.s.GetIssueComment(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, got, saved)

	_, err = e.s.DeleteIssueComment(e.ctx, c.ID)
	require.NoError(t, err)
	_, _, _, err = e.s.PatchIssueComment(e.ctx, c.ID, "back")
	assert.ErrorIs(t, err, ErrNotFound)
	assert.Equal(t, 1, surveyEdgeInt(t, e.s, `SELECT count(*) FROM wb_issue_comments WHERE id = $1 AND delete_at > 1 AND message = 'ONE'`, c.ID), "the delete is soft")
	saved, err = e.s.GetIssueComment(e.ctx, other.ID)
	require.NoError(t, err)
	assert.Equal(t, "two", saved.Message)

	// Nothing here is a change of the issue itself.
	issue, err := e.s.GetIssue(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, i.UpdateAt, issue.UpdateAt)
}

// ---- notices ----

func TestCommentNoticeEdgeRows(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "Title")
	c, second := e.comment(t, i.ID, "words"), e.comment(t, i.ID, "more")
	a, b := model.NewId(), model.NewId()
	assert.Empty(t, e.itEdgeTell(t, c.ID))
	assert.Empty(t, e.itEdgeTell(t, c.ID, c.UserID, c.UserID))
	assert.Zero(t, countRows(t, e.s, "wb_activity"), "no activity without a notice")

	want := []string{a, b}
	slices.Sort(want)
	assert.Equal(t, want, e.itEdgeTell(t, c.ID, b, c.UserID, a, b))
	assert.Equal(t, 1, countRows(t, e.s, "wb_activity"), "one activity for the whole call")
	assert.Equal(t, []string{a}, e.itEdgeTell(t, second.ID, a), "another comment is told again")

	list := e.itEdgeInbox(t, b)
	require.Len(t, list, 1)
	it := list[0]
	assert.Equal(t, []string{"issue", "comment", e.team, c.UserID, "words", "ABC-1", "Title"},
		[]string{it.Kind, it.ActivityKind, it.TeamID, it.ActorID, it.Snippet, it.IssueKey, it.IssueTitle})
	assert.Zero(t, it.ReadAt)
	assert.Equal(t, 1, surveyEdgeInt(t, e.s, `SELECT count(*) FROM wb_activity WHERE id = $1 AND issue_id = $2 AND actor_id = $3 AND team_id = $4`,
		it.ActivityID, i.ID, c.UserID, e.team))

	// One bad id refuses the call before anything is written.
	_, err := e.s.AddCommentNotices(e.ctx, second.ID, []string{b, ""})
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Len(t, e.itEdgeInbox(t, b), 1)
}

func TestCommentNoticeEdgeSnippetFollowsEdit(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "T")
	c, other := e.comment(t, i.ID, "password 1234"), e.comment(t, i.ID, "other")
	a, b := model.NewId(), model.NewId()
	e.itEdgeTell(t, c.ID, a, b)
	e.itEdgeTell(t, other.ID, a)
	cardEdgeExec(t, e.s.db, `INSERT INTO wb_inbox (id, user_id, kind, actor_id, snippet, create_at) VALUES ($1, $2, 'mention', $2, 'chat', 1)`, model.NewId(), b)
	cardEdgeExec(t, e.s.db, `UPDATE wb_inbox SET read_at = 5 WHERE user_id = $1`, a)

	for text, want := range map[string]string{
		"gone":                   "gone",
		strings.Repeat("😀", 300): strings.Repeat("😀", 300),
		strings.Repeat("é", 301): strings.Repeat("é", 300),
	} {
		_, _, _, err := e.s.PatchIssueComment(e.ctx, c.ID, text)
		require.NoError(t, err)
		for user, others := range map[string][]string{a: {"other"}, b: {"chat"}} {
			got := []string{}
			for _, it := range e.itEdgeInbox(t, user) {
				got = append(got, it.Snippet)
				if user == a {
					assert.EqualValues(t, 5, it.ReadAt, "an edit does not make an item unread")
				}
			}
			assert.ElementsMatch(t, append(others, want), got)
		}
	}

	// Deleting takes this comment's items and nothing else.
	_, err := e.s.DeleteIssueComment(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, "other", e.itEdgeInbox(t, a)[0].Snippet)
	assert.Equal(t, "chat", e.itEdgeInbox(t, b)[0].Snippet)
	assert.Equal(t, 2, countRows(t, e.s, "wb_inbox"))
}

// The notice waits for a delete or edit that is under way, and then sees it.
func TestCommentNoticeEdgeWaitsForDeleteAndEdit(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "T")
	user := model.NewId()
	c := e.comment(t, i.ID, "old words")
	tell := func() error {
		_, err := e.s.AddCommentNotices(e.ctx, c.ID, []string{user})
		return err
	}
	require.NoError(t, itEdgeWaits(t, e.s, tell, `UPDATE wb_issue_comments SET message = 'new' WHERE id = $1`, c.ID))
	assert.Equal(t, "new", e.itEdgeInbox(t, user)[0].Snippet)

	c = e.comment(t, i.ID, "x")
	assert.ErrorIs(t, itEdgeWaits(t, e.s, tell, `UPDATE wb_issue_comments SET delete_at = 1 WHERE id = $1`, c.ID), ErrNotFound)
	assert.Len(t, e.itEdgeInbox(t, user), 1)

	// Edits and deletes take their turn too.
	c = e.comment(t, i.ID, "x")
	var prev string
	require.NoError(t, itEdgeWaits(t, e.s, func() (err error) {
		_, prev, _, err = e.s.PatchIssueComment(e.ctx, c.ID, "z")
		return err
	}, `UPDATE wb_issue_comments SET message = 'y' WHERE id = $1`, c.ID))
	assert.Equal(t, "y", prev, "the text the edit really replaced")
	assert.ErrorIs(t, itEdgeWaits(t, e.s, func() error {
		_, err := e.s.DeleteIssueComment(e.ctx, c.ID)
		return err
	}, `UPDATE wb_issue_comments SET delete_at = 1 WHERE id = $1`, c.ID), ErrNotFound)
}

func TestCommentNoticeEdgeManyAtOnce(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "T")
	users := []string{model.NewId(), model.NewId(), model.NewId(), model.NewId()}
	for range 5 {
		c := e.comment(t, i.ID, "x")
		var calls []func() error
		got := make([]int, 6)
		for n := range got {
			to := slices.Clone(users)
			if n%2 == 1 {
				slices.Reverse(to)
			}
			calls = append(calls, func() error {
				items, err := e.s.AddCommentNotices(e.ctx, c.ID, to)
				got[n] = len(items)
				return err
			})
		}
		assert.Equal(t, 6, surveyEdgeWins(t, surveyEdgeAtOnce(t, calls...), ErrRetry))
		sum := 0
		for _, n := range got {
			sum += n
		}
		assert.Equal(t, len(users), sum, "each person hears of a comment once")
	}
	assert.Equal(t, 5*len(users), countRows(t, e.s, "wb_inbox"))
}
