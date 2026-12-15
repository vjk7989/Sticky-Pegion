package store

import (
	"context"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

func TestInboxMigrationTablesAndIdempotent(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	require.NoError(t, s.Migrate(ctx))
	for _, tbl := range []string{"wb_refs", "wb_activity", "wb_inbox"} {
		require.Equal(t, 0, countRows(t, s, tbl), tbl)
	}
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM pg_indexes WHERE schemaname = current_schema() AND indexname IN
		('idx_wb_refs_source','idx_wb_activity_issue','idx_wb_inbox_user_time','wb_inbox_user_post','idx_wb_inbox_unread','idx_wb_inbox_post')`).Scan(&n))
	require.Equal(t, 6, n)
}

func TestParseIssueKeys(t *testing.T) {
	cases := []struct {
		name, in string
		want     []string
	}{
		{"empty", "", nil},
		{"start and end", "TSK-1 and ABC-22", []string{"TSK-1", "ABC-22"}},
		{"punctuation", "(TSK-1), [TSK-2]; \"TSK-3\". TSK-4!", []string{"TSK-1", "TSK-2", "TSK-3", "TSK-4"}},
		{"zero number", "TSK-0 TSK-01", nil},
		{"short prefix", "T-1", nil},
		{"long prefix", "TOOLONG-1", nil},
		{"lowercase", "tsk-1", nil},
		{"glued prefix", "ATSK-1x", nil},
		{"too many digits", "TSK-1234567890123456789", nil},
		{"fenced", "a TSK-1\n```\nTSK-2\n```\nTSK-3", []string{"TSK-1", "TSK-3"}},
		{"unterminated fence", "TSK-1\n```\nTSK-2", []string{"TSK-1"}},
		{"inline", "`TSK-1` TSK-2 `x TSK-3`", []string{"TSK-2"}},
		{"dedupe order", "TSK-2 TSK-1 TSK-2 TSK-1", []string{"TSK-2", "TSK-1"}},
	}
	for _, c := range cases {
		require.Equal(t, c.want, ParseIssueKeys(c.in), c.name)
	}
}

func TestParseIssueKeysCap(t *testing.T) {
	var c strings.Builder
	for i := 1; i <= 80; i++ {
		c.WriteString("TSK-" + strconv.Itoa(i) + " ")
	}
	got := ParseIssueKeys(c.String())
	require.Len(t, got, 50)
	require.Equal(t, "TSK-1", got[0])
	require.Equal(t, "TSK-50", got[49])
}

func TestResolveIssueKeys(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	i1 := e.issue(t, "one")
	i2 := e.issue(t, "two")
	require.NoError(t, e.s.DeleteIssue(e.ctx, i2.ID))

	pd := e.project(t, "DEL")
	sd := e.statuses(t, pd)
	id := &Issue{ProjectID: pd.ID, Title: "x", StatusID: sd[0].ID, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, id))
	require.NoError(t, e.s.DeleteProject(e.ctx, pd.ID))

	other := &issueEnv{s: e.s, ctx: e.ctx, team: model.NewId()}
	op := other.project(t, "OTH")
	other.p = op
	other.sts = other.statuses(t, op)
	other.issue(t, "o")

	got, err := e.s.ResolveIssueKeys(e.ctx, e.team, []string{"TSK-1", "TSK-2", "DEL-1", "OTH-1", "TSK-99", "bad"})
	require.NoError(t, err)
	require.Equal(t, map[string]string{"TSK-1": i1.ID}, got)

	got, err = e.s.ResolveIssueKeys(e.ctx, e.team, nil)
	require.NoError(t, err)
	require.Empty(t, got)

	_, err = e.s.ResolveIssueKeys(e.ctx, "bad", []string{"TSK-1"})
	require.ErrorIs(t, err, ErrInvalid)
}

func refSources(t *testing.T, s *Store, issueID string) []string {
	t.Helper()
	rs, err := s.ListBacklinks(context.Background(), issueID)
	require.NoError(t, err)
	var out []string
	for _, r := range rs {
		out = append(out, r.SourceID)
	}
	return out
}

func TestReplaceAndDeleteRefs(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	a, b := e.issue(t, "a"), e.issue(t, "b")
	post, ch := model.NewId(), model.NewId()

	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", post, e.team, ch, []string{a.ID, b.ID, a.ID}))
	require.Equal(t, []string{post}, refSources(t, e.s, a.ID))
	require.Equal(t, []string{post}, refSources(t, e.s, b.ID))
	rs, _ := e.s.ListBacklinks(e.ctx, a.ID)
	require.Equal(t, Ref{IssueID: a.ID, SourceKind: "post", SourceID: post, TeamID: e.team, ChannelID: ch, CreateAt: rs[0].CreateAt}, rs[0])
	require.NotZero(t, rs[0].CreateAt)

	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", post, e.team, ch, []string{b.ID}))
	require.Empty(t, refSources(t, e.s, a.ID))
	require.Equal(t, []string{post}, refSources(t, e.s, b.ID))

	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", post, e.team, ch, nil))
	require.Equal(t, 0, countRows(t, e.s, "wb_refs"))

	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", post, e.team, "", []string{a.ID}))
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "issue", post, e.team, "", []string{a.ID}))
	require.NoError(t, e.s.DeleteRefsBySource(e.ctx, "post", post))
	rs, _ = e.s.ListBacklinks(e.ctx, a.ID)
	require.Len(t, rs, 0)
}

func TestDeleteRefsBySourceKeepsOthers(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	a, src := e.issue(t, "a"), e.issue(t, "src")
	p1, p2 := model.NewId(), model.NewId()
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", p1, e.team, "", []string{a.ID}))
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", p2, e.team, "", []string{a.ID}))
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "issue", src.ID, e.team, "", []string{a.ID}))
	require.NoError(t, e.s.DeleteRefsBySource(e.ctx, "post", p1))
	require.ElementsMatch(t, []string{p2, src.ID}, refSources(t, e.s, a.ID))
	require.NoError(t, e.s.DeleteRefsBySource(e.ctx, "post", model.NewId()))
}

func TestRefsInvalidInput(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	a := e.issue(t, "a")
	id := model.NewId()
	require.ErrorIs(t, e.s.ReplaceRefs(e.ctx, "comment", id, e.team, "", nil), ErrInvalid)
	require.ErrorIs(t, e.s.ReplaceRefs(e.ctx, "post", "bad", e.team, "", nil), ErrInvalid)
	require.ErrorIs(t, e.s.ReplaceRefs(e.ctx, "post", id, "bad", "", nil), ErrInvalid)
	require.ErrorIs(t, e.s.ReplaceRefs(e.ctx, "post", id, e.team, "bad", nil), ErrInvalid)
	require.ErrorIs(t, e.s.ReplaceRefs(e.ctx, "post", id, e.team, "", []string{"bad"}), ErrInvalid)
	require.ErrorIs(t, e.s.DeleteRefsBySource(e.ctx, "x", id), ErrInvalid)
	require.ErrorIs(t, e.s.DeleteRefsBySource(e.ctx, "post", "bad"), ErrInvalid)
	_, err := e.s.ListBacklinks(e.ctx, "bad")
	require.ErrorIs(t, err, ErrInvalid)
	// unknown issue ids are dropped, known ones kept
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", id, e.team, "", []string{a.ID, model.NewId()}))
	require.Equal(t, 1, countRows(t, e.s, "wb_refs"))
}

func TestListBacklinksExcludesDeletedSourceAndCaps(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	target := e.issue(t, "target")
	live, dead := e.issue(t, "live"), e.issue(t, "dead")
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "issue", live.ID, e.team, "", []string{target.ID}))
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "issue", dead.ID, e.team, "", []string{target.ID}))
	require.NoError(t, e.s.DeleteIssue(e.ctx, dead.ID))
	require.Equal(t, []string{live.ID}, refSources(t, e.s, target.ID))

	for k := 0; k < 55; k++ {
		time.Sleep(time.Millisecond)
		require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", model.NewId(), e.team, "", []string{target.ID}))
	}
	rs, err := e.s.ListBacklinks(e.ctx, target.ID)
	require.NoError(t, err)
	require.Len(t, rs, 50)
	for k := 1; k < len(rs); k++ {
		require.GreaterOrEqual(t, rs[k-1].CreateAt, rs[k].CreateAt)
	}
	require.Equal(t, "post", rs[0].SourceKind)
}
