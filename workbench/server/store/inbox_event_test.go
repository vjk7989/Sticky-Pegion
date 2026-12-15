package store

import (
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func (e *evEnv) eventItem(user, ev, kind string) *EventInboxItem {
	return &EventInboxItem{UserID: user, TeamID: e.team, EventID: ev, ActorID: e.user, ActivityKind: kind}
}

func TestInboxEventItemsRoundTrip(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base())
	u1, u2 := model.NewId(), model.NewId()

	added, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{e.eventItem(u1, ev.ID, "invited"), e.eventItem(u2, ev.ID, "invited")})
	require.NoError(t, err)
	require.Len(t, added, 2)
	assert.Equal(t, "event", added[0].Kind)
	assert.NotEmpty(t, added[0].ID)

	got, err := e.s.ListInbox(e.ctx, u1, 0, 0)
	require.NoError(t, err)
	require.Len(t, got, 1)
	it := got[0]
	assert.Equal(t, added[0].ID, it.ID)
	assert.Equal(t, "event", it.Kind)
	assert.Equal(t, ev.ID, it.EventID)
	assert.Equal(t, "Standup", it.EventTitle)
	assert.Equal(t, ev.StartAt, it.EventStartAt)
	assert.Equal(t, "invited", it.ActivityKind)
	assert.Equal(t, e.team, it.TeamID)
	assert.Equal(t, e.user, it.ActorID)
	assert.Empty(t, it.Snippet)
	assert.Zero(t, it.ReadAt)
	assert.Empty(t, it.ChannelID)

	n, err := e.s.UnreadCount(e.ctx, u1)
	require.NoError(t, err)
	assert.Equal(t, 1, n)

	// A retitled or moved event shows its current title and start.
	title := "Renamed"
	start := ev.StartAt + hourMs
	end := start + hourMs
	_, _, _, err = e.s.PatchEvent(e.ctx, ev.ID, e.user, EventPatch{Title: &title, StartAt: &start, EndAt: &end})
	require.NoError(t, err)
	got, err = e.s.ListInbox(e.ctx, u1, 0, 0)
	require.NoError(t, err)
	assert.Equal(t, "Renamed", got[0].EventTitle)
	assert.Equal(t, start, got[0].EventStartAt)
}

func TestInboxEventItemsActorAndDedupe(t *testing.T) {
	e := newEvEnv(t)
	ev, ev2 := e.create(t, e.base()), e.create(t, e.base())
	u := model.NewId()

	added, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{
		e.eventItem(e.user, ev.ID, "invited"), // the actor is skipped
		e.eventItem(u, ev.ID, "invited"),
		e.eventItem(u, ev.ID, "invited"),  // duplicate
		e.eventItem(u, ev.ID, "updated"),  // another kind: kept
		e.eventItem(u, ev2.ID, "invited"), // another event: kept
	})
	require.NoError(t, err)
	assert.Len(t, added, 3)
	assert.Equal(t, 3, countRows(t, e.s, "wb_inbox"))
	mine, err := e.s.ListInbox(e.ctx, e.user, 0, 0)
	require.NoError(t, err)
	assert.Empty(t, mine)

	// A later batch is not deduped against stored rows.
	_, err = e.s.AddEventItems(e.ctx, []*EventInboxItem{e.eventItem(u, ev.ID, "invited")})
	require.NoError(t, err)
	assert.Equal(t, 4, countRows(t, e.s, "wb_inbox"))

	for _, in := range [][]*EventInboxItem{nil, {}, {e.eventItem(e.user, ev.ID, "invited")}} {
		out, err := e.s.AddEventItems(e.ctx, in)
		require.NoError(t, err)
		assert.NotNil(t, out)
		assert.Empty(t, out)
	}
}

func TestInboxEventItemsValidation(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base())
	u := model.NewId()
	good := func() *EventInboxItem { return e.eventItem(u, ev.ID, "invited") }
	mut := func(f func(i *EventInboxItem)) *EventInboxItem { i := good(); f(i); return i }
	bad := []*EventInboxItem{
		nil,
		mut(func(i *EventInboxItem) { i.UserID = "x" }),
		mut(func(i *EventInboxItem) { i.TeamID = "" }),
		mut(func(i *EventInboxItem) { i.EventID = "x" }),
		mut(func(i *EventInboxItem) { i.ActorID = "x" }),
		mut(func(i *EventInboxItem) { i.ActivityKind = "" }),
		mut(func(i *EventInboxItem) { i.ActivityKind = "deleted" }),
		mut(func(i *EventInboxItem) { i.ActivityKind = "INVITED" }),
	}
	for i, b := range bad {
		_, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{good(), b})
		assert.ErrorIs(t, err, ErrInvalid, "case %d", i)
	}
	assert.Equal(t, 0, countRows(t, e.s, "wb_inbox"), "an invalid batch writes nothing")
	for _, k := range []string{"invited", "updated", "cancelled"} {
		_, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{e.eventItem(u, ev.ID, k)})
		assert.NoError(t, err, k)
	}
}

func TestInboxEventItemSurvivesDeletedEvent(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base())
	u := model.NewId()
	_, err := e.s.AddEventItems(e.ctx, []*EventInboxItem{e.eventItem(u, ev.ID, "invited")})
	require.NoError(t, err)

	// Deleting the event removes its earlier rows (ADR-041); the cancellation
	// notice is added after, and lists with empty snapshot fields.
	require.NoError(t, e.s.DeleteEvent(e.ctx, ev.ID))
	got, err := e.s.ListInbox(e.ctx, u, 0, 0)
	require.NoError(t, err)
	assert.Empty(t, got)

	_, err = e.s.AddEventItems(e.ctx, []*EventInboxItem{e.eventItem(u, ev.ID, "cancelled")})
	require.NoError(t, err)
	got, err = e.s.ListInbox(e.ctx, u, 0, 0)
	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, ev.ID, got[0].EventID)
	assert.Equal(t, "cancelled", got[0].ActivityKind)
	assert.Empty(t, got[0].EventTitle)
	assert.Zero(t, got[0].EventStartAt)
}

func TestInboxEventItemsMixWithOtherKinds(t *testing.T) {
	e := newEvEnv(t)
	ev := e.create(t, e.base())
	u := model.NewId()
	e.inbox(t, "doc", "") // other user's row, must not leak
	_, err := e.s.db.Exec(`INSERT INTO wb_inbox (id, user_id, kind, team_id, actor_id, snippet, create_at) VALUES ($1,$2,'issue',$3,$4,'plain',1)`, model.NewId(), u, e.team, e.user)
	require.NoError(t, err)
	_, err = e.s.AddEventItems(e.ctx, []*EventInboxItem{e.eventItem(u, ev.ID, "updated")})
	require.NoError(t, err)
	got, err := e.s.ListInbox(e.ctx, u, 0, 0)
	require.NoError(t, err)
	require.Len(t, got, 2)
	assert.Equal(t, "event", got[0].Kind, "newest first")
	assert.Equal(t, "issue", got[1].Kind)
	assert.Equal(t, "plain", got[1].Snippet, "other kinds keep their snippet")
	assert.Empty(t, got[1].EventID)
}
