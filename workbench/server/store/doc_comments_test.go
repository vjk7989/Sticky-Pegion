package store

import (
	"strings"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDocCommentCRUD(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	c, err := e.s.CreateComment(e.ctx, d.ID, e.user, "  hello  ")
	require.NoError(t, err)
	assert.Equal(t, "hello", c.Message)
	assert.True(t, model.IsValidId(c.ID))
	got, err := e.s.GetComment(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, c, got)

	time.Sleep(2 * time.Millisecond)
	c2, err := e.s.CreateComment(e.ctx, d.ID, model.NewId(), "second")
	require.NoError(t, err)
	list, err := e.s.ListComments(e.ctx, d.ID)
	require.NoError(t, err)
	require.Len(t, list, 2)
	assert.Equal(t, c.ID, list[0].ID, "oldest first")
	assert.Equal(t, c2.ID, list[1].ID)

	p, _, _, err := e.s.PatchComment(e.ctx, c.ID, "edited")
	require.NoError(t, err)
	assert.Equal(t, "edited", p.Message)
	assert.GreaterOrEqual(t, p.UpdateAt, c.UpdateAt)
	time.Sleep(2 * time.Millisecond)
	same, _, _, err := e.s.PatchComment(e.ctx, c.ID, " edited ")
	require.NoError(t, err)
	assert.Equal(t, p.UpdateAt, same.UpdateAt, "no-op keeps update_at")

	del, err := e.s.DeleteComment(e.ctx, c.ID)
	require.NoError(t, err)
	assert.Equal(t, c.ID, del.ID)
	list, err = e.s.ListComments(e.ctx, d.ID)
	require.NoError(t, err)
	require.Len(t, list, 1)
	_, err = e.s.GetComment(e.ctx, c.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.DeleteComment(e.ctx, c.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, _, _, err = e.s.PatchComment(e.ctx, c.ID, "x")
	assert.ErrorIs(t, err, ErrNotFound)
	_, _, _, err = e.s.PatchComment(e.ctx, model.NewId(), "x")
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestDocCommentValidation(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	for name, msg := range map[string]string{"empty": "", "blank": " \n", "long": strings.Repeat("a", 4001), "nul": "a\x00", "utf8": "a\xff"} {
		_, err := e.s.CreateComment(e.ctx, d.ID, e.user, msg)
		assert.ErrorIs(t, err, ErrInvalid, name)
	}
	_, err := e.s.CreateComment(e.ctx, d.ID, "", "x")
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.CreateComment(e.ctx, d.ID, e.user, strings.Repeat("é", 4000))
	assert.NoError(t, err)
	c, err := e.s.CreateComment(e.ctx, d.ID, e.user, "ok")
	require.NoError(t, err)
	for _, msg := range []string{"", strings.Repeat("a", 4001), "a\x00"} {
		_, _, _, err = e.s.PatchComment(e.ctx, c.ID, msg)
		assert.ErrorIs(t, err, ErrInvalid)
	}
	got, _ := e.s.GetComment(e.ctx, c.ID)
	assert.Equal(t, "ok", got.Message)
}

func TestDocCommentOnDeletedDoc(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	c, err := e.s.CreateComment(e.ctx, d.ID, e.user, "x")
	require.NoError(t, err)
	_, err = e.s.DeleteDoc(e.ctx, d.ID)
	require.NoError(t, err)
	_, err = e.s.CreateComment(e.ctx, d.ID, e.user, "late")
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.CreateComment(e.ctx, model.NewId(), e.user, "x")
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.CreateComment(e.ctx, "bad", e.user, "x")
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.ListComments(e.ctx, d.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.GetComment(e.ctx, c.ID)
	assert.ErrorIs(t, err, ErrNotFound)
	_, _, _, err = e.s.PatchComment(e.ctx, c.ID, "y")
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.DeleteComment(e.ctx, c.ID)
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestDocCommentListEmptyAndCap(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	list, err := e.s.ListComments(e.ctx, d.ID)
	require.NoError(t, err)
	assert.NotNil(t, list)
	assert.Empty(t, list)
	_, err = e.s.db.Exec(`INSERT INTO wb_doc_comments (id, doc_id, user_id, message, create_at, update_at)
		SELECT md5(random()::text || g::text)::varchar(26), $1, $2, 'm', g, g FROM generate_series(1, 210) g`, d.ID, e.user)
	require.NoError(t, err)
	list, err = e.s.ListComments(e.ctx, d.ID)
	require.NoError(t, err)
	assert.Len(t, list, 200)
	assert.Equal(t, int64(11), list[0].CreateAt, "the newest 200 are kept")
}

func TestDocStar(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	u2 := model.NewId()
	require.NoError(t, e.s.StarDoc(e.ctx, e.user, d.ID))
	require.NoError(t, e.s.StarDoc(e.ctx, e.user, d.ID), "idempotent")
	require.NoError(t, e.s.StarDoc(e.ctx, u2, d.ID))
	assert.Equal(t, 2, countRows(t, e.s, "wb_doc_stars"))
	nav, err := e.s.ListTeamDocs(e.ctx, e.team, e.user)
	require.NoError(t, err)
	assert.Equal(t, []string{d.ID}, nav.Starred)

	require.NoError(t, e.s.UnstarDoc(e.ctx, e.user, d.ID))
	require.NoError(t, e.s.UnstarDoc(e.ctx, e.user, d.ID), "idempotent")
	require.NoError(t, e.s.UnstarDoc(e.ctx, e.user, model.NewId()))
	assert.Equal(t, 1, countRows(t, e.s, "wb_doc_stars"), "the other user's star stays")
	nav, _ = e.s.ListTeamDocs(e.ctx, e.team, u2)
	assert.Equal(t, []string{d.ID}, nav.Starred)
	nav, _ = e.s.ListTeamDocs(e.ctx, e.team, e.user)
	assert.Empty(t, nav.Starred)

	assert.ErrorIs(t, e.s.StarDoc(e.ctx, "", d.ID), ErrInvalid)
	assert.ErrorIs(t, e.s.StarDoc(e.ctx, e.user, model.NewId()), ErrNotFound)
	assert.ErrorIs(t, e.s.StarDoc(e.ctx, e.user, "bad"), ErrNotFound)
	_, err = e.s.DeleteDoc(e.ctx, d.ID)
	require.NoError(t, err)
	assert.ErrorIs(t, e.s.StarDoc(e.ctx, e.user, d.ID), ErrNotFound)
	assert.NoError(t, e.s.UnstarDoc(e.ctx, u2, d.ID), "unstar works on a deleted doc")
}

func TestDocBacklinks(t *testing.T) {
	e := newDocEnv(t)
	target := e.doc(t, "target", "")
	mk := func(title string) *Doc {
		d := &Doc{DocMeta: DocMeta{TeamspaceID: e.ts.ID, Title: title, CreatedBy: e.user}, Content: pm(title, target.ID)}
		require.NoError(t, e.s.CreateDoc(e.ctx, d))
		time.Sleep(2 * time.Millisecond)
		return d
	}
	s1, s2, s3 := mk("s1"), mk("s2"), mk("s3")
	none, err := e.s.ListDocBacklinks(e.ctx, s1.ID)
	require.NoError(t, err)
	assert.NotNil(t, none)
	assert.Empty(t, none)

	got, err := e.s.ListDocBacklinks(e.ctx, target.ID)
	require.NoError(t, err)
	require.Len(t, got, 3)
	assert.Equal(t, []string{s3.ID, s2.ID, s1.ID}, []string{got[0].ID, got[1].ID, got[2].ID}, "newest first")
	assert.Equal(t, "s3", got[0].Title)
	assert.Equal(t, e.ts.ID, got[0].TeamspaceID)

	_, err = e.s.DeleteDoc(e.ctx, s2.ID)
	require.NoError(t, err)
	got, err = e.s.ListDocBacklinks(e.ctx, target.ID)
	require.NoError(t, err)
	assert.Len(t, got, 2, "deleted sources are excluded")

	_, err = e.s.ListDocBacklinks(e.ctx, model.NewId())
	assert.ErrorIs(t, err, ErrNotFound)
	_, err = e.s.DeleteDoc(e.ctx, target.ID)
	require.NoError(t, err)
	_, err = e.s.ListDocBacklinks(e.ctx, target.ID)
	assert.ErrorIs(t, err, ErrNotFound)
}

func TestDocBacklinksCap(t *testing.T) {
	e := newDocEnv(t)
	target := e.doc(t, "target", "")
	src := e.doc(t, "src", "")
	_, err := e.s.db.Exec(`INSERT INTO wb_docs (id, teamspace_id, team_id, title, content, created_by, updated_by, create_at, update_at)
		SELECT md5(g::text)::varchar(26), $1, $2, 'b' || g, '{"type":"doc"}', $3, $3, 1, 1 FROM generate_series(1, 60) g`, e.ts.ID, e.team, e.user)
	require.NoError(t, err)
	_, err = e.s.db.Exec(`INSERT INTO wb_doc_links (target_doc_id, source_doc_id, create_at) SELECT $1, id, 5 FROM wb_docs WHERE title LIKE 'b%'`, target.ID)
	require.NoError(t, err)
	_ = src
	got, err := e.s.ListDocBacklinks(e.ctx, target.ID)
	require.NoError(t, err)
	assert.Len(t, got, 50)
}
