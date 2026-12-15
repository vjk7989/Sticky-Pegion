package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"sync"
	"testing"
	"time"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- helpers (prefix im) ----

func imStr(s string) *string { return &s }

func imSeq(t *testing.T, s *Store, projectID string) int64 {
	t.Helper()
	var n int64
	require.NoError(t, s.db.QueryRow(`SELECT seq FROM wb_projects WHERE id = $1`, projectID).Scan(&n))
	return n
}

// imLinks returns the raw label rows of an issue, sorted, never nil.
func imLinks(t *testing.T, s *Store, issueID string) []string {
	t.Helper()
	rows, err := s.db.Query(`SELECT label_id FROM wb_issue_labels WHERE issue_id = $1 ORDER BY label_id`, issueID)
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

func imLabelRefs(t *testing.T, s *Store, labelID string) int {
	t.Helper()
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM wb_issue_labels WHERE label_id = $1`, labelID).Scan(&n))
	return n
}

func imDangling(t *testing.T, s *Store) int {
	t.Helper()
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM wb_issue_labels il LEFT JOIN wb_labels l ON l.id = il.label_id WHERE l.id IS NULL`).Scan(&n))
	return n
}

// imSentinel sets update_at to 1 so "no bump" and "bump" are unambiguous.
func imSentinel(t *testing.T, s *Store, issueID string) {
	t.Helper()
	_, err := s.db.Exec(`UPDATE wb_issues SET update_at = 1 WHERE id = $1`, issueID)
	require.NoError(t, err)
}

func imUpdateAt(t *testing.T, s *Store, issueID string) int64 {
	t.Helper()
	var n int64
	require.NoError(t, s.db.QueryRow(`SELECT update_at FROM wb_issues WHERE id = $1`, issueID).Scan(&n))
	return n
}

func imSorted(in ...string) []string {
	out := append([]string{}, in...)
	sort.Strings(out)
	return out
}

func imLabelIDs(ls []*Label) []string {
	out := []string{}
	for _, l := range ls {
		out = append(out, l.ID)
	}
	return out
}

// imCreate creates an issue with the given meta and fails the test on error.
func imCreate(t *testing.T, f *metaFx, milestone, component string, labels []string) *Issue {
	t.Helper()
	i := f.newIssue(milestone, component, labels)
	require.NoError(t, f.s.CreateIssue(f.ctx, i))
	return i
}

// imHold opens a raw transaction and returns it with its backend pid.
func imHold(t *testing.T, s *Store) (*sql.Tx, int) {
	t.Helper()
	tx, err := s.db.BeginTx(context.Background(), nil)
	require.NoError(t, err)
	t.Cleanup(func() { _ = tx.Rollback() })
	var pid int
	require.NoError(t, tx.QueryRow(`SELECT pg_backend_pid()`).Scan(&pid))
	return tx, pid
}

// imWaitBlocked waits until some backend is blocked by pid.
func imWaitBlocked(t *testing.T, s *Store, pid int) {
	t.Helper()
	deadline := time.Now().Add(budget(5 * time.Second))
	for time.Now().Before(deadline) {
		var n int
		require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`, pid).Scan(&n))
		if n > 0 {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("no backend got blocked by the held transaction")
}

// imTryLock tries to take a NOWAIT row lock in a fresh transaction and returns
// the pq error code ("" when the lock was free).
func imTryLock(t *testing.T, s *Store, q, id string) string {
	t.Helper()
	tx, err := s.db.Begin()
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	var got string
	err = tx.QueryRow(q, id).Scan(&got)
	if err == nil {
		return ""
	}
	var pqErr *pq.Error
	require.True(t, errors.As(err, &pqErr), "unexpected error %v", err)
	return string(pqErr.Code)
}

// imRace runs the functions of each round together, rounds times, inside a
// wall-clock budget. Deadlock-class errors fail the test.
func imRace(t *testing.T, rounds int, round func(r int) []func() error) {
	t.Helper()
	done := make(chan struct{})
	go func() {
		defer close(done)
		for r := 0; r < rounds; r++ {
			fns := round(r)
			start := make(chan struct{})
			errs := make([]error, len(fns))
			var wg sync.WaitGroup
			for k, fn := range fns {
				wg.Add(1)
				go func() {
					defer wg.Done()
					<-start
					errs[k] = fn()
				}()
			}
			close(start)
			wg.Wait()
			for _, err := range errs {
				if err != nil {
					assert.NotErrorIs(t, err, ErrRetry, "deadlock/serialization in round %d", r)
				}
			}
			if t.Failed() {
				return
			}
		}
	}()
	select {
	case <-done:
	case <-time.After(budget(30 * time.Second)):
		t.Fatal("concurrent rounds did not finish in time (deadlock?)")
	}
}

// ---- label set rules ----

func TestImLabelSetBoundaries(t *testing.T) {
	f := newMetaFx(t, "IMB")
	ls := imLabelIDs(f.labels(t, f.team, 21))

	t.Run("20 distinct plus duplicates up to 25 entries", func(t *testing.T) {
		in := append(append([]string{}, ls[:20]...), ls[0], ls[5], ls[19], ls[19], ls[7])
		require.Len(t, in, 25)
		i := imCreate(t, f, "", "", in)
		assert.Equal(t, imSorted(ls[:20]...), i.LabelIDs)
		assert.Equal(t, imSorted(ls[:20]...), imLinks(t, f.s, i.ID))

		j := f.issue(t, "patch20")
		got, err := f.s.PatchIssue(f.ctx, j.ID, IssuePatch{LabelIDs: &in})
		require.NoError(t, err)
		assert.Equal(t, imSorted(ls[:20]...), got.LabelIDs)
		assert.Equal(t, imSorted(ls[:20]...), imLinks(t, f.s, j.ID))
	})

	t.Run("21 distinct rejected", func(t *testing.T) {
		before := countRows(t, f.s, "wb_issue_labels")
		assert.ErrorIs(t, f.s.CreateIssue(f.ctx, f.newIssue("", "", ls)), ErrInvalid)
		j := f.issue(t, "patch21")
		_, err := f.s.PatchIssue(f.ctx, j.ID, IssuePatch{LabelIDs: &ls})
		assert.ErrorIs(t, err, ErrInvalid)
		assert.Equal(t, before, countRows(t, f.s, "wb_issue_labels"))
	})

	t.Run("empty-string id rejected", func(t *testing.T) {
		in := []string{ls[0], ""}
		assert.ErrorIs(t, f.s.CreateIssue(f.ctx, f.newIssue("", "", in)), ErrInvalid)
		j := imCreate(t, f, "", "", []string{ls[1]})
		_, err := f.s.PatchIssue(f.ctx, j.ID, IssuePatch{LabelIDs: &in})
		assert.ErrorIs(t, err, ErrInvalid)
		assert.Equal(t, []string{ls[1]}, imLinks(t, f.s, j.ID), "failed patch must keep old labels")
	})

	t.Run("unknown valid-format id rejected, no partial rows", func(t *testing.T) {
		before := countRows(t, f.s, "wb_issue_labels")
		in := []string{ls[0], ls[1], model.NewId()}
		i := f.newIssue("", "", in)
		assert.ErrorIs(t, f.s.CreateIssue(f.ctx, i), ErrInvalid)
		assert.Equal(t, before, countRows(t, f.s, "wb_issue_labels"))

		j := imCreate(t, f, "", "", []string{ls[2]})
		_, err := f.s.PatchIssue(f.ctx, j.ID, IssuePatch{LabelIDs: &in})
		assert.ErrorIs(t, err, ErrInvalid)
		assert.Equal(t, []string{ls[2]}, imLinks(t, f.s, j.ID))
	})
}

func TestImTwentyLabelsSortedOnRead(t *testing.T) {
	f := newMetaFx(t, "IMS")
	ls := imLabelIDs(f.labels(t, f.team, 20))
	rev := imSorted(ls...)
	for a, b := 0, len(rev)-1; a < b; a, b = a+1, b-1 {
		rev[a], rev[b] = rev[b], rev[a]
	}
	i := imCreate(t, f, "", "", rev)
	want := imSorted(ls...)
	assert.Equal(t, want, i.LabelIDs)
	got, err := f.s.GetIssue(f.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, want, got.LabelIDs)
	assert.True(t, sort.StringsAreSorted(got.LabelIDs))
}

// ---- issue numbers ----

func TestImFailedCreateBurnsNoNumber(t *testing.T) {
	f := newMetaFx(t, "IMN")
	other := f.project(t, "IMO")
	om := &Milestone{ProjectID: other.ID, Name: "om", CreatedBy: model.NewId()}
	require.NoError(t, f.s.CreateMilestone(f.ctx, om))
	foreign := f.labels(t, model.NewId(), 1)[0]
	many := imLabelIDs(f.labels(t, f.team, 21))

	first := f.issue(t, "first")
	require.Equal(t, int64(1), first.Number)
	cases := map[string]*Issue{
		"foreign milestone": f.newIssue(om.ID, "", nil),
		"unknown component": f.newIssue("", model.NewId(), nil),
		"foreign label":     f.newIssue("", "", []string{foreign.ID}),
		"unknown label":     f.newIssue("", "", []string{f.ls[0].ID, model.NewId()}),
		"21 labels":         f.newIssue("", "", many),
		"empty label id":    f.newIssue("", "", []string{""}),
	}
	for name, i := range cases {
		assert.ErrorIs(t, f.s.CreateIssue(f.ctx, i), ErrInvalid, name)
		assert.Equal(t, int64(1), imSeq(t, f.s, f.p.ID), "%s burned a number", name)
	}
	next := f.issue(t, "next")
	assert.Equal(t, int64(2), next.Number, "issue numbers must stay gap-free")
	assert.Equal(t, 2, countRows(t, f.s, "wb_issues"))
}

// ---- cross-scope references ----

func TestImCrossScopeRejected(t *testing.T) {
	f := newMetaFx(t, "IMX")
	sibling := f.project(t, "IMY")
	sm := &Milestone{ProjectID: sibling.ID, Name: "sm", CreatedBy: model.NewId()}
	sc := &Component{ProjectID: sibling.ID, Name: "sc", CreatedBy: model.NewId()}
	require.NoError(t, f.s.CreateMilestone(f.ctx, sm))
	require.NoError(t, f.s.CreateComponent(f.ctx, sc))
	otherTeam := f.labels(t, model.NewId(), 1)[0]

	i := imCreate(t, f, f.m.ID, f.c.ID, []string{f.ls[0].ID})
	imSentinel(t, f.s, i.ID)

	t.Run("label from another team", func(t *testing.T) {
		assert.ErrorIs(t, f.s.CreateIssue(f.ctx, f.newIssue("", "", []string{otherTeam.ID})), ErrInvalid)
		_, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{LabelIDs: &[]string{f.ls[0].ID, otherTeam.ID}})
		assert.ErrorIs(t, err, ErrInvalid)
	})
	t.Run("milestone from another project in the same team", func(t *testing.T) {
		assert.ErrorIs(t, f.s.CreateIssue(f.ctx, f.newIssue(sm.ID, "", nil)), ErrInvalid)
		_, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{MilestoneID: &sm.ID})
		assert.ErrorIs(t, err, ErrInvalid)
	})
	t.Run("component of a soft-deleted project", func(t *testing.T) {
		require.NoError(t, f.s.DeleteProject(f.ctx, sibling.ID))
		assert.ErrorIs(t, f.s.CreateIssue(f.ctx, f.newIssue("", sc.ID, nil)), ErrInvalid)
		_, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{ComponentID: &sc.ID})
		assert.ErrorIs(t, err, ErrInvalid)
	})
	got, err := f.s.GetIssue(f.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, f.m.ID, got.MilestoneID)
	assert.Equal(t, f.c.ID, got.ComponentID)
	assert.Equal(t, []string{f.ls[0].ID}, got.LabelIDs)
	assert.Equal(t, int64(1), imUpdateAt(t, f.s, i.ID), "rejected patches must not write")
}

// Finding probe: PatchIssue does not look at the project's delete_at, so an
// issue of a soft-deleted project can still be patched (CreateIssue refuses
// with ErrNotFound). This pins the current behaviour.
func TestImPatchMilestoneOfSoftDeletedOwnProject(t *testing.T) {
	f := newMetaFx(t, "IMP")
	i := f.issue(t, "x")
	require.NoError(t, f.s.DeleteProject(f.ctx, f.p.ID))
	got, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{MilestoneID: &f.m.ID})
	require.NoError(t, err, "current behaviour: patch succeeds on a soft-deleted project")
	assert.Equal(t, f.m.ID, got.MilestoneID)
	assert.ErrorIs(t, f.s.CreateIssue(f.ctx, f.newIssue(f.m.ID, "", nil)), ErrNotFound)
}

// ---- clearing and replacing ----

func TestImPatchClearAndReplace(t *testing.T) {
	f := newMetaFx(t, "IMC")
	a, b, c := f.ls[0].ID, f.ls[1].ID, f.ls[2].ID

	t.Run("milestone empty when already empty is a no-op", func(t *testing.T) {
		i := f.issue(t, "x")
		imSentinel(t, f.s, i.ID)
		got, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{MilestoneID: imStr(""), ComponentID: imStr("")})
		require.NoError(t, err)
		assert.Equal(t, int64(1), got.UpdateAt)
		assert.Equal(t, int64(1), imUpdateAt(t, f.s, i.ID))
	})

	t.Run("same milestone and component is a no-op", func(t *testing.T) {
		i := imCreate(t, f, f.m.ID, f.c.ID, nil)
		imSentinel(t, f.s, i.ID)
		_, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{MilestoneID: &f.m.ID, ComponentID: &f.c.ID})
		require.NoError(t, err)
		assert.Equal(t, int64(1), imUpdateAt(t, f.s, i.ID))
	})

	t.Run("milestone and component empty clears", func(t *testing.T) {
		i := imCreate(t, f, f.m.ID, f.c.ID, nil)
		imSentinel(t, f.s, i.ID)
		got, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{MilestoneID: imStr(""), ComponentID: imStr("")})
		require.NoError(t, err)
		assert.Equal(t, "", got.MilestoneID)
		assert.Equal(t, "", got.ComponentID)
		assert.NotEqual(t, int64(1), imUpdateAt(t, f.s, i.ID))
	})

	t.Run("nil labels untouched, empty slice clears", func(t *testing.T) {
		i := imCreate(t, f, "", "", []string{a, b})
		got, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{Title: imStr("renamed")})
		require.NoError(t, err)
		assert.Equal(t, imSorted(a, b), got.LabelIDs)
		assert.Equal(t, imSorted(a, b), imLinks(t, f.s, i.ID))

		imSentinel(t, f.s, i.ID)
		got, err = f.s.PatchIssue(f.ctx, i.ID, IssuePatch{LabelIDs: &[]string{}})
		require.NoError(t, err)
		assert.Equal(t, []string{}, got.LabelIDs)
		assert.Equal(t, []string{}, imLinks(t, f.s, i.ID))
		assert.NotEqual(t, int64(1), imUpdateAt(t, f.s, i.ID))

		imSentinel(t, f.s, i.ID)
		_, err = f.s.PatchIssue(f.ctx, i.ID, IssuePatch{LabelIDs: &[]string{}})
		require.NoError(t, err)
		assert.Equal(t, int64(1), imUpdateAt(t, f.s, i.ID), "clearing an already empty set must not bump")
	})

	t.Run("replace a,b with b,c leaves exactly b,c", func(t *testing.T) {
		i := imCreate(t, f, "", "", []string{a, b})
		got, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{LabelIDs: &[]string{c, b}})
		require.NoError(t, err)
		assert.Equal(t, imSorted(b, c), got.LabelIDs)
		assert.Equal(t, imSorted(b, c), imLinks(t, f.s, i.ID))
	})

	t.Run("same set reordered with duplicates is a no-op", func(t *testing.T) {
		i := imCreate(t, f, "", "", []string{a, b})
		imSentinel(t, f.s, i.ID)
		got, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{LabelIDs: &[]string{b, a, b, a}})
		require.NoError(t, err)
		assert.Equal(t, imSorted(a, b), got.LabelIDs)
		assert.Equal(t, int64(1), imUpdateAt(t, f.s, i.ID))
	})

	t.Run("title change with same label set bumps, labels unchanged", func(t *testing.T) {
		i := imCreate(t, f, "", "", []string{a, b})
		imSentinel(t, f.s, i.ID)
		got, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{Title: imStr("new"), LabelIDs: &[]string{b, a}})
		require.NoError(t, err)
		assert.Equal(t, "new", got.Title)
		assert.Equal(t, imSorted(a, b), got.LabelIDs)
		assert.Equal(t, imSorted(a, b), imLinks(t, f.s, i.ID))
		assert.NotEqual(t, int64(1), imUpdateAt(t, f.s, i.ID))
	})
}

// ---- reads ----

func TestImReadPathsCarryMeta(t *testing.T) {
	f := newMetaFx(t, "IMR")
	parent := imCreate(t, f, f.m.ID, "", []string{f.ls[1].ID})
	child := f.newIssue("", f.c.ID, []string{f.ls[2].ID, f.ls[0].ID})
	child.ParentID = parent.ID
	child.Title = "zebracorn child"
	require.NoError(t, f.s.CreateIssue(f.ctx, child))

	check := func(name string, got *Issue, want *Issue) {
		t.Helper()
		assert.Equal(t, want.MilestoneID, got.MilestoneID, name)
		assert.Equal(t, want.ComponentID, got.ComponentID, name)
		assert.Equal(t, want.LabelIDs, got.LabelIDs, name)
	}
	g, err := f.s.GetIssue(f.ctx, child.ID)
	require.NoError(t, err)
	check("get", g, child)
	g, err = f.s.GetIssueByKey(f.ctx, f.team, fmt.Sprintf("IMR-%d", child.Number))
	require.NoError(t, err)
	check("key", g, child)

	kids, err := f.s.ListIssues(f.ctx, f.p.ID, IssueFilter{ParentID: &parent.ID})
	require.NoError(t, err)
	require.Len(t, kids, 1)
	check("children", kids[0], child)

	top, err := f.s.ListIssues(f.ctx, f.p.ID, IssueFilter{ParentID: imStr("")})
	require.NoError(t, err)
	require.Len(t, top, 1)
	check("top-level", top[0], parent)

	found, err := f.s.SearchIssues(f.ctx, f.team, "zebracorn", 0, 0)
	require.NoError(t, err)
	require.Len(t, found, 1)
	check("search", found[0], child)

	p, err := f.s.PatchIssue(f.ctx, child.ID, IssuePatch{Title: imStr("zebracorn renamed")})
	require.NoError(t, err)
	check("patch return", p, child)
}

func TestImListPagingWithLabelSubquery(t *testing.T) {
	f := newMetaFx(t, "IML")
	ls := imLabelIDs(f.ls)
	var want []string
	const n = 5
	for k := 0; k < n; k++ {
		i := imCreate(t, f, "", "", ls[:k%4])
		// Reverse creation order by sort_order.
		_, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{SortOrder: func() *float64 { v := float64(n - k); return &v }()})
		require.NoError(t, err)
		want = append([]string{i.ID}, want...)
	}
	var got []string
	for page := 0; page < 4; page++ {
		items, err := f.s.ListIssues(f.ctx, f.p.ID, IssueFilter{Page: page, PerPage: 2})
		require.NoError(t, err)
		if page < 2 {
			assert.Len(t, items, 2, "page %d", page)
		}
		for _, it := range items {
			assert.NotNil(t, it.LabelIDs)
			assert.True(t, sort.StringsAreSorted(it.LabelIDs))
			got = append(got, it.ID)
		}
	}
	assert.Equal(t, want, got, "paging must keep sort_order order with no duplicates")
}

// ---- JSON ----

func TestImJSONLabelIDsNeverNull(t *testing.T) {
	f := newMetaFx(t, "IMJ")
	i := imCreate(t, f, "", "", nil)
	cleared := imCreate(t, f, "", "", []string{f.ls[0].ID})
	pc, err := f.s.PatchIssue(f.ctx, cleared.ID, IssuePatch{LabelIDs: &[]string{}})
	require.NoError(t, err)
	g, err := f.s.GetIssue(f.ctx, cleared.ID)
	require.NoError(t, err)
	list, err := f.s.ListIssues(f.ctx, f.p.ID, IssueFilter{})
	require.NoError(t, err)

	all := map[string]*Issue{"create return": i, "patch-cleared return": pc, "get after clear": g}
	for k, it := range list {
		all[fmt.Sprintf("list %d", k)] = it
	}
	for name, it := range all {
		b, err := json.Marshal(it)
		require.NoError(t, err)
		assert.Contains(t, string(b), `"label_ids":[]`, name)
		assert.NotContains(t, string(b), `"label_ids":null`, name)
	}
}

// ---- lock order ----

// Patch takes the issue lock first, then FOR SHARE on meta rows; a label
// deleted while the patch waits yields ErrInvalid, never a raw FK error.
func TestImPatchLocksIssueThenSharesMeta(t *testing.T) {
	f := newMetaFx(t, "IMK")
	t.Run("label", func(t *testing.T) {
		l := f.labels(t, f.team, 1)[0]
		i := f.issue(t, "x")
		hold, pid := imHold(t, f.s)
		var one string
		require.NoError(t, hold.QueryRow(`SELECT id FROM wb_labels WHERE id = $1 FOR UPDATE`, l.ID).Scan(&one))

		res := make(chan error, 1)
		go func() {
			_, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{LabelIDs: &[]string{l.ID}})
			res <- err
		}()
		imWaitBlocked(t, f.s, pid)
		assert.Equal(t, "55P03", imTryLock(t, f.s, `SELECT id FROM wb_issues WHERE id = $1 FOR UPDATE NOWAIT`, i.ID),
			"patch must hold the issue lock while it waits on the label")
		_, err := hold.Exec(`DELETE FROM wb_labels WHERE id = $1`, l.ID)
		require.NoError(t, err)
		require.NoError(t, hold.Commit())
		select {
		case err := <-res:
			assert.ErrorIs(t, err, ErrInvalid)
			assert.NotErrorIs(t, err, ErrRetry)
		case <-time.After(budget(5 * time.Second)):
			t.Fatal("patch did not finish")
		}
		assert.Equal(t, []string{}, imLinks(t, f.s, i.ID))
	})
	t.Run("milestone", func(t *testing.T) {
		m := &Milestone{ProjectID: f.p.ID, Name: model.NewId(), CreatedBy: model.NewId()}
		require.NoError(t, f.s.CreateMilestone(f.ctx, m))
		i := f.issue(t, "y")
		hold, pid := imHold(t, f.s)
		var one string
		require.NoError(t, hold.QueryRow(`SELECT id FROM wb_milestones WHERE id = $1 FOR UPDATE`, m.ID).Scan(&one))
		res := make(chan error, 1)
		go func() {
			_, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{MilestoneID: &m.ID})
			res <- err
		}()
		imWaitBlocked(t, f.s, pid)
		_, err := hold.Exec(`DELETE FROM wb_milestones WHERE id = $1`, m.ID)
		require.NoError(t, err)
		require.NoError(t, hold.Commit())
		select {
		case err := <-res:
			assert.ErrorIs(t, err, ErrInvalid)
		case <-time.After(budget(5 * time.Second)):
			t.Fatal("patch did not finish")
		}
		got, err := f.s.GetIssue(f.ctx, i.ID)
		require.NoError(t, err)
		assert.Equal(t, "", got.MilestoneID)
	})
}

// Deletes lock referencing issues before the meta row: while a delete waits on
// a locked issue, the meta row itself is still free.
func TestImDeleteLocksIssuesBeforeMeta(t *testing.T) {
	f := newMetaFx(t, "IMQ")
	cases := []struct {
		name, lockMeta string
		setup          func() (metaID, issueID string)
		del            func(id string) error
	}{
		{"label", `SELECT id FROM wb_labels WHERE id = $1 FOR UPDATE NOWAIT`, func() (string, string) {
			l := f.labels(t, f.team, 1)[0]
			return l.ID, imCreate(t, f, "", "", []string{l.ID}).ID
		}, func(id string) error { _, err := f.s.DeleteLabel(f.ctx, id); return err }},
		{"milestone", `SELECT id FROM wb_milestones WHERE id = $1 FOR UPDATE NOWAIT`, func() (string, string) {
			m := &Milestone{ProjectID: f.p.ID, Name: model.NewId(), CreatedBy: model.NewId()}
			require.NoError(t, f.s.CreateMilestone(f.ctx, m))
			return m.ID, imCreate(t, f, m.ID, "", nil).ID
		}, func(id string) error { _, err := f.s.DeleteMilestone(f.ctx, id); return err }},
		{"component", `SELECT id FROM wb_components WHERE id = $1 FOR UPDATE NOWAIT`, func() (string, string) {
			c := &Component{ProjectID: f.p.ID, Name: model.NewId(), CreatedBy: model.NewId()}
			require.NoError(t, f.s.CreateComponent(f.ctx, c))
			return c.ID, imCreate(t, f, "", c.ID, nil).ID
		}, func(id string) error { _, err := f.s.DeleteComponent(f.ctx, id); return err }},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			metaID, issueID := c.setup()
			hold, pid := imHold(t, f.s)
			var one string
			require.NoError(t, hold.QueryRow(`SELECT id FROM wb_issues WHERE id = $1 FOR UPDATE`, issueID).Scan(&one))
			res := make(chan error, 1)
			go func() { res <- c.del(metaID) }()
			imWaitBlocked(t, f.s, pid)
			assert.Equal(t, "", imTryLock(t, f.s, c.lockMeta, metaID), "delete must not lock the meta row before the issues")
			require.NoError(t, hold.Commit())
			select {
			case err := <-res:
				assert.NoError(t, err)
			case <-time.After(budget(5 * time.Second)):
				t.Fatal("delete did not finish")
			}
		})
	}
}

// ---- concurrency ----

func TestImConcurrentPatchTwoIssuesVsLabelDelete(t *testing.T) {
	f := newMetaFx(t, "IMA")
	keep := f.ls[0].ID
	imRace(t, 30, func(r int) []func() error {
		l := f.labels(t, f.team, 1)[0]
		a, b := f.issue(t, "a"), f.issue(t, "b")
		return []func() error{
			func() error {
				_, err := f.s.PatchIssue(f.ctx, a.ID, IssuePatch{LabelIDs: &[]string{keep, l.ID}})
				if err != nil {
					assert.ErrorIs(t, err, ErrInvalid, "round %d", r)
				}
				return err
			},
			func() error {
				_, err := f.s.PatchIssue(f.ctx, b.ID, IssuePatch{LabelIDs: &[]string{l.ID}})
				if err != nil {
					assert.ErrorIs(t, err, ErrInvalid, "round %d", r)
				}
				return err
			},
			func() error {
				_, err := f.s.DeleteLabel(f.ctx, l.ID)
				assert.NoError(t, err, "round %d", r)
				return err
			},
		}
	})
	assert.Zero(t, imDangling(t, f.s), "no link rows to deleted labels")
	// Every link row left points at keep (all per-round labels are deleted),
	// and only "a" issues can have it.
	var bad int
	require.NoError(t, f.s.db.QueryRow(`SELECT count(*) FROM wb_issue_labels il JOIN wb_issues i ON i.id = il.issue_id WHERE il.label_id <> $1 OR i.title <> 'a'`, keep).Scan(&bad))
	assert.Zero(t, bad)
	list, err := f.s.ListIssues(f.ctx, f.p.ID, IssueFilter{PerPage: 200})
	require.NoError(t, err)
	for _, it := range list {
		assert.Equal(t, imLinks(t, f.s, it.ID), it.LabelIDs, "read view consistent with rows")
	}
}

func TestImConcurrentSameIssueLabelPatches(t *testing.T) {
	f := newMetaFx(t, "IMT")
	a, b, c := f.ls[0].ID, f.ls[1].ID, f.ls[2].ID
	s1, s2 := imSorted(a, b), imSorted(b, c)
	imRace(t, 30, func(r int) []func() error {
		i := f.issue(t, "x")
		return []func() error{
			func() error {
				_, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{LabelIDs: &[]string{a, b}})
				assert.NoError(t, err)
				return err
			},
			func() error {
				_, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{LabelIDs: &[]string{c, b}})
				assert.NoError(t, err)
				return err
			},
		}
	})
	list, err := f.s.ListIssues(f.ctx, f.p.ID, IssueFilter{PerPage: 200})
	require.NoError(t, err)
	require.Len(t, list, 30)
	for _, it := range list {
		got := imLinks(t, f.s, it.ID)
		assert.True(t, assert.ObjectsAreEqual(s1, got) || assert.ObjectsAreEqual(s2, got),
			"final labels %v must equal one patch's set exactly, never a union", got)
	}
}

// A patch that waited on the issue lock while another transaction replaced
// the labels must compare against the committed labels, not a stale snapshot.
// Start {a}; holder commits {b}; waiting patch asks for {a}. Full replace
// means the final rows must be {a}, and the returned issue must match the rows.
func TestImPatchAfterLockWaitSeesCommittedLabels(t *testing.T) {
	f := newMetaFx(t, "IMW")
	a, b := f.ls[0].ID, f.ls[1].ID
	i := imCreate(t, f, "", "", []string{a})

	hold, pid := imHold(t, f.s)
	var one string
	require.NoError(t, hold.QueryRow(`SELECT id FROM wb_issues WHERE id = $1 FOR UPDATE`, i.ID).Scan(&one))
	_, err := hold.Exec(`DELETE FROM wb_issue_labels WHERE issue_id = $1`, i.ID)
	require.NoError(t, err)
	_, err = hold.Exec(`INSERT INTO wb_issue_labels (issue_id, label_id) VALUES ($1, $2)`, i.ID, b)
	require.NoError(t, err)
	_, err = hold.Exec(`UPDATE wb_issues SET update_at = update_at + 1 WHERE id = $1`, i.ID)
	require.NoError(t, err)

	type out struct {
		i   *Issue
		err error
	}
	res := make(chan out, 1)
	go func() {
		got, err := f.s.PatchIssue(f.ctx, i.ID, IssuePatch{LabelIDs: &[]string{a}})
		res <- out{got, err}
	}()
	imWaitBlocked(t, f.s, pid)
	require.NoError(t, hold.Commit())
	var o out
	select {
	case o = <-res:
	case <-time.After(budget(5 * time.Second)):
		t.Fatal("patch did not finish")
	}
	require.NoError(t, o.err)
	rows := imLinks(t, f.s, i.ID)
	assert.Equal(t, rows, o.i.LabelIDs, "returned labels must match the stored rows")
	assert.Equal(t, []string{a}, rows, "the later full replace must win")
}

func TestImConcurrentCreateVsLabelDelete(t *testing.T) {
	f := newMetaFx(t, "IMV")
	var mu sync.Mutex
	created := map[string]bool{}
	imRace(t, 30, func(r int) []func() error {
		l := f.labels(t, f.team, 1)[0]
		return []func() error{
			func() error {
				i := f.newIssue("", "", []string{l.ID})
				err := f.s.CreateIssue(f.ctx, i)
				if err != nil {
					assert.ErrorIs(t, err, ErrInvalid, "round %d", r)
					return err
				}
				mu.Lock()
				created[i.ID] = true
				mu.Unlock()
				return nil
			},
			func() error {
				_, err := f.s.DeleteLabel(f.ctx, l.ID)
				assert.NoError(t, err, "round %d", r)
				return err
			},
		}
	})
	assert.Zero(t, countRows(t, f.s, "wb_issue_labels"), "every per-round label was deleted")
	for id := range created {
		got, err := f.s.GetIssue(f.ctx, id)
		require.NoError(t, err)
		assert.Equal(t, []string{}, got.LabelIDs)
	}
	// Failed creates burn no number.
	var n, maxNum int64
	require.NoError(t, f.s.db.QueryRow(`SELECT count(*), COALESCE(max(number), 0) FROM wb_issues WHERE project_id = $1`, f.p.ID).Scan(&n, &maxNum))
	assert.Equal(t, int64(len(created)), n)
	assert.Equal(t, n, maxNum, "issue numbers must stay gap-free")
	assert.Equal(t, n, imSeq(t, f.s, f.p.ID))
}

// ---- delete scoping ----

func TestImLabelDeleteBumpsOnlyOwnTeam(t *testing.T) {
	f := newMetaFx(t, "IMD")
	l := f.ls[0]
	mine := imCreate(t, f, "", "", []string{l.ID, f.ls[1].ID})
	untouched := f.issue(t, "no label")

	// An issue of another team linked to l by raw SQL (bypassing validation).
	op := newProject(model.NewId(), "IMF")
	require.NoError(t, f.s.CreateProject(f.ctx, op))
	osts, err := f.s.ListStatuses(f.ctx, op.ID)
	require.NoError(t, err)
	foreign := &Issue{ProjectID: op.ID, Title: "foreign", StatusID: osts[0].ID, CreatedBy: model.NewId()}
	require.NoError(t, f.s.CreateIssue(f.ctx, foreign))
	_, err = f.s.db.Exec(`INSERT INTO wb_issue_labels (issue_id, label_id) VALUES ($1, $2)`, foreign.ID, l.ID)
	require.NoError(t, err)

	for _, id := range []string{mine.ID, untouched.ID, foreign.ID} {
		imSentinel(t, f.s, id)
	}
	bumped, err := f.s.DeleteLabel(f.ctx, l.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{mine.ID}, bumped)
	assert.NotEqual(t, int64(1), imUpdateAt(t, f.s, mine.ID))
	assert.Equal(t, int64(1), imUpdateAt(t, f.s, untouched.ID))
	assert.Equal(t, int64(1), imUpdateAt(t, f.s, foreign.ID), "other team's issue must not be bumped")
	assert.Equal(t, []string{}, imLinks(t, f.s, foreign.ID), "cascade still removes the foreign link row")
	assert.Equal(t, []string{f.ls[1].ID}, imLinks(t, f.s, mine.ID))
}

// ---- ErrRetry / FK mapping ----

func TestImRetryable(t *testing.T) {
	assert.NoError(t, retryable(nil))
	plain := errors.New("boom")
	assert.Same(t, plain, retryable(plain))
	assert.Equal(t, ErrNotFound, retryable(ErrNotFound))
	for _, code := range []string{"40P01", "40001"} {
		e := &pq.Error{Code: pq.ErrorCode(code)}
		assert.ErrorIs(t, retryable(e), ErrRetry, code)
		assert.ErrorIs(t, retryable(fmt.Errorf("wrapped: %w", e)), ErrRetry, "wrapped "+code)
	}
	for _, code := range []string{"23503", "23505", "55P03", "40P0"} {
		e := &pq.Error{Code: pq.ErrorCode(code)}
		got := retryable(e)
		assert.NotErrorIs(t, got, ErrRetry, code)
		assert.Equal(t, error(e), got, code)
	}
}

func TestImMetaFK(t *testing.T) {
	assert.NoError(t, metaFK(nil))
	assert.ErrorIs(t, metaFK(&pq.Error{Code: "23503"}), ErrInvalid)
	assert.ErrorIs(t, metaFK(fmt.Errorf("x: %w", &pq.Error{Code: "23503"})), ErrInvalid)
	other := &pq.Error{Code: "23505"}
	assert.Equal(t, error(other), metaFK(other))
	plain := errors.New("boom")
	assert.Same(t, plain, metaFK(plain))
}
