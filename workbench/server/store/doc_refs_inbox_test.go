package store

import (
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestReplaceRefsAcceptsDocSource(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	i := e.issue(t, "x")
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "doc", d.ID, e.team, "", []string{i.ID}))
	rs, err := e.s.ListBacklinks(e.ctx, i.ID)
	require.NoError(t, err)
	require.Len(t, rs, 1)
	assert.Equal(t, "doc", rs[0].SourceKind)
	assert.Equal(t, d.ID, rs[0].SourceID)

	assert.ErrorIs(t, e.s.ReplaceRefs(e.ctx, "other", d.ID, e.team, "", []string{i.ID}), ErrInvalid)
	assert.ErrorIs(t, e.s.ReplaceRefs(e.ctx, "doc", "bad", e.team, "", nil), ErrInvalid)
	assert.ErrorIs(t, e.s.DeleteRefsBySource(e.ctx, "other", d.ID), ErrInvalid)
	require.NoError(t, e.s.DeleteRefsBySource(e.ctx, "doc", d.ID))
	rs, _ = e.s.ListBacklinks(e.ctx, i.ID)
	assert.Empty(t, rs)
}

func TestBacklinksHideDeletedDocs(t *testing.T) {
	e := newDocEnv(t)
	i := e.issue(t, "x")
	live, gone, inDeadTeamspace := e.doc(t, "live", ""), e.doc(t, "gone", ""), e.doc(t, "dead ts", "")
	post := model.NewId()
	for _, id := range []string{live.ID, gone.ID, inDeadTeamspace.ID} {
		require.NoError(t, e.s.ReplaceRefs(e.ctx, "doc", id, e.team, "", []string{i.ID}))
	}
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", post, e.team, model.NewId(), []string{i.ID}))
	src := e.issue(t, "other issue")
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "issue", src.ID, e.team, "", []string{i.ID}))
	rs, err := e.s.ListBacklinks(e.ctx, i.ID)
	require.NoError(t, err)
	assert.Len(t, rs, 5)

	// a soft-deleted doc drops out (DeleteDoc also removes the ref; force the row back)
	_, err = e.s.DeleteDoc(e.ctx, gone.ID)
	require.NoError(t, err)
	_, err = e.s.db.Exec(`INSERT INTO wb_refs (issue_id, source_kind, source_id, team_id, create_at) VALUES ($1,'doc',$2,$3,1)`, i.ID, gone.ID, e.team)
	require.NoError(t, err)
	// a doc in a deleted teamspace drops out
	_, err = e.s.db.Exec(`UPDATE wb_teamspaces SET delete_at = 1 WHERE id = (SELECT teamspace_id FROM wb_docs WHERE id = $1)`, inDeadTeamspace.ID)
	require.NoError(t, err)
	// (the live doc shares that teamspace, so it is hidden too; make a second teamspace for it)
	rs, err = e.s.ListBacklinks(e.ctx, i.ID)
	require.NoError(t, err)
	kinds := map[string]int{}
	for _, r := range rs {
		kinds[r.SourceKind]++
		assert.NotEqual(t, gone.ID, r.SourceID)
	}
	assert.Equal(t, map[string]int{"post": 1, "issue": 1}, kinds, "all docs share the deleted teamspace here")

	// a doc ref whose doc row does not exist is hidden as well
	_, err = e.s.db.Exec(`INSERT INTO wb_refs (issue_id, source_kind, source_id, team_id, create_at) VALUES ($1,'doc',$2,$3,1)`, i.ID, model.NewId(), e.team)
	require.NoError(t, err)
	rs, _ = e.s.ListBacklinks(e.ctx, i.ID)
	assert.Len(t, rs, 2)
}

func TestBacklinksLiveDocShown(t *testing.T) {
	e := newDocEnv(t)
	i := e.issue(t, "x")
	d := e.doc(t, "live", "")
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "doc", d.ID, e.team, "", []string{i.ID}))
	ts2 := e.teamspace(t, "Second")
	d2 := &Doc{DocMeta: DocMeta{TeamspaceID: ts2.ID, Title: "other ts", CreatedBy: e.user}}
	require.NoError(t, e.s.CreateDoc(e.ctx, d2))
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "doc", d2.ID, e.team, "", []string{i.ID}))
	_, err := e.s.db.Exec(`UPDATE wb_teamspaces SET delete_at = 1 WHERE id = $1`, ts2.ID)
	require.NoError(t, err)
	rs, err := e.s.ListBacklinks(e.ctx, i.ID)
	require.NoError(t, err)
	require.Len(t, rs, 1)
	assert.Equal(t, d.ID, rs[0].SourceID)
}

func docItem(team, user, actor, doc, snippet string) *InboxItem {
	return &InboxItem{Kind: "doc", TeamID: team, UserID: user, ActorID: actor, DocID: doc, Snippet: snippet}
}

func TestAddDocItemsAndList(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Roadmap", "")
	u1, u2, actor := model.NewId(), model.NewId(), model.NewId()

	got, err := e.s.AddDocItems(e.ctx, nil)
	require.NoError(t, err)
	assert.Empty(t, got)

	long := strings.Repeat("é", 400)
	items := []*InboxItem{docItem(e.team, u1, actor, d.ID, "hello @u1"), docItem(e.team, u2, actor, d.ID, long)}
	got, err = e.s.AddDocItems(e.ctx, items)
	require.NoError(t, err)
	require.Len(t, got, 2)
	for _, it := range got {
		assert.True(t, model.IsValidId(it.ID))
		assert.NotZero(t, it.CreateAt)
	}
	assert.Len(t, []rune(got[1].Snippet), 300)

	list, err := e.s.ListInbox(e.ctx, u1, 0, 0)
	require.NoError(t, err)
	require.Len(t, list, 1)
	assert.Equal(t, "doc", list[0].Kind)
	assert.Equal(t, d.ID, list[0].DocID)
	assert.Equal(t, "Roadmap", list[0].DocTitle)
	assert.Equal(t, "hello @u1", list[0].Snippet)
	assert.Equal(t, actor, list[0].ActorID)
	assert.Equal(t, "", list[0].IssueKey)
	assert.Equal(t, 0, int(list[0].ReadAt))

	n, err := e.s.UnreadCount(e.ctx, u1)
	require.NoError(t, err)
	assert.Equal(t, 1, n)
	require.NoError(t, e.s.MarkRead(e.ctx, u1, []string{list[0].ID}))
	n, _ = e.s.UnreadCount(e.ctx, u1)
	assert.Equal(t, 0, n)
	list, _ = e.s.ListInbox(e.ctx, u1, 0, 0)
	assert.NotZero(t, list[0].ReadAt)

	// the title follows a rename; deleting the doc removes its items
	title := "Renamed"
	base := int64(1)
	_, _, err = e.patch(t, d, e.user, DocPatch{Title: &title, BaseVersion: &base})
	require.NoError(t, err)
	list, _ = e.s.ListInbox(e.ctx, u2, 0, 0)
	assert.Equal(t, "Renamed", list[0].DocTitle)
	_, err = e.s.DeleteDoc(e.ctx, d.ID)
	require.NoError(t, err)
	list, _ = e.s.ListInbox(e.ctx, u2, 0, 0)
	assert.Empty(t, list)
}

func TestAddDocItemsRejectsAtomically(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	u, actor := model.NewId(), model.NewId()
	good := func() *InboxItem { return docItem(e.team, u, actor, d.ID, "ok") }
	for name, mut := range map[string]func(*InboxItem){
		"kind":    func(i *InboxItem) { i.Kind = "mention" },
		"no kind": func(i *InboxItem) { i.Kind = "" },
		"doc":     func(i *InboxItem) { i.DocID = "" },
		"doc bad": func(i *InboxItem) { i.DocID = "x" },
		"team":    func(i *InboxItem) { i.TeamID = "" },
		"user":    func(i *InboxItem) { i.UserID = "bad" },
		"actor":   func(i *InboxItem) { i.ActorID = "" },
		"nul":     func(i *InboxItem) { i.Snippet = "a\x00" },
	} {
		bad := good()
		mut(bad)
		before := countRows(t, e.s, "wb_inbox")
		_, err := e.s.AddDocItems(e.ctx, []*InboxItem{good(), bad})
		assert.ErrorIs(t, err, ErrInvalid, name)
		assert.Equal(t, before, countRows(t, e.s, "wb_inbox"), name+": nothing written")
	}
}

func TestExistingInboxItemsUnaffectedByDocColumn(t *testing.T) {
	e := newDocEnv(t)
	u, actor := model.NewId(), model.NewId()
	post := model.NewId()
	_, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{{UserID: u, Kind: "mention", TeamID: e.team, ChannelID: model.NewId(), PostID: post, RootID: "", ActorID: actor, Snippet: "hi"}})
	require.NoError(t, err)
	d := e.doc(t, "d", "")
	_, err = e.s.AddDocItems(e.ctx, []*InboxItem{docItem(e.team, u, actor, d.ID, "m")})
	require.NoError(t, err)
	list, err := e.s.ListInbox(e.ctx, u, 0, 0)
	require.NoError(t, err)
	require.Len(t, list, 2)
	kinds := map[string]*InboxItem{list[0].Kind: list[0], list[1].Kind: list[1]}
	assert.Equal(t, "", kinds["mention"].DocID)
	assert.Equal(t, "", kinds["mention"].DocTitle)
	assert.Equal(t, post, kinds["mention"].PostID)
	n, err := e.s.UnreadCount(e.ctx, u)
	require.NoError(t, err)
	assert.Equal(t, 2, n)
	require.NoError(t, e.s.MarkAllRead(e.ctx, u))
	n, _ = e.s.UnreadCount(e.ctx, u)
	assert.Equal(t, 0, n)
}

func TestAddDocItemsNilItemIsInvalid(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	before := countRows(t, e.s, "wb_inbox")
	_, err := e.s.AddDocItems(e.ctx, []*InboxItem{docItem(e.team, model.NewId(), model.NewId(), d.ID, "x"), nil})
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.AddDocItems(e.ctx, []*InboxItem{nil})
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Equal(t, before, countRows(t, e.s, "wb_inbox"))
}
