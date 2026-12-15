package store

import (
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

// ieSeq reads a project's seq counter directly.
func ieSeq(t *testing.T, e *issueEnv, projectID string) int64 {
	t.Helper()
	var n int64
	require.NoError(t, e.s.db.QueryRow(`SELECT seq FROM wb_projects WHERE id = $1`, projectID).Scan(&n))
	return n
}

// ieRaw reads an issue row ignoring delete_at.
func ieRaw(t *testing.T, e *issueEnv, id string) *Issue {
	t.Helper()
	i, err := scanIssue(e.s.db.QueryRow(`SELECT `+issueCols+` FROM wb_issues i WHERE i.id = $1`, id))
	require.NoError(t, err)
	return i
}

func ieNew(e *issueEnv, p *Project, sts []*Status, title string) *Issue {
	return &Issue{ProjectID: p.ID, Title: title, StatusID: sts[0].ID, CreatedBy: model.NewId()}
}

func ieStr(s string) *string { return &s }

func TestIssueEdgeNumbersIndependentPerProject(t *testing.T) {
	e := newIssueEnv(t, "AAA")
	p2 := e.project(t, "BBB")
	sts2 := e.statuses(t, p2)
	for k := int64(1); k <= 3; k++ {
		a := ieNew(e, e.p, e.sts, "a")
		require.NoError(t, e.s.CreateIssue(e.ctx, a))
		require.Equal(t, k, a.Number)
		b := ieNew(e, p2, sts2, "b")
		require.NoError(t, e.s.CreateIssue(e.ctx, b))
		require.Equal(t, k, b.Number)
	}
	require.Equal(t, int64(3), ieSeq(t, e, e.p.ID))
	require.Equal(t, int64(3), ieSeq(t, e, p2.ID))
}

func TestIssueEdgeConcurrentAcrossTwoProjects(t *testing.T) {
	e := newIssueEnv(t, "AAA")
	p2 := e.project(t, "BBB")
	sts2 := e.statuses(t, p2)
	const n = 15
	type res struct {
		proj string
		num  int64
		err  error
	}
	out := make([]res, 2*n)
	var wg sync.WaitGroup
	for k := 0; k < 2*n; k++ {
		wg.Add(1)
		go func(k int) {
			defer wg.Done()
			var i *Issue
			if k%2 == 0 {
				i = ieNew(e, e.p, e.sts, "a")
			} else {
				i = ieNew(e, p2, sts2, "b")
			}
			err := e.s.CreateIssue(e.ctx, i)
			out[k] = res{i.ProjectID, i.Number, err}
		}(k)
	}
	wg.Wait()
	seen := map[string]map[int64]bool{e.p.ID: {}, p2.ID: {}}
	for _, r := range out {
		require.NoError(t, r.err)
		require.False(t, seen[r.proj][r.num], "duplicate number %d", r.num)
		seen[r.proj][r.num] = true
	}
	for _, pid := range []string{e.p.ID, p2.ID} {
		for k := int64(1); k <= n; k++ {
			require.True(t, seen[pid][k], "project %s missing number %d", pid, k)
		}
		require.Equal(t, int64(n), ieSeq(t, e, pid))
	}
}

func TestIssueEdgeFailedValidationBurnsNoNumber(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	other := e.project(t, "XYZ")
	otherSts := e.statuses(t, other)
	first := e.issue(t, "first")
	require.Equal(t, int64(1), first.Number)

	bad := []*Issue{
		{ProjectID: e.p.ID, Title: "  ", StatusID: e.sts[0].ID, CreatedBy: model.NewId()},
		{ProjectID: e.p.ID, Title: "t", StatusID: e.sts[0].ID, CreatedBy: model.NewId(), Priority: 5},
		{ProjectID: e.p.ID, Title: "t", StatusID: e.sts[0].ID, CreatedBy: model.NewId(), Priority: -1},
		{ProjectID: e.p.ID, Title: "t", StatusID: otherSts[0].ID, CreatedBy: model.NewId()},                       // status of another project (checked inside tx)
		{ProjectID: e.p.ID, Title: "t", StatusID: model.NewId(), CreatedBy: model.NewId()},                        // unknown status (inside tx)
		{ProjectID: e.p.ID, Title: "t", StatusID: e.sts[0].ID, CreatedBy: model.NewId(), ParentID: model.NewId()}, // unknown parent (inside tx)
		{ProjectID: e.p.ID, Title: "t", StatusID: e.sts[0].ID, CreatedBy: model.NewId(), AssigneeID: "nope"},
	}
	for k, i := range bad {
		require.ErrorIs(t, e.s.CreateIssue(e.ctx, i), ErrInvalid, "case %d", k)
	}
	require.Equal(t, int64(1), ieSeq(t, e, e.p.ID))
	next := e.issue(t, "next")
	require.Equal(t, int64(2), next.Number)
}

func TestIssueEdgeCreateInDeletedProject(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	e.issue(t, "one")
	require.NoError(t, e.s.DeleteProject(e.ctx, e.p.ID))
	err := e.s.CreateIssue(e.ctx, ieNew(e, e.p, e.sts, "two"))
	require.ErrorIs(t, err, ErrNotFound)
	require.Equal(t, int64(1), ieSeq(t, e, e.p.ID))
	require.Equal(t, 1, countRows(t, e.s, "wb_issues"))
}

func TestIssueEdgeCreateUnknownOrMalformedProject(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	for _, pid := range []string{"", "x", model.NewId()} {
		i := ieNew(e, e.p, e.sts, "t")
		i.ProjectID = pid
		require.ErrorIs(t, e.s.CreateIssue(e.ctx, i), ErrNotFound, "project %q", pid)
	}
}

func TestIssueEdgeTitleMultibyteBoundary(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	t256 := strings.Repeat("é", 128) + strings.Repeat("日", 127) + "🙂" // 256 runes, >256 bytes
	require.Equal(t, 256, len([]rune(t256)))
	require.Greater(t, len(t256), 256)
	i := ieNew(e, e.p, e.sts, t256)
	require.NoError(t, e.s.CreateIssue(e.ctx, i))
	got, err := e.s.GetIssue(e.ctx, i.ID)
	require.NoError(t, err)
	require.Equal(t, t256, got.Title)

	t257 := t256 + "x"
	require.ErrorIs(t, e.s.CreateIssue(e.ctx, ieNew(e, e.p, e.sts, t257)), ErrInvalid)

	// Surrounding whitespace is trimmed before the length check.
	padded := ieNew(e, e.p, e.sts, "  \t"+t256+"\n ")
	require.NoError(t, e.s.CreateIssue(e.ctx, padded))
	require.Equal(t, t256, padded.Title)

	// Same boundary via patch.
	_, err = e.s.PatchIssue(e.ctx, i.ID, IssuePatch{Title: &t257})
	require.ErrorIs(t, err, ErrInvalid)
	one := "a"
	p, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{Title: &one})
	require.NoError(t, err)
	require.Equal(t, "a", p.Title)
}

func TestIssueEdgeTitleWhitespaceOnly(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	for _, title := range []string{"", " ", "\t\n", "  "} {
		require.ErrorIs(t, e.s.CreateIssue(e.ctx, ieNew(e, e.p, e.sts, title)), ErrInvalid, "%q", title)
	}
	i := e.issue(t, "ok")
	ws := "   "
	_, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{Title: &ws})
	require.ErrorIs(t, err, ErrInvalid)
	require.Equal(t, "ok", ieRaw(t, e, i.ID).Title)
}

func TestIssueEdgePriorityBoundaries(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	for _, p := range []int{0, 4} {
		i := ieNew(e, e.p, e.sts, "t")
		i.Priority = p
		require.NoError(t, e.s.CreateIssue(e.ctx, i))
	}
	i := e.issue(t, "t")
	for _, p := range []int{-1, 5} {
		p := p
		_, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{Priority: &p})
		require.ErrorIs(t, err, ErrInvalid)
	}
	four := 4
	got, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{Priority: &four})
	require.NoError(t, err)
	require.Equal(t, 4, got.Priority)
}

func TestIssueEdgePatchAllNilIsNoOp(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "t")
	before := ieRaw(t, e, i.ID)
	time.Sleep(3 * time.Millisecond)
	got, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{})
	require.NoError(t, err)
	after := ieRaw(t, e, i.ID)
	// Content unchanged.
	require.Equal(t, before.Title, after.Title)
	require.Equal(t, before.StatusID, after.StatusID)
	require.Equal(t, before.Priority, after.Priority)
	require.Equal(t, before.ParentID, after.ParentID)
	require.Equal(t, before.AssigneeID, after.AssigneeID)
	require.Equal(t, before.SortOrder, after.SortOrder)
	require.Equal(t, before.Number, after.Number)
	// An empty patch is a true no-op: update_at is not bumped.
	require.Equal(t, before.UpdateAt, after.UpdateAt)
	require.Equal(t, before.UpdateAt, got.UpdateAt)
}

func TestIssueEdgePatchStatusOfOtherProject(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	other := e.project(t, "XYZ")
	otherSts := e.statuses(t, other)
	i := e.issue(t, "t")
	before := ieRaw(t, e, i.ID)
	for _, sid := range []string{otherSts[1].ID, model.NewId(), "", "bad"} {
		sid := sid
		_, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{StatusID: &sid})
		require.ErrorIs(t, err, ErrInvalid, "status %q", sid)
	}
	require.Equal(t, before, ieRaw(t, e, i.ID))
}

func TestIssueEdgePatchFailureLeavesRowUnchanged(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "orig")
	before := ieRaw(t, e, i.ID)
	// Valid title and priority in the same patch as an invalid parent: nothing applies.
	title := "changed"
	prio := 3
	bad := model.NewId()
	_, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{Title: &title, Priority: &prio, ParentID: &bad})
	require.ErrorIs(t, err, ErrInvalid)
	require.Equal(t, before, ieRaw(t, e, i.ID))
}

func TestIssueEdgePatchParentToDescendantCycle(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	a := e.issue(t, "A")
	b := e.issue(t, "B")
	c := e.issue(t, "C")
	_, err := e.s.PatchIssue(e.ctx, b.ID, IssuePatch{ParentID: &a.ID})
	require.NoError(t, err)
	_, err = e.s.PatchIssue(e.ctx, c.ID, IssuePatch{ParentID: &b.ID})
	require.NoError(t, err)
	// A -> B -> C; setting A.parent = C or B closes a cycle.
	for _, pid := range []string{c.ID, b.ID, a.ID} {
		pid := pid
		_, err = e.s.PatchIssue(e.ctx, a.ID, IssuePatch{ParentID: &pid})
		require.ErrorIs(t, err, ErrInvalid, "parent %s", pid)
	}
	require.Equal(t, "", ieRaw(t, e, a.ID).ParentID)
}

func TestIssueEdgeDeepChainAllowed(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	prev := e.issue(t, "root")
	root := prev
	for k := 0; k < 50; k++ {
		i := ieNew(e, e.p, e.sts, "n")
		i.ParentID = prev.ID
		require.NoError(t, e.s.CreateIssue(e.ctx, i))
		prev = i
	}
	// Re-parenting the leaf onto root is not a cycle.
	_, err := e.s.PatchIssue(e.ctx, prev.ID, IssuePatch{ParentID: &root.ID})
	require.NoError(t, err)
	// Making root a child of a deep descendant is.
	desc := ieRaw(t, e, prev.ID).ParentID
	_, err = e.s.PatchIssue(e.ctx, root.ID, IssuePatch{ParentID: &desc})
	require.ErrorIs(t, err, ErrInvalid)
}

func TestIssueEdgeParentRules(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	other := e.project(t, "XYZ")
	otherSts := e.statuses(t, other)
	foreign := ieNew(e, other, otherSts, "f")
	require.NoError(t, e.s.CreateIssue(e.ctx, foreign))
	dead := e.issue(t, "dead")
	require.NoError(t, e.s.DeleteIssue(e.ctx, dead.ID))

	for _, pid := range []string{foreign.ID, dead.ID, "short"} {
		i := ieNew(e, e.p, e.sts, "c")
		i.ParentID = pid
		require.ErrorIs(t, e.s.CreateIssue(e.ctx, i), ErrInvalid, "parent %q", pid)
	}
	x := e.issue(t, "x")
	_, err := e.s.PatchIssue(e.ctx, x.ID, IssuePatch{ParentID: &x.ID})
	require.ErrorIs(t, err, ErrInvalid)
	// Clearing the parent with "" works.
	p := e.issue(t, "p")
	_, err = e.s.PatchIssue(e.ctx, x.ID, IssuePatch{ParentID: &p.ID})
	require.NoError(t, err)
	got, err := e.s.PatchIssue(e.ctx, x.ID, IssuePatch{ParentID: ieStr("")})
	require.NoError(t, err)
	require.Equal(t, "", got.ParentID)
}

func TestIssueEdgeAssignee(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := ieNew(e, e.p, e.sts, "t")
	i.AssigneeID = model.NewId()
	require.NoError(t, e.s.CreateIssue(e.ctx, i))
	for _, a := range []string{"x", strings.Repeat("a", 27), " " + model.NewId()} {
		a := a
		_, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{AssigneeID: &a})
		require.ErrorIs(t, err, ErrInvalid, "assignee %q", a)
	}
	got, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{AssigneeID: ieStr("")})
	require.NoError(t, err)
	require.Equal(t, "", got.AssigneeID)
}

func TestIssueEdgePatchAndDeleteOnDeletedIssue(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "t")
	require.NoError(t, e.s.DeleteIssue(e.ctx, i.ID))
	raw := ieRaw(t, e, i.ID)
	require.NotZero(t, raw.DeleteAt)
	title := "new"
	_, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{Title: &title})
	require.ErrorIs(t, err, ErrNotFound)
	require.ErrorIs(t, e.s.DeleteIssue(e.ctx, i.ID), ErrNotFound)
	require.Equal(t, raw, ieRaw(t, e, i.ID))
	_, err = e.s.GetIssue(e.ctx, i.ID)
	require.ErrorIs(t, err, ErrNotFound)
	// Unknown ids.
	_, err = e.s.PatchIssue(e.ctx, model.NewId(), IssuePatch{})
	require.ErrorIs(t, err, ErrNotFound)
	require.ErrorIs(t, e.s.DeleteIssue(e.ctx, model.NewId()), ErrNotFound)
	_, err = e.s.GetIssue(e.ctx, "")
	require.ErrorIs(t, err, ErrNotFound)
}

func TestIssueEdgeDeleteKeepsNumberReserved(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	a := e.issue(t, "a")
	require.NoError(t, e.s.DeleteIssue(e.ctx, a.ID))
	b := e.issue(t, "b")
	require.Equal(t, int64(2), b.Number)
}

func TestIssueEdgeGetByKeyMalformed(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	e.issue(t, "t")
	for _, key := range []string{
		"", "abc-1", "Abc-1", "ABC-01", "ABC-0", "ABC1", "ABC-", "-1", "ABC--1", "ABC-1 ", " ABC-1",
		"ABCDEF-1", "A-1", "ABC-1x", "ABC-+1", "ABC-١", // arabic-indic digit
		"ABC-1234567890123456789",  // 19 digits, beyond the regex cap
		"ABC-99999999999999999999", // beyond int64
		"ABC-1'; DROP TABLE wb_issues;--",
	} {
		_, err := e.s.GetIssueByKey(e.ctx, e.team, key)
		require.ErrorIs(t, err, ErrInvalid, "key %q", key)
	}
	require.Equal(t, 1, countRows(t, e.s, "wb_issues"))
}

func TestIssueEdgeGetByKeyNotFound(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "t")
	got, err := e.s.GetIssueByKey(e.ctx, e.team, "ABC-1")
	require.NoError(t, err)
	require.Equal(t, i.ID, got.ID)

	// 18 digits: well-formed, parses, simply missing.
	_, err = e.s.GetIssueByKey(e.ctx, e.team, "ABC-999999999999999999")
	require.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.GetIssueByKey(e.ctx, e.team, "ABC-2")
	require.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.GetIssueByKey(e.ctx, e.team, "ZZZ-1")
	require.ErrorIs(t, err, ErrNotFound)
	// Other team.
	_, err = e.s.GetIssueByKey(e.ctx, model.NewId(), "ABC-1")
	require.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.GetIssueByKey(e.ctx, "", "ABC-1")
	require.ErrorIs(t, err, ErrNotFound)
	// Deleted project.
	require.NoError(t, e.s.DeleteProject(e.ctx, e.p.ID))
	_, err = e.s.GetIssueByKey(e.ctx, e.team, "ABC-1")
	require.ErrorIs(t, err, ErrNotFound)
}

func TestIssueEdgeGetByKeyTeamScopedSameIdentifier(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	mine := e.issue(t, "mine")
	otherTeam := model.NewId()
	op := newProject(otherTeam, "ABC")
	require.NoError(t, e.s.CreateProject(e.ctx, op))
	osts := e.statuses(t, op)
	theirs := ieNew(e, op, osts, "theirs")
	require.NoError(t, e.s.CreateIssue(e.ctx, theirs))

	got, err := e.s.GetIssueByKey(e.ctx, e.team, "ABC-1")
	require.NoError(t, err)
	require.Equal(t, mine.ID, got.ID)
	got, err = e.s.GetIssueByKey(e.ctx, otherTeam, "ABC-1")
	require.NoError(t, err)
	require.Equal(t, theirs.ID, got.ID)
}

func TestIssueEdgeGetByKeyDeletedIssue(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "t")
	require.NoError(t, e.s.DeleteIssue(e.ctx, i.ID))
	_, err := e.s.GetIssueByKey(e.ctx, e.team, "ABC-1")
	require.ErrorIs(t, err, ErrNotFound)
}

func TestIssueEdgeListPaging(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	for k := 0; k < 205; k++ {
		e.issue(t, "t")
	}
	cases := []struct {
		page, perPage, want int
		first               int64
	}{
		{0, 0, 60, 1},
		{0, -5, 60, 1},
		{1, 0, 60, 61},
		{0, 1000, 200, 1},
		{1, 1000, 5, 201},
		{0, 200, 200, 1},
		{0, 201, 200, 1},
		{0, 1, 1, 1},
		{-1, 10, 10, 1},
		{-100, 10, 10, 1},
		{1 << 20, 10, 0, 0},
		{3, 60, 25, 181},
		{4, 60, 0, 0},
	}
	for _, c := range cases {
		got, err := e.s.ListIssues(e.ctx, e.p.ID, IssueFilter{Page: c.page, PerPage: c.perPage})
		require.NoError(t, err, "%+v", c)
		require.NotNil(t, got, "%+v", c)
		require.Len(t, got, c.want, "%+v", c)
		if c.want > 0 {
			require.Equal(t, c.first, got[0].Number, "%+v", c)
		}
	}
}

func TestIssueEdgeListHugePageOverflow(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	e.issue(t, "t")
	// page*perPage overflows int when page is near MaxInt.
	const maxInt = int(^uint(0) >> 1)
	got, err := e.s.ListIssues(e.ctx, e.p.ID, IssueFilter{Page: maxInt, PerPage: 200})
	require.NoError(t, err)
	require.NotNil(t, got)
	require.Empty(t, got, "an overflowed offset must not wrap around to earlier rows")
}

func TestIssueEdgeListSortOrderTiesByNumber(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	var ids []string
	for k := 0; k < 6; k++ {
		ids = append(ids, e.issue(t, "t").ID)
	}
	// Reverse insertion via sort_order for some, ties for others.
	orders := []float64{1, 1, 0, 1, -0.5, 0}
	for k, id := range ids {
		o := orders[k]
		_, err := e.s.PatchIssue(e.ctx, id, IssuePatch{SortOrder: &o})
		require.NoError(t, err)
	}
	got, err := e.s.ListIssues(e.ctx, e.p.ID, IssueFilter{})
	require.NoError(t, err)
	var nums []int64
	for _, i := range got {
		nums = append(nums, i.Number)
	}
	require.Equal(t, []int64{5, 3, 6, 1, 2, 4}, nums)
}

func TestIssueEdgeListFilters(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	parent := e.issue(t, "parent")
	child := ieNew(e, e.p, e.sts, "child")
	child.ParentID = parent.ID
	child.AssigneeID = model.NewId()
	child.StatusID = e.sts[2].ID
	require.NoError(t, e.s.CreateIssue(e.ctx, child))

	list := func(f IssueFilter) []string {
		got, err := e.s.ListIssues(e.ctx, e.p.ID, f)
		require.NoError(t, err)
		var out []string
		for _, i := range got {
			out = append(out, i.ID)
		}
		return out
	}
	require.Equal(t, []string{parent.ID}, list(IssueFilter{ParentID: ieStr("")}))
	require.Equal(t, []string{child.ID}, list(IssueFilter{ParentID: &parent.ID}))
	require.Equal(t, []string{child.ID}, list(IssueFilter{AssigneeID: &child.AssigneeID}))
	require.Equal(t, []string{parent.ID}, list(IssueFilter{AssigneeID: ieStr("")}))
	require.Equal(t, []string{child.ID}, list(IssueFilter{StatusID: &e.sts[2].ID}))
	require.Equal(t, []string{child.ID}, list(IssueFilter{StatusID: &e.sts[2].ID, ParentID: &parent.ID, AssigneeID: &child.AssigneeID}))
	require.Empty(t, list(IssueFilter{StatusID: &e.sts[2].ID, ParentID: ieStr("")}))
	// Invalid / injection-ish filter values just match nothing.
	require.Empty(t, list(IssueFilter{AssigneeID: ieStr("not-an-id")}))
	require.Empty(t, list(IssueFilter{AssigneeID: ieStr("' OR '1'='1")}))
	require.Empty(t, list(IssueFilter{StatusID: ieStr("' OR 1=1 --")}))
	// Unknown project lists nothing, non-nil.
	got, err := e.s.ListIssues(e.ctx, model.NewId(), IssueFilter{})
	require.NoError(t, err)
	require.NotNil(t, got)
	require.Empty(t, got)
}

func TestIssueEdgeChildrenOfDeletedParentStillListed(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	parent := e.issue(t, "parent")
	child := ieNew(e, e.p, e.sts, "child")
	child.ParentID = parent.ID
	require.NoError(t, e.s.CreateIssue(e.ctx, child))
	require.NoError(t, e.s.DeleteIssue(e.ctx, parent.ID))

	got, err := e.s.ListIssues(e.ctx, e.p.ID, IssueFilter{ParentID: &parent.ID})
	require.NoError(t, err)
	require.Len(t, got, 1)
	require.Equal(t, child.ID, got[0].ID)
	// Not considered top-level: it keeps its dangling parent_id.
	top, err := e.s.ListIssues(e.ctx, e.p.ID, IssueFilter{ParentID: ieStr("")})
	require.NoError(t, err)
	require.Empty(t, top)
	// Patching an unrelated field on the orphan still works.
	title := "renamed"
	_, err = e.s.PatchIssue(e.ctx, child.ID, IssuePatch{Title: &title})
	require.NoError(t, err)
}

func TestIssueEdgeSQLishStoredVerbatim(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	title := `'); DROP TABLE wb_issues; -- "x" \ $1 %_`
	desc := "line1\nline2\t'quoted' \"dq\" \\ ; DELETE FROM wb_projects;"
	i := ieNew(e, e.p, e.sts, title)
	i.Description = desc
	require.NoError(t, e.s.CreateIssue(e.ctx, i))
	got, err := e.s.GetIssue(e.ctx, i.ID)
	require.NoError(t, err)
	require.Equal(t, title, got.Title)
	require.Equal(t, desc, got.Description)
	d2 := "%' OR '1'='1"
	p, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{Description: &d2})
	require.NoError(t, err)
	require.Equal(t, d2, p.Description)
	require.Equal(t, 1, countRows(t, e.s, "wb_issues"))
	require.Equal(t, 1, countRows(t, e.s, "wb_projects"))
}

func TestIssueEdgeUpdateAtMonotonic(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "t")
	require.Equal(t, i.CreateAt, i.UpdateAt)
	last := i.UpdateAt
	for k := 0; k < 5; k++ {
		o := float64(k)
		got, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{SortOrder: &o})
		require.NoError(t, err)
		require.GreaterOrEqual(t, got.UpdateAt, last)
		require.GreaterOrEqual(t, got.UpdateAt, i.CreateAt)
		require.Equal(t, i.CreateAt, got.CreateAt)
		last = got.UpdateAt
	}
	require.NoError(t, e.s.DeleteIssue(e.ctx, i.ID))
	raw := ieRaw(t, e, i.ID)
	require.GreaterOrEqual(t, raw.UpdateAt, last)
	require.Equal(t, raw.DeleteAt, raw.UpdateAt)
}

func TestIssueEdgeCreateOverridesCallerFields(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := ieNew(e, e.p, e.sts, "t")
	i.ID = "caller-id"
	i.Number = 999
	i.CreateAt = 1
	i.UpdateAt = 2
	i.DeleteAt = 3
	require.NoError(t, e.s.CreateIssue(e.ctx, i))
	require.True(t, model.IsValidId(i.ID))
	require.Equal(t, int64(1), i.Number)
	require.Zero(t, i.DeleteAt)
	require.Greater(t, i.CreateAt, int64(2))
	got, err := e.s.GetIssue(e.ctx, i.ID)
	require.NoError(t, err)
	require.Equal(t, i, got)
}
