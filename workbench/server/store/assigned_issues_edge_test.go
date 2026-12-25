package store

import (
	"encoding/json"
	"fmt"
	"sort"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

func aiExec(t *testing.T, e *issueEnv, q string, args ...any) {
	t.Helper()
	_, err := e.s.db.ExecContext(e.ctx, q, args...)
	require.NoError(t, err, q)
}

func aiIDs(list []*AssignedIssue) []string {
	out := []string{}
	for _, a := range list {
		out = append(out, a.ID)
	}
	return out
}

func aiStatus(sts []*Status, category string) *Status {
	for _, s := range sts {
		if s.Category == category {
			return s
		}
	}
	return nil
}

// --- Status ---

func TestAiStatusCannotBeDeletedWhileReferenced(t *testing.T) {
	// Statuses have no delete_at or archive column; a hard delete of a status
	// an issue still uses is refused by the foreign key, so the issue keeps its
	// category and stays listed.
	e := newIssueEnv(t, "STD")
	me := model.NewId()
	todo := aiStatus(e.sts, "unstarted")
	i := e.assigned(t, "keep", me, todo, 2, 10)
	_, err := e.s.db.ExecContext(e.ctx, `DELETE FROM wb_statuses WHERE id = $1`, todo.ID)
	require.Error(t, err, "a referenced status cannot be removed")
	assert.Equal(t, []string{i.ID}, aiIDs(mustAssigned(t, e, e.team, me)))
}

func TestAiWorkflowChangeMovesStatusToCompleted(t *testing.T) {
	e := newIssueEnv(t, "WFC")
	me := model.NewId()
	started := aiStatus(e.sts, "started")
	i := e.assigned(t, "wip", me, started, 2, 10)
	require.Equal(t, []string{i.ID}, aiIDs(mustAssigned(t, e, e.team, me)))

	aiExec(t, e, `UPDATE wb_statuses SET category = 'completed' WHERE id = $1`, started.ID)
	assert.Empty(t, mustAssigned(t, e, e.team, me), "the status now counts as completed")

	aiExec(t, e, `UPDATE wb_statuses SET category = 'canceled' WHERE id = $1`, started.ID)
	assert.Empty(t, mustAssigned(t, e, e.team, me), "canceled is excluded too")

	aiExec(t, e, `UPDATE wb_statuses SET category = 'backlog' WHERE id = $1`, started.ID)
	assert.Equal(t, []string{i.ID}, aiIDs(mustAssigned(t, e, e.team, me)), "back to an open category")
}

func TestAiStatusCategoryOtherCase(t *testing.T) {
	e := newIssueEnv(t, "CAS")
	me := model.NewId()
	started := aiStatus(e.sts, "started")
	i := e.assigned(t, "wip", me, started, 2, 10)

	// The schema refuses mixed-case categories.
	for _, c := range []string{"Completed", "COMPLETED", "Canceled"} {
		_, err := e.s.db.ExecContext(e.ctx, `UPDATE wb_statuses SET category = $2 WHERE id = $1`, started.ID, c)
		assert.Error(t, err, "CHECK constraint rejects %q", c)
	}
	assert.Equal(t, []string{i.ID}, aiIDs(mustAssigned(t, e, e.team, me)))

	// Without that constraint the filter is case-sensitive: a mixed-case
	// "Completed" would leak into the list. Recorded as a latent finding; the
	// CHECK constraint is what keeps it out.
	aiExec(t, e, `ALTER TABLE wb_statuses DROP CONSTRAINT IF EXISTS wb_statuses_category_check`)
	aiExec(t, e, `UPDATE wb_statuses SET category = 'Completed' WHERE id = $1`, started.ID)
	assert.Equal(t, []string{i.ID}, aiIDs(mustAssigned(t, e, e.team, me)),
		"filter compares categories case-sensitively")
}

func TestAiSameStatusNameOtherProject(t *testing.T) {
	e := newIssueEnv(t, "SNA")
	me := model.NewId()
	doneA := aiStatus(e.sts, "completed")
	require.NotNil(t, doneA)

	p2 := e.project(t, "SNB")
	sts2 := e.statuses(t, p2)
	doneB := aiStatus(sts2, "completed")
	require.Equal(t, doneA.Name, doneB.Name, "both projects have a status with the same name")
	// Project B redefines its "Done" column as started work.
	aiExec(t, e, `UPDATE wb_statuses SET category = 'started' WHERE id = $1`, doneB.ID)

	a := e.assigned(t, "a-done", me, doneA, 2, 10)
	b := &Issue{ProjectID: p2.ID, Title: "b-done", StatusID: doneB.ID, Priority: 2, AssigneeID: me, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, b))

	got := aiIDs(mustAssigned(t, e, e.team, me))
	assert.Equal(t, []string{b.ID}, got, "the category is per status row, not per name")
	assert.NotContains(t, got, a.ID)
}

// --- Assignment ---

func TestAiReassignAwayAndBack(t *testing.T) {
	e := newIssueEnv(t, "RAS")
	me, other := model.NewId(), model.NewId()
	i := e.assigned(t, "x", me, e.sts[1], 2, 10)
	require.Equal(t, []string{i.ID}, aiIDs(mustAssigned(t, e, e.team, me)))

	_, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{AssigneeID: &other})
	require.NoError(t, err)
	assert.Empty(t, mustAssigned(t, e, e.team, me), "reassigned away")
	assert.Equal(t, []string{i.ID}, aiIDs(mustAssigned(t, e, e.team, other)))

	_, err = e.s.PatchIssue(e.ctx, i.ID, IssuePatch{AssigneeID: &me})
	require.NoError(t, err)
	assert.Equal(t, []string{i.ID}, aiIDs(mustAssigned(t, e, e.team, me)), "reassigned back")
	assert.Empty(t, mustAssigned(t, e, e.team, other))

	empty := ""
	_, err = e.s.PatchIssue(e.ctx, i.ID, IssuePatch{AssigneeID: &empty})
	require.NoError(t, err)
	assert.Empty(t, mustAssigned(t, e, e.team, me), "unassigned")
}

func TestAiUnassignedAndCreatorExcluded(t *testing.T) {
	e := newIssueEnv(t, "CRE")
	me := model.NewId()
	// The caller created both issues but is assignee of neither.
	un := &Issue{ProjectID: e.p.ID, Title: "unassigned", StatusID: e.sts[1].ID, CreatedBy: me}
	require.NoError(t, e.s.CreateIssue(e.ctx, un))
	theirs := &Issue{ProjectID: e.p.ID, Title: "theirs", StatusID: e.sts[1].ID, AssigneeID: model.NewId(), CreatedBy: me}
	require.NoError(t, e.s.CreateIssue(e.ctx, theirs))
	assert.Empty(t, mustAssigned(t, e, e.team, me), "creator is not assignee")
}

// --- Projects ---

func TestAiProjectMovedToAnotherTeam(t *testing.T) {
	// There is no archived project state (only delete_at, covered by the dev
	// tests) and no store API to move a project; raw SQL simulates the move.
	e := newIssueEnv(t, "MOV")
	me := model.NewId()
	i := e.assigned(t, "x", me, e.sts[1], 2, 10)
	other := model.NewId()
	aiExec(t, e, `UPDATE wb_projects SET team_id = $2 WHERE id = $1`, e.p.ID, other)
	assert.Empty(t, mustAssigned(t, e, e.team, me), "gone from the old team")
	got := mustAssigned(t, e, other, me)
	require.Len(t, got, 1)
	assert.Equal(t, i.ID, got[0].ID)
	assert.Equal(t, "MOV-1", got[0].Key)
}

func TestAiSamePrefixDifferentTeams(t *testing.T) {
	e := newIssueEnv(t, "DUP")
	me := model.NewId()
	mine := e.assigned(t, "here", me, e.sts[1], 2, 10)

	otherTeam := model.NewId()
	p2 := newProject(otherTeam, "DUP")
	require.NoError(t, e.s.CreateProject(e.ctx, p2))
	sts2 := e.statuses(t, p2)
	for k := 0; k < 3; k++ {
		require.NoError(t, e.s.CreateIssue(e.ctx, &Issue{ProjectID: p2.ID, Title: "there", StatusID: sts2[1].ID, AssigneeID: me, CreatedBy: model.NewId()}))
	}

	got := mustAssigned(t, e, e.team, me)
	require.Len(t, got, 1, "no leak from the other team's DUP project")
	assert.Equal(t, mine.ID, got[0].ID)
	assert.Equal(t, e.p.ID, got[0].ProjectID)
	assert.Equal(t, "DUP-1", got[0].Key)

	got2 := mustAssigned(t, e, otherTeam, me)
	require.Len(t, got2, 3)
	keys := []string{}
	for _, a := range got2 {
		assert.Equal(t, p2.ID, a.ProjectID)
		keys = append(keys, a.Key)
	}
	sort.Strings(keys)
	assert.Equal(t, []string{"DUP-1", "DUP-2", "DUP-3"}, keys)
}

func TestAiDeletedProjectWithReusedPrefix(t *testing.T) {
	e := newIssueEnv(t, "REU")
	me := model.NewId()
	e.assigned(t, "old", me, e.sts[1], 2, 10)
	aiExec(t, e, `UPDATE wb_projects SET delete_at = 5 WHERE id = $1`, e.p.ID)

	p2 := e.project(t, "REU") // the live index allows the prefix again
	sts2 := e.statuses(t, p2)
	n := &Issue{ProjectID: p2.ID, Title: "new", StatusID: sts2[1].ID, AssigneeID: me, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, n))

	got := mustAssigned(t, e, e.team, me)
	require.Len(t, got, 1)
	assert.Equal(t, n.ID, got[0].ID)
	assert.Equal(t, "REU-1", got[0].Key)
}

// --- Order ---

func TestAiEveryPriorityValue(t *testing.T) {
	e := newIssueEnv(t, "PRI")
	me := model.NewId()
	// update_at is the same for all, so only priority decides.
	ids := map[int]string{}
	for _, pr := range []int{0, 4, 3, 2, 1} {
		ids[pr] = e.assigned(t, fmt.Sprint(pr), me, e.sts[1], pr, 100).ID
	}
	assert.Equal(t, []string{ids[1], ids[2], ids[3], ids[4], ids[0]}, aiIDs(mustAssigned(t, e, e.team, me)))
}

func TestAiOutOfRangePriority(t *testing.T) {
	e := newIssueEnv(t, "OOR")
	me := model.NewId()
	i := e.assigned(t, "x", me, e.sts[1], 2, 100)
	for _, pr := range []int{5, -1} {
		_, err := e.s.db.ExecContext(e.ctx, `UPDATE wb_issues SET priority = $2 WHERE id = $1`, i.ID, pr)
		assert.Error(t, err, "CHECK constraint rejects priority %d", pr)
	}

	// Without the constraint: -1 sorts before urgent, and 5 ties with "no
	// priority" (CASE maps 0 to 5), so update_at decides between them.
	aiExec(t, e, `ALTER TABLE wb_issues DROP CONSTRAINT IF EXISTS wb_issues_priority_check`)
	neg := e.assigned(t, "neg", me, e.sts[1], 1, 10)
	aiExec(t, e, `UPDATE wb_issues SET priority = -1 WHERE id = $1`, neg.ID)
	five := e.assigned(t, "five", me, e.sts[1], 1, 300)
	aiExec(t, e, `UPDATE wb_issues SET priority = 5 WHERE id = $1`, five.ID)
	zero := e.assigned(t, "zero", me, e.sts[1], 0, 200)
	urgent := e.assigned(t, "urgent", me, e.sts[1], 1, 50)

	assert.Equal(t, []string{neg.ID, urgent.ID, i.ID, five.ID, zero.ID}, aiIDs(mustAssigned(t, e, e.team, me)),
		"-1 first; 5 mixed in with 0 by update_at")
}

func TestAiIDTieBreak(t *testing.T) {
	e := newIssueEnv(t, "TIE")
	me := model.NewId()
	want := []string{}
	for k := 0; k < 8; k++ {
		want = append(want, e.assigned(t, "t", me, e.sts[1], 3, 77).ID)
	}
	sort.Strings(want)
	for run := 0; run < 3; run++ {
		assert.Equal(t, want, aiIDs(mustAssigned(t, e, e.team, me)), "id ascending, run %d", run)
	}
}

// --- Cap ---

func aiBulk(t *testing.T, e *issueEnv, p *Project, status *Status, user string, n, priority int, updateBase int64) {
	t.Helper()
	aiExec(t, e, `INSERT INTO wb_issues (id, project_id, number, title, status_id, priority, assignee_id, created_by, create_at, update_at)
		SELECT substr(md5($1::text || $4::text || g::text), 1, 26), $1, (SELECT COALESCE(MAX(number), 0) FROM wb_issues WHERE project_id = $1) + g, 'bulk', $2, $3, $4, $4, 1, $5 + g
		FROM generate_series(1, $6::int) g`, p.ID, status.ID, priority, user, updateBase, n)
	// Keep the project's number sequence ahead of the raw rows.
	aiExec(t, e, `UPDATE wb_projects SET seq = (SELECT MAX(number) FROM wb_issues WHERE project_id = $1) WHERE id = $1`, p.ID)
}

func TestAiCapExactly200(t *testing.T) {
	e := newIssueEnv(t, "CPA")
	me := model.NewId()
	aiBulk(t, e, e.p, e.sts[1], me, 200, 2, 0)
	assert.Len(t, mustAssigned(t, e, e.team, me), 200)
}

func TestAiCap201KeepsTheRight200(t *testing.T) {
	e := newIssueEnv(t, "CPB")
	me := model.NewId()
	aiBulk(t, e, e.p, e.sts[1], me, 200, 4, 0)
	// One "no priority" issue, the newest of all: it ranks last and is cut.
	none := e.assigned(t, "none", me, e.sts[1], 0, 1_000_000)
	got := mustAssigned(t, e, e.team, me)
	require.Len(t, got, 200)
	assert.NotContains(t, aiIDs(got), none.ID, "the cap applies after the order")

	// Replace it with an urgent, oldest issue: it ranks first and is kept,
	// pushing out the oldest low-priority one.
	urgent := e.assigned(t, "urgent", me, e.sts[1], 1, -5)
	got = mustAssigned(t, e, e.team, me)
	require.Len(t, got, 200)
	assert.Equal(t, urgent.ID, got[0].ID)
	assert.Equal(t, int64(2), got[199].UpdateAt, "the oldest low-priority (update_at 1) is cut")
}

// --- JSON ---

func TestAiJSONShapeAndLabels(t *testing.T) {
	e := newIssueEnv(t, "JSN")
	me := model.NewId()
	plain := e.assigned(t, "plain", me, e.sts[1], 2, 200)
	tagged := e.assigned(t, "tagged", me, e.sts[1], 2, 100)
	l := &Label{TeamID: e.team, Name: "bug", Color: "#ff0000", CreatedBy: me}
	require.NoError(t, e.s.CreateLabel(e.ctx, l))
	_, err := e.s.PatchIssue(e.ctx, tagged.ID, IssuePatch{LabelIDs: &[]string{l.ID}})
	require.NoError(t, err)
	// PatchIssue bumps update_at; pin the order again.
	aiExec(t, e, `UPDATE wb_issues SET update_at = 100 WHERE id = $1`, tagged.ID)

	got := mustAssigned(t, e, e.team, me)
	require.Len(t, got, 2)
	b, err := json.Marshal(got)
	require.NoError(t, err)
	var arr []map[string]any
	require.NoError(t, json.Unmarshal(b, &arr))

	want := []string{"id", "project_id", "number", "title", "description", "status_id", "priority", "assignee_id",
		"parent_id", "milestone_id", "component_id", "label_ids", "sort_order", "created_by", "create_at",
		"update_at", "delete_at", "due_date", "sprint_id", "key"}
	sort.Strings(want)
	for _, m := range arr {
		keys := []string{}
		for k := range m {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		assert.Equal(t, want, keys, "flat Issue fields plus key, as in types.ts AssignedIssue")
		assert.NotContains(t, m, "Issue")
	}
	assert.Equal(t, plain.ID, arr[0]["id"])
	assert.Equal(t, []any{}, arr[0]["label_ids"], "no labels is [] not null")
	assert.Equal(t, []any{l.ID}, arr[1]["label_ids"])
	assert.Equal(t, "JSN-1", arr[0]["key"])
}

// --- Ids ---

func TestAiInvalidIDs(t *testing.T) {
	e := newIssueEnv(t, "IDS")
	for _, tc := range []struct{ team, user string }{
		{"", model.NewId()},
		{e.team, ""},
		{e.team, "garbage"},
		{e.team, "   "},
		{"abc\x00defghijklmnopqrstuvwxy", model.NewId()},
		{e.team, "abc\x00defghijklmnopqrstuvwxy"},
		{e.team, model.NewId() + "x"},
	} {
		_, err := e.s.ListAssignedIssues(e.ctx, tc.team, tc.user)
		assert.ErrorIs(t, err, ErrInvalid, "%q/%q", tc.team, tc.user)
	}
}

// --- Performance ---

func TestAiPerformance2000Across20Projects(t *testing.T) {
	e := newIssueEnv(t, "PFA")
	me := model.NewId()
	projects := []*Project{e.p}
	for k := 1; k < 20; k++ {
		projects = append(projects, e.project(t, fmt.Sprintf("PF%c", 'A'+k)))
	}
	for k, p := range projects {
		sts := e.statuses(t, p)
		aiBulk(t, e, p, sts[1], me, 100, k%5, int64(k*1000))
	}
	// Noise: another user's issues in the same projects.
	aiBulk(t, e, e.p, e.sts[1], model.NewId(), 500, 1, 0)

	start := time.Now()
	got := mustAssigned(t, e, e.team, me)
	elapsed := time.Since(start)
	require.Len(t, got, 200)
	assert.Less(t, elapsed, budget(time.Second))
	for k := 1; k < len(got); k++ {
		pa, pb := got[k-1].Priority, got[k].Priority
		if pa == 0 {
			pa = 5
		}
		if pb == 0 {
			pb = 5
		}
		require.LessOrEqual(t, pa, pb, "priority order at %d", k)
	}
}
