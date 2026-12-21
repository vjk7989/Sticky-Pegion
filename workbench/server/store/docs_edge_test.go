package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"math"
	"sort"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/lib/pq"
	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- helpers (dc prefix) ----

func dcI64(v int64) *int64            { return &v }
func dcF64(v float64) *float64        { return &v }
func dcBool(v bool) *bool             { return &v }
func dcRaw(s string) *json.RawMessage { r := json.RawMessage(s); return &r }

// dcDocIn creates a doc in teamspace ts under parent.
func dcDocIn(t *testing.T, e *docEnv, ts *Teamspace, title, parent string, content json.RawMessage) *Doc {
	t.Helper()
	d := &Doc{DocMeta: DocMeta{TeamspaceID: ts.ID, ParentID: parent, Title: title, CreatedBy: e.user}, Content: content}
	require.NoError(t, e.s.CreateDoc(e.ctx, d))
	return d
}

// dcChain creates a chain of n docs (depth 1..n) and returns them root first.
func dcChain(t *testing.T, e *docEnv, prefix string, n int) []*Doc {
	t.Helper()
	out := make([]*Doc, 0, n)
	parent := ""
	for i := 1; i <= n; i++ {
		d := e.doc(t, fmt.Sprintf("%s%d", prefix, i), parent)
		out = append(out, d)
		parent = d.ID
	}
	return out
}

func dcLinks(t *testing.T, e *docEnv, source string) []string {
	t.Helper()
	rows, err := e.s.db.Query(`SELECT target_doc_id FROM wb_doc_links WHERE source_doc_id = $1 ORDER BY target_doc_id`, source)
	require.NoError(t, err)
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var id string
		require.NoError(t, rows.Scan(&id))
		out = append(out, id)
	}
	require.NoError(t, rows.Err())
	return out
}

func dcCount(t *testing.T, e *docEnv, q string, args ...any) int {
	t.Helper()
	var n int
	require.NoError(t, e.s.db.QueryRow(q, args...).Scan(&n))
	return n
}

func dcVersion(t *testing.T, e *docEnv, id string) int64 {
	t.Helper()
	var v int64
	require.NoError(t, e.s.db.QueryRow(`SELECT version FROM wb_docs WHERE id=$1`, id).Scan(&v))
	return v
}

func dcUpdateAt(t *testing.T, e *docEnv, id string) int64 {
	t.Helper()
	var v int64
	require.NoError(t, e.s.db.QueryRow(`SELECT update_at FROM wb_docs WHERE id=$1`, id).Scan(&v))
	return v
}

// dcSave patches content as actor with the doc's current version as base.
func dcSave(t *testing.T, e *docEnv, id, actor, text string) *Doc {
	t.Helper()
	c := pm(text)
	d, _, _, err := e.s.PatchDoc(e.ctx, id, actor, DocPatch{Content: &c, BaseVersion: dcI64(dcVersion(t, e, id))})
	require.NoError(t, err)
	return d
}

func dcOrphans(t *testing.T, e *docEnv) int {
	t.Helper()
	return dcCount(t, e, `SELECT count(*) FROM wb_docs c JOIN wb_docs p ON p.id = c.parent_id WHERE c.delete_at = 0 AND p.delete_at <> 0`)
}

// dcWaitBlocked waits until some backend is blocked by pid.
func dcWaitBlocked(t *testing.T, e *docEnv, pid int) {
	t.Helper()
	deadline := time.Now().Add(budget(5 * time.Second))
	for time.Now().Before(deadline) {
		var n int
		require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`, pid).Scan(&n))
		if n > 0 {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("store call never blocked on the raw transaction")
}

// dcDeadlock runs first in a raw tx, runs op until it blocks on that lock,
// then runs second to close a cycle. Postgres aborts one side.
func dcDeadlock(t *testing.T, e *docEnv, first, second string, op func() error) {
	t.Helper()
	tx, err := e.s.db.BeginTx(e.ctx, nil)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	var pid int
	require.NoError(t, tx.QueryRow(`SELECT pg_backend_pid()`).Scan(&pid))
	_, err = tx.Exec(first)
	require.NoError(t, err)
	done := make(chan error, 1)
	go func() { done <- op() }()
	dcWaitBlocked(t, e, pid)
	_, rawErr := tx.Exec(second)
	_ = tx.Rollback()
	var opErr error
	select {
	case opErr = <-done:
	case <-time.After(budget(15 * time.Second)):
		t.Fatal("store call never returned")
	}
	if opErr != nil {
		assert.ErrorIs(t, opErr, ErrRetry, "deadlock victim must surface as ErrRetry: %v", opErr)
		assert.NoError(t, rawErr)
		return
	}
	var pqErr *pq.Error
	require.True(t, errors.As(rawErr, &pqErr), "one side must lose the deadlock: raw=%v", rawErr)
	assert.Equal(t, pq.ErrorCode("40P01"), pqErr.Code)
	t.Log("raw tx was the deadlock victim; ErrRetry wrap not exercised this run")
}

// ---- teamspaces ----

func TestDcTeamspaceNameBoundaries(t *testing.T) {
	e := newDocEnv(t)
	mk := func(name, desc string) (*Teamspace, error) {
		ts := &Teamspace{TeamID: e.team, Name: name, Description: desc, CreatedBy: e.user}
		return ts, e.s.CreateTeamspace(e.ctx, ts)
	}
	// 128 runes after trim ok, even with surrounding whitespace
	ts, err := mk("  "+strings.Repeat("ß", 128)+"\t", "")
	require.NoError(t, err)
	assert.Equal(t, strings.Repeat("ß", 128), ts.Name)
	_, err = mk(strings.Repeat("ß", 129), "")
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = mk("", "")
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = mk("\t\n ", "")
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = mk("a", strings.Repeat("ß", 1024))
	require.NoError(t, err)
	_, err = mk("b", strings.Repeat("ß", 1025))
	assert.ErrorIs(t, err, ErrInvalid)
	// patch boundaries too
	_, _, err = e.s.PatchTeamspace(e.ctx, e.ts.ID, TeamspacePatch{Description: str(strings.Repeat("x", 1025))})
	assert.ErrorIs(t, err, ErrInvalid)
	_, _, err = e.s.PatchTeamspace(e.ctx, e.ts.ID, TeamspacePatch{Name: str(strings.Repeat("x", 129))})
	assert.ErrorIs(t, err, ErrInvalid)
	got, err := e.s.GetTeamspace(e.ctx, e.ts.ID)
	require.NoError(t, err)
	assert.Equal(t, "General", got.Name, "failed patch writes nothing")
}

func TestDcTeamspaceDedupeAndReuse(t *testing.T) {
	e := newDocEnv(t)
	mk := func(name string) error {
		return e.s.CreateTeamspace(e.ctx, &Teamspace{TeamID: e.team, Name: name, CreatedBy: e.user})
	}
	assert.ErrorIs(t, mk("  General  "), ErrConflict, "whitespace variant dedupes")
	assert.ErrorIs(t, mk("gEnErAl"), ErrConflict, "case variant dedupes")

	// rename to a case variant of itself is allowed and bumps update_at
	time.Sleep(2 * time.Millisecond)
	p, _, err := e.s.PatchTeamspace(e.ctx, e.ts.ID, TeamspacePatch{Name: str("GENERAL")})
	require.NoError(t, err)
	assert.Equal(t, "GENERAL", p.Name)
	assert.Greater(t, p.UpdateAt, e.ts.UpdateAt)
	// a no-op patch (same trimmed name) keeps update_at
	q, _, err := e.s.PatchTeamspace(e.ctx, e.ts.ID, TeamspacePatch{Name: str("  GENERAL ")})
	require.NoError(t, err)
	assert.Equal(t, p.UpdateAt, q.UpdateAt)

	// a deleted teamspace's name can be reused, twice over
	require.NoError(t, e.s.DeleteTeamspace(e.ctx, e.ts.ID))
	require.NoError(t, mk("general"))
	var n int
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_teamspaces WHERE team_id=$1 AND lower(name)='general'`, e.team).Scan(&n))
	assert.Equal(t, 2, n, "soft delete keeps the old row")
	var del int64
	require.NoError(t, e.s.db.QueryRow(`SELECT delete_at FROM wb_teamspaces WHERE id=$1`, e.ts.ID).Scan(&del))
	assert.NotZero(t, del)
}

func TestDcTeamspaceSQLTextStoredLiterally(t *testing.T) {
	e := newDocEnv(t)
	name := `x'); DROP TABLE wb_docs; --`
	ts := &Teamspace{TeamID: e.team, Name: name, Description: `"; DELETE FROM wb_teamspaces; --`, CreatedBy: e.user}
	require.NoError(t, e.s.CreateTeamspace(e.ctx, ts))
	got, err := e.s.GetTeamspace(e.ctx, ts.ID)
	require.NoError(t, err)
	assert.Equal(t, name, got.Name)
	title := `a' OR '1'='1`
	d := dcDocIn(t, e, ts, title, "", nil)
	g, err := e.s.GetDoc(e.ctx, d.ID)
	require.NoError(t, err)
	assert.Equal(t, title, g.Title)
	assert.Equal(t, 2, dcCount(t, e, `SELECT count(*) FROM wb_teamspaces`))
}

func TestDcTeamspaceDeleteVsCreateDocConcurrent(t *testing.T) {
	e := newDocEnv(t)
	for round := 0; round < 20; round++ {
		ts := e.teamspace(t, fmt.Sprintf("race-%d", round))
		var wg sync.WaitGroup
		var createErr, deleteErr error
		start := make(chan struct{})
		wg.Add(2)
		go func() {
			defer wg.Done()
			<-start
			createErr = e.s.CreateDoc(e.ctx, &Doc{DocMeta: DocMeta{TeamspaceID: ts.ID, Title: "c", CreatedBy: e.user}})
		}()
		go func() {
			defer wg.Done()
			<-start
			deleteErr = e.s.DeleteTeamspace(e.ctx, ts.ID)
		}()
		close(start)
		wg.Wait()
		if createErr == nil {
			assert.ErrorIs(t, deleteErr, ErrConflict, "round %d: create won so delete must conflict", round)
		} else {
			assert.ErrorIs(t, createErr, ErrNotFound, "round %d", round)
			assert.NoError(t, deleteErr, "round %d", round)
		}
		assert.NotErrorIs(t, createErr, ErrRetry, "round %d", round)
		assert.NotErrorIs(t, deleteErr, ErrRetry, "round %d", round)
	}
	assert.Zero(t, dcCount(t, e, `SELECT count(*) FROM wb_docs d JOIN wb_teamspaces t ON t.id = d.teamspace_id WHERE d.delete_at = 0 AND t.delete_at <> 0`),
		"never a live doc in a deleted teamspace")
}

// ---- ListTeamDocs ----

func TestDcListTeamDocsEmptyTeam(t *testing.T) {
	e := newDocEnv(t)
	nav, err := e.s.ListTeamDocs(e.ctx, model.NewId(), e.user)
	require.NoError(t, err)
	require.NotNil(t, nav.Teamspaces)
	require.NotNil(t, nav.Docs)
	require.NotNil(t, nav.Starred)
	b, err := json.Marshal(nav)
	require.NoError(t, err)
	assert.JSONEq(t, `{"teamspaces":[],"docs":[],"starred":[]}`, string(b))
	// a team with a teamspace but no docs: docs and starred still non-nil
	nav, err = e.s.ListTeamDocs(e.ctx, e.team, e.user)
	require.NoError(t, err)
	assert.Len(t, nav.Teamspaces, 1)
	assert.NotNil(t, nav.Docs)
	assert.Empty(t, nav.Docs)
	assert.NotNil(t, nav.Starred)
}

func TestDcListTeamDocsOrderingAndStars(t *testing.T) {
	e := newDocEnv(t)
	ts2 := e.teamspace(t, "Alpha")
	a := e.doc(t, "a", "")
	b := e.doc(t, "b", "")
	c := e.doc(t, "c", "")
	a1 := e.doc(t, "a1", a.ID)
	a2 := e.doc(t, "a2", a.ID)
	x := dcDocIn(t, e, ts2, "x", "", nil)
	// reverse root order via sort_order: c < b < a
	for id, so := range map[string]float64{c.ID: -5, b.ID: 0.5, a.ID: 7} {
		_, _, _, err := e.s.PatchDoc(e.ctx, id, e.user, DocPatch{SortOrder: dcF64(so)})
		require.NoError(t, err)
	}
	nav, err := e.s.ListTeamDocs(e.ctx, e.team, e.user)
	require.NoError(t, err)
	require.Len(t, nav.Docs, 6)
	assert.True(t, sort.SliceIsSorted(nav.Docs, func(i, j int) bool {
		p, q := nav.Docs[i], nav.Docs[j]
		if p.TeamspaceID != q.TeamspaceID {
			return p.TeamspaceID < q.TeamspaceID
		}
		if p.ParentID != q.ParentID {
			return p.ParentID < q.ParentID
		}
		if p.SortOrder != q.SortOrder {
			return p.SortOrder < q.SortOrder
		}
		return p.ID < q.ID
	}), "ordered by teamspace, parent, sort_order")
	var roots, kids []string
	for _, m := range nav.Docs {
		if m.TeamspaceID != e.ts.ID {
			continue
		}
		if m.ParentID == "" {
			roots = append(roots, m.ID)
		} else {
			kids = append(kids, m.ID)
		}
	}
	assert.Equal(t, []string{c.ID, b.ID, a.ID}, roots)
	assert.Equal(t, []string{a1.ID, a2.ID}, kids)

	// stars: own live stars only
	other := model.NewId()
	for _, row := range [][2]string{{e.user, a.ID}, {e.user, b.ID}, {other, c.ID}, {e.user, x.ID}} {
		_, err := e.s.db.Exec(`INSERT INTO wb_doc_stars (user_id, doc_id, create_at) VALUES ($1,$2,$3)`, row[0], row[1], model.GetMillis())
		require.NoError(t, err)
	}
	_, err = e.s.DeleteDoc(e.ctx, b.ID)
	require.NoError(t, err)
	nav, err = e.s.ListTeamDocs(e.ctx, e.team, e.user)
	require.NoError(t, err)
	assert.ElementsMatch(t, []string{a.ID, x.ID}, nav.Starred, "no deleted doc, no other user's star")
	for _, m := range nav.Docs {
		assert.NotEqual(t, b.ID, m.ID)
	}
	nav, err = e.s.ListTeamDocs(e.ctx, e.team, other)
	require.NoError(t, err)
	assert.Equal(t, []string{c.ID}, nav.Starred)
	// a different team does not see these stars
	nav, err = e.s.ListTeamDocs(e.ctx, model.NewId(), e.user)
	require.NoError(t, err)
	assert.Empty(t, nav.Starred)
}

func TestDcListTeamDocsHidesDocsOfDeletedTeamspace(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "d", "")
	_, err := e.s.db.Exec(`UPDATE wb_teamspaces SET delete_at = 1 WHERE id = $1`, e.ts.ID)
	require.NoError(t, err)
	nav, err := e.s.ListTeamDocs(e.ctx, e.team, e.user)
	require.NoError(t, err)
	assert.Empty(t, nav.Teamspaces)
	assert.Empty(t, nav.Docs)
	_, err = e.s.GetDoc(e.ctx, d.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Title: str("t"), BaseVersion: dcI64(1)})
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.DeleteDoc(e.ctx, d.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.ListVersions(e.ctx, d.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	err = e.s.CreateDoc(e.ctx, &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, CreatedBy: e.user}})
	assert.ErrorIs(t, err, ErrNotFound)
}

// ---- CreateDoc ----

func TestDcCreateDocDefaultsAndTeamFromTeamspace(t *testing.T) {
	e := newDocEnv(t)
	d := &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, TeamID: model.NewId(), Title: "  t  ", CreatedBy: e.user, Version: 99, SortOrder: 42}}
	require.NoError(t, e.s.CreateDoc(e.ctx, d))
	assert.Equal(t, e.team, d.TeamID, "team_id comes from the teamspace")
	assert.Equal(t, e.team, e.col(t, d.ID, "team_id"))
	assert.Equal(t, "t", d.Title)
	assert.Equal(t, int64(1), d.Version)
	assert.Equal(t, float64(1), d.SortOrder)
	assert.JSONEq(t, `{"type":"doc","content":[]}`, string(d.Content))
	assert.JSONEq(t, `{"type":"doc","content":[]}`, e.col(t, d.ID, "content"))
	assert.Equal(t, 1, e.versionCount(t, d.ID))
	g, err := e.s.GetDoc(e.ctx, d.ID)
	require.NoError(t, err)
	assert.Equal(t, d.UpdatedBy, g.UpdatedBy)
	assert.Equal(t, e.user, g.UpdatedBy)
}

func TestDcCreateDocSortOrderMaxPlusOne(t *testing.T) {
	e := newDocEnv(t)
	a, b := e.doc(t, "a", ""), e.doc(t, "b", "")
	assert.Equal(t, 1.0, a.SortOrder)
	assert.Equal(t, 2.0, b.SortOrder)
	// children start at 1 independent of the root level
	k := e.doc(t, "k", a.ID)
	assert.Equal(t, 1.0, k.SortOrder)
	// another teamspace starts at 1 too
	ts2 := e.teamspace(t, "Other")
	assert.Equal(t, 1.0, dcDocIn(t, e, ts2, "o", "", nil).SortOrder)
	// fractional max
	_, _, _, err := e.s.PatchDoc(e.ctx, b.ID, e.user, DocPatch{SortOrder: dcF64(10.5)})
	require.NoError(t, err)
	assert.Equal(t, 11.5, e.doc(t, "c", "").SortOrder)
	// a deleted max is ignored
	c2 := e.doc(t, "c2", "")
	assert.Equal(t, 12.5, c2.SortOrder)
	_, err = e.s.DeleteDoc(e.ctx, c2.ID)
	require.NoError(t, err)
	assert.Equal(t, 12.5, e.doc(t, "c3", "").SortOrder)
	// negative-only siblings: COALESCE(max)+1 can go below 1
	ts3 := e.teamspace(t, "Neg")
	n := dcDocIn(t, e, ts3, "n", "", nil)
	_, _, _, err = e.s.PatchDoc(e.ctx, n.ID, e.user, DocPatch{SortOrder: dcF64(-3)})
	require.NoError(t, err)
	assert.Equal(t, -2.0, dcDocIn(t, e, ts3, "n2", "", nil).SortOrder)
}

func TestDcCreateDocDepthBoundary(t *testing.T) {
	e := newDocEnv(t)
	chain := dcChain(t, e, "d", 10) // depth exactly 10 is ok
	require.Len(t, chain, 10)
	err := e.s.CreateDoc(e.ctx, &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, ParentID: chain[9].ID, CreatedBy: e.user}})
	assert.ErrorIs(t, err, ErrInvalid, "depth 11")
	// depth 10 sibling under depth 9 still ok
	e.doc(t, "sib", chain[8].ID)
	assert.Equal(t, 11, dcCount(t, e, `SELECT count(*) FROM wb_docs`))
}

func TestDcCreateDocParentRules(t *testing.T) {
	e := newDocEnv(t)
	ts2 := e.teamspace(t, "Other")
	foreign := dcDocIn(t, e, ts2, "f", "", nil)
	dead := e.doc(t, "dead", "")
	_, err := e.s.DeleteDoc(e.ctx, dead.ID)
	require.NoError(t, err)
	before := dcCount(t, e, `SELECT count(*) FROM wb_docs`)
	for name, parent := range map[string]string{
		"other teamspace": foreign.ID, "deleted": dead.ID, "missing": model.NewId(),
		"short": "abc", "sql": "x' OR '1'='1", "long": strings.Repeat("a", 40),
	} {
		err := e.s.CreateDoc(e.ctx, &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, ParentID: parent, CreatedBy: e.user}})
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	assert.Equal(t, before, dcCount(t, e, `SELECT count(*) FROM wb_docs`), "nothing written")
}

func TestDcCreateDocInvalidContentWritesNothing(t *testing.T) {
	e := newDocEnv(t)
	before := dcCount(t, e, `SELECT count(*) FROM wb_docs`)
	for name, c := range map[string]string{
		"null": `null`, "array": `[]`, "string": `"doc"`, "wrong type": `{"type":"paragraph"}`,
		"bad json": `{"type":"doc"`, "content not array": `{"type":"doc","content":{}}`,
		"too big": `{"type":"doc","content":[],"x":"` + strings.Repeat("a", 1<<20) + `"}`,
	} {
		err := e.s.CreateDoc(e.ctx, &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, CreatedBy: e.user}, Content: json.RawMessage(c)})
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	assert.Equal(t, before, dcCount(t, e, `SELECT count(*) FROM wb_docs`))
	assert.Zero(t, dcCount(t, e, `SELECT count(*) FROM wb_doc_versions`))
}

// dcSized returns a doc JSON of exactly n bytes.
func dcSized(t *testing.T, n int) json.RawMessage {
	t.Helper()
	base := len(pm(""))
	c := pm(strings.Repeat("a", n-base))
	require.Len(t, c, n)
	return c
}

func TestDcContentOneMiB(t *testing.T) {
	e := newDocEnv(t)
	d := dcDocIn(t, e, e.ts, "big", "", dcSized(t, 1<<20))
	g, err := e.s.GetDoc(e.ctx, d.ID)
	require.NoError(t, err)
	assert.Contains(t, string(g.Content), strings.Repeat("a", 1000))
	// patch at exactly 1 MiB passes, one byte more fails
	c := pm("b" + strings.Repeat("a", (1<<20)-len(pm(""))-1))
	require.Len(t, c, 1<<20)
	_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Content: &c, BaseVersion: dcI64(1)})
	require.NoError(t, err)
	over := dcSized(t, (1<<20)+1)
	_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Content: &over, BaseVersion: dcI64(2)})
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Equal(t, int64(2), dcVersion(t, e, d.ID))
}

func TestDcCreateDocTakesTeamspaceForShare(t *testing.T) {
	e := newDocEnv(t)
	// a FOR SHARE holder does not block a create (shared locks are compatible)
	tx, err := e.s.db.BeginTx(e.ctx, nil)
	require.NoError(t, err)
	_, err = tx.Exec(`SELECT 1 FROM wb_teamspaces WHERE id=$1 FOR SHARE`, e.ts.ID)
	require.NoError(t, err)
	ctx, cancel := context.WithTimeout(e.ctx, budget(3*time.Second))
	err = e.s.CreateDoc(ctx, &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, CreatedBy: e.user}})
	cancel()
	assert.NoError(t, err)
	require.NoError(t, tx.Rollback())

	// a FOR UPDATE holder blocks it
	tx, err = e.s.db.BeginTx(e.ctx, nil)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	_, err = tx.Exec(`SELECT 1 FROM wb_teamspaces WHERE id=$1 FOR UPDATE`, e.ts.ID)
	require.NoError(t, err)
	ctx, cancel = context.WithTimeout(e.ctx, 300*time.Millisecond)
	err = e.s.CreateDoc(ctx, &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, CreatedBy: e.user}})
	cancel()
	assert.Error(t, err, "create must wait for the teamspace lock")
	assert.Equal(t, 1, dcCount(t, e, `SELECT count(*) FROM wb_docs`))
}

// ---- ids ----

func TestDcInvalidIdsConsistent(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "d", "")
	bad := []string{"", "abc", "x' OR '1'='1", "'; DROP TABLE wb_docs; --", strings.Repeat("z", 40)}
	for _, id := range bad {
		_, err := e.s.GetDoc(e.ctx, id)
		assert.ErrorIs(t, err, ErrNotFound, "GetDoc %q", id)
		_, _, _, err = e.s.PatchDoc(e.ctx, id, e.user, DocPatch{Title: str("x"), BaseVersion: dcI64(1)})
		assert.ErrorIs(t, err, ErrNotFound, "PatchDoc %q", id)
		_, _, _, err = e.s.PatchDoc(e.ctx, id, e.user, DocPatch{ParentID: str("")})
		assert.ErrorIs(t, err, ErrNotFound, "PatchDoc move %q", id)
		_, err = e.s.DeleteDoc(e.ctx, id)
		assert.ErrorIs(t, err, ErrNotFound, "DeleteDoc %q", id)
		_, err = e.s.ListVersions(e.ctx, id)
		assert.ErrorIs(t, err, ErrNotFound, "ListVersions %q", id)
		_, err = e.s.GetVersion(e.ctx, d.ID, id)
		assert.ErrorIs(t, err, ErrNotFound, "GetVersion %q", id)
		_, err = e.s.GetTeamspace(e.ctx, id)
		assert.ErrorIs(t, err, ErrNotFound, "GetTeamspace %q", id)
		_, _, err = e.s.PatchTeamspace(e.ctx, id, TeamspacePatch{})
		assert.ErrorIs(t, err, ErrNotFound, "PatchTeamspace %q", id)
		assert.ErrorIs(t, e.s.DeleteTeamspace(e.ctx, id), ErrNotFound, "DeleteTeamspace %q", id)
		// writes validate ids up front
		assert.ErrorIs(t, e.s.CreateDoc(e.ctx, &Doc{DocMeta: DocMeta{TeamspaceID: id, CreatedBy: e.user}}), ErrInvalid, "CreateDoc ts %q", id)
		assert.ErrorIs(t, e.s.CreateDoc(e.ctx, &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, CreatedBy: id}}), ErrInvalid, "CreateDoc by %q", id)
		_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, id, DocPatch{IsTemplate: dcBool(true)})
		assert.ErrorIs(t, err, ErrInvalid, "PatchDoc actor %q", id)
		if id != "" {
			_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{ParentID: str(id)})
			assert.ErrorIs(t, err, ErrInvalid, "PatchDoc parent %q", id)
		}
		assert.ErrorIs(t, e.s.CreateTeamspace(e.ctx, &Teamspace{TeamID: id, Name: "n", CreatedBy: e.user}), ErrInvalid, "CreateTeamspace team %q", id)
	}
	assert.Equal(t, 1, dcCount(t, e, `SELECT count(*) FROM wb_docs`))
	assert.Equal(t, int64(1), dcVersion(t, e, d.ID))
}

// ---- PatchDoc version check ----

func TestDcPatchBaseVersionEdges(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "d", "")
	c := pm("d") // same content as created: a no-op, still version-checked
	for _, base := range []int64{0, -1, math.MinInt64, 2, math.MaxInt64} {
		_, _, _, err := e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Content: &c, BaseVersion: dcI64(base)})
		assert.ErrorIs(t, err, ErrConflict, "base %d", base)
		_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Title: str("d"), BaseVersion: dcI64(base)})
		assert.ErrorIs(t, err, ErrConflict, "title base %d", base)
	}
	// missing base with only content, only title
	_, _, _, err := e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Content: &c})
	assert.ErrorIs(t, err, ErrInvalid)
	_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Title: str("")})
	assert.ErrorIs(t, err, ErrInvalid)
	// base is not needed for template/sort/move
	_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{IsTemplate: dcBool(true), SortOrder: dcF64(3)})
	assert.NoError(t, err)
	// a stale base with only meta fields is ignored
	_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{IsTemplate: dcBool(false), BaseVersion: dcI64(-7)})
	assert.NoError(t, err)
	assert.Equal(t, int64(1), dcVersion(t, e, d.ID))
	assert.Equal(t, 1, e.versionCount(t, d.ID))
}

func TestDcPatchTitleOnly(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "d", "")
	content := e.col(t, d.ID, "content")
	time.Sleep(2 * time.Millisecond)
	p, _, _, err := e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Title: str("  new  "), BaseVersion: dcI64(1)})
	require.NoError(t, err)
	assert.Equal(t, "new", p.Title)
	assert.Equal(t, int64(2), p.Version)
	assert.Greater(t, p.UpdateAt, d.UpdateAt)
	assert.Equal(t, content, e.col(t, d.ID, "content"), "content untouched")
	// same author within window: snapshot overwritten, carries new title and version
	vs, err := e.s.ListVersions(e.ctx, d.ID)
	require.NoError(t, err)
	require.Len(t, vs, 1)
	assert.Equal(t, "new", vs[0].Title)
	assert.Equal(t, int64(2), vs[0].Version)
	// trimmed-equal title is a no-op
	q, _, _, err := e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Title: str("new "), BaseVersion: dcI64(2)})
	require.NoError(t, err)
	assert.Equal(t, int64(2), q.Version)
	assert.Equal(t, p.UpdateAt, dcUpdateAt(t, e, d.ID))
	// another author's title change adds a row
	_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, model.NewId(), DocPatch{Title: str("other"), BaseVersion: dcI64(2)})
	require.NoError(t, err)
	assert.Equal(t, 2, e.versionCount(t, d.ID))
	// title 256 runes ok, 257 fails
	_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Title: str(strings.Repeat("é", 256)), BaseVersion: dcI64(3)})
	require.NoError(t, err)
	_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Title: str(strings.Repeat("é", 257)), BaseVersion: dcI64(4)})
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Equal(t, int64(4), dcVersion(t, e, d.ID))
}

func TestDcPatchContentJSONBEquality(t *testing.T) {
	e := newDocEnv(t)
	d := dcDocIn(t, e, e.ts, "d", "", json.RawMessage(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"hi"}]}]}`))
	ua := dcUpdateAt(t, e, d.ID)
	time.Sleep(2 * time.Millisecond)
	same := json.RawMessage("{\n  \"content\" : [ { \"content\":[{\"text\":\"hi\",\"type\":\"text\"}], \"type\":\"paragraph\" } ],\n\t\"type\": \"doc\"\n}")
	p, _, _, err := e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Content: &same, BaseVersion: dcI64(1)})
	require.NoError(t, err)
	assert.Equal(t, int64(1), p.Version)
	assert.Equal(t, ua, dcUpdateAt(t, e, d.ID), "update_at unchanged")
	assert.Equal(t, int64(1), dcVersion(t, e, d.ID))
	// array order is significant: a real change
	diff := json.RawMessage(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"hi!"}]}]}`)
	p, _, _, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Content: &diff, BaseVersion: dcI64(1)})
	require.NoError(t, err)
	assert.Equal(t, int64(2), p.Version)
}

func TestDcPatchInvalidContentWritesNothing(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "d", "")
	content := e.col(t, d.ID, "content")
	for name, c := range map[string]string{
		"null": `null`, "wrong type": `{"type":"paragraph"}`, "bad json": `{`, "empty": ``,
		"text no string": `{"type":"doc","content":[{"type":"text","text":5}]}`,
	} {
		raw := json.RawMessage(c)
		_, _, _, err := e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Content: &raw, Title: str("changed"), BaseVersion: dcI64(1)})
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	assert.Equal(t, int64(1), dcVersion(t, e, d.ID))
	assert.Equal(t, "d", e.col(t, d.ID, "title"), "title not written either")
	assert.Equal(t, content, e.col(t, d.ID, "content"))
	assert.Equal(t, 1, e.versionCount(t, d.ID))
}

func TestDcPatchConcurrentSameBase(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "d", "")
	for round := 0; round < 20; round++ {
		base := dcVersion(t, e, d.ID)
		errs := make([]error, 2)
		var wg sync.WaitGroup
		start := make(chan struct{})
		for i := range errs {
			wg.Add(1)
			go func(i int) {
				defer wg.Done()
				<-start
				c := pm(fmt.Sprintf("r%d-w%d", round, i))
				_, _, _, errs[i] = e.s.PatchDoc(e.ctx, d.ID, model.NewId(), DocPatch{Content: &c, BaseVersion: dcI64(base)})
			}(i)
		}
		close(start)
		wg.Wait()
		ok, conflict := 0, 0
		for _, err := range errs {
			switch {
			case err == nil:
				ok++
			case errors.Is(err, ErrConflict):
				conflict++
			default:
				t.Errorf("round %d: unexpected error %v", round, err)
			}
		}
		assert.Equal(t, 1, ok, "round %d: exactly one wins", round)
		assert.Equal(t, 1, conflict, "round %d: the other conflicts", round)
		assert.Equal(t, base+1, dcVersion(t, e, d.ID), "round %d", round)
	}
}

func TestDcPatchLocks(t *testing.T) {
	e := newDocEnv(t)
	p := e.doc(t, "p", "")
	d := e.doc(t, "d", p.ID)

	// row lock: a patch waits for a raw doc lock
	tx, err := e.s.db.BeginTx(e.ctx, nil)
	require.NoError(t, err)
	_, err = tx.Exec(`SELECT 1 FROM wb_docs WHERE id=$1 FOR UPDATE`, d.ID)
	require.NoError(t, err)
	ctx, cancel := context.WithTimeout(e.ctx, 300*time.Millisecond)
	_, _, _, err = e.s.PatchDoc(ctx, d.ID, e.user, DocPatch{Title: str("x"), BaseVersion: dcI64(1)})
	cancel()
	assert.Error(t, err, "patch must wait for the doc row lock")
	require.NoError(t, tx.Rollback())

	// teamspace lock: a move waits, a content edit does not
	tx, err = e.s.db.BeginTx(e.ctx, nil)
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	_, err = tx.Exec(`SELECT 1 FROM wb_teamspaces WHERE id=$1 FOR UPDATE`, e.ts.ID)
	require.NoError(t, err)
	ctx, cancel = context.WithTimeout(e.ctx, 300*time.Millisecond)
	_, _, _, err = e.s.PatchDoc(ctx, d.ID, e.user, DocPatch{ParentID: str("")})
	cancel()
	assert.Error(t, err, "move must take the teamspace lock first")
	ctx, cancel = context.WithTimeout(e.ctx, budget(3*time.Second))
	_, _, _, err = e.s.PatchDoc(ctx, d.ID, e.user, DocPatch{Title: str("x"), BaseVersion: dcI64(1)})
	cancel()
	assert.NoError(t, err, "content edits do not lock the teamspace")
	assert.Equal(t, p.ID, e.col(t, d.ID, "parent_id"))
}

func TestDcSortOrderNonFinite(t *testing.T) {
	// FINDING candidate: PatchDoc does not validate sort_order. Postgres DOUBLE
	// accepts NaN/Infinity, and a NaN later breaks json.Marshal of the navigator.
	for name, v := range map[string]float64{"NaN": math.NaN(), "+Inf": math.Inf(1), "-Inf": math.Inf(-1)} {
		t.Run(name, func(t *testing.T) {
			e := newDocEnv(t)
			d := e.doc(t, "d", "")
			_, _, _, err := e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{SortOrder: dcF64(v)})
			if err == nil {
				nav, lerr := e.s.ListTeamDocs(e.ctx, e.team, e.user)
				require.NoError(t, lerr)
				_, jerr := json.Marshal(nav)
				t.Errorf("sort_order %s accepted (stored %s); navigator json.Marshal err: %v", name, e.col(t, d.ID, "sort_order"), jerr)
				return
			}
			assert.ErrorIs(t, err, ErrInvalid)
		})
	}
}

// ---- snapshots ----

func TestDcSnapshotCreatedRowOverwritten(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "created", "")
	for i := 0; i < 3; i++ {
		dcSave(t, e, d.ID, e.user, fmt.Sprintf("save%d", i))
	}
	assert.Equal(t, 1, e.versionCount(t, d.ID), "three same-author saves inside the window collapse into the create row")
	vs, err := e.s.ListVersions(e.ctx, d.ID)
	require.NoError(t, err)
	require.Len(t, vs, 1)
	assert.Equal(t, int64(4), vs[0].Version)
	v, err := e.s.GetVersion(e.ctx, d.ID, vs[0].ID)
	require.NoError(t, err)
	assert.Contains(t, string(v.Content), "save2")
	// FINDING (per ADR-031, by design): the as-created snapshot is lost; no
	// version row still holds the original content.
	assert.Zero(t, dcCount(t, e, `SELECT count(*) FROM wb_doc_versions WHERE doc_id=$1 AND content::text LIKE '%"created"%'`, d.ID),
		"the created snapshot is overwritten by the first same-author save")
	assert.Equal(t, d.CreateAt, vs[0].CreateAt, "create_at of the row stays the create time")
	assert.GreaterOrEqual(t, vs[0].UpdateAt, vs[0].CreateAt)
}

func TestDcSnapshotOtherAuthorWithinWindow(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "d", "")
	other := model.NewId()
	dcSave(t, e, d.ID, other, "o1")
	assert.Equal(t, 2, e.versionCount(t, d.ID))
	// the created row keeps its content
	assert.Equal(t, 1, dcCount(t, e, `SELECT count(*) FROM wb_doc_versions WHERE doc_id=$1 AND version=1 AND created_by=$2`, d.ID, e.user))
	vs, err := e.s.ListVersions(e.ctx, d.ID)
	require.NoError(t, err)
	assert.Equal(t, other, vs[0].CreatedBy)
	assert.Equal(t, int64(2), vs[0].Version)
}

func TestDcSnapshotWindowBoundary(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "d", "")
	// latest row exactly 10 min old (now-latest >= window): a new row
	_, err := e.s.db.Exec(`UPDATE wb_doc_versions SET create_at = $2 WHERE doc_id = $1`, d.ID, model.GetMillis()-snapshotWindowMs)
	require.NoError(t, err)
	dcSave(t, e, d.ID, e.user, "at-boundary")
	assert.Equal(t, 2, e.versionCount(t, d.ID), "exactly 10 minutes starts a new row")
	// latest row 2 s under the window: overwrite
	_, err = e.s.db.Exec(`UPDATE wb_doc_versions SET create_at = $2 WHERE doc_id = $1 AND version = 2`, d.ID, model.GetMillis()-snapshotWindowMs+2000)
	require.NoError(t, err)
	dcSave(t, e, d.ID, e.user, "under")
	assert.Equal(t, 2, e.versionCount(t, d.ID), "just under 10 minutes overwrites")
}

func TestDcSnapshotPrune51Spaced(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "d", "")
	for i := 0; i < 51; i++ {
		_, err := e.s.db.Exec(`UPDATE wb_doc_versions SET create_at = create_at - $2 WHERE doc_id = $1`, d.ID, int64(11*60*1000))
		require.NoError(t, err)
		dcSave(t, e, d.ID, e.user, fmt.Sprintf("s%d", i))
	}
	assert.Equal(t, 50, e.versionCount(t, d.ID))
	vs, err := e.s.ListVersions(e.ctx, d.ID)
	require.NoError(t, err)
	require.Len(t, vs, 50)
	assert.Equal(t, int64(52), vs[0].Version)
	assert.Equal(t, int64(3), vs[49].Version, "versions 1 and 2 pruned")
	assert.Zero(t, dcCount(t, e, `SELECT count(*) FROM wb_doc_versions WHERE doc_id=$1 AND version < 3`, d.ID))
	for _, v := range vs {
		assert.Nil(t, v.Content)
	}
}

func TestDcGetVersionCrossDoc(t *testing.T) {
	e := newDocEnv(t)
	ts2 := e.teamspace(t, "Other")
	a := e.doc(t, "a", "")
	b := dcDocIn(t, e, ts2, "b", "", nil)
	vb, err := e.s.ListVersions(e.ctx, b.ID)
	require.NoError(t, err)
	require.Len(t, vb, 1)
	_, err = e.s.GetVersion(e.ctx, a.ID, vb[0].ID)
	assert.ErrorIs(t, err, ErrNotFound)
	v, err := e.s.GetVersion(e.ctx, b.ID, vb[0].ID)
	require.NoError(t, err)
	assert.Equal(t, b.ID, v.DocID)
	assert.NotEmpty(t, v.Content)
}

func TestDcMetaPatchesDoNotSnapshot(t *testing.T) {
	e := newDocEnv(t)
	p := e.doc(t, "p", "")
	d := e.doc(t, "d", "")
	other := model.NewId()
	for _, patch := range []DocPatch{{IsTemplate: dcBool(true)}, {SortOrder: dcF64(9)}, {ParentID: str(p.ID)}, {ParentID: str("")}} {
		_, _, _, err := e.s.PatchDoc(e.ctx, d.ID, other, patch)
		require.NoError(t, err)
	}
	assert.Equal(t, int64(1), dcVersion(t, e, d.ID))
	assert.Equal(t, 1, e.versionCount(t, d.ID))
	assert.Equal(t, other, e.col(t, d.ID, "updated_by"))
}

// ---- links ----

func TestDcLinksFiltering(t *testing.T) {
	e := newDocEnv(t)
	live := e.doc(t, "live", "")
	dead := e.doc(t, "dead", "")
	_, err := e.s.DeleteDoc(e.ctx, dead.ID)
	require.NoError(t, err)
	foreignTS := &Teamspace{TeamID: model.NewId(), Name: "Foreign", CreatedBy: e.user}
	require.NoError(t, e.s.CreateTeamspace(e.ctx, foreignTS))
	foreign := dcDocIn(t, e, foreignTS, "f", "", nil)
	sameTeamOtherTS := dcDocIn(t, e, e.teamspace(t, "Second"), "s", "", nil)

	d := dcDocIn(t, e, e.ts, "src", "", pm("x", live.ID, dead.ID, foreign.ID, sameTeamOtherTS.ID, model.NewId()))
	assert.ElementsMatch(t, []string{live.ID, sameTeamOtherTS.ID}, dcLinks(t, e, d.ID), "only same-team live targets")

	// self link via patch is ignored
	c := pm("y", d.ID, live.ID)
	_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Content: &c, BaseVersion: dcI64(1)})
	require.NoError(t, err)
	assert.Equal(t, []string{live.ID}, dcLinks(t, e, d.ID))
	assert.Zero(t, dcCount(t, e, `SELECT count(*) FROM wb_doc_links WHERE source_doc_id = target_doc_id`))

	// no content change keeps links: title, template, move, same-JSON content
	_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Title: str("t2"), BaseVersion: dcI64(2)})
	require.NoError(t, err)
	_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{IsTemplate: dcBool(true), ParentID: str(sameTeamOtherTS.ID)})
	assert.ErrorIs(t, err, ErrInvalid, "move across teamspaces")
	_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{IsTemplate: dcBool(true)})
	require.NoError(t, err)
	_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Content: &c, BaseVersion: dcI64(3)})
	require.NoError(t, err)
	assert.Equal(t, []string{live.ID}, dcLinks(t, e, d.ID))

	// a content change that removes the link deletes the row
	none := pm("no links")
	_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Content: &none, BaseVersion: dcI64(3)})
	require.NoError(t, err)
	assert.Empty(t, dcLinks(t, e, d.ID))
}

// ---- moves ----

func TestDcMoveDepthPlusHeight(t *testing.T) {
	e := newDocEnv(t)
	chain := dcChain(t, e, "c", 8) // depths 1..8
	sub := dcChain(t, e, "s", 3)   // subtree of height 3
	_, _, _, err := e.s.PatchDoc(e.ctx, sub[0].ID, e.user, DocPatch{ParentID: str(chain[7].ID)})
	assert.ErrorIs(t, err, ErrInvalid, "8+3=11")
	assert.Equal(t, "", e.col(t, sub[0].ID, "parent_id"))
	_, _, _, err = e.s.PatchDoc(e.ctx, sub[0].ID, e.user, DocPatch{ParentID: str(chain[6].ID)})
	require.NoError(t, err, "7+3=10")
	assert.Equal(t, chain[6].ID, e.col(t, sub[0].ID, "parent_id"))
	// the leaf is now at depth 10: nothing more fits under it
	err = e.s.CreateDoc(e.ctx, &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, ParentID: sub[2].ID, CreatedBy: e.user}})
	assert.ErrorIs(t, err, ErrInvalid)
	// move back to root works
	_, _, _, err = e.s.PatchDoc(e.ctx, sub[0].ID, e.user, DocPatch{ParentID: str("")})
	require.NoError(t, err)
	assert.Equal(t, "", e.col(t, sub[0].ID, "parent_id"))
}

func TestDcMoveCycleAndBadTargets(t *testing.T) {
	e := newDocEnv(t)
	chain := dcChain(t, e, "c", 3)
	ts2 := e.teamspace(t, "Other")
	foreign := dcDocIn(t, e, ts2, "f", "", nil)
	dead := e.doc(t, "dead", "")
	_, err := e.s.DeleteDoc(e.ctx, dead.ID)
	require.NoError(t, err)
	for name, parent := range map[string]string{
		"own grandchild": chain[2].ID, "own child": chain[1].ID, "self": chain[0].ID,
		"other teamspace": foreign.ID, "deleted": dead.ID, "missing": model.NewId(),
	} {
		_, _, _, err := e.s.PatchDoc(e.ctx, chain[0].ID, e.user, DocPatch{ParentID: str(parent)})
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	assert.Equal(t, "", e.col(t, chain[0].ID, "parent_id"))
	assert.Equal(t, "1", e.col(t, chain[0].ID, "version"))
}

func TestDcMoveSortOrderAndNoop(t *testing.T) {
	e := newDocEnv(t)
	p := e.doc(t, "p", "")
	e.doc(t, "k1", p.ID)
	e.doc(t, "k2", p.ID)
	d := e.doc(t, "d", "")
	// appended without sort_order
	m, _, _, err := e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{ParentID: str(p.ID)})
	require.NoError(t, err)
	assert.Equal(t, 3.0, m.SortOrder)
	assert.Equal(t, int64(1), m.Version)
	// moving to the same parent is a no-op
	ua := dcUpdateAt(t, e, d.ID)
	time.Sleep(2 * time.Millisecond)
	n, _, _, err := e.s.PatchDoc(e.ctx, d.ID, model.NewId(), DocPatch{ParentID: str(p.ID)})
	require.NoError(t, err)
	assert.Equal(t, 3.0, n.SortOrder)
	assert.Equal(t, ua, dcUpdateAt(t, e, d.ID))
	assert.Equal(t, e.user, e.col(t, d.ID, "updated_by"))
	// explicit sort_order on a move is kept
	r, _, _, err := e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{ParentID: str(""), SortOrder: dcF64(-1)})
	require.NoError(t, err)
	assert.Equal(t, -1.0, r.SortOrder)
	assert.Equal(t, "", r.ParentID)
}

// ---- delete ----

func TestDcDeleteMiddleNode(t *testing.T) {
	e := newDocEnv(t)
	root := e.doc(t, "root", "")
	mid := e.doc(t, "mid", root.ID)
	leaf := e.doc(t, "leaf", mid.ID)
	leaf2 := e.doc(t, "leaf2", leaf.ID)
	sib := e.doc(t, "sib", root.ID)
	sibKid := e.doc(t, "sibkid", sib.ID)
	ids, err := e.s.DeleteDoc(e.ctx, mid.ID)
	require.NoError(t, err)
	assert.ElementsMatch(t, []string{mid.ID, leaf.ID, leaf2.ID}, ids)
	for _, id := range []string{root.ID, sib.ID, sibKid.ID} {
		_, err := e.s.GetDoc(e.ctx, id)
		assert.NoError(t, err)
		assert.Equal(t, "0", e.col(t, id, "delete_at"))
	}
	for _, id := range ids {
		assert.NotEqual(t, "0", e.col(t, id, "delete_at"))
	}
	// already deleted (and a deleted descendant)
	_, err = e.s.DeleteDoc(e.ctx, mid.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.DeleteDoc(e.ctx, leaf.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	// a previously deleted descendant is not re-reported
	_, err = e.s.DeleteDoc(e.ctx, sibKid.ID)
	require.NoError(t, err)
	ids, err = e.s.DeleteDoc(e.ctx, root.ID)
	require.NoError(t, err)
	assert.ElementsMatch(t, []string{root.ID, sib.ID}, ids)
	assert.Zero(t, dcOrphans(t, e))
}

func TestDcDeleteCleansInboxRefsLinks(t *testing.T) {
	e := newDocEnv(t)
	root := e.doc(t, "root", "")
	mid := e.doc(t, "mid", root.ID)
	leaf := dcDocIn(t, e, e.ts, "leaf", mid.ID, pm("l", root.ID))
	// root links into the subtree; mid links out to root
	_, _, _, err := e.s.PatchDoc(e.ctx, root.ID, e.user, DocPatch{Content: dcRaw(string(pm("r", mid.ID))), BaseVersion: dcI64(1)})
	require.NoError(t, err)
	_, _, _, err = e.s.PatchDoc(e.ctx, mid.ID, e.user, DocPatch{Content: dcRaw(string(pm("m", root.ID))), BaseVersion: dcI64(1)})
	require.NoError(t, err)

	inbox := func(kind, docID string) string {
		id := model.NewId()
		_, err := e.s.db.Exec(`INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at, doc_id) VALUES ($1,$2,$3,$4,1,$5)`, id, e.user, kind, model.NewId(), docID)
		require.NoError(t, err)
		return id
	}
	inbox("doc", mid.ID)
	inbox("doc", leaf.ID)
	keepRoot := inbox("doc", root.ID)
	keepMention := inbox("mention", "")

	i := e.issue(t, "iss")
	ref := func(kind, src string) {
		_, err := e.s.db.Exec(`INSERT INTO wb_refs (issue_id, source_kind, source_id, team_id, create_at) VALUES ($1,$2,$3,$4,1)`, i.ID, kind, src, e.team)
		require.NoError(t, err)
	}
	ref("doc", mid.ID)
	ref("doc", leaf.ID)
	ref("doc", root.ID)
	ref("issue", mid.ID) // same id string, other kind: must survive
	ref("post", leaf.ID)

	ids, err := e.s.DeleteDoc(e.ctx, mid.ID)
	require.NoError(t, err)
	assert.ElementsMatch(t, []string{mid.ID, leaf.ID}, ids)

	assert.Zero(t, dcCount(t, e, `SELECT count(*) FROM wb_inbox WHERE doc_id = ANY($1)`, pq.Array(ids)))
	assert.Equal(t, 2, dcCount(t, e, `SELECT count(*) FROM wb_inbox WHERE id IN ($1,$2)`, keepRoot, keepMention))
	assert.Zero(t, dcCount(t, e, `SELECT count(*) FROM wb_refs WHERE source_kind='doc' AND source_id = ANY($1)`, pq.Array(ids)))
	assert.Equal(t, 3, dcCount(t, e, `SELECT count(*) FROM wb_refs`), "root doc ref, issue ref and post ref survive")
	assert.Empty(t, dcLinks(t, e, mid.ID))
	assert.Empty(t, dcLinks(t, e, leaf.ID))
	assert.Equal(t, []string{mid.ID}, dcLinks(t, e, root.ID), "incoming links from outside the subtree are not touched")
}

func TestDcDeleteParentVsCreateChildConcurrent(t *testing.T) {
	e := newDocEnv(t)
	for round := 0; round < 20; round++ {
		p := e.doc(t, fmt.Sprintf("p%d", round), "")
		var wg sync.WaitGroup
		var createErr, deleteErr error
		var deleted []string
		child := &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, ParentID: p.ID, CreatedBy: e.user}}
		start := make(chan struct{})
		wg.Add(2)
		go func() {
			defer wg.Done()
			<-start
			createErr = e.s.CreateDoc(e.ctx, child)
		}()
		go func() {
			defer wg.Done()
			<-start
			deleted, deleteErr = e.s.DeleteDoc(e.ctx, p.ID)
		}()
		close(start)
		wg.Wait()
		require.NoError(t, deleteErr, "round %d", round)
		if createErr == nil {
			assert.Contains(t, deleted, child.ID, "round %d: a created child goes with the subtree", round)
		} else {
			assert.ErrorIs(t, createErr, ErrInvalid, "round %d", round)
		}
		assert.NotErrorIs(t, createErr, ErrRetry, "round %d", round)
	}
	assert.Zero(t, dcOrphans(t, e), "never a live orphan under a deleted parent")
}

// ---- ErrRetry ----

func TestDcErrRetryWrapsDeadlocks(t *testing.T) {
	e := newDocEnv(t)
	lock := func(table, id, mode string) string {
		return fmt.Sprintf(`SELECT 1 FROM %s WHERE id = '%s' FOR %s`, table, id, mode)
	}
	// Each op blocks on an FK key-share check against a doc the raw tx holds,
	// then the raw tx asks for a row the op already holds.
	t.Run("create", func(t *testing.T) {
		target := e.doc(t, "target", "")
		dcDeadlock(t, e, lock("wb_docs", target.ID, "UPDATE"), lock("wb_teamspaces", e.ts.ID, "UPDATE"), func() error {
			return e.s.CreateDoc(e.ctx, &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, CreatedBy: e.user}, Content: pm("x", target.ID)})
		})
	})
	t.Run("patch", func(t *testing.T) {
		target := e.doc(t, "ptarget", "")
		d := e.doc(t, "d", "")
		dcDeadlock(t, e, lock("wb_docs", target.ID, "UPDATE"), lock("wb_docs", d.ID, "UPDATE"), func() error {
			c := pm("y", target.ID)
			_, _, _, err := e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{Content: &c, BaseVersion: dcI64(1)})
			return err
		})
	})
	t.Run("move", func(t *testing.T) {
		p := e.doc(t, "p", "")
		d := e.doc(t, "md", p.ID)
		dcDeadlock(t, e, lock("wb_docs", d.ID, "UPDATE"), lock("wb_teamspaces", e.ts.ID, "UPDATE"), func() error {
			_, _, _, err := e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{ParentID: str("")})
			return err
		})
	})
	t.Run("delete", func(t *testing.T) {
		d := e.doc(t, "del", "")
		dcDeadlock(t, e, lock("wb_docs", d.ID, "SHARE"), lock("wb_teamspaces", e.ts.ID, "SHARE"), func() error {
			_, err := e.s.DeleteDoc(e.ctx, d.ID)
			return err
		})
	})
}

// ---- migration ----

func TestDcMigration000004OnExistingData(t *testing.T) {
	ctx := context.Background()
	db := newTestDB(t)
	sub, err := fs.Sub(migrationFiles, "migrations")
	require.NoError(t, err)
	old := fstest.MapFS{}
	for _, n := range []string{"000001_tracker.up.sql", "000002_inbox.up.sql", "000003_tracker_v2.up.sql"} {
		b, err := fs.ReadFile(sub, n)
		require.NoError(t, err)
		old[n] = &fstest.MapFile{Data: b}
	}
	require.NoError(t, migrate(ctx, db, old))
	s := &Store{db: db}
	team := model.NewId()
	p := newProject(team, "MIG")
	require.NoError(t, s.CreateProject(ctx, p))
	sts, err := s.ListStatuses(ctx, p.ID)
	require.NoError(t, err)
	i := &Issue{ProjectID: p.ID, Title: "old", StatusID: sts[0].ID, CreatedBy: model.NewId()}
	require.NoError(t, s.CreateIssue(ctx, i))
	user := model.NewId()
	for _, kind := range []string{"mention", "reply", "issue"} {
		_, err := db.Exec(`INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at) VALUES ($1,$2,$3,$2,1)`, model.NewId(), user, kind)
		require.NoError(t, err)
	}
	for _, kind := range []string{"post", "issue"} {
		_, err := db.Exec(`INSERT INTO wb_refs (issue_id, source_kind, source_id, team_id, create_at) VALUES ($1,$2,$3,$4,1)`, i.ID, kind, model.NewId(), team)
		require.NoError(t, err)
	}
	_, err = db.Exec(`INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at) VALUES ($1,$2,'doc',$2,1)`, model.NewId(), user)
	require.Error(t, err, "doc kind not allowed before 000004")

	require.NoError(t, s.Migrate(ctx))
	require.NoError(t, s.Migrate(ctx), "idempotent")
	var max int64
	require.NoError(t, db.QueryRow(`SELECT max(version) FROM wb_schema_migrations`).Scan(&max))
	assert.Equal(t, int64(13), max)

	var n, blank int
	require.NoError(t, db.QueryRow(`SELECT count(*), count(*) FILTER (WHERE doc_id = '') FROM wb_inbox`).Scan(&n, &blank))
	assert.Equal(t, 3, n)
	assert.Equal(t, 3, blank, "old inbox rows get doc_id ''")
	require.NoError(t, db.QueryRow(`SELECT count(*) FROM wb_refs`).Scan(&n))
	assert.Equal(t, 2, n)
	for _, c := range []string{"wb_refs_source_kind_check"} {
		_, err = db.Exec(`ALTER TABLE wb_refs VALIDATE CONSTRAINT ` + c)
		assert.NoError(t, err, "existing refs validate")
	}
	_, err = db.Exec(`ALTER TABLE wb_inbox VALIDATE CONSTRAINT wb_inbox_kind_check`)
	assert.NoError(t, err)
	_, err = db.Exec(`INSERT INTO wb_refs (issue_id, source_kind, source_id, team_id, create_at) VALUES ($1,'doc',$2,$3,1)`, i.ID, model.NewId(), team)
	assert.NoError(t, err)
	_, err = db.Exec(`INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at) VALUES ($1,$2,'doc',$2,1)`, model.NewId(), user)
	assert.NoError(t, err)
	got, err := s.GetIssue(ctx, i.ID)
	require.NoError(t, err)
	assert.Equal(t, "old", got.Title)
	// doc store works on the migrated schema
	ts := &Teamspace{TeamID: team, Name: "T", CreatedBy: user}
	require.NoError(t, s.CreateTeamspace(ctx, ts))
	require.NoError(t, s.CreateDoc(ctx, &Doc{DocMeta: DocMeta{TeamspaceID: ts.ID, CreatedBy: user}}))
}
