package store

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---- helpers ----

func cardEdgeItem(user string, c *Card) *InboxItem {
	return &InboxItem{UserID: user, Kind: "card", TeamID: c.TeamID, CardID: c.ID, ActorID: c.CreatedBy, Snippet: "Moved to Done"}
}

func cardEdgeNotify(t *testing.T, s *Store, items ...*InboxItem) []*InboxItem {
	t.Helper()
	got, err := s.AddCardItems(context.Background(), items)
	require.NoError(t, err)
	require.Len(t, got, len(items))
	return got
}

func cardEdgeInbox(t *testing.T, s *Store, user string) []*InboxItem {
	t.Helper()
	got, err := s.ListInbox(context.Background(), user, 0, 0)
	require.NoError(t, err)
	return got
}

func cardEdgeUnread(t *testing.T, s *Store, user string) int {
	t.Helper()
	n, err := s.UnreadCount(context.Background(), user)
	require.NoError(t, err)
	return n
}

// cardEdgeOtherKinds gives user one unread item of each older kind, created at
// 1 to 5, and returns the JSON each must have. It is spelled out in full, so
// that a new key on an old kind shows.
func cardEdgeOtherKinds(t *testing.T, s *Store, user string) map[string]string {
	t.Helper()
	want := map[string]string{}
	for i, kind := range []string{"mention", "reply", "issue", "doc", "event"} {
		id, ref := model.NewId(), model.NewId()
		post, activity, doc, event := "", "", "", ""
		switch kind {
		case "issue":
			activity = ref
		case "doc":
			doc = ref
		case "event":
			event = ref
		default:
			post = ref
		}
		cardEdgeExec(t, s.db, `INSERT INTO wb_inbox (id, user_id, kind, actor_id, snippet, create_at, post_id, activity_id, doc_id, event_id) VALUES ($1,$2,$3,$2,'text',$4,$5,$6,$7,$8)`,
			id, user, kind, i+1, post, activity, doc, event)
		snippet, tail := "text", ""
		if kind == "event" {
			snippet, tail = "", `,"event_id":"`+event+`"`
		}
		activityKind := ""
		if kind == "event" {
			activityKind = `"activity_kind":"text",`
		}
		want[id] = fmt.Sprintf(`{"id":%q,"user_id":%q,"kind":%q,"team_id":"","channel_id":"","post_id":%q,"root_id":"","activity_id":%q,"actor_id":%q,"snippet":%q,"create_at":%d,"read_at":0,%s"doc_id":%q%s}`,
			id, user, kind, post, activity, user, snippet, i+1, activityKind, doc, tail)
	}
	return want
}

// ---- AddCardItems ----

func TestCardEdgeInboxRejects(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	c := cardEdgeCard(t, s, cardEdgeType(t, s, nil), nil)
	good := func() *InboxItem { return cardEdgeItem(model.NewId(), c) }
	refused := func(name, field string, bad *InboxItem) {
		t.Helper()
		// Bad first, in the middle and last.
		for at := range 3 {
			items := []*InboxItem{good(), good(), good()}
			items[at] = bad
			got, err := s.AddCardItems(ctx, items)
			assert.ErrorIs(t, err, ErrInvalid, "%s at %d", name, at)
			assert.ErrorContains(t, err, field, "%s at %d", name, at)
			assert.Nil(t, got, name)
		}
	}
	id := model.NewId()
	for field, set := range map[string]func(*InboxItem, string){
		"card_id":  func(it *InboxItem, v string) { it.CardID = v },
		"team_id":  func(it *InboxItem, v string) { it.TeamID = v },
		"user_id":  func(it *InboxItem, v string) { it.UserID = v },
		"actor_id": func(it *InboxItem, v string) { it.ActorID = v },
	} {
		for _, v := range []string{"", " ", id[:25], id + "a", id[:25] + "'", id[:25] + "\x00", id + " "} {
			bad := good()
			set(bad, v)
			refused(fmt.Sprintf("%s %q", field, v), field, bad)
		}
	}
	for _, kind := range []string{"", "Card", "card ", "cards", "mention", "reply", "issue", "doc", "event"} {
		bad := good()
		bad.Kind = kind
		refused("kind "+kind, "kind", bad)
	}
	for _, text := range []string{"\x00", "a\xffb", strings.Repeat("a", 400) + "\x00"} {
		bad := good()
		bad.Snippet = text
		refused(fmt.Sprintf("snippet %.10q", text), "snippet", bad)
	}
	refused("nil item", "item", nil)
	assert.Zero(t, countRows(t, s, "wb_inbox"))

	for _, items := range [][]*InboxItem{nil, {}} {
		got, err := s.AddCardItems(ctx, items)
		assert.NoError(t, err)
		assert.Empty(t, got)
	}
	assert.Zero(t, countRows(t, s, "wb_inbox"))
}

func TestCardEdgeInboxFailedInsertWritesNothing(t *testing.T) {
	s := newProjectStore(t)
	c := cardEdgeCard(t, s, cardEdgeType(t, s, nil), nil)
	item := func(text string) *InboxItem {
		it := cardEdgeItem(model.NewId(), c)
		it.Snippet = text
		return it
	}
	// The items are valid, but the database refuses the last one.
	cardEdgeExec(t, s.db, `ALTER TABLE wb_inbox ADD CONSTRAINT refuse CHECK (snippet <> 'refused')`)
	_, err := s.AddCardItems(context.Background(), []*InboxItem{item("a"), item("b"), item("refused")})
	feCheckCode(t, err, "23514")
	assert.Zero(t, countRows(t, s, "wb_inbox"))

	// A context that is already over, and one that ends during the insert.
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err = s.AddCardItems(ctx, []*InboxItem{item("a")})
	assert.ErrorIs(t, err, context.Canceled)
	tx, err := s.db.Begin()
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	cardEdgeExec(t, tx, `LOCK TABLE wb_inbox IN SHARE MODE`)
	ctx, cancel = context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	mtWithin(t, 10*time.Second, func() { _, err = s.AddCardItems(ctx, []*InboxItem{item("a"), item("b")}) })
	assert.Error(t, err)
	require.NoError(t, tx.Rollback())
	assert.Zero(t, countRows(t, s, "wb_inbox"))
	cardEdgeNotify(t, s, item("a"))
}

func TestCardEdgeInboxFillsAndKeepsOrder(t *testing.T) {
	s := newProjectStore(t)
	c := cardEdgeCard(t, s, cardEdgeType(t, s, nil), nil)
	twice, once := model.NewId(), model.NewId()
	sent := []*InboxItem{cardEdgeItem(twice, c), cardEdgeItem(once, c), cardEdgeItem(twice, c)}
	texts := []string{strings.Repeat("😀", 300), "", strings.Repeat("日", 301)}
	stored := []string{texts[0], "", strings.Repeat("日", 300)}
	for i, it := range sent {
		it.Snippet, it.ID, it.CreateAt = texts[i], model.NewId(), 5
	}
	old := sent[0].ID
	from := model.GetMillis()
	got := cardEdgeNotify(t, s, sent...)
	to := model.GetMillis()
	assert.NotEqual(t, old, got[0].ID, "a sent id is not used")
	assert.Equal(t, []string{twice, once, twice}, []string{got[0].UserID, got[1].UserID, got[2].UserID})

	byID := map[string]*InboxItem{}
	for _, it := range append(cardEdgeInbox(t, s, twice), cardEdgeInbox(t, s, once)...) {
		byID[it.ID] = it
	}
	require.Len(t, byID, 3, "the same person twice gives two items")
	for i, it := range got {
		assert.True(t, model.IsValidId(it.ID))
		assert.True(t, it.CreateAt >= from && it.CreateAt <= to, "create_at %d", it.CreateAt)
		assert.Equal(t, stored[i], it.Snippet)
		require.Contains(t, byID, it.ID)
		want := *it
		want.CardTitle = c.Title
		assert.Equal(t, &want, byID[it.ID])
	}
}

// ---- ListInbox ----

func TestCardEdgeInboxTitleFollowsCard(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	ct := cardEdgeType(t, s, nil)
	c, other := cardEdgeCard(t, s, ct, nil), cardEdgeCard(t, s, ct, nil)
	u := model.NewId()
	cardEdgeNotify(t, s, cardEdgeItem(u, c), cardEdgeItem(u, c), cardEdgeItem(u, other))
	title := "Renamed 😀"
	_, _, err := cardEdgePatch(s, c, CardPatch{Title: &title})
	require.NoError(t, err)
	titles := map[string][]string{}
	for _, it := range cardEdgeInbox(t, s, u) {
		titles[it.CardID] = append(titles[it.CardID], it.CardTitle)
		assert.Equal(t, "Moved to Done", it.Snippet)
	}
	assert.Equal(t, map[string][]string{c.ID: {title, title}, other.ID: {"card"}}, titles)

	// Deleting a card takes its items along.
	require.NoError(t, s.DeleteCard(ctx, c.ID))
	left := cardEdgeInbox(t, s, u)
	require.Len(t, left, 1)
	assert.Equal(t, other.ID, left[0].CardID)
	assert.Equal(t, 1, cardEdgeUnread(t, s, u))

	// A notice that arrives after the card, and even its type, is gone.
	require.NoError(t, s.DeleteCard(ctx, other.ID))
	assert.Empty(t, cardEdgeInbox(t, s, u))
	cardEdgeNotify(t, s, cardEdgeItem(u, c))
	require.NoError(t, s.DeleteCardType(ctx, ct.ID))
	left = cardEdgeInbox(t, s, u)
	require.Len(t, left, 1)
	raw, err := json.Marshal(left[0])
	require.NoError(t, err)
	assert.Contains(t, string(raw), `"card_id":"`+c.ID+`"`)
	assert.NotContains(t, string(raw), "card_title")
	assert.NoError(t, s.MarkAllRead(ctx, u))
}

func TestCardEdgeInboxMixedKinds(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	c := cardEdgeCard(t, s, cardEdgeType(t, s, nil), nil)
	u, stranger := model.NewId(), model.NewId()
	want := cardEdgeOtherKinds(t, s, u)
	cards := cardEdgeNotify(t, s, cardEdgeItem(u, c), cardEdgeItem(u, c), cardEdgeItem(stranger, c))
	mine, theirs := cards[:2], cards[2]
	// Put the two card items between the others: event, card, issue, card, mention.
	cardEdgeExec(t, s.db, `UPDATE wb_inbox SET create_at = create_at * 10 WHERE kind <> 'card'`)
	for i, it := range mine {
		cardEdgeExec(t, s.db, `UPDATE wb_inbox SET create_at = $2 WHERE id = $1`, it.ID, 15+20*i)
		want[it.ID] = fmt.Sprintf(`{"id":%q,"user_id":%q,"kind":"card","team_id":%q,"channel_id":"","post_id":"","root_id":"","activity_id":"","actor_id":%q,"snippet":"Moved to Done","create_at":%d,"read_at":0,"doc_id":"","card_id":%q,"card_title":"card"}`,
			it.ID, u, c.TeamID, c.CreatedBy, 15+20*i, c.ID)
	}

	list := cardEdgeInbox(t, s, u)
	kinds := []string{}
	for _, it := range list {
		kinds = append(kinds, it.Kind)
		raw, err := json.Marshal(it)
		require.NoError(t, err)
		if it.Kind != "card" {
			assert.NotContains(t, string(raw), "card_")
			raw = []byte(strings.Replace(string(raw), fmt.Sprintf(`"create_at":%d,`, it.CreateAt), fmt.Sprintf(`"create_at":%d,`, it.CreateAt/10), 1))
		}
		assert.Equal(t, want[it.ID], string(raw), it.Kind)
	}
	assert.Equal(t, []string{"event", "doc", "card", "issue", "reply", "card", "mention"}, kinds)

	// Pages of two add up to the whole list.
	paged := []*InboxItem{}
	for page, size := range []int{2, 2, 2, 1, 0} {
		got, err := s.ListInbox(ctx, u, page, 2)
		require.NoError(t, err)
		assert.Len(t, got, size, "page %d", page)
		paged = append(paged, got...)
	}
	assert.Equal(t, list, paged)

	// Read state, with the other person's item never touched or shown.
	assert.Equal(t, 7, cardEdgeUnread(t, s, u))
	require.NoError(t, s.MarkRead(ctx, stranger, []string{mine[0].ID, mine[1].ID}))
	assert.Equal(t, 7, cardEdgeUnread(t, s, u), "someone else cannot mark it")
	assert.Equal(t, 1, cardEdgeUnread(t, s, stranger))
	require.NoError(t, s.MarkRead(ctx, u, []string{mine[0].ID, theirs.ID}))
	assert.Equal(t, 6, cardEdgeUnread(t, s, u))
	for _, it := range cardEdgeInbox(t, s, u) {
		assert.Equal(t, it.ID == mine[0].ID, it.ReadAt > 0, it.Kind)
	}
	require.NoError(t, s.MarkAllRead(ctx, u))
	assert.Zero(t, cardEdgeUnread(t, s, u))
	assert.Len(t, cardEdgeInbox(t, s, u), 7, "read items stay listed")

	got := cardEdgeInbox(t, s, stranger)
	require.Len(t, got, 1)
	assert.Equal(t, theirs.ID, got[0].ID)
	assert.Zero(t, got[0].ReadAt)
	assert.Equal(t, 1, cardEdgeUnread(t, s, stranger))
	assert.Empty(t, cardEdgeInbox(t, s, model.NewId()))
	assert.Empty(t, cardEdgeInbox(t, s, c.CreatedBy), "the actor has no item of their own")
}
