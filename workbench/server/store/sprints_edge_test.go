package store

import (
	"context"
	"database/sql"
	"io/fs"
	"maps"
	"slices"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- helpers ----

// sprintEdgeEnv is an issueEnv whose every query and open transaction the
// database itself ends after a while, so nothing outlives a failed test.
func sprintEdgeEnv(t *testing.T) *issueEnv {
	t.Helper()
	e := newIssueEnv(t, "ABC")
	var schema string
	require.NoError(t, e.s.db.QueryRow(`SELECT current_schema()`).Scan(&schema))
	db, err := sql.Open("postgres", dsn(schema)+"&statement_timeout=15000&idle_in_transaction_session_timeout=15000")
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	db.SetMaxOpenConns(20)
	e.s = &Store{db: db}
	ctx, cancel := context.WithTimeout(e.ctx, budget(60*time.Second))
	t.Cleanup(cancel)
	e.ctx = ctx
	return e
}

// sprintEdgeOn turns sprints on for a project at noon of the first day in zone.
func (e *issueEnv) sprintEdgeOn(t *testing.T, p *Project, weeks int, first, zone string) []*Sprint {
	t.Helper()
	require.NoError(t, e.s.EnableSprints(e.ctx, p.ID, model.NewId(), weeks, first, zone, at(t, zone, first+" 12:00")))
	return e.sprintEdgeOpen(t, p)
}

// sprintEdgeAll returns every sprint of a project, oldest first.
func (e *issueEnv) sprintEdgeAll(t *testing.T, p *Project) []*Sprint {
	t.Helper()
	out, err := querySprints(e.ctx, e.s.db, `project_id = $1 ORDER BY number`, p.ID)
	require.NoError(t, err)
	return out
}

func (e *issueEnv) sprintEdgeOpen(t *testing.T, p *Project) []*Sprint {
	t.Helper()
	return slices.DeleteFunc(e.sprintEdgeAll(t, p), func(sp *Sprint) bool { return sp.ClosedAt != 0 })
}

// sprintEdgeSound checks what always holds while sprints are on and caught up to
// now: numbers without a hole, two open sprints at the end, no overlap and no
// gap from sprint number from onwards. It returns the sprints.
func (e *issueEnv) sprintEdgeSound(t *testing.T, p *Project, from int, now int64) []*Sprint {
	t.Helper()
	all := e.sprintEdgeAll(t, p)
	require.GreaterOrEqual(t, len(all), 2)
	for n, sp := range all {
		assert.Equal(t, n+1, sp.Number)
		assert.Equal(t, n >= len(all)-2, sp.ClosedAt == 0, "sprint %d of %d", n+1, len(all))
		if n+1 > from {
			assert.Equal(t, all[n-1].EndAt, sp.StartAt, "sprint %d follows the one before", n+1)
		}
	}
	assert.Greater(t, all[len(all)-2].EndAt, now, "nothing is overdue")
	e.sprintEdgeNoOrphans(t)
	return all
}

// sprintEdgeNoOrphans checks that no issue points at a missing or foreign sprint.
func (e *issueEnv) sprintEdgeNoOrphans(t *testing.T) {
	t.Helper()
	assert.Zero(t, surveyEdgeInt(t, e.s, `SELECT count(*) FROM wb_issues i WHERE sprint_id <> ''
		AND NOT EXISTS (SELECT 1 FROM wb_sprints s WHERE s.id = i.sprint_id AND s.project_id = i.project_id)`), "issues in a missing sprint")
}

// sprintEdgeStranded counts unfinished issues in closed sprints.
func (e *issueEnv) sprintEdgeStranded(t *testing.T) int {
	t.Helper()
	return surveyEdgeInt(t, e.s, `SELECT count(*) FROM wb_issues i JOIN wb_sprints s ON s.id = i.sprint_id JOIN wb_statuses st ON st.id = i.status_id
		WHERE s.closed_at <> 0 AND st.category NOT IN ('completed', 'canceled')`)
}

// sprintEdgeDump returns the rows of every table as text.
func (e *issueEnv) sprintEdgeDump(t *testing.T) map[string]string {
	t.Helper()
	rows, err := e.s.db.QueryContext(e.ctx, `SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()`)
	require.NoError(t, err)
	defer rows.Close()
	names := []string{}
	for rows.Next() {
		var n string
		require.NoError(t, rows.Scan(&n))
		names = append(names, n)
	}
	require.NoError(t, rows.Err())
	require.Greater(t, len(names), 30)
	out := map[string]string{}
	for _, n := range names {
		var body string
		require.NoError(t, e.s.db.QueryRowContext(e.ctx, `SELECT coalesce(string_agg(to_jsonb(x)::text, E'\n' ORDER BY to_jsonb(x)::text), '') FROM `+n+` x`).Scan(&body))
		out[n] = body
	}
	// What a sprint change may touch on an issue is kept apart from the rest.
	var rest string
	require.NoError(t, e.s.db.QueryRowContext(e.ctx, `SELECT coalesce(string_agg((to_jsonb(x) - 'sprint_id' - 'update_at')::text, E'\n' ORDER BY id), '') FROM wb_issues x`).Scan(&rest))
	out["issues without sprint"] = rest
	return out
}

// sprintEdgeChanged names the tables that differ between two dumps.
func sprintEdgeChanged(a, b map[string]string) []string {
	out := []string{}
	for _, n := range slices.Sorted(maps.Keys(a)) {
		if a[n] != b[n] {
			out = append(out, n)
		}
	}
	return out
}

func (e *issueEnv) sprintEdgeUpdateAt(t *testing.T, i *Issue) int64 {
	t.Helper()
	return int64(surveyEdgeInt(t, e.s, `SELECT update_at FROM wb_issues WHERE id = $1`, i.ID))
}

// sprintEdgeForget removes a project's sprints as if they were never on.
func (e *issueEnv) sprintEdgeForget(t *testing.T, p *Project) {
	t.Helper()
	cardEdgeExec(t, e.s.db, `DELETE FROM wb_sprint_settings WHERE project_id = $1`, p.ID)
	cardEdgeExec(t, e.s.db, `DELETE FROM wb_sprints WHERE project_id = $1`, p.ID)
}

func sprintEdgeUTC(t *testing.T, v string) int64 {
	t.Helper()
	d, err := time.Parse(time.RFC3339, v)
	require.NoError(t, err)
	return d.UnixMilli()
}

// ---- migration 000020 ----

func TestSprintEdgeMigration(t *testing.T) {
	s := &Store{db: newTestDB(t)}
	ctx, cancel := context.WithTimeout(context.Background(), budget(30*time.Second))
	defer cancel()
	old := fstest.MapFS{}
	entries, err := fs.ReadDir(migrationFiles, "migrations")
	require.NoError(t, err)
	for _, e := range entries {
		if e.Name() >= "000020" || !strings.HasSuffix(e.Name(), ".sql") {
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
	m := &Milestone{ProjectID: p.ID, Name: "m", CreatedBy: model.NewId()}
	require.NoError(t, s.CreateMilestone(ctx, m))
	issues := []*Issue{}
	for _, st := range sts {
		i := &Issue{ProjectID: p.ID, Title: "old", StatusID: st.ID, CreatedBy: model.NewId(), MilestoneID: m.ID}
		require.NoError(t, s.CreateIssue(ctx, i))
		issues = append(issues, i)
	}

	require.NoError(t, s.Migrate(ctx))
	for _, i := range issues {
		got, err := s.GetIssue(ctx, i.ID)
		require.NoError(t, err)
		assert.Equal(t, i, got, "old rows are untouched and in no sprint")
	}
	got, err := s.GetSprints(ctx, p.ID)
	require.NoError(t, err)
	assert.Equal(t, &Sprints{Items: []*Sprint{}}, got, "sprints start turned off")

	require.NoError(t, s.EnableSprints(ctx, p.ID, model.NewId(), 1, "2026-03-02", "UTC", at(t, "UTC", "2026-03-02 09:00")))
	require.NoError(t, s.Migrate(ctx))
	assert.Equal(t, 2, countRows(t, s, "wb_sprints"), "a second run keeps the new rows")
	assert.Equal(t, 1, surveyEdgeInt(t, s, `SELECT count(*) FROM wb_schema_migrations WHERE version = 20`))
	assert.Equal(t, 5, surveyEdgeInt(t, s, `SELECT count(*) FROM wb_issues WHERE sprint_id = ''`))
	// Not from pg_indexes: that reads every schema and trips over dropped ones.
	for name, def := range map[string]string{"idx_wb_sprints_due": "(end_at) WHERE (closed_at = 0)", "idx_wb_issues_sprint": "(sprint_id) WHERE "} {
		var got string
		require.NoError(t, s.db.QueryRowContext(ctx, `SELECT coalesce(pg_get_indexdef(to_regclass($1)), '')`, name).Scan(&got))
		assert.Contains(t, got, def, name)
	}
}

// The database refuses what the code should never send.
func TestSprintEdgeConstraints(t *testing.T) {
	e := sprintEdgeEnv(t)
	other := e.project(t, "XYZ")
	id := model.NewId
	set := `INSERT INTO wb_sprint_settings (project_id, length_weeks, timezone, created_by, create_at, update_at) VALUES ($1, $2, 'UTC', $1, 1, 1)`
	sp := `INSERT INTO wb_sprints (id, project_id, number, start_at, end_at) VALUES ($1, $2, $3, $4, $5)`
	cardEdgeExec(t, e.s.db, set, e.p.ID, 1)
	cardEdgeExec(t, e.s.db, set, other.ID, 4)
	kept := id()
	cardEdgeExec(t, e.s.db, sp, kept, e.p.ID, 1, 10, 11)
	cardEdgeExec(t, e.s.db, sp, id(), e.p.ID, 2, 11, 12)
	cardEdgeExec(t, e.s.db, sp, id(), other.ID, 1, 10, 11)
	i := e.issue(t, "a")
	before := e.sprintEdgeDump(t)
	third := e.project(t, "THR")
	for name, c := range map[string]struct {
		query, constraint string
		args              []any
	}{
		"0 weeks":          {set, "length_weeks_check", []any{third.ID, 0}},
		"5 weeks":          {set, "length_weeks_check", []any{third.ID, 5}},
		"on twice":         {set, "pkey", []any{e.p.ID, 2}},
		"settings orphan":  {set, "fkey", []any{id(), 2}},
		"sprint orphan":    {sp, "fkey", []any{id(), id(), 1, 10, 11}},
		"number 0":         {sp, "number_check", []any{id(), e.p.ID, 0, 10, 11}},
		"number twice":     {sp, "number_key", []any{id(), e.p.ID, 2, 20, 21}},
		"id twice":         {sp, "pkey", []any{kept, e.p.ID, 3, 20, 21}},
		"empty":            {sp, "check", []any{id(), e.p.ID, 3, 20, 20}},
		"backwards":        {sp, "check", []any{id(), e.p.ID, 3, 20, 19}},
		"issue sprint nil": {`UPDATE wb_issues SET sprint_id = NULL WHERE id = $1`, "null value", []any{i.ID}},
		"issue sprint 27":  {`UPDATE wb_issues SET sprint_id = repeat('a', 27) WHERE id = $1`, "too long", []any{i.ID}},
	} {
		_, err := e.s.db.ExecContext(e.ctx, c.query, c.args...)
		assert.ErrorContains(t, err, c.constraint, name)
	}
	assert.NotContains(t, sprintEdgeChanged(before, e.sprintEdgeDump(t)), "wb_sprints")
	assert.Equal(t, 3, surveyEdgeInt(t, e.s, `SELECT count(*) FROM wb_sprints WHERE closed_at = 0`), "a new sprint is open")
}

// ---- project delete ----

func TestSprintEdgeProjectDelete(t *testing.T) {
	e := sprintEdgeEnv(t)
	other := e.project(t, "XYZ")
	sps := e.sprintEdgeOn(t, e.p, 1, "2026-03-02", "UTC")
	e.sprintEdgeOn(t, other, 1, "2026-03-02", "UTC")
	i := e.sprintIssue(t, stTodo, sps[0].ID)
	off := e.project(t, "OFF")
	require.NoError(t, e.s.DeleteProject(e.ctx, e.p.ID))
	require.NoError(t, e.s.DeleteProject(e.ctx, off.ID))

	before := e.sprintEdgeDump(t)
	late := sps[1].EndAt + 1
	rolled, err := e.s.RollSprints(e.ctx, e.p.ID, late)
	require.NoError(t, err)
	assert.False(t, rolled)
	assert.ErrorIs(t, e.s.SetSprintLength(e.ctx, e.p.ID, 2, late), ErrNotFound)
	assert.ErrorIs(t, e.s.DisableSprints(e.ctx, e.p.ID, late), ErrNotFound)
	for _, p := range []*Project{e.p, off} {
		assert.ErrorIs(t, e.s.EnableSprints(e.ctx, p.ID, model.NewId(), 1, "2026-03-02", "UTC", at(t, "UTC", "2026-03-02 09:00")), ErrNotFound)
	}
	due, err := e.s.DueSprintProjects(e.ctx, late)
	require.NoError(t, err)
	require.Len(t, due, 1)
	assert.Equal(t, other.ID, due[0].ID)
	assert.Empty(t, sprintEdgeChanged(before, e.sprintEdgeDump(t)))
	assert.Equal(t, sps[0].ID, e.sprintOf(t, i))

	// Removed for good: its sprints and settings go too, no one else's.
	cardEdgeExec(t, e.s.db, `DELETE FROM wb_issues WHERE project_id = $1`, e.p.ID)
	cardEdgeExec(t, e.s.db, `DELETE FROM wb_statuses WHERE project_id = $1`, e.p.ID)
	cardEdgeExec(t, e.s.db, `DELETE FROM wb_projects WHERE id = $1`, e.p.ID)
	assert.Zero(t, countRowsWhere(t, e.s, "wb_sprints", "project_id", e.p.ID))
	assert.Zero(t, countRowsWhere(t, e.s, "wb_sprint_settings", "project_id", e.p.ID))
	assert.Equal(t, 2, countRowsWhere(t, e.s, "wb_sprints", "project_id", other.ID))
	assert.Equal(t, 1, countRowsWhere(t, e.s, "wb_sprint_settings", "project_id", other.ID))
	rolled, err = e.s.RollSprints(e.ctx, e.p.ID, late)
	require.NoError(t, err)
	assert.False(t, rolled)
}

// ---- turning on ----

// Both ends of the 28 days, one millisecond either side of the zone's midnight.
func TestSprintEdgeFirstDay(t *testing.T) {
	e := sprintEdgeEnv(t)
	on := func(day, zone string, now int64) error {
		return e.s.EnableSprints(e.ctx, e.p.ID, model.NewId(), 1, day, zone, now)
	}
	for _, zone := range []string{"UTC", "Pacific/Kiritimati", "Pacific/Auckland", "Asia/Kolkata", "America/Los_Angeles", "Pacific/Pago_Pago"} {
		midnight := at(t, zone, "2026-03-10 00:00")
		for _, c := range []struct {
			now                       int64
			yesterday, today, in28, x string
		}{
			{midnight - 1, "2026-03-08", "2026-03-09", "2026-04-06", "2026-04-07"},
			{midnight, "2026-03-09", "2026-03-10", "2026-04-07", "2026-04-08"},
		} {
			assert.ErrorIs(t, on(c.yesterday, zone, c.now), ErrInvalid, "%s yesterday", zone)
			assert.ErrorIs(t, on(c.x, zone, c.now), ErrInvalid, "%s in 29 days", zone)
			assert.Zero(t, countRows(t, e.s, "wb_sprints"))
			for _, day := range []string{c.today, c.in28} {
				require.NoError(t, on(day, zone, c.now), "%s %s", zone, day)
				all := e.sprintEdgeAll(t, e.p)
				require.Len(t, all, 2)
				assert.Equal(t, at(t, zone, day+" 00:00"), all[0].StartAt, "%s %s", zone, day)
				e.sprintEdgeForget(t, e.p)
			}
		}
	}
	// 28 days are calendar days, also in a month with a clock change and over new year.
	require.NoError(t, on("2026-04-05", "America/New_York", at(t, "America/New_York", "2026-03-08 23:59")))
	e.sprintEdgeForget(t, e.p)
	assert.ErrorIs(t, on("2026-04-06", "America/New_York", at(t, "America/New_York", "2026-03-08 23:59")), ErrInvalid)
	require.NoError(t, on("2027-01-28", "UTC", at(t, "UTC", "2026-12-31 23:59")))
}

func TestSprintEdgeBadValues(t *testing.T) {
	e := sprintEdgeEnv(t)
	now := at(t, "UTC", "2024-02-28 12:00")
	before := e.sprintEdgeDump(t)
	on := func(project, user string, weeks int, day, zone string) error {
		return e.s.EnableSprints(e.ctx, project, user, weeks, day, zone, now)
	}
	for _, zone := range []string{"", " ", "Local", "local", "Mars/Base", "UTC\x00", "\x00", "Europe", "../UTC", "/etc/localtime", `Europe\Berlin`, " UTC", "UTC ", "+01:00", "Europe/Berlin/x", strings.Repeat("a", 65)} {
		assert.ErrorIs(t, on(e.p.ID, model.NewId(), 1, "2024-02-28", zone), ErrInvalid, "zone %q", zone)
	}
	for _, day := range []string{"", " ", "today", "2024-02-30", "2024-2-28", "24-02-28", "28.02.2024", "20240228", "2024-02-28T00:00:00Z", "2024-02-28 ", " 2024-02-28", "2024-02-28\x00", "\x00", "2024-00-28", "2024-02-00", "0000-00-00", "-2024-02-28", "9999-12-31", "0001-01-01"} {
		assert.ErrorIs(t, on(e.p.ID, model.NewId(), 1, day, "UTC"), ErrInvalid, "day %q", day)
	}
	for _, weeks := range []int{-1 << 40, -1, 0, 5, 1 << 40} {
		assert.ErrorIs(t, on(e.p.ID, model.NewId(), weeks, "2024-02-28", "UTC"), ErrInvalid, weeks)
	}
	for _, id := range []string{"", "x", "a\x00", strings.Repeat("a", 25) + "\x00", e.p.ID + "a"} {
		_, rollErr := e.s.RollSprints(e.ctx, id, now)
		_, getErr := e.s.GetSprints(e.ctx, id)
		for name, err := range map[string]error{
			"on": on(id, model.NewId(), 1, "2024-02-28", "UTC"), "user": on(e.p.ID, id, 1, "2024-02-28", "UTC"), "roll": rollErr, "get": getErr,
			"length": e.s.SetSprintLength(e.ctx, id, 1, now), "off": e.s.DisableSprints(e.ctx, id, now),
		} {
			assert.ErrorIs(t, err, ErrInvalid, "%s %q", name, id)
		}
	}
	for name, err := range map[string]error{
		"on": on(model.NewId(), model.NewId(), 1, "2024-02-28", "UTC"), "length": e.s.SetSprintLength(e.ctx, e.p.ID, 2, now), "off": e.s.DisableSprints(e.ctx, e.p.ID, now),
	} {
		assert.ErrorIs(t, err, ErrNotFound, name)
	}
	rolled, err := e.s.RollSprints(e.ctx, e.p.ID, now)
	require.NoError(t, err)
	assert.False(t, rolled)
	assert.Empty(t, sprintEdgeChanged(before, e.sprintEdgeDump(t)))

	// 1 and 4 weeks are in, and 29 February is a day.
	for _, weeks := range []int{1, 4} {
		require.NoError(t, on(e.p.ID, model.NewId(), weeks, "2024-02-29", "UTC"))
		all := e.sprintEdgeSound(t, e.p, 1, now)
		assert.Equal(t, int64(weeks)*7*24*3600*1000, all[1].EndAt-all[1].StartAt)
		before = e.sprintEdgeDump(t)
		for _, bad := range []int{-1, 0, 5} {
			assert.ErrorIs(t, e.s.SetSprintLength(e.ctx, e.p.ID, bad, now), ErrInvalid)
		}
		assert.ErrorIs(t, on(e.p.ID, model.NewId(), 2, "2024-02-28", "UTC"), ErrConflict)
		assert.Empty(t, sprintEdgeChanged(before, e.sprintEdgeDump(t)), "a refused call changes nothing")
		e.sprintEdgeForget(t, e.p)
	}
}

func TestSprintEdgeOnAtOnce(t *testing.T) {
	e := sprintEdgeEnv(t)
	calls := []func() error{}
	for n := range 5 {
		calls = append(calls, func() error {
			return e.s.EnableSprints(e.ctx, e.p.ID, model.NewId(), n%4+1, "2026-03-02", "UTC", at(t, "UTC", "2026-03-02 09:00"))
		})
	}
	assert.Equal(t, 1, surveyEdgeWins(t, e.edgeAtOnceBehind(t, "wb_sprint_settings", calls...), ErrConflict))
	all := e.sprintEdgeSound(t, e.p, 1, at(t, "UTC", "2026-03-02 09:00"))
	assert.Len(t, all, 2)
}

// ---- clock changes ----

// The instants are written out in UTC, so they do not depend on the code's
// own idea of a day.
func TestSprintEdgeClockChanges(t *testing.T) {
	e := sprintEdgeEnv(t)
	for _, c := range []struct {
		name, zone, first string
		want              []string // the start of the first and the next three
	}{
		{"New York, change on the boundary, spring", "America/New_York", "2026-03-01", []string{"2026-03-01T05:00:00Z", "2026-03-08T05:00:00Z", "2026-03-15T04:00:00Z", "2026-03-22T04:00:00Z"}},
		{"New York, change on the boundary, autumn", "America/New_York", "2026-10-25", []string{"2026-10-25T04:00:00Z", "2026-11-01T04:00:00Z", "2026-11-08T05:00:00Z", "2026-11-15T05:00:00Z"}},
		{"Berlin, inside, spring", "Europe/Berlin", "2026-03-23", []string{"2026-03-22T23:00:00Z", "2026-03-29T22:00:00Z", "2026-04-05T22:00:00Z", "2026-04-12T22:00:00Z"}},
		{"Berlin, inside, autumn", "Europe/Berlin", "2026-10-19", []string{"2026-10-18T22:00:00Z", "2026-10-25T23:00:00Z", "2026-11-01T23:00:00Z", "2026-11-08T23:00:00Z"}},
		// No midnight on 8 March: the day begins at 01:00. The sprint after it is at midnight again.
		{"Havana, skipped midnight between", "America/Havana", "2026-03-01", []string{"2026-03-01T05:00:00Z", "2026-03-08T05:00:00Z", "2026-03-15T04:00:00Z", "2026-03-22T04:00:00Z"}},
		{"Havana, skipped midnight first", "America/Havana", "2026-03-08", []string{"2026-03-08T05:00:00Z", "2026-03-15T04:00:00Z", "2026-03-22T04:00:00Z", "2026-03-29T04:00:00Z"}},
		// Midnight of 2 November 2025 comes twice: the first counts. Not 2026: tz
		// releases disagree on whether Cuba changes its clocks that autumn.
		{"Havana, doubled midnight between", "America/Havana", "2025-10-26", []string{"2025-10-26T04:00:00Z", "2025-11-02T04:00:00Z", "2025-11-09T05:00:00Z", "2025-11-16T05:00:00Z"}},
		{"Havana, doubled midnight first", "America/Havana", "2025-11-02", []string{"2025-11-02T04:00:00Z", "2025-11-09T05:00:00Z", "2025-11-16T05:00:00Z", "2025-11-23T05:00:00Z"}},
		// Half an hour.
		{"Lord Howe, autumn", "Australia/Lord_Howe", "2026-03-30", []string{"2026-03-29T13:00:00Z", "2026-04-05T13:30:00Z", "2026-04-12T13:30:00Z", "2026-04-19T13:30:00Z"}},
		{"Lord Howe, spring", "Australia/Lord_Howe", "2026-09-28", []string{"2026-09-27T13:30:00Z", "2026-10-04T13:00:00Z", "2026-10-11T13:00:00Z", "2026-10-18T13:00:00Z"}},
	} {
		sps := e.sprintEdgeOn(t, e.p, 1, c.first, c.zone)
		_, err := e.s.RollSprints(e.ctx, e.p.ID, sps[0].EndAt)
		require.NoError(t, err)
		all := e.sprintEdgeSound(t, e.p, 1, sps[0].EndAt)
		require.Len(t, all, 3, c.name)
		got := []string{}
		for _, ms := range []int64{all[0].StartAt, all[0].EndAt, all[1].EndAt, all[2].EndAt} {
			got = append(got, time.UnixMilli(ms).UTC().Format(time.RFC3339))
		}
		assert.Equal(t, c.want, got, c.name)
		e.sprintEdgeForget(t, e.p)

		// A new length over the same days agrees with sprints made that long.
		start, end := sprintEdgeUTC(t, c.want[0]), sprintEdgeUTC(t, c.want[3])
		require.NoError(t, e.s.EnableSprints(e.ctx, e.p.ID, model.NewId(), 1, c.first, c.zone, start-1000))
		require.NoError(t, e.s.SetSprintLength(e.ctx, e.p.ID, 3, start-1000))
		sps = e.sprintEdgeOpen(t, e.p)
		assert.Equal(t, []int64{start, end}, []int64{sps[0].StartAt, sps[0].EndAt}, c.name)
		e.sprintEdgeForget(t, e.p)
	}
}

// Two years of sprints keep to the day, whether each rollover is on time or all
// of them are caught up at once.
func TestSprintEdgeLongChain(t *testing.T) {
	e := sprintEdgeEnv(t)
	for n, zone := range []string{"America/New_York", "America/Havana", "Australia/Lord_Howe"} {
		loc, err := time.LoadLocation(zone)
		require.NoError(t, err)
		a, b := e.project(t, "ON"+string(rune('A'+n))), e.project(t, "AT"+string(rune('A'+n)))
		sps := e.sprintEdgeOn(t, a, 1, "2026-03-01", zone)
		e.sprintEdgeOn(t, b, 1, "2026-03-01", zone)
		var now int64
		for range 104 {
			now = sps[0].EndAt
			rolled, err := e.s.RollSprints(e.ctx, a.ID, now)
			require.NoError(t, err)
			require.True(t, rolled)
			sps = e.sprintEdgeOpen(t, a)
			require.Len(t, sps, 2)
		}
		rolled, err := e.s.RollSprints(e.ctx, b.ID, now)
		require.NoError(t, err)
		assert.True(t, rolled)
		one, two := e.sprintEdgeSound(t, a, 1, now), e.sprintEdgeSound(t, b, 1, now)
		require.Len(t, one, 106, zone)
		require.Len(t, two, 106, zone)
		for n, sp := range one {
			assert.Equal(t, []int64{sp.StartAt, sp.EndAt}, []int64{two[n].StartAt, two[n].EndAt}, zone)
			day := time.Date(2026, 3, 1+7*n, 0, 0, 0, 0, time.UTC).Format(time.DateOnly)
			require.Equal(t, day, time.UnixMilli(sp.StartAt).In(loc).Format(time.DateOnly), zone)
			require.NotEqual(t, day, time.UnixMilli(sp.StartAt-1).In(loc).Format(time.DateOnly), "%s: the first moment of the day", zone)
		}
	}
}

// ---- rollover ----

func TestSprintEdgeRollBoundary(t *testing.T) {
	e := sprintEdgeEnv(t)
	sps := e.sprintEdgeOn(t, e.p, 2, "2026-03-02", "UTC")
	i := e.sprintIssue(t, stTodo, sps[0].ID)
	before := e.sprintEdgeDump(t)
	for _, now := range []int64{0, sps[0].StartAt - 1, sps[0].StartAt, sps[0].EndAt - 1} {
		rolled, err := e.s.RollSprints(e.ctx, e.p.ID, now)
		require.NoError(t, err)
		assert.False(t, rolled)
	}
	assert.Empty(t, sprintEdgeChanged(before, e.sprintEdgeDump(t)))

	end := sps[0].EndAt
	rolled, err := e.s.RollSprints(e.ctx, e.p.ID, end)
	require.NoError(t, err)
	assert.True(t, rolled)
	all := e.sprintEdgeSound(t, e.p, 1, end)
	require.Len(t, all, 3)
	closed := *sps[0]
	closed.ClosedAt = end
	assert.Equal(t, []*Sprint{&closed, sps[1]}, all[:2], "only closed_at of the ended sprint changes")
	assert.Equal(t, at(t, "UTC", "2026-04-13 00:00"), all[2].EndAt)
	assert.Equal(t, sps[1].ID, e.sprintOf(t, i))

	// Again, and with a clock that is behind: nothing.
	before = e.sprintEdgeDump(t)
	for _, now := range []int64{end, end - 1, 0, all[1].EndAt - 1} {
		rolled, err = e.s.RollSprints(e.ctx, e.p.ID, now)
		require.NoError(t, err)
		assert.False(t, rolled)
	}
	assert.Empty(t, sprintEdgeChanged(before, e.sprintEdgeDump(t)))
}

func TestSprintEdgeRollManyNodes(t *testing.T) {
	e := sprintEdgeEnv(t)
	sps := e.sprintEdgeOn(t, e.p, 1, "2026-03-02", "UTC")
	issues := []*Issue{}
	for range 6 {
		issues = append(issues, e.sprintIssue(t, stTodo, sps[0].ID))
	}
	want, now := 2, sps[0].EndAt
	for _, c := range []struct{ nodes, periods int }{{2, 1}, {5, 1}, {5, 3}, {2, 50}} {
		now = e.sprintEdgeOpen(t, e.p)[0].EndAt + int64(c.periods-1)*7*24*3600*1000
		rolled := make([]bool, c.nodes)
		calls := []func() error{}
		for n := range c.nodes {
			calls = append(calls, func() (err error) {
				rolled[n], err = e.s.RollSprints(e.ctx, e.p.ID, now)
				return err
			})
		}
		// All of them are held before the first one writes.
		for _, err := range e.edgeAtOnceBehind(t, "wb_sprints", calls...) {
			require.NoError(t, err)
		}
		assert.Len(t, slices.DeleteFunc(rolled, func(v bool) bool { return !v }), 1, "one of %d nodes rolls", c.nodes)
		want += c.periods
		all := e.sprintEdgeSound(t, e.p, 1, now)
		assert.Len(t, all, want)
		for _, i := range issues {
			assert.Equal(t, all[want-2].ID, e.sprintOf(t, i))
		}
	}
}

// A rollover moves unfinished issues of the ending and of older sprints, and
// writes nothing else anywhere.
func TestSprintEdgeRollWhichIssues(t *testing.T) {
	e := sprintEdgeEnv(t)
	other := e.project(t, "XYZ")
	e.sprintEdgeOn(t, e.p, 1, "2026-03-02", "UTC")
	foreignSps := e.sprintEdgeOn(t, other, 1, "2026-03-02", "UTC")
	sps := e.sprintEdgeOpen(t, e.p)
	for range 2 {
		_, err := e.s.RollSprints(e.ctx, e.p.ID, sps[0].EndAt)
		require.NoError(t, err)
		sps = e.sprintEdgeOpen(t, e.p)
	}
	all := e.sprintEdgeAll(t, e.p)
	require.Len(t, all, 4)
	// all[0], all[1] are closed, all[2] ends now, all[3] is next.
	issues := map[*Issue]string{}
	unfinished := 3 // backlog, todo, in progress
	for n, sp := range all {
		for st := range e.sts {
			want := sp.ID
			if n < 3 && st < unfinished {
				want = all[3].ID
			}
			issues[e.sprintIssue(t, st, sp.ID)] = want
		}
	}
	issues[e.sprintIssue(t, stTodo, "")] = ""
	foreign := []*Issue{e.itEdgeIn(t, other), e.itEdgeIn(t, other)}
	cardEdgeExec(t, e.s.db, `UPDATE wb_issues SET sprint_id = $2, update_at = 1 WHERE project_id = $1`, other.ID, foreignSps[0].ID)
	// Rows a careless rollover could touch or add to.
	user := model.NewId()
	watched := e.sprintIssue(t, stTodo, all[2].ID)
	issues[watched] = all[3].ID
	_, err := e.s.PatchIssue(e.ctx, watched.ID, IssuePatch{AssigneeID: &user, LabelIDs: &[]string{e.labels(t, 1)[0]}})
	require.NoError(t, err)
	e.comment(t, watched.ID, "hello")
	cardEdgeExec(t, e.s.db, `UPDATE wb_issues SET update_at = 1`)

	before := e.sprintEdgeDump(t)
	rolled, err := e.s.RollSprints(e.ctx, e.p.ID, all[2].EndAt)
	require.NoError(t, err)
	assert.True(t, rolled)
	assert.Equal(t, []string{"wb_issues", "wb_sprints"}, sprintEdgeChanged(before, e.sprintEdgeDump(t)), "no activity, inbox or other row; issues keep every other field")
	for i, want := range issues {
		assert.Equal(t, want, e.sprintOf(t, i))
		if moved := e.sprintEdgeUpdateAt(t, i); moved != 1 {
			assert.InDelta(t, model.GetMillis(), moved, 60_000, "update_at is the real time")
		}
	}
	movedRows := surveyEdgeInt(t, e.s, `SELECT count(*) FROM wb_issues WHERE update_at <> 1`)
	assert.Equal(t, 10, movedRows, "three unfinished in each of three sprints and the watched one")
	assert.Zero(t, surveyEdgeInt(t, e.s, `SELECT count(*) FROM wb_issues i JOIN wb_statuses s ON s.id = i.status_id WHERE update_at <> 1 AND s.category IN ('completed', 'canceled')`))
	for _, i := range foreign {
		assert.Equal(t, foreignSps[0].ID, e.sprintOf(t, i))
		assert.EqualValues(t, 1, e.sprintEdgeUpdateAt(t, i))
	}
	assert.Zero(t, surveyEdgeInt(t, e.s, `SELECT count(*) FROM wb_sprints WHERE project_id = $1 AND closed_at <> 0`, other.ID))
}

// What counts is the category a status has when the sprint ends, not its name.
func TestSprintEdgeRollStatusCategories(t *testing.T) {
	e := sprintEdgeEnv(t)
	sps := e.sprintEdgeOn(t, e.p, 1, "2026-03-02", "UTC")
	todo, done, canceled := e.sprintIssue(t, stTodo, sps[0].ID), e.sprintIssue(t, stDone, sps[0].ID), e.sprintIssue(t, stCanceled, sps[0].ID)
	category := func(st int, to string) {
		cardEdgeExec(t, e.s.db, `UPDATE wb_statuses SET category = $2 WHERE id = $1`, e.sts[st].ID, to)
	}
	category(stTodo, "completed")
	category(stDone, "started")
	_, err := e.s.RollSprints(e.ctx, e.p.ID, sps[0].EndAt)
	require.NoError(t, err)
	assert.Equal(t, []string{sps[0].ID, sps[1].ID, sps[0].ID}, []string{e.sprintOf(t, todo), e.sprintOf(t, done), e.sprintOf(t, canceled)})

	// A status that turns unfinished later brings its old issues along.
	category(stTodo, "backlog")
	category(stCanceled, "unstarted")
	_, err = e.s.RollSprints(e.ctx, e.p.ID, sps[1].EndAt)
	require.NoError(t, err)
	third := e.sprintEdgeAll(t, e.p)[2].ID
	assert.Equal(t, []string{third, third, third}, []string{e.sprintOf(t, todo), e.sprintOf(t, done), e.sprintOf(t, canceled)})
}

// Missed periods: every sprint is made, and an issue stops where it was finished.
func TestSprintEdgeRollMissed(t *testing.T) {
	e := sprintEdgeEnv(t)
	sps := e.sprintEdgeOn(t, e.p, 2, "2026-03-02", "Europe/Berlin")
	cur, next := e.sprintIssue(t, 0, sps[0].ID), e.sprintIssue(t, 2, sps[1].ID)
	doneCur, doneNext := e.sprintIssue(t, stDone, sps[0].ID), e.sprintIssue(t, stCanceled, sps[1].ID)
	deleted := e.sprintIssue(t, stTodo, sps[0].ID)
	require.NoError(t, e.s.DeleteIssue(e.ctx, deleted.ID))

	// 1 ms before the third end only two are due.
	third := at(t, "Europe/Berlin", "2026-04-13 00:00")
	_, err := e.s.RollSprints(e.ctx, e.p.ID, third-1)
	require.NoError(t, err)
	assert.Len(t, e.sprintEdgeSound(t, e.p, 1, third-1), 4)
	_, err = e.s.RollSprints(e.ctx, e.p.ID, third)
	require.NoError(t, err)
	all := e.sprintEdgeSound(t, e.p, 1, third)
	require.Len(t, all, 5)
	for n, day := range []string{"2026-03-02", "2026-03-16", "2026-03-30", "2026-04-13", "2026-04-27"} {
		assert.Equal(t, at(t, "Europe/Berlin", day+" 00:00"), all[n].StartAt)
	}
	assert.Equal(t, []string{all[3].ID, all[3].ID, all[0].ID, all[1].ID}, []string{e.sprintOf(t, cur), e.sprintOf(t, next), e.sprintOf(t, doneCur), e.sprintOf(t, doneNext)})
	assert.Zero(t, e.sprintEdgeStranded(t))
	assert.Positive(t, surveyEdgeInt(t, e.s, `SELECT delete_at FROM wb_issues WHERE id = $1`, deleted.ID), "it stays deleted")

	// The dates and the closed sprints survive a year of downtime.
	kept := e.sprintEdgeAll(t, e.p)[:3]
	late := third + 52*7*24*3600*1000
	_, err = e.s.RollSprints(e.ctx, e.p.ID, late)
	require.NoError(t, err)
	all = e.sprintEdgeSound(t, e.p, 1, late)
	assert.Len(t, all, 5+26)
	assert.Equal(t, kept, all[:3])
	assert.Equal(t, all[len(all)-2].ID, e.sprintOf(t, cur))
	assert.Equal(t, all[0].ID, e.sprintOf(t, doneCur))
}

// A failure in the middle of a rollover undoes the periods before it.
func TestSprintEdgeRollAllOrNothing(t *testing.T) {
	e := sprintEdgeEnv(t)
	sps := e.sprintEdgeOn(t, e.p, 1, "2026-03-02", "UTC")
	e.sprintIssue(t, stTodo, sps[0].ID)
	cardEdgeExec(t, e.s.db, `ALTER TABLE wb_sprints ADD CONSTRAINT edge_stop CHECK (number < 5)`)
	before := e.sprintEdgeDump(t)
	ctx := e.edgeOnePool(t)
	late := sps[0].EndAt + 21*24*3600*1000
	rolled, err := e.s.RollSprints(ctx, e.p.ID, late)
	require.Error(t, err)
	assert.False(t, rolled)
	require.Error(t, e.s.SetSprintLength(ctx, e.p.ID, 2, late))
	require.Error(t, e.s.DisableSprints(ctx, e.p.ID, late))
	assert.Empty(t, sprintEdgeChanged(before, e.sprintEdgeDump(t)))
	// Off, unknown and refused calls give their connection back too.
	other := e.project(t, "XYZ")
	for range 3 {
		_, err = e.s.RollSprints(ctx, other.ID, late)
		require.NoError(t, err)
		require.ErrorIs(t, e.s.SetSprintLength(ctx, other.ID, 2, late), ErrNotFound)
		require.ErrorIs(t, e.s.DisableSprints(ctx, other.ID, late), ErrNotFound)
		require.ErrorIs(t, e.s.EnableSprints(ctx, e.p.ID, model.NewId(), 1, "2026-03-02", "UTC", sps[0].StartAt), ErrConflict)
		require.ErrorIs(t, e.s.EnableSprints(ctx, model.NewId(), model.NewId(), 1, "2026-03-02", "UTC", sps[0].StartAt), ErrNotFound)
	}
}

// ---- length ----

func TestSprintEdgeLength(t *testing.T) {
	e := sprintEdgeEnv(t)
	other := e.project(t, "XYZ")
	e.sprintEdgeOn(t, other, 1, "2026-03-02", "UTC")
	const zone = "America/New_York"
	for _, c := range []struct {
		name     string
		from, to int
		now      string
		want     []string // each start, then the last end
	}{
		{"before the first day, up", 1, 4, "2026-02-25 12:00", []string{"2026-03-02", "2026-03-30", "2026-04-27"}},
		{"before the first day, down", 4, 1, "2026-02-25 12:00", []string{"2026-03-02", "2026-03-09", "2026-03-16"}},
		{"the last minute before", 1, 2, "2026-03-01 23:59", []string{"2026-03-02", "2026-03-16", "2026-03-30"}},
		{"the first moment", 1, 2, "2026-03-02 00:00", []string{"2026-03-02", "2026-03-09", "2026-03-23"}},
		{"mid-sprint, up", 2, 3, "2026-03-10 12:00", []string{"2026-03-02", "2026-03-16", "2026-04-06"}},
		// The current one is already longer than the new length and keeps its end.
		{"mid-sprint, down", 4, 1, "2026-03-20 12:00", []string{"2026-03-02", "2026-03-30", "2026-04-06"}},
		{"the last minute", 1, 3, "2026-03-08 23:59", []string{"2026-03-02", "2026-03-09", "2026-03-30"}},
		{"same length", 2, 2, "2026-03-10 12:00", []string{"2026-03-02", "2026-03-16", "2026-03-30"}},
		// Overdue: what was missed ran at the old length, up to the sprint that has started.
		{"exactly overdue, up", 1, 4, "2026-03-09 00:00", []string{"2026-03-02", "2026-03-09", "2026-03-16", "2026-04-13"}},
		{"overdue, down", 2, 1, "2026-03-17 12:00", []string{"2026-03-02", "2026-03-16", "2026-03-30", "2026-04-06"}},
		{"overdue by three", 1, 2, "2026-03-25 12:00", []string{"2026-03-02", "2026-03-09", "2026-03-16", "2026-03-23", "2026-03-30", "2026-04-13"}},
	} {
		user := model.NewId()
		made := at(t, zone, "2026-02-20 12:00")
		require.NoError(t, e.s.EnableSprints(e.ctx, e.p.ID, user, c.from, "2026-03-02", zone, made), c.name)
		first := e.sprintEdgeOpen(t, e.p)
		open, done := e.sprintIssue(t, stTodo, first[0].ID), e.sprintIssue(t, stDone, first[0].ID)
		now := at(t, zone, c.now)
		before := e.sprintEdgeDump(t)
		require.NoError(t, e.s.SetSprintLength(e.ctx, e.p.ID, c.to, now), c.name)
		all := e.sprintEdgeSound(t, e.p, 1, now)
		require.Len(t, all, len(c.want)-1, c.name)
		got := []string{}
		for _, sp := range all {
			got = append(got, time.UnixMilli(sp.StartAt).In(sprintEdgeZone(t, zone)).Format("2006-01-02 15:04"))
		}
		got = append(got, time.UnixMilli(all[len(all)-1].EndAt).In(sprintEdgeZone(t, zone)).Format("2006-01-02 15:04"))
		want := []string{}
		for _, d := range c.want {
			want = append(want, d+" 00:00")
		}
		assert.Equal(t, want, got, c.name)
		assert.Equal(t, []string{first[0].ID, first[1].ID}, []string{all[0].ID, all[1].ID}, "%s: the same sprints", c.name)
		set, err := e.s.GetSprints(e.ctx, e.p.ID)
		require.NoError(t, err)
		assert.Equal(t, &SprintSettings{ProjectID: e.p.ID, LengthWeeks: c.to, Timezone: zone, CreatedBy: user, CreateAt: made, UpdateAt: now}, set.Settings, c.name)
		assert.Equal(t, all[len(all)-2].ID, e.sprintOf(t, open), c.name)
		assert.Equal(t, all[0].ID, e.sprintOf(t, done), c.name)
		if len(all) == 2 {
			assert.Subset(t, []string{"wb_sprint_settings", "wb_sprints"}, sprintEdgeChanged(before, e.sprintEdgeDump(t)), "%s: no issue changes", c.name)
		}

		// The next rollover uses the new length.
		end := all[len(all)-2].EndAt
		_, err = e.s.RollSprints(e.ctx, e.p.ID, end)
		require.NoError(t, err)
		all = e.sprintEdgeSound(t, e.p, 1, end)
		last := all[len(all)-1]
		y, m, d := time.UnixMilli(last.StartAt).In(sprintEdgeZone(t, zone)).Date()
		assert.Equal(t, time.Date(y, m, d+7*c.to, 0, 0, 0, 0, sprintEdgeZone(t, zone)).UnixMilli(), last.EndAt, c.name)
		cardEdgeExec(t, e.s.db, `DELETE FROM wb_issues WHERE project_id = $1`, e.p.ID)
		e.sprintEdgeForget(t, e.p)
	}
	// The other project never noticed.
	set, err := e.s.GetSprints(e.ctx, other.ID)
	require.NoError(t, err)
	assert.Equal(t, 1, set.Settings.LengthWeeks)
	all := e.sprintEdgeAll(t, other)
	assert.Equal(t, []int64{at(t, "UTC", "2026-03-02 00:00"), at(t, "UTC", "2026-03-09 00:00"), at(t, "UTC", "2026-03-16 00:00")}, []int64{all[0].StartAt, all[1].StartAt, all[1].EndAt})
}

func sprintEdgeZone(t *testing.T, zone string) *time.Location {
	t.Helper()
	loc, err := time.LoadLocation(zone)
	require.NoError(t, err)
	return loc
}

// Up, down and up again while the first sprint waits and then runs.
func TestSprintEdgeLengthRepeated(t *testing.T) {
	e := sprintEdgeEnv(t)
	require.NoError(t, e.s.EnableSprints(e.ctx, e.p.ID, model.NewId(), 1, "2026-03-02", "UTC", at(t, "UTC", "2026-02-20 12:00")))
	day := at(t, "UTC", "2026-02-27 12:00")
	for n := range 60 {
		now := day + int64(n)*24*3600*1000
		require.NoError(t, e.s.SetSprintLength(e.ctx, e.p.ID, []int{4, 1, 3, 2}[n%4], now))
		all := e.sprintEdgeSound(t, e.p, 1, now)
		assert.Equal(t, at(t, "UTC", "2026-03-02 00:00"), all[0].StartAt, "the first day stays")
	}
}

// ---- turning off ----

func TestSprintEdgeOff(t *testing.T) {
	e := sprintEdgeEnv(t)
	other := e.project(t, "XYZ")
	foreignSps := e.sprintEdgeOn(t, other, 1, "2026-03-02", "UTC")
	foreign := e.itEdgeIn(t, other)
	cardEdgeExec(t, e.s.db, `UPDATE wb_issues SET sprint_id = $2, update_at = 1 WHERE id = $1`, foreign.ID, foreignSps[1].ID)
	// Two closed sprints, one current, one next.
	sps := e.sprintEdgeOn(t, e.p, 1, "2026-03-02", "UTC")
	_, err := e.s.RollSprints(e.ctx, e.p.ID, sps[1].EndAt)
	require.NoError(t, err)
	all := e.sprintEdgeAll(t, e.p)
	require.Len(t, all, 4)
	issues := map[*Issue]string{}
	leaving := 0
	for n, sp := range all {
		for st := range e.sts {
			want := sp.ID
			if n == 3 || st < 3 {
				want = ""
				leaving++
			}
			issues[e.sprintIssue(t, st, sp.ID)] = want
		}
	}
	issues[e.sprintIssue(t, stTodo, "")] = ""
	gone := e.sprintIssue(t, stDone, all[3].ID)
	cardEdgeExec(t, e.s.db, `UPDATE wb_issues SET delete_at = 5 WHERE id = $1`, gone.ID)

	before := e.sprintEdgeDump(t)
	now := all[2].StartAt + 12345
	require.NoError(t, e.s.DisableSprints(e.ctx, e.p.ID, now))
	assert.Equal(t, []string{"wb_issues", "wb_sprint_settings", "wb_sprints"}, sprintEdgeChanged(before, e.sprintEdgeDump(t)))
	for i, want := range issues {
		assert.Equal(t, want, e.sprintOf(t, i))
	}
	assert.Equal(t, leaving, surveyEdgeInt(t, e.s, `SELECT count(*) FROM wb_issues WHERE update_at <> 1 AND delete_at = 0`), "only issues that left were touched")
	e.sprintEdgeNoOrphans(t)
	assert.Equal(t, foreignSps[1].ID, e.sprintOf(t, foreign))
	kept := e.sprintEdgeAll(t, e.p)
	closed := *all[2]
	closed.ClosedAt = now
	assert.Equal(t, []*Sprint{all[0], all[1], &closed}, kept, "history keeps its dates")
	assert.Equal(t, 1, countRows(t, e.s, "wb_sprint_settings"))

	// Off twice, and nothing starts any more.
	assert.ErrorIs(t, e.s.DisableSprints(e.ctx, e.p.ID, now), ErrNotFound)
	assert.ErrorIs(t, e.s.SetSprintLength(e.ctx, e.p.ID, 1, now), ErrNotFound)
	rolled, err := e.s.RollSprints(e.ctx, e.p.ID, now+1e12)
	require.NoError(t, err)
	assert.False(t, rolled)
	assert.Equal(t, kept, e.sprintEdgeAll(t, e.p))
}

// When it is turned off decides which sprint is the current one.
func TestSprintEdgeOffMoments(t *testing.T) {
	e := sprintEdgeEnv(t)
	start := at(t, "UTC", "2026-03-02 00:00")
	week := int64(7 * 24 * 3600 * 1000)
	for _, c := range []struct {
		name  string
		now   int64
		left  int // sprints that stay
		moved int // the sprint a finished issue put in the second one keeps, 0 for none
	}{
		{"1 ms before the first day", start - 1, 0, 0},
		{"the first moment", start, 1, 0},
		{"1 ms before the end", start + week - 1, 1, 0},
		{"overdue by nothing", start + week, 2, 2},
		{"overdue", start + week + 5, 2, 2},
		{"overdue by three", start + 3*week + 5, 4, 2},
	} {
		require.NoError(t, e.s.EnableSprints(e.ctx, e.p.ID, model.NewId(), 1, "2026-03-02", "UTC", start-week), c.name)
		sps := e.sprintEdgeOpen(t, e.p)
		open, done := e.sprintIssue(t, stTodo, sps[0].ID), e.sprintIssue(t, stDone, sps[1].ID)
		require.NoError(t, e.s.DisableSprints(e.ctx, e.p.ID, c.now), c.name)
		all := e.sprintEdgeAll(t, e.p)
		require.Len(t, all, c.left, c.name)
		for n, sp := range all {
			assert.Equal(t, n+1, sp.Number, c.name)
			assert.Equal(t, c.now, sp.ClosedAt, c.name)
			assert.Equal(t, start+int64(n)*week, sp.StartAt, c.name)
		}
		assert.Empty(t, e.sprintOf(t, open), c.name)
		want := ""
		if c.moved != 0 {
			want = all[c.moved-1].ID
		}
		assert.Equal(t, want, e.sprintOf(t, done), c.name)
		e.sprintEdgeNoOrphans(t)
		cardEdgeExec(t, e.s.db, `DELETE FROM wb_issues`)
		e.sprintEdgeForget(t, e.p)
	}
}

func TestSprintEdgeOffAndOnAgain(t *testing.T) {
	e := sprintEdgeEnv(t)
	sps := e.sprintEdgeOn(t, e.p, 1, "2026-03-02", "UTC")
	done := e.sprintIssue(t, stDone, sps[0].ID)
	now := at(t, "UTC", "2026-03-04 14:00")
	require.NoError(t, e.s.DisableSprints(e.ctx, e.p.ID, now))

	// On again the same day, with other settings: numbers go on, the number of
	// the deleted sprint is used again, and the old sprint is history.
	require.NoError(t, e.s.EnableSprints(e.ctx, e.p.ID, model.NewId(), 2, "2026-03-04", "Asia/Tokyo", now))
	all := e.sprintEdgeSound(t, e.p, 2, now)
	require.Len(t, all, 3)
	assert.NotEqual(t, sps[1].ID, all[1].ID)
	assert.Equal(t, now, all[0].ClosedAt)
	assert.Equal(t, []int64{at(t, "Asia/Tokyo", "2026-03-04 00:00"), at(t, "Asia/Tokyo", "2026-03-18 00:00"), at(t, "Asia/Tokyo", "2026-04-01 00:00")}, []int64{all[1].StartAt, all[1].EndAt, all[2].EndAt})
	t.Logf("closed at %d; sprint 1 runs %d-%d, sprint 2 runs %d-%d", all[0].ClosedAt, all[0].StartAt, all[0].EndAt, all[1].StartAt, all[1].EndAt)

	// An issue reopened from before the break joins at the next rollover.
	cardEdgeExec(t, e.s.db, `UPDATE wb_issues SET status_id = $2 WHERE id = $1`, done.ID, e.sts[stTodo].ID)
	_, err := e.s.RollSprints(e.ctx, e.p.ID, all[1].EndAt)
	require.NoError(t, err)
	assert.Equal(t, all[2].ID, e.sprintOf(t, done))
	assert.Equal(t, now, e.sprintEdgeAll(t, e.p)[0].ClosedAt, "the old sprint is not closed again")

	// Reopened again, and turned off: it leaves the old closed sprint.
	cardEdgeExec(t, e.s.db, `UPDATE wb_issues SET sprint_id = $2 WHERE id = $1`, done.ID, all[0].ID)
	require.NoError(t, e.s.DisableSprints(e.ctx, e.p.ID, all[1].EndAt+1))
	assert.Empty(t, e.sprintOf(t, done))

	// On and off before the first day, over and over, uses no numbers up.
	count := len(e.sprintEdgeAll(t, e.p))
	now = all[1].EndAt + 2
	for range 3 {
		require.NoError(t, e.s.EnableSprints(e.ctx, e.p.ID, model.NewId(), 1, "2026-04-10", "UTC", now))
		assert.Len(t, e.sprintEdgeSound(t, e.p, count+1, now), count+2)
		require.NoError(t, e.s.DisableSprints(e.ctx, e.p.ID, now))
		assert.Len(t, e.sprintEdgeAll(t, e.p), count)
	}
}

// ---- lists ----

func TestSprintEdgeListLimit(t *testing.T) {
	e := sprintEdgeEnv(t)
	other := e.project(t, "XYZ")
	e.sprintEdgeOn(t, other, 1, "2026-03-02", "UTC")
	now := e.sprintEdgeOn(t, e.p, 1, "2026-03-02", "UTC")[0].EndAt
	numbers := func(rolls int) []int {
		_, err := e.s.RollSprints(e.ctx, e.p.ID, now+int64(rolls-1)*7*24*3600*1000)
		require.NoError(t, err)
		got, err := e.s.GetSprints(e.ctx, e.p.ID)
		require.NoError(t, err)
		require.NotNil(t, got.Settings)
		out := []int{}
		for _, sp := range got.Items {
			assert.Equal(t, e.p.ID, sp.ProjectID)
			out = append(out, sp.Number)
		}
		return out
	}
	down := func(from, to int) (out []int) {
		for n := from; n >= to; n-- {
			out = append(out, n)
		}
		return out
	}
	assert.Equal(t, down(99, 1), numbers(97))
	assert.Equal(t, down(100, 1), numbers(98))
	assert.Equal(t, down(101, 2), numbers(99), "the newest 100, newest first")
	assert.Equal(t, down(115, 16), numbers(113))
}

func TestSprintEdgeDueProjects(t *testing.T) {
	e := sprintEdgeEnv(t)
	end := int64(0)
	want := []string{}
	for n := range 30 {
		p := e.project(t, "P"+string(rune('A'+n/26))+string(rune('A'+n%26)))
		if n == 0 {
			continue // never on
		}
		sps := e.sprintEdgeOn(t, p, 1+n%2, "2026-03-02", "UTC")
		switch {
		case n%2 == 1: // two weeks: not due yet
		case n == 4:
			require.NoError(t, e.s.DeleteProject(e.ctx, p.ID))
		case n == 6:
			require.NoError(t, e.s.DisableSprints(e.ctx, p.ID, sps[0].StartAt+1))
		default:
			want = append(want, p.ID)
			end = sps[0].EndAt
		}
	}
	slices.Sort(want)
	ids := func(now int64) []string {
		due, err := e.s.DueSprintProjects(e.ctx, now)
		require.NoError(t, err)
		out := []string{}
		for _, p := range due {
			read, err := e.s.GetProject(e.ctx, p.ID)
			require.NoError(t, err)
			assert.Equal(t, read, p)
			out = append(out, p.ID)
		}
		return out
	}
	assert.Empty(t, ids(end-1))
	assert.Equal(t, want, ids(end))
	assert.Equal(t, want, ids(end+1))
	assert.Len(t, ids(end*2), 27, "each project once, though both its sprints have ended")
	for _, id := range want[:5] {
		_, err := e.s.RollSprints(e.ctx, id, end)
		require.NoError(t, err)
	}
	assert.Equal(t, want[5:], ids(end), "a caught-up project is not due")
}
