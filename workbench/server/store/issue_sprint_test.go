package store

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// sprintEnv has sprints on from 2 March 2026; it returns the current and next.
func sprintEnv(t *testing.T) (*issueEnv, *Sprint, *Sprint) {
	t.Helper()
	e := newIssueEnv(t, "ABC")
	require.NoError(t, e.s.EnableSprints(e.ctx, e.p.ID, model.NewId(), 1, "2026-03-02", "UTC", at(t, "UTC", "2026-03-02 09:00")))
	sps := e.sprints(t)
	return e, sps[0], sps[1]
}

func TestIssueSprintPatch(t *testing.T) {
	e, cur, next := sprintEnv(t)
	i := e.issue(t, "a")
	got, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{SprintID: &cur.ID})
	require.NoError(t, err)
	assert.Equal(t, cur.ID, got.SprintID)
	read, err := e.s.GetIssue(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, got, read)

	other := e.project(t, "XYZ")
	require.NoError(t, e.s.EnableSprints(e.ctx, other.ID, model.NewId(), 1, "2026-03-02", "UTC", at(t, "UTC", "2026-03-02 09:00")))
	foreign, err := e.s.GetSprints(e.ctx, other.ID)
	require.NoError(t, err)

	_, err = e.s.RollSprints(e.ctx, e.p.ID, cur.EndAt)
	require.NoError(t, err)
	// The issue moved on; put a finished one in the closed sprint.
	old := e.sprintIssue(t, stDone, cur.ID)
	for name, id := range map[string]string{"bad": "a\x00", "unknown": model.NewId(), "foreign": foreign.Items[0].ID, "closed": cur.ID} {
		_, err = e.s.PatchIssue(e.ctx, i.ID, IssuePatch{SprintID: &id})
		assert.ErrorIs(t, err, ErrInvalid, name)
	}

	// Its own closed sprint: other fields can change, re-sending is no change.
	got, err = e.s.PatchIssue(e.ctx, old.ID, IssuePatch{SprintID: &cur.ID})
	require.NoError(t, err)
	assert.Equal(t, int64(1), got.UpdateAt)
	got, err = e.s.PatchIssue(e.ctx, old.ID, IssuePatch{Title: ptr("renamed"), SprintID: &cur.ID})
	require.NoError(t, err)
	assert.Equal(t, cur.ID, got.SprintID)
	assert.Equal(t, "renamed", got.Title)
	got, err = e.s.PatchIssue(e.ctx, old.ID, IssuePatch{SprintID: ptr("")})
	require.NoError(t, err)
	assert.Empty(t, got.SprintID)
	assert.Empty(t, e.sprintOf(t, old))
	got, err = e.s.PatchIssue(e.ctx, old.ID, IssuePatch{SprintID: &next.ID})
	require.NoError(t, err)
	assert.Equal(t, next.ID, got.SprintID)

	created := &Issue{ProjectID: e.p.ID, Title: "new", StatusID: e.sts[0].ID, CreatedBy: model.NewId(), SprintID: next.ID}
	require.NoError(t, e.s.CreateIssue(e.ctx, created))
	assert.Empty(t, created.SprintID)
	assert.Empty(t, e.sprintOf(t, created))
}

func TestIssueSprintBulk(t *testing.T) {
	e, cur, next := sprintEnv(t)
	a, b := e.issue(t, "a"), e.sprintIssue(t, stDone, cur.ID)
	ids := []string{a.ID, b.ID}

	got, err := e.s.BulkPatchIssues(e.ctx, e.p.ID, ids, BulkIssuePatch{SprintID: &cur.ID})
	require.NoError(t, err)
	assert.True(t, got[0].Changed)
	assert.False(t, got[1].Changed)
	assert.Equal(t, cur.ID, e.sprintOf(t, a))

	_, err = e.s.RollSprints(e.ctx, e.p.ID, cur.EndAt)
	require.NoError(t, err)
	// a moved on, b stayed: the closed sprint would change a, so nothing changes.
	_, err = e.s.BulkPatchIssues(e.ctx, e.p.ID, ids, BulkIssuePatch{SprintID: &cur.ID, Priority: new(int(2))})
	assert.ErrorIs(t, err, ErrInvalid)
	read, err := e.s.GetIssue(e.ctx, b.ID)
	require.NoError(t, err)
	assert.Zero(t, read.Priority)
	_, err = e.s.BulkPatchIssues(e.ctx, e.p.ID, ids, BulkIssuePatch{SprintID: ptr("x")})
	assert.ErrorIs(t, err, ErrInvalid)

	got, err = e.s.BulkPatchIssues(e.ctx, e.p.ID, ids, BulkIssuePatch{SprintID: ptr("")})
	require.NoError(t, err)
	assert.Equal(t, next.ID, got[0].Before.SprintID)
	assert.Empty(t, e.sprintOf(t, a))
	assert.Empty(t, e.sprintOf(t, b))
}

// Issues are patched into the current and the next sprint while the sprints
// roll over or turn off. None may end in a closed or deleted sprint.
func TestIssueSprintPatchRaces(t *testing.T) {
	for name, change := range map[string]func(e *issueEnv, ctx context.Context, cur *Sprint) error{
		"rollover": func(e *issueEnv, ctx context.Context, cur *Sprint) error {
			_, err := e.s.RollSprints(ctx, e.p.ID, cur.EndAt)
			return err
		},
		"turn off": func(e *issueEnv, ctx context.Context, cur *Sprint) error {
			return e.s.DisableSprints(ctx, e.p.ID, cur.StartAt+1)
		},
	} {
		t.Run(name, func(t *testing.T) {
			for range 5 {
				e, cur, next := sprintEnv(t)
				ctx, cancel := context.WithTimeout(e.ctx, budget(30*time.Second))
				defer cancel()
				var issues []*Issue
				for range 8 {
					issues = append(issues, e.issue(t, "r"))
				}
				var wg sync.WaitGroup
				patchErrs := make([]error, len(issues))
				for n, i := range issues {
					to := []string{cur.ID, next.ID}[n%2]
					wg.Go(func() { _, patchErrs[n] = e.s.PatchIssue(ctx, i.ID, IssuePatch{SprintID: &to}) })
				}
				var changeErr error
				wg.Go(func() {
					// A lost deadlock writes nothing; the ticker tries again.
					for changeErr = change(e, ctx, cur); errors.Is(changeErr, ErrRetry); {
						changeErr = change(e, ctx, cur)
					}
				})
				wg.Wait()
				require.NoError(t, changeErr)
				for _, err := range patchErrs {
					if err != nil && !errors.Is(err, ErrRetry) {
						assert.ErrorIs(t, err, ErrInvalid)
					}
				}
				var stranded int
				require.NoError(t, e.s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM wb_issues i WHERE i.project_id = $1 AND i.sprint_id <> ''
					AND NOT EXISTS (SELECT 1 FROM wb_sprints s WHERE s.id = i.sprint_id AND s.closed_at = 0)`, e.p.ID).Scan(&stranded))
				assert.Zero(t, stranded)
			}
		})
	}
}
