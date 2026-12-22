package main

import (
	"context"
	"net/http"
	"slices"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// cardInboxStore adds inbox items for cards that enter a stage.
type cardInboxStore interface {
	AddCardItems(ctx context.Context, items []*store.InboxItem) ([]*store.InboxItem, error)
}

// notifyCardStage adds one "card" inbox item for each person named on c, after
// it entered a stage, and publishes it. The card is already stored, so failures
// are only logged. Skipped: the actor, deactivated users, bots and users who
// cannot view the card's team.
func (p *Plugin) notifyCardStage(r *http.Request, c *store.Card, entry *store.StageEntry) {
	defer p.recoverHook("notifyCardStage")
	actor := requestUser(r)
	ids := slices.DeleteFunc(slices.Clone(entry.UserIDs), func(id string) bool { return id == actor })
	if p.cardInbox == nil || len(ids) == 0 {
		return
	}
	users, appErr := p.API.GetUsersByIds(ids)
	if appErr != nil {
		p.API.LogError("workbench: get card people failed", "card_id", c.ID, "error", appErr.Error())
		return
	}
	text := "Moved to " + entry.StageName
	if entry.Created {
		text = "Created in " + entry.StageName
	}
	var items []*store.InboxItem
	for _, u := range users {
		if u == nil || u.DeleteAt > 0 || u.IsBot || !p.API.HasPermissionToTeam(u.Id, c.TeamID, model.PermissionViewTeam) {
			continue
		}
		items = append(items, &store.InboxItem{UserID: u.Id, Kind: "card", TeamID: c.TeamID, CardID: c.ID, ActorID: actor, Snippet: text})
	}
	if len(items) == 0 {
		return
	}
	inserted, err := p.cardInbox.AddCardItems(r.Context(), items)
	if err != nil {
		p.API.LogError("workbench: add card inbox items failed", "card_id", c.ID, "error", err.Error())
		return
	}
	for _, it := range inserted {
		it.CardTitle = c.Title // the list joins this too
		p.publishToUser("inbox_item", it.UserID, map[string]any{"item": it})
	}
}
