package store

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type docEnv struct {
	*issueEnv
	user string
	ts   *Teamspace
}

func newDocEnv(t *testing.T) *docEnv {
	t.Helper()
	e := &docEnv{issueEnv: newIssueEnv(t, "DOC"), user: model.NewId()}
	e.ts = e.teamspace(t, "General")
	return e
}

func (e *docEnv) teamspace(t *testing.T, name string) *Teamspace {
	t.Helper()
	ts := &Teamspace{TeamID: e.team, Name: name, CreatedBy: e.user}
	require.NoError(t, e.s.CreateTeamspace(e.ctx, ts))
	return ts
}

func pm(text string, links ...string) json.RawMessage {
	var marks []string
	for _, id := range links {
		marks = append(marks, fmt.Sprintf(`{"type":"link","attrs":{"href":"/docs?doc=%s"}}`, id))
	}
	return json.RawMessage(fmt.Sprintf(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":%q,"marks":[%s]}]}]}`, text, strings.Join(marks, ",")))
}

func (e *docEnv) doc(t *testing.T, title, parent string) *Doc {
	t.Helper()
	d := &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, ParentID: parent, Title: title, CreatedBy: e.user}, Content: pm(title)}
	require.NoError(t, e.s.CreateDoc(e.ctx, d))
	return d
}

func (e *docEnv) patch(t *testing.T, d *Doc, actor string, p DocPatch) (*Doc, string, error) {
	t.Helper()
	doc, old, _, err := e.s.PatchDoc(e.ctx, d.ID, actor, p)
	return doc, old, err
}

func (e *docEnv) col(t *testing.T, id, col string) string {
	t.Helper()
	var v string
	require.NoError(t, e.s.db.QueryRow(`SELECT `+col+`::text FROM wb_docs WHERE id=$1`, id).Scan(&v))
	return v
}

func (e *docEnv) versionCount(t *testing.T, id string) int {
	t.Helper()
	var n int
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_doc_versions WHERE doc_id=$1`, id).Scan(&n))
	return n
}

func str(s string) *string { return &s }

func TestDocsMigrationSchema(t *testing.T) {
	e := newDocEnv(t)
	for _, tbl := range []string{"wb_teamspaces", "wb_docs", "wb_doc_versions", "wb_doc_comments", "wb_doc_links", "wb_doc_stars"} {
		assert.Equal(t, 0, func() int {
			var n int
			require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM `+tbl+` WHERE false`).Scan(&n), tbl)
			return n
		}(), tbl)
	}
	// widened CHECKs accept doc and still reject junk
	i := e.issue(t, "x")
	_, err := e.s.db.Exec(`INSERT INTO wb_refs (issue_id, source_kind, source_id, team_id, create_at) VALUES ($1,'doc',$2,$3,1)`, i.ID, model.NewId(), e.team)
	assert.NoError(t, err)
	_, err = e.s.db.Exec(`INSERT INTO wb_refs (issue_id, source_kind, source_id, team_id, create_at) VALUES ($1,'bogus',$2,$3,1)`, i.ID, model.NewId(), e.team)
	assert.Error(t, err)
	ins := func(kind string) error {
		_, err := e.s.db.Exec(`INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at, doc_id) VALUES ($1,$2,$3,$2,1,$4)`, model.NewId(), e.user, kind, model.NewId())
		return err
	}
	assert.NoError(t, ins("doc"))
	assert.NoError(t, ins("mention"))
	assert.Error(t, ins("bogus"))
	// comment length and self-parent checks
	d := e.doc(t, "d", "")
	cm := func(msg string) error {
		_, err := e.s.db.Exec(`INSERT INTO wb_doc_comments (id, doc_id, user_id, message, create_at, update_at) VALUES ($1,$2,$3,$4,1,1)`, model.NewId(), d.ID, e.user, msg)
		return err
	}
	assert.Error(t, cm(""))
	assert.NoError(t, cm("x"))
	assert.NoError(t, cm(strings.Repeat("é", 4000)))
	assert.Error(t, cm(strings.Repeat("é", 4001)))
	_, err = e.s.db.Exec(`UPDATE wb_docs SET parent_id = id WHERE id = $1`, d.ID)
	assert.Error(t, err)
}

func TestTeamspaceCRUD(t *testing.T) {
	e := newDocEnv(t)
	assert.Equal(t, "General", e.ts.Name)
	got, err := e.s.GetTeamspace(e.ctx, e.ts.ID)
	require.NoError(t, err)
	assert.Equal(t, e.ts, got)

	ts2 := &Teamspace{TeamID: e.team, Name: "  Eng  ", Description: "d", CreatedBy: e.user}
	require.NoError(t, e.s.CreateTeamspace(e.ctx, ts2))
	assert.Equal(t, "Eng", ts2.Name)

	time.Sleep(2 * time.Millisecond)
	p, _, err := e.s.PatchTeamspace(e.ctx, ts2.ID, TeamspacePatch{Name: str("Engineering"), Description: str("new")})
	require.NoError(t, err)
	assert.Equal(t, "Engineering", p.Name)
	assert.Equal(t, "new", p.Description)
	assert.Greater(t, p.UpdateAt, ts2.UpdateAt)
	for _, pp := range []TeamspacePatch{{}, {Name: str("Engineering")}, {Description: str("new")}} {
		q, _, err := e.s.PatchTeamspace(e.ctx, ts2.ID, pp)
		require.NoError(t, err)
		assert.Equal(t, p.UpdateAt, q.UpdateAt)
	}

	require.NoError(t, e.s.DeleteTeamspace(e.ctx, ts2.ID))
	_, err = e.s.GetTeamspace(e.ctx, ts2.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, _, err = e.s.PatchTeamspace(e.ctx, ts2.ID, TeamspacePatch{})
	assert.ErrorIs(t, err, ErrNotFound)
	assert.ErrorIs(t, e.s.DeleteTeamspace(e.ctx, ts2.ID), ErrNotFound)
	assert.ErrorIs(t, e.s.DeleteTeamspace(e.ctx, model.NewId()), ErrNotFound)
}

func TestTeamspaceValidationAndDuplicates(t *testing.T) {
	e := newDocEnv(t)
	mk := func(team, name, desc, by string) error {
		return e.s.CreateTeamspace(e.ctx, &Teamspace{TeamID: team, Name: name, Description: desc, CreatedBy: by})
	}
	for name, err := range map[string]error{
		"empty": mk(e.team, " ", "", e.user), "long": mk(e.team, strings.Repeat("a", 129), "", e.user),
		"nul": mk(e.team, "a\x00", "", e.user), "desc long": mk(e.team, "x", strings.Repeat("a", 1025), e.user),
		"desc nul": mk(e.team, "x", "a\x00", e.user), "team": mk("bad", "x", "", e.user), "by": mk(e.team, "x", "", ""),
	} {
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	require.NoError(t, mk(e.team, strings.Repeat("é", 128), strings.Repeat("é", 1024), e.user))

	assert.ErrorIs(t, mk(e.team, "general", "", e.user), ErrConflict)
	require.NoError(t, mk(model.NewId(), "General", "", e.user))
	other := e.teamspace(t, "Other")
	_, _, err := e.s.PatchTeamspace(e.ctx, other.ID, TeamspacePatch{Name: str("GENERAL")})
	assert.ErrorIs(t, err, ErrConflict)
	_, _, err = e.s.PatchTeamspace(e.ctx, other.ID, TeamspacePatch{Name: str(" ")})
	assert.ErrorIs(t, err, ErrInvalid)

	// a deleted teamspace frees its name
	require.NoError(t, e.s.DeleteTeamspace(e.ctx, e.ts.ID))
	assert.NoError(t, mk(e.team, "General", "", e.user))
}

func TestTeamspaceDeleteWithDocsConflicts(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	assert.ErrorIs(t, e.s.DeleteTeamspace(e.ctx, e.ts.ID), ErrConflict)
	_, err := e.s.GetTeamspace(e.ctx, e.ts.ID)
	assert.NoError(t, err)
	_, err = e.s.DeleteDoc(e.ctx, d.ID)
	require.NoError(t, err)
	assert.NoError(t, e.s.DeleteTeamspace(e.ctx, e.ts.ID))
	_, err = e.s.GetDoc(e.ctx, d.ID)
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestDocCreateGet(t *testing.T) {
	e := newDocEnv(t)
	target := e.doc(t, "target", "")
	other := &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, Title: "  hello  ", CreatedBy: e.user},
		Content: pm("Body TSK-1", target.ID, target.ID, model.NewId())}
	require.NoError(t, e.s.CreateDoc(e.ctx, other))
	assert.Equal(t, "hello", other.Title)
	assert.Equal(t, e.team, other.TeamID)
	assert.Equal(t, int64(1), other.Version)
	assert.Equal(t, e.user, other.UpdatedBy)
	assert.Equal(t, 2.0, other.SortOrder)

	got, err := e.s.GetDoc(e.ctx, other.ID)
	require.NoError(t, err)
	assert.JSONEq(t, string(other.Content), string(got.Content))
	got.Content = other.Content
	assert.Equal(t, other, got)
	assert.Equal(t, "Body TSK-1\n", e.col(t, other.ID, "text"))
	assert.Equal(t, "Body TSK-1\n", e.col(t, other.ID, "ref_text"))
	assert.Equal(t, 1, e.versionCount(t, other.ID))
	// only the live same-team doc becomes a link, once
	assert.Equal(t, "1", e.col(t, other.ID, "(SELECT count(*) FROM wb_doc_links WHERE source_doc_id = wb_docs.id)"))
	assert.Equal(t, target.ID, e.col(t, other.ID, "(SELECT target_doc_id FROM wb_doc_links WHERE source_doc_id = wb_docs.id)"))

	// empty content defaults to an empty doc; no title is allowed
	empty := &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, CreatedBy: e.user}}
	require.NoError(t, e.s.CreateDoc(e.ctx, empty))
	assert.JSONEq(t, emptyDocContent, string(empty.Content))
	assert.Equal(t, "", empty.Title)
	assert.Equal(t, 3.0, empty.SortOrder)

	// a link to a doc in another team is dropped, and a self link cannot exist yet
	foreign := newDocEnv(t)
	fd := foreign.doc(t, "f", "")
	d := &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, CreatedBy: e.user}, Content: pm("x", fd.ID)}
	require.NoError(t, e.s.CreateDoc(e.ctx, d))
	assert.Equal(t, "0", e.col(t, d.ID, "(SELECT count(*) FROM wb_doc_links WHERE source_doc_id = wb_docs.id)"))
}

func TestDocCreateValidation(t *testing.T) {
	e := newDocEnv(t)
	mk := func(mut func(d *Doc)) error {
		d := &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, CreatedBy: e.user}, Content: pm("x")}
		mut(d)
		return e.s.CreateDoc(e.ctx, d)
	}
	assert.ErrorIs(t, mk(func(d *Doc) { d.Title = strings.Repeat("a", 257) }), ErrInvalid)
	assert.ErrorIs(t, mk(func(d *Doc) { d.Title = "a\x00" }), ErrInvalid)
	assert.NoError(t, mk(func(d *Doc) { d.Title = strings.Repeat("é", 256) }))
	assert.ErrorIs(t, mk(func(d *Doc) { d.Content = json.RawMessage(`[]`) }), ErrInvalid)
	assert.ErrorIs(t, mk(func(d *Doc) { d.Content = json.RawMessage(`{"type":"x"}`) }), ErrInvalid)
	assert.ErrorIs(t, mk(func(d *Doc) { d.TeamspaceID = "bad" }), ErrInvalid)
	assert.ErrorIs(t, mk(func(d *Doc) { d.CreatedBy = "" }), ErrInvalid)
	assert.ErrorIs(t, mk(func(d *Doc) { d.TeamspaceID = model.NewId() }), ErrNotFound)
	assert.ErrorIs(t, mk(func(d *Doc) { d.ParentID = "bad" }), ErrInvalid)
	assert.ErrorIs(t, mk(func(d *Doc) { d.ParentID = model.NewId() }), ErrInvalid)
	assert.Equal(t, 1, countRows(t, e.s, "wb_docs"))
	// a deleted teamspace is not found
	ts := e.teamspace(t, "Gone")
	require.NoError(t, e.s.DeleteTeamspace(e.ctx, ts.ID))
	assert.ErrorIs(t, mk(func(d *Doc) { d.TeamspaceID = ts.ID }), ErrNotFound)
}

func TestDocPatchBaseVersionAndNoop(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	one, two := int64(1), int64(2)
	body := pm("changed")

	_, _, err := e.patch(t, d, e.user, DocPatch{Title: str("b")})
	assert.ErrorIs(t, err, ErrInvalid, "base_version required")
	_, _, err = e.patch(t, d, e.user, DocPatch{Content: &body})
	assert.ErrorIs(t, err, ErrInvalid)
	_, _, err = e.patch(t, d, e.user, DocPatch{Title: str("b"), BaseVersion: &two})
	assert.ErrorIs(t, err, ErrConflict)
	_, _, err = e.patch(t, d, e.user, DocPatch{Title: str("a"), BaseVersion: &two})
	assert.ErrorIs(t, err, ErrConflict, "a stale base conflicts even without a change")
	got, _ := e.s.GetDoc(e.ctx, d.ID)
	assert.Equal(t, "a", got.Title)
	assert.Equal(t, int64(1), got.Version)
	assert.Equal(t, 1, e.versionCount(t, d.ID))

	time.Sleep(2 * time.Millisecond)
	// no-op: same title and equivalent content (key order differs)
	same := json.RawMessage(`{"content":[{"content":[{"marks":[],"text":"a","type":"text"}],"type":"paragraph"}],"type":"doc"}`)
	p, old, err := e.patch(t, d, e.user, DocPatch{Title: str(" a "), Content: &same, BaseVersion: &one})
	require.NoError(t, err)
	assert.Equal(t, int64(1), p.Version)
	assert.Equal(t, d.UpdateAt, p.UpdateAt)
	assert.Equal(t, "a\n", old)
	assert.Equal(t, 1, e.versionCount(t, d.ID))

	// empty patch
	p, _, err = e.patch(t, d, e.user, DocPatch{})
	require.NoError(t, err)
	assert.Equal(t, d.UpdateAt, p.UpdateAt)

	// a real change bumps the version, text, ref_text, and reports the old ref_text
	p, old, err = e.patch(t, d, e.user, DocPatch{Title: str("b"), Content: &body, BaseVersion: &one})
	require.NoError(t, err)
	assert.Equal(t, int64(2), p.Version)
	assert.Equal(t, "b", p.Title)
	assert.Greater(t, p.UpdateAt, d.UpdateAt)
	assert.Equal(t, "a\n", old)
	assert.Equal(t, "changed\n", e.col(t, d.ID, "text"))
	assert.Equal(t, "changed\n", e.col(t, d.ID, "ref_text"))

	// the old base now conflicts
	_, _, err = e.patch(t, d, e.user, DocPatch{Title: str("c"), BaseVersion: &one})
	assert.ErrorIs(t, err, ErrConflict)

	_, _, err = e.patch(t, d, e.user, DocPatch{Title: str(strings.Repeat("a", 257)), BaseVersion: &two})
	assert.ErrorIs(t, err, ErrInvalid)
	bad := json.RawMessage(`{"type":"nope"}`)
	_, _, err = e.patch(t, d, e.user, DocPatch{Content: &bad, BaseVersion: &two})
	assert.ErrorIs(t, err, ErrInvalid)
	_, _, _, err = e.s.PatchDoc(e.ctx, model.NewId(), e.user, DocPatch{})
	assert.ErrorIs(t, err, ErrNotFound)
	_, _, _, err = e.s.PatchDoc(e.ctx, d.ID, "", DocPatch{})
	assert.ErrorIs(t, err, ErrInvalid)
}

func TestDocTemplateFlagAndSortKeepVersion(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	time.Sleep(2 * time.Millisecond)
	yes := true
	p, _, err := e.patch(t, d, e.user, DocPatch{IsTemplate: &yes})
	require.NoError(t, err)
	assert.True(t, p.IsTemplate)
	assert.Equal(t, int64(1), p.Version)
	assert.Greater(t, p.UpdateAt, d.UpdateAt)
	assert.Equal(t, 1, e.versionCount(t, d.ID))
	so := 7.5
	p2, _, err := e.patch(t, d, e.user, DocPatch{SortOrder: &so, IsTemplate: &yes})
	require.NoError(t, err)
	assert.Equal(t, 7.5, p2.SortOrder)
	assert.Equal(t, int64(1), p2.Version)
	q, _, err := e.patch(t, d, e.user, DocPatch{SortOrder: &so, IsTemplate: &yes})
	require.NoError(t, err)
	assert.Equal(t, p2.UpdateAt, q.UpdateAt, "same values do not bump")
}

func TestDocSnapshotRules(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	save := func(actor, text string, base int64) *Doc {
		c := pm(text)
		p, _, err := e.patch(t, d, actor, DocPatch{Content: &c, BaseVersion: &base})
		require.NoError(t, err)
		return p
	}
	// same author within 10 minutes overwrites the latest row
	p := save(e.user, "v2", 1)
	assert.Equal(t, int64(2), p.Version)
	assert.Equal(t, 1, e.versionCount(t, d.ID))
	vs, err := e.s.ListVersions(e.ctx, d.ID)
	require.NoError(t, err)
	require.Len(t, vs, 1)
	assert.Equal(t, int64(2), vs[0].Version)
	v, err := e.s.GetVersion(e.ctx, d.ID, vs[0].ID)
	require.NoError(t, err)
	assert.Contains(t, string(v.Content), "v2")

	// another author adds a row
	other := model.NewId()
	save(other, "v3", 2)
	assert.Equal(t, 2, e.versionCount(t, d.ID))
	// the other author again, within the window, overwrites
	save(other, "v4", 3)
	assert.Equal(t, 2, e.versionCount(t, d.ID))
	// back to the first author adds one
	save(e.user, "v5", 4)
	assert.Equal(t, 3, e.versionCount(t, d.ID))

	// a latest row older than 10 minutes starts a new row even for the same author
	_, err = e.s.db.Exec(`UPDATE wb_doc_versions SET create_at = create_at - $2 WHERE doc_id = $1`, d.ID, int64(11*60*1000))
	require.NoError(t, err)
	save(e.user, "v6", 5)
	assert.Equal(t, 4, e.versionCount(t, d.ID))
	// just under the window still coalesces
	_, err = e.s.db.Exec(`UPDATE wb_doc_versions SET create_at = create_at - $2 WHERE doc_id = $1 AND version = 6`, d.ID, int64(9*60*1000))
	require.NoError(t, err)
	save(e.user, "v7", 6)
	assert.Equal(t, 4, e.versionCount(t, d.ID))

	vs, err = e.s.ListVersions(e.ctx, d.ID)
	require.NoError(t, err)
	assert.Equal(t, int64(7), vs[0].Version, "newest first")
	for i := 1; i < len(vs); i++ {
		assert.GreaterOrEqual(t, vs[i-1].CreateAt, vs[i].CreateAt)
	}
	assert.Nil(t, vs[0].Content)
}

func TestDocVersionsPruneToFifty(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	other := model.NewId()
	for i := 2; i <= 60; i++ {
		actor := e.user
		if i%2 == 0 {
			actor = other // alternating authors: every save is a new row
		}
		c := pm(fmt.Sprintf("v%d", i))
		base := int64(i - 1)
		_, _, err := e.patch(t, d, actor, DocPatch{Content: &c, BaseVersion: &base})
		require.NoError(t, err)
	}
	assert.Equal(t, 50, e.versionCount(t, d.ID))
	vs, err := e.s.ListVersions(e.ctx, d.ID)
	require.NoError(t, err)
	require.Len(t, vs, 50)
	assert.Equal(t, int64(60), vs[0].Version)
	assert.Equal(t, int64(11), vs[49].Version)
}

func TestDocVersionsAccess(t *testing.T) {
	e := newDocEnv(t)
	a, b := e.doc(t, "a", ""), e.doc(t, "b", "")
	vs, err := e.s.ListVersions(e.ctx, a.ID)
	require.NoError(t, err)
	require.Len(t, vs, 1)
	_, err = e.s.GetVersion(e.ctx, b.ID, vs[0].ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.GetVersion(e.ctx, a.ID, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.ListVersions(e.ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.DeleteDoc(e.ctx, a.ID)
	require.NoError(t, err)
	_, err = e.s.ListVersions(e.ctx, a.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.GetVersion(e.ctx, a.ID, vs[0].ID)
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestDocLinksReplacedOnContentChange(t *testing.T) {
	e := newDocEnv(t)
	t1, t2 := e.doc(t, "t1", ""), e.doc(t, "t2", "")
	d := &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, CreatedBy: e.user}, Content: pm("x", t1.ID)}
	require.NoError(t, e.s.CreateDoc(e.ctx, d))
	links := func() []string {
		rows, err := e.s.db.Query(`SELECT target_doc_id FROM wb_doc_links WHERE source_doc_id=$1 ORDER BY 1`, d.ID)
		require.NoError(t, err)
		defer rows.Close()
		var out []string
		for rows.Next() {
			var s string
			require.NoError(t, rows.Scan(&s))
			out = append(out, s)
		}
		return out
	}
	assert.Equal(t, []string{t1.ID}, links())
	c := pm("y", t2.ID, d.ID) // a self link is ignored
	base := int64(1)
	_, _, err := e.patch(t, d, e.user, DocPatch{Content: &c, BaseVersion: &base})
	require.NoError(t, err)
	assert.Equal(t, []string{t2.ID}, links())
	c = pm("z")
	base = 2
	_, _, err = e.patch(t, d, e.user, DocPatch{Content: &c, BaseVersion: &base})
	require.NoError(t, err)
	assert.Empty(t, links())
}

func TestDocTreeDepthAndParents(t *testing.T) {
	e := newDocEnv(t)
	parent := ""
	var chain []*Doc
	for i := 1; i <= 10; i++ {
		d := e.doc(t, fmt.Sprintf("l%d", i), parent)
		chain = append(chain, d)
		parent = d.ID
	}
	deep := &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, ParentID: parent, CreatedBy: e.user}}
	assert.ErrorIs(t, e.s.CreateDoc(e.ctx, deep), ErrInvalid, "depth 11")

	// parent in another teamspace
	ts2 := e.teamspace(t, "Other")
	cross := &Doc{DocMeta: DocMeta{TeamspaceID: ts2.ID, ParentID: chain[0].ID, CreatedBy: e.user}}
	assert.ErrorIs(t, e.s.CreateDoc(e.ctx, cross), ErrInvalid)

	// deleted parent
	gone := e.doc(t, "gone", "")
	_, err := e.s.DeleteDoc(e.ctx, gone.ID)
	require.NoError(t, err)
	assert.ErrorIs(t, e.s.CreateDoc(e.ctx, &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, ParentID: gone.ID, CreatedBy: e.user}}), ErrInvalid)

	// cycle and self parent
	mv := func(d *Doc, parent string) error {
		_, _, err := e.patch(t, d, e.user, DocPatch{ParentID: &parent})
		return err
	}
	assert.ErrorIs(t, mv(chain[0], chain[9].ID), ErrInvalid, "cycle")
	assert.ErrorIs(t, mv(chain[0], chain[0].ID), ErrInvalid, "self")
	assert.ErrorIs(t, mv(chain[3], chain[5].ID), ErrInvalid)

	// moving a leaf under a deep parent, or a deep subtree under another, respects depth
	leaf := e.doc(t, "leaf", "")
	assert.ErrorIs(t, mv(leaf, chain[9].ID), ErrInvalid, "leaf under depth 10 would be 11")
	assert.NoError(t, mv(leaf, chain[8].ID), "depth 10 is fine")
	root2 := e.doc(t, "root2", "")
	assert.ErrorIs(t, mv(chain[0], root2.ID), ErrInvalid, "subtree of height 10 under a root would be 11")
	assert.ErrorIs(t, mv(root2, model.NewId()), ErrInvalid)
	assert.ErrorIs(t, mv(root2, "bad"), ErrInvalid)

	// nothing moved
	got, _ := e.s.GetDoc(e.ctx, chain[0].ID)
	assert.Equal(t, "", got.ParentID)
}

func TestDocMoveHappyPath(t *testing.T) {
	e := newDocEnv(t)
	a, b := e.doc(t, "a", ""), e.doc(t, "b", "")
	c1 := e.doc(t, "c1", b.ID)
	time.Sleep(2 * time.Millisecond)
	p, _, err := e.patch(t, a, e.user, DocPatch{ParentID: &b.ID})
	require.NoError(t, err)
	assert.Equal(t, b.ID, p.ParentID)
	assert.Equal(t, c1.SortOrder+1, p.SortOrder, "appended after its new siblings")
	assert.Equal(t, int64(1), p.Version)
	assert.Greater(t, p.UpdateAt, a.UpdateAt)
	// same parent again is a no-op
	q, _, err := e.patch(t, a, e.user, DocPatch{ParentID: &b.ID})
	require.NoError(t, err)
	assert.Equal(t, p.UpdateAt, q.UpdateAt)
	// back to the root with an explicit sort order
	root, so := "", 99.0
	r, _, err := e.patch(t, a, e.user, DocPatch{ParentID: &root, SortOrder: &so})
	require.NoError(t, err)
	assert.Equal(t, "", r.ParentID)
	assert.Equal(t, 99.0, r.SortOrder)
}

func TestDocDeleteSubtreeCleansUp(t *testing.T) {
	e := newDocEnv(t)
	root := e.doc(t, "root", "")
	child := e.doc(t, "child", root.ID)
	grand := e.doc(t, "grand", child.ID)
	keep := e.doc(t, "keep", "")
	i := e.issue(t, "iss")
	for _, id := range []string{root.ID, grand.ID, keep.ID} {
		_, err := e.s.db.Exec(`INSERT INTO wb_refs (issue_id, source_kind, source_id, team_id, create_at) VALUES ($1,'doc',$2,$3,1)`, i.ID, id, e.team)
		require.NoError(t, err)
		_, err = e.s.db.Exec(`INSERT INTO wb_inbox (id, user_id, kind, actor_id, create_at, doc_id) VALUES ($1,$2,'doc',$2,1,$3)`, model.NewId(), e.user, id)
		require.NoError(t, err)
	}
	_, err := e.s.db.Exec(`INSERT INTO wb_doc_links (target_doc_id, source_doc_id, create_at) VALUES ($1,$2,1), ($2,$1,1), ($3,$1,1)`, keep.ID, child.ID, root.ID)
	require.NoError(t, err)

	ids, err := e.s.DeleteDoc(e.ctx, root.ID)
	require.NoError(t, err)
	assert.ElementsMatch(t, []string{root.ID, child.ID, grand.ID}, ids)
	for _, id := range ids {
		_, err := e.s.GetDoc(e.ctx, id)
		assert.ErrorIs(t, err, ErrNotFound)
	}
	_, err = e.s.GetDoc(e.ctx, keep.ID)
	assert.NoError(t, err)
	assert.Equal(t, 1, countRows(t, e.s, "wb_refs"))
	assert.Equal(t, 1, countRows(t, e.s, "wb_inbox"))
	var n int
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_doc_links WHERE source_doc_id = ANY($1)`, fmt.Sprintf("{%s,%s,%s}", root.ID, child.ID, grand.ID)).Scan(&n))
	assert.Zero(t, n, "outgoing links are gone")
	assert.Equal(t, 2, countRows(t, e.s, "wb_doc_links"), "links into deleted docs from a live source remain")

	_, err = e.s.DeleteDoc(e.ctx, root.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.DeleteDoc(e.ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
	// deleting a middle doc keeps its parent and detaches only its subtree
	a := e.doc(t, "a", "")
	b := e.doc(t, "b", a.ID)
	ids, err = e.s.DeleteDoc(e.ctx, b.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{b.ID}, ids)
	_, err = e.s.GetDoc(e.ctx, a.ID)
	assert.NoError(t, err)
	// soft-deleted docs cannot be patched
	_, _, _, err = e.s.PatchDoc(e.ctx, b.ID, e.user, DocPatch{})
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestListTeamDocs(t *testing.T) {
	e := newDocEnv(t)
	empty, err := e.s.ListTeamDocs(e.ctx, model.NewId(), e.user)
	require.NoError(t, err)
	assert.NotNil(t, empty.Teamspaces)
	assert.NotNil(t, empty.Docs)
	assert.NotNil(t, empty.Starred)
	assert.Empty(t, empty.Docs)

	ts2 := e.teamspace(t, "Alpha")
	a := e.doc(t, "a", "")
	b := e.doc(t, "b", a.ID)
	c := e.doc(t, "c", "")
	d2 := &Doc{DocMeta: DocMeta{TeamspaceID: ts2.ID, Title: "z", CreatedBy: e.user}}
	require.NoError(t, e.s.CreateDoc(e.ctx, d2))
	gone := e.doc(t, "gone", "")
	_, err = e.s.DeleteDoc(e.ctx, gone.ID)
	require.NoError(t, err)
	other := newDocEnv(t)
	other.doc(t, "other", "")

	star := func(user, doc string) {
		_, err := e.s.db.Exec(`INSERT INTO wb_doc_stars (user_id, doc_id, create_at) VALUES ($1,$2,1)`, user, doc)
		require.NoError(t, err)
	}
	star(e.user, c.ID)
	star(e.user, gone.ID)
	star(model.NewId(), a.ID)

	nav, err := e.s.ListTeamDocs(e.ctx, e.team, e.user)
	require.NoError(t, err)
	require.Len(t, nav.Teamspaces, 2)
	assert.Equal(t, "Alpha", nav.Teamspaces[0].Name)
	assert.Equal(t, "General", nav.Teamspaces[1].Name)
	var titles []string
	for _, m := range nav.Docs {
		titles = append(titles, m.Title)
	}
	assert.ElementsMatch(t, []string{"a", "b", "c", "z"}, titles)
	assert.Equal(t, []string{c.ID}, nav.Starred)
	// ordered by teamspace, parent, sort order
	for i := 1; i < len(nav.Docs); i++ {
		p, q := nav.Docs[i-1], nav.Docs[i]
		if p.TeamspaceID == q.TeamspaceID && p.ParentID == q.ParentID {
			assert.LessOrEqual(t, p.SortOrder, q.SortOrder)
		}
		assert.LessOrEqual(t, p.TeamspaceID, q.TeamspaceID)
	}
	_ = b
	raw, err := json.Marshal(nav.Docs[0])
	require.NoError(t, err)
	assert.NotContains(t, string(raw), `"content"`)
	assert.NotContains(t, string(raw), `"text"`)
}

func TestPatchReportsWhetherItWrote(t *testing.T) {
	e := newDocEnv(t)
	// teamspace
	_, changed, err := e.s.PatchTeamspace(e.ctx, e.ts.ID, TeamspacePatch{Name: str("Renamed")})
	require.NoError(t, err)
	assert.True(t, changed)
	_, changed, err = e.s.PatchTeamspace(e.ctx, e.ts.ID, TeamspacePatch{Name: str("Renamed")})
	require.NoError(t, err)
	assert.False(t, changed)
	_, changed, _ = e.s.PatchTeamspace(e.ctx, e.ts.ID, TeamspacePatch{})
	assert.False(t, changed)

	// doc: a change in the same millisecond as the last write still reports changed
	d := e.doc(t, "a", "")
	yes, no := true, false
	_, _, changed, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{IsTemplate: &yes})
	require.NoError(t, err)
	assert.True(t, changed)
	_, _, changed, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{IsTemplate: &no})
	require.NoError(t, err)
	assert.True(t, changed)
	_, _, changed, err = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{IsTemplate: &no})
	require.NoError(t, err)
	assert.False(t, changed)
	_, _, changed, _ = e.s.PatchDoc(e.ctx, d.ID, e.user, DocPatch{})
	assert.False(t, changed)

	// comment: reports the message as it was in the transaction
	c, err := e.s.CreateComment(e.ctx, d.ID, e.user, "one")
	require.NoError(t, err)
	_, prev, changed, err := e.s.PatchComment(e.ctx, c.ID, "two")
	require.NoError(t, err)
	assert.True(t, changed)
	assert.Equal(t, "one", prev)
	_, prev, changed, err = e.s.PatchComment(e.ctx, c.ID, "two")
	require.NoError(t, err)
	assert.False(t, changed)
	assert.Equal(t, "two", prev)
	_, _, _, err = e.s.PatchComment(e.ctx, model.NewId(), "x")
	assert.ErrorIs(t, err, ErrNotFound)
}
