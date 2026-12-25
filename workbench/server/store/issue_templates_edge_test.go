package store

import (
	"context"
	"io/fs"
	"slices"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func (e *issueEnv) tplEdge(t *testing.T, name string, labels ...string) *IssueTemplate {
	t.Helper()
	v := &IssueTemplate{ProjectID: e.p.ID, Name: name, Title: "T", Description: "D", Priority: 1, LabelIDs: labels, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssueTemplate(e.ctx, v))
	return v
}

// edgeOnePool leaves the store a single connection, so a transaction left open
// makes the next call fail at the deadline of the returned context.
func (e *issueEnv) edgeOnePool(t *testing.T) context.Context {
	t.Helper()
	e.s.db.SetMaxOpenConns(1)
	ctx, cancel := context.WithTimeout(e.ctx, budget(20*time.Second))
	t.Cleanup(func() {
		assert.NoError(t, ctx.Err(), "a call waited for a connection that never came back")
		cancel()
	})
	return ctx
}

// edgeAtOnceBehind runs the calls while nobody may write to table, so that each
// one gets as far as its insert before the first is saved.
func (e *issueEnv) edgeAtOnceBehind(t *testing.T, table string, calls ...func() error) []error {
	t.Helper()
	tx, err := e.s.db.Begin()
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	cardEdgeExec(t, tx, `LOCK TABLE `+table+` IN SHARE MODE`)
	release := time.AfterFunc(400*time.Millisecond, func() { _ = tx.Commit() })
	defer release.Stop()
	return surveyEdgeAtOnce(t, calls...)
}

// ---- migration 000019 ----

func TestTrackerViewEdgeMigration(t *testing.T) {
	s := &Store{db: newTestDB(t)}
	ctx := context.Background()
	old := fstest.MapFS{}
	entries, err := fs.ReadDir(migrationFiles, "migrations")
	require.NoError(t, err)
	for _, e := range entries {
		if e.Name() >= "000019" || !strings.HasSuffix(e.Name(), ".sql") {
			continue
		}
		body, err := fs.ReadFile(migrationFiles, "migrations/"+e.Name())
		require.NoError(t, err)
		old[e.Name()] = &fstest.MapFile{Data: body}
	}
	require.NoError(t, migrate(ctx, s.db, old))
	p := newProject(model.NewId(), "OLD")
	require.NoError(t, s.CreateProject(ctx, p))
	sts, err := s.ListStatuses(ctx, p.ID)
	require.NoError(t, err)
	label := &Label{TeamID: p.TeamID, Name: "l", Color: "#ff0000", CreatedBy: model.NewId()}
	require.NoError(t, s.CreateLabel(ctx, label))
	i := &Issue{ProjectID: p.ID, Title: "old", StatusID: sts[0].ID, CreatedBy: model.NewId(), LabelIDs: []string{label.ID}}
	require.NoError(t, s.CreateIssue(ctx, i))

	require.NoError(t, s.Migrate(ctx))
	got, err := s.GetIssue(ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, i, got, "old rows are untouched")
	tpl := &IssueTemplate{ProjectID: p.ID, Name: "n", LabelIDs: []string{label.ID}, CreatedBy: model.NewId()}
	require.NoError(t, s.CreateIssueTemplate(ctx, tpl))
	require.NoError(t, s.Migrate(ctx))
	assert.Equal(t, 1, countRows(t, s, "wb_issue_templates"), "a second run keeps the new rows")
	assert.Equal(t, 1, surveyEdgeInt(t, s, `SELECT count(*) FROM wb_schema_migrations WHERE version = 19`))
}

// The database refuses what the code should never send, and has the defaults of
// the plan.
func TestTrackerViewEdgeConstraints(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	tpl := `INSERT INTO wb_issue_templates (id, project_id, name, created_by, create_at, update_at) VALUES ($1, $2, $3, $1, 1, 1)`
	view := `INSERT INTO wb_tracker_views (id, project_id, user_id, name, view, create_at) VALUES ($1, $2, $1, 'n', $3, 1)`
	id := model.NewId()
	cardEdgeExec(t, e.s.db, tpl, id, e.p.ID, "Bug")
	got, err := e.s.GetIssueTemplate(e.ctx, id)
	require.NoError(t, err)
	assert.Equal(t, &IssueTemplate{ID: id, ProjectID: e.p.ID, Name: "Bug", LabelIDs: []string{}, CreatedBy: id, CreateAt: 1, UpdateAt: 1}, got)
	for _, layout := range []string{"list", "board", "table"} {
		vid := model.NewId()
		cardEdgeExec(t, e.s.db, view, vid, e.p.ID, layout)
		v, err := e.s.GetTrackerView(e.ctx, vid, vid)
		require.NoError(t, err)
		assert.Equal(t, &TrackerView{ID: vid, ProjectID: e.p.ID, UserID: vid, Name: "n", View: layout, CreateAt: 1}, v)
	}

	other := e.project(t, "XYZ")
	cardEdgeExec(t, e.s.db, tpl, model.NewId(), other.ID, "bug")
	for _, c := range []struct {
		code, query string
		args        []any
	}{
		{"23505", tpl, []any{model.NewId(), e.p.ID, "bUG"}},
		{"23503", tpl, []any{model.NewId(), model.NewId(), "x"}},
		{"23503", view, []any{model.NewId(), model.NewId(), "list"}},
		{"23514", view, []any{model.NewId(), e.p.ID, "time"}},
		{"23514", view, []any{model.NewId(), e.p.ID, "List"}},
		{"23514", `UPDATE wb_issue_templates SET priority = 5 WHERE id = $1`, []any{id}},
		{"23514", `UPDATE wb_issue_templates SET priority = -1 WHERE id = $1`, []any{id}},
		{"23514", `UPDATE wb_issue_templates SET description = repeat('é', 20001) WHERE id = $1`, []any{id}},
		{"22001", `UPDATE wb_issue_templates SET name = repeat('é', 65) WHERE id = $1`, []any{id}},
		{"22001", `UPDATE wb_issue_templates SET title = repeat('é', 257) WHERE id = $1`, []any{id}},
		{"22001", `UPDATE wb_tracker_views SET query = repeat('é', 1001) WHERE project_id = $1`, []any{e.p.ID}},
	} {
		_, err := e.s.db.Exec(c.query, c.args...)
		require.Error(t, err, c.query)
		feCheckCode(t, err, c.code)
	}
}

func TestTrackerViewEdgeProjectCascade(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	other := e.project(t, "XYZ")
	user := model.NewId()
	for _, p := range []*Project{e.p, other} {
		require.NoError(t, e.s.CreateIssueTemplate(e.ctx, &IssueTemplate{ProjectID: p.ID, Name: "n", CreatedBy: user}))
		require.NoError(t, e.s.CreateTrackerView(e.ctx, &TrackerView{ProjectID: p.ID, UserID: user, Name: "n", View: "list"}))
	}
	// A project is normally soft-deleted: nothing new can be saved in it.
	require.NoError(t, e.s.DeleteProject(e.ctx, e.p.ID))
	assert.ErrorIs(t, e.s.CreateIssueTemplate(e.ctx, &IssueTemplate{ProjectID: e.p.ID, Name: "m", CreatedBy: user}), ErrNotFound)
	assert.ErrorIs(t, e.s.CreateTrackerView(e.ctx, &TrackerView{ProjectID: e.p.ID, UserID: user, Name: "m", View: "list"}), ErrNotFound)

	cardEdgeExec(t, e.s.db, `DELETE FROM wb_statuses WHERE project_id = $1`, e.p.ID) // statuses alone hold a project back
	cardEdgeExec(t, e.s.db, `DELETE FROM wb_projects WHERE id = $1`, e.p.ID)
	for _, table := range []string{"wb_issue_templates", "wb_tracker_views"} {
		assert.Equal(t, 1, countRows(t, e.s, table), table)
		assert.Equal(t, 1, countRowsWhere(t, e.s, table, "project_id", other.ID), table)
	}
}

// ---- templates ----

func TestIssueTemplateEdgeText(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	face := "\U0001F600"
	longest := &IssueTemplate{ProjectID: e.p.ID, Name: " \t" + strings.Repeat(face, 64) + "\n ", Title: "  " + strings.Repeat(face, 256) + "  ",
		Description: strings.Repeat(face, maxTemplateDescription), Priority: 4, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssueTemplate(e.ctx, longest))
	assert.Equal(t, strings.Repeat(face, 64), longest.Name)
	assert.Equal(t, strings.Repeat(face, 256), longest.Title)
	stored, err := e.s.GetIssueTemplate(e.ctx, longest.ID)
	require.NoError(t, err)
	assert.Equal(t, longest, stored)

	// A description is kept as typed; a blank title is no title.
	raw := &IssueTemplate{ProjectID: e.p.ID, Name: "../a/b", Title: " \t ", Description: "  steps\n\n ", CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssueTemplate(e.ctx, raw))
	assert.Equal(t, "../a/b", raw.Name)
	assert.Empty(t, raw.Title)
	assert.Equal(t, "  steps\n\n ", raw.Description)

	str := func(v string) *string { return &v }
	num := func(v int) *int { return &v }
	twentyOne := []string{}
	for range maxIssueLabels + 1 {
		twentyOne = append(twentyOne, model.NewId())
	}
	before, err := e.s.GetIssueTemplate(e.ctx, raw.ID)
	require.NoError(t, err)
	ctx := e.edgeOnePool(t)
	for name, p := range map[string]IssueTemplatePatch{
		"blank name":       {Name: str(" \t\n")},
		"long name":        {Name: str(strings.Repeat(face, 65))},
		"nul name":         {Name: str("a\x00b")},
		"broken name":      {Name: str("a\xf0\x9f")},
		"long title":       {Title: str(strings.Repeat(face, 257))},
		"nul title":        {Title: str("a\x00b")},
		"broken title":     {Title: str("\xc3\x28")},
		"long text":        {Description: str(strings.Repeat(face, maxTemplateDescription+1))},
		"nul text":         {Description: str("a\x00b")},
		"broken text":      {Description: str("\xff")},
		"priority 5":       {Priority: num(5)},
		"priority -1":      {Priority: num(-1)},
		"missing label":    {LabelIDs: &[]string{model.NewId()}},
		"malformed label":  {LabelIDs: &[]string{""}},
		"21 labels":        {LabelIDs: &twentyOne},
		"good then broken": {Title: str("new"), Priority: num(9)},
	} {
		_, err := e.s.PatchIssueTemplate(ctx, raw.ID, p)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	_, err = e.s.PatchIssueTemplate(ctx, raw.ID, IssueTemplatePatch{Name: str(longest.Name)})
	assert.ErrorIs(t, err, ErrConflict)
	_, err = e.s.PatchIssueTemplate(ctx, model.NewId(), IssueTemplatePatch{Priority: num(1)})
	assert.ErrorIs(t, err, ErrNotFound)
	for range 2 {
		assert.ErrorIs(t, e.s.CreateIssueTemplate(ctx, &IssueTemplate{ProjectID: e.p.ID, Name: raw.Name, CreatedBy: e.team}), ErrConflict)
		assert.ErrorIs(t, e.s.CreateIssueTemplate(ctx, &IssueTemplate{ProjectID: model.NewId(), Name: "x", CreatedBy: e.team}), ErrNotFound)
	}
	assert.ErrorIs(t, e.s.CreateIssueTemplate(ctx, &IssueTemplate{ProjectID: e.p.ID, Name: "x", LabelIDs: []string{model.NewId()}, CreatedBy: e.team}), ErrInvalid)
	assert.Equal(t, 2, countRows(t, e.s, "wb_issue_templates"))
	after, err := e.s.GetIssueTemplate(ctx, raw.ID)
	require.NoError(t, err)
	assert.Equal(t, before, after)
	assert.Zero(t, e.s.db.Stats().InUse)
}

func TestIssueTemplateEdgePatch(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	labels := e.labels(t, maxIssueLabels+1)
	tpl, bystander := e.tplEdge(t, "Bug", labels[3], labels[1], labels[3]), e.tplEdge(t, "other")
	assert.Equal(t, []string{labels[1], labels[3]}, tpl.LabelIDs)
	cardEdgeExec(t, e.s.db, `UPDATE wb_issue_templates SET update_at = 5, create_at = 5`)
	tpl.CreateAt, tpl.UpdateAt, bystander.CreateAt, bystander.UpdateAt = 5, 5, 5, 5

	// The same values, however they are written, are no change.
	name, title, text, priority := " Bug ", " T", "D", 1
	same := []string{labels[3], labels[1], labels[1]}
	got, err := e.s.PatchIssueTemplate(e.ctx, tpl.ID, IssueTemplatePatch{Name: &name, Title: &title, Description: &text, Priority: &priority, LabelIDs: &same})
	require.NoError(t, err)
	assert.Equal(t, tpl, got)

	// Every field alone changes that field and update_at only.
	want := *tpl
	upper, newTitle, newText, zero, twenty, none := "BUG", "new", "", 0, labels[:maxIssueLabels], []string{}
	for k, c := range []struct {
		p     IssueTemplatePatch
		apply func()
	}{
		{IssueTemplatePatch{Name: &upper}, func() { want.Name = upper }}, // its own name in another case
		{IssueTemplatePatch{Title: &newTitle}, func() { want.Title = newTitle }},
		{IssueTemplatePatch{Description: &newText}, func() { want.Description = newText }},
		{IssueTemplatePatch{Priority: &zero}, func() { want.Priority = 0 }},
		{IssueTemplatePatch{LabelIDs: &twenty}, func() { want.LabelIDs = twenty }},
		{IssueTemplatePatch{LabelIDs: &none}, func() { want.LabelIDs = none }},
	} {
		cardEdgeExec(t, e.s.db, `UPDATE wb_issue_templates SET update_at = 5`)
		got, err := e.s.PatchIssueTemplate(e.ctx, tpl.ID, c.p)
		require.NoError(t, err, k)
		c.apply()
		assert.Greater(t, got.UpdateAt, int64(5), k)
		want.UpdateAt = got.UpdateAt
		assert.Equal(t, &want, got, k)
		stored, err := e.s.GetIssueTemplate(e.ctx, tpl.ID)
		require.NoError(t, err)
		assert.Equal(t, &want, stored, k)
	}
	untouched, err := e.s.GetIssueTemplate(e.ctx, bystander.ID)
	require.NoError(t, err)
	assert.Equal(t, bystander, untouched)
	require.NoError(t, e.s.DeleteIssueTemplate(e.ctx, tpl.ID))
	assert.Equal(t, 1, countRows(t, e.s, "wb_issue_templates"))
	e.tplEdge(t, "bug") // the name is free again
}

// A template outlives its labels, and its other fields stay editable.
func TestIssueTemplateEdgeDeletedLabels(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	labels := e.labels(t, 3)
	tpl := e.tplEdge(t, "Bug", labels...)
	_, err := e.s.DeleteLabel(e.ctx, labels[1])
	require.NoError(t, err)
	left := []string{labels[0], labels[2]}
	read := func(want []string) {
		t.Helper()
		got, err := e.s.GetIssueTemplate(e.ctx, tpl.ID)
		require.NoError(t, err)
		assert.Equal(t, want, got.LabelIDs)
		list, err := e.s.ListIssueTemplates(e.ctx, e.p.ID)
		require.NoError(t, err)
		require.Len(t, list, 1)
		assert.Equal(t, got, list[0])
	}
	read(left)
	title := "new"
	got, err := e.s.PatchIssueTemplate(e.ctx, tpl.ID, IssueTemplatePatch{Title: &title})
	require.NoError(t, err)
	assert.Equal(t, left, got.LabelIDs)
	assert.Equal(t, title, got.Title)
	read(left)
	_, err = e.s.PatchIssueTemplate(e.ctx, tpl.ID, IssueTemplatePatch{LabelIDs: &labels})
	assert.ErrorIs(t, err, ErrInvalid, "a deleted label cannot be chosen again")
	for _, id := range left {
		_, err = e.s.DeleteLabel(e.ctx, id)
		require.NoError(t, err)
	}
	read([]string{})
	priority := 3
	got, err = e.s.PatchIssueTemplate(e.ctx, tpl.ID, IssueTemplatePatch{Priority: &priority})
	require.NoError(t, err)
	assert.Equal(t, 3, got.Priority)
	read([]string{})
}

func TestIssueTemplateEdgeListScope(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	xyz := e.project(t, "XYZ")
	require.NoError(t, e.s.CreateIssueTemplate(e.ctx, &IssueTemplate{ProjectID: xyz.ID, Name: "Beta", CreatedBy: e.team}))
	for _, n := range []string{"Gamma", "Alpha", "beta"} {
		e.tplEdge(t, n)
	}
	got, err := e.s.ListIssueTemplates(e.ctx, e.p.ID)
	require.NoError(t, err)
	names := []string{}
	for _, v := range got {
		names = append(names, v.Name)
	}
	assert.Equal(t, []string{"Alpha", "beta", "Gamma"}, names)
}

func TestIssueTemplateEdgeCreateRaces(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	create := func(p *Project, name string) func() error {
		return func() error {
			return e.s.CreateIssueTemplate(e.ctx, &IssueTemplate{ProjectID: p.ID, Name: name, CreatedBy: model.NewId()})
		}
	}
	// The same name at once, in several spellings: one is saved.
	assert.Equal(t, 1, surveyEdgeWins(t, e.edgeAtOnceBehind(t, "wb_issue_templates", create(e.p, "Bug"), create(e.p, "BUG"), create(e.p, " bug ")), ErrConflict))

	// 48 exist: of five creators at once, two get in. Another project has its own cap.
	for n := range maxIssueTemplates - 3 {
		require.NoError(t, create(e.p, strconv.Itoa(n))())
	}
	calls := []func() error{}
	for n := range 5 {
		calls = append(calls, create(e.p, "race"+strconv.Itoa(n)))
	}
	assert.Equal(t, 2, surveyEdgeWins(t, e.edgeAtOnceBehind(t, "wb_issue_templates", calls...), ErrConflict))
	assert.Equal(t, maxIssueTemplates, countRows(t, e.s, "wb_issue_templates"))
	require.NoError(t, create(e.project(t, "XYZ"), "x")())

	list, err := e.s.ListIssueTemplates(e.ctx, e.p.ID)
	require.NoError(t, err)
	require.NoError(t, e.s.DeleteIssueTemplate(e.ctx, list[0].ID))
	require.NoError(t, create(e.p, "room again")())
	assert.ErrorIs(t, create(e.p, "full again")(), ErrConflict)
}

// Two edits of different fields at once both last, and a template deleted
// meanwhile is not brought back.
func TestIssueTemplateEdgePatchRaces(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	labels := e.labels(t, 2)
	tpl := e.tplEdge(t, "Bug", labels[0])
	priority := 4
	patch := func() error {
		_, err := e.s.PatchIssueTemplate(e.ctx, tpl.ID, IssueTemplatePatch{Priority: &priority})
		return err
	}
	require.NoError(t, itEdgeWaits(t, e.s, patch, `UPDATE wb_issue_templates SET title = 'theirs', label_ids = $2 WHERE id = $1`, tpl.ID, pq.Array(labels)))
	got, err := e.s.GetIssueTemplate(e.ctx, tpl.ID)
	require.NoError(t, err)
	assert.Equal(t, "theirs", got.Title)
	assert.Equal(t, 4, got.Priority)
	assert.True(t, slices.Equal(labels, got.LabelIDs))

	// A label being deleted while it is chosen is refused.
	both := []string{labels[1]}
	err = itEdgeWaits(t, e.s, func() error {
		_, err := e.s.PatchIssueTemplate(e.ctx, tpl.ID, IssueTemplatePatch{LabelIDs: &both})
		return err
	}, `DELETE FROM wb_labels WHERE id = $1`, labels[1])
	assert.ErrorIs(t, err, ErrInvalid)

	priority = 2
	assert.ErrorIs(t, itEdgeWaits(t, e.s, patch, `DELETE FROM wb_issue_templates WHERE id = $1`, tpl.ID), ErrNotFound)
	assert.Zero(t, countRows(t, e.s, "wb_issue_templates"))
}
