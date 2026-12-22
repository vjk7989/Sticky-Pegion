package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- helpers ----

// cardEdgeClone deep-copies ct, because the store writes into what it is given.
func cardEdgeClone(t *testing.T, ct *CardType) *CardType {
	t.Helper()
	raw, err := json.Marshal(ct)
	require.NoError(t, err)
	out := &CardType{}
	require.NoError(t, json.Unmarshal(raw, out))
	return out
}

func cardEdgeType(t *testing.T, s *Store, stages []string, fields ...CardField) *CardType {
	t.Helper()
	ct := &CardType{TeamID: model.NewId(), Name: "Edge", CreatedBy: model.NewId(), Fields: fields, Stages: cardEdgeStages(stages...)}
	require.NoError(t, s.CreateCardType(context.Background(), ct))
	return ct
}

func cardEdgeStages(names ...string) []CardStage {
	out := []CardStage{}
	for _, n := range names {
		out = append(out, CardStage{Name: n})
	}
	return out
}

func cardEdgeOptions(n int) []CardOption {
	out := []CardOption{}
	for i := range n {
		out = append(out, CardOption{Label: fmt.Sprintf("o%d", i)})
	}
	return out
}

// cardEdgeFields returns text fields, the visible ones first.
func cardEdgeFields(visible, hidden int) []CardField {
	out := []CardField{}
	for i := range visible + hidden {
		out = append(out, CardField{Label: fmt.Sprintf("f%d", i), Kind: "text", Hidden: i >= visible})
	}
	return out
}

// cardEdgePut saves a changed copy of ct at version, leaving ct alone.
func cardEdgePut(t *testing.T, s *Store, ct *CardType, change func(*CardType)) (*CardType, error) {
	t.Helper()
	in := cardEdgeClone(t, ct)
	if change != nil {
		change(in)
	}
	return s.PutCardType(context.Background(), ct.ID, in.Version, in)
}

func cardEdgeMustPut(t *testing.T, s *Store, ct *CardType, change func(*CardType)) *CardType {
	t.Helper()
	got, err := cardEdgePut(t, s, ct, change)
	require.NoError(t, err)
	return got
}

func cardEdgeTypeUnchanged(t *testing.T, s *Store, want *CardType, msg string) {
	t.Helper()
	got, err := s.GetCardType(context.Background(), want.ID)
	require.NoError(t, err, msg)
	assert.Equal(t, want, got, msg)
}

// cardEdgeRows dumps the raw rows of a type's cards.
func cardEdgeRows(t *testing.T, s *Store, typeID string) string {
	t.Helper()
	var out string
	require.NoError(t, s.db.QueryRow(`SELECT coalesce(string_agg(c::text, E'\n' ORDER BY id), '') FROM wb_cards c WHERE type_id = $1`, typeID).Scan(&out))
	return out
}

// cardEdgeHeld runs prepare in an open transaction, starts call, waits until
// that transaction blocks it, commits, and waits for call to end. It fails if
// call was never blocked.
func cardEdgeHeld(t *testing.T, s *Store, prepare func(*sql.Tx), call func()) {
	t.Helper()
	tx, err := s.db.Begin()
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	var pid int
	require.NoError(t, tx.QueryRow(`SELECT pg_backend_pid()`).Scan(&pid))
	prepare(tx)
	done := make(chan struct{})
	go func() { defer close(done); call() }()
	blocked, ended := false, false
	for end := time.Now().Add(budget(10 * time.Second)); !blocked && !ended && time.Now().Before(end); {
		require.NoError(t, s.db.QueryRow(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND $1 = ANY(pg_blocking_pids(pid)))`, pid).Scan(&blocked))
		select {
		case <-done:
			ended = true
		case <-time.After(5 * time.Millisecond):
		}
	}
	assert.True(t, blocked, "the call must wait for the open transaction")
	require.NoError(t, tx.Commit())
	mtWithin(t, 10*time.Second, func() { <-done })
}

func cardEdgeExec(t *testing.T, db interface {
	Exec(string, ...any) (sql.Result, error)
}, query string, args ...any) {
	t.Helper()
	_, err := db.Exec(query, args...)
	require.NoError(t, err)
}

// ---- migration 000016 ----

func TestCardTypeEdgeMigration(t *testing.T) {
	s := &Store{db: newTestDB(t)}
	ctx := context.Background()
	old := fstest.MapFS{}
	entries, err := fs.ReadDir(migrationFiles, "migrations")
	require.NoError(t, err)
	for _, e := range entries {
		if e.Name() >= "000016" || !strings.HasSuffix(e.Name(), ".sql") {
			continue
		}
		body, err := fs.ReadFile(migrationFiles, "migrations/"+e.Name())
		require.NoError(t, err)
		old[e.Name()] = &fstest.MapFile{Data: body}
	}
	require.NoError(t, migrate(ctx, s.db, old))
	ins := `INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at) VALUES ($1, $1, $2, $1, 1)`
	kinds := []string{"mention", "reply", "issue", "doc", "event"}
	for _, k := range kinds {
		cardEdgeExec(t, s.db, ins, model.NewId(), k)
	}
	_, err = s.db.Exec(ins, model.NewId(), "card")
	feCheckCode(t, err, "23514")

	require.NoError(t, s.Migrate(ctx))
	require.NoError(t, s.Migrate(ctx))
	var n int
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM wb_inbox WHERE card_id = ''`).Scan(&n))
	assert.Equal(t, len(kinds), n)
	require.NoError(t, s.db.QueryRow(`SELECT count(*) FROM wb_schema_migrations WHERE version = 16`).Scan(&n))
	assert.Equal(t, 1, n)
	for _, k := range append(kinds, "card") {
		cardEdgeExec(t, s.db, ins, model.NewId(), k)
	}
	_, err = s.db.Exec(ins, model.NewId(), "other")
	feCheckCode(t, err, "23514")
}

// ---- limits ----

func TestCardTypeEdgeNameLength(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	places := map[string]struct {
		set func(*CardType, string)
		get func(*CardType) string
	}{
		"name":         {func(c *CardType, v string) { c.Name = v }, func(c *CardType) string { return c.Name }},
		"field":        {func(c *CardType, v string) { c.Fields[0].Label = v }, func(c *CardType) string { return c.Fields[0].Label }},
		"hidden field": {func(c *CardType, v string) { c.Fields[1].Label = v }, func(c *CardType) string { return c.Fields[1].Label }},
		"option":       {func(c *CardType, v string) { c.Fields[0].Options[0].Label = v }, func(c *CardType) string { return c.Fields[0].Options[0].Label }},
		"stage":        {func(c *CardType, v string) { c.Stages[0].Name = v }, func(c *CardType) string { return c.Stages[0].Name }},
	}
	valid := map[string]string{
		"x":                                    "x",
		strings.Repeat("a", 64):                strings.Repeat("a", 64),
		strings.Repeat("日", 64):                strings.Repeat("日", 64),
		strings.Repeat("😀", 64):                strings.Repeat("😀", 64),
		" \t" + strings.Repeat("é", 64) + "\n": strings.Repeat("é", 64),
	}
	invalid := []string{"", "  \t\n", strings.Repeat("a", 65), strings.Repeat("日", 65), strings.Repeat("😀", 65), "a\x00b", "a\xffb"}
	base := func() *CardType {
		return &CardType{TeamID: model.NewId(), Name: "n", CreatedBy: model.NewId(), Stages: cardEdgeStages("s"),
			Fields: []CardField{{Label: "c", Kind: "choice", Options: cardEdgeOptions(1)}, {Label: "h", Kind: "text", Hidden: true}}}
	}
	for place, p := range places {
		for in, want := range valid {
			ct := base()
			p.set(ct, in)
			require.NoError(t, s.CreateCardType(ctx, ct), "%s %q", place, in)
			got, err := s.GetCardType(ctx, ct.ID)
			require.NoError(t, err)
			assert.Equal(t, want, p.get(got), place)
		}
		ct := base()
		require.NoError(t, s.CreateCardType(ctx, ct))
		for _, in := range invalid {
			bad := base()
			p.set(bad, in)
			assert.ErrorIs(t, s.CreateCardType(ctx, bad), ErrInvalid, "create %s %q", place, in)
			// Not through a clone: JSON would repair the broken UTF-8.
			bad = base()
			bad.UpdatedBy = ct.CreatedBy
			for i := range bad.Fields {
				bad.Fields[i].ID = ct.Fields[i].ID
			}
			p.set(bad, in)
			_, err := s.PutCardType(ctx, ct.ID, 1, bad)
			assert.ErrorIs(t, err, ErrInvalid, "put %s %q", place, in)
		}
		cardEdgeTypeUnchanged(t, s, ct, place)
	}
}

func TestCardTypeEdgeCounts(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	choice := func(n int) []CardField { return []CardField{{Label: "c", Kind: "choice", Options: cardEdgeOptions(n)}} }
	stages := func(n int) []CardStage {
		out := []CardStage{}
		for i := range n {
			out = append(out, CardStage{Name: fmt.Sprintf("s%d", i)})
		}
		return out
	}
	cases := []struct {
		name   string
		fields []CardField
		stages []CardStage
		ok     bool
	}{
		{"nothing", nil, nil, true},
		{"20 visible", cardEdgeFields(20, 0), nil, true},
		{"21 visible", cardEdgeFields(21, 0), nil, false},
		{"20 visible 20 hidden", cardEdgeFields(20, 20), nil, true},
		{"20 visible 21 hidden", cardEdgeFields(20, 21), nil, false},
		{"21 visible 19 hidden", cardEdgeFields(21, 19), nil, false},
		{"40 hidden", cardEdgeFields(0, 40), nil, true},
		{"41 hidden", cardEdgeFields(0, 41), nil, false},
		{"0 options", choice(0), nil, false},
		{"1 option", choice(1), nil, true},
		{"30 options", choice(30), nil, true},
		{"31 options", choice(31), nil, false},
		{"1 stage", nil, stages(1), true},
		{"20 stages", nil, stages(20), true},
		{"21 stages", nil, stages(21), false},
	}
	for _, kind := range cardFieldKinds {
		if kind != "choice" {
			cases = append(cases, struct {
				name   string
				fields []CardField
				stages []CardStage
				ok     bool
			}{kind + " with options", []CardField{{Label: "f", Kind: kind, Options: cardEdgeOptions(1)}}, nil, false})
		}
	}
	for _, kind := range []string{"", "Text", " text", "money"} {
		cases = append(cases, struct {
			name   string
			fields []CardField
			stages []CardStage
			ok     bool
		}{"kind " + kind, []CardField{{Label: "f", Kind: kind}}, nil, false})
	}
	for _, c := range cases {
		created := cardEdgeClone(t, &CardType{TeamID: model.NewId(), Name: "n", CreatedBy: model.NewId(), Fields: c.fields, Stages: c.stages})
		err := s.CreateCardType(ctx, created)
		empty := cardEdgeType(t, s, nil)
		put, putErr := cardEdgePut(t, s, empty, func(in *CardType) { in.Fields, in.Stages = c.fields, c.stages })
		if !c.ok {
			assert.ErrorIs(t, err, ErrInvalid, c.name)
			assert.ErrorIs(t, putErr, ErrInvalid, c.name)
			cardEdgeTypeUnchanged(t, s, empty, c.name)
			continue
		}
		require.NoError(t, err, c.name)
		require.NoError(t, putErr, c.name)
		assert.Len(t, put.Fields, len(c.fields), c.name)
		assert.Len(t, put.Stages, len(c.stages), c.name)
		cardEdgeTypeUnchanged(t, s, created, c.name)
		cardEdgeTypeUnchanged(t, s, put, c.name)
	}

	// Showing a 21st field is refused; swapping one is not.
	full := cardEdgeType(t, s, nil, cardEdgeFields(20, 20)...)
	_, err := cardEdgePut(t, s, full, func(in *CardType) { in.Fields[20].Hidden = false })
	assert.ErrorIs(t, err, ErrInvalid)
	cardEdgeTypeUnchanged(t, s, full, "21st visible")
	cardEdgeMustPut(t, s, full, func(in *CardType) { in.Fields[20].Hidden, in.Fields[0].Hidden = false, true })
}

func TestCardTypeEdgeTeamCap(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	fill := func(n int) string {
		team := model.NewId()
		cardEdgeExec(t, s.db, `INSERT INTO wb_card_types (id, team_id, name, created_by, updated_by, create_at, update_at)
			SELECT substr(md5($1::text || n), 1, 26), $1, 'n' || n, $1, $1, n, n FROM generate_series(1, $2::int) n`, team, n)
		return team
	}
	add := func(team, name string) (*CardType, error) {
		ct := &CardType{TeamID: team, Name: name, CreatedBy: model.NewId()}
		return ct, s.CreateCardType(ctx, ct)
	}
	team := fill(49)
	last, err := add(team, "fifty")
	require.NoError(t, err)
	_, err = add(team, "fifty-one")
	assert.ErrorIs(t, err, ErrConflict)
	_, err = add(model.NewId(), "other team")
	assert.NoError(t, err)
	_, err = cardEdgePut(t, s, last, func(in *CardType) { in.Name = "renamed" })
	assert.NoError(t, err, "a full team can still edit")
	require.NoError(t, s.DeleteCardType(ctx, last.ID))
	_, err = add(team, "fifty")
	assert.NoError(t, err, "deleting frees a place")

	for round := range 5 {
		team := fill(48)
		errs := make([]error, 6)
		var wg sync.WaitGroup
		for i := range errs {
			wg.Go(func() { _, errs[i] = add(team, fmt.Sprintf("new%d", i)) })
		}
		mtWithin(t, 15*time.Second, wg.Wait)
		won := 0
		for _, err := range errs {
			if err == nil {
				won++
			} else {
				assert.ErrorIs(t, err, ErrConflict, "round %d", round)
			}
		}
		assert.Equal(t, 2, won, "round %d", round)
		list, err := s.ListCardTypes(ctx, team)
		require.NoError(t, err)
		assert.Len(t, list, 50)
	}
}

// ---- names and labels ----

func TestCardTypeEdgeUniqueNames(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	a := cardEdgeType(t, s, nil)
	b := &CardType{TeamID: a.TeamID, Name: "Other", CreatedBy: a.CreatedBy}
	require.NoError(t, s.CreateCardType(ctx, b))

	for _, name := range []string{"Edge", "eDGE", "  edge "} {
		assert.ErrorIs(t, s.CreateCardType(ctx, &CardType{TeamID: a.TeamID, Name: name, CreatedBy: a.CreatedBy}), ErrConflict, name)
		_, err := cardEdgePut(t, s, b, func(in *CardType) { in.Name = name; in.Stages = cardEdgeStages("x") })
		assert.ErrorIs(t, err, ErrConflict, name)
		cardEdgeTypeUnchanged(t, s, b, name)
	}
	assert.NoError(t, s.CreateCardType(ctx, &CardType{TeamID: model.NewId(), Name: "EDGE", CreatedBy: a.CreatedBy}))
	a = cardEdgeMustPut(t, s, a, func(in *CardType) { in.Name = "EDGE" })
	assert.Equal(t, "EDGE", a.Name, "a type may change the case of its own name")
	require.NoError(t, s.DeleteCardType(ctx, a.ID))
	cardEdgeMustPut(t, s, b, func(in *CardType) { in.Name = "edge" })

	// Two creates of one name at once: one wins.
	for range 5 {
		team, errs := model.NewId(), make([]error, 2)
		var wg sync.WaitGroup
		for i, name := range []string{"Same", "SAME"} {
			wg.Go(func() {
				errs[i] = s.CreateCardType(ctx, &CardType{TeamID: team, Name: name, CreatedBy: a.CreatedBy})
			})
		}
		mtWithin(t, 10*time.Second, wg.Wait)
		assert.True(t, (errs[0] == nil) != (errs[1] == nil), "%v", errs)
		assert.ErrorIs(t, errors.Join(errs...), ErrConflict)
	}
}

func TestCardTypeEdgeUniqueLabels(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	text := func(label string, hidden bool) CardField {
		return CardField{Label: label, Kind: "text", Hidden: hidden}
	}
	choice := func(label string, hidden bool, options ...string) CardField {
		f := CardField{Label: label, Kind: "choice", Hidden: hidden}
		for _, o := range options {
			f.Options = append(f.Options, CardOption{Label: o})
		}
		return f
	}
	for name, c := range map[string]struct {
		fields []CardField
		stages []CardStage
		ok     bool
	}{
		"visible same case":               {[]CardField{text("Due", false), text("DUE", false)}, nil, false},
		"visible after trim":              {[]CardField{text("Due", false), text(" due ", false)}, nil, false},
		"visible accent":                  {[]CardField{text("École", false), text("éCOLE", false)}, nil, false},
		"visible other kind":              {[]CardField{text("Due", false), {Label: "due", Kind: "date"}}, nil, false},
		"visible then hidden":             {[]CardField{text("Due", false), text("due", true)}, nil, true},
		"hidden then visible":             {[]CardField{text("Due", true), text("due", false)}, nil, true},
		"both hidden":                     {[]CardField{text("Due", true), text("due", true)}, nil, true},
		"options":                         {[]CardField{choice("c", false, "A", "a ")}, nil, false},
		"options of a hidden field":       {[]CardField{choice("c", true, "A", "a")}, nil, false},
		"options of two fields":           {[]CardField{choice("c", false, "A"), choice("d", false, "a")}, nil, true},
		"stages":                          {nil, cardEdgeStages("New", "nEW"), false},
		"field, option and stage alike":   {[]CardField{choice("Same", false, "Same")}, cardEdgeStages("Same"), true},
		"visible clash behind a hidden 1": {[]CardField{text("Due", false), text("due", true), text("DUE", false)}, nil, false},
	} {
		err := s.CreateCardType(ctx, &CardType{TeamID: model.NewId(), Name: "n", CreatedBy: model.NewId(), Fields: c.fields, Stages: c.stages})
		if c.ok {
			assert.NoError(t, err, name)
		} else {
			assert.ErrorIs(t, err, ErrInvalid, name)
		}
	}

	ct := cardEdgeType(t, s, nil, text("Due", true), text("due", false))
	_, err := cardEdgePut(t, s, ct, func(in *CardType) { in.Fields[0].Hidden = false })
	assert.ErrorIs(t, err, ErrInvalid)
	cardEdgeTypeUnchanged(t, s, ct, "unhide clash")
	ct = cardEdgeMustPut(t, s, ct, func(in *CardType) { in.Fields[0].Hidden = false; in.Fields[0].Label = "Due 2" })
	// Two labels may be swapped in one save.
	got := cardEdgeMustPut(t, s, ct, func(in *CardType) {
		in.Fields[0].Label, in.Fields[1].Label = in.Fields[1].Label, in.Fields[0].Label
	})
	assert.Equal(t, "due", got.Fields[0].Label)
	assert.Equal(t, ct.Fields[0].ID, got.Fields[0].ID)
}

// ---- ids ----

func TestCardTypeEdgeCreateIDs(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	base := func() *CardType {
		return &CardType{TeamID: model.NewId(), Name: "n", CreatedBy: model.NewId(), Stages: cardEdgeStages("a", "b"),
			Fields: []CardField{{Label: "c", Kind: "choice", Options: cardEdgeOptions(2)}, {Label: "t", Kind: "text"}}}
	}
	id := model.NewId()
	for name, change := range map[string]func(*CardType){
		"type id":        func(c *CardType) { c.ID = id },
		"field id":       func(c *CardType) { c.Fields[1].ID = id },
		"option id":      func(c *CardType) { c.Fields[0].Options[1].ID = id },
		"stage id":       func(c *CardType) { c.Stages[1].ID = id },
		"garbage id":     func(c *CardType) { c.Stages[0].ID = "x" },
		"no team":        func(c *CardType) { c.TeamID = "" },
		"bad team":       func(c *CardType) { c.TeamID = "team" },
		"no creator":     func(c *CardType) { c.CreatedBy = "" },
		"creator length": func(c *CardType) { c.CreatedBy = id + "a" },
	} {
		ct := base()
		change(ct)
		assert.ErrorIs(t, s.CreateCardType(ctx, ct), ErrInvalid, name)
	}
	assert.Zero(t, countRows(t, s, "wb_card_types"))

	ct := base()
	ct.Version, ct.UpdatedBy, ct.CreateAt = 9, "someone", 5
	require.NoError(t, s.CreateCardType(ctx, ct))
	assert.Equal(t, 1, ct.Version)
	assert.Equal(t, ct.CreatedBy, ct.UpdatedBy)
	assert.Greater(t, ct.CreateAt, int64(5))
	seen := map[string]bool{}
	for _, v := range []string{ct.ID, ct.Fields[0].ID, ct.Fields[1].ID, ct.Fields[0].Options[0].ID, ct.Fields[0].Options[1].ID, ct.Stages[0].ID, ct.Stages[1].ID} {
		assert.True(t, model.IsValidId(v))
		assert.False(t, seen[v], "ids are distinct")
		seen[v] = true
	}
}

func TestCardTypeEdgePutIDs(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	choice := func(label string) CardField {
		return CardField{Label: label, Kind: "choice", Options: cardEdgeOptions(2)}
	}
	ct := cardEdgeType(t, s, []string{"a", "b"}, choice("one"), choice("two"), CardField{Label: "old", Kind: "text", Hidden: true})
	foreign := cardEdgeType(t, s, []string{"a"}, CardField{Label: "x", Kind: "text"})
	for name, change := range map[string]func(*CardType){
		"unknown field": func(in *CardType) {
			in.Fields = append(in.Fields, CardField{ID: model.NewId(), Label: "n", Kind: "text"})
		},
		"field of another type":   func(in *CardType) { in.Fields = append(in.Fields, foreign.Fields[0]) },
		"unknown instead of old":  func(in *CardType) { in.Fields[0].ID = model.NewId() },
		"repeated field":          func(in *CardType) { f := in.Fields[2]; f.Label = "again"; in.Fields = append(in.Fields, f) },
		"repeated instead of old": func(in *CardType) { in.Fields[2] = in.Fields[1]; in.Fields[2].Label = "x" },
		"visible field left out":  func(in *CardType) { in.Fields = in.Fields[1:] },
		"hidden field left out":   func(in *CardType) { in.Fields = in.Fields[:2] },
		"all fields left out":     func(in *CardType) { in.Fields = nil },
		"old field sent as new":   func(in *CardType) { in.Fields[0].ID = "" },
		"unknown option":          func(in *CardType) { in.Fields[0].Options[0].ID = model.NewId() },
		"option of another field": func(in *CardType) { in.Fields[0].Options[0].ID = in.Fields[1].Options[0].ID },
		"options swapped": func(in *CardType) {
			in.Fields[0].Options, in.Fields[1].Options = in.Fields[1].Options, in.Fields[0].Options
		},
		"repeated option": func(in *CardType) { in.Fields[0].Options[1].ID = in.Fields[0].Options[0].ID },
		"old option in a new field": func(in *CardType) {
			in.Fields = append(in.Fields, CardField{Label: "n", Kind: "choice", Options: []CardOption{in.Fields[0].Options[0]}})
			in.Fields[0].Options = in.Fields[0].Options[1:]
		},
		"unknown stage":         func(in *CardType) { in.Stages[0].ID = model.NewId() },
		"stage of another type": func(in *CardType) { in.Stages[0].ID = foreign.Stages[0].ID },
		"repeated stage":        func(in *CardType) { in.Stages[1].ID = in.Stages[0].ID },
		"field id as stage":     func(in *CardType) { in.Stages[0].ID = in.Fields[0].ID },
		"kind changed":          func(in *CardType) { in.Fields[2].Kind = "number" },
		"no editor":             func(in *CardType) { in.UpdatedBy = "" },
		"bad editor":            func(in *CardType) { in.UpdatedBy = "me" },
	} {
		_, err := cardEdgePut(t, s, ct, change)
		assert.ErrorIs(t, err, ErrInvalid, name)
		cardEdgeTypeUnchanged(t, s, ct, name)
	}

	// New entries among kept ones, and everything that is not up to the client.
	editor := model.NewId()
	got := cardEdgeMustPut(t, s, ct, func(in *CardType) {
		in.ID, in.TeamID, in.CreatedBy, in.CreateAt, in.UpdatedBy = model.NewId(), model.NewId(), model.NewId(), 1, editor
		in.Fields = append([]CardField{{Label: "first", Kind: "link"}}, in.Fields...)
		in.Fields[1].Options = append([]CardOption{{Label: "zero"}}, in.Fields[1].Options...)
		in.Stages = append(cardEdgeStages("start"), in.Stages...)
	})
	assert.Equal(t, []string{ct.ID, ct.TeamID, ct.CreatedBy, editor}, []string{got.ID, got.TeamID, got.CreatedBy, got.UpdatedBy})
	assert.Equal(t, ct.CreateAt, got.CreateAt)
	assert.GreaterOrEqual(t, got.UpdateAt, ct.UpdateAt)
	assert.Equal(t, 2, got.Version)
	assert.Equal(t, ct.Fields[0].ID, got.Fields[1].ID)
	assert.Equal(t, ct.Fields[0].Options, got.Fields[1].Options[1:])
	assert.Equal(t, ct.Stages, got.Stages[1:])
	for _, id := range []string{got.Fields[0].ID, got.Fields[1].Options[0].ID, got.Stages[0].ID} {
		assert.True(t, model.IsValidId(id))
	}
	cardEdgeTypeUnchanged(t, s, got, "stored as returned")

	// A removed option or stage does not come back under its old id.
	option, stage := got.Fields[1].Options[0], got.Stages[0]
	got = cardEdgeMustPut(t, s, got, func(in *CardType) { in.Fields[1].Options, in.Stages = in.Fields[1].Options[1:], in.Stages[1:] })
	_, err := cardEdgePut(t, s, got, func(in *CardType) { in.Fields[1].Options = append(in.Fields[1].Options, option) })
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = cardEdgePut(t, s, got, func(in *CardType) { in.Stages = append(in.Stages, stage) })
	assert.ErrorIs(t, err, ErrInvalid)

	_, err = s.PutCardType(ctx, model.NewId(), 1, cardEdgeClone(t, ct))
	assert.ErrorIs(t, err, ErrNotFound)
}

// ---- version ----

func TestCardTypeEdgeVersion(t *testing.T) {
	s := newProjectStore(t)
	ct := cardEdgeType(t, s, []string{"a"}, cardEdgeFields(2, 0)...)
	insertCard(t, s, ct, `{}`)
	ct = cardEdgeMustPut(t, s, ct, nil)
	require.Equal(t, 2, ct.Version, "a save without a change also counts")
	rows := cardEdgeRows(t, s, ct.ID)
	for _, version := range []int{1, 3, 0, -1} {
		_, err := cardEdgePut(t, s, ct, func(in *CardType) {
			in.Version, in.Name, in.Fields[0].Hidden, in.UpdatedBy = version, "changed", true, model.NewId()
		})
		assert.ErrorIs(t, err, ErrConflict, version)
		cardEdgeTypeUnchanged(t, s, ct, fmt.Sprint("version ", version))
	}
	assert.Equal(t, rows, cardEdgeRows(t, s, ct.ID))

	for round := range 10 {
		got, errs := make([]*CardType, 3), make([]error, 3)
		var wg sync.WaitGroup
		for i := range got {
			in := cardEdgeClone(t, ct)
			in.Name = fmt.Sprintf("r%d-%d", round, i)
			wg.Go(func() { got[i], errs[i] = s.PutCardType(context.Background(), ct.ID, ct.Version, in) })
		}
		mtWithin(t, 10*time.Second, wg.Wait)
		var winner *CardType
		for i, err := range errs {
			if err != nil {
				assert.ErrorIs(t, err, ErrConflict, "round %d", round)
				continue
			}
			assert.Nil(t, winner, "round %d: only one save wins", round)
			winner = got[i]
		}
		require.NotNil(t, winner)
		assert.Equal(t, ct.Version+1, winner.Version)
		ct = winner
		cardEdgeTypeUnchanged(t, s, ct, "winner")
	}
}

// ---- changes after values exist ----

func TestCardTypeEdgeChangesWithValues(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct := cardEdgeType(t, s, []string{"New", "Busy", "Done"},
		CardField{Label: "Note", Kind: "text"}, CardField{Label: "State", Kind: "choice", Options: cardEdgeOptions(4)}, CardField{Label: "Level", Kind: "choice", Options: cardEdgeOptions(1)})
	note, state, level := ct.Fields[0], ct.Fields[1], ct.Fields[2]
	// The note holds the id of o1, which must not count as a use of o1.
	c := &Card{TypeID: ct.ID, Title: "c", CreatedBy: ct.CreatedBy, StageID: ct.Stages[1].ID,
		Values: map[string]string{note.ID: state.Options[1].ID, state.ID: state.Options[0].ID, level.ID: level.Options[0].ID}}
	_, err := s.CreateCard(ctx, c)
	require.NoError(t, err)
	rows := cardEdgeRows(t, s, ct.ID)
	same := func(msg string, want map[string]string) {
		t.Helper()
		assert.Equal(t, rows, cardEdgeRows(t, s, ct.ID), msg)
		got, err := s.GetCard(ctx, c.ID)
		require.NoError(t, err)
		assert.Equal(t, want, got.Values, msg)
	}

	ct = cardEdgeMustPut(t, s, ct, func(in *CardType) {
		in.Fields[0], in.Fields[2] = in.Fields[2], in.Fields[0]
		in.Stages[0], in.Stages[2] = in.Stages[2], in.Stages[0]
		in.Fields[1].Label, in.Fields[1].Options[0].Label, in.Stages[1].Name = "Status", "zero", "Working"
		o := in.Fields[1].Options
		o[0], o[3] = o[3], o[0]
	})
	same("rename and reorder", c.Values)

	_, err = cardEdgePut(t, s, ct, func(in *CardType) { in.Fields[1].Kind = "text"; in.Fields[1].Options = nil })
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = cardEdgePut(t, s, ct, func(in *CardType) { in.Fields[1].Options = in.Fields[1].Options[:3] })
	assert.ErrorIs(t, err, ErrConflict)
	assert.ErrorContains(t, err, `"zero"`)
	_, err = cardEdgePut(t, s, ct, func(in *CardType) { in.Stages = append(in.Stages[:1], in.Stages[2]) })
	assert.ErrorIs(t, err, ErrConflict)
	assert.ErrorContains(t, err, `"Working"`)
	_, err = cardEdgePut(t, s, ct, func(in *CardType) { in.Stages = nil })
	assert.ErrorIs(t, err, ErrConflict)
	_, err = cardEdgePut(t, s, ct, func(in *CardType) { in.Stages = cardEdgeStages("Working", "Fresh") })
	assert.ErrorIs(t, err, ErrConflict, "same name, but sent as a new stage")
	cardEdgeTypeUnchanged(t, s, ct, "refused")
	same("refused", c.Values)

	// Hide State: the value stays stored and its option stays protected.
	ct = cardEdgeMustPut(t, s, ct, func(in *CardType) { in.Fields[1].Hidden = true })
	hidden := map[string]string{note.ID: c.Values[note.ID], level.ID: c.Values[level.ID]}
	same("hidden", hidden)
	for _, hide := range []bool{true, false} {
		_, err = cardEdgePut(t, s, ct, func(in *CardType) { in.Fields[1].Hidden = hide; in.Fields[1].Options = in.Fields[1].Options[:3] })
		assert.ErrorIs(t, err, ErrConflict, "hidden=%v", hide)
		assert.ErrorContains(t, err, `"zero"`)
	}
	ct = cardEdgeMustPut(t, s, ct, func(in *CardType) {
		in.Fields[1].Options = in.Fields[1].Options[1:]
		in.Fields[1].Options[2].Label = "Zero"
	})
	same("unused option of a hidden field removed", hidden)
	ct = cardEdgeMustPut(t, s, ct, func(in *CardType) { in.Fields[1].Hidden = false })
	same("shown again", c.Values)

	// Unused ones go, among them the option whose id is only in the note.
	ct = cardEdgeMustPut(t, s, ct, func(in *CardType) {
		in.Fields[1].Options = in.Fields[1].Options[2:]
		in.Stages = in.Stages[1:2]
	})
	same("unused removed", c.Values)
	assert.Len(t, ct.Fields[1].Options, 1)

	// Once the card lets go of the option, it can be replaced.
	_, _, err = s.PatchCard(ctx, c.ID, CardPatch{Values: map[string]string{state.ID: ""}, UpdatedBy: ct.CreatedBy})
	require.NoError(t, err)
	ct = cardEdgeMustPut(t, s, ct, func(in *CardType) { in.Fields[1].Options = cardEdgeOptions(1) })
	require.NoError(t, s.DeleteCard(ctx, c.ID))
	ct = cardEdgeMustPut(t, s, ct, func(in *CardType) { in.Stages = nil })
	assert.NotNil(t, ct.Stages)
}

func TestCardTypeEdgeAddingStages(t *testing.T) {
	s := newProjectStore(t)
	ct, other := cardEdgeType(t, s, nil), cardEdgeType(t, s, nil)
	cards := []string{insertCard(t, s, ct, `{}`), insertCard(t, s, ct, `{}`)}
	foreign := insertCard(t, s, other, `{}`)
	stage := func(id string) (out string) {
		require.NoError(t, s.db.QueryRow(`SELECT stage_id FROM wb_cards WHERE id = $1`, id).Scan(&out))
		return out
	}
	ct = cardEdgeMustPut(t, s, ct, func(in *CardType) { in.Stages = cardEdgeStages("One", "Two") })
	for _, id := range cards {
		assert.Equal(t, ct.Stages[0].ID, stage(id))
	}
	assert.Empty(t, stage(foreign))
	assert.Zero(t, countRows(t, s, "wb_inbox"))

	// A new first stage on a type that has stages moves nobody.
	one := ct.Stages[0].ID
	ct = cardEdgeMustPut(t, s, ct, func(in *CardType) { in.Stages = append(cardEdgeStages("Zero"), in.Stages...) })
	for _, id := range cards {
		assert.Equal(t, one, stage(id))
	}
	// A card in one stage keeps all other stages removable.
	cardEdgeMustPut(t, s, ct, func(in *CardType) { in.Stages = in.Stages[1:2] })
	// The same change on a type without cards.
	empty := cardEdgeType(t, s, []string{"a", "b"})
	empty = cardEdgeMustPut(t, s, empty, func(in *CardType) { in.Stages = cardEdgeStages("a") })
	cardEdgeMustPut(t, s, empty, func(in *CardType) { in.Stages = nil })
}

// ---- read, delete, JSON ----

func TestCardTypeEdgeListGetDelete(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	team := model.NewId()
	for _, name := range []string{"é", "b", "_", "A", "a2", "B2"} {
		require.NoError(t, s.CreateCardType(ctx, &CardType{TeamID: team, Name: name, CreatedBy: team}))
	}
	cardEdgeType(t, s, nil)
	list, err := s.ListCardTypes(ctx, team)
	require.NoError(t, err)
	names := []string{}
	for _, ct := range list {
		names = append(names, ct.Name)
	}
	assert.Equal(t, []string{"_", "A", "a2", "b", "B2", "é"}, names)

	for _, id := range []string{"", "x", model.NewId()} {
		_, err = s.GetCardType(ctx, id)
		assert.ErrorIs(t, err, ErrNotFound, id)
		assert.ErrorIs(t, s.DeleteCardType(ctx, id), ErrNotFound, id)
	}

	used, unused := list[0], list[1]
	insertCard(t, s, used, `{}`)
	assert.ErrorIs(t, s.DeleteCardType(ctx, used.ID), ErrConflict)
	cardEdgeTypeUnchanged(t, s, used, "has a card")
	_, err = s.db.Exec(`DELETE FROM wb_card_types WHERE id = $1`, used.ID)
	feCheckCode(t, err, "23503")
	require.NoError(t, s.DeleteCardType(ctx, unused.ID), "cards of another type do not count")
	assert.Equal(t, 6, countRows(t, s, "wb_card_types"))
}

func TestCardTypeEdgeJSONHasNoNull(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	bare := &CardType{TeamID: model.NewId(), Name: "bare", CreatedBy: model.NewId()}
	require.NoError(t, s.CreateCardType(ctx, bare))
	full := &CardType{TeamID: bare.TeamID, Name: "full", CreatedBy: bare.CreatedBy, Fields: []CardField{{Label: "t", Kind: "text"}}, Stages: cardEdgeStages("s")}
	require.NoError(t, s.CreateCardType(ctx, full))
	put, err := s.PutCardType(ctx, full.ID, 1, &CardType{Name: "full", UpdatedBy: bare.CreatedBy, Fields: []CardField{{ID: full.Fields[0].ID, Label: "t", Kind: "text"}}})
	require.NoError(t, err)
	assert.NotNil(t, put.Stages)
	got, err := s.GetCardType(ctx, bare.ID)
	require.NoError(t, err)
	list, err := s.ListCardTypes(ctx, bare.TeamID)
	require.NoError(t, err)
	none, err := s.ListCardTypes(ctx, "nobody")
	require.NoError(t, err)
	for _, v := range []any{bare, full, put, got, list, none} {
		raw, err := json.Marshal(v)
		require.NoError(t, err)
		assert.NotContains(t, string(raw), "null")
	}
	raw, err := json.Marshal(got)
	require.NoError(t, err)
	assert.Contains(t, string(raw), `"fields":[],"stages":[],"version":1`)
	var stored string
	require.NoError(t, s.db.QueryRow(`SELECT string_agg(fields::text || stages::text, '') FROM wb_card_types`).Scan(&stored))
	assert.NotContains(t, stored, "null")
}
