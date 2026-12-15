package store

import (
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func searchTitles(t *testing.T, e *issueEnv, q string) []string {
	t.Helper()
	got, err := e.s.SearchIssues(e.ctx, e.team, q, 0, 0)
	require.NoError(t, err)
	out := []string{}
	for _, i := range got {
		out = append(out, i.Title)
	}
	return out
}

func newDesc(t *testing.T, e *issueEnv, title, desc string) *Issue {
	t.Helper()
	i := &Issue{ProjectID: e.p.ID, Title: title, Description: desc, StatusID: e.sts[0].ID, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, i))
	return i
}

func TestSearchTitleDescriptionCase(t *testing.T) {
	e := newIssueEnv(t, "SRC")
	newDesc(t, e, "Fix Login", "")
	newDesc(t, e, "other", "the LOGIN page crashes")
	newDesc(t, e, "unrelated", "nothing")
	assert.ElementsMatch(t, []string{"Fix Login", "other"}, searchTitles(t, e, "login"))
	assert.ElementsMatch(t, []string{"Fix Login", "other"}, searchTitles(t, e, "  LoGiN "))
	assert.Empty(t, searchTitles(t, e, "zzz"))
}

func TestSearchLiteralWildcards(t *testing.T) {
	e := newIssueEnv(t, "SRW")
	newDesc(t, e, "100% done", "")
	newDesc(t, e, "snake_case", "")
	newDesc(t, e, "back\\slash", "")
	newDesc(t, e, "plain text", "")
	assert.Equal(t, []string{"100% done"}, searchTitles(t, e, "%"))
	assert.Equal(t, []string{"snake_case"}, searchTitles(t, e, "_"))
	assert.Equal(t, []string{"back\\slash"}, searchTitles(t, e, "\\"))
	assert.Equal(t, []string{"snake_case"}, searchTitles(t, e, "ke_ca"))
	assert.Empty(t, searchTitles(t, e, "p%t"))
	assert.Empty(t, searchTitles(t, e, "pl_in"))
}

func TestSearchInjectionAndUnicode(t *testing.T) {
	e := newIssueEnv(t, "SRI")
	newDesc(t, e, "Zażółć gęślą jaźń", "日本語のテキスト")
	newDesc(t, e, "x'; DROP TABLE wb_issues; --", "")
	assert.Equal(t, []string{"x'; DROP TABLE wb_issues; --"}, searchTitles(t, e, "'; DROP TABLE wb_issues; --"))
	assert.Equal(t, 2, countRows(t, e.s, "wb_issues"))
	assert.Equal(t, []string{"Zażółć gęślą jaźń"}, searchTitles(t, e, "GĘŚLĄ"))
	assert.Equal(t, []string{"Zażółć gęślą jaźń"}, searchTitles(t, e, "テキスト"))
}

func TestSearchKeyRanksFirst(t *testing.T) {
	e := newIssueEnv(t, "KEY")
	first := newDesc(t, e, "first", "")
	newDesc(t, e, "mentions KEY-1 in title", "")
	newDesc(t, e, "newer", "see key-1")
	_, err := e.s.db.Exec(`UPDATE wb_issues SET update_at = 1 WHERE id = $1`, first.ID)
	require.NoError(t, err)
	for _, q := range []string{"KEY-1", "key-1", "Key-1"} {
		got, err := e.s.SearchIssues(e.ctx, e.team, q, 0, 0)
		require.NoError(t, err)
		require.Len(t, got, 3, q)
		assert.Equal(t, first.ID, got[0].ID, q)
	}
	// a key with no text hits matches only the issue itself
	assert.Equal(t, []string{"first"}, searchTitles(t, e, "KEY-1")[:1])
	assert.Empty(t, searchTitles(t, e, "KEY-9"))
	assert.Empty(t, searchTitles(t, e, "KEY-99999999999999999999")) // out of range: plain text only
}

func TestSearchScope(t *testing.T) {
	e := newIssueEnv(t, "SCP")
	mine := newDesc(t, e, "needle mine", "")

	other := newIssueEnv(t, "SCQ") // separate store and team
	newDesc(t, other, "needle theirs", "")
	assert.Equal(t, []string{"needle theirs"}, searchTitles(t, other, "needle"))
	assert.Empty(t, searchTitles(t, other, "SCP-1"))

	// other team in the same store
	p2 := newProject(model.NewId(), "SCR")
	require.NoError(t, e.s.CreateProject(e.ctx, p2))
	st2 := e.statuses(t, p2)
	foreign := &Issue{ProjectID: p2.ID, Title: "needle foreign", StatusID: st2[0].ID, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, foreign))
	assert.Equal(t, []string{"needle mine"}, searchTitles(t, e, "needle"))
	assert.Empty(t, searchTitles(t, e, "SCR-1"))

	// deleted issue and deleted project are excluded
	gone := newDesc(t, e, "needle gone", "")
	require.NoError(t, e.s.DeleteIssue(e.ctx, gone.ID))
	assert.Empty(t, searchTitles(t, e, "SCP-2"))
	p3 := e.project(t, "SCS")
	st3 := e.statuses(t, p3)
	in3 := &Issue{ProjectID: p3.ID, Title: "needle in dead project", StatusID: st3[0].ID, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, in3))
	assert.Len(t, searchTitles(t, e, "needle"), 2)
	require.NoError(t, e.s.DeleteProject(e.ctx, p3.ID))
	assert.Equal(t, []string{"needle mine"}, searchTitles(t, e, "needle"))
	assert.Empty(t, searchTitles(t, e, "SCS-1"))
	_ = mine
}

func TestSearchPaging(t *testing.T) {
	e := newIssueEnv(t, "PGE")
	for i := 0; i < 5; i++ {
		newDesc(t, e, "hit", "")
	}
	got := func(page, per int) []*Issue {
		r, err := e.s.SearchIssues(e.ctx, e.team, "hit", page, per)
		require.NoError(t, err)
		return r
	}
	assert.Len(t, got(0, 2), 2)
	assert.Len(t, got(2, 2), 1)
	assert.Empty(t, got(3, 2))
	assert.Len(t, got(-1, 3), 3)
	assert.Len(t, got(0, 0), 5)
	assert.Len(t, got(0, 100000), 5)
	assert.Len(t, got(0, -5), 5)
	r := got(1<<62, 200)
	assert.NotNil(t, r)
	assert.Empty(t, r)
	seen := map[string]bool{}
	for p := 0; p < 3; p++ {
		for _, i := range got(p, 2) {
			assert.False(t, seen[i.ID])
			seen[i.ID] = true
		}
	}
	assert.Len(t, seen, 5)
}

func TestSearchValidation(t *testing.T) {
	e := newIssueEnv(t, "SVD")
	for name, q := range map[string]string{
		"empty": "", "blank": " \t\n", "long": strings.Repeat("a", 257), "nul": "a\x00b", "utf8": "a\xffb",
	} {
		_, err := e.s.SearchIssues(e.ctx, e.team, q, 0, 0)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	_, err := e.s.SearchIssues(e.ctx, "bad", "x", 0, 0)
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.SearchIssues(e.ctx, e.team, strings.Repeat("é", 256), 0, 0)
	assert.NoError(t, err)
	_, err = e.s.SearchIssues(e.ctx, e.team, strings.Repeat("é", 257), 0, 0)
	assert.ErrorIs(t, err, ErrInvalid)
}

func TestSearchCarriesMeta(t *testing.T) {
	f := newMetaFx(t, "SMT")
	i := f.newIssue(f.m.ID, f.c.ID, ids(f.ls[:2]))
	i.Title = "metaful"
	require.NoError(t, f.s.CreateIssue(f.ctx, i))
	got, err := f.s.SearchIssues(f.ctx, f.team, "metaful", 0, 0)
	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, f.m.ID, got[0].MilestoneID)
	assert.Equal(t, f.c.ID, got[0].ComponentID)
	assert.Equal(t, ids(f.ls[:2]), got[0].LabelIDs)
}
