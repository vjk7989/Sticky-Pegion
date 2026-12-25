package store

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- helpers ----

// feLead inserts a raw wb_leads row so the tests do not depend on leads.go.
func feLead(t *testing.T, s *Store, f *Funnel, stageID string) string {
	t.Helper()
	id := model.NewId()
	_, err := s.db.Exec(`INSERT INTO wb_leads (id, team_id, funnel_id, stage_id, title, owner_id, created_by, create_at, update_at) VALUES ($1,$2,$3,$4,'t',$5,$5,1,1)`,
		id, f.TeamID, f.ID, stageID, model.NewId())
	require.NoError(t, err)
	return id
}

func feStages(names ...string) []*FunnelStage {
	out := []*FunnelStage{}
	for _, n := range names {
		out = append(out, &FunnelStage{Name: n})
	}
	return out
}

func feNStages(n int) []*FunnelStage {
	out := []*FunnelStage{}
	for i := 0; i < n; i++ {
		out = append(out, &FunnelStage{Name: fmt.Sprintf("s%d", i)})
	}
	return out
}

func feStageCount(t *testing.T, s *Store, funnelID string) int {
	t.Helper()
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM wb_funnel_stages WHERE funnel_id = $1`, funnelID).Scan(&n))
	return n
}

func feCreate(s *Store, team, name string, stages []*FunnelStage) error {
	return s.CreateFunnel(context.Background(), &Funnel{TeamID: team, Name: name, CreatedBy: model.NewId(), Stages: stages})
}

func fePositions(t *testing.T, f *Funnel) {
	t.Helper()
	for i, st := range f.Stages {
		assert.Equal(t, i, st.Position, "stage %q", st.Name)
		assert.Equal(t, f.ID, st.FunnelID)
		assert.True(t, model.IsValidId(st.ID))
	}
}

func feCheckCode(t *testing.T, err error, code string) {
	t.Helper()
	var pqErr *pq.Error
	require.True(t, errors.As(err, &pqErr), "want pq error, got %v", err)
	assert.Equal(t, pq.ErrorCode(code), pqErr.Code)
}

// ---- migration (H9.1) ----

func TestFunnelMigrationIdempotent(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	require.NoError(t, s.Migrate(ctx))
	require.NoError(t, s.Migrate(ctx))
	v := versions(t, s)
	assert.Equal(t, []int64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20}, v)
	var max int64
	require.NoError(t, s.db.QueryRow(`SELECT max(version) FROM wb_schema_migrations`).Scan(&max))
	assert.EqualValues(t, 20, max)
	for _, tbl := range []string{"wb_funnels", "wb_funnel_stages", "wb_leads"} {
		assert.Zero(t, countRows(t, s, tbl), tbl)
	}
	// data survives a re-run
	f := newFunnel(t, s, model.NewId(), "Keep", "a")
	require.NoError(t, s.Migrate(ctx))
	got, err := s.GetFunnel(ctx, f.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{"a"}, stageNames(got))
}

func TestFunnelMigrationCheckConstraints(t *testing.T) {
	s := newProjectStore(t)
	f := newFunnel(t, s, model.NewId(), "Chk", "a")
	insLead := func(status string) error {
		_, err := s.db.Exec(`INSERT INTO wb_leads (id, team_id, funnel_id, stage_id, title, owner_id, status, created_by, create_at, update_at) VALUES ($1,$2,$3,$4,'t',$5,$6,$5,1,1)`,
			model.NewId(), f.TeamID, f.ID, f.Stages[0].ID, model.NewId(), status)
		return err
	}
	for _, st := range []string{"open", "won", "lost"} {
		assert.NoError(t, insLead(st), st)
	}
	for _, st := range []string{"OPEN", "Won", "", "closed", "lost "} {
		feCheckCode(t, insLead(st), "23514")
	}
	// default status is open
	id := feLead(t, s, f, f.Stages[0].ID)
	var status string
	require.NoError(t, s.db.QueryRow(`SELECT status FROM wb_leads WHERE id=$1`, id).Scan(&status))
	assert.Equal(t, "open", status)
	// raw update to a bad status is rejected
	_, err := s.db.Exec(`UPDATE wb_leads SET status='nope' WHERE id=$1`, id)
	feCheckCode(t, err, "23514")

	insStage := func(pos int) error {
		_, err := s.db.Exec(`INSERT INTO wb_funnel_stages (id, funnel_id, name, position, create_at, update_at) VALUES ($1,$2,$3,$4,1,1)`,
			model.NewId(), f.ID, model.NewId(), pos)
		return err
	}
	feCheckCode(t, insStage(-1), "23514")
	assert.NoError(t, insStage(0))
	_, err = s.db.Exec(`UPDATE wb_funnel_stages SET position=-5 WHERE id=$1`, f.Stages[0].ID)
	feCheckCode(t, err, "23514")
}

// ---- stage list rules (H9.2) ----

func TestFunnelPutReorderPositions(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	f := newFunnel(t, s, model.NewId(), "R", "a", "b", "c", "d")
	ids := map[string]string{}
	for _, st := range f.Stages {
		ids[st.Name] = st.ID
	}
	put, err := s.PutFunnel(ctx, f.ID, "R", []*FunnelStage{
		{ID: ids["d"], Name: "d"}, {Name: "new"}, {ID: ids["b"], Name: "b"}, {ID: ids["a"], Name: "a"},
	})
	require.NoError(t, err)
	assert.Equal(t, []string{"d", "new", "b", "a"}, stageNames(put))
	fePositions(t, put)
	got, err := s.GetFunnel(ctx, f.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{"d", "new", "b", "a"}, stageNames(got))
	fePositions(t, got)
	assert.Equal(t, ids["d"], got.Stages[0].ID)
	assert.Equal(t, ids["a"], got.Stages[3].ID)
	assert.Equal(t, 4, feStageCount(t, s, f.ID), "c was removed")
}

func TestFunnelPutSwapNames(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	f := newFunnel(t, s, model.NewId(), "Swap", "One", "Two")
	a, b := f.Stages[0].ID, f.Stages[1].ID
	_, err := s.PutFunnel(ctx, f.ID, "Swap", []*FunnelStage{{ID: a, Name: "Two"}, {ID: b, Name: "One"}})
	require.NoError(t, err)
	got, err := s.GetFunnel(ctx, f.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{"Two", "One"}, stageNames(got))
	assert.Equal(t, a, got.Stages[0].ID)
	assert.Equal(t, b, got.Stages[1].ID)
}

func TestFunnelDuplicateStageNamesAnyCase(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	for _, pair := range [][2]string{{"New", "new"}, {"New", "NEW"}, {"x", " x "}, {"Ärger", "ärger"}} {
		assert.ErrorIs(t, feCreate(s, team, "F"+pair[0]+pair[1], feStages(pair[0], pair[1])), ErrInvalid, "%q", pair)
	}
	f := newFunnel(t, s, team, "P", "a")
	_, err := s.PutFunnel(ctx, f.ID, "P", []*FunnelStage{{ID: f.Stages[0].ID, Name: "a"}, {Name: "A"}})
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Equal(t, 1, feStageCount(t, s, f.ID))
}

func TestFunnelStageCountBoundaries(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	assert.ErrorIs(t, feCreate(s, team, "zero", nil), ErrInvalid)
	assert.ErrorIs(t, feCreate(s, team, "zero2", []*FunnelStage{}), ErrInvalid)
	assert.ErrorIs(t, feCreate(s, team, "21", feNStages(21)), ErrInvalid)
	require.NoError(t, feCreate(s, team, "20", feNStages(20)))
	require.NoError(t, feCreate(s, team, "1", feNStages(1)))
	assert.ErrorIs(t, feCreate(s, team, "nil", []*FunnelStage{nil}), ErrInvalid)

	f := newFunnel(t, s, team, "P", "a")
	_, err := s.PutFunnel(ctx, f.ID, "P", nil)
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = s.PutFunnel(ctx, f.ID, "P", feNStages(21))
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Equal(t, 1, feStageCount(t, s, f.ID))
	put, err := s.PutFunnel(ctx, f.ID, "P", feNStages(20))
	require.NoError(t, err)
	assert.Len(t, put.Stages, 20)
	assert.Equal(t, 20, feStageCount(t, s, f.ID))
	fePositions(t, put)
}

func TestFunnelNameRuneBoundaries(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	// multi-byte runes: the limit is in runes, not bytes
	require.NoError(t, feCreate(s, team, strings.Repeat("é", 128), feStages(strings.Repeat("ü", 64))))
	assert.ErrorIs(t, feCreate(s, team, strings.Repeat("é", 129), feStages("a")), ErrInvalid)
	assert.ErrorIs(t, feCreate(s, team, "s65", feStages(strings.Repeat("ü", 65))), ErrInvalid)
	assert.ErrorIs(t, feCreate(s, team, "", feStages("a")), ErrInvalid)
	assert.ErrorIs(t, feCreate(s, team, "   ", feStages("a")), ErrInvalid)
	assert.ErrorIs(t, feCreate(s, team, "blank stage", feStages("  ")), ErrInvalid)
	// trimmed before the limit
	require.NoError(t, feCreate(s, team, "  "+strings.Repeat("b", 128)+"  ", feStages("  "+strings.Repeat("c", 64)+"  ")))

	f := newFunnel(t, s, team, "P", "a")
	_, err := s.PutFunnel(ctx, f.ID, strings.Repeat("x", 129), feStages("a"))
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = s.PutFunnel(ctx, f.ID, "P", feStages(strings.Repeat("x", 65)))
	assert.ErrorIs(t, err, ErrInvalid)
	put, err := s.PutFunnel(ctx, f.ID, strings.Repeat("x", 128), feStages(strings.Repeat("y", 64)))
	require.NoError(t, err)
	assert.Equal(t, strings.Repeat("x", 128), put.Name)
}

func TestFunnelNULAndBadUTF8(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	assert.ErrorIs(t, feCreate(s, team, "a\x00b", feStages("a")), ErrInvalid)
	assert.ErrorIs(t, feCreate(s, team, "ok", feStages("a\x00")), ErrInvalid)
	assert.ErrorIs(t, feCreate(s, team, "bad\xff", feStages("a")), ErrInvalid)
	assert.ErrorIs(t, feCreate(s, team, "ok2", feStages("\xfe")), ErrInvalid)
	f := newFunnel(t, s, team, "P", "a")
	_, err := s.PutFunnel(ctx, f.ID, "\x00", feStages("a"))
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = s.PutFunnel(ctx, f.ID, "P", feStages("b\x00"))
	assert.ErrorIs(t, err, ErrInvalid)
	got, err := s.GetFunnel(ctx, f.ID)
	require.NoError(t, err)
	assert.Equal(t, "P", got.Name)
	assert.Equal(t, []string{"a"}, stageNames(got))
}

func TestFunnelPutForeignAndRepeatedStageIDs(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	f := newFunnel(t, s, team, "Mine", "a", "b")
	other := newFunnel(t, s, team, "Other", "x")

	for name, stages := range map[string][]*FunnelStage{
		"foreign":  {{ID: f.Stages[0].ID, Name: "a"}, {ID: other.Stages[0].ID, Name: "x"}},
		"repeated": {{ID: f.Stages[0].ID, Name: "a"}, {ID: f.Stages[0].ID, Name: "b"}},
		"unknown":  {{ID: model.NewId(), Name: "a"}},
		"garbage":  {{ID: "not-an-id", Name: "a"}},
	} {
		_, err := s.PutFunnel(ctx, f.ID, "Renamed", stages)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	got, err := s.GetFunnel(ctx, f.ID)
	require.NoError(t, err)
	assert.Equal(t, "Mine", got.Name)
	assert.Equal(t, []string{"a", "b"}, stageNames(got))
	o, err := s.GetFunnel(ctx, other.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{"x"}, stageNames(o), "other funnel's stage untouched")
	assert.Equal(t, other.Stages[0].ID, o.Stages[0].ID)
}

func TestFunnelPutRemoveStageWithLeadConflictsNoChange(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	f := newFunnel(t, s, model.NewId(), "Orig", "a", "b", "c")
	before, err := s.GetFunnel(ctx, f.ID)
	require.NoError(t, err)
	feLead(t, s, f, f.Stages[2].ID)
	// "a" (no lead) is listed before "c" (lead) in the removal loop: its delete
	// must be rolled back too.
	_, err = s.PutFunnel(ctx, f.ID, "Changed", []*FunnelStage{{ID: f.Stages[1].ID, Name: "B2"}, {Name: "new"}})
	assert.ErrorIs(t, err, ErrConflict)
	after, err := s.GetFunnel(ctx, f.ID)
	require.NoError(t, err)
	assert.Equal(t, before, after, "nothing changed")
	assert.Equal(t, 3, feStageCount(t, s, f.ID))

	// keeping the stage with the lead is fine; removing a lead-free one works
	put, err := s.PutFunnel(ctx, f.ID, "Orig", []*FunnelStage{{ID: f.Stages[2].ID, Name: "c"}})
	require.NoError(t, err)
	assert.Equal(t, []string{"c"}, stageNames(put))
	fePositions(t, put)

	// a lead in another funnel's stage does not block this funnel
	g := newFunnel(t, s, f.TeamID, "G", "g1", "g2")
	feLead(t, s, f, f.Stages[2].ID)
	_, err = s.PutFunnel(ctx, g.ID, "G", []*FunnelStage{{ID: g.Stages[0].ID, Name: "g1"}})
	assert.NoError(t, err)
}

// ---- delete ----

func TestFunnelDeleteRules(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	f := newFunnel(t, s, team, "WithLead", "a", "b")
	keep := newFunnel(t, s, team, "Keep", "k1", "k2")
	feLead(t, s, f, f.Stages[1].ID)
	assert.ErrorIs(t, s.DeleteFunnel(ctx, f.ID), ErrConflict)
	got, err := s.GetFunnel(ctx, f.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{"a", "b"}, stageNames(got))

	g := newFunnel(t, s, team, "Free", "x", "y", "z")
	require.NoError(t, s.DeleteFunnel(ctx, g.ID))
	assert.Zero(t, feStageCount(t, s, g.ID))
	_, err = s.GetFunnel(ctx, g.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.Equal(t, 2, feStageCount(t, s, keep.ID), "other funnel's stages kept")
	assert.Equal(t, 2, feStageCount(t, s, f.ID))
	// name is free again
	require.NoError(t, feCreate(s, team, "free", feStages("a")))
}

// ---- names across funnels ----

func TestFunnelDuplicateNameScoping(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team, team2 := model.NewId(), model.NewId()
	newFunnel(t, s, team, "Sales", "a")
	for _, n := range []string{"Sales", "SALES", "sales", "  sAlEs  "} {
		assert.ErrorIs(t, feCreate(s, team, n, feStages("a")), ErrConflict, n)
	}
	require.NoError(t, feCreate(s, team2, "SALES", feStages("a")))

	// rename onto a taken name conflicts and leaves the funnel unchanged
	o := newFunnel(t, s, team, "Other", "o")
	_, err := s.PutFunnel(ctx, o.ID, "sales", []*FunnelStage{{ID: o.Stages[0].ID, Name: "o2"}})
	assert.ErrorIs(t, err, ErrConflict)
	got, err := s.GetFunnel(ctx, o.ID)
	require.NoError(t, err)
	assert.Equal(t, "Other", got.Name)
	assert.Equal(t, []string{"o"}, stageNames(got))
	// changing only the case of its own name is fine
	_, err = s.PutFunnel(ctx, o.ID, "OTHER", []*FunnelStage{{ID: o.Stages[0].ID, Name: "o"}})
	assert.NoError(t, err)
}

// ---- list ----

func TestFunnelListCOrder(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	for _, n := range []string{"b", "B-", "a_"} {
		newFunnel(t, s, team, n, "s")
	}
	list, err := s.ListFunnels(ctx, team)
	require.NoError(t, err)
	names := []string{}
	for _, f := range list {
		names = append(names, f.Name)
	}
	// C collation on lower(name): "a_" < "b" < "b-"
	assert.Equal(t, []string{"a_", "b", "B-"}, names)

	// discriminators: byte order on lower(name), not a linguistic collation
	// (which ignores "_") and not raw name (where "Z" < "a")
	team2 := model.NewId()
	for _, n := range []string{"ab", "Zed", "a_z", "apple"} {
		newFunnel(t, s, team2, n, "s")
	}
	list, err = s.ListFunnels(ctx, team2)
	require.NoError(t, err)
	names = []string{}
	for _, f := range list {
		names = append(names, f.Name)
	}
	assert.Equal(t, []string{"a_z", "ab", "apple", "Zed"}, names)
}

func TestFunnelStagesNeverNilWithoutStageRows(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team, id := model.NewId(), model.NewId()
	_, err := s.db.Exec(`INSERT INTO wb_funnels (id, team_id, name, created_by, create_at, update_at) VALUES ($1,$2,'bare',$3,1,1)`, id, team, model.NewId())
	require.NoError(t, err)
	got, err := s.GetFunnel(ctx, id)
	require.NoError(t, err)
	assert.NotNil(t, got.Stages)
	assert.Empty(t, got.Stages)
	list, err := s.ListFunnels(ctx, team)
	require.NoError(t, err)
	require.Len(t, list, 1)
	assert.NotNil(t, list[0].Stages)
}

func TestFunnelStagesNeverNil(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	list, err := s.ListFunnels(ctx, team)
	require.NoError(t, err)
	require.NotNil(t, list)
	assert.Len(t, list, 0)

	f := newFunnel(t, s, team, "F", "a", "b")
	newFunnel(t, s, model.NewId(), "otherteam", "z")
	list, err = s.ListFunnels(ctx, team)
	require.NoError(t, err)
	require.Len(t, list, 1)
	assert.NotNil(t, list[0].Stages)
	assert.Equal(t, []string{"a", "b"}, stageNames(list[0]))
	fePositions(t, list[0])
	got, err := s.GetFunnel(ctx, f.ID)
	require.NoError(t, err)
	assert.NotNil(t, got.Stages)
	fePositions(t, got)
}

func TestFunnelListCap200(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	for i := 0; i < 201; i++ {
		require.NoError(t, feCreate(s, team, fmt.Sprintf("f%03d", i), feStages("s")))
	}
	list, err := s.ListFunnels(ctx, team)
	require.NoError(t, err)
	require.Len(t, list, 200)
	assert.Equal(t, "f000", list[0].Name)
	assert.Equal(t, "f199", list[199].Name)
	for _, f := range list {
		require.Len(t, f.Stages, 1, f.Name)
	}
}

// ---- ids ----

func TestFunnelUnknownAndInvalidIDs(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	unknown := model.NewId()
	_, err := s.GetFunnel(ctx, unknown)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = s.PutFunnel(ctx, unknown, "x", feStages("a"))
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, s.DeleteFunnel(ctx, unknown), ErrNotFound)

	// malformed ids never reach a raw DB error
	for _, bad := range []string{"", "short", strings.Repeat("z", 27), "'; DROP TABLE wb_funnels; --"} {
		_, err = s.GetFunnel(ctx, bad)
		assert.True(t, errors.Is(err, ErrNotFound) || errors.Is(err, ErrInvalid), "get %q: %v", bad, err)
		_, err = s.PutFunnel(ctx, bad, "x", feStages("a"))
		assert.True(t, errors.Is(err, ErrNotFound) || errors.Is(err, ErrInvalid), "put %q: %v", bad, err)
		err = s.DeleteFunnel(ctx, bad)
		assert.True(t, errors.Is(err, ErrNotFound) || errors.Is(err, ErrInvalid), "delete %q: %v", bad, err)
	}

	team := model.NewId()
	assert.ErrorIs(t, s.CreateFunnel(ctx, &Funnel{TeamID: "bad", Name: "x", CreatedBy: model.NewId(), Stages: feStages("a")}), ErrInvalid)
	assert.ErrorIs(t, s.CreateFunnel(ctx, &Funnel{TeamID: "", Name: "x", CreatedBy: model.NewId(), Stages: feStages("a")}), ErrInvalid)
	assert.ErrorIs(t, s.CreateFunnel(ctx, &Funnel{TeamID: team, Name: "x", CreatedBy: "bad", Stages: feStages("a")}), ErrInvalid)
	assert.Zero(t, countRows(t, s, "wb_funnels"))
	assert.Zero(t, countRows(t, s, "wb_funnel_stages"))
}

func TestFunnelCreateAssignsFields(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	in := &Funnel{TeamID: model.NewId(), Name: "  Pipe  ", CreatedBy: model.NewId(),
		Stages: []*FunnelStage{{ID: "ignored", Name: " a ", Position: 9}, {Name: "b", Position: -3}}}
	require.NoError(t, s.CreateFunnel(ctx, in))
	assert.Equal(t, "Pipe", in.Name)
	assert.True(t, model.IsValidId(in.ID))
	assert.NotZero(t, in.CreateAt)
	assert.Equal(t, in.CreateAt, in.UpdateAt)
	fePositions(t, in)
	got, err := s.GetFunnel(ctx, in.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{"a", "b"}, stageNames(got))
	fePositions(t, got)
	assert.Equal(t, in.Stages[0].ID, got.Stages[0].ID)
}
