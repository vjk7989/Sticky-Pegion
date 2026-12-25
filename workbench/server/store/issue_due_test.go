package store

import (
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestIssueDueDateSetChangeClear(t *testing.T) {
	e := newIssueEnv(t, "DUE")
	me := model.NewId()
	i := &Issue{ProjectID: e.p.ID, Title: "needle", StatusID: e.sts[0].ID, AssigneeID: me, CreatedBy: me}
	require.NoError(t, e.s.CreateIssue(e.ctx, i))

	patch := func(v string) *Issue {
		t.Helper()
		_, err := e.s.db.Exec(`UPDATE wb_issues SET update_at = 1 WHERE id = $1`, i.ID)
		require.NoError(t, err)
		got, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{DueDate: &v})
		require.NoError(t, err)
		return got
	}

	for _, v := range []string{"2000-01-01", "2099-12-31", "2024-02-29"} {
		got := patch(v)
		assert.Equal(t, v, got.DueDate)
		assert.Greater(t, got.UpdateAt, int64(1))
	}
	same := patch("2024-02-29")
	assert.Equal(t, int64(1), same.UpdateAt, "unchanged writes nothing")

	byID, err := e.s.GetIssue(e.ctx, i.ID)
	require.NoError(t, err)
	byKey, err := e.s.GetIssueByKey(e.ctx, e.team, "DUE-1")
	require.NoError(t, err)
	list, err := e.s.ListIssues(e.ctx, e.p.ID, IssueFilter{})
	require.NoError(t, err)
	found, err := e.s.SearchIssues(e.ctx, e.team, "needle", 0, 0)
	require.NoError(t, err)
	mine, err := e.s.ListAssignedIssues(e.ctx, e.team, me)
	require.NoError(t, err)
	require.Len(t, list, 1)
	require.Len(t, found, 1)
	require.Len(t, mine, 1)
	for _, got := range []*Issue{byID, byKey, list[0], found[0], &mine[0].Issue} {
		assert.Equal(t, "2024-02-29", got.DueDate)
	}

	// Another field leaves the date alone.
	title := "new"
	got, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{Title: &title})
	require.NoError(t, err)
	assert.Equal(t, "2024-02-29", got.DueDate)

	for _, bad := range []string{"2024-02-30", "1999-12-31", "2100-01-01", "2024-2-1", "tomorrow"} {
		_, err = e.s.PatchIssue(e.ctx, i.ID, IssuePatch{DueDate: &bad})
		assert.ErrorIs(t, err, ErrInvalid, bad)
	}

	cleared := patch("")
	assert.Empty(t, cleared.DueDate)
	assert.Greater(t, cleared.UpdateAt, int64(1))
	byID, err = e.s.GetIssue(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Empty(t, byID.DueDate)
}
