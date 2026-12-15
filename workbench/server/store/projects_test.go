package store

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

func newProjectStore(t *testing.T) *Store {
	t.Helper()
	s := &Store{db: newTestDB(t)}
	require.NoError(t, s.Migrate(context.Background()))
	return s
}

func newProject(team, ident string) *Project {
	return &Project{TeamID: team, Identifier: ident, Name: "Proj " + ident, CreatedBy: model.NewId()}
}

func countRows(t *testing.T, s *Store, table string) int {
	t.Helper()
	var n int
	require.NoError(t, s.db.QueryRow("SELECT COUNT(*) FROM "+table).Scan(&n))
	return n
}

func TestProjectCreateSeedsDefaultStatuses(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	p := newProject(model.NewId(), "ABC")
	p.Name = "  Alpha  "
	require.NoError(t, s.CreateProject(ctx, p))
	require.True(t, model.IsValidId(p.ID))
	require.Equal(t, "Alpha", p.Name)

	got, err := s.GetProject(ctx, p.ID)
	require.NoError(t, err)
	require.Equal(t, "Alpha", got.Name)

	sts, err := s.ListStatuses(ctx, p.ID)
	require.NoError(t, err)
	require.Len(t, sts, 5)
	cats := []string{"backlog", "unstarted", "started", "completed", "canceled"}
	names := []string{"Backlog", "Todo", "In Progress", "Done", "Canceled"}
	for i, st := range sts {
		require.Equal(t, i, st.SortOrder)
		require.Equal(t, cats[i], st.Category)
		require.Equal(t, names[i], st.Name)
		require.Equal(t, p.ID, st.ProjectID)
	}
}

func TestProjectDuplicateIdentifier(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	require.NoError(t, s.CreateProject(ctx, newProject(team, "ABC")))
	err := s.CreateProject(ctx, newProject(team, "ABC"))
	require.ErrorIs(t, err, ErrConflict)
	require.NoError(t, s.CreateProject(ctx, newProject(model.NewId(), "ABC")))
}

func TestProjectConflictLeavesNoOrphanStatuses(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	require.NoError(t, s.CreateProject(ctx, newProject(team, "ABC")))
	require.ErrorIs(t, s.CreateProject(ctx, newProject(team, "ABC")), ErrConflict)
	require.Equal(t, 1, countRows(t, s, "wb_projects"))
	require.Equal(t, 5, countRows(t, s, "wb_statuses"))
}

func TestProjectStatusFailureRollsBackProject(t *testing.T) {
	s := newProjectStore(t)
	// Make the status insert fail so the project insert must roll back.
	_, err := s.db.Exec(`ALTER TABLE wb_statuses ADD CONSTRAINT no_todo CHECK (name <> 'Todo')`)
	require.NoError(t, err)
	err = s.CreateProject(context.Background(), newProject(model.NewId(), "ABC"))
	require.Error(t, err)
	require.Equal(t, 0, countRows(t, s, "wb_projects"))
	require.Equal(t, 0, countRows(t, s, "wb_statuses"))
}

func TestProjectCancelledContextLeavesNothing(t *testing.T) {
	s := newProjectStore(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	require.Error(t, s.CreateProject(ctx, newProject(model.NewId(), "ABC")))
	require.Equal(t, 0, countRows(t, s, "wb_projects"))
}

func TestProjectValidation(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	for _, ident := range []string{"abc", "A", "ABCDEF", "AB1", "12", "", "A-B"} {
		require.ErrorIs(t, s.CreateProject(ctx, newProject(team, ident)), ErrInvalid, ident)
	}
	p := newProject(team, "ABC")
	p.Name = "   "
	require.ErrorIs(t, s.CreateProject(ctx, p), ErrInvalid)
	p = newProject(team, "ABC")
	p.Name = repeat("x", 129)
	require.ErrorIs(t, s.CreateProject(ctx, p), ErrInvalid)
	p = newProject("short", "ABC")
	require.ErrorIs(t, s.CreateProject(ctx, p), ErrInvalid)
	p = newProject(team, "ABC")
	p.CreatedBy = ""
	require.ErrorIs(t, s.CreateProject(ctx, p), ErrInvalid)

	p = newProject(team, "AB")
	p.Name = repeat("x", 128)
	require.NoError(t, s.CreateProject(ctx, p))
	require.NoError(t, s.CreateProject(ctx, newProject(team, "ABCDE")))
	require.Equal(t, 2, countRows(t, s, "wb_projects"))
}

func repeat(s string, n int) string {
	out := ""
	for i := 0; i < n; i++ {
		out += s
	}
	return out
}

func TestProjectListAndDelete(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	b := newProject(team, "BBB")
	b.Name = "Beta"
	a := newProject(team, "AAA")
	a.Name = "Alpha"
	other := newProject(model.NewId(), "CCC")
	for _, p := range []*Project{b, a, other} {
		require.NoError(t, s.CreateProject(ctx, p))
	}
	list, err := s.ListProjectsByTeam(ctx, team)
	require.NoError(t, err)
	require.Len(t, list, 2)
	require.Equal(t, "Alpha", list[0].Name)

	require.NoError(t, s.DeleteProject(ctx, a.ID))
	list, err = s.ListProjectsByTeam(ctx, team)
	require.NoError(t, err)
	require.Len(t, list, 1)
	require.Equal(t, b.ID, list[0].ID)

	_, err = s.GetProject(ctx, a.ID)
	require.ErrorIs(t, err, ErrNotFound)
	require.ErrorIs(t, s.DeleteProject(ctx, a.ID), ErrNotFound)
	require.ErrorIs(t, s.DeleteProject(ctx, model.NewId()), ErrNotFound)
	_, err = s.GetProject(ctx, model.NewId())
	require.ErrorIs(t, err, ErrNotFound)

	empty, err := s.ListProjectsByTeam(ctx, model.NewId())
	require.NoError(t, err)
	require.Empty(t, empty)
}
