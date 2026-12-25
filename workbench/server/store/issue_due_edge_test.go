package store

import (
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestIssueDueEdgeDays(t *testing.T) {
	e := newIssueEnv(t, "DUE")
	i := e.issue(t, "T")
	assert.Empty(t, i.DueDate)
	for _, day := range []string{"2000-01-01", "2000-02-29", "2024-02-29", "2023-02-28", "2026-12-31", "2099-12-31"} {
		_, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{DueDate: &day})
		require.NoError(t, err, day)
		got, err := e.s.GetIssue(e.ctx, i.ID)
		require.NoError(t, err)
		assert.Equal(t, day, got.DueDate)
	}
	for _, bad := range []string{
		"1999-12-31", "2100-01-01", "2100-02-29", "2023-02-29", "2024-02-30", "2024-04-31", "2024-13-01", "2024-00-10", "2024-01-00", "0000-00-00",
		"2024-2-1", "24-02-01", "02/01/2024", "20240201", "2024-02-01T00:00:00Z", " 2024-02-01", "2024-02-01 ", " ", "infinity", "now", "today", "2024-02-01\x00", "12024-02-01",
	} {
		title := "changed"
		_, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{DueDate: &bad, Title: &title})
		assert.ErrorIs(t, err, ErrInvalid, "%q", bad)
	}
	got, err := e.s.GetIssue(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, "2099-12-31", got.DueDate)
	assert.Equal(t, "T", got.Title, "a refused date keeps the rest of the patch out")
}

func TestIssueDueEdgeNothingWritten(t *testing.T) {
	e := newIssueEnv(t, "DUE")
	i := e.issue(t, "T")
	day, none := "2026-03-01", ""
	reset := func() { cardEdgeExec(t, e.s.db, `UPDATE wb_issues SET update_at = 1`) }

	reset()
	got, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{DueDate: &none, MilestoneID: &none, LabelIDs: &[]string{}})
	require.NoError(t, err)
	assert.EqualValues(t, 1, got.UpdateAt, "clearing what is empty")
	_, err = e.s.PatchIssue(e.ctx, i.ID, IssuePatch{DueDate: &day})
	require.NoError(t, err)
	reset()
	got, err = e.s.PatchIssue(e.ctx, i.ID, IssuePatch{DueDate: &day})
	require.NoError(t, err)
	assert.EqualValues(t, 1, got.UpdateAt)
	assert.Equal(t, 1, surveyEdgeInt(t, e.s, `SELECT count(*) FROM wb_issues WHERE update_at = 1`))

	// The same date next to a real change writes the change and keeps the date.
	title := "new"
	got, err = e.s.PatchIssue(e.ctx, i.ID, IssuePatch{DueDate: &day, Title: &title})
	require.NoError(t, err)
	assert.Equal(t, []string{"new", day}, []string{got.Title, got.DueDate})
	assert.Greater(t, got.UpdateAt, int64(1))
	_, err = e.s.PatchIssue(e.ctx, i.ID, IssuePatch{DueDate: &none})
	require.NoError(t, err)
	assert.Equal(t, 1, surveyEdgeInt(t, e.s, `SELECT count(*) FROM wb_issues WHERE due_date IS NULL`))
}

func TestIssueDueEdgeOneIssueOnly(t *testing.T) {
	e := newIssueEnv(t, "DUE")
	i, other := e.issue(t, "A"), e.issue(t, "B")
	day := "2026-03-01"
	_, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{DueDate: &day})
	require.NoError(t, err)
	got, err := e.s.GetIssue(e.ctx, other.ID)
	require.NoError(t, err)
	assert.Empty(t, got.DueDate)
	require.NoError(t, e.s.DeleteIssue(e.ctx, i.ID))
	_, err = e.s.PatchIssue(e.ctx, i.ID, IssuePatch{DueDate: &day})
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.PatchIssue(e.ctx, model.NewId(), IssuePatch{DueDate: &day})
	assert.ErrorIs(t, err, ErrNotFound)
}

// Two people who change different fields at once both keep their change.
func TestIssueDueEdgeWaitsForOtherEdit(t *testing.T) {
	e := newIssueEnv(t, "DUE")
	i := e.issue(t, "T")
	title := "new"
	require.NoError(t, itEdgeWaits(t, e.s, func() error {
		_, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{Title: &title})
		return err
	}, `UPDATE wb_issues SET due_date = '2026-03-01' WHERE id = $1`, i.ID))
	got, err := e.s.GetIssue(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{"new", "2026-03-01"}, []string{got.Title, got.DueDate})
}
