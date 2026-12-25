package store

import (
	"errors"
	"slices"
	"strconv"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func (e *issueEnv) labels(t *testing.T, n int) []string {
	t.Helper()
	ids := []string{}
	for k := range n {
		l := &Label{TeamID: e.team, Name: "l" + strconv.Itoa(k), Color: "#ff0000", CreatedBy: model.NewId()}
		require.NoError(t, e.s.CreateLabel(e.ctx, l))
		ids = append(ids, l.ID)
	}
	slices.Sort(ids)
	return ids
}

func (e *issueEnv) get(t *testing.T, id string) *Issue {
	t.Helper()
	i, err := e.s.GetIssue(e.ctx, id)
	require.NoError(t, err)
	return i
}

func TestIssueBulkPatch(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	a, b := e.issue(t, "A"), e.issue(t, "B")
	labels := e.labels(t, 2)
	status, priority, user, due := e.sts[1].ID, 2, model.NewId(), "2030-01-02"
	_, err := e.s.PatchIssue(e.ctx, b.ID, IssuePatch{StatusID: &status, Priority: &priority, AssigneeID: &user, DueDate: &due, LabelIDs: &[]string{labels[0]}})
	require.NoError(t, err)
	unchanged := e.get(t, b.ID)

	got, err := e.s.BulkPatchIssues(e.ctx, e.p.ID, []string{b.ID, a.ID, b.ID}, BulkIssuePatch{
		StatusID: &status, Priority: &priority, AssigneeID: &user, DueDate: &due, AddLabelIDs: []string{labels[0]}, RemoveLabelIDs: []string{labels[1]},
	})
	require.NoError(t, err)
	require.Len(t, got, 2)
	assert.False(t, got[0].Changed)
	assert.Equal(t, unchanged, got[0].Before)
	assert.Equal(t, unchanged, got[0].After)
	assert.Equal(t, unchanged, e.get(t, b.ID))
	assert.True(t, got[1].Changed)
	assert.Equal(t, a, got[1].Before)
	assert.Equal(t, e.get(t, a.ID), got[1].After)
	assert.Equal(t, status, got[1].After.StatusID)
	assert.Equal(t, priority, got[1].After.Priority)
	assert.Equal(t, user, got[1].After.AssigneeID)
	assert.Equal(t, due, got[1].After.DueDate)
	assert.Equal(t, []string{labels[0]}, got[1].After.LabelIDs)
}

func TestIssueBulkAllOrNothing(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	a, gone := e.issue(t, "A"), e.issue(t, "gone")
	require.NoError(t, e.s.DeleteIssue(e.ctx, gone.ID))
	other := e.project(t, "XYZ")
	foreign := &Issue{ProjectID: other.ID, Title: "F", StatusID: e.statuses(t, other)[0].ID, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, foreign))
	labels := e.labels(t, maxIssueLabels+1)
	full := e.issue(t, "full")
	twenty := labels[:maxIssueLabels]
	_, err := e.s.PatchIssue(e.ctx, full.ID, IssuePatch{LabelIDs: &twenty})
	require.NoError(t, err)

	priority := 3
	for _, id := range []string{gone.ID, foreign.ID, model.NewId()} {
		_, err = e.s.BulkPatchIssues(e.ctx, e.p.ID, []string{a.ID, id}, BulkIssuePatch{Priority: &priority})
		assert.ErrorIs(t, err, ErrNotFound)
	}
	_, err = e.s.BulkPatchIssues(e.ctx, e.p.ID, []string{a.ID, full.ID}, BulkIssuePatch{Priority: &priority, AddLabelIDs: labels[maxIssueLabels:]})
	assert.ErrorIs(t, err, ErrInvalid)
	// The second issue fails on a status of another project after the first was written.
	status := e.statuses(t, other)[0].ID
	_, err = e.s.BulkPatchIssues(e.ctx, e.p.ID, []string{a.ID, full.ID}, BulkIssuePatch{StatusID: &status})
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Equal(t, a, e.get(t, a.ID))

	nul, five, date := "a\x00", 5, "1999-01-01"
	for name, p := range map[string]BulkIssuePatch{
		"empty":     {},
		"no labels": {AddLabelIDs: []string{}},
		"status":    {StatusID: &nul},
		"priority":  {Priority: &five},
		"assignee":  {AssigneeID: &nul},
		"milestone": {MilestoneID: &nul},
		"component": {ComponentID: &nul},
		"due":       {DueDate: &date},
		"add":       {AddLabelIDs: []string{nul}},
		"remove":    {RemoveLabelIDs: []string{nul}},
		"both":      {AddLabelIDs: labels[:1], RemoveLabelIDs: labels[:1]},
	} {
		_, err = e.s.BulkPatchIssues(e.ctx, e.p.ID, []string{a.ID}, p)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	many := []string{}
	for range maxBulkIssues + 1 {
		many = append(many, model.NewId())
	}
	for _, ids := range [][]string{nil, many, {nul}} {
		_, err = e.s.BulkPatchIssues(e.ctx, e.p.ID, ids, BulkIssuePatch{Priority: &priority})
		assert.ErrorIs(t, err, ErrInvalid)
	}
	_, err = e.s.BulkPatchIssues(e.ctx, nul, []string{a.ID}, BulkIssuePatch{Priority: &priority})
	assert.ErrorIs(t, err, ErrInvalid)
}

func TestIssueBulkRaces(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	ids := []string{}
	for k := range 10 {
		ids = append(ids, e.issue(t, strconv.Itoa(k)).ID)
	}
	reversed := slices.Clone(ids)
	slices.Reverse(reversed)
	labels := e.labels(t, 2)
	for round := range 10 {
		errs := make(chan error, 2)
		for n, list := range [][]string{ids, reversed} {
			go func() {
				_, err := e.s.BulkPatchIssues(e.ctx, e.p.ID, list, BulkIssuePatch{AddLabelIDs: labels[n : n+1], RemoveLabelIDs: labels[1-n : 2-n]})
				errs <- err
			}()
		}
		for range 2 {
			if err := <-errs; err != nil {
				require.True(t, errors.Is(err, ErrRetry), "round %d: %v", round, err)
			}
		}
		require.Len(t, e.get(t, ids[0]).LabelIDs, 1)
		require.Equal(t, e.get(t, ids[0]).LabelIDs, e.get(t, ids[9]).LabelIDs)

		priority, title := round%4+1, "t"+strconv.Itoa(round)
		go func() {
			_, err := e.s.BulkPatchIssues(e.ctx, e.p.ID, ids, BulkIssuePatch{Priority: &priority})
			errs <- err
		}()
		go func() {
			_, err := e.s.PatchIssue(e.ctx, ids[5], IssuePatch{Title: &title})
			errs <- err
		}()
		require.NoError(t, <-errs)
		require.NoError(t, <-errs)
		got := e.get(t, ids[5])
		require.Equal(t, priority, got.Priority)
		require.Equal(t, title, got.Title)
	}
}
