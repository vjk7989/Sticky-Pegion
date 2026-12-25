package store

import (
	"context"
	"errors"
	"slices"
	"strconv"
	"testing"
	"time"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- helpers ----

type bulkEdgeMeta struct {
	ms     *Milestone
	comp   *Component
	labels []string
}

func (e *issueEnv) bulkEdgeMeta(t *testing.T, p *Project, labels int) *bulkEdgeMeta {
	t.Helper()
	m := &bulkEdgeMeta{ms: &Milestone{ProjectID: p.ID, Name: "m", CreatedBy: e.team}, comp: &Component{ProjectID: p.ID, Name: "c", CreatedBy: e.team}}
	require.NoError(t, e.s.CreateMilestone(e.ctx, m.ms))
	require.NoError(t, e.s.CreateComponent(e.ctx, m.comp))
	m.labels = e.labels(t, labels)
	return m
}

// bulkEdgeIssues creates n issues and returns their ids, sorted.
func (e *issueEnv) bulkEdgeIssues(t *testing.T, n int) []string {
	t.Helper()
	ids := []string{}
	for k := range n {
		ids = append(ids, e.issue(t, strconv.Itoa(k)).ID)
	}
	slices.Sort(ids)
	return ids
}

// bulkEdgeDump returns every issue row and label link as text.
func (e *issueEnv) bulkEdgeDump(t *testing.T) string {
	t.Helper()
	var out string
	require.NoError(t, e.s.db.QueryRow(`SELECT (SELECT string_agg(to_jsonb(i)::text, ',' ORDER BY id) FROM wb_issues i) || ' ' ||
		COALESCE((SELECT string_agg(issue_id || label_id, ',' ORDER BY issue_id, label_id) FROM wb_issue_labels), '')`).Scan(&out))
	return out
}

func (e *issueEnv) bulkEdgeCall(ids []string, p BulkIssuePatch) func() error {
	return func() error {
		_, err := e.s.BulkPatchIssues(e.ctx, e.p.ID, ids, p)
		return err
	}
}

func edgePtr[T any](v T) *T { return &v }

// ---- sizes and order ----

func TestIssueBulkEdgeSizes(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	ids := e.bulkEdgeIssues(t, maxBulkIssues+1)
	before := e.bulkEdgeDump(t)
	assert.ErrorIs(t, e.bulkEdgeCall(ids, BulkIssuePatch{Priority: edgePtr(1)})(), ErrInvalid, "101 live issues")
	assert.ErrorIs(t, e.bulkEdgeCall([]string{}, BulkIssuePatch{Priority: edgePtr(1)})(), ErrInvalid)
	assert.Equal(t, before, e.bulkEdgeDump(t))

	// The order asked for, each issue once: 100 different ones are the limit.
	want := slices.Clone(ids[:maxBulkIssues])
	slices.Reverse(want)
	want[3], want[70] = want[70], want[3]
	asked := append(slices.Clone(want), want[50], want[0], want[99])
	got, err := e.s.BulkPatchIssues(e.ctx, e.p.ID, asked, BulkIssuePatch{Priority: edgePtr(1)})
	require.NoError(t, err)
	order := []string{}
	for _, c := range got {
		order = append(order, c.After.ID)
		assert.Equal(t, c.Before.ID, c.After.ID)
		assert.True(t, c.Changed)
		assert.Equal(t, []int{0, 1}, []int{c.Before.Priority, c.After.Priority})
	}
	assert.Equal(t, want, order)
	assert.Equal(t, 100, surveyEdgeInt(t, e.s, `SELECT count(*) FROM wb_issues WHERE priority = 1`))
	assert.Zero(t, e.get(t, ids[maxBulkIssues]).Priority)

	got, err = e.s.BulkPatchIssues(e.ctx, e.p.ID, []string{ids[100], ids[100]}, BulkIssuePatch{Priority: edgePtr(2)})
	require.NoError(t, err)
	assert.Len(t, got, 1)
}

// ---- fields ----

// Each field alone is set and cleared, on the issues that differ only, and
// nothing else of an issue moves.
func TestIssueBulkEdgeEachField(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	m := e.bulkEdgeMeta(t, e.p, 4)
	user := model.NewId()
	parent := e.issue(t, "parent")
	mk := func(meta bool) *Issue {
		i := e.issue(t, "child")
		p := IssuePatch{Description: edgePtr("text"), ParentID: &parent.ID, SortOrder: edgePtr(2.5)}
		if meta {
			p.StatusID, p.Priority, p.AssigneeID, p.MilestoneID, p.ComponentID, p.DueDate = &e.sts[1].ID, edgePtr(3), &user, &m.ms.ID, &m.comp.ID, edgePtr("2030-01-02")
			p.LabelIDs = &[]string{m.labels[0], m.labels[2]}
		}
		_, err := e.s.PatchIssue(e.ctx, i.ID, p)
		require.NoError(t, err)
		return i
	}
	full, bare := mk(true), mk(false)
	ids := []string{full.ID, bare.ID}
	start := `UPDATE wb_issues SET update_at = 1`
	cardEdgeExec(t, e.s.db, start)

	for name, c := range map[string]struct {
		p     BulkIssuePatch
		apply func(i *Issue) // what the edit does to an issue
	}{
		"status":           {BulkIssuePatch{StatusID: &e.sts[1].ID}, func(i *Issue) { i.StatusID = e.sts[1].ID }},
		"priority":         {BulkIssuePatch{Priority: edgePtr(3)}, func(i *Issue) { i.Priority = 3 }},
		"no priority":      {BulkIssuePatch{Priority: edgePtr(0)}, func(i *Issue) { i.Priority = 0 }},
		"assignee":         {BulkIssuePatch{AssigneeID: &user}, func(i *Issue) { i.AssigneeID = user }},
		"no assignee":      {BulkIssuePatch{AssigneeID: edgePtr("")}, func(i *Issue) { i.AssigneeID = "" }},
		"milestone":        {BulkIssuePatch{MilestoneID: &m.ms.ID}, func(i *Issue) { i.MilestoneID = m.ms.ID }},
		"no milestone":     {BulkIssuePatch{MilestoneID: edgePtr("")}, func(i *Issue) { i.MilestoneID = "" }},
		"component":        {BulkIssuePatch{ComponentID: &m.comp.ID}, func(i *Issue) { i.ComponentID = m.comp.ID }},
		"no component":     {BulkIssuePatch{ComponentID: edgePtr("")}, func(i *Issue) { i.ComponentID = "" }},
		"due":              {BulkIssuePatch{DueDate: edgePtr("2030-01-02")}, func(i *Issue) { i.DueDate = "2030-01-02" }},
		"no due":           {BulkIssuePatch{DueDate: edgePtr("")}, func(i *Issue) { i.DueDate = "" }},
		"add held label":   {BulkIssuePatch{AddLabelIDs: []string{m.labels[2]}}, func(i *Issue) { i.LabelIDs = bulkEdgeUnion(i.LabelIDs, m.labels[2]) }},
		"add between":      {BulkIssuePatch{AddLabelIDs: []string{m.labels[3], m.labels[1], m.labels[3]}}, func(i *Issue) { i.LabelIDs = bulkEdgeUnion(i.LabelIDs, m.labels[1], m.labels[3]) }},
		"remove label":     {BulkIssuePatch{RemoveLabelIDs: []string{m.labels[0], m.labels[1]}}, func(i *Issue) { i.LabelIDs = bulkEdgeWithout(i.LabelIDs, m.labels[0]) }},
		"remove all":       {BulkIssuePatch{RemoveLabelIDs: m.labels}, func(i *Issue) { i.LabelIDs = []string{} }},
		"swap":             {BulkIssuePatch{AddLabelIDs: m.labels[1:2], RemoveLabelIDs: m.labels[:1]}, func(i *Issue) { i.LabelIDs = bulkEdgeUnion(bulkEdgeWithout(i.LabelIDs, m.labels[0]), m.labels[1]) }},
		"remove a missing": {BulkIssuePatch{RemoveLabelIDs: []string{model.NewId()}}, func(*Issue) {}},
		"two at once":      {BulkIssuePatch{Priority: edgePtr(3), MilestoneID: edgePtr("")}, func(i *Issue) { i.Priority, i.MilestoneID = 3, "" }},
	} {
		was := []*Issue{e.get(t, full.ID), e.get(t, bare.ID)}
		bystander := e.get(t, parent.ID)
		got, err := e.s.BulkPatchIssues(e.ctx, e.p.ID, ids, c.p)
		require.NoError(t, err, name)
		require.Len(t, got, 2, name)
		for k, change := range got {
			want := *was[k]
			c.apply(&want)
			changed := surveyEdgeJSON(t, was[k]) != surveyEdgeJSON(t, want)
			assert.Equal(t, was[k], change.Before, "%s %d", name, k)
			assert.Equal(t, changed, change.Changed, "%s %d", name, k)
			if changed {
				assert.Greater(t, change.After.UpdateAt, int64(1), "%s %d", name, k)
				want.UpdateAt = change.After.UpdateAt
			}
			assert.Equal(t, &want, change.After, "%s %d", name, k)
			assert.Equal(t, &want, e.get(t, ids[k]), "%s %d", name, k)
			// Back to the start for the next case.
			_, err = e.s.PatchIssue(e.ctx, ids[k], IssuePatch{StatusID: &was[k].StatusID, Priority: &was[k].Priority, AssigneeID: &was[k].AssigneeID,
				MilestoneID: &was[k].MilestoneID, ComponentID: &was[k].ComponentID, DueDate: &was[k].DueDate, LabelIDs: &was[k].LabelIDs})
			require.NoError(t, err)
		}
		assert.Equal(t, bystander, e.get(t, parent.ID), name)
		cardEdgeExec(t, e.s.db, start)
	}
}

func bulkEdgeUnion(ids []string, more ...string) []string {
	out := append(slices.Clone(ids), more...)
	slices.Sort(out)
	return slices.Compact(out)
}

func bulkEdgeWithout(ids []string, id string) []string {
	out := []string{}
	for _, l := range ids {
		if l != id {
			out = append(out, l)
		}
	}
	return out
}

func TestIssueBulkEdgeLabelLimit(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	labels := e.labels(t, maxIssueLabels+2)
	ids := e.bulkEdgeIssues(t, 4)
	nineteen, twenty := labels[:19], labels[:20]
	_, err := e.s.PatchIssue(e.ctx, ids[1], IssuePatch{LabelIDs: &nineteen})
	require.NoError(t, err)
	_, err = e.s.PatchIssue(e.ctx, ids[2], IssuePatch{LabelIDs: &twenty})
	require.NoError(t, err)

	// One of four would hold 21: nobody gets the label.
	before := e.bulkEdgeDump(t)
	assert.ErrorIs(t, e.bulkEdgeCall(ids, BulkIssuePatch{AddLabelIDs: labels[20:21]})(), ErrInvalid)
	assert.ErrorIs(t, e.bulkEdgeCall(ids, BulkIssuePatch{AddLabelIDs: labels[:21]})(), ErrInvalid, "21 to add")
	assert.ErrorIs(t, e.bulkEdgeCall(ids, BulkIssuePatch{RemoveLabelIDs: labels[:21]})(), ErrInvalid, "21 to remove")
	assert.Equal(t, before, e.bulkEdgeDump(t))

	// Twenty is fine, also when one goes as another comes.
	require.NoError(t, e.bulkEdgeCall(ids[:2], BulkIssuePatch{AddLabelIDs: labels[20:21]})())
	assert.Len(t, e.get(t, ids[1]).LabelIDs, 20)
	require.NoError(t, e.bulkEdgeCall(ids, BulkIssuePatch{AddLabelIDs: labels[21:], RemoveLabelIDs: labels[:1]})())
	assert.Equal(t, bulkEdgeUnion(labels[1:20], labels[21]), e.get(t, ids[2]).LabelIDs)
	assert.Len(t, e.get(t, ids[1]).LabelIDs, 20)
	require.NoError(t, e.bulkEdgeCall(ids[3:], BulkIssuePatch{RemoveLabelIDs: labels[21:]})())
	require.NoError(t, e.bulkEdgeCall(ids[3:], BulkIssuePatch{AddLabelIDs: append(slices.Clone(labels[1:21]), labels[1])})(), "20 different ones")
	assert.Equal(t, labels[1:21], e.get(t, ids[3]).LabelIDs)
	require.NoError(t, e.bulkEdgeCall(ids[3:], BulkIssuePatch{RemoveLabelIDs: labels[1:21]})())
	assert.Empty(t, e.get(t, ids[3]).LabelIDs)
}

// ---- all or nothing ----

// With one connection in the pool, a transaction left open by any refusal would
// stop the next call.
func TestIssueBulkEdgeRefusalChangesNothing(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	xyz := e.project(t, "XYZ")
	home := e.bulkEdgeMeta(t, e.p, 1)
	away := e.bulkEdgeMeta(t, xyz, 0)
	farLabel := &Label{TeamID: model.NewId(), Name: "far", Color: "#ff0000", CreatedBy: e.team}
	require.NoError(t, e.s.CreateLabel(e.ctx, farLabel))
	farStatus := e.statuses(t, xyz)[0].ID
	ids := e.bulkEdgeIssues(t, 3)
	foreign, gone := e.itEdgeIn(t, xyz), e.issue(t, "gone")
	require.NoError(t, e.s.DeleteIssue(e.ctx, gone.ID))
	before := e.bulkEdgeDump(t)
	ctx := e.edgeOnePool(t)
	refused := func(name string, want error, ids []string, p BulkIssuePatch) {
		t.Helper()
		got, err := e.s.BulkPatchIssues(ctx, e.p.ID, ids, p)
		assert.ErrorIs(t, err, want, name)
		assert.Nil(t, got, name)
		assert.Zero(t, e.s.db.Stats().InUse, name)
		assert.Equal(t, before, e.bulkEdgeDump(t), name)
	}

	valid := BulkIssuePatch{Priority: edgePtr(1), MilestoneID: &home.ms.ID, AddLabelIDs: home.labels}
	for name, id := range map[string]string{"foreign": foreign.ID, "deleted": gone.ID, "missing": model.NewId()} {
		for at := range 4 {
			refused(name, ErrNotFound, slices.Insert(slices.Clone(ids), at, id), valid)
		}
		refused(name+" alone", ErrNotFound, []string{id}, valid)
		refused(name+" with nothing to change", ErrNotFound, []string{ids[0], id}, BulkIssuePatch{Priority: edgePtr(0)})
	}
	for _, id := range []string{"", "a\x00", ids[0] + "a", ids[0][:25] + "\x00", ids[0][:25] + "'"} {
		refused("malformed id", ErrInvalid, []string{ids[0], id}, valid)
	}
	for name, p := range map[string]BulkIssuePatch{
		"foreign status":         {StatusID: &farStatus},
		"missing status":         {StatusID: edgePtr(model.NewId())},
		"no status":              {StatusID: edgePtr("")},
		"foreign milestone":      {MilestoneID: &away.ms.ID},
		"missing milestone":      {MilestoneID: edgePtr(model.NewId())},
		"foreign component":      {ComponentID: &away.comp.ID},
		"component as milestone": {MilestoneID: &home.comp.ID},
		"foreign label":          {AddLabelIDs: []string{farLabel.ID}},
		"missing label":          {AddLabelIDs: []string{home.labels[0], model.NewId()}},
		"priority 5":             {Priority: edgePtr(5)},
		"priority -1":            {Priority: edgePtr(-1)},
		"nul assignee":           {AssigneeID: edgePtr("a\x00")},
		"due 2100":               {DueDate: edgePtr("2100-01-01")},
		"due 30 Feb":             {DueDate: edgePtr("2024-02-30")},
		"due with time":          {DueDate: edgePtr("2030-01-02T00:00:00Z")},
		"label both ways":        {AddLabelIDs: home.labels, RemoveLabelIDs: home.labels},
		"nothing":                {},
		"empty lists":            {AddLabelIDs: []string{}, RemoveLabelIDs: []string{}},
	} {
		refused(name, ErrInvalid, ids, p)
		if p.Priority == nil && name != "nothing" && name != "empty lists" {
			p.Priority = edgePtr(2) // a good field beside the bad one is not saved either
			refused(name+" and priority", ErrInvalid, ids, p)
		}
	}
	// A value that is wrong for any issue is refused as such, whatever the ids.
	for _, p := range []BulkIssuePatch{{DueDate: edgePtr("2024-02-30")}, {Priority: edgePtr(5)}, {AssigneeID: edgePtr("x")}, {StatusID: edgePtr("")}} {
		refused("bad value, missing issue", ErrInvalid, []string{model.NewId()}, p)
	}
	got, err := e.s.BulkPatchIssues(ctx, xyz.ID, ids, valid)
	assert.ErrorIs(t, err, ErrNotFound, "the wrong project")
	assert.Nil(t, got)
	assert.Equal(t, before, e.bulkEdgeDump(t))
	_, err = e.s.BulkPatchIssues(ctx, e.p.ID, ids, valid)
	require.NoError(t, err)
	assert.Zero(t, e.s.db.Stats().InUse)
}

// Whichever issue in line is refused, those written before it go back.
func TestIssueBulkEdgeLateFailure(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	labels := e.labels(t, 21)
	ids := e.bulkEdgeIssues(t, 5)
	twenty := labels[:20]
	for at := range ids {
		_, err := e.s.PatchIssue(e.ctx, ids[at], IssuePatch{LabelIDs: &twenty})
		require.NoError(t, err)
		before := e.bulkEdgeDump(t)
		assert.ErrorIs(t, e.bulkEdgeCall(ids, BulkIssuePatch{Priority: edgePtr(4), DueDate: edgePtr("2031-01-01"), AddLabelIDs: labels[20:]})(), ErrInvalid, at)
		assert.Equal(t, before, e.bulkEdgeDump(t), at)
		_, err = e.s.PatchIssue(e.ctx, ids[at], IssuePatch{LabelIDs: &[]string{}})
		require.NoError(t, err)
	}
}

func TestIssueBulkEdgeCanceledContext(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	ids := e.bulkEdgeIssues(t, 2)
	before := e.bulkEdgeDump(t)
	tx, err := e.s.db.Begin()
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	cardEdgeExec(t, tx, `SELECT id FROM wb_issues WHERE id = $1 FOR UPDATE`, ids[1])
	ctx, cancel := context.WithTimeout(e.ctx, 300*time.Millisecond)
	defer cancel()
	mtWithin(t, 10*time.Second, func() {
		_, err = e.s.BulkPatchIssues(ctx, e.p.ID, ids, BulkIssuePatch{Priority: edgePtr(1)})
	})
	require.Error(t, err)
	require.NoError(t, tx.Rollback())
	assert.Equal(t, before, e.bulkEdgeDump(t))
	mtWithin(t, 10*time.Second, func() { err = e.bulkEdgeCall(ids, BulkIssuePatch{Priority: edgePtr(1)})() })
	require.NoError(t, err, "the abandoned edit holds no lock")
}

// ---- locks ----

// bulkEdgeFree returns which of ids nobody has locked.
func (e *issueEnv) bulkEdgeFree(t *testing.T, ids []string) []string {
	t.Helper()
	tx, err := e.s.db.Begin()
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	rows, err := tx.Query(`SELECT id FROM wb_issues WHERE id = ANY($1) ORDER BY id FOR UPDATE SKIP LOCKED`, pq.Array(ids))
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

func TestIssueBulkEdgeLockOrder(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	m := e.bulkEdgeMeta(t, e.p, 1)
	ids := e.bulkEdgeIssues(t, 4)
	reversed := slices.Clone(ids)
	slices.Reverse(reversed)
	for _, c := range []struct {
		name, hold, id string
		free           []string
	}{
		// Waiting for the second issue it holds the first only, whatever the order asked.
		{"issues by id", `SELECT 1 FROM wb_issues WHERE id = $1 FOR UPDATE`, ids[1], ids[2:]},
		// Waiting for anything else it already holds every issue.
		{"issues before milestone", `SELECT 1 FROM wb_milestones WHERE id = $1 FOR UPDATE`, m.ms.ID, []string{}},
		{"issues before component", `SELECT 1 FROM wb_components WHERE id = $1 FOR UPDATE`, m.comp.ID, []string{}},
		{"issues before label", `SELECT 1 FROM wb_labels WHERE id = $1 FOR UPDATE`, m.labels[0], []string{}},
	} {
		tx, err := e.s.db.Begin()
		require.NoError(t, err)
		cardEdgeExec(t, tx, c.hold, c.id)
		done := make(chan error, 1)
		go func() {
			done <- e.bulkEdgeCall(reversed, BulkIssuePatch{MilestoneID: &m.ms.ID, ComponentID: &m.comp.ID, AddLabelIDs: m.labels})()
		}()
		time.Sleep(400 * time.Millisecond)
		assert.Equal(t, c.free, e.bulkEdgeFree(t, ids), c.name)
		require.NoError(t, tx.Rollback())
		mtWithin(t, 10*time.Second, func() { err = <-done })
		require.NoError(t, err, c.name)
		require.NoError(t, e.bulkEdgeCall(ids, BulkIssuePatch{MilestoneID: edgePtr(""), ComponentID: edgePtr(""), RemoveLabelIDs: m.labels})())
	}
}

// Whatever another writer did while the edit waited is what the edit sees.
func TestIssueBulkEdgeAfterWaiting(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	m := e.bulkEdgeMeta(t, e.p, 21)
	ids := e.bulkEdgeIssues(t, 3)
	last := ids[2]
	start := e.bulkEdgeDump(t)

	require.ErrorIs(t, itEdgeWaits(t, e.s, e.bulkEdgeCall(ids, BulkIssuePatch{Priority: edgePtr(1)}), `UPDATE wb_issues SET delete_at = 1 WHERE id = $1`, last), ErrNotFound)
	cardEdgeExec(t, e.s.db, `UPDATE wb_issues SET delete_at = 0`)
	assert.Equal(t, start, e.bulkEdgeDump(t), "deleted")

	// Labels: the 20 of another writer leave no room, and a single one is kept.
	full := `INSERT INTO wb_issue_labels (issue_id, label_id) SELECT $1, unnest($2::varchar[])`
	require.ErrorIs(t, itEdgeWaits(t, e.s, e.bulkEdgeCall(ids, BulkIssuePatch{AddLabelIDs: m.labels[20:]}), full, last, pq.Array(m.labels[:20])), ErrInvalid)
	assert.Equal(t, 20, countRows(t, e.s, "wb_issue_labels"))
	cardEdgeExec(t, e.s.db, `DELETE FROM wb_issue_labels`)
	require.NoError(t, itEdgeWaits(t, e.s, e.bulkEdgeCall(ids, BulkIssuePatch{AddLabelIDs: m.labels[1:2]}), full, last, pq.Array(m.labels[:1])))
	assert.Equal(t, m.labels[:2], e.get(t, last).LabelIDs)

	// The other writer already made the change: nothing to do for this edit.
	var got []*BulkIssueChange
	require.NoError(t, itEdgeWaits(t, e.s, func() (err error) {
		got, err = e.s.BulkPatchIssues(e.ctx, e.p.ID, []string{last}, BulkIssuePatch{Priority: edgePtr(3)})
		return err
	}, `UPDATE wb_issues SET priority = 3, title = 'theirs', update_at = 7 WHERE id = $1`, last))
	require.Len(t, got, 1)
	assert.False(t, got[0].Changed)
	assert.Equal(t, "theirs", got[0].After.Title)
	assert.Equal(t, int64(7), e.get(t, last).UpdateAt)

	// What the edit points at is deleted meanwhile: refused, nothing written.
	before := e.bulkEdgeDump(t)
	for _, c := range []struct {
		p         BulkIssuePatch
		table, id string
	}{
		{BulkIssuePatch{Priority: edgePtr(4), MilestoneID: &m.ms.ID}, "wb_milestones", m.ms.ID},
		{BulkIssuePatch{Priority: edgePtr(4), ComponentID: &m.comp.ID}, "wb_components", m.comp.ID},
		{BulkIssuePatch{Priority: edgePtr(4), AddLabelIDs: m.labels[5:6]}, "wb_labels", m.labels[5]},
	} {
		assert.ErrorIs(t, itEdgeWaits(t, e.s, e.bulkEdgeCall(ids, c.p), `DELETE FROM `+c.table+` WHERE id = $1`, c.id), ErrInvalid, c.table)
		assert.Equal(t, before, e.bulkEdgeDump(t), c.table)
	}
}

// A writer that takes the locks the wrong way round makes a deadlock: the loser
// gets ErrRetry and has written nothing.
func TestIssueBulkEdgeDeadlockIsRetry(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	m := e.bulkEdgeMeta(t, e.p, 0)
	ids := e.bulkEdgeIssues(t, 2)
	for name, call := range map[string]func() error{
		"bulk": e.bulkEdgeCall(ids, BulkIssuePatch{Priority: edgePtr(1), MilestoneID: &m.ms.ID}),
		"patch": func() error {
			_, err := e.s.PatchIssue(e.ctx, ids[0], IssuePatch{Priority: edgePtr(1), MilestoneID: &m.ms.ID})
			return err
		},
	} {
		before := e.bulkEdgeDump(t)
		tx, err := e.s.db.Begin()
		require.NoError(t, err)
		cardEdgeExec(t, tx, `SELECT 1 FROM wb_milestones WHERE id = $1 FOR UPDATE`, m.ms.ID)
		done := make(chan error, 1)
		go func() { done <- call() }()
		time.Sleep(300 * time.Millisecond)
		var theirs error
		mtWithin(t, 15*time.Second, func() { _, theirs = tx.Exec(`SELECT 1 FROM wb_issues WHERE id = $1 FOR UPDATE`, ids[0]) })
		require.NoError(t, tx.Rollback())
		mtWithin(t, 15*time.Second, func() { err = <-done })
		// Postgres picks the loser: normally the call, which has waited longer.
		if theirs == nil {
			assert.ErrorIs(t, err, ErrRetry, name)
			assert.Equal(t, before, e.bulkEdgeDump(t), name)
		} else {
			t.Logf("%s: Postgres chose the other writer", name)
			require.NoError(t, err)
		}
		_, err = e.s.BulkPatchIssues(e.ctx, e.p.ID, ids, BulkIssuePatch{Priority: edgePtr(0), MilestoneID: edgePtr("")})
		require.NoError(t, err)
	}
}

// ---- races ----

// Three overlapping edits in different orders, each setting a pair of fields:
// every issue ends with a pair of one edit.
func TestIssueBulkEdgeOverlap(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	ids := e.bulkEdgeIssues(t, 12)
	reversed := slices.Clone(ids)
	slices.Reverse(reversed)
	mixed := append(slices.Clone(ids[6:]), ids[:6]...)
	for round := range 15 {
		calls := []func() error{}
		for n, list := range [][]string{ids, reversed, mixed} {
			priority := (round+n)%4 + 1
			calls = append(calls, e.bulkEdgeCall(list, BulkIssuePatch{Priority: &priority, DueDate: edgePtr("2030-01-0" + strconv.Itoa(priority))}))
		}
		require.Positive(t, surveyEdgeWins(t, surveyEdgeAtOnce(t, calls...), ErrRetry), round)
		first := e.get(t, ids[0])
		require.Equal(t, "2030-01-0"+strconv.Itoa(first.Priority), first.DueDate, round)
		for _, id := range ids {
			i := e.get(t, id)
			require.Equal(t, []any{first.Priority, first.DueDate}, []any{i.Priority, i.DueDate}, round)
		}
	}
}

// Deleting what the edit sets, or one of its issues: the edit lands on every
// issue or on none, and no issue keeps a milestone, component or label that is gone.
func TestIssueBulkEdgeAgainstDeletes(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	ids := e.bulkEdgeIssues(t, 8)
	reversed := slices.Clone(ids)
	slices.Reverse(reversed)
	for round := range 24 {
		n := strconv.Itoa(round)
		m := &Milestone{ProjectID: e.p.ID, Name: "m" + n, CreatedBy: e.team}
		require.NoError(t, e.s.CreateMilestone(e.ctx, m))
		c := &Component{ProjectID: e.p.ID, Name: "c" + n, CreatedBy: e.team}
		require.NoError(t, e.s.CreateComponent(e.ctx, c))
		l := &Label{TeamID: e.team, Name: "l" + n, Color: "#ff0000", CreatedBy: e.team}
		require.NoError(t, e.s.CreateLabel(e.ctx, l))
		// Half of the issues hold them already, so the delete wants issue locks too.
		cardEdgeExec(t, e.s.db, `UPDATE wb_issues SET priority = 0, delete_at = 0, milestone_id = '', component_id = ''`)
		cardEdgeExec(t, e.s.db, `DELETE FROM wb_issue_labels`)
		require.NoError(t, e.bulkEdgeCall(ids[4:], BulkIssuePatch{MilestoneID: &m.ID, ComponentID: &c.ID, AddLabelIDs: []string{l.ID}})())
		doomed := ids[round%8]
		del := []func() error{
			func() error { _, err := e.s.DeleteMilestone(e.ctx, m.ID); return err },
			func() error { _, err := e.s.DeleteComponent(e.ctx, c.ID); return err },
			func() error { _, err := e.s.DeleteLabel(e.ctx, l.ID); return err },
			func() error { return e.s.DeleteIssue(e.ctx, doomed) },
		}[round%4]
		errs := surveyEdgeAtOnce(t, e.bulkEdgeCall(reversed, BulkIssuePatch{Priority: edgePtr(4), MilestoneID: &m.ID, ComponentID: &c.ID, AddLabelIDs: []string{l.ID}}), del)
		if errs[1] != nil {
			require.ErrorIs(t, errs[1], ErrRetry, round)
			require.NoError(t, del(), round)
		}
		want := 0
		if errs[0] == nil {
			want = 4
		} else {
			refusal := ErrInvalid
			if round%4 == 3 {
				refusal = ErrNotFound
			}
			require.True(t, errors.Is(errs[0], ErrRetry) || errors.Is(errs[0], refusal), "round %d: %v", round, errs[0])
		}
		require.Equal(t, 8, surveyEdgeInt(t, e.s, `SELECT count(*) FROM wb_issues WHERE priority = $1`, want), round)
		require.Zero(t, surveyEdgeInt(t, e.s, `SELECT count(*) FROM wb_issues i WHERE (milestone_id <> '' AND NOT EXISTS (SELECT 1 FROM wb_milestones WHERE id = i.milestone_id))
			OR (component_id <> '' AND NOT EXISTS (SELECT 1 FROM wb_components WHERE id = i.component_id))`), round)
	}
}

// ---- PatchIssue after the split ----

// PatchIssue writes a main field even when it is the same, unlike a bulk edit;
// a same milestone, component, due date or label list is not written.
func TestPatchIssueEdgeSameValues(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	m := e.bulkEdgeMeta(t, e.p, 2)
	i := e.issue(t, "A")
	_, err := e.s.PatchIssue(e.ctx, i.ID, IssuePatch{Priority: edgePtr(2), MilestoneID: &m.ms.ID, ComponentID: &m.comp.ID, DueDate: edgePtr("2030-01-02"), LabelIDs: &m.labels})
	require.NoError(t, err)
	for name, c := range map[string]struct {
		p       IssuePatch
		written bool
	}{
		"empty":     {IssuePatch{}, false},
		"title":     {IssuePatch{Title: edgePtr(" A ")}, true},
		"priority":  {IssuePatch{Priority: edgePtr(2)}, true},
		"status":    {IssuePatch{StatusID: &i.StatusID}, true},
		"milestone": {IssuePatch{MilestoneID: &m.ms.ID}, false},
		"component": {IssuePatch{ComponentID: &m.comp.ID}, false},
		"due":       {IssuePatch{DueDate: edgePtr("2030-01-02")}, false},
		"labels":    {IssuePatch{LabelIDs: &[]string{m.labels[1], m.labels[0], m.labels[1]}}, false},
	} {
		cardEdgeExec(t, e.s.db, `UPDATE wb_issues SET update_at = 1`)
		want := e.get(t, i.ID)
		got, err := e.s.PatchIssue(e.ctx, i.ID, c.p)
		require.NoError(t, err, name)
		assert.Equal(t, c.written, got.UpdateAt > 1, name)
		want.UpdateAt = got.UpdateAt
		assert.Equal(t, want, got, name)
		assert.Equal(t, got, e.get(t, i.ID), name)
	}
}

func TestPatchIssueEdgeRefusalsCloseTheTransaction(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	i, gone := e.issue(t, "A"), e.issue(t, "gone")
	require.NoError(t, e.s.DeleteIssue(e.ctx, gone.ID))
	before := e.bulkEdgeDump(t)
	ctx := e.edgeOnePool(t)
	one := edgePtr(1)
	for name, c := range map[string]struct {
		id   string
		p    IssuePatch
		want error
	}{
		"deleted":   {gone.ID, IssuePatch{Priority: one}, ErrNotFound},
		"missing":   {model.NewId(), IssuePatch{}, ErrNotFound},
		"title":     {i.ID, IssuePatch{Priority: one, Title: edgePtr(" ")}, ErrInvalid},
		"text":      {i.ID, IssuePatch{Priority: one, Description: edgePtr("\x00")}, ErrInvalid},
		"priority":  {i.ID, IssuePatch{Title: edgePtr("x"), Priority: edgePtr(5)}, ErrInvalid},
		"assignee":  {i.ID, IssuePatch{Priority: one, AssigneeID: edgePtr("x")}, ErrInvalid},
		"status":    {i.ID, IssuePatch{Priority: one, StatusID: edgePtr(model.NewId())}, ErrInvalid},
		"parent":    {i.ID, IssuePatch{Priority: one, ParentID: &i.ID}, ErrInvalid},
		"milestone": {i.ID, IssuePatch{Priority: one, MilestoneID: edgePtr(model.NewId())}, ErrInvalid},
		"component": {i.ID, IssuePatch{Priority: one, ComponentID: edgePtr("x")}, ErrInvalid},
		"due":       {i.ID, IssuePatch{Priority: one, DueDate: edgePtr("x")}, ErrInvalid},
		"labels":    {i.ID, IssuePatch{Priority: one, LabelIDs: &[]string{model.NewId()}}, ErrInvalid},
	} {
		got, err := e.s.PatchIssue(ctx, c.id, c.p)
		assert.ErrorIs(t, err, c.want, name)
		assert.Nil(t, got, name)
		assert.Zero(t, e.s.db.Stats().InUse, name)
		assert.Equal(t, before, e.bulkEdgeDump(t), name)
	}
	_, err := e.s.PatchIssue(ctx, i.ID, IssuePatch{}) // also returns early
	require.NoError(t, err)
	_, err = e.s.PatchIssue(ctx, i.ID, IssuePatch{Priority: one})
	require.NoError(t, err)
	assert.Zero(t, e.s.db.Stats().InUse)
	assert.Equal(t, 1, e.get(t, i.ID).Priority)
}

// ---- notices of a bulk edit ----

func (e *issueEnv) bulkEdgeAct(issueID, actor string) *Activity {
	return &Activity{IssueID: issueID, TeamID: e.team, ActorID: actor, Kind: "updated", Changes: []byte(`{"priority":{"from":0,"to":1}}`)}
}

func TestAddActivitiesEdgeAllOrNothing(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	a, b := e.issue(t, "a").ID, e.issue(t, "b").ID
	actor, u1, u2 := model.NewId(), model.NewId(), model.NewId()
	ctx := e.edgeOnePool(t)
	for name, spoil := range map[string]func(acts []*Activity, rcpt [][]string){
		"issue":     func(acts []*Activity, _ [][]string) { acts[2].IssueID = "x" },
		"no issue":  func(acts []*Activity, _ [][]string) { acts[2].IssueID = model.NewId() },
		"team":      func(acts []*Activity, _ [][]string) { acts[2].TeamID = "" },
		"actor":     func(acts []*Activity, _ [][]string) { acts[2].ActorID = "" },
		"kind":      func(acts []*Activity, _ [][]string) { acts[2].Kind = "comment" },
		"changes":   func(acts []*Activity, _ [][]string) { acts[2].Changes = []byte(`{`) },
		"recipient": func(_ []*Activity, rcpt [][]string) { rcpt[2] = []string{u2, ""} },
		"first":     func(acts []*Activity, _ [][]string) { acts[0].TeamID = "" },
	} {
		acts := []*Activity{e.bulkEdgeAct(a, actor), e.bulkEdgeAct(b, actor), e.bulkEdgeAct(a, actor)}
		rcpt := [][]string{{u1}, {u2}, {u2}}
		spoil(acts, rcpt)
		items, err := e.s.AddActivities(ctx, acts, rcpt, map[string]string{u1: "x"})
		require.Error(t, err, name)
		require.Zero(t, e.s.db.Stats().InUse, name)
		assert.Nil(t, items, name)
		for _, act := range acts {
			assert.Empty(t, act.ID, "%s: not saved, so no id", name)
			assert.Zero(t, act.CreateAt, name)
		}
		assert.Zero(t, countRows(t, e.s, "wb_activity"), name)
		assert.Zero(t, countRows(t, e.s, "wb_inbox"), name)
	}
}

func TestAddActivitiesEdgeRows(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	a, b, c := e.issue(t, "a").ID, e.issue(t, "b").ID, e.issue(t, "c").ID
	actor, u1, u2 := model.NewId(), model.NewId(), model.NewId()
	acts := []*Activity{e.bulkEdgeAct(a, actor), e.bulkEdgeAct(b, actor), e.bulkEdgeAct(c, actor)}
	text := "and 99 more issues"
	items, err := e.s.AddActivities(e.ctx, acts, [][]string{{u2, u1, u2, actor}, nil, {u2}}, map[string]string{u1: text, actor: "never"})
	require.NoError(t, err)
	got := []string{}
	for _, it := range items {
		got = append(got, it.UserID+it.ActivityID+it.Snippet)
		assert.Equal(t, acts[0].CreateAt, it.CreateAt)
		assert.JSONEq(t, string(acts[0].Changes), string(it.Changes))
	}
	assert.Equal(t, []string{u2 + acts[0].ID, u1 + acts[0].ID + text, u2 + acts[2].ID}, got)
	for n, act := range acts {
		assert.True(t, model.IsValidId(act.ID))
		assert.Equal(t, act.CreateAt, acts[0].CreateAt)
		assert.Equal(t, 1, surveyEdgeInt(t, e.s, `SELECT count(*) FROM wb_activity WHERE id = $1 AND issue_id = $2 AND actor_id = $3 AND team_id = $4 AND kind = 'updated' AND create_at = $5`,
			act.ID, []string{a, b, c}[n], actor, e.team, act.CreateAt), n)
	}
	inbox := e.itEdgeInbox(t, u1)
	require.Len(t, inbox, 1)
	assert.Equal(t, text, inbox[0].Snippet)
	assert.Equal(t, "updated", inbox[0].ActivityKind)
	assert.Len(t, e.itEdgeInbox(t, u2), 2)
	assert.Empty(t, e.itEdgeInbox(t, actor))

	items, err = e.s.AddActivities(e.ctx, nil, nil, nil)
	require.NoError(t, err)
	assert.Equal(t, []*InboxItem{}, items)
	assert.Equal(t, 3, countRows(t, e.s, "wb_activity"))
}

// A single edit's notice is what it was before bulk edits: no text, an empty
// list rather than nil, one item per person.
func TestAddActivityEdgeUnchanged(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	id, actor, u1 := e.issue(t, "a").ID, model.NewId(), model.NewId()
	act := e.bulkEdgeAct(id, actor)
	items, err := e.s.AddActivity(e.ctx, act, []string{actor, u1, u1})
	require.NoError(t, err)
	require.Len(t, items, 1)
	assert.Equal(t, &InboxItem{ID: items[0].ID, UserID: u1, Kind: "issue", TeamID: e.team, ActivityID: act.ID, ActorID: actor,
		CreateAt: act.CreateAt, Changes: act.Changes, ActivityKind: "updated"}, items[0])
	assert.Equal(t, 1, surveyEdgeInt(t, e.s, `SELECT count(*) FROM wb_inbox WHERE id = $1 AND user_id = $2 AND snippet = '' AND read_at = 0`, items[0].ID, u1))
	items, err = e.s.AddActivity(e.ctx, e.bulkEdgeAct(id, actor), nil)
	require.NoError(t, err)
	assert.Equal(t, []*InboxItem{}, items)
}
