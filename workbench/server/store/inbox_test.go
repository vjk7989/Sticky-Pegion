package store

import (
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

func postItem(user, post, kind string) *InboxItem {
	return &InboxItem{UserID: user, Kind: kind, TeamID: model.NewId(), ChannelID: model.NewId(), PostID: post, ActorID: model.NewId(), Snippet: "hi"}
}

func TestAddActivity(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	i := e.issue(t, "first")
	actor, u1, u2 := model.NewId(), model.NewId(), model.NewId()

	act := &Activity{IssueID: i.ID, TeamID: e.team, ActorID: actor, Kind: "updated", Changes: []byte(`{"title":["a","b"]}`)}
	items, err := e.s.AddActivity(e.ctx, act, []string{u1, actor, u2, u1})
	require.NoError(t, err)
	require.Len(t, items, 2)
	require.NotEmpty(t, act.ID)
	require.Equal(t, 1, countRows(t, e.s, "wb_activity"))
	require.Equal(t, 2, countRows(t, e.s, "wb_inbox"))
	for _, it := range items {
		require.Equal(t, "issue", it.Kind)
		require.Equal(t, act.ID, it.ActivityID)
		require.Equal(t, actor, it.ActorID)
	}

	// no recipients, default changes
	act2 := &Activity{IssueID: i.ID, TeamID: e.team, ActorID: actor, Kind: "created"}
	items, err = e.s.AddActivity(e.ctx, act2, []string{actor})
	require.NoError(t, err)
	require.Empty(t, items)
	require.Equal(t, 2, countRows(t, e.s, "wb_activity"))
	require.Equal(t, 2, countRows(t, e.s, "wb_inbox"))
	var ch string
	require.NoError(t, e.s.db.QueryRow(`SELECT changes::text FROM wb_activity WHERE id = $1`, act2.ID).Scan(&ch))
	require.Equal(t, "{}", ch)
}

func TestAddActivityInvalid(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	i := e.issue(t, "x")
	ok := func() *Activity {
		return &Activity{IssueID: i.ID, TeamID: e.team, ActorID: model.NewId(), Kind: "updated"}
	}
	bad := []*Activity{ok(), ok(), ok(), ok(), ok()}
	bad[0].IssueID = "x"
	bad[1].TeamID = ""
	bad[2].ActorID = "x"
	bad[3].Kind = "nope"
	bad[4].Changes = []byte(`{`)
	for k, a := range bad {
		_, err := e.s.AddActivity(e.ctx, a, nil)
		require.ErrorIs(t, err, ErrInvalid, "case %d", k)
		require.Empty(t, a.ID, "case %d", k)
	}
	_, err := e.s.AddActivity(e.ctx, ok(), []string{model.NewId(), "bad"})
	require.ErrorIs(t, err, ErrInvalid)
	require.Equal(t, 0, countRows(t, e.s, "wb_activity"))
	// unknown issue: FK failure leaves nothing behind
	a := ok()
	a.IssueID = model.NewId()
	_, err = e.s.AddActivity(e.ctx, a, []string{model.NewId()})
	require.Error(t, err)
	require.Equal(t, 0, countRows(t, e.s, "wb_inbox"))
}

func TestUpsertMentionBeatsReply(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	u := model.NewId()

	// reply then mention: upgraded
	p1 := model.NewId()
	got, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{postItem(u, p1, "reply")})
	require.NoError(t, err)
	require.Len(t, got, 1)
	got, err = e.s.UpsertPostItems(e.ctx, []*InboxItem{postItem(u, p1, "mention")})
	require.NoError(t, err)
	require.Len(t, got, 1)
	require.Equal(t, "mention", got[0].Kind)
	require.Equal(t, 1, countRows(t, e.s, "wb_inbox"))

	// mention then reply: stays mention, nothing returned
	p2 := model.NewId()
	_, err = e.s.UpsertPostItems(e.ctx, []*InboxItem{postItem(u, p2, "mention")})
	require.NoError(t, err)
	got, err = e.s.UpsertPostItems(e.ctx, []*InboxItem{postItem(u, p2, "reply")})
	require.NoError(t, err)
	require.Empty(t, got)

	// duplicates: no error, nothing returned
	got, err = e.s.UpsertPostItems(e.ctx, []*InboxItem{postItem(u, p2, "mention")})
	require.NoError(t, err)
	require.Empty(t, got)
	require.Equal(t, 2, countRows(t, e.s, "wb_inbox"))

	var k1, k2 string
	require.NoError(t, e.s.db.QueryRow(`SELECT kind FROM wb_inbox WHERE post_id = $1`, p1).Scan(&k1))
	require.NoError(t, e.s.db.QueryRow(`SELECT kind FROM wb_inbox WHERE post_id = $1`, p2).Scan(&k2))
	require.Equal(t, "mention", k1)
	require.Equal(t, "mention", k2)

	// an upgrade of a read reply becomes unread again
	p3 := model.NewId()
	_, err = e.s.UpsertPostItems(e.ctx, []*InboxItem{postItem(u, p3, "reply")})
	require.NoError(t, err)
	require.NoError(t, e.s.MarkAllRead(e.ctx, u))
	_, err = e.s.UpsertPostItems(e.ctx, []*InboxItem{postItem(u, p3, "mention")})
	require.NoError(t, err)
	n, err := e.s.UnreadCount(e.ctx, u)
	require.NoError(t, err)
	require.Equal(t, 1, n)
}

func TestUpsertPostItemsValidationAndTruncation(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	u := model.NewId()
	for k, mod := range []func(*InboxItem){
		func(i *InboxItem) { i.Kind = "issue" },
		func(i *InboxItem) { i.UserID = "x" },
		func(i *InboxItem) { i.PostID = "" },
		func(i *InboxItem) { i.ActorID = "" },
		func(i *InboxItem) { i.ChannelID = "x" },
		func(i *InboxItem) { i.Snippet = "a\x00b" },
	} {
		it := postItem(u, model.NewId(), "mention")
		mod(it)
		_, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{it})
		require.ErrorIs(t, err, ErrInvalid, "case %d", k)
	}
	require.Equal(t, 0, countRows(t, e.s, "wb_inbox"))

	long := strings.Repeat("é世", 200) // 400 runes, 1000 bytes
	it := postItem(u, model.NewId(), "reply")
	it.Snippet = long
	got, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{it})
	require.NoError(t, err)
	require.Equal(t, []rune(long)[:300], []rune(got[0].Snippet))
	require.Equal(t, long, it.Snippet, "input must not be mutated")

	require.NoError(t, e.s.UpdatePostSnippet(e.ctx, it.PostID, long+"x"))
	l, err := e.s.ListInbox(e.ctx, u, 0, 0)
	require.NoError(t, err)
	require.Equal(t, []rune(long)[:300], []rune(l[0].Snippet))
	require.ErrorIs(t, e.s.UpdatePostSnippet(e.ctx, "x", "a"), ErrInvalid)
}

func TestDeletePostItems(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	p := model.NewId()
	_, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{postItem(model.NewId(), p, "reply"), postItem(model.NewId(), p, "mention"), postItem(model.NewId(), model.NewId(), "reply")})
	require.NoError(t, err)
	require.NoError(t, e.s.DeletePostItems(e.ctx, p))
	require.Equal(t, 1, countRows(t, e.s, "wb_inbox"))
	require.NoError(t, e.s.DeletePostItems(e.ctx, p))
	require.ErrorIs(t, e.s.DeletePostItems(e.ctx, "x"), ErrInvalid)
}

func TestListInboxJoinAndPaging(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	i := e.issue(t, "Old title")
	u := model.NewId()
	_, err := e.s.AddActivity(e.ctx, &Activity{IssueID: i.ID, TeamID: e.team, ActorID: model.NewId(), Kind: "updated", Changes: []byte(`{"a":1}`)}, []string{u})
	require.NoError(t, err)
	time.Sleep(2 * time.Millisecond)
	_, err = e.s.UpsertPostItems(e.ctx, []*InboxItem{postItem(u, model.NewId(), "mention")})
	require.NoError(t, err)
	newTitle := "New title"
	_, err = e.s.PatchIssue(e.ctx, i.ID, IssuePatch{Title: &newTitle})
	require.NoError(t, err)

	l, err := e.s.ListInbox(e.ctx, u, 0, 10)
	require.NoError(t, err)
	require.Len(t, l, 2)
	require.Equal(t, "mention", l[0].Kind)
	require.Empty(t, l[0].IssueKey)
	require.Empty(t, l[0].Changes)
	require.Equal(t, "issue", l[1].Kind)
	require.Equal(t, "TSK-1", l[1].IssueKey)
	require.Equal(t, "New title", l[1].IssueTitle)
	require.JSONEq(t, `{"a":1}`, string(l[1].Changes))

	// paging
	for k := 0; k < 5; k++ {
		_, err = e.s.UpsertPostItems(e.ctx, []*InboxItem{postItem(u, model.NewId(), "reply")})
		require.NoError(t, err)
	}
	p0, _ := e.s.ListInbox(e.ctx, u, 0, 3)
	p1, _ := e.s.ListInbox(e.ctx, u, 1, 3)
	p2, _ := e.s.ListInbox(e.ctx, u, 2, 3)
	require.Len(t, p0, 3)
	require.Len(t, p1, 3)
	require.Len(t, p2, 1)
	for k := 1; k < len(p0); k++ {
		require.GreaterOrEqual(t, p0[k-1].CreateAt, p0[k].CreateAt)
	}
	neg, err := e.s.ListInbox(e.ctx, u, -4, 3)
	require.NoError(t, err)
	require.Equal(t, p0[0].ID, neg[0].ID)
	def, err := e.s.ListInbox(e.ctx, u, 0, 0)
	require.NoError(t, err)
	require.Len(t, def, 7)
	big, err := e.s.ListInbox(e.ctx, u, 1<<62, 200)
	require.NoError(t, err)
	require.NotNil(t, big)
	require.Empty(t, big)
	other, err := e.s.ListInbox(e.ctx, model.NewId(), 0, 10)
	require.NoError(t, err)
	require.Empty(t, other)
	_, err = e.s.ListInbox(e.ctx, "x", 0, 10)
	require.ErrorIs(t, err, ErrInvalid)
}

func TestMarkReadAndUnread(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	u, v := model.NewId(), model.NewId()
	var mine, theirs []*InboxItem
	for k := 0; k < 3; k++ {
		g, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{postItem(u, model.NewId(), "reply"), postItem(v, model.NewId(), "reply")})
		require.NoError(t, err)
		mine, theirs = append(mine, g[0]), append(theirs, g[1])
	}
	n, err := e.s.UnreadCount(e.ctx, u)
	require.NoError(t, err)
	require.Equal(t, 3, n)

	require.NoError(t, e.s.MarkRead(e.ctx, u, []string{mine[0].ID, theirs[0].ID}))
	n, _ = e.s.UnreadCount(e.ctx, u)
	require.Equal(t, 2, n)
	n, _ = e.s.UnreadCount(e.ctx, v)
	require.Equal(t, 3, n, "other user's rows untouched")

	require.NoError(t, e.s.MarkRead(e.ctx, u, nil))
	require.NoError(t, e.s.MarkRead(e.ctx, u, []string{mine[0].ID}))
	require.ErrorIs(t, e.s.MarkRead(e.ctx, u, []string{"bad"}), ErrInvalid)
	ids := make([]string, 201)
	for k := range ids {
		ids[k] = model.NewId()
	}
	require.ErrorIs(t, e.s.MarkRead(e.ctx, u, ids), ErrInvalid)
	require.NoError(t, e.s.MarkRead(e.ctx, u, ids[:200]))

	require.NoError(t, e.s.MarkAllRead(e.ctx, u))
	require.NoError(t, e.s.MarkAllRead(e.ctx, u))
	n, _ = e.s.UnreadCount(e.ctx, u)
	require.Equal(t, 0, n)
	n, _ = e.s.UnreadCount(e.ctx, v)
	require.Equal(t, 3, n)
	_, err = e.s.UnreadCount(e.ctx, "x")
	require.ErrorIs(t, err, ErrInvalid)
	require.ErrorIs(t, e.s.MarkAllRead(e.ctx, "x"), ErrInvalid)
}

func TestActivityKindInListAndAddActivity(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	i := e.issue(t, "x")
	u := model.NewId()
	for _, kind := range []string{"created", "updated", "deleted"} {
		items, err := e.s.AddActivity(e.ctx, &Activity{IssueID: i.ID, TeamID: e.team, ActorID: model.NewId(), Kind: kind}, []string{u})
		require.NoError(t, err)
		require.Len(t, items, 1)
		require.Equal(t, kind, items[0].ActivityKind)
		time.Sleep(2 * time.Millisecond)
	}
	_, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{postItem(u, model.NewId(), "reply")})
	require.NoError(t, err)

	l, err := e.s.ListInbox(e.ctx, u, 0, 10)
	require.NoError(t, err)
	var kinds []string
	for _, it := range l {
		kinds = append(kinds, it.ActivityKind)
	}
	require.Equal(t, []string{"", "deleted", "updated", "created"}, kinds)
}

func TestAddActivitiesSnippetsAndRollback(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	a, b := e.issue(t, "a"), e.issue(t, "b")
	actor, u1, u2 := model.NewId(), model.NewId(), model.NewId()
	act := func(issueID string) *Activity {
		return &Activity{IssueID: issueID, TeamID: e.team, ActorID: actor, Kind: "updated"}
	}

	// one bad row stores nothing
	_, err := e.s.AddActivities(e.ctx, []*Activity{act(a.ID), act("x")}, [][]string{{u1}, nil}, nil)
	require.ErrorIs(t, err, ErrInvalid)
	require.Equal(t, 0, countRows(t, e.s, "wb_activity"))
	require.Equal(t, 0, countRows(t, e.s, "wb_inbox"))

	acts := []*Activity{act(a.ID), act(b.ID)}
	items, err := e.s.AddActivities(e.ctx, acts, [][]string{{u1}, {u2, actor}}, map[string]string{u1: "and 1 more issue"})
	require.NoError(t, err)
	require.Len(t, items, 2)
	require.Equal(t, 2, countRows(t, e.s, "wb_activity"))
	for n, user := range []string{u1, u2} {
		require.Equal(t, acts[n].ID, items[n].ActivityID)
		list, err := e.s.ListInbox(e.ctx, user, 0, 10)
		require.NoError(t, err)
		require.Len(t, list, 1)
		require.Equal(t, items[n].Snippet, list[0].Snippet)
	}
	require.Equal(t, "and 1 more issue", items[0].Snippet)
	require.Empty(t, items[1].Snippet)
}
