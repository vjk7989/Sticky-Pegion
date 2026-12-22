package main

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	"time"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// docInboxStore adds inbox items for mentions in docs and doc comments.
type docInboxStore interface {
	AddDocItems(ctx context.Context, items []*store.InboxItem) ([]*store.InboxItem, error)
}

// onDocSaved records the issue refs of a saved doc and notifies the users
// mentioned in it. oldRef is the doc's ref_text before the save ("" on create).
// The doc is already stored, so failures are only logged. All store calls use
// the doc's own team, never one taken from the request.
func (p *Plugin) onDocSaved(r *http.Request, d *store.Doc, oldRef string) {
	defer p.recoverHook("onDocSaved")
	dt, err := store.ExtractDoc(d.Content)
	if err != nil {
		return // the store validated this content when it saved it
	}
	if dt.RefText == oldRef {
		return // nothing that refs or mentions could depend on changed
	}
	p.syncDocRefs(r.Context(), d, dt.RefText)
	title := d.Title
	if title == "" {
		title = "Untitled"
	}
	p.notifyMentions(r, d, title, newMentions(dt.RefText, oldRef))
}

// syncDocRefs replaces the issue refs of a doc with the keys found in text.
func (p *Plugin) syncDocRefs(ctx context.Context, d *store.Doc, refText string) {
	if p.refs == nil {
		return
	}
	var ids []string
	if keys := store.ParseIssueKeys(refText); len(keys) > 0 {
		resolved, err := p.refs.ResolveIssueKeys(ctx, d.TeamID, keys)
		if err != nil {
			p.API.LogError("workbench: resolve doc issue keys failed", "doc_id", d.ID, "error", err.Error())
			return
		}
		for _, k := range keys {
			if id, ok := resolved[k]; ok {
				ids = append(ids, id)
			}
		}
	}
	// an empty set still runs, so refs to keys edited out of the doc go away
	if err := p.refs.ReplaceRefs(ctx, "doc", d.ID, d.TeamID, "", ids); err != nil {
		p.API.LogError("workbench: replace doc refs failed", "doc_id", d.ID, "error", err.Error())
	}
}

// newMentions returns the mentions in text that are not in old, in order of
// appearance, at most 20. Both texts are parsed without a cap first, so a name
// beyond the 20th in either one is still compared correctly.
func newMentions(text, old string) []string {
	names := parseMentionsLimit(text, 0)
	if old != "" {
		had := map[string]bool{}
		for _, n := range parseMentionsLimit(old, 0) {
			had[n] = true
		}
		names = slices.DeleteFunc(names, func(n string) bool { return had[n] })
	}
	if len(names) > maxMentions {
		names = names[:maxMentions]
	}
	return names
}

// notifyMentions adds a "doc" inbox item for each mentioned active, non-bot
// member of the doc's team other than the caller, and publishes it.
func (p *Plugin) notifyMentions(r *http.Request, d *store.Doc, snippet string, names []string) {
	defer p.recoverHook("notifyMentions")
	if p.docInbox == nil || len(names) == 0 {
		return
	}
	users, appErr := p.API.GetUsersByUsernames(names)
	if appErr != nil {
		p.API.LogError("workbench: get mentioned users failed", "doc_id", d.ID, "error", appErr.Error())
		return
	}
	actor := requestUser(r)
	var items []*store.InboxItem
	for _, u := range users {
		if u == nil || u.DeleteAt > 0 || u.IsBot || u.Id == actor {
			continue
		}
		if !p.API.HasPermissionToTeam(u.Id, d.TeamID, model.PermissionViewTeam) {
			continue
		}
		items = append(items, &store.InboxItem{UserID: u.Id, Kind: "doc", TeamID: d.TeamID, DocID: d.ID, ActorID: actor, Snippet: snippetOf(snippet)})
	}
	if len(items) == 0 {
		return
	}
	inserted, err := p.docInbox.AddDocItems(r.Context(), items)
	if err != nil {
		p.API.LogError("workbench: add doc inbox items failed", "doc_id", d.ID, "error", err.Error())
		return
	}
	for _, it := range inserted {
		p.publishToUser("inbox_item", it.UserID, map[string]any{"item": it})
	}
}

// notifyDocUsers adds one "doc" inbox item with text for each user other than
// the actor and publishes it. Failures are only logged.
func (p *Plugin) notifyDocUsers(ctx context.Context, docID, teamID, actorID, text string, userIDs []string) {
	defer p.recoverHook("notifyDocUsers")
	if p.docInbox == nil {
		return
	}
	var items []*store.InboxItem
	for _, id := range userIDs {
		if id != actorID {
			items = append(items, &store.InboxItem{UserID: id, Kind: "doc", TeamID: teamID, DocID: docID, ActorID: actorID, Snippet: text})
		}
	}
	if len(items) == 0 {
		return
	}
	inserted, err := p.docInbox.AddDocItems(ctx, items)
	if err != nil {
		p.API.LogError("workbench: add doc inbox items failed", "doc_id", docID, "error", err.Error())
		return
	}
	for _, it := range inserted {
		p.publishToUser("inbox_item", it.UserID, map[string]any{"item": it})
	}
}

// notifyTeamToRead asks every team member but the actor to read a release that
// just became effective, one page of members at a time.
func (p *Plugin) notifyTeamToRead(ctx context.Context, release *store.DocRelease, actorID string) {
	text := fmt.Sprintf("Version %d is official. Please read and confirm it", release.Number)
	err := p.eachTeamMemberPage(release.TeamID, func(users []*model.User) {
		ids := make([]string, len(users))
		for i, u := range users {
			ids[i] = u.Id
		}
		p.notifyDocUsers(ctx, release.DocID, release.TeamID, actorID, text, ids)
	})
	if err != nil {
		p.API.LogError("workbench: get team members failed", "doc_id", release.DocID, "error", err.Error())
	}
}

// notifyTeamToReadAsync runs notifyTeamToRead after the response, on its own
// context because the request's is cancelled by then.
func (p *Plugin) notifyTeamToReadAsync(release *store.DocRelease, actorID string) {
	if p.docInbox == nil {
		return
	}
	go func() {
		defer p.recoverHook("notifyTeamToRead")
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
		defer cancel()
		p.notifyTeamToRead(ctx, release, actorID)
	}()
}
