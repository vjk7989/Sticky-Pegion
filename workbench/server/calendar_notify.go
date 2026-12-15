package main

import (
	"context"
	"net/http"
	"slices"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// eventInboxStore adds inbox items for event invitations and changes (ADR-041).
type eventInboxStore interface {
	AddEventItems(ctx context.Context, items []*store.EventInboxItem) ([]*store.InboxItem, error)
}

type eventNotice struct{ user, kind string }

// eventNotices decides who hears what about an event change; prev is nil on
// create and cur is nil on delete.
//   - Newly added participants get "invited".
//   - Removed participants get "cancelled", and everyone gets it when the event is deleted.
//   - Participants who stay get "updated" only when something they plan around
//     changed: the time (start, end, all-day, zone), the rrule, the location or
//     the title. Other edits (description, issue link, exdates, visibility,
//     calendar) send nothing. This is a product choice, not part of ADR-041.
func eventNotices(prev, cur *store.Event) []eventNotice {
	var before, after []string
	if prev != nil {
		before = prev.ParticipantIDs
	}
	if cur != nil {
		after = cur.ParticipantIDs
	}
	updated := prev != nil && cur != nil && (prev.StartAt != cur.StartAt || prev.EndAt != cur.EndAt || prev.AllDay != cur.AllDay ||
		prev.TZ != cur.TZ || prev.RRule != cur.RRule || prev.Location != cur.Location || prev.Title != cur.Title)
	var out []eventNotice
	for _, u := range after {
		switch {
		case !slices.Contains(before, u):
			out = append(out, eventNotice{u, "invited"})
		case updated:
			out = append(out, eventNotice{u, "updated"})
		}
	}
	for _, u := range before {
		if !slices.Contains(after, u) {
			out = append(out, eventNotice{u, "cancelled"})
		}
	}
	return out
}

// notifyEventParticipants adds the inbox items for an event change and
// publishes each one to its recipient. The write already succeeded, so
// failures are only logged. Skipped: the actor, deactivated users, bots and
// users who cannot view the event's team.
func (p *Plugin) notifyEventParticipants(r *http.Request, prev, cur *store.Event) {
	defer p.recoverHook("notifyEventParticipants")
	ev := cur
	if ev == nil {
		ev = prev
	}
	notices := eventNotices(prev, cur)
	if p.eventInbox == nil || len(notices) == 0 {
		return
	}
	actor := requestUser(r)
	var items []*store.EventInboxItem
	for _, n := range notices {
		if n.user == actor {
			continue
		}
		u, appErr := p.API.GetUser(n.user)
		if appErr != nil || u == nil {
			if appErr != nil {
				p.API.LogError("workbench: get event participant failed", "event_id", ev.ID, "error", appErr.Error())
			}
			continue
		}
		if u.DeleteAt > 0 || u.IsBot || !p.API.HasPermissionToTeam(u.Id, ev.TeamID, model.PermissionViewTeam) {
			continue
		}
		items = append(items, &store.EventInboxItem{UserID: u.Id, TeamID: ev.TeamID, EventID: ev.ID, ActorID: actor, ActivityKind: n.kind})
	}
	if len(items) == 0 {
		return
	}
	inserted, err := p.eventInbox.AddEventItems(r.Context(), items)
	if err != nil {
		p.API.LogError("workbench: add event inbox items failed", "event_id", ev.ID, "error", err.Error())
		return
	}
	for _, it := range inserted {
		if cur != nil && it.ActivityKind != "cancelled" { // the list joins these too; a gone event has none
			it.EventTitle, it.EventStartAt = cur.Title, cur.StartAt
		}
		p.publishToUser("inbox_item", it.UserID, map[string]any{"item": it})
	}
}
