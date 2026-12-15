package store

import (
	"context"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

// --- CreateProject validation edges ---

func TestEdgeProjectIdentifierUnicodeAndWhitespace(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	// Non-ASCII uppercase, surrounding/inner whitespace and lower/mixed case
	// are all rejected: the identifier is NOT trimmed, unlike the name.
	for _, ident := range []string{"ÄB", "ÉÉ", "ΑΒ", " AB ", "AB ", " AB", "A B", "AB\n", "Ab", "ＡＢ"} {
		p := newProject(team, ident)
		require.ErrorIs(t, s.CreateProject(ctx, p), ErrInvalid, "%q", ident)
		require.Equal(t, ident, p.Identifier, "identifier must not be rewritten")
	}
	require.Equal(t, 0, countRows(t, s, "wb_projects"))
}

func TestEdgeProjectIdentifierBoundaries(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	require.ErrorIs(t, s.CreateProject(ctx, newProject(team, "Z")), ErrInvalid)
	require.ErrorIs(t, s.CreateProject(ctx, newProject(team, "ZZZZZZ")), ErrInvalid)
	require.NoError(t, s.CreateProject(ctx, newProject(team, "ZZ")))
	require.NoError(t, s.CreateProject(ctx, newProject(team, "ZZZZZ")))
}

func TestEdgeProjectNameRuneLength(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()

	// 128 runes of "é" = 256 bytes: Go counts runes, Postgres VARCHAR(128)
	// counts characters, so both accept it.
	p := newProject(team, "AA")
	p.Name = strings.Repeat("é", 128)
	require.Equal(t, 256, len(p.Name))
	require.NoError(t, s.CreateProject(ctx, p))
	got, err := s.GetProject(ctx, p.ID)
	require.NoError(t, err)
	require.Equal(t, p.Name, got.Name)

	// 129 runes is rejected by Go before reaching the DB.
	p = newProject(team, "AB")
	p.Name = strings.Repeat("é", 129)
	require.ErrorIs(t, s.CreateProject(ctx, p), ErrInvalid)

	// 4-byte runes (emoji): 128 accepted, 129 rejected.
	p = newProject(team, "AC")
	p.Name = strings.Repeat("😀", 128)
	require.NoError(t, s.CreateProject(ctx, p))
	p = newProject(team, "AD")
	p.Name = strings.Repeat("😀", 129)
	require.ErrorIs(t, s.CreateProject(ctx, p), ErrInvalid)

	// Trim happens before the length check: 128 chars + padding is accepted.
	p = newProject(team, "AE")
	p.Name = "  " + strings.Repeat("x", 128) + "\t\n"
	require.NoError(t, s.CreateProject(ctx, p))
	require.Equal(t, strings.Repeat("x", 128), p.Name)

	// One char is the lower bound.
	p = newProject(team, "AF")
	p.Name = "x"
	require.NoError(t, s.CreateProject(ctx, p))
}

func TestEdgeProjectNameWhitespaceOnly(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	for _, name := range []string{"", " ", "\t\n\r", "  ", "　"} {
		p := newProject(team, "AB")
		p.Name = name
		require.ErrorIs(t, s.CreateProject(ctx, p), ErrInvalid, "%q", name)
	}
	require.Equal(t, 0, countRows(t, s, "wb_projects"))
}

// Zero-width space is not Unicode White_Space, so TrimSpace keeps it and an
// invisible name is accepted. Documents current behaviour.
func TestEdgeProjectNameZeroWidthAccepted(t *testing.T) {
	s := newProjectStore(t)
	p := newProject(model.NewId(), "AB")
	p.Name = "​"
	require.NoError(t, s.CreateProject(context.Background(), p))
}

// Bytes Postgres cannot store (invalid UTF-8, NUL) map to ErrInvalid.
// Nothing is persisted.
func TestEdgeProjectNameDBRejectedBytes(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	for _, name := range []string{"bad\xff", "nul\x00byte"} {
		p := newProject(team, "AB")
		p.Name = name
		require.ErrorIs(t, s.CreateProject(ctx, p), ErrInvalid, "%q", name)
	}
	p := newProject(team, "AB")
	p.Description = "nul\x00desc"
	require.ErrorIs(t, s.CreateProject(ctx, p), ErrInvalid)
	require.Equal(t, 0, countRows(t, s, "wb_projects"))
	require.Equal(t, 0, countRows(t, s, "wb_statuses"))
}

func TestEdgeProjectSQLishContentVerbatim(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	p := newProject(model.NewId(), "AB")
	p.Name = `Robert'); DROP TABLE wb_projects;--`
	p.Description = `'; DELETE FROM wb_statuses; -- $1 %s \x00? \n "quoted"` + strings.Repeat("d", 10000)
	require.NoError(t, s.CreateProject(ctx, p))
	got, err := s.GetProject(ctx, p.ID)
	require.NoError(t, err)
	require.Equal(t, p.Name, got.Name)
	require.Equal(t, p.Description, got.Description)
	require.Equal(t, 5, countRows(t, s, "wb_statuses"))
}

func TestEdgeProjectInvalidIDs(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	bad := []string{"", "short", strings.Repeat("a", 25), strings.Repeat("a", 27), strings.Repeat("-", 26), strings.Repeat("a", 25) + " "}
	for _, id := range bad {
		p := newProject(id, "AB")
		require.ErrorIs(t, s.CreateProject(ctx, p), ErrInvalid, "team %q", id)
		p = newProject(model.NewId(), "AB")
		p.CreatedBy = id
		require.ErrorIs(t, s.CreateProject(ctx, p), ErrInvalid, "creator %q", id)
	}
	require.Equal(t, 0, countRows(t, s, "wb_projects"))

	// model.IsValidId accepts any 26 letters/digits, so an uppercase id
	// (which model.NewId never produces) passes. Documents current behaviour.
	p := newProject(strings.ToUpper(model.NewId()), "AB")
	require.NoError(t, s.CreateProject(ctx, p))
}

func TestEdgeProjectValidationFailureDoesNotSetFields(t *testing.T) {
	s := newProjectStore(t)
	p := newProject(model.NewId(), "bad")
	p.Name = "  Alpha  "
	require.ErrorIs(t, s.CreateProject(context.Background(), p), ErrInvalid)
	require.Empty(t, p.ID)
	require.Zero(t, p.CreateAt)
	require.Zero(t, p.UpdateAt)
	require.Zero(t, p.DeleteAt)
	// Validation failure leaves the caller's Name untouched.
	require.Equal(t, "  Alpha  ", p.Name)
}

func TestEdgeProjectCreateOverridesCallerFields(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	p := newProject(model.NewId(), "AB")
	callerID := model.NewId()
	p.ID = callerID
	p.Seq = 99
	p.CreateAt, p.UpdateAt, p.DeleteAt = 1, 2, 3
	before := model.GetMillis()
	require.NoError(t, s.CreateProject(ctx, p))
	after := model.GetMillis()

	require.NotEqual(t, callerID, p.ID)
	require.Zero(t, p.Seq)
	require.Zero(t, p.DeleteAt)
	require.Equal(t, p.CreateAt, p.UpdateAt)
	require.GreaterOrEqual(t, p.CreateAt, before)
	require.LessOrEqual(t, p.CreateAt, after)

	got, err := s.GetProject(ctx, p.ID)
	require.NoError(t, err)
	require.Equal(t, p, got)
	_, err = s.GetProject(ctx, callerID)
	require.ErrorIs(t, err, ErrNotFound)
}

// --- conflicts ---

// The unique index is partial (delete_at = 0), so a deleted project's
// identifier can be reused in that team.
func TestEdgeProjectIdentifierReuseAfterSoftDelete(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	p := newProject(team, "AB")
	require.NoError(t, s.CreateProject(ctx, p))
	require.NoError(t, s.DeleteProject(ctx, p.ID))
	require.NoError(t, s.CreateProject(ctx, newProject(team, "AB")))
	require.Equal(t, 2, countRows(t, s, "wb_projects"))
	require.Equal(t, 10, countRows(t, s, "wb_statuses"))
	require.ErrorIs(t, s.CreateProject(ctx, newProject(team, "AB")), ErrConflict)
}

func TestEdgeProjectConcurrentCreateSameIdentifier(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	const n = 10
	errs := make([]error, n)
	var wg sync.WaitGroup
	start := make(chan struct{})
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			errs[i] = s.CreateProject(ctx, newProject(team, "RACE"))
		}(i)
	}
	close(start)
	wg.Wait()

	ok := 0
	for _, err := range errs {
		if err == nil {
			ok++
			continue
		}
		require.ErrorIs(t, err, ErrConflict)
	}
	require.Equal(t, 1, ok)
	require.Equal(t, 1, countRows(t, s, "wb_projects"))
	require.Equal(t, 5, countRows(t, s, "wb_statuses"))
}

// --- list / get / delete ---

func TestEdgeProjectListTieOrderDeterministic(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	var ids []string
	for _, ident := range []string{"AA", "BB", "CC", "DD"} {
		p := newProject(team, ident)
		p.Name = "Same"
		require.NoError(t, s.CreateProject(ctx, p))
		ids = append(ids, p.ID)
	}
	first, err := s.ListProjectsByTeam(ctx, team)
	require.NoError(t, err)
	require.Len(t, first, 4)
	for i := 1; i < len(first); i++ {
		require.Less(t, first[i-1].ID, first[i].ID, "ties broken by id")
	}
	for k := 0; k < 3; k++ {
		again, err := s.ListProjectsByTeam(ctx, team)
		require.NoError(t, err)
		require.Equal(t, first, again)
	}
}

func TestEdgeProjectListEmptyTeamID(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	require.NoError(t, s.CreateProject(ctx, newProject(model.NewId(), "AB")))
	list, err := s.ListProjectsByTeam(ctx, "")
	require.NoError(t, err)
	require.NotNil(t, list)
	require.Empty(t, list)
}

func TestEdgeProjectGetEmptyID(t *testing.T) {
	s := newProjectStore(t)
	_, err := s.GetProject(context.Background(), "")
	require.ErrorIs(t, err, ErrNotFound)
	require.ErrorIs(t, s.DeleteProject(context.Background(), ""), ErrNotFound)
}

func TestEdgeProjectDeleteTwiceKeepsFirstTimestamp(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	p := newProject(model.NewId(), "AB")
	require.NoError(t, s.CreateProject(ctx, p))
	require.NoError(t, s.DeleteProject(ctx, p.ID))

	var del1, upd1 int64
	require.NoError(t, s.db.QueryRow(`SELECT delete_at, update_at FROM wb_projects WHERE id = $1`, p.ID).Scan(&del1, &upd1))
	require.Positive(t, del1)
	require.Equal(t, del1, upd1)
	require.GreaterOrEqual(t, del1, p.CreateAt)

	require.ErrorIs(t, s.DeleteProject(ctx, p.ID), ErrNotFound)
	var del2 int64
	require.NoError(t, s.db.QueryRow(`SELECT delete_at FROM wb_projects WHERE id = $1`, p.ID).Scan(&del2))
	require.Equal(t, del1, del2, "second delete must not touch the row")
	require.Equal(t, 1, countRows(t, s, "wb_projects"), "soft delete keeps the row")
}

// ListStatuses does not check the project: a soft-deleted project still lists
// its 5 statuses, and an unknown project returns an empty slice, not
// ErrNotFound. Documents current behaviour.
func TestEdgeProjectListStatusesDeletedAndUnknown(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	p := newProject(model.NewId(), "AB")
	require.NoError(t, s.CreateProject(ctx, p))
	require.NoError(t, s.DeleteProject(ctx, p.ID))

	sts, err := s.ListStatuses(ctx, p.ID)
	require.NoError(t, err)
	require.Len(t, sts, 5)

	sts, err = s.ListStatuses(ctx, model.NewId())
	require.NoError(t, err)
	require.NotNil(t, sts)
	require.Empty(t, sts)
}

func TestEdgeProjectStatusesDistinctPerProject(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	a, b := newProject(team, "AA"), newProject(team, "BB")
	require.NoError(t, s.CreateProject(ctx, a))
	require.NoError(t, s.CreateProject(ctx, b))
	sa, err := s.ListStatuses(ctx, a.ID)
	require.NoError(t, err)
	sb, err := s.ListStatuses(ctx, b.ID)
	require.NoError(t, err)
	seen := map[string]bool{}
	for _, st := range append(sa, sb...) {
		require.True(t, model.IsValidId(st.ID))
		require.False(t, seen[st.ID])
		seen[st.ID] = true
		require.Regexp(t, `^#[0-9a-f]{6}$`, st.Color)
	}
	require.Len(t, seen, 10)
}

// --- schema checks via direct SQL ---

func edgeSchemaFixture(t *testing.T) (*Store, *Project, []*Status) {
	t.Helper()
	s := newProjectStore(t)
	p := newProject(model.NewId(), "AB")
	require.NoError(t, s.CreateProject(context.Background(), p))
	sts, err := s.ListStatuses(context.Background(), p.ID)
	require.NoError(t, err)
	return s, p, sts
}

func insertIssue(s *Store, projectID, statusID string, number int64, priority int) error {
	_, err := s.db.Exec(`INSERT INTO wb_issues (id, project_id, number, title, status_id, priority, created_by, create_at, update_at)
		VALUES ($1,$2,$3,'t',$4,$5,$6,1,1)`, model.NewId(), projectID, number, statusID, priority, model.NewId())
	return err
}

func TestEdgeSchemaStatusCategoryCheck(t *testing.T) {
	s, p, _ := edgeSchemaFixture(t)
	ins := func(cat string) error {
		_, err := s.db.Exec(`INSERT INTO wb_statuses (id, project_id, name, category, color, sort_order) VALUES ($1,$2,'x',$3,'#000000',9)`,
			model.NewId(), p.ID, cat)
		return err
	}
	for _, cat := range []string{"done", "", "Backlog", "BACKLOG", " backlog"} {
		require.Error(t, ins(cat), "%q", cat)
	}
	for _, cat := range []string{"backlog", "unstarted", "started", "completed", "canceled"} {
		require.NoError(t, ins(cat), cat)
	}
}

func TestEdgeSchemaStatusProjectFK(t *testing.T) {
	s, _, _ := edgeSchemaFixture(t)
	_, err := s.db.Exec(`INSERT INTO wb_statuses (id, project_id, name, category, color, sort_order) VALUES ($1,$2,'x','backlog','#000000',0)`,
		model.NewId(), model.NewId())
	require.Error(t, err)
}

func TestEdgeSchemaIssuePriorityBounds(t *testing.T) {
	s, p, sts := edgeSchemaFixture(t)
	require.Error(t, insertIssue(s, p.ID, sts[0].ID, 1, -1))
	require.Error(t, insertIssue(s, p.ID, sts[0].ID, 2, 5))
	require.NoError(t, insertIssue(s, p.ID, sts[0].ID, 3, 0))
	require.NoError(t, insertIssue(s, p.ID, sts[0].ID, 4, 4))
}

func TestEdgeSchemaIssueNumberUniquePerProject(t *testing.T) {
	s, p, sts := edgeSchemaFixture(t)
	require.NoError(t, insertIssue(s, p.ID, sts[0].ID, 1, 0))
	require.Error(t, insertIssue(s, p.ID, sts[1].ID, 1, 0))

	q := newProject(p.TeamID, "CD")
	require.NoError(t, s.CreateProject(context.Background(), q))
	qs, err := s.ListStatuses(context.Background(), q.ID)
	require.NoError(t, err)
	require.NoError(t, insertIssue(s, q.ID, qs[0].ID, 1, 0), "same number in another project is fine")
}

func TestEdgeSchemaIssueFKs(t *testing.T) {
	s, p, sts := edgeSchemaFixture(t)
	require.Error(t, insertIssue(s, model.NewId(), sts[0].ID, 1, 0), "unknown project")
	require.Error(t, insertIssue(s, p.ID, model.NewId(), 2, 0), "unknown status")
}

func TestEdgeSchemaIdentifierUniqueAndLength(t *testing.T) {
	s, p, _ := edgeSchemaFixture(t)
	ins := func(team, ident string) error {
		_, err := s.db.Exec(`INSERT INTO wb_projects (id, team_id, identifier, name, created_by, create_at, update_at) VALUES ($1,$2,$3,'n',$4,1,1)`,
			model.NewId(), team, ident, model.NewId())
		return err
	}
	require.Error(t, ins(p.TeamID, "AB"), "duplicate live (team_id, identifier)")
	_, err := s.db.Exec(`UPDATE wb_projects SET delete_at = 5 WHERE id = $1`, p.ID)
	require.NoError(t, err)
	require.NoError(t, ins(p.TeamID, "AB"), "duplicate after soft delete is allowed")
	require.Error(t, ins(p.TeamID, "AB"), "second live duplicate")
	require.Error(t, ins(p.TeamID, "ABCDEF"), "VARCHAR(5)")
	require.NoError(t, ins(model.NewId(), "AB"))
}

// NOTE for H2.2: the schema does NOT stop an issue from pointing at a status
// owned by a different project (FK is to wb_statuses.id only). The issue store
// must enforce status.project_id == issue.project_id.
func TestEdgeSchemaIssueCrossProjectStatusNotPrevented(t *testing.T) {
	s, p, _ := edgeSchemaFixture(t)
	q := newProject(p.TeamID, "CD")
	require.NoError(t, s.CreateProject(context.Background(), q))
	qs, err := s.ListStatuses(context.Background(), q.ID)
	require.NoError(t, err)
	require.NoError(t, insertIssue(s, p.ID, qs[0].ID, 1, 0))
}

// Soft-deleting a project leaves statuses in place, so FK integrity holds.
func TestEdgeSchemaSoftDeleteKeepsChildren(t *testing.T) {
	s, p, sts := edgeSchemaFixture(t)
	require.NoError(t, insertIssue(s, p.ID, sts[0].ID, 1, 0))
	require.NoError(t, s.DeleteProject(context.Background(), p.ID))
	require.Equal(t, 5, countRows(t, s, "wb_statuses"))
	require.Equal(t, 1, countRows(t, s, "wb_issues"))
	// Hard delete is blocked by the FKs (no ON DELETE CASCADE).
	_, err := s.db.Exec(`DELETE FROM wb_projects WHERE id = $1`, p.ID)
	require.Error(t, err)
}
