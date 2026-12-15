package store

import (
	"strings"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func (e *docEnv) docBody(t *testing.T, title, body string) *Doc {
	t.Helper()
	d := &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, Title: title, CreatedBy: e.user}, Content: pm(body)}
	require.NoError(t, e.s.CreateDoc(e.ctx, d))
	time.Sleep(2 * time.Millisecond)
	return d
}

func docTitles(t *testing.T, e *docEnv, q string) []string {
	t.Helper()
	got, err := e.s.SearchDocs(e.ctx, e.team, q, 0, 0)
	require.NoError(t, err)
	out := []string{}
	for _, d := range got {
		out = append(out, d.Title)
	}
	return out
}

func TestSearchDocsMatchAndOrder(t *testing.T) {
	e := newDocEnv(t)
	e.docBody(t, "plain", "the needle is here")
	e.docBody(t, "Needle title", "nothing")
	e.docBody(t, "other", "nothing at all")
	e.docBody(t, "another needle", "x") // newest title match
	assert.Equal(t, []string{"another needle", "Needle title", "plain"}, docTitles(t, e, "NEEDLE"))
	assert.Equal(t, []string{"plain"}, docTitles(t, e, "is here"))
	assert.Empty(t, docTitles(t, e, "zzz"))
	assert.Equal(t, []string{"another needle", "Needle title", "plain"}, docTitles(t, e, "  needle "))
}

func TestSearchDocsLiteralWildcards(t *testing.T) {
	e := newDocEnv(t)
	e.docBody(t, "100% done", "x")
	e.docBody(t, "snake_case", "x")
	e.docBody(t, "back\\slash", "x")
	e.docBody(t, "plain text", "y")
	assert.Equal(t, []string{"100% done"}, docTitles(t, e, "%"))
	assert.Equal(t, []string{"snake_case"}, docTitles(t, e, "_"))
	assert.Equal(t, []string{"back\\slash"}, docTitles(t, e, "\\"))
	assert.Empty(t, docTitles(t, e, "p%t"))
	assert.Empty(t, docTitles(t, e, "pl_in"))
	assert.Equal(t, []string{"x'; DROP TABLE wb_docs; --"}, func() []string {
		e.docBody(t, "x'; DROP TABLE wb_docs; --", "y")
		return docTitles(t, e, "'; DROP TABLE wb_docs; --")
	}())
	assert.Equal(t, 5, countRows(t, e.s, "wb_docs"))
}

func TestSearchDocsScope(t *testing.T) {
	e := newDocEnv(t)
	mine := e.docBody(t, "needle mine", "x")
	gone := e.docBody(t, "needle gone", "x")
	_, err := e.s.DeleteDoc(e.ctx, gone.ID)
	require.NoError(t, err)
	other := newDocEnv(t)
	other.docBody(t, "needle theirs", "x")
	assert.Equal(t, []string{"needle theirs"}, docTitles(t, other, "needle"))

	// a second team in the same store
	team2 := model.NewId()
	ts2 := &Teamspace{TeamID: team2, Name: "T2", CreatedBy: e.user}
	require.NoError(t, e.s.CreateTeamspace(e.ctx, ts2))
	require.NoError(t, e.s.CreateDoc(e.ctx, &Doc{DocMeta: DocMeta{TeamspaceID: ts2.ID, Title: "needle foreign", CreatedBy: e.user}}))
	assert.Equal(t, []string{"needle mine"}, docTitles(t, e, "needle"))

	// docs in a deleted teamspace are excluded (force the state: normally impossible)
	_, err = e.s.db.Exec(`UPDATE wb_teamspaces SET delete_at = 1 WHERE id = $1`, e.ts.ID)
	require.NoError(t, err)
	assert.Empty(t, docTitles(t, e, "needle"))
	_ = mine
}

func TestSearchDocsResultHasNoContent(t *testing.T) {
	e := newDocEnv(t)
	e.docBody(t, "needle", "body")
	got, err := e.s.SearchDocs(e.ctx, e.team, "needle", 0, 0)
	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, e.ts.ID, got[0].TeamspaceID)
	assert.Equal(t, int64(1), got[0].Version)
}

func TestSearchDocsPaging(t *testing.T) {
	e := newDocEnv(t)
	for i := 0; i < 5; i++ {
		e.docBody(t, "hit", "x")
	}
	n := func(page, per int) int {
		r, err := e.s.SearchDocs(e.ctx, e.team, "hit", page, per)
		require.NoError(t, err)
		return len(r)
	}
	assert.Equal(t, 2, n(0, 2))
	assert.Equal(t, 1, n(2, 2))
	assert.Equal(t, 0, n(3, 2))
	assert.Equal(t, 3, n(-1, 3))
	assert.Equal(t, 5, n(0, 0))
	assert.Equal(t, 5, n(0, 100000))
	assert.Equal(t, 5, n(0, -5))
	r, err := e.s.SearchDocs(e.ctx, e.team, "hit", 1<<62, 200)
	require.NoError(t, err)
	assert.NotNil(t, r)
	assert.Empty(t, r)
	seen := map[string]bool{}
	for p := 0; p < 3; p++ {
		r, _ := e.s.SearchDocs(e.ctx, e.team, "hit", p, 2)
		for _, d := range r {
			assert.False(t, seen[d.ID])
			seen[d.ID] = true
		}
	}
	assert.Len(t, seen, 5)
}

func TestSearchDocsValidation(t *testing.T) {
	e := newDocEnv(t)
	for name, q := range map[string]string{"empty": "", "blank": " \t", "long": strings.Repeat("a", 257), "nul": "a\x00", "utf8": "a\xff"} {
		_, err := e.s.SearchDocs(e.ctx, e.team, q, 0, 0)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	_, err := e.s.SearchDocs(e.ctx, "bad", "x", 0, 0)
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.SearchDocs(e.ctx, e.team, strings.Repeat("é", 256), 0, 0)
	assert.NoError(t, err)
	e.docBody(t, "Zażółć", "日本語")
	assert.Equal(t, []string{"Zażółć"}, docTitles(t, e, "ŻÓŁĆ"))
	assert.Equal(t, []string{"Zażółć"}, docTitles(t, e, "日本"))
}
