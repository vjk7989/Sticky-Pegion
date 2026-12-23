package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- helpers ----

func cardEdgeCard(t *testing.T, s *Store, ct *CardType, values map[string]string) *Card {
	t.Helper()
	c := &Card{TypeID: ct.ID, Title: "card", CreatedBy: ct.CreatedBy, Values: values}
	_, err := s.CreateCard(context.Background(), c)
	require.NoError(t, err)
	return c
}

// cardEdgePatch patches as the card's creator.
func cardEdgePatch(s *Store, c *Card, p CardPatch) (*Card, *StageEntry, error) {
	p.UpdatedBy = c.CreatedBy
	return s.PatchCard(context.Background(), c.ID, p)
}

func cardEdgeStored(t *testing.T, s *Store, id string) map[string]string {
	t.Helper()
	var raw []byte
	require.NoError(t, s.db.QueryRow(`SELECT field_values FROM wb_cards WHERE id = $1`, id).Scan(&raw))
	out := map[string]string{}
	require.NoError(t, json.Unmarshal(raw, &out))
	return out
}

// cardEdgeFill gives ct n cards, the oldest first.
func cardEdgeFill(t *testing.T, s *Store, ct *CardType, n int) {
	t.Helper()
	stage := ""
	if len(ct.Stages) > 0 {
		stage = ct.Stages[0].ID
	}
	cardEdgeExec(t, s.db, `INSERT INTO wb_cards (id, type_id, team_id, title, stage_id, created_by, updated_by, create_at, update_at)
		SELECT substr(md5($1::text || n), 1, 26), $1, $2, 'c' || n, $3, $4, $4, n, n FROM generate_series(1, $5::int) n`, ct.ID, ct.TeamID, stage, ct.CreatedBy, n)
}

// ---- values ----

func TestCardEdgeValueKinds(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	fields := []CardField{}
	for _, kind := range cardFieldKinds {
		f := CardField{Label: kind, Kind: kind}
		if kind == "choice" {
			f.Options = cardEdgeOptions(2)
		}
		fields = append(fields, f)
	}
	fields = append(fields, CardField{Label: "choice 2", Kind: "choice", Options: cardEdgeOptions(2)})
	ct := cardEdgeType(t, s, nil, fields...)
	option, foreign := ct.Fields[3].Options[1].ID, ct.Fields[7].Options[1].ID
	id := model.NewId()
	link := "https://example.com/"
	cases := []struct {
		kind       string
		good, evil []string
	}{
		{"text", []string{"x", "yes", "a\n\n\tb", "\"\\'<b>", strings.Repeat("😀", 1000), strings.Repeat("a", 1000)},
			[]string{strings.Repeat("a", 1001), strings.Repeat("😀", 1001), " ", "\n\t", "a\x00", "a\xffb"}},
		{"number", []string{"0", "-0", "007", "42", "-1.5", "0.000001", "999999999999999", "-999999999999999.999999"},
			[]string{"1000000000000000", "0.0000001", "+1", "--1", "-", " 1", "1 ", "1\n", "1e5", "1E5", "1,5", "1.", ".5", "1.2.3", "0x10", "NaN", "Infinity", "٣", "1 000", " "}},
		{"date", []string{"2024-02-29", "2000-02-29", "2026-02-28", "2026-12-31", "0001-01-01", "9999-12-31"},
			[]string{"2026-02-30", "2026-02-29", "1900-02-29", "2026-04-31", "2026-13-01", "2026-00-10", "2026-01-00", "2026-1-1", "26-01-01", "10000-01-01", "2026/01/01", "01-02-2026", "20260101", "2026-01-01T00:00:00Z", " 2026-01-01", "2026-01-01 ", "-2026-01-01", "today"}},
		{"choice", []string{option, ct.Fields[3].Options[0].ID},
			[]string{foreign, model.NewId(), "o1", strings.ToUpper(option), option + " ", option + "," + ct.Fields[3].Options[0].ID, " "}},
		{"yesno", []string{"yes", "no"}, []string{"Yes", "NO", "true", "1", "y", "yes ", " "}},
		{"person", []string{id}, []string{id[:25], id + "a", "@bob", id[:25] + "-", " " + id[:25], id + " ", " "}},
		{"link", []string{link, "http://a", "HTTPS://Example.com/X", "http://localhost:8065/p?q=1#f", "http://[::1]:80/", "https://bücher.example/ü",
			link + strings.Repeat("a", 1000-len(link)), link + strings.Repeat("ü", 1000-len(link))},
			[]string{link + strings.Repeat("a", 1001-len(link)), "javascript:alert(1)", "JavaScript://example.com/%0aalert(1)", "data:text/html,x", "ftp://example.com", "mailto:a@example.com",
				"https://", "https:///path", "https:example.com", "https://:8065/", "https://user@/x", "//example.com", "/path", "example.com", "www.example.com/x", "#x",
				" https://example.com", "https://exa mple.com", "https://example.com/\n", "https://example.com/\x00", "https://example.com/\xff", " "}},
	}
	for i, c := range cases {
		f := ct.Fields[i]
		require.Equal(t, c.kind, f.Kind)
		card := cardEdgeCard(t, s, ct, map[string]string{f.ID: c.good[0]})
		for _, v := range c.good {
			made := cardEdgeCard(t, s, ct, map[string]string{f.ID: v})
			got, err := s.GetCard(ctx, made.ID)
			require.NoError(t, err)
			assert.Equal(t, map[string]string{f.ID: v}, got.Values, c.kind)
			got, _, err = cardEdgePatch(s, card, CardPatch{Values: map[string]string{f.ID: v}})
			require.NoError(t, err, "%s %q", c.kind, v)
			assert.Equal(t, map[string]string{f.ID: v}, got.Values, c.kind)
		}
		before, n := cardEdgeStored(t, s, card.ID), countRows(t, s, "wb_cards")
		for _, v := range c.evil {
			_, err := s.CreateCard(ctx, &Card{TypeID: ct.ID, Title: "c", CreatedBy: ct.CreatedBy, Values: map[string]string{f.ID: v}})
			assert.ErrorIs(t, err, ErrInvalid, "create %s %.60q", c.kind, v)
			_, _, err = cardEdgePatch(s, card, CardPatch{Values: map[string]string{f.ID: v}})
			assert.ErrorIs(t, err, ErrInvalid, "patch %s %.60q", c.kind, v)
		}
		assert.Equal(t, before, cardEdgeStored(t, s, card.ID), c.kind)
		assert.Equal(t, n, countRows(t, s, "wb_cards"), c.kind)
	}
	// Text is trimmed.
	c := cardEdgeCard(t, s, ct, map[string]string{ct.Fields[0].ID: " \n" + strings.Repeat("a", 1000) + "\t"})
	assert.Equal(t, strings.Repeat("a", 1000), c.Values[ct.Fields[0].ID])
}

func TestCardEdgeTitle(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct := cardEdgeType(t, s, nil)
	card := cardEdgeCard(t, s, ct, nil)
	for in, want := range map[string]string{
		"x": "x", strings.Repeat("😀", 255): strings.Repeat("😀", 255), " " + strings.Repeat("a", 255) + "\n": strings.Repeat("a", 255),
	} {
		c := &Card{TypeID: ct.ID, Title: in, CreatedBy: ct.CreatedBy}
		_, err := s.CreateCard(ctx, c)
		require.NoError(t, err)
		got, err := s.GetCard(ctx, c.ID)
		require.NoError(t, err)
		assert.Equal(t, want, got.Title)
		got, _, err = cardEdgePatch(s, card, CardPatch{Title: &in})
		require.NoError(t, err)
		assert.Equal(t, want, got.Title)
	}
	rows := cardEdgeRows(t, s, ct.ID)
	for _, in := range []string{"", " \n", strings.Repeat("a", 256), strings.Repeat("😀", 256), "a\x00", "\xff"} {
		_, err := s.CreateCard(ctx, &Card{TypeID: ct.ID, Title: in, CreatedBy: ct.CreatedBy})
		assert.ErrorIs(t, err, ErrInvalid, "%.20q", in)
		_, _, err = cardEdgePatch(s, card, CardPatch{Title: &in})
		assert.ErrorIs(t, err, ErrInvalid, "%.20q", in)
	}
	assert.Equal(t, rows, cardEdgeRows(t, s, ct.ID))
}

func TestCardEdgeTotalSize(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct := cardEdgeType(t, s, nil, cardEdgeFields(20, 0)...)
	// 4 x 4,000 bytes of emoji and one value for the rest up to 16,384.
	values := func(rest int) map[string]string {
		out := map[string]string{ct.Fields[4].ID: strings.Repeat("a", rest)}
		for _, f := range ct.Fields[:4] {
			out[f.ID] = strings.Repeat("😀", 1000)
		}
		return out
	}
	_, err := s.CreateCard(ctx, &Card{TypeID: ct.ID, Title: "c", CreatedBy: ct.CreatedBy, Values: values(385)})
	assert.ErrorIs(t, err, ErrInvalid)
	c := cardEdgeCard(t, s, ct, values(384))
	one := func(i int, v string) CardPatch { return CardPatch{Values: map[string]string{ct.Fields[i].ID: v}} }

	refused := func(msg string, p CardPatch) {
		t.Helper()
		before := cardEdgeRows(t, s, ct.ID)
		_, _, err := cardEdgePatch(s, c, p)
		assert.ErrorIs(t, err, ErrInvalid, msg)
		assert.Equal(t, before, cardEdgeRows(t, s, ct.ID), msg)
	}
	refused("one byte more", one(5, "x"))
	refused("one byte longer", one(4, strings.Repeat("a", 385)))
	_, _, err = cardEdgePatch(s, c, one(4, strings.Repeat("b", 384)))
	assert.NoError(t, err, "a replaced value is not counted twice")
	_, _, err = cardEdgePatch(s, c, CardPatch{Values: map[string]string{ct.Fields[4].ID: "", ct.Fields[5].ID: strings.Repeat("c", 384)}})
	assert.NoError(t, err, "what is cleared in the same save makes room")

	// The same limit with 16,000 bytes hidden.
	ct = cardEdgeMustPut(t, s, ct, func(in *CardType) {
		for i := range 4 {
			in.Fields[i].Hidden = true
		}
	})
	refused("hidden values count", one(6, "x"))
	got, _, err := cardEdgePatch(s, c, CardPatch{Values: map[string]string{ct.Fields[5].ID: strings.Repeat("d", 383), ct.Fields[6].ID: "x"}})
	require.NoError(t, err)
	assert.Len(t, got.Values, 2)
	assert.Len(t, cardEdgeStored(t, s, c.ID), 6)
}

// ---- create ----

func TestCardEdgeCreate(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct := cardEdgeType(t, s, []string{"New", "Done"}, CardField{Label: "t", Kind: "text"}, CardField{Label: "h", Kind: "text", Hidden: true})
	plain := cardEdgeType(t, s, nil, CardField{Label: "p", Kind: "text"})
	for name, c := range map[string]*Card{
		"no creator":            {TypeID: ct.ID},
		"bad creator":           {TypeID: ct.ID, CreatedBy: "me"},
		"unknown field":         {TypeID: ct.ID, CreatedBy: ct.CreatedBy, Values: map[string]string{model.NewId(): "x"}},
		"unknown field cleared": {TypeID: ct.ID, CreatedBy: ct.CreatedBy, Values: map[string]string{model.NewId(): ""}},
		"field by label":        {TypeID: ct.ID, CreatedBy: ct.CreatedBy, Values: map[string]string{"t": "x"}},
		"field of another type": {TypeID: ct.ID, CreatedBy: ct.CreatedBy, Values: map[string]string{plain.Fields[0].ID: "x"}},
		"hidden field":          {TypeID: ct.ID, CreatedBy: ct.CreatedBy, Values: map[string]string{ct.Fields[1].ID: "x"}},
		"one bad of two":        {TypeID: ct.ID, CreatedBy: ct.CreatedBy, Values: map[string]string{ct.Fields[0].ID: "x", ct.Fields[1].ID: "x"}},
		"unknown stage":         {TypeID: ct.ID, CreatedBy: ct.CreatedBy, StageID: model.NewId()},
		"stage by name":         {TypeID: ct.ID, CreatedBy: ct.CreatedBy, StageID: "New"},
		"stage without stages":  {TypeID: plain.ID, CreatedBy: ct.CreatedBy, StageID: ct.Stages[0].ID},
	} {
		c.Title = "c"
		entry, err := s.CreateCard(ctx, c)
		assert.ErrorIs(t, err, ErrInvalid, name)
		assert.Nil(t, entry, name)
	}
	for _, id := range []string{"", model.NewId()} {
		_, err := s.CreateCard(ctx, &Card{TypeID: id, Title: "c", CreatedBy: ct.CreatedBy})
		assert.ErrorIs(t, err, ErrNotFound)
	}
	assert.Zero(t, countRows(t, s, "wb_cards"))

	sent := model.NewId()
	c := &Card{ID: sent, TypeID: ct.ID, TeamID: model.NewId(), Title: "c", CreatedBy: ct.CreatedBy, UpdatedBy: "someone", CreateAt: 7, Values: map[string]string{ct.Fields[0].ID: ""}}
	_, err := s.CreateCard(ctx, c)
	require.NoError(t, err)
	assert.NotEqual(t, sent, c.ID)
	assert.True(t, model.IsValidId(c.ID))
	assert.Equal(t, ct.TeamID, c.TeamID)
	assert.Equal(t, ct.CreatedBy, c.UpdatedBy)
	assert.Greater(t, c.CreateAt, int64(7))
	assert.Equal(t, ct.Stages[0].ID, c.StageID)
	assert.Empty(t, cardEdgeStored(t, s, c.ID), "an empty value leaves no key")
	got, err := s.GetCard(ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, c, got)
}

func TestCardEdgeCap(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct := cardEdgeType(t, s, []string{"a"}, CardField{Label: "t", Kind: "text"})
	cardEdgeFill(t, s, ct, 1999)
	add := func(ct *CardType) error {
		_, err := s.CreateCard(ctx, &Card{TypeID: ct.ID, Title: "c", CreatedBy: ct.CreatedBy})
		return err
	}
	last := cardEdgeCard(t, s, ct, nil)
	assert.ErrorIs(t, add(ct), ErrConflict)
	assert.NoError(t, add(cardEdgeType(t, s, nil)), "another type has its own limit")
	_, _, err := cardEdgePatch(s, last, CardPatch{Values: map[string]string{ct.Fields[0].ID: "x"}})
	assert.NoError(t, err, "a full type can still edit")
	list, err := s.ListCards(ctx, ct.ID)
	require.NoError(t, err)
	assert.Len(t, list, 2000)
	require.NoError(t, s.DeleteCard(ctx, last.ID))

	// One place left, several rounds of creates at once.
	for round := range 6 {
		errs := make([]error, 5)
		var wg sync.WaitGroup
		for i := range errs {
			wg.Go(func() { errs[i] = add(ct) })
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
		assert.Equal(t, 1, won, "round %d", round)
		cardEdgeExec(t, s.db, `DELETE FROM wb_cards WHERE id = (SELECT id FROM wb_cards WHERE type_id = $1 LIMIT 1)`, ct.ID)
	}

	// The count is taken only after a running create has ended.
	var addErr error
	cardEdgeHeld(t, s, func(tx *sql.Tx) {
		cardEdgeExec(t, tx, `SELECT 1 FROM wb_card_types WHERE id = $1 FOR SHARE`, ct.ID)
		cardEdgeExec(t, tx, `INSERT INTO wb_cards (id, type_id, team_id, title, created_by, updated_by, create_at, update_at) VALUES ($1,$2,$3,'c',$4,$4,1,1)`, model.NewId(), ct.ID, ct.TeamID, ct.CreatedBy)
	}, func() { addErr = add(ct) })
	assert.ErrorIs(t, addErr, ErrConflict)
}

// ---- patch ----

func TestCardEdgePatch(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct := cardEdgeType(t, s, []string{"New", "Done"},
		CardField{Label: "a", Kind: "text"}, CardField{Label: "b", Kind: "text"}, CardField{Label: "n", Kind: "number"}, CardField{Label: "h", Kind: "text"})
	plain := cardEdgeType(t, s, nil)
	a, b, n, h := ct.Fields[0].ID, ct.Fields[1].ID, ct.Fields[2].ID, ct.Fields[3].ID
	c := cardEdgeCard(t, s, ct, map[string]string{a: "1", b: "2", n: "3", h: "4"})
	neighbor := cardEdgeCard(t, s, ct, map[string]string{a: "n"})
	ct = cardEdgeMustPut(t, s, ct, func(in *CardType) { in.Fields[3].Hidden = true })
	want, err := s.GetCard(ctx, c.ID)
	require.NoError(t, err)
	require.Equal(t, map[string]string{a: "1", b: "2", n: "3"}, want.Values)

	editor := model.NewId()
	check := func(msg string, p CardPatch, change func()) {
		t.Helper()
		cardEdgeExec(t, s.db, `UPDATE wb_cards SET update_at = 1 WHERE id = $1`, c.ID)
		p.UpdatedBy = editor
		got, _, err := s.PatchCard(ctx, c.ID, p)
		require.NoError(t, err, msg)
		change()
		assert.Greater(t, got.UpdateAt, int64(1), msg)
		want.UpdatedBy, want.UpdateAt = editor, got.UpdateAt
		assert.Equal(t, want, got, msg)
		read, err := s.GetCard(ctx, c.ID)
		require.NoError(t, err)
		assert.Equal(t, want, read, msg)
		assert.Equal(t, "4", cardEdgeStored(t, s, c.ID)[h], "%s: the hidden value stays", msg)
	}
	title := "renamed"
	check("nothing", CardPatch{}, func() {})
	check("empty map", CardPatch{Values: map[string]string{}}, func() {})
	check("title only", CardPatch{Title: &title}, func() { want.Title = title })
	check("stage only", CardPatch{StageID: &ct.Stages[1].ID}, func() { want.StageID = ct.Stages[1].ID })
	check("one value", CardPatch{Values: map[string]string{b: "two"}}, func() { want.Values[b] = "two" })
	check("cleared", CardPatch{Values: map[string]string{b: ""}}, func() { delete(want.Values, b) })
	assert.NotContains(t, cardEdgeStored(t, s, c.ID), b)
	check("cleared again", CardPatch{Values: map[string]string{b: ""}}, func() {})

	// A stored value that is no longer valid only matters when it is sent.
	cardEdgeExec(t, s.db, `UPDATE wb_cards SET field_values = field_values || jsonb_build_object($2::text, 'three') WHERE id = $1`, c.ID, n)
	want.Values[n] = "three"
	check("beside an invalid value", CardPatch{Values: map[string]string{a: "one"}}, func() { want.Values[a] = "one" })

	// Refused saves change nothing, not even their valid half.
	other, empty, blank, foreign := "other", "", " ", model.NewId()
	rows := cardEdgeRows(t, s, ct.ID)
	for name, p := range map[string]CardPatch{
		"bad value":            {Title: &other, StageID: &ct.Stages[0].ID, Values: map[string]string{a: "x", n: "bad"}},
		"invalid value resent": {Values: map[string]string{n: "three"}},
		"unknown field":        {Title: &other, Values: map[string]string{a: "x", foreign: "x"}},
		"unknown cleared":      {Values: map[string]string{foreign: ""}},
		"hidden field":         {Values: map[string]string{a: "x", h: "x"}},
		"hidden cleared":       {Values: map[string]string{h: ""}},
		"unknown stage":        {Title: &other, StageID: &foreign, Values: map[string]string{a: "x"}},
		"empty stage":          {Title: &other, StageID: &empty},
		"blank title":          {Title: &blank, StageID: &ct.Stages[0].ID, Values: map[string]string{a: "x"}},
	} {
		got, entry, err := cardEdgePatch(s, c, p)
		assert.ErrorIs(t, err, ErrInvalid, name)
		assert.Nil(t, got, name)
		assert.Nil(t, entry, name)
	}
	for _, by := range []string{"", "me"} {
		_, _, err = s.PatchCard(ctx, c.ID, CardPatch{Title: &other, UpdatedBy: by})
		assert.ErrorIs(t, err, ErrInvalid)
	}
	assert.Equal(t, rows, cardEdgeRows(t, s, ct.ID))
	assert.Equal(t, map[string]string{a: "n"}, cardEdgeStored(t, s, neighbor.ID))

	// A type without stages takes only the empty stage.
	bare := cardEdgeCard(t, s, plain, nil)
	_, entry, err := cardEdgePatch(s, bare, CardPatch{StageID: &empty})
	require.NoError(t, err)
	assert.Nil(t, entry)
	_, _, err = cardEdgePatch(s, bare, CardPatch{StageID: &ct.Stages[0].ID})
	assert.ErrorIs(t, err, ErrInvalid)
	for _, id := range []string{"", model.NewId()} {
		_, _, err = s.PatchCard(ctx, id, CardPatch{Title: &other, UpdatedBy: editor})
		assert.ErrorIs(t, err, ErrNotFound)
	}
}

func TestCardEdgeHiddenNeverReturned(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct := cardEdgeType(t, s, nil, CardField{Label: "a", Kind: "text"}, CardField{Label: "b", Kind: "date"}, CardField{Label: "c", Kind: "choice", Options: cardEdgeOptions(1)})
	values := map[string]string{ct.Fields[0].ID: "x", ct.Fields[1].ID: "2024-02-29", ct.Fields[2].ID: ct.Fields[2].Options[0].ID}
	c := cardEdgeCard(t, s, ct, values)
	reads := func(want map[string]string) {
		t.Helper()
		got, err := s.GetCard(ctx, c.ID)
		require.NoError(t, err)
		assert.Equal(t, want, got.Values)
		list, err := s.ListCards(ctx, ct.ID)
		require.NoError(t, err)
		require.Len(t, list, 1)
		assert.Equal(t, want, list[0].Values)
		patched, _, err := cardEdgePatch(s, c, CardPatch{})
		require.NoError(t, err)
		assert.Equal(t, want, patched.Values)
		assert.Equal(t, values, cardEdgeStored(t, s, c.ID))
	}
	hide := func(hidden bool) {
		ct = cardEdgeMustPut(t, s, ct, func(in *CardType) {
			for i := range in.Fields {
				in.Fields[i].Hidden = hidden
			}
		})
	}
	reads(values)
	hide(true)
	reads(map[string]string{})
	hide(false)
	reads(values)
}

// ---- stage entries ----

func TestCardEdgeStageEntryOnCreate(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct := cardEdgeType(t, s, []string{"New", "Done"}, CardField{Label: "t", Kind: "text"},
		CardField{Label: "p1", Kind: "person"}, CardField{Label: "p2", Kind: "person"}, CardField{Label: "p3", Kind: "person"})
	x, y := model.NewId(), model.NewId()
	text, p1, p2, p3 := ct.Fields[0].ID, ct.Fields[1].ID, ct.Fields[2].ID, ct.Fields[3].ID
	for name, c := range map[string]struct {
		stage  string
		values map[string]string
		want   *StageEntry
	}{
		"first stage by default": {"", map[string]string{p1: x}, &StageEntry{"New", true, []string{x}}},
		"stage given":            {ct.Stages[1].ID, map[string]string{p1: x}, &StageEntry{"Done", true, []string{x}}},
		"nobody named":           {"", nil, &StageEntry{"New", true, []string{}}},
		"empty person":           {"", map[string]string{p1: "", p2: y}, &StageEntry{"New", true, []string{y}}},
		"field order":            {"", map[string]string{p3: x, p1: y}, &StageEntry{"New", true, []string{y, x}}},
		"one person twice":       {"", map[string]string{p1: x, p2: y, p3: x}, &StageEntry{"New", true, []string{x, y}}},
		// The store cannot tell who must not be told; the handler drops the actor.
		"the actor too":   {"", map[string]string{p1: ct.CreatedBy}, &StageEntry{"New", true, []string{ct.CreatedBy}}},
		"an id in a text": {"", map[string]string{text: x}, &StageEntry{"New", true, []string{}}},
	} {
		entry, err := s.CreateCard(ctx, &Card{TypeID: ct.ID, Title: "c", CreatedBy: ct.CreatedBy, StageID: c.stage, Values: c.values})
		require.NoError(t, err, name)
		assert.Equal(t, c.want, entry, name)
	}
	bare := cardEdgeType(t, s, nil, CardField{Label: "p", Kind: "person"})
	entry, err := s.CreateCard(ctx, &Card{TypeID: bare.ID, Title: "c", CreatedBy: ct.CreatedBy, Values: map[string]string{bare.Fields[0].ID: x}})
	require.NoError(t, err)
	assert.Nil(t, entry, "a type without stages")
}

func TestCardEdgeStageEntryOnPatch(t *testing.T) {
	s := newProjectStore(t)
	person := func(label string) CardField { return CardField{Label: label, Kind: "person"} }
	ct := cardEdgeType(t, s, nil, person("p1"), person("p2"), person("p3"))
	x, y, z := model.NewId(), model.NewId(), model.NewId()
	p1, p2, p3 := ct.Fields[0].ID, ct.Fields[1].ID, ct.Fields[2].ID
	c := cardEdgeCard(t, s, ct, map[string]string{p1: x, p2: y})
	patch := func(stage string, values map[string]string) *StageEntry {
		t.Helper()
		p := CardPatch{Values: values}
		if stage != "" {
			p.StageID = &stage
		}
		_, entry, err := cardEdgePatch(s, c, p)
		require.NoError(t, err)
		return entry
	}
	assert.Nil(t, patch("", map[string]string{p1: z}), "a type without stages")
	patch("", map[string]string{p1: x})

	ct = cardEdgeMustPut(t, s, ct, func(in *CardType) { in.Stages = cardEdgeStages("New", "Done") })
	one, two := ct.Stages[0].ID, ct.Stages[1].ID
	assert.Nil(t, patch("", nil), "nothing changed")
	assert.Nil(t, patch(one, nil), "the automatic move is not caught up")
	assert.Nil(t, patch("", map[string]string{p3: z}), "a person without a stage")
	assert.Nil(t, patch(one, map[string]string{p3: ""}), "a person and the same stage")
	title := "t"
	_, entry, err := cardEdgePatch(s, c, CardPatch{Title: &title})
	require.NoError(t, err)
	assert.Nil(t, entry, "title only")

	assert.Equal(t, &StageEntry{"Done", false, []string{x, y}}, patch(two, nil))
	assert.Nil(t, patch(two, nil), "saved again")
	assert.Equal(t, &StageEntry{"New", false, []string{x, y}}, patch(one, nil), "back again")
	assert.Equal(t, &StageEntry{"Done", false, []string{z, y}}, patch(two, map[string]string{p1: z}), "the new person, not the replaced one")
	assert.Equal(t, &StageEntry{"New", false, []string{z}}, patch(one, map[string]string{p2: ""}), "a cleared person")
	assert.Equal(t, &StageEntry{"Done", false, []string{z, x}}, patch(two, map[string]string{p2: z, p3: x}), "one person in two fields")

	// Hidden fields are ignored, order and names are the current ones.
	ct = cardEdgeMustPut(t, s, ct, func(in *CardType) {
		in.Fields[0].Hidden = true
		in.Fields[1], in.Fields[2] = in.Fields[2], in.Fields[1]
		in.Stages[0].Name = "Fresh"
	})
	assert.Equal(t, &StageEntry{"Fresh", false, []string{x, z}}, patch(one, nil))
	assert.Equal(t, &StageEntry{"Done", false, []string{x}}, patch(two, map[string]string{p2: ""}), "z is only in the hidden field")
	assert.Equal(t, &StageEntry{"Fresh", false, []string{}}, patch(one, map[string]string{p3: ""}))
	cardEdgeMustPut(t, s, ct, func(in *CardType) { in.Fields[0].Hidden = false })
	assert.Equal(t, &StageEntry{"Done", false, []string{z}}, patch(two, nil), "shown again")

	// A refused move gives no entry and the card stays, so the next one does.
	bad := map[string]string{p1: "nobody"}
	_, entry, err = cardEdgePatch(s, c, CardPatch{StageID: &one, Values: bad})
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Nil(t, entry)
	assert.NotNil(t, patch(one, nil))
}

// ---- list, delete, JSON ----

func TestCardEdgeListOrder(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct, other := cardEdgeType(t, s, nil), cardEdgeType(t, s, nil)
	for id, at := range map[string]int{"b": 5, "a": 5, "c": 9, "d": 1} {
		cardEdgeExec(t, s.db, `INSERT INTO wb_cards (id, type_id, team_id, title, created_by, updated_by, create_at, update_at) VALUES ($1,$2,$3,'c',$4,$4,$5,$6)`, id, ct.ID, ct.TeamID, ct.CreatedBy, at, 100-at)
	}
	cardEdgeCard(t, s, other, nil)
	list, err := s.ListCards(ctx, ct.ID)
	require.NoError(t, err)
	ids := []string{}
	for _, c := range list {
		ids = append(ids, c.ID)
	}
	assert.Equal(t, []string{"c", "a", "b", "d"}, ids)
	for _, id := range []string{"", model.NewId()} {
		_, err = s.ListCards(ctx, id)
		assert.ErrorIs(t, err, ErrNotFound)
	}
}

func TestCardEdgeDeleteInboxRows(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct := cardEdgeType(t, s, nil)
	gone, kept := cardEdgeCard(t, s, ct, nil), cardEdgeCard(t, s, ct, nil)
	ins := func(kind, cardID string, readAt int) string {
		id := model.NewId()
		cardEdgeExec(t, s.db, `INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at, card_id, read_at) VALUES ($1,$1,$2,$1,1,$3,$4)`, id, kind, cardID, readAt)
		return id
	}
	ins("card", gone.ID, 0)
	ins("card", gone.ID, 5)
	want := []string{ins("card", kept.ID, 0), ins("doc", "", 0), ins("event", "", 5)}
	for _, id := range []string{"", "x", model.NewId()} {
		assert.ErrorIs(t, s.DeleteCard(ctx, id), ErrNotFound, "%q", id)
	}
	assert.Equal(t, 5, countRows(t, s, "wb_inbox"))
	assert.Equal(t, 2, countRows(t, s, "wb_cards"))

	require.NoError(t, s.DeleteCard(ctx, gone.ID))
	rows, err := s.db.Query(`SELECT id FROM wb_inbox`)
	require.NoError(t, err)
	defer rows.Close()
	left := []string{}
	for rows.Next() {
		var id string
		require.NoError(t, rows.Scan(&id))
		left = append(left, id)
	}
	require.NoError(t, rows.Err())
	assert.ElementsMatch(t, want, left)
	list, err := s.ListCards(ctx, ct.ID)
	require.NoError(t, err)
	assert.Equal(t, []*Card{kept}, list)
}

func TestCardEdgeJSONHasNoNull(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct := cardEdgeType(t, s, nil, CardField{Label: "t", Kind: "text"})
	none, err := s.ListCards(ctx, ct.ID)
	require.NoError(t, err)
	raw, err := json.Marshal(none)
	require.NoError(t, err)
	assert.Equal(t, "[]", string(raw))

	c := cardEdgeCard(t, s, ct, nil)
	got, err := s.GetCard(ctx, c.ID)
	require.NoError(t, err)
	list, err := s.ListCards(ctx, ct.ID)
	require.NoError(t, err)
	patched, _, err := cardEdgePatch(s, c, CardPatch{Values: map[string]string{ct.Fields[0].ID: ""}})
	require.NoError(t, err)
	for _, v := range []any{c, got, list, patched} {
		raw, err := json.Marshal(v)
		require.NoError(t, err)
		assert.Contains(t, string(raw), `"values":{}`)
		assert.NotContains(t, string(raw), "null")
	}
	var stored string
	require.NoError(t, s.db.QueryRow(`SELECT field_values::text FROM wb_cards`).Scan(&stored))
	assert.Equal(t, "{}", stored)
}

// ---- concurrency ----

// The type row is what keeps a save and a type change apart. Each case holds
// one side open and checks that the other waits and then sees the result.
func TestCardEdgeWaitsForTypeLock(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct := cardEdgeType(t, s, []string{"a", "b"}, CardField{Label: "c", Kind: "choice", Options: cardEdgeOptions(2)}, CardField{Label: "t", Kind: "text"})
	c := cardEdgeCard(t, s, ct, nil)
	field, option, stage := ct.Fields[0].ID, ct.Fields[0].Options[1].ID, ct.Stages[1].ID
	setType := func(tx *sql.Tx, change func(*CardType)) {
		in := cardEdgeClone(t, ct)
		change(in)
		fields, err := json.Marshal(in.Fields)
		require.NoError(t, err)
		stages, err := json.Marshal(in.Stages)
		require.NoError(t, err)
		cardEdgeExec(t, tx, `UPDATE wb_card_types SET fields = $2, stages = $3 WHERE id = $1`, ct.ID, fields, stages)
	}
	noOption := func(in *CardType) { in.Fields[0].Options = in.Fields[0].Options[:1] }
	noStage := func(in *CardType) { in.Stages = in.Stages[:1] }
	hide := func(in *CardType) { in.Fields[1].Hidden = true }
	text := map[string]string{ct.Fields[1].ID: "x"}

	var err error
	patch := func(p CardPatch) func() { return func() { _, _, err = cardEdgePatch(s, c, p) } }
	create := func(n Card) func() {
		n.TypeID, n.Title, n.CreatedBy = ct.ID, "new", ct.CreatedBy
		return func() { _, err = s.CreateCard(ctx, &n) }
	}
	for name, x := range map[string]struct {
		change func(*CardType)
		call   func()
	}{
		"patch, option removed":  {noOption, patch(CardPatch{Values: map[string]string{field: option}})},
		"patch, stage removed":   {noStage, patch(CardPatch{StageID: &stage})},
		"patch, field hidden":    {hide, patch(CardPatch{Values: text})},
		"create, option removed": {noOption, create(Card{Values: map[string]string{field: option}})},
		"create, stage removed":  {noStage, create(Card{StageID: stage})},
		"create, field hidden":   {hide, create(Card{Values: text})},
	} {
		cardEdgeHeld(t, s, func(tx *sql.Tx) { setType(tx, x.change) }, x.call)
		assert.ErrorIs(t, err, ErrInvalid, name)
		tx, txErr := s.db.Begin()
		require.NoError(t, txErr)
		setType(tx, func(*CardType) {})
		require.NoError(t, tx.Commit())
	}
	assert.Equal(t, 1, countRows(t, s, "wb_cards"))

	// The other way round: a card save is open while the type changes.
	save := func(set string, arg string) func(*sql.Tx) {
		return func(tx *sql.Tx) {
			cardEdgeExec(t, tx, `SELECT 1 FROM wb_card_types WHERE id = $1 FOR SHARE`, ct.ID)
			cardEdgeExec(t, tx, `UPDATE wb_cards SET `+set+` WHERE id = $1`, c.ID, arg)
		}
	}
	for name, x := range map[string]struct {
		save   func(*sql.Tx)
		change func(*CardType)
	}{
		"option": {save(`field_values = jsonb_build_object('`+field+`', $2::text)`, option), noOption},
		"stage":  {save(`stage_id = $2`, stage), noStage},
	} {
		in := cardEdgeClone(t, ct)
		x.change(in)
		cardEdgeHeld(t, s, x.save, func() { _, err = s.PutCardType(ctx, ct.ID, ct.Version, in) })
		assert.ErrorIs(t, err, ErrConflict, name)
		cardEdgeTypeUnchanged(t, s, ct, name)
	}

	// A new card is open while its type is deleted.
	empty := cardEdgeType(t, s, nil)
	cardEdgeHeld(t, s, func(tx *sql.Tx) {
		cardEdgeExec(t, tx, `SELECT 1 FROM wb_card_types WHERE id = $1 FOR SHARE`, empty.ID)
		cardEdgeExec(t, tx, `INSERT INTO wb_cards (id, type_id, team_id, title, created_by, updated_by, create_at, update_at) VALUES ($1,$2,$2,'c',$2,$2,1,1)`, model.NewId(), empty.ID)
	}, func() { err = s.DeleteCardType(ctx, empty.ID) })
	assert.ErrorIs(t, err, ErrConflict)
	// And the type goes first.
	empty = cardEdgeType(t, s, nil)
	cardEdgeHeld(t, s, func(tx *sql.Tx) { cardEdgeExec(t, tx, `DELETE FROM wb_card_types WHERE id = $1`, empty.ID) },
		func() { _, err = s.CreateCard(ctx, &Card{TypeID: empty.ID, Title: "c", CreatedBy: ct.CreatedBy}) })
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestCardEdgePatchesKeepEachOther(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct := cardEdgeType(t, s, []string{"a", "b"}, cardEdgeFields(6, 0)...)
	c := cardEdgeCard(t, s, ct, nil)

	// A patch waits for an open one on the same card and builds on its result.
	var err error
	cardEdgeHeld(t, s, func(tx *sql.Tx) {
		cardEdgeExec(t, tx, `UPDATE wb_cards SET title = 'first', stage_id = $2, field_values = jsonb_build_object($3::text, 'first') WHERE id = $1`, c.ID, ct.Stages[1].ID, ct.Fields[0].ID)
	}, func() {
		var entry *StageEntry
		_, entry, err = cardEdgePatch(s, c, CardPatch{StageID: &ct.Stages[1].ID, Values: map[string]string{ct.Fields[1].ID: "second"}})
		assert.Nil(t, entry, "the card was already in that stage")
	})
	require.NoError(t, err)
	got, err := s.GetCard(ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, "first", got.Title)
	assert.Equal(t, map[string]string{ct.Fields[0].ID: "first", ct.Fields[1].ID: "second"}, got.Values)

	// Saving one card does not hold up another card of the type.
	other := cardEdgeCard(t, s, ct, nil)
	tx, err := s.db.Begin()
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	cardEdgeExec(t, tx, `SELECT 1 FROM wb_card_types WHERE id = $1 FOR SHARE`, ct.ID)
	cardEdgeExec(t, tx, `SELECT 1 FROM wb_cards WHERE id = $1 FOR UPDATE`, c.ID)
	mtWithin(t, 10*time.Second, func() {
		_, _, err = cardEdgePatch(s, other, CardPatch{Values: map[string]string{ct.Fields[0].ID: "x"}})
	})
	require.NoError(t, err)
	require.NoError(t, tx.Rollback())

	for round := range 15 {
		want, errs := map[string]string{}, make([]error, len(ct.Fields))
		var wg sync.WaitGroup
		for i, f := range ct.Fields {
			want[f.ID] = fmt.Sprintf("%d-%d", round, i)
		}
		// Only now, because the goroutines read want.
		for i, f := range ct.Fields {
			wg.Go(func() { _, _, errs[i] = cardEdgePatch(s, c, CardPatch{Values: map[string]string{f.ID: want[f.ID]}}) })
		}
		mtWithin(t, 10*time.Second, wg.Wait)
		for _, err := range errs {
			require.NoError(t, err, "round %d", round)
		}
		assert.Equal(t, want, cardEdgeStored(t, s, c.ID), "round %d", round)
	}
}

// Every pair of calls races for real; ErrRetry would mean a deadlock.
func TestCardEdgeRaces(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	race := func(calls ...func()) {
		t.Helper()
		start := make(chan struct{})
		var wg sync.WaitGroup
		for _, call := range calls {
			wg.Go(func() { <-start; call() })
		}
		close(start)
		mtWithin(t, 10*time.Second, wg.Wait)
	}
	for round := range 15 {
		msg := fmt.Sprint("round ", round)
		ct := cardEdgeType(t, s, []string{"a", "b"}, CardField{Label: "c", Kind: "choice", Options: cardEdgeOptions(2)})
		c := cardEdgeCard(t, s, ct, nil)
		field, option, stage := ct.Fields[0].ID, ct.Fields[0].Options[1].ID, ct.Stages[1].ID

		// Dropping the stage and the option against a patch and a create.
		in := cardEdgeClone(t, ct)
		in.Fields[0].Options, in.Stages = in.Fields[0].Options[:1], in.Stages[:1]
		var putErr, patchErr, createErr error
		race(func() { _, putErr = s.PutCardType(ctx, ct.ID, 1, in) },
			func() { _, _, patchErr = cardEdgePatch(s, c, CardPatch{StageID: &stage}) },
			func() {
				_, createErr = s.CreateCard(ctx, &Card{TypeID: ct.ID, Title: "c", CreatedBy: ct.CreatedBy, Values: map[string]string{field: option}})
			})
		if putErr == nil {
			assert.ErrorIs(t, patchErr, ErrInvalid, msg)
			assert.ErrorIs(t, createErr, ErrInvalid, msg)
		} else {
			assert.ErrorIs(t, putErr, ErrConflict, msg)
			assert.True(t, patchErr == nil || createErr == nil, msg)
		}
		for _, err := range []error{patchErr, createErr} {
			assert.True(t, err == nil || assert.ErrorIs(t, err, ErrInvalid, msg))
		}

		// Adding stages against a create, a patch and a delete: no card is
		// left without a stage.
		bare := cardEdgeType(t, s, nil, CardField{Label: "t", Kind: "text"})
		cards := []*Card{cardEdgeCard(t, s, bare, nil), cardEdgeCard(t, s, bare, nil), cardEdgeCard(t, s, bare, nil)}
		staged := cardEdgeClone(t, bare)
		staged.Stages = cardEdgeStages("first")
		errs := make([]error, 5)
		race(func() { _, errs[0] = s.PutCardType(ctx, bare.ID, 1, staged) },
			func() { _, errs[1] = s.CreateCard(ctx, &Card{TypeID: bare.ID, Title: "c", CreatedBy: bare.CreatedBy}) },
			func() {
				_, _, errs[2] = cardEdgePatch(s, cards[0], CardPatch{Values: map[string]string{bare.Fields[0].ID: "x"}})
			},
			func() {
				_, _, errs[3] = cardEdgePatch(s, cards[1], CardPatch{Values: map[string]string{bare.Fields[0].ID: "x"}})
			},
			func() { errs[4] = s.DeleteCard(ctx, cards[2].ID) })
		for i, err := range errs {
			assert.NoError(t, err, "%s call %d", msg, i)
		}
		bare, err := s.GetCardType(ctx, bare.ID)
		require.NoError(t, err)
		list, err := s.ListCards(ctx, bare.ID)
		require.NoError(t, err)
		assert.Len(t, list, 3, msg)
		for _, c := range list {
			assert.Equal(t, bare.Stages[0].ID, c.StageID, msg)
		}

		// A first card against deleting its type.
		empty := cardEdgeType(t, s, nil)
		var delErr error
		race(func() {
			_, createErr = s.CreateCard(ctx, &Card{TypeID: empty.ID, Title: "c", CreatedBy: empty.CreatedBy})
		},
			func() { delErr = s.DeleteCardType(ctx, empty.ID) })
		if createErr == nil {
			assert.ErrorIs(t, delErr, ErrConflict, msg)
		} else {
			assert.ErrorIs(t, createErr, ErrNotFound, msg)
			assert.NoError(t, delErr, msg)
		}

		// Two deletes and a patch of one card.
		dels := make([]error, 2)
		race(func() { dels[0] = s.DeleteCard(ctx, c.ID) }, func() { dels[1] = s.DeleteCard(ctx, c.ID) },
			func() { _, _, patchErr = cardEdgePatch(s, c, CardPatch{}) })
		assert.True(t, (dels[0] == nil) != (dels[1] == nil), "%s: %v", msg, dels)
		for _, err := range append(dels, patchErr) {
			assert.True(t, err == nil || assert.ErrorIs(t, err, ErrNotFound, msg))
		}
	}
}
