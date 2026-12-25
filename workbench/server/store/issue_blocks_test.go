package store

import (
	"strconv"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func (e *issueEnv) block(t *testing.T, issue, blocker *Issue) {
	t.Helper()
	added, err := e.s.AddIssueBlock(e.ctx, issue.ID, blocker.ID, model.NewId())
	require.NoError(t, err)
	require.True(t, added)
}

func TestIssueBlockAddListRemove(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	a, b := e.issue(t, "A"), e.issue(t, "B")
	other := e.project(t, "XYZ")
	c := &Issue{ProjectID: other.ID, Title: "C", StatusID: e.statuses(t, other)[0].ID, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, c))

	e.block(t, a, c)
	added, err := e.s.AddIssueBlock(e.ctx, a.ID, c.ID, model.NewId())
	require.NoError(t, err)
	assert.False(t, added)

	got, err := e.s.ListIssueBlocks(e.ctx, a.ID)
	require.NoError(t, err)
	st := e.statuses(t, other)[0]
	assert.Equal(t, []*LinkedIssue{{ID: c.ID, Key: "XYZ-1", Title: "C", StatusName: st.Name, StatusCategory: st.Category}}, got.BlockedBy)
	assert.NotNil(t, got.Blocking)
	assert.Empty(t, got.Blocking)
	got, err = e.s.ListIssueBlocks(e.ctx, c.ID)
	require.NoError(t, err)
	require.Len(t, got.Blocking, 1)
	assert.Equal(t, a.ID, got.Blocking[0].ID)

	require.NoError(t, e.s.RemoveIssueBlock(e.ctx, a.ID, c.ID))
	assert.ErrorIs(t, e.s.RemoveIssueBlock(e.ctx, a.ID, c.ID), ErrNotFound)

	_, err = e.s.AddIssueBlock(e.ctx, a.ID, a.ID, model.NewId())
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.AddIssueBlock(e.ctx, a.ID, model.NewId(), model.NewId())
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.AddIssueBlock(e.ctx, model.NewId(), a.ID, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)

	abroad := newProject(model.NewId(), "FAR")
	require.NoError(t, e.s.CreateProject(e.ctx, abroad))
	far := &Issue{ProjectID: abroad.ID, Title: "F", StatusID: e.statuses(t, abroad)[0].ID, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, far))
	_, err = e.s.AddIssueBlock(e.ctx, b.ID, far.ID, model.NewId())
	assert.ErrorIs(t, err, ErrInvalid)
}

func TestIssueBlockLoopsAndDeletedIssues(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	a, b, c := e.issue(t, "A"), e.issue(t, "B"), e.issue(t, "C")
	e.block(t, a, b)
	_, err := e.s.AddIssueBlock(e.ctx, b.ID, a.ID, model.NewId())
	assert.ErrorIs(t, err, ErrInvalid)
	e.block(t, b, c)
	_, err = e.s.AddIssueBlock(e.ctx, c.ID, a.ID, model.NewId())
	assert.ErrorIs(t, err, ErrInvalid)

	// A deleted issue leaves both lists and no longer closes the chain.
	require.NoError(t, e.s.DeleteIssue(e.ctx, b.ID))
	for _, id := range []string{a.ID, c.ID} {
		got, listErr := e.s.ListIssueBlocks(e.ctx, id)
		require.NoError(t, listErr)
		assert.Empty(t, got.BlockedBy)
		assert.Empty(t, got.Blocking)
	}
	e.block(t, c, a)
	_, err = e.s.ListIssueBlocks(e.ctx, b.ID)
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestIssueBlockCap(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	a := e.issue(t, "A")
	var last *Issue
	for n := range maxBlockers {
		last = e.issue(t, strconv.Itoa(n))
		e.block(t, a, last)
	}
	extra := e.issue(t, "extra")
	_, err := e.s.AddIssueBlock(e.ctx, a.ID, extra.ID, model.NewId())
	assert.ErrorIs(t, err, ErrConflict)
	added, err := e.s.AddIssueBlock(e.ctx, a.ID, last.ID, model.NewId())
	require.NoError(t, err)
	assert.False(t, added)

	// A deleted blocker does not count.
	require.NoError(t, e.s.DeleteIssue(e.ctx, last.ID))
	e.block(t, a, extra)
}

func TestIssueBlockLoopRace(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	for range 20 {
		a, b := e.issue(t, "A"), e.issue(t, "B")
		errs := make(chan error, 2)
		for _, pair := range [][2]string{{a.ID, b.ID}, {b.ID, a.ID}} {
			go func() {
				_, err := e.s.AddIssueBlock(e.ctx, pair[0], pair[1], model.NewId())
				errs <- err
			}()
		}
		first, second := <-errs, <-errs
		if first != nil {
			first, second = second, first
		}
		require.NoError(t, first)
		require.ErrorIs(t, second, ErrInvalid)
	}
}
