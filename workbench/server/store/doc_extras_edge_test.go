package store

import (
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- dx helpers ----

// dxRawDoc inserts a live doc directly (no links, no version row) and returns its id.
func dxRawDoc(t *testing.T, e *docEnv, tsID, teamID, title, text string, at int64) string {
	t.Helper()
	id := model.NewId()
	_, err := e.s.db.Exec(`INSERT INTO wb_docs (id, teamspace_id, team_id, title, content, text, ref_text, created_by, updated_by, create_at, update_at)
		VALUES ($1, $2, $3, $4, '{"type":"doc","content":[]}', $5, $5, $6, $6, $7, $7)`, id, tsID, teamID, title, text, e.user, at)
	require.NoError(t, err)
	return id
}

func dxRawLink(t *testing.T, e *docEnv, target, source string, at int64) {
	t.Helper()
	_, err := e.s.db.Exec(`INSERT INTO wb_doc_links (target_doc_id, source_doc_id, create_at) VALUES ($1, $2, $3)`, target, source, at)
	require.NoError(t, err)
}

func dxRawComment(t *testing.T, e *docEnv, id, docID string, at int64) {
	t.Helper()
	_, err := e.s.db.Exec(`INSERT INTO wb_doc_comments (id, doc_id, user_id, message, create_at, update_at) VALUES ($1, $2, $3, 'm', $4, $4)`, id, docID, e.user, at)
	require.NoError(t, err)
}

func dxKillTeamspace(t *testing.T, e *docEnv, tsID string) {
	t.Helper()
	// Forced state: DeleteTeamspace refuses while live docs remain.
	_, err := e.s.db.Exec(`UPDATE wb_teamspaces SET delete_at = 1 WHERE id = $1`, tsID)
	require.NoError(t, err)
}

func dxIDs(ms []*DocMeta) []string {
	out := []string{}
	for _, m := range ms {
		out = append(out, m.ID)
	}
	return out
}

func dxSearch(t *testing.T, e *docEnv, q string) []string {
	t.Helper()
	got, err := e.s.SearchDocs(e.ctx, e.team, q, 0, 0)
	require.NoError(t, err)
	require.NotNil(t, got)
	return dxIDs(got)
}

// ---- comments ----

func TestDxCommentEmojiBounds(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	ok := strings.Repeat("😀", 4000) // 16000 bytes, 4000 runes
	c, err := e.s.CreateComment(e.ctx, d.ID, e.user, ok)
	require.NoError(t, err, "exactly 4000 four-byte runes pass")
	got, err := e.s.GetComment(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, ok, got.Message)

	_, err = e.s.CreateComment(e.ctx, d.ID, e.user, ok+"😀")
	assert.ErrorIs(t, err, ErrInvalid, "4001 runes fail")

	_, _, _, err = e.s.PatchComment(e.ctx, c.ID, ok+"😀")
	assert.ErrorIs(t, err, ErrInvalid, "patch: 4001 runes fail")
	p, _, _, err := e.s.PatchComment(e.ctx, c.ID, strings.Repeat("😃", 4000))
	require.NoError(t, err, "patch: 4000 runes pass")
	assert.Equal(t, strings.Repeat("😃", 4000), p.Message)
}

func TestDxCommentTrimBeforeLength(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	body := strings.Repeat("a", 4000)
	c, err := e.s.CreateComment(e.ctx, d.ID, e.user, " \t\n"+body+"\r\n  ")
	require.NoError(t, err, "4000 runes plus surrounding whitespace pass")
	assert.Equal(t, body, c.Message)
	var stored string
	require.NoError(t, e.s.db.QueryRow(`SELECT message FROM wb_doc_comments WHERE id = $1`, c.ID).Scan(&stored))
	assert.Equal(t, body, stored, "the trimmed message is stored")

	// inner whitespace is kept
	c2, err := e.s.CreateComment(e.ctx, d.ID, e.user, "  a  \n  b  ")
	require.NoError(t, err)
	assert.Equal(t, "a  \n  b", c2.Message)

	for name, msg := range map[string]string{
		"spaces": "     ", "mixed": " \t\r\n\v\f ", "nbsp": "\u00a0\u00a0", "ideographic": "\u3000",
	} {
		_, err := e.s.CreateComment(e.ctx, d.ID, e.user, msg)
		assert.ErrorIs(t, err, ErrInvalid, name)
		_, _, _, err = e.s.PatchComment(e.ctx, c.ID, msg)
		assert.ErrorIs(t, err, ErrInvalid, "patch "+name)
	}
	assert.Equal(t, 2, countRows(t, e.s, "wb_doc_comments"))
}

func TestDxCommentArgumentOrder(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	_, err := e.s.CreateComment(e.ctx, d.ID, "bad", "x")
	assert.ErrorIs(t, err, ErrInvalid, "bad user id")
	_, err = e.s.CreateComment(e.ctx, "bad", "bad", "")
	assert.ErrorIs(t, err, ErrNotFound, "a bad doc id wins over every other error")
	_, err = e.s.CreateComment(e.ctx, "", e.user, "x")
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.GetComment(e.ctx, "bad")
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.GetComment(e.ctx, "")
	assert.ErrorIs(t, err, ErrNotFound)
	_, _, _, err = e.s.PatchComment(e.ctx, "bad", "x")
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.DeleteComment(e.ctx, "bad")
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.ListComments(e.ctx, "bad")
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.ListComments(e.ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
	assert.Equal(t, 0, countRows(t, e.s, "wb_doc_comments"))
}

func TestDxCommentLifecycleAfterDeletes(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	c, err := e.s.CreateComment(e.ctx, d.ID, e.user, "x")
	require.NoError(t, err)

	// deleted comment
	del, err := e.s.DeleteComment(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, int64(0), del.DeleteAt, "returned as it was before the delete")
	assert.Equal(t, "x", del.Message)
	var deleteAt int64
	var msg string
	require.NoError(t, e.s.db.QueryRow(`SELECT delete_at, message FROM wb_doc_comments WHERE id = $1`, c.ID).Scan(&deleteAt, &msg))
	assert.Positive(t, deleteAt, "soft delete")
	assert.Equal(t, "x", msg, "the row keeps its message")
	_, _, _, err = e.s.PatchComment(e.ctx, c.ID, "y")
	assert.ErrorIs(t, err, ErrNotFound, "patch on a deleted comment")
	_, _, _, err = e.s.PatchComment(e.ctx, c.ID, "x")
	assert.ErrorIs(t, err, ErrNotFound, "no-op patch on a deleted comment is still not found")
	_, err = e.s.DeleteComment(e.ctx, c.ID)
	assert.ErrorIs(t, err, ErrNotFound, "second delete")

	// comment whose doc is deleted
	c2, err := e.s.CreateComment(e.ctx, d.ID, e.user, "keep")
	require.NoError(t, err)
	_, err = e.s.DeleteDoc(e.ctx, d.ID)
	require.NoError(t, err)
	_, _, _, err = e.s.PatchComment(e.ctx, c2.ID, "changed")
	assert.ErrorIs(t, err, ErrNotFound, "patch after the doc is deleted")
	_, err = e.s.DeleteComment(e.ctx, c2.ID)
	assert.ErrorIs(t, err, ErrNotFound, "delete after the doc is deleted")
	require.NoError(t, e.s.db.QueryRow(`SELECT delete_at, message FROM wb_doc_comments WHERE id = $1`, c2.ID).Scan(&deleteAt, &msg))
	assert.Equal(t, int64(0), deleteAt, "rejected delete wrote nothing")
	assert.Equal(t, "keep", msg, "rejected patch wrote nothing")
}

func TestDxCommentInDeletedTeamspace(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	c, err := e.s.CreateComment(e.ctx, d.ID, e.user, "x")
	require.NoError(t, err)
	dxKillTeamspace(t, e, e.ts.ID)
	_, err = e.s.CreateComment(e.ctx, d.ID, e.user, "late")
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.ListComments(e.ctx, d.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.GetComment(e.ctx, c.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, _, _, err = e.s.PatchComment(e.ctx, c.ID, "y")
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.DeleteComment(e.ctx, c.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	assert.Equal(t, 1, countRows(t, e.s, "wb_doc_comments"))
}

func TestDxCommentNoopPatchKeepsRow(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	c, err := e.s.CreateComment(e.ctx, d.ID, e.user, "same")
	require.NoError(t, err)
	time.Sleep(3 * time.Millisecond)
	p, _, _, err := e.s.PatchComment(e.ctx, c.ID, "\tsame\n")
	require.NoError(t, err)
	assert.Equal(t, c.UpdateAt, p.UpdateAt)
	var ua int64
	require.NoError(t, e.s.db.QueryRow(`SELECT update_at FROM wb_doc_comments WHERE id = $1`, c.ID).Scan(&ua))
	assert.Equal(t, c.UpdateAt, ua, "no-op writes nothing")

	time.Sleep(3 * time.Millisecond)
	p, _, _, err = e.s.PatchComment(e.ctx, c.ID, "Same")
	require.NoError(t, err, "a case-only change is a change")
	assert.Greater(t, p.UpdateAt, c.UpdateAt)
	assert.Equal(t, c.CreateAt, p.CreateAt, "create_at is kept")
	got, err := e.s.GetComment(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, p, got)
}

func TestDxCommentTieOrderByID(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	ids := []string{model.NewId(), model.NewId(), model.NewId(), model.NewId()}
	for _, id := range ids {
		dxRawComment(t, e, id, d.ID, 100)
	}
	dxOld := strings.Repeat("z", 25) + "0"
	dxRawComment(t, e, dxOld, d.ID, 50) // older, sorts first despite its id
	sort.Strings(ids)
	want := append([]string{dxOld}, ids...)
	for i := 0; i < 3; i++ {
		list, err := e.s.ListComments(e.ctx, d.ID)
		require.NoError(t, err)
		got := []string{}
		for _, c := range list {
			got = append(got, c.ID)
		}
		assert.Equal(t, want, got, "create_at ties break by id, stable across calls")
	}
}

func TestDxCommentCapWhichOnes(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	_, err := e.s.db.Exec(`INSERT INTO wb_doc_comments (id, doc_id, user_id, message, create_at, update_at)
		SELECT lpad(g::text, 26, '0'), $1, $2, 'm' || g, g, g FROM generate_series(1, 250) g`, d.ID, e.user)
	require.NoError(t, err)
	// deleted comments do not use up the cap
	_, err = e.s.db.Exec(`UPDATE wb_doc_comments SET delete_at = 1 WHERE create_at <= 10`)
	require.NoError(t, err)
	list, err := e.s.ListComments(e.ctx, d.ID)
	require.NoError(t, err)
	require.Len(t, list, 200)
	// The cap keeps the NEWEST 200 live comments (create_at 51..250), returned
	// oldest first, so a newly posted comment on a busy doc is always listed.
	assert.Equal(t, int64(51), list[0].CreateAt)
	assert.Equal(t, int64(250), list[199].CreateAt)
	for i := 1; i < len(list); i++ {
		assert.Less(t, list[i-1].CreateAt, list[i].CreateAt, "oldest first")
	}
	c, err := e.s.CreateComment(e.ctx, d.ID, e.user, "brand new")
	require.NoError(t, err)
	list, err = e.s.ListComments(e.ctx, d.ID)
	require.NoError(t, err)
	found := false
	for _, x := range list {
		found = found || x.ID == c.ID
	}
	assert.True(t, found, "the newest comment is listed")
}

func TestDxCommentSQLInjectionLiteral(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	evil := `'); DELETE FROM wb_doc_comments; DROP TABLE wb_docs; -- \ % _ $1`
	c, err := e.s.CreateComment(e.ctx, d.ID, e.user, evil)
	require.NoError(t, err)
	got, err := e.s.GetComment(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, evil, got.Message)
	p, _, _, err := e.s.PatchComment(e.ctx, c.ID, evil+"'")
	require.NoError(t, err)
	assert.Equal(t, evil+"'", p.Message)
	assert.Equal(t, 1, countRows(t, e.s, "wb_doc_comments"))
	assert.Equal(t, 1, countRows(t, e.s, "wb_docs"))
}

// ---- stars ----

func TestDxStarConcurrentSameUser(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	var wg sync.WaitGroup
	errs := make(chan error, 10)
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			errs <- e.s.StarDoc(e.ctx, e.user, d.ID)
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		assert.NoError(t, err)
	}
	assert.Equal(t, 1, countRows(t, e.s, "wb_doc_stars"))
	nav, err := e.s.ListTeamDocs(e.ctx, e.team, e.user)
	require.NoError(t, err)
	assert.Equal(t, []string{d.ID}, nav.Starred)
}

func TestDxStarDeletedTeamspace(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	dxKillTeamspace(t, e, e.ts.ID)
	assert.ErrorIs(t, e.s.StarDoc(e.ctx, e.user, d.ID), ErrNotFound)
	assert.Equal(t, 0, countRows(t, e.s, "wb_doc_stars"))
	assert.NoError(t, e.s.UnstarDoc(e.ctx, e.user, d.ID))
}

func TestDxStarThenDeleteDoc(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	keep := e.doc(t, "b", "")
	require.NoError(t, e.s.StarDoc(e.ctx, e.user, d.ID))
	require.NoError(t, e.s.StarDoc(e.ctx, e.user, keep.ID))
	_, err := e.s.DeleteDoc(e.ctx, d.ID)
	require.NoError(t, err)
	nav, err := e.s.ListTeamDocs(e.ctx, e.team, e.user)
	require.NoError(t, err)
	assert.Equal(t, []string{keep.ID}, nav.Starred, "a deleted doc drops out of starred")
	// Note: the star row itself stays (DeleteDoc does not clear wb_doc_stars).
	assert.Equal(t, 2, countRows(t, e.s, "wb_doc_stars"))
	// starring the deleted doc again is refused; the existing row does not mask that
	assert.ErrorIs(t, e.s.StarDoc(e.ctx, e.user, d.ID), ErrNotFound)
	require.NoError(t, e.s.UnstarDoc(e.ctx, e.user, d.ID))
	assert.Equal(t, 1, countRows(t, e.s, "wb_doc_stars"))
}

func TestDxStarChildDeletedWithParent(t *testing.T) {
	e := newDocEnv(t)
	parent := e.doc(t, "p", "")
	child := e.doc(t, "c", parent.ID)
	require.NoError(t, e.s.StarDoc(e.ctx, e.user, child.ID))
	_, err := e.s.DeleteDoc(e.ctx, parent.ID)
	require.NoError(t, err)
	nav, err := e.s.ListTeamDocs(e.ctx, e.team, e.user)
	require.NoError(t, err)
	assert.Empty(t, nav.Starred, "subtree delete removes a starred child from starred")
	assert.ErrorIs(t, e.s.StarDoc(e.ctx, e.user, child.ID), ErrNotFound)
}

func TestDxStarValidationAndRestar(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	assert.ErrorIs(t, e.s.StarDoc(e.ctx, "bad", d.ID), ErrInvalid)
	assert.ErrorIs(t, e.s.StarDoc(e.ctx, "bad", "bad"), ErrInvalid, "user is checked first")
	assert.ErrorIs(t, e.s.StarDoc(e.ctx, e.user, ""), ErrNotFound)
	assert.NoError(t, e.s.UnstarDoc(e.ctx, "", ""), "unstar with junk ids is a no-op")
	assert.NoError(t, e.s.UnstarDoc(e.ctx, "bad", "bad"))
	require.NoError(t, e.s.StarDoc(e.ctx, e.user, d.ID))
	require.NoError(t, e.s.UnstarDoc(e.ctx, e.user, d.ID))
	require.NoError(t, e.s.StarDoc(e.ctx, e.user, d.ID), "star again after unstar")
	assert.Equal(t, 1, countRows(t, e.s, "wb_doc_stars"))
}

// ---- backlinks ----

func TestDxBacklinkCrossTeamSource(t *testing.T) {
	e := newDocEnv(t)
	target := e.doc(t, "target", "")
	team2 := model.NewId()
	ts2 := &Teamspace{TeamID: team2, Name: "Other", CreatedBy: e.user}
	require.NoError(t, e.s.CreateTeamspace(e.ctx, ts2))
	// CreateDoc refuses cross-team links, so the link is forced.
	foreign := &Doc{DocMeta: DocMeta{TeamspaceID: ts2.ID, Title: "foreign secret", CreatedBy: e.user}, Content: pm("x", target.ID)}
	require.NoError(t, e.s.CreateDoc(e.ctx, foreign))
	assert.Equal(t, 0, countRows(t, e.s, "wb_doc_links"), "CreateDoc drops the cross-team link")
	dxRawLink(t, e, target.ID, foreign.ID, 10)
	got, err := e.s.ListDocBacklinks(e.ctx, target.ID)
	require.NoError(t, err)
	// ListDocBacklinks filters on the target's team, so a forced cross-team
	// source is not listed.
	assert.Empty(t, dxIDs(got))
}

func TestDxBacklinkSelfLink(t *testing.T) {
	e := newDocEnv(t)
	target := e.doc(t, "target", "")
	self := &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, Title: "self", CreatedBy: e.user}}
	require.NoError(t, e.s.CreateDoc(e.ctx, self))
	_, _, _, err := e.s.PatchDoc(e.ctx, self.ID, e.user, DocPatch{Content: func() *json.RawMessage { c := pm("me", self.ID); return &c }(), BaseVersion: func() *int64 { v := int64(1); return &v }()})
	require.NoError(t, err)
	assert.Equal(t, 0, countRows(t, e.s, "wb_doc_links"), "the store never writes a self link")
	dxRawLink(t, e, target.ID, target.ID, 10)
	got, err := e.s.ListDocBacklinks(e.ctx, target.ID)
	require.NoError(t, err)
	// A forced self link is excluded.
	assert.Empty(t, dxIDs(got))
}

func TestDxBacklinkDeletedSources(t *testing.T) {
	e := newDocEnv(t)
	target := e.doc(t, "target", "")
	ts2 := e.teamspace(t, "Second")
	live := dxRawDoc(t, e, e.ts.ID, e.team, "live", "", 1)
	gone := dxRawDoc(t, e, e.ts.ID, e.team, "gone", "", 1)
	inDeadTS := dxRawDoc(t, e, ts2.ID, e.team, "dead ts", "", 1)
	dxRawLink(t, e, target.ID, live, 3)
	dxRawLink(t, e, target.ID, gone, 2)
	dxRawLink(t, e, target.ID, inDeadTS, 1)
	_, err := e.s.db.Exec(`UPDATE wb_docs SET delete_at = 5 WHERE id = $1`, gone) // link row left behind
	require.NoError(t, err)
	dxKillTeamspace(t, e, ts2.ID)
	got, err := e.s.ListDocBacklinks(e.ctx, target.ID)
	require.NoError(t, err)
	assert.Equal(t, []string{live}, dxIDs(got), "deleted source and source in a deleted teamspace are excluded")

	// target in a deleted teamspace
	dxKillTeamspace(t, e, e.ts.ID)
	_, err = e.s.ListDocBacklinks(e.ctx, target.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.ListDocBacklinks(e.ctx, "bad")
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.ListDocBacklinks(e.ctx, "")
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestDxBacklinkCapNewestFirst(t *testing.T) {
	e := newDocEnv(t)
	target := e.doc(t, "target", "")
	ids := make([]string, 60)
	for i := range ids {
		ids[i] = dxRawDoc(t, e, e.ts.ID, e.team, fmt.Sprintf("s%02d", i), "", 1)
		dxRawLink(t, e, target.ID, ids[i], int64(1000+i)) // ids[59] is newest
	}
	got, err := e.s.ListDocBacklinks(e.ctx, target.ID)
	require.NoError(t, err)
	require.Len(t, got, 50)
	want := []string{}
	for i := 59; i >= 10; i-- {
		want = append(want, ids[i])
	}
	assert.Equal(t, want, dxIDs(got), "the 50 newest links, newest first")
}

func TestDxBacklinkTieByID(t *testing.T) {
	e := newDocEnv(t)
	target := e.doc(t, "target", "")
	var ids []string
	for i := 0; i < 5; i++ {
		id := dxRawDoc(t, e, e.ts.ID, e.team, "s", "", 1)
		dxRawLink(t, e, target.ID, id, 7)
		ids = append(ids, id)
	}
	newest := dxRawDoc(t, e, e.ts.ID, e.team, "n", "", 1)
	dxRawLink(t, e, target.ID, newest, 8)
	sort.Strings(ids)
	got, err := e.s.ListDocBacklinks(e.ctx, target.ID)
	require.NoError(t, err)
	assert.Equal(t, append([]string{newest}, ids...), dxIDs(got))
}

// ---- search ----

func TestDxSearchTitleBeatsNewerText(t *testing.T) {
	e := newDocEnv(t)
	title := dxRawDoc(t, e, e.ts.ID, e.team, "Budget plan", "", 100)
	text := dxRawDoc(t, e, e.ts.ID, e.team, "notes", "the budget is tight", 900)
	both := dxRawDoc(t, e, e.ts.ID, e.team, "budget", "budget budget", 50)
	assert.Equal(t, []string{title, both, text}, dxSearch(t, e, "BUDGET"), "title matches first, then update_at DESC; a doc matching both appears once")
}

func TestDxSearchCodeBlockAndMarks(t *testing.T) {
	e := newDocEnv(t)
	cb := &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, Title: "code", CreatedBy: e.user},
		Content: json.RawMessage(`{"type":"doc","content":[{"type":"codeBlock","content":[{"type":"text","text":"func zebraHandler()"}]}]}`)}
	require.NoError(t, e.s.CreateDoc(e.ctx, cb))
	inline := &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, Title: "inline", CreatedBy: e.user},
		Content: json.RawMessage(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"quokkaVar","marks":[{"type":"code"}]}]}]}`)}
	require.NoError(t, e.s.CreateDoc(e.ctx, inline))
	assert.Equal(t, []string{cb.ID}, dxSearch(t, e, "zebrahandler"), "code-block text is searchable")
	assert.Equal(t, []string{inline.ID}, dxSearch(t, e, "quokka"), "inline code is searchable")
	// structure and attrs of content are not searched
	assert.Empty(t, dxSearch(t, e, "codeBlock"))
	assert.Empty(t, dxSearch(t, e, "paragraph"))
	assert.Empty(t, dxSearch(t, e, `"type"`))
	// paragraphs are joined by a newline, so q does not match across them
	two := &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, Title: "two", CreatedBy: e.user},
		Content: json.RawMessage(`{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"alpha"}]},{"type":"paragraph","content":[{"type":"text","text":"omega"}]}]}`)}
	require.NoError(t, e.s.CreateDoc(e.ctx, two))
	assert.Empty(t, dxSearch(t, e, "alphaomega"))
	assert.Equal(t, []string{two.ID}, dxSearch(t, e, "omega"))
}

func TestDxSearchLiteralEscapes(t *testing.T) {
	e := newDocEnv(t)
	a := dxRawDoc(t, e, e.ts.ID, e.team, `x\%_y\`, "", 10)
	b := dxRawDoc(t, e, e.ts.ID, e.team, `x%y`, "", 9)
	c := dxRawDoc(t, e, e.ts.ID, e.team, `xAy`, `C:\Users\me\`, 8)
	d := dxRawDoc(t, e, e.ts.ID, e.team, `x\\y`, "", 7)
	assert.Equal(t, []string{a}, dxSearch(t, e, `\%_y\`))
	assert.Equal(t, []string{a}, dxSearch(t, e, `y\`), "trailing backslash")
	assert.Equal(t, []string{a, b}, dxSearch(t, e, `%`))
	assert.Equal(t, []string{a}, dxSearch(t, e, `_`))
	assert.Equal(t, []string{d}, dxSearch(t, e, `\\`), "double backslash only matches a literal double backslash")
	assert.Equal(t, []string{c}, dxSearch(t, e, `C:\USERS\`), "Windows path in text, case-folded")
	assert.Empty(t, dxSearch(t, e, `x_y`), "underscore is not a wildcard")
	assert.Empty(t, dxSearch(t, e, `x%`+"Z"))
	assert.Empty(t, dxSearch(t, e, `\x`))
}

func TestDxSearchNonASCIICase(t *testing.T) {
	e := newDocEnv(t)
	ru := dxRawDoc(t, e, e.ts.ID, e.team, "Привет мир", "", 3)
	gr := dxRawDoc(t, e, e.ts.ID, e.team, "notes", "ΣΟΦΙΑ text", 2)
	fr := dxRawDoc(t, e, e.ts.ID, e.team, "École", "", 1)
	assert.Equal(t, []string{ru}, dxSearch(t, e, "ПРИВЕТ"))
	assert.Equal(t, []string{gr}, dxSearch(t, e, "σοφια"))
	assert.Equal(t, []string{fr}, dxSearch(t, e, "éCOLE"))
	emoji := dxRawDoc(t, e, e.ts.ID, e.team, "launch 🚀 day", "", 0)
	assert.Equal(t, []string{emoji}, dxSearch(t, e, "🚀"))
}

func TestDxSearchScopeAndTemplates(t *testing.T) {
	e := newDocEnv(t)
	ts2 := e.teamspace(t, "Second")
	live := dxRawDoc(t, e, e.ts.ID, e.team, "needle live", "", 5)
	dead := dxRawDoc(t, e, ts2.ID, e.team, "needle in dead ts", "", 6)
	dxKillTeamspace(t, e, ts2.ID)
	tpl := &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, Title: "needle template", IsTemplate: true, CreatedBy: e.user}}
	require.NoError(t, e.s.CreateDoc(e.ctx, tpl))
	got := dxSearch(t, e, "needle")
	assert.Equal(t, []string{tpl.ID, live}, got, "templates are found; a deleted teamspace's docs are not")
	assert.NotContains(t, got, dead)
	r, err := e.s.SearchDocs(e.ctx, e.team, "needle", 0, 0)
	require.NoError(t, err)
	assert.True(t, r[0].IsTemplate)

	// a valid but unknown team gives an empty non-nil slice
	r, err = e.s.SearchDocs(e.ctx, model.NewId(), "needle", 0, 0)
	require.NoError(t, err)
	assert.NotNil(t, r)
	assert.Empty(t, r)
}

func TestDxSearchResultOmitsBody(t *testing.T) {
	e := newDocEnv(t)
	d := &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, Title: "needle", CreatedBy: e.user}, Content: pm("secret body text")}
	require.NoError(t, e.s.CreateDoc(e.ctx, d))
	got, err := e.s.SearchDocs(e.ctx, e.team, "secret body", 0, 0)
	require.NoError(t, err)
	require.Len(t, got, 1)
	b, err := json.Marshal(got[0])
	require.NoError(t, err)
	var m map[string]any
	require.NoError(t, json.Unmarshal(b, &m))
	for _, k := range []string{"content", "text", "ref_text"} {
		_, has := m[k]
		assert.False(t, has, k)
	}
	assert.NotContains(t, string(b), "secret body")
	assert.Equal(t, d.ID, got[0].ID)
	assert.Equal(t, e.team, got[0].TeamID)
}

func TestDxSearchValidationBounds(t *testing.T) {
	e := newDocEnv(t)
	_, err := e.s.SearchDocs(e.ctx, e.team, strings.Repeat("😀", 256), 0, 0)
	assert.NoError(t, err, "256 four-byte runes pass")
	_, err = e.s.SearchDocs(e.ctx, e.team, strings.Repeat("😀", 257), 0, 0)
	assert.ErrorIs(t, err, ErrInvalid, "257 runes fail")
	_, err = e.s.SearchDocs(e.ctx, e.team, "   "+strings.Repeat("a", 256)+"\t\n", 0, 0)
	assert.NoError(t, err, "trimmed before the length check")
	for name, team := range map[string]string{"empty": "", "short": "abc"} {
		_, err = e.s.SearchDocs(e.ctx, team, "x", 0, 0)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	_, err = e.s.SearchDocs(e.ctx, "", "", 0, 0)
	assert.ErrorIs(t, err, ErrInvalid)
	for name, q := range map[string]string{"nul mid": "a\x00b", "nbsp only": "\u00a0", "newlines": "\n\n"} {
		_, err = e.s.SearchDocs(e.ctx, e.team, q, 0, 0)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
}

func TestDxSearchSQLInjection(t *testing.T) {
	e := newDocEnv(t)
	evil := `'; DROP TABLE wb_docs; SELECT '%`
	hit := dxRawDoc(t, e, e.ts.ID, e.team, "t", "before "+evil+" after", 1)
	dxRawDoc(t, e, e.ts.ID, e.team, "plain", "nothing", 2)
	assert.Equal(t, []string{hit}, dxSearch(t, e, evil))
	assert.Empty(t, dxSearch(t, e, `' OR '1'='1`))
	assert.Empty(t, dxSearch(t, e, `%' OR 1=1 --`))
	assert.Equal(t, 2, countRows(t, e.s, "wb_docs"))
}

func TestDxSearchPagingTiesStable(t *testing.T) {
	e := newDocEnv(t)
	var all []string
	for i := 0; i < 7; i++ {
		all = append(all, dxRawDoc(t, e, e.ts.ID, e.team, "tie", "", 42))
	}
	sort.Strings(all)
	full, err := e.s.SearchDocs(e.ctx, e.team, "tie", 0, 200)
	require.NoError(t, err)
	assert.Equal(t, all, dxIDs(full), "update_at ties break by id")
	var paged []string
	for p := 0; p < 4; p++ {
		r, err := e.s.SearchDocs(e.ctx, e.team, "tie", p, 2)
		require.NoError(t, err)
		paged = append(paged, dxIDs(r)...)
	}
	assert.Equal(t, all, paged, "pages concatenate to the full order, no gaps or repeats")
}

func TestDxSearchPerPageDefaultsAndCap(t *testing.T) {
	e := newDocEnv(t)
	_, err := e.s.db.Exec(`INSERT INTO wb_docs (id, teamspace_id, team_id, title, content, created_by, updated_by, create_at, update_at)
		SELECT lpad(g::text, 26, 'p'), $1, $2, 'hit ' || g, '{"type":"doc","content":[]}', $3, $3, g, g FROM generate_series(1, 205) g`, e.ts.ID, e.team, e.user)
	require.NoError(t, err)
	n := func(page, per int) int {
		r, err := e.s.SearchDocs(e.ctx, e.team, "hit", page, per)
		require.NoError(t, err)
		require.NotNil(t, r)
		return len(r)
	}
	assert.Equal(t, 60, n(0, 0), "default 60")
	assert.Equal(t, 60, n(1, -1))
	assert.Equal(t, 25, n(3, 0), "last default page")
	assert.Equal(t, 0, n(4, 0))
	assert.Equal(t, 200, n(0, 201), "capped at 200")
	assert.Equal(t, 200, n(0, 200))
	assert.Equal(t, 199, n(0, 199))
	assert.Equal(t, 5, n(1, 201), "page 1 of the capped size")
	assert.Equal(t, 0, n(int(^uint(0)>>1), 1), "overflow gives empty")
	assert.Equal(t, 0, n(int(^uint(0)>>1)/200+1, 200), "just past the overflow guard")
}

func TestDxSearchPerformance1000(t *testing.T) {
	e := newDocEnv(t)
	_, err := e.s.db.Exec(`INSERT INTO wb_docs (id, teamspace_id, team_id, title, content, text, created_by, updated_by, create_at, update_at)
		SELECT lpad(g::text, 26, 'f'), $1, $2, 'doc ' || g, '{"type":"doc","content":[]}',
			repeat('lorem ipsum dolor sit amet ', 40) || CASE WHEN g % 2 = 0 THEN ' common word ' ELSE '' END, $3, $3, g, g
		FROM generate_series(1, 1000) g`, e.ts.ID, e.team, e.user)
	require.NoError(t, err)
	start := time.Now()
	r, err := e.s.SearchDocs(e.ctx, e.team, "common", 0, 200)
	el := time.Since(start)
	require.NoError(t, err)
	assert.Len(t, r, 200)
	assert.Less(t, el, budget(2*time.Second), "search over 1000 docs")
	assert.Equal(t, "doc 1000", r[0].Title, "newest first among text matches")
}
