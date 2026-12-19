package store

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- helpers ----

// veApp inserts a raw wb_applications row so the tests do not depend on applications.go.
func veApp(t *testing.T, s *Store, v *Vacancy, stageID string) string {
	t.Helper()
	id := model.NewId()
	_, err := s.db.Exec(`INSERT INTO wb_applications (id, team_id, vacancy_id, stage_id, candidate_id, created_by, create_at, update_at) VALUES ($1,$2,$3,$4,$5,$5,1,1)`,
		id, v.TeamID, v.ID, stageID, model.NewId())
	require.NoError(t, err)
	return id
}

func veStages(names ...string) []*VacancyStage {
	out := []*VacancyStage{}
	for _, n := range names {
		out = append(out, &VacancyStage{Name: n})
	}
	return out
}

func veNStages(n int) []*VacancyStage {
	out := []*VacancyStage{}
	for i := 0; i < n; i++ {
		out = append(out, &VacancyStage{Name: fmt.Sprintf("s%d", i)})
	}
	return out
}

func veNew(team, title string, stages []*VacancyStage) *Vacancy {
	return &Vacancy{TeamID: team, Title: title, CreatedBy: model.NewId(), Stages: stages}
}

func veStageCount(t *testing.T, s *Store, vacancyID string) int {
	t.Helper()
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM wb_vacancy_stages WHERE vacancy_id = $1`, vacancyID).Scan(&n))
	return n
}

func vePositions(t *testing.T, v *Vacancy) {
	t.Helper()
	for i, st := range v.Stages {
		assert.Equal(t, i, st.Position, "stage %q", st.Name)
		assert.Equal(t, v.ID, st.VacancyID)
		assert.True(t, model.IsValidId(st.ID))
	}
}

func veGet(t *testing.T, s *Store, id string) *Vacancy {
	t.Helper()
	v, err := s.GetVacancy(context.Background(), id)
	require.NoError(t, err)
	return v
}

// ---- stage list rules (H10.2) ----

func TestVacancyEdgePutReorderPositions(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v := newVacancy(t, s, model.NewId(), "Dev", "a", "b", "c", "d")
	st := v.Stages
	put, err := s.PutVacancy(ctx, v.ID, &Vacancy{Title: "Dev", Stages: []*VacancyStage{
		{ID: st[3].ID, Name: "d"}, {ID: st[0].ID, Name: "a"}, {Name: "new"}, {ID: st[2].ID, Name: "c"},
	}})
	require.NoError(t, err)
	assert.Equal(t, []string{"d", "a", "new", "c"}, vacancyStageNames(put))
	vePositions(t, put)
	got := veGet(t, s, v.ID)
	assert.Equal(t, []string{"d", "a", "new", "c"}, vacancyStageNames(got))
	vePositions(t, got)
	assert.Equal(t, st[3].ID, got.Stages[0].ID)
	assert.Equal(t, st[0].ID, got.Stages[1].ID)
	assert.Equal(t, st[2].ID, got.Stages[3].ID)
	assert.Equal(t, 4, veStageCount(t, s, v.ID), "b deleted, new inserted")
	// DB positions are exactly 0..n-1
	rows, err := s.db.Query(`SELECT position FROM wb_vacancy_stages WHERE vacancy_id=$1 ORDER BY position`, v.ID)
	require.NoError(t, err)
	defer rows.Close()
	i := 0
	for rows.Next() {
		var p int
		require.NoError(t, rows.Scan(&p))
		assert.Equal(t, i, p)
		i++
	}
	require.NoError(t, rows.Err())
}

func TestVacancyEdgePutSwapNames(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v := newVacancy(t, s, model.NewId(), "Dev", "Applied", "Offer")
	a, o := v.Stages[0], v.Stages[1]
	_, err := s.PutVacancy(ctx, v.ID, &Vacancy{Title: "Dev", Stages: []*VacancyStage{{ID: a.ID, Name: "Offer"}, {ID: o.ID, Name: "Applied"}}})
	require.NoError(t, err)
	got := veGet(t, s, v.ID)
	assert.Equal(t, []string{"Offer", "Applied"}, vacancyStageNames(got))
	assert.Equal(t, a.ID, got.Stages[0].ID)
	assert.Equal(t, o.ID, got.Stages[1].ID)
}

func TestVacancyEdgeDuplicateStageNamesAnyCase(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	for _, names := range [][]string{{"Applied", "applied"}, {"OFFER", "offer"}, {"a", " A "}} {
		assertInvalidField(t, s.CreateVacancy(ctx, veNew(team, "Dev", veStages(names...))), "stage name")
	}
	v := newVacancy(t, s, team, "Dev", "a", "b")
	_, err := s.PutVacancy(ctx, v.ID, &Vacancy{Title: "Dev", Stages: []*VacancyStage{{ID: v.Stages[0].ID, Name: "a"}, {ID: v.Stages[1].ID, Name: "A"}}})
	assertInvalidField(t, err, "stage name")
	assert.Equal(t, []string{"a", "b"}, vacancyStageNames(veGet(t, s, v.ID)))
}

func TestVacancyEdgeStageCountBoundaries(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	assertInvalidField(t, s.CreateVacancy(ctx, veNew(team, "zero", veNStages(0))), "stages")
	assertInvalidField(t, s.CreateVacancy(ctx, veNew(team, "nil", nil)), "stages")
	assertInvalidField(t, s.CreateVacancy(ctx, veNew(team, "21", veNStages(21))), "stages")
	assertInvalidField(t, s.CreateVacancy(ctx, veNew(team, "nullstage", []*VacancyStage{{Name: "a"}, nil})), "stages")
	one := veNew(team, "one", veNStages(1))
	require.NoError(t, s.CreateVacancy(ctx, one))
	twenty := veNew(team, "twenty", veNStages(20))
	require.NoError(t, s.CreateVacancy(ctx, twenty))
	assert.Len(t, veGet(t, s, twenty.ID).Stages, 20)
	vePositions(t, twenty)

	_, err := s.PutVacancy(ctx, one.ID, &Vacancy{Title: "one", Stages: veNStages(0)})
	assertInvalidField(t, err, "stages")
	_, err = s.PutVacancy(ctx, one.ID, &Vacancy{Title: "one", Stages: veNStages(21)})
	assertInvalidField(t, err, "stages")
	assert.Equal(t, 1, veStageCount(t, s, one.ID))
	_, err = s.PutVacancy(ctx, one.ID, &Vacancy{Title: "one", Stages: veNStages(20)})
	require.NoError(t, err)
	assert.Equal(t, 20, veStageCount(t, s, one.ID))
}

func TestVacancyEdgeTextBoundaries(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	// title 255 runes OK, 256 invalid (multi-byte runes count as one)
	t255 := strings.Repeat("é", 255)
	v := veNew(team, t255, veStages("a"))
	require.NoError(t, s.CreateVacancy(ctx, v))
	assert.Equal(t, t255, veGet(t, s, v.ID).Title)
	assertInvalidField(t, s.CreateVacancy(ctx, veNew(team, strings.Repeat("x", 256), veStages("a"))), "title")
	// stage name 64 OK, 65 invalid
	n64 := strings.Repeat("ß", 64)
	w := veNew(team, "w", veStages(n64))
	require.NoError(t, s.CreateVacancy(ctx, w))
	assert.Equal(t, n64, veGet(t, s, w.ID).Stages[0].Name)
	assertInvalidField(t, s.CreateVacancy(ctx, veNew(team, "w", veStages(strings.Repeat("x", 65)))), "stage name")
	// same on put
	_, err := s.PutVacancy(ctx, w.ID, &Vacancy{Title: strings.Repeat("x", 256), Stages: veStages("a")})
	assertInvalidField(t, err, "title")
	_, err = s.PutVacancy(ctx, w.ID, &Vacancy{Title: "w", Stages: veStages(strings.Repeat("x", 65))})
	assertInvalidField(t, err, "stage name")
	assert.Equal(t, n64, veGet(t, s, w.ID).Stages[0].Name, "unchanged after rejected puts")
}

func TestVacancyEdgeTitleWhitespaceAndNUL(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	for _, bad := range []string{"", "   ", "\t\n ", "a\x00b", "\xff\xfe"} {
		assertInvalidField(t, s.CreateVacancy(ctx, veNew(team, bad, veStages("a"))), "title")
	}
	for _, bad := range []string{"", "  ", "x\x00"} {
		assertInvalidField(t, s.CreateVacancy(ctx, veNew(team, "ok", veStages(bad))), "stage name")
	}
	v := veNew(team, "  Senior Dev \n", veStages("  Applied  "))
	require.NoError(t, s.CreateVacancy(ctx, v))
	got := veGet(t, s, v.ID)
	assert.Equal(t, "Senior Dev", got.Title)
	assert.Equal(t, "Applied", got.Stages[0].Name)
	// 255 runes plus surrounding whitespace is fine once trimmed
	padded := veNew(team, "  "+strings.Repeat("y", 255)+"  ", veStages("a"))
	require.NoError(t, s.CreateVacancy(ctx, padded))

	_, err := s.PutVacancy(ctx, v.ID, &Vacancy{Title: "   ", Stages: veStages("a")})
	assertInvalidField(t, err, "title")
	_, err = s.PutVacancy(ctx, v.ID, &Vacancy{Title: "a\x00", Stages: veStages("a")})
	assertInvalidField(t, err, "title")
	assert.Equal(t, "Senior Dev", veGet(t, s, v.ID).Title)
}

func TestVacancyEdgePutForeignAndRepeatedStageIDs(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	v := newVacancy(t, s, team, "Dev", "a", "b")
	other := newVacancy(t, s, team, "Ops", "x")
	// another vacancy's stage id
	_, err := s.PutVacancy(ctx, v.ID, &Vacancy{Title: "Dev", Stages: []*VacancyStage{{ID: v.Stages[0].ID, Name: "a"}, {ID: other.Stages[0].ID, Name: "x"}}})
	assertInvalidField(t, err, "stages")
	// repeated id
	_, err = s.PutVacancy(ctx, v.ID, &Vacancy{Title: "Dev", Stages: []*VacancyStage{{ID: v.Stages[0].ID, Name: "a"}, {ID: v.Stages[0].ID, Name: "b"}}})
	assertInvalidField(t, err, "stages")
	// unknown id
	_, err = s.PutVacancy(ctx, v.ID, &Vacancy{Title: "Dev", Stages: []*VacancyStage{{ID: model.NewId(), Name: "a"}}})
	assertInvalidField(t, err, "stages")

	got := veGet(t, s, v.ID)
	assert.Equal(t, []string{"a", "b"}, vacancyStageNames(got))
	o := veGet(t, s, other.ID)
	assert.Equal(t, []string{"x"}, vacancyStageNames(o))
	assert.Equal(t, other.Stages[0].ID, o.Stages[0].ID)
}

func TestVacancyEdgePutRemoveStageWithApplicationConflictsNoChange(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v := newVacancy(t, s, model.NewId(), "Dev", "a", "b", "c")
	veApp(t, s, v, v.Stages[2].ID)
	before := veGet(t, s, v.ID)
	// drops a (free) and c (has an application), renames the title
	_, err := s.PutVacancy(ctx, v.ID, &Vacancy{Title: "Renamed", Status: VacancyClosed, Stages: []*VacancyStage{{ID: v.Stages[1].ID, Name: "B"}, {Name: "new"}}})
	assert.ErrorIs(t, err, ErrConflict)
	after := veGet(t, s, v.ID)
	assert.Equal(t, before, after, "nothing changed")
	assert.Equal(t, "Dev", after.Title)
	assert.Equal(t, VacancyOpen, after.Status)
	assert.Equal(t, 3, veStageCount(t, s, v.ID))

	// keeping the busy stage and dropping the free ones succeeds
	put, err := s.PutVacancy(ctx, v.ID, &Vacancy{Title: "Dev", Stages: []*VacancyStage{{ID: v.Stages[2].ID, Name: "c"}}})
	require.NoError(t, err)
	assert.Equal(t, []string{"c"}, vacancyStageNames(put))
	assert.Equal(t, 1, veStageCount(t, s, v.ID))
}

// ---- delete (H10.2) ----

func TestVacancyEdgeDeleteRules(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	busy := newVacancy(t, s, team, "Busy", "a", "b")
	veApp(t, s, busy, busy.Stages[1].ID)
	assert.ErrorIs(t, s.DeleteVacancy(ctx, busy.ID), ErrConflict)
	got := veGet(t, s, busy.ID)
	assert.Equal(t, []string{"a", "b"}, vacancyStageNames(got))
	assert.Equal(t, 2, veStageCount(t, s, busy.ID))

	keep := newVacancy(t, s, team, "Keep", "k1", "k2")
	free := newVacancy(t, s, team, "Free", "x", "y", "z")
	require.NoError(t, s.DeleteVacancy(ctx, free.ID))
	assert.Zero(t, veStageCount(t, s, free.ID), "stages removed")
	_, err := s.GetVacancy(ctx, free.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, s.DeleteVacancy(ctx, free.ID), ErrNotFound)
	assert.Equal(t, 2, veStageCount(t, s, keep.ID), "other vacancy's stages kept")
	assert.ErrorIs(t, s.DeleteVacancy(ctx, model.NewId()), ErrNotFound)
}

// ---- department (H10.2) ----

func TestVacancyEdgeForeignDepartment(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	mine := &Department{TeamID: team, Name: "Eng"}
	require.NoError(t, s.CreateDepartment(ctx, mine))
	foreign := &Department{TeamID: model.NewId(), Name: "Other"}
	require.NoError(t, s.CreateDepartment(ctx, foreign))

	bad := veNew(team, "Dev", veStages("a"))
	bad.DepartmentID = foreign.ID
	assertInvalidField(t, s.CreateVacancy(ctx, bad), "department_id")
	missing := veNew(team, "Dev", veStages("a"))
	missing.DepartmentID = model.NewId()
	assertInvalidField(t, s.CreateVacancy(ctx, missing), "department_id")
	malformed := veNew(team, "Dev", veStages("a"))
	malformed.DepartmentID = "not-an-id"
	assertInvalidField(t, s.CreateVacancy(ctx, malformed), "department_id")
	assert.Zero(t, countRows(t, s, "wb_vacancies"))

	v := veNew(team, "Dev", veStages("a"))
	v.DepartmentID = mine.ID
	require.NoError(t, s.CreateVacancy(ctx, v))
	_, err := s.PutVacancy(ctx, v.ID, &Vacancy{Title: "Dev", DepartmentID: foreign.ID, Stages: []*VacancyStage{{ID: v.Stages[0].ID, Name: "a"}}})
	assertInvalidField(t, err, "department_id")
	assert.Equal(t, mine.ID, veGet(t, s, v.ID).DepartmentID)
	// clearing the department on put is fine
	put, err := s.PutVacancy(ctx, v.ID, &Vacancy{Title: "Dev", Stages: []*VacancyStage{{ID: v.Stages[0].ID, Name: "a"}}})
	require.NoError(t, err)
	assert.Empty(t, put.DepartmentID)
}

func TestVacancyEdgeDeleteDepartmentClearsVacancies(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	d := &Department{TeamID: team, Name: "Eng"}
	require.NoError(t, s.CreateDepartment(ctx, d))
	other := &Department{TeamID: team, Name: "Ops"}
	require.NoError(t, s.CreateDepartment(ctx, other))
	mk := func(title, dept string) *Vacancy {
		v := veNew(team, title, veStages("a"))
		v.DepartmentID = dept
		require.NoError(t, s.CreateVacancy(ctx, v))
		return v
	}
	v1, v2, vo := mk("One", d.ID), mk("Two", d.ID), mk("Ops", other.ID)
	// pin update_at in the past so the bump is observable
	_, err := s.db.Exec(`UPDATE wb_vacancies SET update_at = 1`)
	require.NoError(t, err)
	time.Sleep(2 * time.Millisecond)

	require.NoError(t, s.DeleteDepartment(ctx, d.ID))
	for _, v := range []*Vacancy{v1, v2} {
		got := veGet(t, s, v.ID)
		assert.Empty(t, got.DepartmentID)
		assert.Greater(t, got.UpdateAt, int64(1), "update_at bumped")
	}
	o := veGet(t, s, vo.ID)
	assert.Equal(t, other.ID, o.DepartmentID, "other department untouched")
	assert.EqualValues(t, 1, o.UpdateAt, "untouched vacancy keeps update_at")
}

func TestVacancyEdgeDeleteDepartmentConflictLeavesVacancy(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	parent := &Department{TeamID: team, Name: "Parent"}
	require.NoError(t, s.CreateDepartment(ctx, parent))
	child := &Department{TeamID: team, Name: "Child", ParentID: parent.ID}
	require.NoError(t, s.CreateDepartment(ctx, child))
	v := veNew(team, "Dev", veStages("a"))
	v.DepartmentID = parent.ID
	require.NoError(t, s.CreateVacancy(ctx, v))
	assert.ErrorIs(t, s.DeleteDepartment(ctx, parent.ID), ErrConflict)
	got := veGet(t, s, v.ID)
	assert.Equal(t, parent.ID, got.DepartmentID, "rolled back with the department delete")
	assert.Equal(t, v.UpdateAt, got.UpdateAt)
}

// ---- list / get (H10.2) ----

func TestVacancyEdgeListCOrder(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	for _, n := range []string{"b", "a_", "B-"} {
		newVacancy(t, s, team, n, "x")
	}
	list, err := s.ListVacancies(ctx, team)
	require.NoError(t, err)
	names := []string{}
	for _, v := range list {
		names = append(names, v.Title)
	}
	// C collation on lower(): "a_" < "b" < "b-" (a prefix sorts first).
	assert.Equal(t, []string{"a_", "b", "B-"}, names)

	team2 := model.NewId()
	for _, n := range []string{"Zed", "apple", "ab", "a_z"} {
		newVacancy(t, s, team2, n, "x")
	}
	list, err = s.ListVacancies(ctx, team2)
	require.NoError(t, err)
	names = names[:0]
	for _, v := range list {
		names = append(names, v.Title)
	}
	// C collation: '_' (0x5f) < 'b' (0x62) < 'p'; lower("Zed") sorts last.
	assert.Equal(t, []string{"a_z", "ab", "apple", "Zed"}, names)

	// Cases where byte order differs from linguistic collations: '-' is not
	// ignored, and non-ASCII letters sort after 'z'.
	team3 := model.NewId()
	for _, n := range []string{"Éclair", "zeta", "ab", "a-c", "f"} {
		newVacancy(t, s, team3, n, "x")
	}
	list, err = s.ListVacancies(ctx, team3)
	require.NoError(t, err)
	names = names[:0]
	for _, v := range list {
		names = append(names, v.Title)
	}
	assert.Equal(t, []string{"a-c", "ab", "f", "zeta", "Éclair"}, names)
}

func TestVacancyEdgeListScopedToTeam(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team, otherTeam := model.NewId(), model.NewId()
	mine := newVacancy(t, s, team, "Mine", "a", "b")
	newVacancy(t, s, otherTeam, "Theirs", "x")
	list, err := s.ListVacancies(ctx, team)
	require.NoError(t, err)
	require.Len(t, list, 1)
	assert.Equal(t, mine.ID, list[0].ID)
	assert.Equal(t, []string{"a", "b"}, vacancyStageNames(list[0]))
	vePositions(t, list[0])
	empty, err := s.ListVacancies(ctx, model.NewId())
	require.NoError(t, err)
	assert.NotNil(t, empty)
	assert.Empty(t, empty)
	empty, err = s.ListVacancies(ctx, "")
	require.NoError(t, err)
	assert.NotNil(t, empty)
}

func TestVacancyEdgeStagesNeverNil(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	// a raw vacancy row with no stage rows
	id := model.NewId()
	_, err := s.db.Exec(`INSERT INTO wb_vacancies (id, team_id, title, created_by, create_at, update_at) VALUES ($1,$2,'bare',$2,1,1)`, id, team)
	require.NoError(t, err)
	got := veGet(t, s, id)
	assert.NotNil(t, got.Stages)
	assert.Empty(t, got.Stages)
	list, err := s.ListVacancies(ctx, team)
	require.NoError(t, err)
	require.Len(t, list, 1)
	assert.NotNil(t, list[0].Stages)
	assert.Empty(t, list[0].Stages)
}

func TestVacancyEdgeStatus(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	v := veNew(team, "Dev", veStages("a"))
	require.NoError(t, s.CreateVacancy(ctx, v))
	assert.Equal(t, VacancyOpen, v.Status)
	assert.Equal(t, VacancyOpen, veGet(t, s, v.ID).Status)
	c := veNew(team, "Closed", veStages("a"))
	c.Status = VacancyClosed
	require.NoError(t, s.CreateVacancy(ctx, c))
	assert.Equal(t, VacancyClosed, veGet(t, s, c.ID).Status)
	for _, bad := range []string{"OPEN", "Closed", "draft", " open"} {
		b := veNew(team, "Bad", veStages("a"))
		b.Status = bad
		assertInvalidField(t, s.CreateVacancy(ctx, b), "status")
	}
	// put: '' -> open, closed kept, bad invalid
	keep := []*VacancyStage{{ID: c.Stages[0].ID, Name: "a"}}
	put, err := s.PutVacancy(ctx, c.ID, &Vacancy{Title: "Closed", Status: VacancyClosed, Stages: keep})
	require.NoError(t, err)
	assert.Equal(t, VacancyClosed, put.Status)
	_, err = s.PutVacancy(ctx, c.ID, &Vacancy{Title: "Closed", Status: "archived", Stages: []*VacancyStage{{ID: c.Stages[0].ID, Name: "a"}}})
	assertInvalidField(t, err, "status")
	assert.Equal(t, VacancyClosed, veGet(t, s, c.ID).Status)
	put, err = s.PutVacancy(ctx, c.ID, &Vacancy{Title: "Closed", Stages: []*VacancyStage{{ID: c.Stages[0].ID, Name: "a"}}})
	require.NoError(t, err)
	assert.Equal(t, VacancyOpen, put.Status)
	assert.Equal(t, VacancyOpen, veGet(t, s, c.ID).Status)
}

func TestVacancyEdgeUnknownAndInvalidIDs(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	_, err := s.GetVacancy(ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = s.GetVacancy(ctx, "")
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = s.PutVacancy(ctx, model.NewId(), &Vacancy{Title: "x", Stages: veStages("a")})
	assert.ErrorIs(t, err, ErrNotFound)

	v := veNew("bad", "Dev", veStages("a"))
	assertInvalidField(t, s.CreateVacancy(ctx, v), "team_id")
	v = veNew(model.NewId(), "Dev", veStages("a"))
	v.CreatedBy = ""
	assertInvalidField(t, s.CreateVacancy(ctx, v), "created_by")
	v = veNew(model.NewId(), "Dev", veStages("a"))
	v.HiringManagerID = "nope"
	assertInvalidField(t, s.CreateVacancy(ctx, v), "hiring_manager_id")
	assert.Zero(t, countRows(t, s, "wb_vacancies"))
}

func TestVacancyEdgeCreateAssignsFields(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	hm := model.NewId()
	v := veNew(model.NewId(), "Dev", []*VacancyStage{{ID: "ignored", Name: "a", Position: 7}, {Name: "b", Position: -3}})
	v.HiringManagerID = hm
	require.NoError(t, s.CreateVacancy(ctx, v))
	assert.True(t, model.IsValidId(v.ID))
	assert.NotZero(t, v.CreateAt)
	assert.Equal(t, v.CreateAt, v.UpdateAt)
	vePositions(t, v)
	got := veGet(t, s, v.ID)
	assert.Equal(t, hm, got.HiringManagerID)
	vePositions(t, got)
	assert.Equal(t, v.Stages[0].ID, got.Stages[0].ID)
}
