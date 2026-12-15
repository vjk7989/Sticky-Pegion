package store

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/lib/pq"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

// Edge tests for H6.4 (ADR-041): "event" inbox items.

func ieItem(e *evEnv, user, ev, kind string) *EventInboxItem {
	return &EventInboxItem{UserID: user, TeamID: e.team, EventID: ev, ActorID: e.user, ActivityKind: kind}
}

func ieList(t *testing.T, e *evEnv, user string) []*InboxItem {
	t.Helper()
	got, err := e.s.ListInbox(e.ctx, user, 0, 0)
	require.NoError(t, err)
	return got
}

func ieUnread(t *testing.T, e *evEnv, user string) int {
	t.Helper()
	n, err := e.s.UnreadCount(e.ctx, user)
	require.NoError(t, err)
	return n
}

// ieRawRow inserts a non-event inbox row with a fixed create_at.
func ieRawRow(t *testing.T, e *evEnv, id, user, kind, snippet string, createAt int64) {
	t.Helper()
	var channel, post string
	if kind == "mention" || kind == "reply" {
		channel, post = model.NewId(), model.NewId()
	}
	var doc string
	if kind == "doc" {
		doc = model.NewId()
	}
	_, err := e.s.db.ExecContext(e.ctx, `INSERT INTO wb_inbox (id, user_id, kind, team_id, channel_id, post_id, actor_id, snippet, create_at, doc_id)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, id, user, kind, e.team, channel, post, e.user, snippet, createAt, doc)
	require.NoError(t, err)
}

func ieJSON(t *testing.T, it *InboxItem) map[string]any {
	t.Helper()
	b, err := json.Marshal(it)
	require.NoError(t, err)
	var m map[string]any
	require.NoError(t, json.Unmarshal(b, &m))
	return m
}

// --- Batches ---

func TestIeBatchOf1000(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base())
	in := make([]*EventInboxItem, 0, 1000)
	for range 1000 {
		in = append(in, ieItem(e, model.NewId(), ev.ID, "invited"))
	}
	out, err := e.s.AddEventItems(e.ctx, in)
	require.NoError(t, err)
	require.Len(t, out, 1000)
	assert.Equal(t, 1000, countRows(t, e.s, "wb_inbox"))
	ids := map[string]bool{}
	for i, it := range out {
		assert.Equal(t, in[i].UserID, it.UserID, "input order kept")
		ids[it.ID] = true
	}
	assert.Len(t, ids, 1000, "distinct ids")
	assert.Equal(t, 1, ieUnread(t, e, in[999].UserID))
}

func TestIeBatchAllActorWritesNothing(t *testing.T) {
	e := newEvEnv(t)
	ev, ev2 := e.create(t, e.base()), e.create(t, e.base())
	out, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{
		ieItem(e, e.user, ev.ID, "invited"),
		ieItem(e, e.user, ev.ID, "updated"),
		ieItem(e, e.user, ev2.ID, "cancelled"),
	})
	require.NoError(t, err)
	assert.NotNil(t, out)
	assert.Empty(t, out)
	assert.Equal(t, 0, countRows(t, e.s, "wb_inbox"))
}

func TestIeBatchMixedInvalidIsAtomic(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base())
	for _, pos := range []int{0, 5, 10} {
		in := []*EventInboxItem{}
		for range 10 {
			in = append(in, ieItem(e, model.NewId(), ev.ID, "invited"))
		}
		bad := ieItem(e, model.NewId(), ev.ID, "deleted")
		in = append(in[:pos], append([]*EventInboxItem{bad}, in[pos:]...)...)
		_, err := e.s.AddEventItems(e.ctx, in)
		assert.ErrorIs(t, err, ErrInvalid, "bad item at %d", pos)
	}
	// An invalid item is rejected even when it would be skipped as the actor's own.
	_, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{ieItem(e, model.NewId(), ev.ID, "invited"), ieItem(e, e.user, ev.ID, "bogus")})
	assert.ErrorIs(t, err, ErrInvalid)
	// A nil after a duplicate is still rejected.
	u := model.NewId()
	_, err = e.s.AddEventItems(e.ctx, []*EventInboxItem{ieItem(e, u, ev.ID, "invited"), ieItem(e, u, ev.ID, "invited"), nil})
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Equal(t, 0, countRows(t, e.s, "wb_inbox"))
}

func TestIeSameUserEventDifferentKindsKept(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base())
	u := model.NewId()
	out, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{
		ieItem(e, u, ev.ID, "invited"), ieItem(e, u, ev.ID, "updated"), ieItem(e, u, ev.ID, "cancelled"),
		ieItem(e, u, ev.ID, "updated"), // repeat collapses
	})
	require.NoError(t, err)
	require.Len(t, out, 3)
	kinds := map[string]bool{}
	for _, it := range ieList(t, e, u) {
		kinds[it.ActivityKind] = true
		assert.Equal(t, ev.ID, it.EventID)
	}
	assert.Equal(t, map[string]bool{"invited": true, "updated": true, "cancelled": true}, kinds)
}

// Finding: dedupe is per batch only. Two calls with the same user, event and
// kind store two rows (and the user sees two identical notices).
func TestIeCrossBatchRepeatsDuplicate(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base())
	u := model.NewId()
	for range 2 {
		_, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{ieItem(e, u, ev.ID, "invited")})
		require.NoError(t, err)
	}
	got := ieList(t, e, u)
	require.Len(t, got, 2, "cross-batch repeats are not deduped")
	assert.NotEqual(t, got[0].ID, got[1].ID)
	assert.Equal(t, got[0].ActivityKind, got[1].ActivityKind)
	assert.Equal(t, 2, ieUnread(t, e, u))
}

func TestIeKindCasingAndSpellingRejected(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base())
	for _, k := range []string{"Invited", " invited", "invited ", "INVITED", "Updated", "Cancelled", "canceled", "invited\x00", "deleted", "created", "event"} {
		_, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{ieItem(e, model.NewId(), ev.ID, k)})
		assert.ErrorIs(t, err, ErrInvalid, "%q", k)
	}
	assert.Equal(t, 0, countRows(t, e.s, "wb_inbox"))
}

func TestIeBadIDsAreErrInvalidNotPq(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base())
	good := model.NewId()
	bad := map[string]string{
		"empty":        "",
		"25 chars":     good[:25],
		"27 chars":     good + "a",
		"NUL":          good[:25] + "\x00",
		"invalid utf8": "\xff" + good[:25],
		"space":        " " + good[:25],
	}
	fields := map[string]func(*EventInboxItem, string){
		"user":  func(i *EventInboxItem, v string) { i.UserID = v },
		"team":  func(i *EventInboxItem, v string) { i.TeamID = v },
		"event": func(i *EventInboxItem, v string) { i.EventID = v },
		"actor": func(i *EventInboxItem, v string) { i.ActorID = v },
	}
	for fname, set := range fields {
		for bname, v := range bad {
			it := ieItem(e, model.NewId(), ev.ID, "invited")
			set(it, v)
			_, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{it})
			assert.ErrorIs(t, err, ErrInvalid, "%s %s", fname, bname)
			var pqErr *pq.Error
			assert.False(t, errors.As(err, &pqErr), "%s %s: not a pq error", fname, bname)
		}
	}
	assert.Equal(t, 0, countRows(t, e.s, "wb_inbox"))
}

// --- Listing ---

func TestIePatchedEventShownLiveToEveryRecipient(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base())
	u1, u2 := model.NewId(), model.NewId()
	_, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{ieItem(e, u1, ev.ID, "invited"), ieItem(e, u2, ev.ID, "invited")})
	require.NoError(t, err)
	title, start := "Moved", ev.StartAt-3*hourMs
	end := start + hourMs
	_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{Title: &title, StartAt: &start, EndAt: &end})
	require.NoError(t, err)
	for _, u := range []string{u1, u2} {
		got := ieList(t, e, u)
		require.Len(t, got, 1)
		assert.Equal(t, "Moved", got[0].EventTitle)
		assert.Equal(t, start, got[0].EventStartAt)
		assert.Equal(t, "invited", got[0].ActivityKind, "the stored kind does not change")
	}
}

func TestIeEventInOtherTeamJoinsTeamFromItem(t *testing.T) {
	e := newEvEnv(t)
	other := model.NewId()
	cal, err := e.s.CreateCalendar(e.ctx, other, e.user, "Other", "")
	require.NoError(t, err)
	ev, err := e.s.CreateEvent(e.ctx, other, e.user, NewEvent{CalendarID: cal.ID, Title: "Far", StartAt: evStart, EndAt: evStart + hourMs, TZ: "UTC"})
	require.NoError(t, err)
	u := model.NewId()
	_, err = e.s.AddEventItems(e.ctx, []*EventInboxItem{ieItem(e, u, ev.ID, "updated")})
	require.NoError(t, err)
	got := ieList(t, e, u)
	require.Len(t, got, 1)
	assert.Equal(t, "Far", got[0].EventTitle)
	assert.Equal(t, evStart, got[0].EventStartAt)
	assert.Equal(t, e.team, got[0].TeamID, "team comes from the item, not the event")
}

func TestIePagingAndOrderWithMixedKinds(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base())
	u := model.NewId()
	id := func(c byte) string { return strings.Repeat(string(c), 26) }
	// Event items get create_at = now; pin them to known values afterwards.
	out, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{ieItem(e, u, ev.ID, "invited"), ieItem(e, u, ev.ID, "updated"), ieItem(e, u, ev.ID, "cancelled")})
	require.NoError(t, err)
	ev1, ev2, ev3 := out[0].ID, out[1].ID, out[2].ID
	for _, p := range []struct {
		id string
		at int64
	}{{ev1, 70}, {ev2, 40}, {ev3, 10}} {
		_, err = e.s.db.ExecContext(e.ctx, `UPDATE wb_inbox SET create_at = $2 WHERE id = $1`, p.id, p.at)
		require.NoError(t, err)
	}
	ieRawRow(t, e, id('a'), u, "doc", "d", 80)
	ieRawRow(t, e, id('b'), u, "issue", "i", 60)
	ieRawRow(t, e, id('c'), u, "mention", "m", 50)
	ieRawRow(t, e, id('d'), u, "reply", "r", 30)
	ieRawRow(t, e, id('e'), u, "doc", "d2", 20)
	// A tie on create_at with an event item: id DESC breaks it.
	tie := id('0')
	if ev2 < tie {
		tie = id('z')
	}
	ieRawRow(t, e, tie, u, "issue", "tie", 40)
	ieRawRow(t, e, id('f'), model.NewId(), "doc", "other user", 55)

	first, second := ev2, tie
	if tie > ev2 {
		first, second = tie, ev2
	}
	want := []string{id('a'), ev1, id('b'), id('c'), first, second, id('d'), id('e'), ev3}
	var all []string
	for page := 0; ; page++ {
		got, err := e.s.ListInbox(e.ctx, u, page, 2)
		require.NoError(t, err)
		require.LessOrEqual(t, len(got), 2)
		if len(got) == 0 {
			break
		}
		for _, it := range got {
			all = append(all, it.ID)
		}
	}
	assert.Equal(t, want, all)
	assert.Equal(t, len(want), ieUnread(t, e, u))
}

func TestIeUnreadAndMarkReadForEventItems(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base())
	u, stranger := model.NewId(), model.NewId()
	out, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{ieItem(e, u, ev.ID, "invited"), ieItem(e, u, ev.ID, "updated"), ieItem(e, stranger, ev.ID, "invited")})
	require.NoError(t, err)
	ieRawRow(t, e, model.NewId(), u, "mention", "hi", 1)
	assert.Equal(t, 3, ieUnread(t, e, u), "event items count as unread")

	// Another user cannot mark u's event item read.
	require.NoError(t, e.s.MarkRead(e.ctx, stranger, []string{out[0].ID}))
	assert.Equal(t, 3, ieUnread(t, e, u))

	require.NoError(t, e.s.MarkRead(e.ctx, u, []string{out[0].ID}))
	assert.Equal(t, 2, ieUnread(t, e, u))
	for _, it := range ieList(t, e, u) {
		if it.ID == out[0].ID {
			assert.NotZero(t, it.ReadAt)
		} else {
			assert.Zero(t, it.ReadAt)
		}
	}

	require.NoError(t, e.s.MarkAllRead(e.ctx, u))
	assert.Equal(t, 0, ieUnread(t, e, u))
	for _, it := range ieList(t, e, u) {
		assert.NotZero(t, it.ReadAt, it.Kind)
	}
	assert.Equal(t, 1, ieUnread(t, e, stranger), "mark-all-read is per user")
}

func TestIeNonEventSnippetIsNotActivityKind(t *testing.T) {
	e := newEvEnv(t)
	u := model.NewId()
	ieRawRow(t, e, model.NewId(), u, "issue", "invited", 3)
	ieRawRow(t, e, model.NewId(), u, "mention", "cancelled", 2)
	ieRawRow(t, e, model.NewId(), u, "doc", "updated", 1)
	got := ieList(t, e, u)
	require.Len(t, got, 3)
	for _, it := range got {
		assert.Empty(t, it.ActivityKind, it.Kind)
		assert.NotEmpty(t, it.Snippet, it.Kind)
		assert.Empty(t, it.EventID, it.Kind)
		m := ieJSON(t, it)
		assert.NotContains(t, m, "activity_kind", it.Kind)
		assert.NotContains(t, m, "event_id", it.Kind)
		assert.NotContains(t, m, "event_title", it.Kind)
		assert.NotContains(t, m, "event_start_at", it.Kind)
	}
}

func TestIeDeletedEventJSONOmitsTitleAndStart(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base())
	u := model.NewId()
	require.NoError(t, e.s.DeleteEvent(e.ctx, ev.ID))
	_, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{ieItem(e, u, ev.ID, "cancelled")})
	require.NoError(t, err)
	got := ieList(t, e, u)
	require.Len(t, got, 1)
	m := ieJSON(t, got[0])
	assert.NotContains(t, m, "event_start_at", "a zero start is omitted")
	assert.NotContains(t, m, "event_title")
	assert.Equal(t, ev.ID, m["event_id"])
	assert.Equal(t, "cancelled", m["activity_kind"])
	assert.Equal(t, "", m["snippet"], "snippet has no omitempty and is empty for events")
	assert.Equal(t, "event", m["kind"])
}

// A live event that starts at the epoch (0 ms) is valid, but omitempty drops its
// start, so the client cannot tell it from a deleted event's.
func TestIeLiveEventAtEpochLosesStartInJSON(t *testing.T) {
	e := newEvEnv(t)
	n := e.base()
	n.StartAt, n.EndAt = 0, hourMs
	ev := e.create(t, n)
	u := model.NewId()
	_, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{ieItem(e, u, ev.ID, "invited")})
	require.NoError(t, err)
	got := ieList(t, e, u)
	require.Len(t, got, 1)
	m := ieJSON(t, got[0])
	assert.Equal(t, "Standup", m["event_title"])
	assert.NotContains(t, m, "event_start_at", "documents omitempty on a real 0 start")
}

func TestIeJSONKeysMatchWebappInboxItem(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base())
	u := model.NewId()
	_, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{ieItem(e, u, ev.ID, "invited")})
	require.NoError(t, err)
	got := ieList(t, e, u)
	require.Len(t, got, 1)
	m := ieJSON(t, got[0])
	assert.Equal(t, ev.ID, m["event_id"])
	assert.Equal(t, "Standup", m["event_title"])
	assert.Equal(t, float64(ev.StartAt), m["event_start_at"])
	assert.Equal(t, "invited", m["activity_kind"])
	// Every key the webapp InboxItem type declares (types.ts) and nothing else.
	allowed := map[string]bool{
		"id": true, "user_id": true, "kind": true, "team_id": true, "channel_id": true, "post_id": true, "root_id": true,
		"activity_id": true, "actor_id": true, "snippet": true, "create_at": true, "read_at": true, "activity_kind": true,
		"doc_id": true, "doc_title": true, "issue_key": true, "issue_title": true, "changes": true,
		"event_id": true, "event_title": true, "event_start_at": true,
	}
	for k := range m {
		assert.True(t, allowed[k], "unexpected key %q", k)
	}
	for _, k := range []string{"issue_key", "issue_title", "changes", "doc_title"} {
		assert.NotContains(t, m, k)
	}
}

// --- Deletion ---

func TestIeDeleteEventThenCancelledSurvivesSecondDelete(t *testing.T) {
	e := newEvEnv(t)
	ev, keep := e.create(t, e.base()), e.create(t, e.base())
	u1, u2 := model.NewId(), model.NewId()
	_, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{
		ieItem(e, u1, ev.ID, "invited"), ieItem(e, u1, ev.ID, "updated"), ieItem(e, u2, ev.ID, "invited"),
		ieItem(e, u1, keep.ID, "invited"),
	})
	require.NoError(t, err)
	ieRawRow(t, e, model.NewId(), u1, "mention", "m", 1)

	require.NoError(t, e.s.DeleteEvent(e.ctx, ev.ID))
	assert.Equal(t, 2, countRows(t, e.s, "wb_inbox"), "only the other event's row and the mention remain")
	assert.Empty(t, ieList(t, e, u2))

	_, err = e.s.AddEventItems(e.ctx, []*EventInboxItem{ieItem(e, u2, ev.ID, "cancelled")})
	require.NoError(t, err)
	assert.ErrorIs(t, e.s.DeleteEvent(e.ctx, ev.ID), ErrNotFound)
	got := ieList(t, e, u2)
	require.Len(t, got, 1, "the cancellation notice survives a repeat delete")
	assert.Equal(t, "cancelled", got[0].ActivityKind)
}

func TestIeDeleteCalendarRemovesItsEventRows(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base())
	n := e.base()
	n.CalendarID = e.pers.ID
	persEv := e.create(t, n)
	u := model.NewId()
	_, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{ieItem(e, u, ev.ID, "invited"), ieItem(e, u, persEv.ID, "invited")})
	require.NoError(t, err)
	ieRawRow(t, e, model.NewId(), u, "doc", "d", 1)

	require.NoError(t, e.s.DeleteCalendar(e.ctx, e.team1.ID))
	got := ieList(t, e, u)
	require.Len(t, got, 2)
	for _, it := range got {
		assert.NotEqual(t, ev.ID, it.EventID, "rows of the deleted calendar's events are gone")
	}

	// A cancellation added after the calendar delete is kept and lists empty.
	_, err = e.s.AddEventItems(e.ctx, []*EventInboxItem{ieItem(e, u, ev.ID, "cancelled")})
	require.NoError(t, err)
	got = ieList(t, e, u)
	require.Len(t, got, 3)
	assert.Equal(t, ev.ID, got[0].EventID)
	assert.Empty(t, got[0].EventTitle)
	assert.Zero(t, got[0].EventStartAt)
}
