package store

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// itEdgeAdd returns the call that makes blocker block issue.
func (e *issueEnv) itEdgeAdd(issue, blocker *Issue) func() error {
	return func() error {
		_, err := e.s.AddIssueBlock(e.ctx, issue.ID, blocker.ID, model.NewId())
		return err
	}
}

// itEdgeLinked returns the ids in both link lists of an issue.
func (e *issueEnv) itEdgeLinked(t *testing.T, issue *Issue) (blockedBy, blocking []string) {
	t.Helper()
	b, err := e.s.ListIssueBlocks(e.ctx, issue.ID)
	require.NoError(t, err)
	for _, l := range b.BlockedBy {
		blockedBy = append(blockedBy, l.ID)
	}
	for _, l := range b.Blocking {
		blocking = append(blocking, l.ID)
	}
	return blockedBy, blocking
}

func TestIssueBlockEdgeLoopsOfAnyLength(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	xyz := e.project(t, "XYZ") // the chain crosses projects
	for _, n := range []int{2, 3, 4, 25} {
		chain := []*Issue{e.issue(t, "A")}
		for k := range n - 1 {
			chain = append(chain, e.itEdgeIn(t, []*Project{e.p, xyz}[k%2]))
			e.block(t, chain[k], chain[k+1])
		}
		err := e.itEdgeAdd(chain[n-1], chain[0])()
		assert.ErrorIs(t, err, ErrInvalid, n)
		assert.ErrorContains(t, err, "loop", n)
		// Shortcuts in the same direction are no loop.
		if n > 2 {
			e.block(t, chain[0], chain[n-1])
		}
		// With a link in the middle gone, neither is the way back.
		require.NoError(t, e.s.RemoveIssueBlock(e.ctx, chain[0].ID, chain[1].ID))
		if n > 2 {
			require.NoError(t, e.s.RemoveIssueBlock(e.ctx, chain[0].ID, chain[n-1].ID))
		}
		require.NoError(t, e.itEdgeAdd(chain[n-1], chain[0])(), n)
	}
}

func TestIssueBlockEdgeDeletedInTheChain(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	xyz := e.project(t, "XYZ")
	a, b, c := e.issue(t, "A"), e.itEdgeIn(t, xyz), e.issue(t, "C")
	e.block(t, a, b)
	e.block(t, b, c)
	require.ErrorIs(t, e.itEdgeAdd(c, a)(), ErrInvalid)
	require.NoError(t, e.s.DeleteProject(e.ctx, xyz.ID))
	blockedBy, blocking := e.itEdgeLinked(t, a)
	assert.Empty(t, append(blockedBy, blocking...))
	_, blocking = e.itEdgeLinked(t, c)
	assert.Empty(t, blocking)
	require.NoError(t, e.itEdgeAdd(c, a)())

	assert.ErrorIs(t, e.itEdgeAdd(a, b)(), ErrInvalid, "a blocker in a deleted project")
	assert.ErrorIs(t, e.itEdgeAdd(b, a)(), ErrNotFound, "an issue in a deleted project")
	_, err := e.s.ListIssueBlocks(e.ctx, b.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	d := e.issue(t, "D")
	require.NoError(t, e.s.DeleteIssue(e.ctx, d.ID))
	assert.ErrorIs(t, e.itEdgeAdd(a, d)(), ErrInvalid, "a deleted blocker")
	assert.ErrorIs(t, e.itEdgeAdd(d, a)(), ErrNotFound, "a deleted issue")
}

// Neither a net with millions of paths nor a loop already in the data keeps the
// check running.
func TestIssueBlockEdgeCheckAlwaysEnds(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	link := `INSERT INTO wb_issue_blocks VALUES ($1, $2, $1, 1)`
	first := []*Issue{e.issue(t, "l"), e.issue(t, "r")}
	last := first
	for range 30 {
		next := []*Issue{e.issue(t, "l"), e.issue(t, "r")}
		for _, from := range last {
			for _, to := range next {
				cardEdgeExec(t, e.s.db, link, from.ID, to.ID)
			}
		}
		last = next
	}
	// The deadline also stops the query in the database.
	ctx, cancel := context.WithTimeout(e.ctx, budget(15*time.Second))
	defer cancel()
	_, err := e.s.AddIssueBlock(ctx, last[0].ID, first[0].ID, model.NewId())
	require.ErrorIs(t, err, ErrInvalid)
	cardEdgeExec(t, e.s.db, link, last[0].ID, last[1].ID)
	cardEdgeExec(t, e.s.db, link, last[1].ID, last[0].ID)
	extra := e.issue(t, "x")
	_, err = e.s.AddIssueBlock(ctx, extra.ID, first[0].ID, model.NewId())
	assert.NoError(t, err)
}

func TestIssueBlockEdgeBadIDs(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	a, b := e.issue(t, "A"), e.issue(t, "B")
	for _, id := range []string{"", "bad", b.ID + " ", strings.ToUpper(b.ID), "ABC-2", strings.Repeat("a", 5000), a.ID} {
		_, err := e.s.AddIssueBlock(e.ctx, a.ID, id, model.NewId())
		assert.ErrorIs(t, err, ErrInvalid, "%q", id)
	}
	_, err := e.s.AddIssueBlock(e.ctx, a.ID, b.ID, "")
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Zero(t, countRows(t, e.s, "wb_issue_blocks"))
}

// The blocker comes from the request body as it is; JSON can carry a NUL.
func TestIssueBlockEdgeBlockerWithNUL(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	_, err := e.s.AddIssueBlock(e.ctx, e.issue(t, "A").ID, "a\x00b", model.NewId())
	assert.ErrorIs(t, err, ErrInvalid)
}

func TestIssueBlockEdgeOtherTeam(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	a := e.issue(t, "A")
	abroad := newProject(model.NewId(), "ABC") // the same key in another team
	require.NoError(t, e.s.CreateProject(e.ctx, abroad))
	far := e.itEdgeIn(t, abroad)
	assert.ErrorIs(t, e.itEdgeAdd(a, far)(), ErrInvalid)
	assert.ErrorIs(t, e.itEdgeAdd(far, a)(), ErrInvalid)
	assert.Zero(t, countRows(t, e.s, "wb_issue_blocks"))
}

// 20 live blockers for one issue; a blocker may block any number.
func TestIssueBlockEdgeCapCounts(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	xyz := e.project(t, "XYZ")
	a, b := e.issue(t, "A"), e.issue(t, "B")
	e.block(t, a, e.itEdgeIn(t, xyz))
	gone := e.issue(t, "gone")
	e.block(t, a, gone)
	var want []string
	for range 18 {
		blocker := e.issue(t, "x")
		e.block(t, a, blocker)
		want = append(want, blocker.ID)
	}
	assert.ErrorIs(t, e.itEdgeAdd(a, b)(), ErrConflict)
	e.block(t, b, e.issue(t, "y")) // another issue has its own 20
	require.NoError(t, e.s.DeleteIssue(e.ctx, gone.ID))
	require.NoError(t, e.s.DeleteProject(e.ctx, xyz.ID))
	got, _ := e.itEdgeLinked(t, a)
	assert.ElementsMatch(t, want, got)

	// 18 are left: of four at once, two fit.
	var calls []func() error
	for range 4 {
		calls = append(calls, e.itEdgeAdd(a, e.issue(t, "z")))
	}
	assert.Equal(t, 2, surveyEdgeWins(t, surveyEdgeAtOnce(t, calls...), ErrConflict))
	got, _ = e.itEdgeLinked(t, a)
	assert.Len(t, got, 20)
}

func TestIssueBlockEdgeBlockingListIsCut(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	a := e.issue(t, "A")
	var first string
	for n := range 101 {
		i := e.issue(t, "x")
		e.block(t, i, a)
		if n == 0 {
			first = i.ID
		}
		cardEdgeExec(t, e.s.db, `UPDATE wb_issue_blocks SET create_at = $2 WHERE issue_id = $1`, i.ID, n+1)
	}
	_, blocking := e.itEdgeLinked(t, a)
	require.Len(t, blocking, 100)
	assert.Equal(t, first, blocking[0], "oldest link first")
}

func TestIssueBlockEdgeRaces(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	xyz := e.project(t, "XYZ")
	for range 5 {
		a, b, c := e.issue(t, "A"), e.itEdgeIn(t, xyz), e.issue(t, "C")
		errs := surveyEdgeAtOnce(t, e.itEdgeAdd(a, b), e.itEdgeAdd(b, c), e.itEdgeAdd(c, a))
		assert.Equal(t, 2, surveyEdgeWins(t, errs, ErrInvalid), "a loop of three")

		x, y := e.issue(t, "X"), e.issue(t, "Y")
		added := make([]bool, 3)
		var calls []func() error
		for n := range added {
			calls = append(calls, func() (err error) {
				added[n], err = e.s.AddIssueBlock(e.ctx, x.ID, y.ID, model.NewId())
				return err
			})
		}
		assert.Equal(t, 3, surveyEdgeWins(t, surveyEdgeAtOnce(t, calls...), ErrInvalid))
		assert.ElementsMatch(t, []bool{true, false, false}, added, "the same link three times")
	}
}

func TestIssueBlockEdgeRemoveAndStatus(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	a, b, c := e.issue(t, "A"), e.issue(t, "B"), e.issue(t, "C")
	e.block(t, a, b)
	e.block(t, a, c)
	assert.ErrorIs(t, e.s.RemoveIssueBlock(e.ctx, b.ID, a.ID), ErrNotFound, "the other way round")
	assert.ErrorIs(t, e.s.RemoveIssueBlock(e.ctx, b.ID, c.ID), ErrNotFound)
	require.NoError(t, e.s.RemoveIssueBlock(e.ctx, a.ID, b.ID))
	got, _ := e.itEdgeLinked(t, a)
	assert.Equal(t, []string{c.ID}, got)
	e.block(t, a, b)

	// A link stops nothing: a blocked issue can be finished, and says so.
	var done *Status
	for _, st := range e.sts {
		if st.Category == "completed" {
			done = st
		}
	}
	require.NotNil(t, done)
	closed, err := e.s.PatchIssue(e.ctx, a.ID, IssuePatch{StatusID: &done.ID})
	require.NoError(t, err)
	links, err := e.s.ListIssueBlocks(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, []*LinkedIssue{{ID: a.ID, Key: "ABC-1", Title: "A", StatusName: done.Name, StatusCategory: "completed"}}, links.Blocking)
	require.NoError(t, e.s.RemoveIssueBlock(e.ctx, a.ID, c.ID))
	after, err := e.s.GetIssue(e.ctx, a.ID)
	require.NoError(t, err)
	assert.Equal(t, closed.UpdateAt, after.UpdateAt)
}
