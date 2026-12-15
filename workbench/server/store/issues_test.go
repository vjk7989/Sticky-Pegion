package store

import (
	"context"
	"sort"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

type issueEnv struct {
	s    *Store
	ctx  context.Context
	team string
	p    *Project
	sts  []*Status
}

func newIssueEnv(t *testing.T, ident string) *issueEnv {
	t.Helper()
	s := newProjectStore(t)
	e := &issueEnv{s: s, ctx: context.Background(), team: model.NewId()}
	e.p = e.project(t, ident)
	e.sts = e.statuses(t, e.p)
	return e
}

func (e *issueEnv) project(t *testing.T, ident string) *Project {
	t.Helper()
	p := newProject(e.team, ident)
	require.NoError(t, e.s.CreateProject(e.ctx, p))
	return p
}

func (e *issueEnv) statuses(t *testing.T, p *Project) []*Status {
	t.Helper()
	sts, err := e.s.ListStatuses(e.ctx, p.ID)
	require.NoError(t, err)
	return sts
}

func (e *issueEnv) issue(t *testing.T, title string) *Issue {
	t.Helper()
	i := &Issue{ProjectID: e.p.ID, Title: title, StatusID: e.sts[0].ID, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, i))
	return i
}

func TestIssueConcurrentNumbersGapFree(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	const n = 20
	nums := make([]int64, n)
	errs := make([]error, n)
	var wg sync.WaitGroup
	for k := 0; k < n; k++ {
		wg.Add(1)
		go func(k int) {
			defer wg.Done()
			i := &Issue{ProjectID: e.p.ID, Title: "t", StatusID: e.sts[0].ID, CreatedBy: model.NewId()}
			errs[k] = e.s.CreateIssue(e.ctx, i)
			nums[k] = i.Number
		}(k)
	}
	wg.Wait()
	for _, err := range errs {
		require.NoError(t, err)
	}
	sort.Slice(nums, func(a, b int) bool { return nums[a] < nums[b] })
	for k := 0; k < n; k++ {
		require.Equal(t, int64(k+1), nums[k])
	}
}

func TestIssueCreateValidation(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	other := e.project(t, "XYZ")
	otherSts := e.statuses(t, other)
	otherIssue := &Issue{ProjectID: other.ID, Title: "o", StatusID: otherSts[0].ID, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, otherIssue))

	mk := func(mut func(*Issue)) *Issue {
		i := &Issue{ProjectID: e.p.ID, Title: "t", StatusID: e.sts[0].ID, CreatedBy: model.NewId()}
		mut(i)
		return i
	}
	for name, i := range map[string]*Issue{
		"empty title":      mk(func(i *Issue) { i.Title = "" }),
		"blank title":      mk(func(i *Issue) { i.Title = "  \t " }),
		"long title":       mk(func(i *Issue) { i.Title = repeat("x", 257) }),
		"priority 5":       mk(func(i *Issue) { i.Priority = 5 }),
		"priority -1":      mk(func(i *Issue) { i.Priority = -1 }),
		"foreign status":   mk(func(i *Issue) { i.StatusID = otherSts[0].ID }),
		"unknown status":   mk(func(i *Issue) { i.StatusID = model.NewId() }),
		"bad assignee":     mk(func(i *Issue) { i.AssigneeID = "nope" }),
		"foreign parent":   mk(func(i *Issue) { i.ParentID = otherIssue.ID }),
		"unknown parent":   mk(func(i *Issue) { i.ParentID = model.NewId() }),
		"malformed parent": mk(func(i *Issue) { i.ParentID = "x" }),
	} {
		require.ErrorIs(t, e.s.CreateIssue(e.ctx, i), ErrInvalid, name)
	}
	// Failed creates must not burn project numbers.
	ok := e.issue(t, "first")
	require.Equal(t, int64(1), ok.Number)

	i := mk(func(i *Issue) { i.ProjectID = model.NewId() })
	require.ErrorIs(t, e.s.CreateIssue(e.ctx, i), ErrNotFound)
	require.NoError(t, e.s.DeleteProject(e.ctx, other.ID))
	i = &Issue{ProjectID: other.ID, Title: "t", StatusID: otherSts[0].ID, CreatedBy: model.NewId()}
	require.ErrorIs(t, e.s.CreateIssue(e.ctx, i), ErrNotFound)

	good := mk(func(i *Issue) {
		i.Title = "  padded  "
		i.Priority = 4
		i.AssigneeID = model.NewId()
		i.ParentID = ok.ID
	})
	require.NoError(t, e.s.CreateIssue(e.ctx, good))
	require.Equal(t, "padded", good.Title)
	require.Equal(t, int64(2), good.Number)
}

func TestIssueParentCycles(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	a, b, c := e.issue(t, "a"), e.issue(t, "b"), e.issue(t, "c")
	set := func(id, parent string) error {
		_, err := e.s.PatchIssue(e.ctx, id, IssuePatch{ParentID: &parent})
		return err
	}
	require.ErrorIs(t, set(a.ID, a.ID), ErrInvalid)
	require.NoError(t, set(a.ID, b.ID))
	require.ErrorIs(t, set(b.ID, a.ID), ErrInvalid)
	require.NoError(t, set(b.ID, c.ID))
	require.ErrorIs(t, set(c.ID, a.ID), ErrInvalid) // c -> a -> b -> c
	require.NoError(t, set(a.ID, ""))
	require.NoError(t, set(c.ID, a.ID))
	got, err := e.s.GetIssue(e.ctx, a.ID)
	require.NoError(t, err)
	require.Equal(t, "", got.ParentID)
}

func TestIssuePatch(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	other := e.project(t, "XYZ")
	otherSts := e.statuses(t, other)
	i := e.issue(t, "orig")
	before := i.UpdateAt

	title, prio, so, desc := "  new  ", 3, 2.5, "d"
	assignee := model.NewId()
	got, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{Title: &title, Priority: &prio, SortOrder: &so, Description: &desc, AssigneeID: &assignee, StatusID: &e.sts[2].ID})
	require.NoError(t, err)
	require.Equal(t, "new", got.Title)
	require.Equal(t, 3, got.Priority)
	require.Equal(t, 2.5, got.SortOrder)
	require.Equal(t, e.sts[2].ID, got.StatusID)
	require.GreaterOrEqual(t, got.UpdateAt, before)
	require.Equal(t, i.Number, got.Number)

	bad, empty := 5, " "
	_, err = e.s.PatchIssue(e.ctx, i.ID, IssuePatch{Priority: &bad})
	require.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.PatchIssue(e.ctx, i.ID, IssuePatch{Title: &empty})
	require.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.PatchIssue(e.ctx, i.ID, IssuePatch{StatusID: &otherSts[0].ID})
	require.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.PatchIssue(e.ctx, model.NewId(), IssuePatch{})
	require.ErrorIs(t, err, ErrNotFound)

	// A failed patch changes nothing.
	again, err := e.s.GetIssue(e.ctx, i.ID)
	require.NoError(t, err)
	require.Equal(t, "new", again.Title)
	require.Equal(t, 3, again.Priority)

	require.NoError(t, e.s.DeleteIssue(e.ctx, i.ID))
	_, err = e.s.PatchIssue(e.ctx, i.ID, IssuePatch{Title: &title})
	require.ErrorIs(t, err, ErrNotFound)
}

func TestIssueDeletedHidden(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "x")
	keep := e.issue(t, "keep")
	require.NoError(t, e.s.DeleteIssue(e.ctx, i.ID))

	_, err := e.s.GetIssue(e.ctx, i.ID)
	require.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.GetIssueByKey(e.ctx, e.team, "ABC-1")
	require.ErrorIs(t, err, ErrNotFound)
	list, err := e.s.ListIssues(e.ctx, e.p.ID, IssueFilter{})
	require.NoError(t, err)
	require.Len(t, list, 1)
	require.Equal(t, keep.ID, list[0].ID)
	require.ErrorIs(t, e.s.DeleteIssue(e.ctx, i.ID), ErrNotFound)

	// A deleted parent is rejected for new children.
	c := &Issue{ProjectID: e.p.ID, Title: "c", StatusID: e.sts[0].ID, CreatedBy: model.NewId(), ParentID: i.ID}
	require.ErrorIs(t, e.s.CreateIssue(e.ctx, c), ErrInvalid)
}

func TestIssueGetByKey(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i := e.issue(t, "one")
	got, err := e.s.GetIssueByKey(e.ctx, e.team, "ABC-1")
	require.NoError(t, err)
	require.Equal(t, i.ID, got.ID)

	_, err = e.s.GetIssueByKey(e.ctx, model.NewId(), "ABC-1")
	require.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.GetIssueByKey(e.ctx, e.team, "ABC-2")
	require.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.GetIssueByKey(e.ctx, e.team, "ZZZ-1")
	require.ErrorIs(t, err, ErrNotFound)
	for _, k := range []string{"AB12", "AB-", "ab-1", "AB-0", "AB--1", "", "A-1", "ABCDEF-1", "AB-1x", "AB-99999999999999999999"} {
		_, err = e.s.GetIssueByKey(e.ctx, e.team, k)
		require.ErrorIs(t, err, ErrInvalid, k)
	}

	require.NoError(t, e.s.DeleteProject(e.ctx, e.p.ID))
	_, err = e.s.GetIssueByKey(e.ctx, e.team, "ABC-1")
	require.ErrorIs(t, err, ErrNotFound)
}

func TestIssueListFiltersAndPaging(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	a1, a2 := model.NewId(), model.NewId()
	parent := e.issue(t, "parent")
	var made []*Issue
	for k := 0; k < 5; k++ {
		i := &Issue{ProjectID: e.p.ID, Title: "i", StatusID: e.sts[k%2].ID, CreatedBy: model.NewId(), SortOrder: float64(10 - k)}
		if k < 2 {
			i.AssigneeID = a1
		} else {
			i.AssigneeID = a2
		}
		if k == 4 {
			i.ParentID = parent.ID
		}
		require.NoError(t, e.s.CreateIssue(e.ctx, i))
		made = append(made, i)
	}
	list := func(f IssueFilter) []*Issue {
		out, err := e.s.ListIssues(e.ctx, e.p.ID, f)
		require.NoError(t, err)
		return out
	}

	all := list(IssueFilter{})
	require.Len(t, all, 6)
	require.Equal(t, parent.ID, all[0].ID) // sort_order 0 first
	require.Equal(t, made[4].ID, all[1].ID)
	require.Equal(t, made[0].ID, all[5].ID)

	require.Len(t, list(IssueFilter{AssigneeID: &a1}), 2)
	require.Len(t, list(IssueFilter{StatusID: &e.sts[1].ID}), 2)
	require.Len(t, list(IssueFilter{ParentID: &parent.ID}), 1)
	none := ""
	require.Len(t, list(IssueFilter{ParentID: &none}), 5)
	require.Len(t, list(IssueFilter{AssigneeID: &a2, StatusID: &e.sts[0].ID}), 2)

	p0 := list(IssueFilter{PerPage: 4})
	p1 := list(IssueFilter{PerPage: 4, Page: 1})
	require.Len(t, p0, 4)
	require.Len(t, p1, 2)
	require.Equal(t, all[4].ID, p1[0].ID)
	require.Empty(t, list(IssueFilter{PerPage: 4, Page: 5}))

	// Another project's issues never leak in.
	other, err := e.s.ListIssues(e.ctx, model.NewId(), IssueFilter{})
	require.NoError(t, err)
	require.Empty(t, other)
}

func TestIssuePerPageClamp(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	for k := 0; k < 3; k++ {
		e.issue(t, "i")
	}
	for _, pp := range []int{0, -5, 1000} {
		out, err := e.s.ListIssues(e.ctx, e.p.ID, IssueFilter{PerPage: pp, Page: -1})
		require.NoError(t, err)
		require.Len(t, out, 3)
	}
}
