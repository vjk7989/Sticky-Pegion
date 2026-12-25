package store

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// sprintEdgePast has sprints on, rolled over once: one closed, one current and
// one next sprint.
func sprintEdgePast(t *testing.T) (e *issueEnv, closed, cur, next *Sprint) {
	t.Helper()
	e = sprintEdgeEnv(t)
	sps := e.sprintEdgeOn(t, e.p, 1, "2026-03-02", "UTC")
	_, err := e.s.RollSprints(e.ctx, e.p.ID, sps[0].EndAt)
	require.NoError(t, err)
	all := e.sprintEdgeAll(t, e.p)
	require.Len(t, all, 3)
	return e, all[0], all[1], all[2]
}

func (e *issueEnv) sprintEdgePatch(i *Issue, p IssuePatch) func() error {
	return func() error {
		_, err := e.s.PatchIssue(e.ctx, i.ID, p)
		return err
	}
}

// ---- values ----

func TestIssueSprintEdgeRefused(t *testing.T) {
	e, closed, cur, next := sprintEdgePast(t)
	other := e.project(t, "XYZ")
	foreign := e.sprintEdgeOn(t, other, 1, "2026-03-02", "UTC")
	// A sprint that was deleted when its project turned them off.
	third := e.project(t, "THR")
	gone := e.sprintEdgeOn(t, third, 1, "2026-03-02", "UTC")
	require.NoError(t, e.s.DisableSprints(e.ctx, third.ID, gone[0].StartAt+1))
	thirds := e.itEdgeIn(t, third)
	none, inCur, inClosed := e.issue(t, "none"), e.sprintIssue(t, stTodo, cur.ID), e.sprintIssue(t, stDone, closed.ID)
	before := e.sprintEdgeDump(t)
	bad := map[string]string{
		"foreign": foreign[0].ID, "unknown": model.NewId(), "project id": e.p.ID, "nul": "a\x00", "nul 26": cur.ID[:25] + "\x00", "space": " ", "padded": cur.ID + " ",
		"short": cur.ID[:25], "long": cur.ID + "a", "word": "current", "quote": "' OR 1=1 --", "deleted": gone[1].ID, "bad utf-8": "\xff",
	}
	for name, id := range bad {
		for _, i := range []*Issue{none, inCur, inClosed} {
			for _, p := range []IssuePatch{{SprintID: &id}, {SprintID: &id, Title: edgePtr("new"), Priority: edgePtr(2), StatusID: &e.sts[0].ID, DueDate: edgePtr("2030-01-01")}} {
				_, err := e.s.PatchIssue(e.ctx, i.ID, p)
				require.ErrorIs(t, err, ErrInvalid, name)
				assert.ErrorContains(t, err, "sprint", name)
			}
		}
	}
	for _, i := range []*Issue{none, inCur} {
		err := e.sprintEdgePatch(i, IssuePatch{SprintID: &closed.ID, Title: edgePtr("new")})()
		assert.ErrorIs(t, err, ErrInvalid, "closed")
		assert.ErrorContains(t, err, "sprint")
	}
	// The project of the issue counts, also when that one has no sprints on.
	for _, id := range []string{cur.ID, gone[0].ID, gone[1].ID} {
		assert.ErrorIs(t, e.sprintEdgePatch(thirds, IssuePatch{SprintID: &id})(), ErrInvalid)
	}
	// A good sprint next to a bad other field, and the other way round.
	for name, p := range map[string]IssuePatch{
		"title": {SprintID: &next.ID, Title: edgePtr(" ")}, "status": {SprintID: &next.ID, StatusID: &thirds.StatusID}, "milestone": {SprintID: &next.ID, MilestoneID: edgePtr(model.NewId())},
		"label": {SprintID: &next.ID, LabelIDs: &[]string{model.NewId()}}, "due": {SprintID: &next.ID, DueDate: edgePtr("1999-01-01")},
	} {
		assert.ErrorIs(t, e.sprintEdgePatch(none, p)(), ErrInvalid, name)
	}
	assert.Empty(t, sprintEdgeChanged(before, e.sprintEdgeDump(t)), "nothing at all is written")

	deleted := e.issue(t, "deleted")
	require.NoError(t, e.s.DeleteIssue(e.ctx, deleted.ID))
	for _, id := range []string{"", cur.ID, closed.ID} {
		assert.ErrorIs(t, e.sprintEdgePatch(deleted, IssuePatch{SprintID: &id})(), ErrNotFound)
	}
}

// Into each open sprint, out, back in; and every way to read an issue shows it.
func TestIssueSprintEdgeMoves(t *testing.T) {
	e, _, cur, next := sprintEdgePast(t)
	user := model.NewId()
	i, bystander := e.issue(t, "a"), e.sprintIssue(t, stTodo, cur.ID)
	_, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{AssigneeID: &user, DueDate: edgePtr("2030-01-01"), LabelIDs: &[]string{e.labels(t, 1)[0]}})
	require.NoError(t, err)
	for _, to := range []string{cur.ID, next.ID, "", next.ID, cur.ID, ""} {
		cardEdgeExec(t, e.s.db, `UPDATE wb_issues SET update_at = 1`)
		before := e.sprintEdgeDump(t)
		want := e.get(t, i.ID)
		got, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{SprintID: &to})
		require.NoError(t, err)
		assert.Equal(t, to, got.SprintID)
		assert.Greater(t, got.UpdateAt, int64(1))
		want.SprintID, want.UpdateAt = to, got.UpdateAt
		assert.Equal(t, want, got, "nothing else moves")
		assert.Equal(t, []string{"wb_issues"}, sprintEdgeChanged(before, e.sprintEdgeDump(t)))
		assert.EqualValues(t, 1, e.sprintEdgeUpdateAt(t, bystander))

		byKey, err := e.s.GetIssueByKey(e.ctx, e.team, "ABC-1")
		require.NoError(t, err)
		assert.Equal(t, got, byKey)
		list, err := e.s.ListIssues(e.ctx, e.p.ID, IssueFilter{AssigneeID: &user})
		require.NoError(t, err)
		assert.Equal(t, []*Issue{got}, list)
		mine, err := e.s.ListAssignedIssues(e.ctx, e.team, user)
		require.NoError(t, err)
		require.Len(t, mine, 1)
		assert.Equal(t, to, mine[0].SprintID)

		// Asked again: no change, no write.
		cardEdgeExec(t, e.s.db, `UPDATE wb_issues SET update_at = 1`)
		again, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{SprintID: &to})
		require.NoError(t, err)
		assert.EqualValues(t, 1, again.UpdateAt)
		assert.EqualValues(t, 1, e.sprintEdgeUpdateAt(t, i))
	}
	assert.Equal(t, cur.ID, e.sprintOf(t, bystander))

	// A new issue starts in no sprint, and says so.
	made := &Issue{ProjectID: e.p.ID, Title: "new", StatusID: e.sts[0].ID, CreatedBy: user, SprintID: cur.ID}
	require.NoError(t, e.s.CreateIssue(e.ctx, made))
	assert.Empty(t, made.SprintID)
	assert.Equal(t, made, e.get(t, made.ID))
}

// An issue in a closed sprint can be edited, and only the way out is open.
func TestIssueSprintEdgeOwnClosed(t *testing.T) {
	e, closed, _, next := sprintEdgePast(t)
	m := e.bulkEdgeMeta(t, e.p, 1)
	parent, user := e.issue(t, "parent"), model.NewId()
	i := e.sprintIssue(t, stDone, closed.ID)
	for name, p := range map[string]IssuePatch{
		"title": {Title: edgePtr("t")}, "description": {Description: edgePtr("d")}, "status": {StatusID: &e.sts[stTodo].ID}, "assignee": {AssigneeID: &user},
		"parent": {ParentID: &parent.ID}, "priority": {Priority: edgePtr(3)}, "order": {SortOrder: edgePtr(2.5)}, "milestone": {MilestoneID: &m.ms.ID},
		"component": {ComponentID: &m.comp.ID}, "due": {DueDate: edgePtr("2030-01-01")}, "labels": {LabelIDs: &m.labels},
	} {
		got, err := e.s.PatchIssue(e.ctx, i.ID, p)
		require.NoError(t, err, name)
		assert.Equal(t, closed.ID, got.SprintID, name)
	}
	all := IssuePatch{SprintID: &closed.ID, Title: edgePtr("t2"), Description: edgePtr("d2"), StatusID: &e.sts[stDone].ID, AssigneeID: edgePtr(""), ParentID: edgePtr(""),
		Priority: edgePtr(1), SortOrder: edgePtr(1.0), MilestoneID: edgePtr(""), ComponentID: edgePtr(""), DueDate: edgePtr(""), LabelIDs: &[]string{}}
	got, err := e.s.PatchIssue(e.ctx, i.ID, all)
	require.NoError(t, err, "re-sent with every other field")
	assert.Equal(t, []string{closed.ID, "t2", ""}, []string{got.SprintID, got.Title, got.MilestoneID})
	cardEdgeExec(t, e.s.db, `UPDATE wb_issues SET update_at = 1`)
	got, err = e.s.PatchIssue(e.ctx, i.ID, IssuePatch{SprintID: &closed.ID})
	require.NoError(t, err)
	assert.EqualValues(t, 1, got.UpdateAt)

	require.NoError(t, e.sprintEdgePatch(i, IssuePatch{SprintID: edgePtr(""), Title: edgePtr("out")})())
	assert.Empty(t, e.sprintOf(t, i))
	assert.ErrorIs(t, e.sprintEdgePatch(i, IssuePatch{SprintID: &closed.ID})(), ErrInvalid, "no way back in")

	// Sprint with every other field at once.
	all.SprintID, all.Title, all.MilestoneID, all.LabelIDs = &next.ID, edgePtr("t3"), &m.ms.ID, &m.labels
	got, err = e.s.PatchIssue(e.ctx, i.ID, all)
	require.NoError(t, err)
	assert.Equal(t, []string{next.ID, "t3", m.ms.ID}, []string{got.SprintID, got.Title, got.MilestoneID})
	assert.Equal(t, got, e.get(t, i.ID))
}

// ---- bulk ----

func TestIssueSprintEdgeBulk(t *testing.T) {
	e, closed, cur, next := sprintEdgePast(t)
	other := e.project(t, "XYZ")
	foreign := e.sprintEdgeOn(t, other, 1, "2026-03-02", "UTC")
	a, b, c := e.issue(t, "a"), e.sprintIssue(t, stTodo, cur.ID), e.sprintIssue(t, stDone, closed.ID)
	ids := []string{a.ID, b.ID, c.ID}
	cardEdgeExec(t, e.s.db, `UPDATE wb_issues SET update_at = 1`)
	before := e.sprintEdgeDump(t)
	for name, id := range map[string]string{"foreign": foreign[0].ID, "unknown": model.NewId(), "closed": closed.ID, "nul": "a\x00", "word": "next", "space": " "} {
		for _, order := range [][]string{ids, {c.ID, b.ID, a.ID}} {
			assert.ErrorIs(t, e.bulkEdgeCall(order, BulkIssuePatch{SprintID: &id})(), ErrInvalid, name)
			assert.ErrorIs(t, e.bulkEdgeCall(order, BulkIssuePatch{SprintID: &id, Priority: edgePtr(3), StatusID: &e.sts[0].ID})(), ErrInvalid, name)
		}
	}
	// A bad value fails before the issues are looked at.
	assert.ErrorIs(t, e.bulkEdgeCall([]string{model.NewId()}, BulkIssuePatch{SprintID: edgePtr("x")})(), ErrInvalid)
	assert.ErrorIs(t, e.bulkEdgeCall([]string{a.ID, model.NewId()}, BulkIssuePatch{SprintID: &next.ID})(), ErrNotFound)
	assert.ErrorIs(t, e.bulkEdgeCall(ids, BulkIssuePatch{SprintID: &next.ID, MilestoneID: edgePtr(model.NewId())})(), ErrInvalid)
	assert.Empty(t, sprintEdgeChanged(before, e.sprintEdgeDump(t)), "all or nothing")

	// The closed sprint for issues already in it: only the other field changes.
	got, err := e.s.BulkPatchIssues(e.ctx, e.p.ID, []string{c.ID}, BulkIssuePatch{SprintID: &closed.ID})
	require.NoError(t, err)
	assert.False(t, got[0].Changed)
	got, err = e.s.BulkPatchIssues(e.ctx, e.p.ID, []string{c.ID}, BulkIssuePatch{SprintID: &closed.ID, Priority: edgePtr(2)})
	require.NoError(t, err)
	assert.True(t, got[0].Changed)
	assert.Equal(t, closed.ID, got[0].After.SprintID)
	assert.Equal(t, 2, got[0].After.Priority)

	for _, step := range []struct {
		to      string
		changed []bool
		before  []string
	}{
		{cur.ID, []bool{true, false, true}, []string{"", cur.ID, closed.ID}},
		{next.ID, []bool{true, true, true}, []string{cur.ID, cur.ID, cur.ID}},
		{next.ID, []bool{false, false, false}, []string{next.ID, next.ID, next.ID}},
		{"", []bool{true, true, true}, []string{next.ID, next.ID, next.ID}},
	} {
		cardEdgeExec(t, e.s.db, `UPDATE wb_issues SET update_at = 1`)
		got, err = e.s.BulkPatchIssues(e.ctx, e.p.ID, ids, BulkIssuePatch{SprintID: &step.to})
		require.NoError(t, err)
		for n, ch := range got {
			assert.Equal(t, step.changed[n], ch.Changed)
			assert.Equal(t, []string{step.before[n], step.to}, []string{ch.Before.SprintID, ch.After.SprintID})
			assert.Equal(t, step.changed[n], ch.After.UpdateAt > 1)
			assert.Equal(t, ch.After, e.get(t, ids[n]))
		}
	}
}

// ---- one writer waits for the other ----

// The sprint an edit moves issues into closes or goes while the edit waits.
func TestIssueSprintEdgeSprintEndsFirst(t *testing.T) {
	e, _, cur, next := sprintEdgePast(t)
	i, j := e.issue(t, "a"), e.issue(t, "b")
	for name, call := range map[string]func(id string) func() error{
		"patch": func(id string) func() error { return e.sprintEdgePatch(i, IssuePatch{SprintID: &id}) },
		"bulk": func(id string) func() error {
			return e.bulkEdgeCall([]string{i.ID, j.ID}, BulkIssuePatch{SprintID: &id})
		},
	} {
		assert.ErrorIs(t, itEdgeWaits(t, e.s, call(cur.ID), `UPDATE wb_sprints SET closed_at = 7 WHERE id = $1`, cur.ID), ErrInvalid, name)
		cardEdgeExec(t, e.s.db, `UPDATE wb_sprints SET closed_at = 0 WHERE id = $1`, cur.ID)
		assert.ErrorIs(t, itEdgeWaits(t, e.s, call(next.ID), `DELETE FROM wb_sprints WHERE id = $1`, next.ID), ErrInvalid, name)
		_, err := e.s.db.ExecContext(e.ctx, `INSERT INTO wb_sprints (`+sprintCols+`) VALUES ($1,$2,$3,$4,$5,0)`, next.ID, next.ProjectID, next.Number, next.StartAt, next.EndAt)
		require.NoError(t, err)
		// New dates are no reason to refuse.
		assert.NoError(t, itEdgeWaits(t, e.s, call(next.ID), `UPDATE wb_sprints SET end_at = end_at + 1 WHERE id = $1`, next.ID), name)
		assert.Equal(t, next.ID, e.sprintOf(t, i))
		cardEdgeExec(t, e.s.db, `UPDATE wb_issues SET sprint_id = ''`)
	}
}

// Two edits into one sprint do not hold each other up.
func TestIssueSprintEdgeShareTheSprint(t *testing.T) {
	e, _, cur, _ := sprintEdgePast(t)
	i, j := e.issue(t, "a"), e.issue(t, "b")
	tx, err := e.s.db.BeginTx(e.ctx, nil)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	_, err = patchIssueTx(e.ctx, tx, i.ID, IssuePatch{SprintID: &cur.ID})
	require.NoError(t, err)
	mtWithin(t, 5*time.Second, func() { err = e.sprintEdgePatch(j, IssuePatch{SprintID: &cur.ID})() })
	require.NoError(t, err)
}

// An edit that got in first is seen by the rollover or the turning off that
// waited for it.
func TestIssueSprintEdgeEditGoesFirst(t *testing.T) {
	type step struct {
		name   string
		status int    // of the issue before
		in     string // its sprint before: "", cur or next
		patch  func(e *issueEnv, cur, next *Sprint) IssuePatch
		roll   string // where it is after a rollover
		off    string // and after turning off
	}
	to := func(st int) func(e *issueEnv, cur, next *Sprint) IssuePatch {
		return func(e *issueEnv, _, _ *Sprint) IssuePatch { return IssuePatch{StatusID: &e.sts[st].ID} }
	}
	e := sprintEdgeEnv(t)
	for n, c := range []step{
		{"into the current", stTodo, "", func(_ *issueEnv, cur, _ *Sprint) IssuePatch { return IssuePatch{SprintID: &cur.ID} }, "next", ""},
		{"finished into the current", stDone, "", func(_ *issueEnv, cur, _ *Sprint) IssuePatch { return IssuePatch{SprintID: &cur.ID} }, "cur", "cur"},
		{"finished from next to current", stDone, "next", func(_ *issueEnv, cur, _ *Sprint) IssuePatch { return IssuePatch{SprintID: &cur.ID} }, "cur", "cur"},
		{"finishes", stTodo, "cur", to(stDone), "cur", "cur"},
		{"cancels", stTodo, "cur", to(stCanceled), "cur", "cur"},
		{"starts", stTodo, "cur", to(2), "next", ""},
		{"leaves", stTodo, "cur", func(*issueEnv, *Sprint, *Sprint) IssuePatch { return IssuePatch{SprintID: edgePtr("")} }, "", ""},
		{"renamed", stTodo, "cur", func(*issueEnv, *Sprint, *Sprint) IssuePatch { return IssuePatch{Title: edgePtr("theirs")} }, "next", ""},
	} {
		for _, mode := range []string{"roll", "off"} {
			p := e.p
			sps := e.sprintEdgeOn(t, p, 1, "2026-03-02", "UTC")
			byName := map[string]string{"": "", "cur": sps[0].ID, "next": sps[1].ID}
			i := e.sprintIssue(t, c.status, byName[c.in])
			var err error
			cardEdgeHeld(t, e.s, func(tx *sql.Tx) {
				_, err := patchIssueTx(e.ctx, tx, i.ID, c.patch(e, sps[0], sps[1]))
				require.NoError(t, err)
			}, func() {
				if mode == "roll" {
					_, err = e.s.RollSprints(e.ctx, p.ID, sps[0].EndAt)
				} else {
					err = e.s.DisableSprints(e.ctx, p.ID, sps[0].StartAt+1)
				}
			})
			require.NoError(t, err, "%d %s", n, c.name)
			want := c.roll
			if mode == "off" {
				want = c.off
			}
			assert.Equal(t, byName[want], e.sprintOf(t, i), "%s, %s", c.name, mode)
			e.sprintEdgeNoOrphans(t)
			assert.Zero(t, e.sprintEdgeStranded(t), "%s, %s", c.name, mode)
			cardEdgeExec(t, e.s.db, `DELETE FROM wb_issues`)
			e.sprintEdgeForget(t, p)
		}
	}
}

// A finished issue is put into the next sprint while that sprint is being
// deleted: it must not keep pointing at it.
func TestIssueSprintEdgeIntoDeletedSprint(t *testing.T) {
	e := sprintEdgeEnv(t)
	sps := e.sprintEdgeOn(t, e.p, 1, "2026-03-02", "UTC")
	for _, st := range []int{stTodo, stDone} {
		i := e.sprintIssue(t, st, "")
		var err error
		cardEdgeHeld(t, e.s, func(tx *sql.Tx) {
			_, err := patchIssueTx(e.ctx, tx, i.ID, IssuePatch{SprintID: &sps[1].ID})
			require.NoError(t, err)
		}, func() { err = e.s.DisableSprints(e.ctx, e.p.ID, sps[0].StartAt+1) })
		require.NoError(t, err)
		assert.Empty(t, e.sprintOf(t, i))
		e.sprintEdgeForget(t, e.p)
		sps = e.sprintEdgeOn(t, e.p, 1, "2026-03-02", "UTC")
	}
}

// An issue is put into the ending sprint, and its status changes from one
// unfinished status to another while the rollover is about to move it.
func TestIssueSprintEdgeStatusChangeBehindMove(t *testing.T) {
	for _, mode := range []string{"roll", "off"} {
		t.Run(mode, func(t *testing.T) {
			e := sprintEdgeEnv(t)
			sps := e.sprintEdgeOn(t, e.p, 1, "2026-03-02", "UTC")
			i := e.sprintIssue(t, stTodo, "")
			waiting := func(n int) func() bool {
				return func() bool {
					return surveyEdgeInt(t, e.s, `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0
						AND query LIKE '%wb_%' AND application_name = $1`, "edge-behind") >= n
				}
			}
			var schema string
			require.NoError(t, e.s.db.QueryRow(`SELECT current_schema()`).Scan(&schema))
			db, err := sql.Open("postgres", dsn(schema)+"&statement_timeout=10000&idle_in_transaction_session_timeout=10000&application_name=edge-behind")
			require.NoError(t, err)
			defer db.Close()
			behind := &Store{db: db}

			// First: an edit puts the issue in the current sprint, not yet saved.
			first, err := e.s.db.BeginTx(e.ctx, nil)
			require.NoError(t, err)
			defer func() { _ = first.Rollback() }()
			_, err = patchIssueTx(e.ctx, first, i.ID, IssuePatch{SprintID: &sps[0].ID})
			require.NoError(t, err)

			// Second: a status change waits for that issue, and will take its time to save.
			second := make(chan error, 1)
			go func() {
				second <- func() error {
					tx, err := db.BeginTx(e.ctx, nil)
					if err != nil {
						return err
					}
					defer func() { _ = tx.Rollback() }()
					if _, err = patchIssueTx(e.ctx, tx, i.ID, IssuePatch{StatusID: &e.sts[2].ID}); err != nil {
						return err
					}
					time.Sleep(400 * time.Millisecond)
					return tx.Commit()
				}()
			}()
			require.Eventually(t, waiting(1), 5*time.Second, 5*time.Millisecond)

			// Third: the sprint ends. It waits for the first one's hold on the sprint.
			third := make(chan error, 1)
			go func() {
				if mode == "roll" {
					_, err := behind.RollSprints(e.ctx, e.p.ID, sps[0].EndAt)
					third <- err
					return
				}
				third <- behind.DisableSprints(e.ctx, e.p.ID, sps[0].StartAt+1)
			}()
			require.Eventually(t, waiting(2), 5*time.Second, 5*time.Millisecond)
			require.NoError(t, first.Commit())
			for _, done := range []chan error{second, third} {
				mtWithin(t, 10*time.Second, func() { err = <-done })
				require.NoError(t, err)
			}
			assert.Equal(t, e.sts[2].ID, e.get(t, i.ID).StatusID)
			assert.Zero(t, e.sprintEdgeStranded(t), "an unfinished issue stayed in the closed sprint")
		})
	}
}

// ---- everything at once ----

// Rollovers and turning off run against every other change to a project. Each
// one ends in time, in a state that one after the other could have made.
func TestIssueSprintEdgeRaces(t *testing.T) {
	type world struct {
		e         *issueEnv
		ctx       context.Context
		cur, next *Sprint
		open      []*Issue // unfinished, in the current sprint
		done      []*Issue // finished, in the current sprint
		out       []*Issue // unfinished, in none
	}
	ids := func(l []*Issue) (out []string) {
		for _, i := range l {
			out = append(out, i.ID)
		}
		return out
	}
	patch := func(w *world, i *Issue, p IssuePatch) func() error {
		return func() error { _, err := w.e.s.PatchIssue(w.ctx, i.ID, p); return err }
	}
	bulk := func(w *world, l []string, p BulkIssuePatch) func() error {
		return func() error { _, err := w.e.s.BulkPatchIssues(w.ctx, w.e.p.ID, l, p); return err }
	}
	against := map[string]func(w *world) []func() error{
		"patch": func(w *world) (out []func() error) {
			for n, i := range slices.Concat(w.out, w.open) {
				out = append(out, patch(w, i, IssuePatch{SprintID: []*string{&w.cur.ID, &w.next.ID, edgePtr("")}[n%3], Title: edgePtr("raced")}))
			}
			return out
		},
		"bulk": func(w *world) []func() error {
			all := slices.Concat(ids(w.done), ids(w.out), ids(w.open))
			back := slices.Clone(all)
			slices.Reverse(back)
			return []func() error{bulk(w, all, BulkIssuePatch{SprintID: &w.cur.ID}), bulk(w, back, BulkIssuePatch{SprintID: &w.next.ID}), bulk(w, ids(w.out), BulkIssuePatch{SprintID: &w.cur.ID, Priority: edgePtr(1)})}
		},
		"status": func(w *world) (out []func() error) {
			// No reopening: an issue reopened after the sprint closed may stay in it.
			for n, i := range w.open {
				out = append(out, patch(w, i, IssuePatch{StatusID: &w.e.sts[[]int{2, stDone, 0, stCanceled}[n%4]].ID}))
			}
			for _, i := range w.out {
				out = append(out, patch(w, i, IssuePatch{SprintID: &w.cur.ID, StatusID: &w.e.sts[2].ID}))
			}
			return out
		},
		"issue delete": func(w *world) (out []func() error) {
			for _, i := range slices.Concat(w.open, w.done) {
				out = append(out, func() error { return w.e.s.DeleteIssue(w.ctx, i.ID) })
			}
			return out
		},
		"length": func(w *world) []func() error {
			return []func() error{
				func() error { return w.e.s.SetSprintLength(w.ctx, w.e.p.ID, 3, w.cur.StartAt+1) },
				func() error { return w.e.s.SetSprintLength(w.ctx, w.e.p.ID, 2, w.cur.EndAt) },
				func() error { return w.e.s.SetSprintLength(w.ctx, w.e.p.ID, 4, w.cur.EndAt) },
			}
		},
		"project delete": func(w *world) []func() error {
			return []func() error{func() error { return w.e.s.DeleteProject(w.ctx, w.e.p.ID) }, patch(w, w.out[0], IssuePatch{SprintID: &w.cur.ID})}
		},
		"nodes": func(w *world) []func() error {
			roll := func() error { _, err := w.e.s.RollSprints(w.ctx, w.e.p.ID, w.next.EndAt); return err }
			return []func() error{roll, roll, bulk(w, ids(w.out), BulkIssuePatch{SprintID: &w.next.ID})}
		},
		"turned off twice": func(w *world) []func() error {
			return []func() error{
				func() error { return w.e.s.DisableSprints(w.ctx, w.e.p.ID, w.cur.StartAt+2) },
				func() error { return w.e.s.DisableSprints(w.ctx, w.e.p.ID, w.next.EndAt) },
				patch(w, w.out[1], IssuePatch{SprintID: &w.next.ID}),
			}
		},
	}
	modes := map[string]func(w *world) error{
		"rollover": func(w *world) error { _, err := w.e.s.RollSprints(w.ctx, w.e.p.ID, w.cur.EndAt); return err },
		"three periods": func(w *world) error {
			_, err := w.e.s.RollSprints(w.ctx, w.e.p.ID, w.cur.EndAt+2*7*24*3600*1000)
			return err
		},
		"off": func(w *world) error { return w.e.s.DisableSprints(w.ctx, w.e.p.ID, w.cur.StartAt+1) },
	}
	for name, others := range against {
		t.Run(name, func(t *testing.T) {
			e := sprintEdgeEnv(t)
			first := e.p
			for mode, end := range modes {
				for round := range 3 {
					e.p = e.project(t, "R"+string(rune('A'+round))+map[string]string{"rollover": "R", "three periods": "T", "off": "O"}[mode])
					e.sts = e.statuses(t, e.p)
					sps := e.sprintEdgeOn(t, e.p, 1, "2026-03-02", "UTC")
					ctx, cancel := context.WithTimeout(e.ctx, budget(12*time.Second))
					w := &world{e: e, ctx: ctx, cur: sps[0], next: sps[1]}
					for range 4 {
						w.open = append(w.open, e.sprintIssue(t, stTodo, sps[0].ID))
						w.out = append(w.out, e.sprintIssue(t, stTodo, ""))
					}
					for range 2 {
						w.done = append(w.done, e.sprintIssue(t, stDone, sps[0].ID))
					}
					calls := others(w)
					mid := len(calls) / 2
					calls = slices.Insert(calls, mid, func() error { return end(w) })
					for _, err := range surveyEdgeAtOnce(t, calls...) {
						ok := err == nil || errors.Is(err, ErrRetry) || errors.Is(err, ErrInvalid) || errors.Is(err, ErrNotFound)
						assert.True(t, ok, "%s %d: %v", mode, round, err)
					}
					// A lost deadlock wrote nothing: the next minute does it.
					for range 5 {
						if err := end(w); !errors.Is(err, ErrRetry) {
							if !errors.Is(err, ErrNotFound) {
								assert.NoError(t, err)
							}
							break
						}
					}
					cancel()
					e.sprintEdgeNoOrphans(t)
					assert.Zero(t, e.sprintEdgeStranded(t), "%s %d: unfinished issues in a closed sprint", mode, round)
					if countRowsWhere(t, e.s, "wb_sprint_settings", "project_id", e.p.ID) == 1 && name != "project delete" {
						all := e.sprintEdgeSound(t, e.p, 1, sps[0].EndAt)
						assert.Equal(t, sps[0].ID, all[0].ID)
					}
					if countRowsWhere(t, e.s, "wb_sprint_settings", "project_id", e.p.ID) == 0 {
						assert.Empty(t, e.sprintEdgeOpen(t, e.p), "%s %d: off leaves no open sprint", mode, round)
					}
				}
			}
			e.p = first
		})
	}
}

// Turning off races with turning on again: numbers stay whole.
func TestIssueSprintEdgeOffAgainstOn(t *testing.T) {
	e := sprintEdgeEnv(t)
	sps := e.sprintEdgeOn(t, e.p, 1, "2026-03-02", "UTC")
	now := sps[0].StartAt + 5
	for round := range 8 {
		on := func() error { return e.s.EnableSprints(e.ctx, e.p.ID, model.NewId(), 1, "2026-03-02", "UTC", now) }
		errs := surveyEdgeAtOnce(t, func() error { return e.s.DisableSprints(e.ctx, e.p.ID, now) }, on, on)
		require.NoError(t, errs[0], round)
		surveyEdgeWins(t, errs[1:], ErrConflict)
		if countRows(t, e.s, "wb_sprint_settings") == 0 {
			assert.Empty(t, e.sprintEdgeOpen(t, e.p))
			require.NoError(t, on())
		}
		all := e.sprintEdgeAll(t, e.p)
		e.sprintEdgeSound(t, e.p, len(all)-1, now)
	}
}

// Issues are locked before sprints, as an edit does: an edit that holds an issue
// and only then asks for a sprint finishes, and the end of the sprint waits.
func TestIssueSprintEdgeLockOrder(t *testing.T) {
	e := sprintEdgeEnv(t)
	for _, mode := range []string{"roll", "off"} {
		sps := e.sprintEdgeOn(t, e.p, 1, "2026-03-02", "UTC")
		i := e.sprintIssue(t, stTodo, sps[0].ID)
		tx, err := e.s.db.BeginTx(e.ctx, nil)
		require.NoError(t, err)
		defer func() { _ = tx.Rollback() }()
		var pid int
		require.NoError(t, tx.QueryRowContext(e.ctx, `SELECT pg_backend_pid()`).Scan(&pid))
		_, err = patchIssueTx(e.ctx, tx, i.ID, IssuePatch{Title: edgePtr("first")})
		require.NoError(t, err)
		done := make(chan error, 1)
		go func() {
			if mode == "roll" {
				_, err := e.s.RollSprints(e.ctx, e.p.ID, sps[0].EndAt)
				done <- err
				return
			}
			done <- e.s.DisableSprints(e.ctx, e.p.ID, sps[0].StartAt+1)
		}()
		require.Eventually(t, func() bool {
			return surveyEdgeInt(t, e.s, `SELECT count(*) FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`, pid) > 0
		}, budget(10*time.Second), 5*time.Millisecond)
		_, err = patchIssueTx(e.ctx, tx, i.ID, IssuePatch{SprintID: &sps[1].ID})
		require.NoError(t, err, mode)
		require.NoError(t, tx.Commit())
		mtWithin(t, 10*time.Second, func() { err = <-done })
		require.NoError(t, err, mode)
		want := sps[1].ID
		if mode == "off" {
			want = ""
		}
		assert.Equal(t, want, e.sprintOf(t, i), mode)
		cardEdgeExec(t, e.s.db, `DELETE FROM wb_issues`)
		e.sprintEdgeForget(t, e.p)
	}
}
