package store

import (
	"encoding/json"
	"math"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

// ibPost builds a valid post item with a fixed team/channel/root.
func ibPost(user, post, kind string) *InboxItem {
	return &InboxItem{UserID: user, Kind: kind, TeamID: model.NewId(), ChannelID: model.NewId(), PostID: post,
		RootID: model.NewId(), ActorID: model.NewId(), Snippet: "snip"}
}

type ibRow struct {
	ID, Kind, Team, Channel, Root, Actor, Snippet string
	CreateAt, ReadAt                              int64
}

func ibGet(t *testing.T, e *issueEnv, user, post string) ibRow {
	t.Helper()
	var r ibRow
	require.NoError(t, e.s.db.QueryRow(`SELECT id, kind, team_id, channel_id, root_id, actor_id, snippet, create_at, read_at
		FROM wb_inbox WHERE user_id = $1 AND post_id = $2`, user, post).
		Scan(&r.ID, &r.Kind, &r.Team, &r.Channel, &r.Root, &r.Actor, &r.Snippet, &r.CreateAt, &r.ReadAt))
	return r
}

func ibUnread(t *testing.T, e *issueEnv, user string) int {
	t.Helper()
	n, err := e.s.UnreadCount(e.ctx, user)
	require.NoError(t, err)
	return n
}

// ibSeed inserts n reply items for user with distinct create_at (newest = last).
func ibSeed(t *testing.T, e *issueEnv, user string, n int) []*InboxItem {
	t.Helper()
	items := make([]*InboxItem, n)
	for k := range items {
		items[k] = ibPost(user, model.NewId(), "reply")
		items[k].CreateAt = int64(1000 + k)
	}
	got, err := e.s.UpsertPostItems(e.ctx, items)
	require.NoError(t, err)
	require.Len(t, got, n)
	return got
}

func ibIDs(items []*InboxItem) []string {
	out := make([]string, len(items))
	for k, it := range items {
		out[k] = it.ID
	}
	return out
}

func TestIbUpsertUpgradeKeepsIdentityTakesNewFields(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	u, p := model.NewId(), model.NewId()
	r := ibPost(u, p, "reply")
	r.CreateAt = 1000
	_, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{r})
	require.NoError(t, err)
	before := ibGet(t, e, u, p)
	require.NoError(t, e.s.MarkRead(e.ctx, u, []string{before.ID}))

	m := ibPost(u, p, "mention") // different team/channel/root/actor
	m.Snippet = "new snippet"
	m.CreateAt = 2000
	got, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{m})
	require.NoError(t, err)
	require.Len(t, got, 1)
	require.Equal(t, before.ID, got[0].ID, "upgrade returns the existing row id")
	require.Equal(t, "mention", got[0].Kind)
	require.Zero(t, got[0].ReadAt)

	after := ibGet(t, e, u, p)
	require.Equal(t, before.ID, after.ID)
	require.Equal(t, "mention", after.Kind)
	require.Equal(t, before.Team, after.Team, "team kept")
	require.Equal(t, before.Channel, after.Channel, "channel kept")
	require.Equal(t, before.Root, after.Root, "root kept")
	require.Equal(t, m.ActorID, after.Actor, "actor taken from mention")
	require.Equal(t, "new snippet", after.Snippet)
	require.Equal(t, int64(2000), after.CreateAt)
	require.Zero(t, after.ReadAt, "upgrade resets read_at")
	require.Equal(t, 1, countRows(t, e.s, "wb_inbox"))
}

func TestIbUpsertReplyAfterMentionNoDowngrade(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	u, p := model.NewId(), model.NewId()
	m := ibPost(u, p, "mention")
	m.CreateAt = 1000
	_, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{m})
	require.NoError(t, err)
	before := ibGet(t, e, u, p)
	require.NoError(t, e.s.MarkAllRead(e.ctx, u))
	readAt := ibGet(t, e, u, p).ReadAt
	require.NotZero(t, readAt)

	r := ibPost(u, p, "reply")
	r.Snippet = "other"
	r.CreateAt = 5000
	got, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{r})
	require.NoError(t, err)
	require.Empty(t, got)
	after := ibGet(t, e, u, p)
	require.Equal(t, "mention", after.Kind)
	require.Equal(t, before.Actor, after.Actor)
	require.Equal(t, before.Snippet, after.Snippet)
	require.Equal(t, before.CreateAt, after.CreateAt)
	require.Equal(t, readAt, after.ReadAt, "read state untouched")

	// reply then reply: no change, nothing returned
	p2 := model.NewId()
	_, err = e.s.UpsertPostItems(e.ctx, []*InboxItem{ibPost(u, p2, "reply")})
	require.NoError(t, err)
	got, err = e.s.UpsertPostItems(e.ctx, []*InboxItem{ibPost(u, p2, "reply")})
	require.NoError(t, err)
	require.Empty(t, got)
}

func TestIbUpsertSameBatchMentionAndReply(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	u, p := model.NewId(), model.NewId()
	// reply then mention in one batch: both returned (insert + upgrade), one row
	got, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{ibPost(u, p, "reply"), ibPost(u, p, "mention")})
	require.NoError(t, err)
	require.Len(t, got, 2)
	require.Equal(t, got[0].ID, got[1].ID)
	require.Equal(t, "mention", ibGet(t, e, u, p).Kind)

	// mention then reply in one batch: one returned
	p2 := model.NewId()
	got, err = e.s.UpsertPostItems(e.ctx, []*InboxItem{ibPost(u, p2, "mention"), ibPost(u, p2, "reply")})
	require.NoError(t, err)
	require.Len(t, got, 1)
	require.Equal(t, "mention", ibGet(t, e, u, p2).Kind)
	require.Equal(t, 2, countRows(t, e.s, "wb_inbox"))

	// same post for two users: two rows
	u2 := model.NewId()
	got, err = e.s.UpsertPostItems(e.ctx, []*InboxItem{ibPost(u2, p, "reply")})
	require.NoError(t, err)
	require.Len(t, got, 1)
	require.Equal(t, 3, countRows(t, e.s, "wb_inbox"))
}

func TestIbUpsertConcurrentSamePost(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	for round, kinds := range [][2]string{{"mention", "mention"}, {"reply", "reply"}, {"reply", "mention"}} {
		u, p := model.NewId(), model.NewId()
		var wg sync.WaitGroup
		var errs [2]error
		var got [2][]*InboxItem
		start := make(chan struct{})
		for g := 0; g < 2; g++ {
			wg.Add(1)
			go func(g int) {
				defer wg.Done()
				<-start
				got[g], errs[g] = e.s.UpsertPostItems(e.ctx, []*InboxItem{ibPost(u, p, kinds[g])})
			}(g)
		}
		close(start)
		wg.Wait()
		require.NoError(t, errs[0], "round %d", round)
		require.NoError(t, errs[1], "round %d", round)
		var n int
		require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_inbox WHERE user_id = $1 AND post_id = $2`, u, p).Scan(&n))
		require.Equal(t, 1, n, "round %d", round)
		returned := len(got[0]) + len(got[1])
		if kinds[0] == kinds[1] {
			require.Equal(t, 1, returned, "round %d: exactly one goroutine reports the insert", round)
		} else {
			require.Equal(t, "mention", ibGet(t, e, u, p).Kind, "round %d", round)
			require.GreaterOrEqual(t, returned, 1)
		}
	}
}

func TestIbUpsertSnippetRunesBoundary(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	u := model.NewId()
	cases := []struct {
		name  string
		in    string
		runes int
	}{
		{"ascii300", strings.Repeat("a", 300), 300},
		{"ascii301", strings.Repeat("a", 301), 300},
		{"cjk299", strings.Repeat("界", 299), 299},
		{"cjk300", strings.Repeat("界", 300), 300},
		{"cjk301", strings.Repeat("界", 301), 300},
		{"emoji300", strings.Repeat("😀", 300), 300},
		{"emoji301", strings.Repeat("😀", 301), 300},
		{"emojiMixed", strings.Repeat("a", 299) + "😀😀", 300},
		{"empty", "", 0},
	}
	for _, c := range cases {
		p := model.NewId()
		it := ibPost(u, p, "mention")
		it.Snippet = c.in
		got, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{it})
		require.NoError(t, err, c.name)
		require.Len(t, got, 1, c.name)
		require.Equal(t, c.runes, len([]rune(got[0].Snippet)), c.name)
		stored := ibGet(t, e, u, p).Snippet
		require.Equal(t, got[0].Snippet, stored, c.name)
		require.True(t, strings.HasPrefix(c.in, stored), c.name)
	}
}

func TestIbUpsertInvalidText(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	u := model.NewId()
	for name, s := range map[string]string{
		"nul":         "a\x00b",
		"invalidUTF8": "ab\xffcd",
		"lone byte":   "\xc3",
	} {
		it := ibPost(u, model.NewId(), "mention")
		it.Snippet = s
		_, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{it})
		require.ErrorIs(t, err, ErrInvalid, name)
	}
	// invalid UTF-8 beyond rune 300 is still rejected (validated before truncation)
	it := ibPost(u, model.NewId(), "mention")
	it.Snippet = strings.Repeat("a", 400) + "\xff"
	_, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{it})
	require.ErrorIs(t, err, ErrInvalid)
	require.Equal(t, 0, countRows(t, e.s, "wb_inbox"))
}

func TestIbUpsertValidationRejectsWholeBatch(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	u := model.NewId()
	mut := []func(*InboxItem){
		func(it *InboxItem) { it.Kind = "issue" },
		func(it *InboxItem) { it.Kind = "" },
		func(it *InboxItem) { it.Kind = "Mention" },
		func(it *InboxItem) { it.UserID = "" },
		func(it *InboxItem) { it.PostID = "" },
		func(it *InboxItem) { it.ActorID = "x" },
		func(it *InboxItem) { it.TeamID = "x" },
		func(it *InboxItem) { it.ChannelID = "x" },
		func(it *InboxItem) { it.RootID = "x" },
	}
	for k, m := range mut {
		bad := ibPost(u, model.NewId(), "mention")
		m(bad)
		_, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{ibPost(u, model.NewId(), "mention"), bad})
		require.ErrorIs(t, err, ErrInvalid, "case %d", k)
	}
	require.Equal(t, 0, countRows(t, e.s, "wb_inbox"), "valid sibling not written")

	// empty optional ids are fine
	ok := ibPost(u, model.NewId(), "reply")
	ok.TeamID, ok.ChannelID, ok.RootID = "", "", ""
	got, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{ok})
	require.NoError(t, err)
	require.Len(t, got, 1)

	// empty / nil batch
	got, err = e.s.UpsertPostItems(e.ctx, nil)
	require.NoError(t, err)
	require.NotNil(t, got)
	require.Empty(t, got)
}

func TestIbUpsertCreateAtAndInputNotMutated(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	u := model.NewId()
	it := ibPost(u, model.NewId(), "mention")
	it.ReadAt = 12345
	it.Snippet = strings.Repeat("x", 310)
	before := time.Now().Add(-time.Second).UnixMilli()
	got, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{it})
	require.NoError(t, err)
	require.GreaterOrEqual(t, got[0].CreateAt, before)
	require.Zero(t, got[0].ReadAt, "caller ReadAt ignored")
	require.Zero(t, ibGet(t, e, u, it.PostID).ReadAt)
	require.Empty(t, it.ID, "input not mutated")
	require.Len(t, it.Snippet, 310)

	it2 := ibPost(u, model.NewId(), "mention")
	it2.CreateAt = 42
	got, err = e.s.UpsertPostItems(e.ctx, []*InboxItem{it2})
	require.NoError(t, err)
	require.Equal(t, int64(42), got[0].CreateAt)
}

func TestIbUpdatePostSnippet(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	u1, u2, p, other := model.NewId(), model.NewId(), model.NewId(), model.NewId()
	a, b, c := ibPost(u1, p, "mention"), ibPost(u2, p, "reply"), ibPost(u1, other, "reply")
	a.CreateAt, b.CreateAt = 100, 200
	_, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{a, b, c})
	require.NoError(t, err)
	require.NoError(t, e.s.MarkAllRead(e.ctx, u1))
	r1 := ibGet(t, e, u1, p)
	r2 := ibGet(t, e, u2, p)

	require.NoError(t, e.s.UpdatePostSnippet(e.ctx, p, strings.Repeat("😀", 301)))
	n1, n2 := ibGet(t, e, u1, p), ibGet(t, e, u2, p)
	require.Equal(t, strings.Repeat("😀", 300), n1.Snippet)
	require.Equal(t, n1.Snippet, n2.Snippet, "all users' rows updated")
	require.Equal(t, r1.ReadAt, n1.ReadAt, "read_at unchanged")
	require.Equal(t, r2.ReadAt, n2.ReadAt)
	require.Zero(t, n2.ReadAt, "unread stays unread")
	require.Equal(t, r1.CreateAt, n1.CreateAt, "create_at unchanged")
	require.Equal(t, r1.Kind, n1.Kind)
	require.Equal(t, "snip", ibGet(t, e, u1, other).Snippet, "other post untouched")

	// empty snippet allowed
	require.NoError(t, e.s.UpdatePostSnippet(e.ctx, p, ""))
	require.Equal(t, "", ibGet(t, e, u2, p).Snippet)

	// unknown post: no error, no rows
	before := countRows(t, e.s, "wb_inbox")
	require.NoError(t, e.s.UpdatePostSnippet(e.ctx, model.NewId(), "x"))
	require.Equal(t, before, countRows(t, e.s, "wb_inbox"))

	// rejections
	require.ErrorIs(t, e.s.UpdatePostSnippet(e.ctx, "", "x"), ErrInvalid)
	require.ErrorIs(t, e.s.UpdatePostSnippet(e.ctx, "bad", "x"), ErrInvalid)
	require.ErrorIs(t, e.s.UpdatePostSnippet(e.ctx, p, "a\x00"), ErrInvalid)
	require.ErrorIs(t, e.s.UpdatePostSnippet(e.ctx, p, "\xff"), ErrInvalid)
	require.Equal(t, "", ibGet(t, e, u2, p).Snippet)
}

func TestIbDeletePostItems(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	i := e.issue(t, "x")
	u1, u2, p, keep := model.NewId(), model.NewId(), model.NewId(), model.NewId()
	_, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{ibPost(u1, p, "mention"), ibPost(u2, p, "reply"), ibPost(u1, keep, "reply")})
	require.NoError(t, err)
	_, err = e.s.AddActivity(e.ctx, &Activity{IssueID: i.ID, TeamID: e.team, ActorID: model.NewId(), Kind: "created"}, []string{u1})
	require.NoError(t, err)
	require.Equal(t, 4, countRows(t, e.s, "wb_inbox"))

	require.NoError(t, e.s.DeletePostItems(e.ctx, p))
	require.Equal(t, 2, countRows(t, e.s, "wb_inbox"), "both users' rows for p gone; other post and issue item kept")
	var n int
	require.NoError(t, e.s.db.QueryRow(`SELECT count(*) FROM wb_inbox WHERE post_id = $1`, p).Scan(&n))
	require.Zero(t, n)

	// idempotent, unknown post fine
	require.NoError(t, e.s.DeletePostItems(e.ctx, p))
	require.NoError(t, e.s.DeletePostItems(e.ctx, model.NewId()))
	// empty post id must not wipe issue items (post_id = '')
	require.ErrorIs(t, e.s.DeletePostItems(e.ctx, ""), ErrInvalid)
	require.ErrorIs(t, e.s.DeletePostItems(e.ctx, "x"), ErrInvalid)
	require.Equal(t, 2, countRows(t, e.s, "wb_inbox"))
}

func TestIbListInboxPerPageBounds(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	u := model.NewId()
	ibSeed(t, e, u, 205)
	for _, c := range []struct{ per, want int }{
		{0, 60}, {-1, 60}, {math.MinInt, 60}, {1, 1}, {199, 199}, {200, 200}, {201, 200}, {1000, 200}, {math.MaxInt, 200},
	} {
		got, err := e.s.ListInbox(e.ctx, u, 0, c.per)
		require.NoError(t, err, "per %d", c.per)
		require.Len(t, got, c.want, "per %d", c.per)
	}
	// last partial page and beyond
	got, err := e.s.ListInbox(e.ctx, u, 1, 200)
	require.NoError(t, err)
	require.Len(t, got, 5)
	got, err = e.s.ListInbox(e.ctx, u, 2, 200)
	require.NoError(t, err)
	require.NotNil(t, got)
	require.Empty(t, got)
}

func TestIbListInboxPageBounds(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	u := model.NewId()
	ibSeed(t, e, u, 3)
	first, err := e.s.ListInbox(e.ctx, u, 0, 2)
	require.NoError(t, err)
	for _, page := range []int{-1, math.MinInt} {
		got, err := e.s.ListInbox(e.ctx, u, page, 2)
		require.NoError(t, err)
		require.Equal(t, ibIDs(first), ibIDs(got), "page %d behaves as 0", page)
	}
	for _, c := range []struct{ page, per int }{
		{math.MaxInt, 2}, {math.MaxInt, 0}, {math.MaxInt, 200}, {math.MaxInt / 200, 200}, {math.MaxInt/200 + 1, 200}, {math.MaxInt / 60, 0},
	} {
		got, err := e.s.ListInbox(e.ctx, u, c.page, c.per)
		require.NoError(t, err, "page %d per %d", c.page, c.per)
		require.NotNil(t, got)
		require.Empty(t, got)
	}
	// unknown user, invalid user
	got, err := e.s.ListInbox(e.ctx, model.NewId(), 0, 0)
	require.NoError(t, err)
	require.NotNil(t, got)
	require.Empty(t, got)
	_, err = e.s.ListInbox(e.ctx, "", 0, 0)
	require.ErrorIs(t, err, ErrInvalid)
}

func TestIbListInboxOrderingTiesByIDDesc(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	u := model.NewId()
	var items []*InboxItem
	for k := 0; k < 7; k++ {
		it := ibPost(u, model.NewId(), "reply")
		it.CreateAt = 5000
		items = append(items, it)
	}
	newer := ibPost(u, model.NewId(), "mention")
	newer.CreateAt = 6000
	older := ibPost(u, model.NewId(), "mention")
	older.CreateAt = 4000
	items = append(items, older, newer)
	got, err := e.s.UpsertPostItems(e.ctx, items)
	require.NoError(t, err)
	var tie []string
	for _, it := range got[:7] {
		tie = append(tie, it.ID)
	}
	sort.Sort(sort.Reverse(sort.StringSlice(tie)))
	want := append([]string{got[8].ID}, tie...)
	want = append(want, got[7].ID)

	for run := 0; run < 3; run++ {
		list, err := e.s.ListInbox(e.ctx, u, 0, 0)
		require.NoError(t, err)
		require.Equal(t, want, ibIDs(list), "run %d", run)
	}
	// paging across the tie: no gaps, no overlap
	var paged []string
	for page := 0; page < 5; page++ {
		list, err := e.s.ListInbox(e.ctx, u, page, 2)
		require.NoError(t, err)
		paged = append(paged, ibIDs(list)...)
	}
	require.Equal(t, want, paged)
}

func TestIbListInboxIssueJoin(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	i := e.issue(t, "Old title")
	u := model.NewId()
	_, err := e.s.AddActivity(e.ctx, &Activity{IssueID: i.ID, TeamID: e.team, ActorID: model.NewId(), Kind: "updated",
		Changes: []byte(`{"title":["a","b"]}`)}, []string{u})
	require.NoError(t, err)
	_, err = e.s.UpsertPostItems(e.ctx, []*InboxItem{ibPost(u, model.NewId(), "mention")})
	require.NoError(t, err)

	newTitle := "New title"
	_, err = e.s.PatchIssue(e.ctx, i.ID, IssuePatch{Title: &newTitle})
	require.NoError(t, err)

	find := func() (*InboxItem, *InboxItem) {
		list, err := e.s.ListInbox(e.ctx, u, 0, 0)
		require.NoError(t, err)
		require.Len(t, list, 2)
		var iss, post *InboxItem
		for _, it := range list {
			if it.Kind == "issue" {
				iss = it
			} else {
				post = it
			}
		}
		require.NotNil(t, iss)
		require.NotNil(t, post)
		return iss, post
	}
	iss, post := find()
	require.Equal(t, "TSK-1", iss.IssueKey)
	require.Equal(t, "New title", iss.IssueTitle, "current title, not the one at activity time")
	var ch map[string][]string
	require.NoError(t, json.Unmarshal(iss.Changes, &ch))
	require.Equal(t, []string{"a", "b"}, ch["title"])
	require.Empty(t, post.IssueKey)
	require.Empty(t, post.IssueTitle)
	require.Nil(t, post.Changes)

	// soft-deleted issue: item is still listed and still carries key/title
	// (the join does not filter delete_at). Documented behaviour, see report.
	require.NoError(t, e.s.DeleteIssue(e.ctx, i.ID))
	iss, _ = find()
	require.Equal(t, "TSK-1", iss.IssueKey)
	require.Equal(t, "New title", iss.IssueTitle)
}

func TestIbUnreadCountAfterUpgrade(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	u, p := model.NewId(), model.NewId()
	require.Equal(t, 0, ibUnread(t, e, u))
	_, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{ibPost(u, p, "reply")})
	require.NoError(t, err)
	require.Equal(t, 1, ibUnread(t, e, u))
	require.NoError(t, e.s.MarkRead(e.ctx, u, []string{ibGet(t, e, u, p).ID}))
	require.Equal(t, 0, ibUnread(t, e, u))
	_, err = e.s.UpsertPostItems(e.ctx, []*InboxItem{ibPost(u, p, "mention")})
	require.NoError(t, err)
	require.Equal(t, 1, ibUnread(t, e, u), "upgrade makes it unread again")
	// a reply after the mention does not change the count
	_, err = e.s.UpsertPostItems(e.ctx, []*InboxItem{ibPost(u, p, "reply")})
	require.NoError(t, err)
	require.Equal(t, 1, ibUnread(t, e, u))
	_, err = e.s.UnreadCount(e.ctx, "x")
	require.ErrorIs(t, err, ErrInvalid)
}

func TestIbMarkReadLimitsAndScope(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	u, other := model.NewId(), model.NewId()
	mine := ibSeed(t, e, u, 3)
	theirs := ibSeed(t, e, other, 2)

	// 201 ids rejected, 200 accepted
	ids := make([]string, 201)
	for k := range ids {
		ids[k] = model.NewId()
	}
	require.ErrorIs(t, e.s.MarkRead(e.ctx, u, ids), ErrInvalid)
	require.NoError(t, e.s.MarkRead(e.ctx, u, ids[:200]))
	require.Equal(t, 3, ibUnread(t, e, u))

	// mixed valid/invalid: whole call rejected, nothing marked
	require.ErrorIs(t, e.s.MarkRead(e.ctx, u, []string{mine[0].ID, "bad"}), ErrInvalid)
	require.ErrorIs(t, e.s.MarkRead(e.ctx, u, []string{mine[0].ID, ""}), ErrInvalid)
	require.Equal(t, 3, ibUnread(t, e, u))

	// other user's ids ignored
	require.NoError(t, e.s.MarkRead(e.ctx, u, []string{theirs[0].ID, theirs[1].ID}))
	require.Equal(t, 2, ibUnread(t, e, other))
	require.Equal(t, 3, ibUnread(t, e, u))

	// duplicates
	require.NoError(t, e.s.MarkRead(e.ctx, u, []string{mine[0].ID, mine[0].ID, mine[0].ID}))
	require.Equal(t, 2, ibUnread(t, e, u))

	// already-read rows keep their first read_at
	first := ibGet(t, e, u, mine[0].PostID).ReadAt
	require.NotZero(t, first)
	time.Sleep(5 * time.Millisecond)
	require.NoError(t, e.s.MarkRead(e.ctx, u, []string{mine[0].ID, mine[1].ID}))
	require.Equal(t, first, ibGet(t, e, u, mine[0].PostID).ReadAt)
	require.Equal(t, 1, ibUnread(t, e, u))

	// empty / nil
	require.NoError(t, e.s.MarkRead(e.ctx, u, nil))
	require.NoError(t, e.s.MarkRead(e.ctx, u, []string{}))
	require.ErrorIs(t, e.s.MarkRead(e.ctx, "", []string{mine[2].ID}), ErrInvalid)
	require.Equal(t, 1, ibUnread(t, e, u))
}

func TestIbMarkAllReadScopeAndIdempotent(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	u, other := model.NewId(), model.NewId()
	mine := ibSeed(t, e, u, 2)
	ibSeed(t, e, other, 2)
	require.NoError(t, e.s.MarkAllRead(e.ctx, u))
	require.Equal(t, 0, ibUnread(t, e, u))
	require.Equal(t, 2, ibUnread(t, e, other), "other user untouched")
	first := ibGet(t, e, u, mine[0].PostID).ReadAt
	time.Sleep(5 * time.Millisecond)
	require.NoError(t, e.s.MarkAllRead(e.ctx, u))
	require.Equal(t, first, ibGet(t, e, u, mine[0].PostID).ReadAt, "second call does not rewrite read_at")
	require.NoError(t, e.s.MarkAllRead(e.ctx, model.NewId()), "user with no items")
	require.ErrorIs(t, e.s.MarkAllRead(e.ctx, "nope"), ErrInvalid)
}

func TestIbAddActivityChangesShapes(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	i := e.issue(t, "x")
	add := func(changes []byte) (*Activity, error) {
		a := &Activity{IssueID: i.ID, TeamID: e.team, ActorID: model.NewId(), Kind: "updated", Changes: changes}
		_, err := e.s.AddActivity(e.ctx, a, []string{model.NewId()})
		return a, err
	}
	stored := func(id string) string {
		var s string
		require.NoError(t, e.s.db.QueryRow(`SELECT changes::text FROM wb_activity WHERE id = $1`, id).Scan(&s))
		return s
	}
	// only JSON objects are accepted
	for in, want := range map[string]string{`  {}  `: "{}", `{"a":[1,{"b":"c"}]}`: `{"a": [1, {"b": "c"}]}`} {
		a, err := add([]byte(in))
		require.NoError(t, err, in)
		require.Equal(t, want, stored(a.ID), in)
	}
	empty, err := add([]byte{})
	require.NoError(t, err)
	require.Equal(t, "{}", stored(empty.ID))

	// invalid JSON rejected before the DB
	n := countRows(t, e.s, "wb_activity")
	for _, in := range []string{`{`, `nul`, `{"a":1,}`, `{} {}`, "\x00", `null`, `[]`, `1`, `"s"`} {
		_, err := add([]byte(in))
		require.ErrorIs(t, err, ErrInvalid, "%q", in)
	}
	require.Equal(t, n, countRows(t, e.s, "wb_activity"))

	// JSON Go accepts but Postgres jsonb rejects: ErrInvalid, nothing written
	inboxBefore := countRows(t, e.s, "wb_inbox")
	for _, in := range []string{`{"a":"\u0000"}`, "{\"a\":\"\xff\"}"} {
		_, err := add([]byte(in))
		require.ErrorIs(t, err, ErrInvalid, "%q", in)
	}
	require.Equal(t, n, countRows(t, e.s, "wb_activity"))
	require.Equal(t, inboxBefore, countRows(t, e.s, "wb_inbox"))

	// 1 MB object accepted
	big := []byte(`{"d":"` + strings.Repeat("x", 1<<20) + `"}`)
	a, err := add(big)
	require.NoError(t, err)
	var l int
	require.NoError(t, e.s.db.QueryRow(`SELECT length(changes->>'d') FROM wb_activity WHERE id = $1`, a.ID).Scan(&l))
	require.Equal(t, 1<<20, l)
}

func TestIbAddActivityRejectsBeforeDB(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	i := e.issue(t, "x")
	for _, kind := range []string{"", "Updated", "UPDATED", "comment", "created "} {
		a := &Activity{IssueID: i.ID, TeamID: e.team, ActorID: model.NewId(), Kind: kind}
		_, err := e.s.AddActivity(e.ctx, a, []string{model.NewId()})
		require.ErrorIs(t, err, ErrInvalid, "kind %q", kind)
		require.Empty(t, a.ID, "kind %q: rejected before touching the DB", kind)
	}
	// invalid recipient anywhere in the list: whole call rejected
	for _, pos := range []int{0, 500, 999} {
		rcpt := make([]string, 1000)
		for k := range rcpt {
			rcpt[k] = model.NewId()
		}
		rcpt[pos] = model.NewId()[:25] + "-"
		a := &Activity{IssueID: i.ID, TeamID: e.team, ActorID: model.NewId(), Kind: "updated"}
		_, err := e.s.AddActivity(e.ctx, a, rcpt)
		require.ErrorIs(t, err, ErrInvalid, "pos %d", pos)
	}
	require.Equal(t, 0, countRows(t, e.s, "wb_activity"))
	require.Equal(t, 0, countRows(t, e.s, "wb_inbox"))

	// FK failure (unknown issue) rolls back activity and inbox rows
	a := &Activity{IssueID: model.NewId(), TeamID: e.team, ActorID: model.NewId(), Kind: "updated"}
	_, err := e.s.AddActivity(e.ctx, a, []string{model.NewId(), model.NewId()})
	require.Error(t, err)
	require.NotErrorIs(t, err, ErrInvalid)
	require.Equal(t, 0, countRows(t, e.s, "wb_activity"))
	require.Equal(t, 0, countRows(t, e.s, "wb_inbox"))
}

func TestIbAddActivityRecipientsEdge(t *testing.T) {
	e := newIssueEnv(t, "TSK")
	i := e.issue(t, "x")
	actor := model.NewId()

	// only the actor, repeated: activity written, no items
	items, err := e.s.AddActivity(e.ctx, &Activity{IssueID: i.ID, TeamID: e.team, ActorID: actor, Kind: "updated"},
		[]string{actor, actor})
	require.NoError(t, err)
	require.NotNil(t, items)
	require.Empty(t, items)
	require.Equal(t, 1, countRows(t, e.s, "wb_activity"))
	require.Equal(t, 0, countRows(t, e.s, "wb_inbox"))

	// 1000 distinct recipients plus duplicates and the actor: one row each, under 2s
	rcpt := make([]string, 1000)
	for k := range rcpt {
		rcpt[k] = model.NewId()
	}
	all := append(append([]string{actor}, rcpt...), rcpt[:50]...)
	start := time.Now()
	items, err = e.s.AddActivity(e.ctx, &Activity{IssueID: i.ID, TeamID: e.team, ActorID: actor, Kind: "updated"}, all)
	took := time.Since(start)
	require.NoError(t, err)
	require.Len(t, items, 1000)
	require.Equal(t, 1000, countRows(t, e.s, "wb_inbox"))
	require.Less(t, took, budget(2*time.Second), "1000 recipients took %s", took)
	// order of recipients preserved, all unread, all issue kind
	for k, it := range items {
		require.Equal(t, rcpt[k], it.UserID)
		require.Equal(t, "issue", it.Kind)
		require.Zero(t, it.ReadAt)
		require.Empty(t, it.PostID)
	}
	require.Equal(t, 1, ibUnread(t, e, rcpt[0]))
	require.Equal(t, 0, ibUnread(t, e, actor))

	// two activities to the same user: two issue items (no post-based dedupe)
	u := model.NewId()
	for k := 0; k < 2; k++ {
		_, err = e.s.AddActivity(e.ctx, &Activity{IssueID: i.ID, TeamID: e.team, ActorID: actor, Kind: "updated"}, []string{u})
		require.NoError(t, err)
	}
	require.Equal(t, 2, ibUnread(t, e, u))
}
