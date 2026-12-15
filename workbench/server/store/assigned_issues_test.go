package store

import (
	"encoding/json"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func (e *issueEnv) assigned(t *testing.T, title, user string, status *Status, priority int, updateAt int64) *Issue {
	t.Helper()
	i := &Issue{ProjectID: e.p.ID, Title: title, StatusID: status.ID, Priority: priority, AssigneeID: user, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, i))
	_, err := e.s.db.ExecContext(e.ctx, `UPDATE wb_issues SET update_at = $2 WHERE id = $1`, i.ID, updateAt)
	require.NoError(t, err)
	return i
}

func assignedTitles(list []*AssignedIssue) []string {
	out := []string{}
	for _, a := range list {
		out = append(out, a.Title)
	}
	return out
}

func TestListAssignedIssuesFiltersAndOrder(t *testing.T) {
	e := newIssueEnv(t, "ASG")
	me, other := model.NewId(), model.NewId()
	backlog, todo, started, done, canceled := e.sts[0], e.sts[1], e.sts[2], e.sts[3], e.sts[4]
	require.Equal(t, "completed", done.Category)
	require.Equal(t, "canceled", canceled.Category)

	e.assigned(t, "none-new", me, todo, 0, 900)
	e.assigned(t, "low-old", me, backlog, 4, 100)
	e.assigned(t, "urgent-old", me, started, 1, 200)
	e.assigned(t, "urgent-new", me, todo, 1, 300)
	e.assigned(t, "high", me, todo, 2, 50)
	e.assigned(t, "none-old", me, todo, 0, 10)
	e.assigned(t, "done", me, done, 1, 999)
	e.assigned(t, "canceled", me, canceled, 1, 999)
	e.assigned(t, "theirs", other, todo, 1, 999)
	e.assigned(t, "unassigned", "", todo, 1, 999)
	gone := e.assigned(t, "deleted", me, todo, 1, 999)
	_, err := e.s.db.ExecContext(e.ctx, `UPDATE wb_issues SET delete_at = 5 WHERE id = $1`, gone.ID)
	require.NoError(t, err)

	got, err := e.s.ListAssignedIssues(e.ctx, e.team, me)
	require.NoError(t, err)
	assert.Equal(t, []string{"urgent-new", "urgent-old", "high", "low-old", "none-new", "none-old"}, assignedTitles(got),
		"priority urgent..low, then none last; newest first within a priority")
	for _, a := range got {
		assert.Equal(t, me, a.AssigneeID)
		assert.Equal(t, "ASG-"+itoa(a.Number), a.Key)
	}
	assert.Equal(t, []string{}, assignedTitles(mustAssigned(t, e, e.team, model.NewId())), "a user with no issues gets an empty list")
	assert.NotNil(t, mustAssigned(t, e, e.team, model.NewId()))
	assert.Equal(t, []string{"theirs"}, assignedTitles(mustAssigned(t, e, e.team, other)))
	assert.Empty(t, mustAssigned(t, e, model.NewId(), me), "another team has none")
}

func itoa(n int64) string {
	b, _ := json.Marshal(n)
	return string(b)
}

func mustAssigned(t *testing.T, e *issueEnv, team, user string) []*AssignedIssue {
	t.Helper()
	got, err := e.s.ListAssignedIssues(e.ctx, team, user)
	require.NoError(t, err)
	return got
}

func TestListAssignedIssuesProjectsAndTeams(t *testing.T) {
	e := newIssueEnv(t, "ONE")
	me := model.NewId()
	e.assigned(t, "one", me, e.sts[1], 3, 10)

	// A second project in the same team and one in another team.
	p2 := e.project(t, "TWO")
	sts2 := e.statuses(t, p2)
	i2 := &Issue{ProjectID: p2.ID, Title: "two", StatusID: sts2[1].ID, Priority: 3, AssigneeID: me, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, i2))
	foreign := newProject(model.NewId(), "FOR")
	require.NoError(t, e.s.CreateProject(e.ctx, foreign))
	fsts, err := e.s.ListStatuses(e.ctx, foreign.ID)
	require.NoError(t, err)
	require.NoError(t, e.s.CreateIssue(e.ctx, &Issue{ProjectID: foreign.ID, Title: "foreign", StatusID: fsts[1].ID, AssigneeID: me, CreatedBy: model.NewId()}))

	got := mustAssigned(t, e, e.team, me)
	assert.ElementsMatch(t, []string{"one", "two"}, assignedTitles(got))
	keys := map[string]bool{}
	for _, a := range got {
		keys[a.Key] = true
	}
	assert.Equal(t, map[string]bool{"ONE-1": true, "TWO-1": true}, keys)

	// An issue of a deleted project drops out.
	_, err = e.s.db.ExecContext(e.ctx, `UPDATE wb_projects SET delete_at = 5 WHERE id = $1`, p2.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{"one"}, assignedTitles(mustAssigned(t, e, e.team, me)))

	_, err = e.s.ListAssignedIssues(e.ctx, "bad", me)
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.ListAssignedIssues(e.ctx, e.team, "")
	assert.ErrorIs(t, err, ErrInvalid)
}

func TestListAssignedIssuesCapAndJSON(t *testing.T) {
	e := newIssueEnv(t, "CAP")
	me := model.NewId()
	for i := 0; i < 205; i++ {
		e.assigned(t, "i", me, e.sts[1], 2, int64(1000+i))
	}
	got := mustAssigned(t, e, e.team, me)
	require.Len(t, got, 200)
	assert.Equal(t, int64(1000+204), got[0].UpdateAt, "newest first")
	assert.Equal(t, int64(1000+5), got[199].UpdateAt, "the 5 oldest are cut")

	b, err := json.Marshal(got[0])
	require.NoError(t, err)
	var m map[string]any
	require.NoError(t, json.Unmarshal(b, &m))
	assert.Equal(t, "CAP-"+itoa(got[0].Number), m["key"], "key sits next to the issue fields")
	assert.Equal(t, me, m["assignee_id"])
	assert.Contains(t, m, "label_ids")
	assert.Contains(t, m, "title")
}
