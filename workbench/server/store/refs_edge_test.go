package store

import (
	"context"
	"errors"
	"io/fs"
	"sort"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/lib/pq"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

// ---------- helpers (prefix rf) ----------

func rfPqCode(t *testing.T, err error) string {
	t.Helper()
	require.Error(t, err)
	var pe *pq.Error
	require.True(t, errors.As(err, &pe), "want *pq.Error, got %T: %v", err, err)
	return string(pe.Code)
}

func rfInsert(t *testing.T, s *Store, issueID, kind, src string, createAt int64) {
	t.Helper()
	_, err := s.db.Exec(`INSERT INTO wb_refs (issue_id, source_kind, source_id, team_id, channel_id, create_at)
		VALUES ($1, $2, $3, $4, '', $5)`, issueID, kind, src, model.NewId(), createAt)
	require.NoError(t, err)
}

func rfIssuesOf(t *testing.T, s *Store, kind, src string) []string {
	t.Helper()
	rows, err := s.db.Query(`SELECT issue_id FROM wb_refs WHERE source_kind = $1 AND source_id = $2 ORDER BY issue_id`, kind, src)
	require.NoError(t, err)
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var id string
		require.NoError(t, rows.Scan(&id))
		out = append(out, id)
	}
	require.NoError(t, rows.Err())
	return out
}

func rfSorted(ids ...string) []string {
	out := append([]string{}, ids...)
	sort.Strings(out)
	return out
}

// ---------- ParseIssueKeys ----------

func TestParseIssueKeysEdges(t *testing.T) {
	d18 := "123456789012345678"
	cases := []struct {
		name, in string
		want     []string
	}{
		// Go's \b is ASCII-only: non-ASCII letters count as boundaries.
		{"unicode letter before", "éTSK-1", nil},
		{"unicode letter after", "TSK-1é", nil},
		{"cjk around", "見TSK-1見", nil},
		// _ is a word char for \b.
		{"underscore after", "TSK-1_x", nil},
		{"underscore before", "_TSK-1", nil},
		{"snake word", "a_TSK-1_b", nil},
		{"hyphen glued after", "TSK-1-2", []string{"TSK-1"}},
		{"url path (FINDING: matched)", "see https://x.example/browse/TSK-1 now", []string{"TSK-1"}},
		{"url query", "https://x/?q=TSK-7&r=1", []string{"TSK-7"}},
		{"markdown link text and target", "[TSK-1](https://x/TSK-2)", []string{"TSK-1", "TSK-2"}},
		{"18 digits ok", "TSK-" + d18, []string{"TSK-" + d18}},
		{"max 18 digits ok", "TSK-999999999999999999", []string{"TSK-999999999999999999"}},
		{"19 digits rejected", "TSK-" + d18 + "9", nil},
		{"leading zero", "TSK-01 TSK-001", nil},
		{"zero only", "TSK-0", nil},
		{"crlf with fence", "TSK-1\r\nTSK-2\r\n```\r\nTSK-3\r\n```\r\nTSK-4", []string{"TSK-1", "TSK-2", "TSK-4"}},
		{"fence with language tag", "a\n```go\nTSK-1\n```\nTSK-2", []string{"TSK-2"}},
		{"tilde fence", "~~~\nTSK-1\n~~~\nTSK-2", []string{"TSK-2"}},
		{"indented code block (FINDING: not skipped)", "para\n\n    TSK-1\n\nTSK-2", []string{"TSK-1", "TSK-2"}},
		{"unterminated inline backtick", "`TSK-1 and TSK-2", []string{"TSK-1", "TSK-2"}},
		{"inline backtick across newline not code", "`TSK-1\nTSK-2`", []string{"TSK-1", "TSK-2"}},
		{"nested double backticks", "``a `TSK-1` b`` TSK-2", []string{"TSK-2"}},
		{"triple backticks inline one line", "x ```TSK-1``` TSK-2", []string{"TSK-2"}},
		{"mid-line triple backtick is not a fence", "use ``` for code, see TSK-1", []string{"TSK-1"}},
		{"only whitespace", " \n\t\r\n ", nil},
		{"only backticks", "``````", nil},
		{"two prefixes adjacent", "TSK-1ABC-2", nil},
		{"slash separated", "TSK-1/ABC-2", []string{"TSK-1", "ABC-2"}},
		{"five letter prefix", "ABCDE-5", []string{"ABCDE-5"}},
		{"six letters glued not partial", "XABCDE-5", nil},
	}
	for _, c := range cases {
		require.Equal(t, c.want, ParseIssueKeys(c.in), c.name)
	}
}

func TestParseIssueKeysCap51DistinctInOrder(t *testing.T) {
	var b strings.Builder
	var want []string
	for i := 51; i >= 1; i-- { // descending, to prove first-seen order, not sorted
		k := "AB-" + strconv.Itoa(i)
		b.WriteString(k + " " + k + " ") // dupes must not count toward the cap
		if len(want) < 50 {
			want = append(want, k)
		}
	}
	got := ParseIssueKeys(b.String())
	require.Equal(t, want, got)
	require.NotContains(t, got, "AB-1")
}

func TestParseIssueKeysExactly50(t *testing.T) {
	var b strings.Builder
	for i := 1; i <= 50; i++ {
		b.WriteString("AB-" + strconv.Itoa(i) + "\n")
	}
	got := ParseIssueKeys(b.String())
	require.Len(t, got, 50)
	require.Equal(t, "AB-50", got[49])
}

func TestParseIssueKeysLargeTextFast(t *testing.T) {
	var b strings.Builder
	for b.Len() < 1<<20 {
		b.WriteString("lorem ipsum `code` TSK-1 dolor ``` sit\n")
	}
	text := b.String()
	start := time.Now()
	_ = ParseIssueKeys(text)
	require.Less(t, time.Since(start), budget(time.Second), "1 MB mixed text")

	many := strings.Repeat("TSK-1 ", (1<<20)/6)
	start = time.Now()
	require.Equal(t, []string{"TSK-1"}, ParseIssueKeys(many))
	require.Less(t, time.Since(start), budget(time.Second), "1 MB of one key")

	ticks := strings.Repeat("`", 1<<20)
	start = time.Now()
	require.Nil(t, ParseIssueKeys(ticks))
	require.Less(t, time.Since(start), budget(time.Second), "1 MB of backticks")
}

// ---------- ResolveIssueKeys ----------

func TestResolveIssueKeysSameIdentifierTwoTeams(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	a := e.issue(t, "a")
	other := &issueEnv{s: e.s, ctx: e.ctx, team: model.NewId()}
	other.p = other.project(t, "TSK")
	other.sts = other.statuses(t, other.p)
	b := other.issue(t, "b")

	got, err := e.s.ResolveIssueKeys(e.ctx, e.team, []string{"TSK-1"})
	require.NoError(t, err)
	require.Equal(t, map[string]string{"TSK-1": a.ID}, got)
	got, err = e.s.ResolveIssueKeys(e.ctx, other.team, []string{"TSK-1"})
	require.NoError(t, err)
	require.Equal(t, map[string]string{"TSK-1": b.ID}, got)
}

func TestResolveIssueKeysRecreatedProjectResolvesLiveOnly(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	e.issue(t, "old")
	require.NoError(t, e.s.DeleteProject(e.ctx, e.p.ID))
	e.p = e.project(t, "TSK")
	e.sts = e.statuses(t, e.p)
	fresh := e.issue(t, "new")
	got, err := e.s.ResolveIssueKeys(e.ctx, e.team, []string{"TSK-1"})
	require.NoError(t, err)
	require.Equal(t, map[string]string{"TSK-1": fresh.ID}, got)
}

func TestResolveIssueKeysMalformedAndHostile(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	a := e.issue(t, "a")
	keys := []string{
		"TSK-1234567890123456789", // 19 digits: beyond regex
		"TSK-999999999999999999",  // 18 digits: valid, but no such issue
		"TSK-01", "tsk-1", " TSK-1", "TSK-1 ", "TSK-1\n", "TSK-1\x00",
		"TSK-1'; DROP TABLE wb_refs;--", "TSK-1 OR 1=1", "' OR '1'='1",
		"TSK-1,TSK-2", "{TSK-1}", "", "-1", "TSK-", "TSK--1", "TSK-1)",
	}
	got, err := e.s.ResolveIssueKeys(e.ctx, e.team, keys)
	require.NoError(t, err)
	require.Empty(t, got)
	require.NotNil(t, got)
	require.Equal(t, 0, countRows(t, e.s, "wb_refs"), "wb_refs must still exist")

	got, err = e.s.ResolveIssueKeys(e.ctx, e.team, append(keys, "TSK-1"))
	require.NoError(t, err)
	require.Equal(t, map[string]string{"TSK-1": a.ID}, got)
}

func TestResolveIssueKeysDuplicatesAndEmpty(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	a := e.issue(t, "a")
	got, err := e.s.ResolveIssueKeys(e.ctx, e.team, []string{"TSK-1", "TSK-1", "TSK-1"})
	require.NoError(t, err)
	require.Equal(t, map[string]string{"TSK-1": a.ID}, got)

	got, err = e.s.ResolveIssueKeys(e.ctx, e.team, []string{})
	require.NoError(t, err)
	require.NotNil(t, got)
	require.Empty(t, got)

	for _, team := range []string{"", strings.Repeat("a", 27), "a" + strings.Repeat("-", 25)} {
		_, err = e.s.ResolveIssueKeys(e.ctx, team, []string{"TSK-1"})
		require.ErrorIs(t, err, ErrInvalid, "team %q", team)
	}
}

func TestResolveIssueKeys1000Keys(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	want := map[string]string{}
	for i := 1; i <= 3; i++ {
		want["TSK-"+strconv.Itoa(i)] = e.issue(t, "x").ID
	}
	keys := make([]string, 0, 1000)
	for i := 1; i <= 1000; i++ {
		keys = append(keys, "TSK-"+strconv.Itoa(i))
	}
	got, err := e.s.ResolveIssueKeys(e.ctx, e.team, keys)
	require.NoError(t, err)
	require.Equal(t, want, got)
}

func TestResolveIssueKeysCanceledContext(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	e.issue(t, "a")
	ctx, cancel := context.WithCancel(e.ctx)
	cancel()
	_, err := e.s.ResolveIssueKeys(ctx, e.team, []string{"TSK-1"})
	require.Error(t, err)
}

// ---------- ReplaceRefs ----------

func TestReplaceRefsSameIssueTwiceOneRow(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	a := e.issue(t, "a")
	src := model.NewId()
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", src, e.team, "", []string{a.ID, a.ID}))
	require.Equal(t, []string{a.ID}, rfIssuesOf(t, e.s, "post", src))
	require.Equal(t, 1, countRows(t, e.s, "wb_refs"))
}

func TestReplaceRefsSwapOverlappingSet(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	a, b, c := e.issue(t, "a"), e.issue(t, "b"), e.issue(t, "c")
	src, other := model.NewId(), model.NewId()
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", other, e.team, "", []string{a.ID}))
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", src, e.team, "", []string{a.ID, b.ID}))
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", src, e.team, "", []string{b.ID, c.ID}))
	require.Equal(t, rfSorted(b.ID, c.ID), rfIssuesOf(t, e.s, "post", src))
	require.Equal(t, []string{a.ID}, rfIssuesOf(t, e.s, "post", other), "other source untouched")

	// same source id under the other kind is a distinct source
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "issue", src, e.team, "", []string{a.ID}))
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", src, e.team, "", []string{}))
	require.Empty(t, rfIssuesOf(t, e.s, "post", src))
	require.Equal(t, []string{a.ID}, rfIssuesOf(t, e.s, "issue", src))
}

func TestReplaceRefsFailureKeepsPreviousSet(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	a, b := e.issue(t, "a"), e.issue(t, "b")
	src := model.NewId()
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", src, e.team, "", []string{a.ID}))

	// an unknown issue id is dropped (not an FK error): the set is replaced by the known ids
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", src, e.team, "", []string{b.ID, model.NewId()}))
	require.Equal(t, []string{b.ID}, rfIssuesOf(t, e.s, "post", src))
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", src, e.team, "", []string{a.ID}))

	// validation errors fire before any write
	require.ErrorIs(t, e.s.ReplaceRefs(e.ctx, "post", src, e.team, "", []string{b.ID, "bad"}), ErrInvalid)
	require.Equal(t, []string{a.ID}, rfIssuesOf(t, e.s, "post", src))

	ctx, cancel := context.WithCancel(e.ctx)
	cancel()
	require.Error(t, e.s.ReplaceRefs(ctx, "post", src, e.team, "", []string{b.ID}))
	require.Equal(t, []string{a.ID}, rfIssuesOf(t, e.s, "post", src))
}

func TestReplaceRefsInputValidation(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	a := e.issue(t, "a")
	id := model.NewId()
	for _, kind := range []string{"", "POST", "Issue", "post ", "comment"} {
		require.ErrorIs(t, e.s.ReplaceRefs(e.ctx, kind, id, e.team, "", nil), ErrInvalid, "kind %q", kind)
		require.ErrorIs(t, e.s.DeleteRefsBySource(e.ctx, kind, id), ErrInvalid, "kind %q", kind)
	}
	for _, ch := range []string{"bad", strings.Repeat("a", 27), "a" + strings.Repeat("-", 25), " "} {
		require.ErrorIs(t, e.s.ReplaceRefs(e.ctx, "post", id, e.team, ch, []string{a.ID}), ErrInvalid, "channel %q", ch)
	}
	require.ErrorIs(t, e.s.ReplaceRefs(e.ctx, "post", "", e.team, "", nil), ErrInvalid)
	require.ErrorIs(t, e.s.ReplaceRefs(e.ctx, "post", id, "", "", nil), ErrInvalid)
	require.ErrorIs(t, e.s.ReplaceRefs(e.ctx, "post", id, e.team, "", []string{""}), ErrInvalid)
	_, err := e.s.ListBacklinks(e.ctx, "")
	require.ErrorIs(t, err, ErrInvalid)
	require.Equal(t, 0, countRows(t, e.s, "wb_refs"))
}

// FINDING (assert current behaviour): team_id is not checked against the
// issue's team, so a ref can carry a team the issue does not belong to.
func TestReplaceRefsDropsOtherTeamIssues(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	a := e.issue(t, "a")
	foreign := model.NewId()
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", model.NewId(), foreign, model.NewId(), []string{a.ID}))
	require.Equal(t, 0, countRows(t, e.s, "wb_refs"))
	rs, err := e.s.ListBacklinks(e.ctx, a.ID)
	require.NoError(t, err)
	require.Empty(t, rs)
}

// FINDING (assert current behaviour): a ref to a soft-deleted target issue is
// accepted (FK only), and its backlinks are still listed.
func TestRefsToDeletedTargetStillAcceptedAndListed(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	target := e.issue(t, "t")
	p1, p2 := model.NewId(), model.NewId()
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", p1, e.team, "", []string{target.ID}))
	require.NoError(t, e.s.DeleteIssue(e.ctx, target.ID))
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", p2, e.team, "", []string{target.ID}))
	require.ElementsMatch(t, []string{p1, p2}, refSources(t, e.s, target.ID))
}

// Two concurrent ReplaceRefs on the same source must leave exactly one of the
// two input sets. This reproduces the interleaving deterministically: a raw tx
// runs ReplaceRefs's exact statements for set {a} and holds them uncommitted
// while ReplaceRefs(.., {b}) runs and commits; then the raw tx commits.
func TestReplaceRefsConcurrentSameSourceLastWriterWins(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	a, b := e.issue(t, "a"), e.issue(t, "b")
	src := model.NewId()

	tx, err := e.s.db.BeginTx(e.ctx, nil)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	_, err = tx.Exec(`SELECT pg_advisory_xact_lock(hashtext('post' || ':' || $1::text))`, src)
	require.NoError(t, err)
	_, err = tx.Exec(`DELETE FROM wb_refs WHERE source_kind = 'post' AND source_id = $1`, src)
	require.NoError(t, err)
	_, err = tx.Exec(`INSERT INTO wb_refs (issue_id, source_kind, source_id, team_id, channel_id, create_at)
		VALUES ($1, 'post', $2, $3, '', $4) ON CONFLICT DO NOTHING`, a.ID, src, e.team, model.GetMillis())
	require.NoError(t, err)

	done := make(chan error, 1)
	go func() { done <- e.s.ReplaceRefs(e.ctx, "post", src, e.team, "", []string{b.ID}) }()
	select {
	case err = <-done:
		require.NoError(t, err)
	case <-time.After(3 * time.Second):
		// ReplaceRefs blocked behind the raw tx (would mean it serialises).
		require.NoError(t, tx.Commit())
		require.NoError(t, <-done)
		require.Equal(t, []string{b.ID}, rfIssuesOf(t, e.s, "post", src))
		return
	}
	require.NoError(t, tx.Commit())

	got := rfIssuesOf(t, e.s, "post", src)
	require.Contains(t, [][]string{{a.ID}, {b.ID}}, got,
		"final set must equal one input; got the union => concurrent ReplaceRefs lose the replace semantics")
}

// Real goroutines: overlapping sets must never surface a PK error.
func TestReplaceRefsConcurrentNoPKError(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	a, b, c := e.issue(t, "a"), e.issue(t, "b"), e.issue(t, "c")
	src := model.NewId()
	sets := [][]string{{a.ID, b.ID}, {b.ID, c.ID}}
	for round := 0; round < 15; round++ {
		var wg sync.WaitGroup
		errs := make([]error, 2)
		for g := 0; g < 2; g++ {
			wg.Add(1)
			go func(g int) {
				defer wg.Done()
				errs[g] = e.s.ReplaceRefs(e.ctx, "post", src, e.team, "", sets[g])
			}(g)
		}
		wg.Wait()
		require.NoError(t, errs[0], "round %d", round)
		require.NoError(t, errs[1], "round %d", round)
	}
	got := rfIssuesOf(t, e.s, "post", src)
	require.NotEmpty(t, got)
	require.Subset(t, rfSorted(a.ID, b.ID, c.ID), got)
}

func TestDeleteRefsBySourceOnlyThatKind(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	a := e.issue(t, "a")
	src := model.NewId()
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", src, e.team, "", []string{a.ID}))
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "issue", src, e.team, "", []string{a.ID}))
	require.NoError(t, e.s.DeleteRefsBySource(e.ctx, "issue", src))
	require.Equal(t, []string{a.ID}, rfIssuesOf(t, e.s, "post", src))
	require.Empty(t, rfIssuesOf(t, e.s, "issue", src))
	require.NoError(t, e.s.DeleteRefsBySource(e.ctx, "issue", src), "idempotent")
}

// ---------- ListBacklinks ----------

func TestListBacklinksTiesOrderedBySourceIDDesc(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	target := e.issue(t, "t")
	srcs := []string{model.NewId(), model.NewId(), model.NewId()}
	for _, s := range srcs {
		rfInsert(t, e.s, target.ID, "post", s, 1000)
	}
	newest := model.NewId()
	rfInsert(t, e.s, target.ID, "post", newest, 2000)
	want := rfSorted(srcs...)
	for i, j := 0, len(want)-1; i < j; i, j = i+1, j-1 {
		want[i], want[j] = want[j], want[i]
	}
	require.Equal(t, append([]string{newest}, want...), refSources(t, e.s, target.ID))
}

func TestListBacklinksExactly50And51(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	target := e.issue(t, "t")
	for k := 1; k <= 50; k++ {
		rfInsert(t, e.s, target.ID, "post", model.NewId(), int64(k))
	}
	rs, err := e.s.ListBacklinks(e.ctx, target.ID)
	require.NoError(t, err)
	require.Len(t, rs, 50)
	require.Equal(t, int64(50), rs[0].CreateAt)
	require.Equal(t, int64(1), rs[49].CreateAt)

	rfInsert(t, e.s, target.ID, "post", model.NewId(), 51)
	rs, err = e.s.ListBacklinks(e.ctx, target.ID)
	require.NoError(t, err)
	require.Len(t, rs, 50)
	require.Equal(t, int64(51), rs[0].CreateAt)
	require.Equal(t, int64(2), rs[49].CreateAt, "oldest dropped")
}

func TestListBacklinksDeletedSourceFilteredBeforeLimit(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	target, dead := e.issue(t, "t"), e.issue(t, "dead")
	for k := 1; k <= 50; k++ {
		rfInsert(t, e.s, target.ID, "post", model.NewId(), int64(k))
	}
	rfInsert(t, e.s, target.ID, "issue", dead.ID, 9999)
	require.NoError(t, e.s.DeleteIssue(e.ctx, dead.ID))
	rs, err := e.s.ListBacklinks(e.ctx, target.ID)
	require.NoError(t, err)
	require.Len(t, rs, 50)
	for _, r := range rs {
		require.Equal(t, "post", r.SourceKind)
	}
}

func TestListBacklinksSourceKindsJoin(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	target, dead := e.issue(t, "t"), e.issue(t, "dead")
	require.NoError(t, e.s.DeleteIssue(e.ctx, dead.ID))
	// a post whose id collides with a deleted issue id is still a live post
	rfInsert(t, e.s, target.ID, "post", dead.ID, 10)
	// FINDING (assert current behaviour): an issue-kind source that does not
	// exist in wb_issues is hidden (LEFT JOIN gives NULL delete_at).
	ghost := model.NewId()
	rfInsert(t, e.s, target.ID, "issue", ghost, 20)
	require.Equal(t, []string{dead.ID}, refSources(t, e.s, target.ID))
}

func TestListBacklinksUnknownIssueEmptyNotNil(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	rs, err := e.s.ListBacklinks(e.ctx, model.NewId())
	require.NoError(t, err)
	require.NotNil(t, rs)
	require.Empty(t, rs)
}

// ---------- migration 000002 ----------

func TestMigration000002OnExistingDataDB(t *testing.T) {
	s := &Store{db: newTestDB(t)}
	ctx := context.Background()
	sub, err := fs.Sub(migrationFiles, "migrations")
	require.NoError(t, err)
	body, err := fs.ReadFile(sub, "000001_tracker.up.sql")
	require.NoError(t, err)
	require.NoError(t, migrate(ctx, s.db, fstest.MapFS{"000001_tracker.up.sql": &fstest.MapFile{Data: body}}))
	require.Equal(t, []int64{1}, versions(t, s))

	team := model.NewId()
	p := newProject(team, "TSK")
	require.NoError(t, s.CreateProject(ctx, p))
	sts, err := s.ListStatuses(ctx, p.ID)
	require.NoError(t, err)
	i := &Issue{ProjectID: p.ID, Title: "pre", StatusID: sts[0].ID, CreatedBy: model.NewId()}
	i.ID, i.Number, i.CreateAt, i.UpdateAt = model.NewId(), 1, 1, 1 // CreateIssue needs the v3 columns; insert with the v1 ones
	_, err = s.db.ExecContext(ctx, `INSERT INTO wb_issues (id, project_id, number, title, description, status_id, priority, assignee_id, parent_id, sort_order, created_by, create_at, update_at, delete_at) VALUES ($1,$2,1,$3,'',$4,0,'','',0,$5,1,1,0)`, i.ID, p.ID, i.Title, sts[0].ID, i.CreatedBy)
	require.NoError(t, err)

	require.NoError(t, s.Migrate(ctx))
	require.Equal(t, []int64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20}, versions(t, s))
	got, err := s.GetIssue(ctx, i.ID)
	require.NoError(t, err)
	require.Equal(t, "pre", got.Title)

	src := model.NewId()
	require.NoError(t, s.ReplaceRefs(ctx, "post", src, team, "", []string{i.ID}))
	rs, err := s.ListBacklinks(ctx, i.ID)
	require.NoError(t, err)
	require.Len(t, rs, 1)
	require.NoError(t, s.Migrate(ctx), "re-run is a no-op")
	require.Equal(t, []int64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20}, versions(t, s))
}

// Issues are only ever soft-deleted by the store; the FK makes a hard delete
// of a referenced issue fail at the SQL level.
func TestMigration000002FKBlocksHardDelete(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	a := e.issue(t, "a")
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", model.NewId(), e.team, "", []string{a.ID}))
	_, err := e.s.db.Exec(`DELETE FROM wb_issues WHERE id = $1`, a.ID)
	require.Equal(t, "23503", rfPqCode(t, err))
}

func TestMigration000002Constraints(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	a := e.issue(t, "a")
	src := model.NewId()

	for _, kind := range []string{"comment", "POST", ""} {
		_, err := e.s.db.Exec(`INSERT INTO wb_refs (issue_id, source_kind, source_id, team_id, create_at) VALUES ($1, $2, $3, $4, 1)`,
			a.ID, kind, src, e.team)
		require.Equal(t, "23514", rfPqCode(t, err), "refs kind %q", kind)
	}
	_, err := e.s.db.Exec(`INSERT INTO wb_refs (issue_id, source_kind, source_id, team_id, create_at) VALUES ($1, 'post', $2, $3, 1)`, a.ID, src, e.team)
	require.NoError(t, err)
	var ch string
	require.NoError(t, e.s.db.QueryRow(`SELECT channel_id FROM wb_refs WHERE source_id = $1`, src).Scan(&ch))
	require.Equal(t, "", ch, "channel_id defaults to empty")
	_, err = e.s.db.Exec(`INSERT INTO wb_refs (issue_id, source_kind, source_id, team_id, create_at) VALUES ($1, 'post', $2, $3, 2)`, a.ID, src, e.team)
	require.Equal(t, "23505", rfPqCode(t, err), "PK (issue_id, source_kind, source_id)")

	_, err = e.s.db.Exec(`INSERT INTO wb_activity (id, issue_id, team_id, actor_id, kind, create_at) VALUES ($1, $2, $3, $4, 'commented', 1)`,
		model.NewId(), a.ID, e.team, model.NewId())
	require.Equal(t, "23514", rfPqCode(t, err), "activity kind")
	_, err = e.s.db.Exec(`INSERT INTO wb_activity (id, issue_id, team_id, actor_id, kind, create_at) VALUES ($1, $2, $3, $4, 'created', 1)`,
		model.NewId(), model.NewId(), e.team, model.NewId())
	require.Equal(t, "23503", rfPqCode(t, err), "activity FK")

	user := model.NewId()
	ins := `INSERT INTO wb_inbox (id, user_id, kind, post_id, actor_id, create_at) VALUES ($1, $2, $3, $4, $5, 1)`
	_, err = e.s.db.Exec(ins, model.NewId(), user, "like", "", model.NewId())
	require.Equal(t, "23514", rfPqCode(t, err), "inbox kind")
	_, err = e.s.db.Exec(ins, model.NewId(), user, "issue", "", model.NewId())
	require.NoError(t, err)
	_, err = e.s.db.Exec(ins, model.NewId(), user, "issue", "", model.NewId())
	require.NoError(t, err, "empty post_id is outside the partial unique index")
	post := model.NewId()
	_, err = e.s.db.Exec(ins, model.NewId(), user, "mention", post, model.NewId())
	require.NoError(t, err)
	_, err = e.s.db.Exec(ins, model.NewId(), user, "reply", post, model.NewId())
	require.Equal(t, "23505", rfPqCode(t, err), "one inbox row per (user, post)")
	_, err = e.s.db.Exec(ins, model.NewId(), model.NewId(), "mention", post, model.NewId())
	require.NoError(t, err, "other user, same post")
}
