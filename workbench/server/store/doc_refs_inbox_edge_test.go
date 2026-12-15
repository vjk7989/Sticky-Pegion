package store

import (
	"encoding/json"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

// ---- helpers (dr prefix) ----

func drRefCount(t *testing.T, e *docEnv, kind, sourceID string) int {
	t.Helper()
	var n int
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_refs WHERE source_kind = $1 AND source_id = $2`, kind, sourceID).Scan(&n))
	return n
}

func drSetRefTime(t *testing.T, e *docEnv, kind, sourceID string, at int64) {
	t.Helper()
	_, err := e.s.db.Exec(`UPDATE wb_refs SET create_at = $3 WHERE source_kind = $1 AND source_id = $2`, kind, sourceID, at)
	require.NoError(t, err)
}

func drSetInboxTime(t *testing.T, e *docEnv, id string, at int64) {
	t.Helper()
	_, err := e.s.db.Exec(`UPDATE wb_inbox SET create_at = $2 WHERE id = $1`, id, at)
	require.NoError(t, err)
}

func drDocItem(e *docEnv, user, doc, snippet string) *InboxItem {
	return &InboxItem{Kind: "doc", TeamID: e.team, UserID: user, ActorID: model.NewId(), DocID: doc, Snippet: snippet}
}

func drAddOne(t *testing.T, e *docEnv, user, doc, snippet string) *InboxItem {
	t.Helper()
	got, err := e.s.AddDocItems(e.ctx, []*InboxItem{drDocItem(e, user, doc, snippet)})
	require.NoError(t, err)
	require.Len(t, got, 1)
	return got[0]
}

func drBacklinkIDs(t *testing.T, e *docEnv, issueID string) []string {
	t.Helper()
	rs, err := e.s.ListBacklinks(e.ctx, issueID)
	require.NoError(t, err)
	ids := []string{}
	for _, r := range rs {
		ids = append(ids, r.SourceID)
	}
	return ids
}

// ---- refs ----

func TestDrBacklinksMixedKindsOrderAndFields(t *testing.T) {
	e := newDocEnv(t)
	target := e.issue(t, "target")
	src := e.issue(t, "src")
	d := e.doc(t, "doc src", "")
	post, channel := model.NewId(), model.NewId()
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", post, e.team, channel, []string{target.ID}))
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "issue", src.ID, e.team, "", []string{target.ID}))
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "doc", d.ID, e.team, "", []string{target.ID}))
	// newest first: doc (30), post (20), issue (10)
	drSetRefTime(t, e, "doc", d.ID, 30)
	drSetRefTime(t, e, "post", post, 20)
	drSetRefTime(t, e, "issue", src.ID, 10)

	rs, err := e.s.ListBacklinks(e.ctx, target.ID)
	require.NoError(t, err)
	require.Len(t, rs, 3)
	assert.Equal(t, Ref{IssueID: target.ID, SourceKind: "doc", SourceID: d.ID, TeamID: e.team, ChannelID: "", CreateAt: 30}, rs[0])
	assert.Equal(t, Ref{IssueID: target.ID, SourceKind: "post", SourceID: post, TeamID: e.team, ChannelID: channel, CreateAt: 20}, rs[1])
	assert.Equal(t, Ref{IssueID: target.ID, SourceKind: "issue", SourceID: src.ID, TeamID: e.team, ChannelID: "", CreateAt: 10}, rs[2])

	// equal create_at: tie broken by source_id DESC across kinds
	for _, k := range [][2]string{{"doc", d.ID}, {"post", post}, {"issue", src.ID}} {
		drSetRefTime(t, e, k[0], k[1], 7)
	}
	got := drBacklinkIDs(t, e, target.ID)
	want := []string{d.ID, post, src.ID}
	for i := 0; i < len(want); i++ {
		for j := i + 1; j < len(want); j++ {
			if want[j] > want[i] {
				want[i], want[j] = want[j], want[i]
			}
		}
	}
	assert.Equal(t, want, got)
}

func TestDrBacklinksPostAndIssueUnaffectedByDocJoin(t *testing.T) {
	// a post id that collides with a deleted doc id must not be hidden: the doc
	// join applies only to source_kind 'doc'
	e := newDocEnv(t)
	target := e.issue(t, "target")
	d := e.doc(t, "gone", "")
	_, err := e.s.DeleteDoc(e.ctx, d.ID)
	require.NoError(t, err)
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "post", d.ID, e.team, model.NewId(), []string{target.ID}))
	rs, err := e.s.ListBacklinks(e.ctx, target.ID)
	require.NoError(t, err)
	require.Len(t, rs, 1)
	assert.Equal(t, "post", rs[0].SourceKind)
	assert.Equal(t, d.ID, rs[0].SourceID)
}

func TestDrReplaceRefsMissingDocWritesNothing(t *testing.T) {
	// ReplaceRefs on a doc that does not exist writes nothing.
	e := newDocEnv(t)
	target := e.issue(t, "target")
	missing := model.NewId()
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "doc", missing, e.team, "", []string{target.ID}))
	assert.Equal(t, 0, drRefCount(t, e, "doc", missing), "nothing stored")
	assert.Empty(t, drBacklinkIDs(t, e, target.ID), "hidden")
}

func TestDrReplaceRefsDeletedDocWritesNothing(t *testing.T) {
	// ReplaceRefs on a soft-deleted doc writes nothing.
	e := newDocEnv(t)
	target := e.issue(t, "target")
	d := e.doc(t, "gone", "")
	_, err := e.s.DeleteDoc(e.ctx, d.ID)
	require.NoError(t, err)
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "doc", d.ID, e.team, "", []string{target.ID}))
	assert.Equal(t, 0, drRefCount(t, e, "doc", d.ID), "nothing stored")
	assert.Empty(t, drBacklinkIDs(t, e, target.ID), "hidden")
	// cleanup by source still works for the stray row
	require.NoError(t, e.s.DeleteRefsBySource(e.ctx, "doc", d.ID))
	assert.Equal(t, 0, drRefCount(t, e, "doc", d.ID))
}

func TestDrDocRefCrossTeam(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "doc in team A", "")
	otherTeam := model.NewId()
	p := newProject(otherTeam, "OTB")
	require.NoError(t, e.s.CreateProject(e.ctx, p))
	sts, err := e.s.ListStatuses(e.ctx, p.ID)
	require.NoError(t, err)
	foreign := &Issue{ProjectID: p.ID, Title: "foreign", StatusID: sts[0].ID, CreatedBy: model.NewId()}
	require.NoError(t, e.s.CreateIssue(e.ctx, foreign))

	// with the doc's own team id, the foreign issue is dropped (ADR-023)
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "doc", d.ID, e.team, "", []string{foreign.ID}))
	assert.Equal(t, 0, drRefCount(t, e, "doc", d.ID))
	assert.Empty(t, drBacklinkIDs(t, e, foreign.ID))

	// Finding: with the other team's id, the store trusts the caller; the ref is
	// stored and listed on the foreign issue although the doc lives in team A.
	// ListBacklinks has no team filter; team scoping is the caller's job.
	require.NoError(t, e.s.ReplaceRefs(e.ctx, "doc", d.ID, otherTeam, "", []string{foreign.ID}))
	assert.Equal(t, 1, drRefCount(t, e, "doc", d.ID))
	assert.Equal(t, []string{d.ID}, drBacklinkIDs(t, e, foreign.ID))
}

func TestDrConcurrentReplaceRefsAndDeleteDoc(t *testing.T) {
	e := newDocEnv(t)
	target := e.issue(t, "target")
	stray := 0
	for round := 0; round < 20; round++ {
		d := e.doc(t, "race", "")
		var wg sync.WaitGroup
		var refErr, delErr error
		wg.Add(2)
		go func() { defer wg.Done(); refErr = e.s.ReplaceRefs(e.ctx, "doc", d.ID, e.team, "", []string{target.ID}) }()
		go func() { defer wg.Done(); _, delErr = e.s.DeleteDoc(e.ctx, d.ID) }()
		wg.Wait()
		require.NoError(t, refErr, "round %d", round)
		require.NoError(t, delErr, "round %d", round)
		if drRefCount(t, e, "doc", d.ID) > 0 {
			stray++
		}
		for _, id := range drBacklinkIDs(t, e, target.ID) {
			assert.NotEqual(t, d.ID, id, "round %d: deleted doc's ref must be hidden", round)
		}
	}
	assert.Zero(t, stray, "no ref rows are left behind for a deleted doc")
}

// ---- AddDocItems input checks ----

func TestDrAddDocItemsRejects(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	u := model.NewId()
	cases := map[string]func(*InboxItem){
		"kind mention": func(i *InboxItem) { i.Kind = "mention" },
		"kind reply":   func(i *InboxItem) { i.Kind = "reply" },
		"kind issue":   func(i *InboxItem) { i.Kind = "issue" },
		"kind DOC":     func(i *InboxItem) { i.Kind = "DOC" },
		"empty doc_id": func(i *InboxItem) { i.DocID = "" },
		"doc_id 25":    func(i *InboxItem) { i.DocID = model.NewId()[:25] },
		"bad team":     func(i *InboxItem) { i.TeamID = "x" },
		"empty user":   func(i *InboxItem) { i.UserID = "" },
		"bad actor":    func(i *InboxItem) { i.ActorID = "bad" },
		"invalid utf8": func(i *InboxItem) { i.Snippet = "ok\xff" },
		"nul mid":      func(i *InboxItem) { i.Snippet = "a\x00b" },
	}
	for name, mut := range cases {
		bad := drDocItem(e, u, d.ID, "x")
		mut(bad)
		before := countRows(t, e.s, "wb_inbox")
		got, err := e.s.AddDocItems(e.ctx, []*InboxItem{bad})
		assert.ErrorIs(t, err, ErrInvalid, name)
		assert.Nil(t, got, name)
		assert.Equal(t, before, countRows(t, e.s, "wb_inbox"), name)
	}
}

func TestDrAddDocItemsMixedBatchWritesNothing(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	u := model.NewId()
	good1, good2 := drDocItem(e, u, d.ID, "one"), drDocItem(e, u, d.ID, "two")
	bad := drDocItem(e, u, d.ID, "bad")
	bad.Kind = "mention"
	before := countRows(t, e.s, "wb_inbox")
	_, err := e.s.AddDocItems(e.ctx, []*InboxItem{good1, good2, bad})
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Equal(t, before, countRows(t, e.s, "wb_inbox"))
	// the good items were not mutated (no ID filled) when validation failed
	assert.Empty(t, good1.ID)
	assert.Zero(t, good1.CreateAt)
	n, err := e.s.UnreadCount(e.ctx, u)
	require.NoError(t, err)
	assert.Equal(t, 0, n)
}

func TestDrAddDocItemsEmptyInputNoOp(t *testing.T) {
	e := newDocEnv(t)
	before := countRows(t, e.s, "wb_inbox")
	got, err := e.s.AddDocItems(e.ctx, []*InboxItem{})
	require.NoError(t, err)
	assert.Empty(t, got)
	got, err = e.s.AddDocItems(e.ctx, nil)
	require.NoError(t, err)
	assert.Empty(t, got)
	assert.Equal(t, before, countRows(t, e.s, "wb_inbox"))
}

func TestDrAddDocItemsFillsIDAndCreateAt(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	u := model.NewId()
	it := drDocItem(e, u, d.ID, "")
	it.ID, it.CreateAt = "preset", 5
	start := model.GetMillis()
	got, err := e.s.AddDocItems(e.ctx, []*InboxItem{it, drDocItem(e, u, d.ID, "")})
	require.NoError(t, err)
	require.Len(t, got, 2)
	assert.True(t, model.IsValidId(got[0].ID), "caller id overwritten")
	assert.NotEqual(t, got[0].ID, got[1].ID)
	assert.GreaterOrEqual(t, got[0].CreateAt, start)
	assert.Equal(t, got[0].CreateAt, got[1].CreateAt, "one batch, one timestamp")
	list, err := e.s.ListInbox(e.ctx, u, 0, 0)
	require.NoError(t, err)
	require.Len(t, list, 2)
	assert.Equal(t, "", list[0].Snippet, "empty snippet allowed")
}

func TestDrAddDocItemsMissingDocAccepted(t *testing.T) {
	// Finding: AddDocItems does not check the doc exists; the item lists with an
	// empty doc_title.
	e := newDocEnv(t)
	u, missing := model.NewId(), model.NewId()
	drAddOne(t, e, u, missing, "hi")
	list, err := e.s.ListInbox(e.ctx, u, 0, 0)
	require.NoError(t, err)
	require.Len(t, list, 1)
	assert.Equal(t, missing, list[0].DocID)
	assert.Equal(t, "", list[0].DocTitle)
}

// ---- snippet truncation ----

func TestDrSnippetTruncationBoundaries(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	emoji := "\U0001F600" // 4-byte rune

	cases := []struct {
		name, in, want string
	}{
		{"299 4-byte", strings.Repeat(emoji, 299), strings.Repeat(emoji, 299)},
		{"300 4-byte kept", strings.Repeat(emoji, 300), strings.Repeat(emoji, 300)},
		{"301 4-byte cut, no ellipsis", strings.Repeat(emoji, 301), strings.Repeat(emoji, 300)},
		{"300 ascii kept", strings.Repeat("a", 300), strings.Repeat("a", 300)},
		{"301 ascii cut", strings.Repeat("a", 301), strings.Repeat("a", 300)},
		// combining acute at rune 301 is dropped; the base letter stays bare
		{"combining at cut", strings.Repeat("a", 299) + "é", strings.Repeat("a", 299) + "e"},
		// combining mark as rune 300 is kept with its base
		{"combining before cut", strings.Repeat("a", 298) + "é" + "z", strings.Repeat("a", 298) + "é"},
	}
	for _, c := range cases {
		u := model.NewId()
		got := drAddOne(t, e, u, d.ID, c.in)
		assert.Equal(t, c.want, got.Snippet, c.name+": returned")
		assert.False(t, strings.HasSuffix(got.Snippet, "…"), c.name+": no ellipsis")
		list, err := e.s.ListInbox(e.ctx, u, 0, 0)
		require.NoError(t, err, c.name)
		require.Len(t, list, 1, c.name)
		assert.Equal(t, c.want, list[0].Snippet, c.name+": stored")
	}
}

// ---- ListInbox for doc items ----

func TestDrListInboxSoftDeletedDocRow(t *testing.T) {
	// Finding: a doc soft-deleted by raw SQL (no DeleteDoc) keeps its items and
	// ListInbox still returns the old title (the doc join ignores delete_at).
	e := newDocEnv(t)
	d := e.doc(t, "Secret plan", "")
	u := model.NewId()
	drAddOne(t, e, u, d.ID, "hi")
	_, err := e.s.db.Exec(`UPDATE wb_docs SET delete_at = 1 WHERE id = $1`, d.ID)
	require.NoError(t, err)
	list, err := e.s.ListInbox(e.ctx, u, 0, 0)
	require.NoError(t, err)
	require.Len(t, list, 1, "item still listed")
	assert.Equal(t, "Secret plan", list[0].DocTitle, "title of the deleted doc is still joined in")

	// same for a doc whose teamspace is soft-deleted
	d2 := e.doc(t, "In dead ts", "")
	u2 := model.NewId()
	drAddOne(t, e, u2, d2.ID, "hi")
	_, err = e.s.db.Exec(`UPDATE wb_teamspaces SET delete_at = 1 WHERE id = $1`, e.ts.ID)
	require.NoError(t, err)
	list, err = e.s.ListInbox(e.ctx, u2, 0, 0)
	require.NoError(t, err)
	require.Len(t, list, 1)
	assert.Equal(t, "In dead ts", list[0].DocTitle)
}

func TestDrListInboxPagingMixedKinds(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Doc", "")
	u := model.NewId()
	// times 60..10: doc, post, doc, post, doc, post
	var want []string
	for i := 0; i < 6; i++ {
		at := int64(60 - i*10)
		if i%2 == 0 {
			it := drAddOne(t, e, u, d.ID, "d")
			drSetInboxTime(t, e, it.ID, at)
			want = append(want, it.ID)
		} else {
			got, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{{UserID: u, Kind: "mention", TeamID: e.team, ChannelID: model.NewId(), PostID: model.NewId(), ActorID: model.NewId(), Snippet: "p", CreateAt: at}})
			require.NoError(t, err)
			require.Len(t, got, 1)
			want = append(want, got[0].ID)
		}
	}
	var seen []string
	for page := 0; page < 3; page++ {
		list, err := e.s.ListInbox(e.ctx, u, page, 2)
		require.NoError(t, err)
		require.Len(t, list, 2, "page %d", page)
		assert.Equal(t, "doc", list[0].Kind, "page %d first is doc", page)
		assert.Equal(t, "mention", list[1].Kind, "page %d second is post", page)
		assert.Equal(t, d.ID, list[0].DocID)
		assert.Equal(t, "Doc", list[0].DocTitle)
		assert.Equal(t, "", list[1].DocID)
		assert.Equal(t, "", list[1].DocTitle)
		for _, it := range list {
			seen = append(seen, it.ID)
		}
	}
	assert.Equal(t, want, seen, "no gaps or repeats across pages")
	list, err := e.s.ListInbox(e.ctx, u, 3, 2)
	require.NoError(t, err)
	assert.Empty(t, list, "past the end")
	// boundary: perPage 5 splits 5 + 1
	list, _ = e.s.ListInbox(e.ctx, u, 0, 5)
	assert.Len(t, list, 5)
	list, _ = e.s.ListInbox(e.ctx, u, 1, 5)
	require.Len(t, list, 1)
	assert.Equal(t, want[5], list[0].ID)
}

// ---- unread / read ----

func TestDrUnreadCountDropsAfterDeleteDoc(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	keep := e.doc(t, "b", "")
	u := model.NewId()
	_, err := e.s.AddDocItems(e.ctx, []*InboxItem{drDocItem(e, u, d.ID, "1"), drDocItem(e, u, d.ID, "2"), drDocItem(e, u, keep.ID, "3")})
	require.NoError(t, err)
	_, err = e.s.UpsertPostItems(e.ctx, []*InboxItem{{UserID: u, Kind: "mention", TeamID: e.team, ChannelID: model.NewId(), PostID: model.NewId(), ActorID: model.NewId(), Snippet: "p"}})
	require.NoError(t, err)
	n, err := e.s.UnreadCount(e.ctx, u)
	require.NoError(t, err)
	assert.Equal(t, 4, n)
	_, err = e.s.DeleteDoc(e.ctx, d.ID)
	require.NoError(t, err)
	n, err = e.s.UnreadCount(e.ctx, u)
	require.NoError(t, err)
	assert.Equal(t, 2, n, "only the deleted doc's items go")
	list, _ := e.s.ListInbox(e.ctx, u, 0, 0)
	assert.Len(t, list, 2)
}

func TestDrDeleteDocSubtreeRemovesChildInboxItems(t *testing.T) {
	e := newDocEnv(t)
	parent := e.doc(t, "parent", "")
	child := e.doc(t, "child", parent.ID)
	u := model.NewId()
	drAddOne(t, e, u, child.ID, "c")
	_, err := e.s.DeleteDoc(e.ctx, parent.ID)
	require.NoError(t, err)
	n, err := e.s.UnreadCount(e.ctx, u)
	require.NoError(t, err)
	assert.Equal(t, 0, n)
}

func TestDrMarkReadDocItemsScopedToUser(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	u1, u2 := model.NewId(), model.NewId()
	it := drAddOne(t, e, u1, d.ID, "x")
	drAddOne(t, e, u2, d.ID, "y")
	require.NoError(t, e.s.MarkRead(e.ctx, u2, []string{it.ID}), "another user's id is ignored")
	n, _ := e.s.UnreadCount(e.ctx, u1)
	assert.Equal(t, 1, n)
	require.NoError(t, e.s.MarkAllRead(e.ctx, u2))
	n, _ = e.s.UnreadCount(e.ctx, u1)
	assert.Equal(t, 1, n, "MarkAllRead of u2 leaves u1 alone")
	n, _ = e.s.UnreadCount(e.ctx, u2)
	assert.Equal(t, 0, n)
	require.NoError(t, e.s.MarkRead(e.ctx, u1, []string{it.ID}))
	list, _ := e.s.ListInbox(e.ctx, u1, 0, 0)
	require.Len(t, list, 1)
	first := list[0].ReadAt
	assert.NotZero(t, first)
	// marking again does not move read_at
	require.NoError(t, e.s.MarkRead(e.ctx, u1, []string{it.ID}))
	list, _ = e.s.ListInbox(e.ctx, u1, 0, 0)
	assert.Equal(t, first, list[0].ReadAt)
}

// ---- uniqueness ----

func TestDrManyDocItemsSameUserNoConflict(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "a", "")
	u := model.NewId()
	batch := []*InboxItem{}
	for i := 0; i < 5; i++ {
		batch = append(batch, drDocItem(e, u, d.ID, "m"))
	}
	_, err := e.s.AddDocItems(e.ctx, batch)
	require.NoError(t, err, "empty post_id is outside the (user_id, post_id) unique index")
	_, err = e.s.AddDocItems(e.ctx, []*InboxItem{drDocItem(e, u, d.ID, "again")})
	require.NoError(t, err)
	n, err := e.s.UnreadCount(e.ctx, u)
	require.NoError(t, err)
	assert.Equal(t, 6, n)
}

// ---- JSON shape ----

func TestDrInboxItemJSONShape(t *testing.T) {
	e := newDocEnv(t)
	d := e.doc(t, "Roadmap", "")
	u := model.NewId()
	drAddOne(t, e, u, d.ID, "x")
	_, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{{UserID: u, Kind: "mention", TeamID: e.team, ChannelID: model.NewId(), PostID: model.NewId(), ActorID: model.NewId(), Snippet: "p"}})
	require.NoError(t, err)
	list, err := e.s.ListInbox(e.ctx, u, 0, 0)
	require.NoError(t, err)
	require.Len(t, list, 2)
	for _, it := range list {
		b, err := json.Marshal(it)
		require.NoError(t, err)
		var m map[string]any
		require.NoError(t, json.Unmarshal(b, &m))
		switch it.Kind {
		case "doc":
			assert.Equal(t, d.ID, m["doc_id"])
			assert.Equal(t, "Roadmap", m["doc_title"])
		case "mention":
			v, ok := m["doc_id"]
			assert.True(t, ok, "doc_id always present")
			assert.Equal(t, "", v)
			_, ok = m["doc_title"]
			assert.False(t, ok, "doc_title omitted when empty")
			assert.Contains(t, string(b), `"doc_id":""`)
		default:
			t.Fatalf("unexpected kind %q", it.Kind)
		}
	}
}

// ---- migration ----

func TestDrInboxRowWithoutDocIDDefaultsEmpty(t *testing.T) {
	e := newDocEnv(t)
	u, id := model.NewId(), model.NewId()
	// a pre-000004 style insert that does not name doc_id
	_, err := e.s.db.Exec(`INSERT INTO wb_inbox (id, user_id, kind, team_id, post_id, actor_id, snippet, create_at)
		VALUES ($1, $2, 'mention', $3, $4, $5, 'old', 1)`, id, u, e.team, model.NewId(), model.NewId())
	require.NoError(t, err)
	var docID string
	require.NoError(t, e.s.db.QueryRow(`SELECT doc_id FROM wb_inbox WHERE id = $1`, id).Scan(&docID))
	assert.Equal(t, "", docID)
	list, err := e.s.ListInbox(e.ctx, u, 0, 0)
	require.NoError(t, err)
	require.Len(t, list, 1)
	assert.Equal(t, "", list[0].DocID)
	assert.Equal(t, "", list[0].DocTitle)
}
