package main

import (
	"context"
	"fmt"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/mattermost/mattermost/server/public/plugin"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	maxMentions  = 20
	snippetRunes = 300
)

var (
	mentionRe = regexp.MustCompile(`@([A-Za-z0-9._-]+)`)
	// broadcast keywords, not usernames
	reservedMentions = map[string]bool{"channel": true, "here": true, "all": true}
)

type inboxStore interface {
	UpsertPostItems(ctx context.Context, items []*store.InboxItem) ([]*store.InboxItem, error)
	UpdatePostSnippet(ctx context.Context, postID, snippet string) error
	DeletePostItems(ctx context.Context, postID string) error
}

type refsStore interface {
	ResolveIssueKeys(ctx context.Context, teamID string, keys []string) (map[string]string, error)
	ReplaceRefs(ctx context.Context, sourceKind, sourceID, teamID, channelID string, issueIDs []string) error
	DeleteRefsBySource(ctx context.Context, sourceKind, sourceID string) error
}

func snippetOf(msg string) string {
	msg = strings.ReplaceAll(strings.ToValidUTF8(msg, "\uFFFD"), "\x00", "")
	if r := []rune(msg); len(r) > snippetRunes {
		return string(r[:snippetRunes])
	}
	return msg
}

func parseMentions(msg string) []string {
	return parseMentionsLimit(msg, maxMentions)
}

// parseMentionsLimit returns the distinct mentioned usernames in order of
// appearance, at most limit of them (limit <= 0 means no cap).
func parseMentionsLimit(msg string, limit int) []string {
	msg = store.StripCode(msg)
	var out []string
	seen := map[string]bool{}
	for _, loc := range mentionRe.FindAllStringSubmatchIndex(msg, -1) {
		if r, _ := utf8.DecodeLastRuneInString(msg[:loc[0]]); r != utf8.RuneError && (unicode.IsLetter(r) || unicode.IsDigit(r) || r == '.' || r == '_' || r == '-') {
			continue // part of a word or an email address
		}
		name := strings.ToLower(strings.TrimRight(msg[loc[2]:loc[3]], "."))
		if name == "" || seen[name] || reservedMentions[name] {
			continue
		}
		seen[name] = true
		out = append(out, name)
		if limit > 0 && len(out) == limit {
			break
		}
	}
	return out
}

func (p *Plugin) hooksReady(post *model.Post) bool {
	return p.refs != nil && p.inbox != nil && post != nil && post.Type == "" && strings.TrimSpace(post.Message) != ""
}

// syncPostRefs replaces the issue refs of a post in a team channel.
func (p *Plugin) syncPostRefs(ctx context.Context, post *model.Post, ch *model.Channel) {
	if ch.TeamId == "" {
		return
	}
	var ids []string
	if keys := store.ParseIssueKeys(post.Message); len(keys) > 0 {
		resolved, err := p.refs.ResolveIssueKeys(ctx, ch.TeamId, keys)
		if err != nil {
			p.API.LogError("workbench: resolve issue keys failed", "post_id", post.Id, "error", err.Error())
			return
		}
		for _, k := range keys {
			if id, ok := resolved[k]; ok {
				ids = append(ids, id)
			}
		}
	}
	// an empty set still runs, so refs to keys edited out of the post go away
	if err := p.refs.ReplaceRefs(ctx, "post", post.Id, ch.TeamId, ch.Id, ids); err != nil {
		p.API.LogError("workbench: replace refs failed", "post_id", post.Id, "error", err.Error())
	}
}

// MessageHasBeenPosted records issue refs and inbox items for a new post.
func (p *Plugin) MessageHasBeenPosted(_ *plugin.Context, post *model.Post) {
	defer p.recoverHook("MessageHasBeenPosted")
	if !p.hooksReady(post) {
		return
	}
	ctx := context.Background()
	ch, appErr := p.API.GetChannel(post.ChannelId)
	if appErr != nil {
		p.API.LogError("workbench: get channel failed", "channel_id", post.ChannelId, "error", appErr.Error())
		return
	}
	p.syncPostRefs(ctx, post, ch)

	kinds := map[string]string{} // user id -> mention|reply, in insertion order via order
	var order []string
	add := func(id, kind string) {
		if id == "" || id == post.UserId {
			return
		}
		if _, ok := kinds[id]; !ok {
			order = append(order, id)
		}
		if kinds[id] != "mention" {
			kinds[id] = kind
		}
	}

	if names := parseMentions(post.Message); len(names) > 0 {
		users, appErr := p.API.GetUsersByUsernames(names)
		if appErr != nil {
			p.API.LogError("workbench: get users failed", "post_id", post.Id, "error", appErr.Error())
		}
		for _, u := range users {
			if u == nil || u.DeleteAt > 0 || u.Id == post.UserId {
				continue
			}
			if p.API.HasPermissionToChannel(u.Id, ch.Id, model.PermissionReadChannel) {
				add(u.Id, "mention")
			}
		}
	}
	addReply := func(id string) {
		if id == "" || id == post.UserId || kinds[id] != "" {
			return
		}
		if p.API.HasPermissionToChannel(id, ch.Id, model.PermissionReadChannel) {
			add(id, "reply")
		}
	}
	if post.RootId != "" {
		followers, appErr := p.API.GetThreadFollowers(post.RootId)
		if appErr != nil {
			p.API.LogError("workbench: get thread followers failed", "root_id", post.RootId, "error", appErr.Error())
		}
		for _, id := range followers {
			addReply(id)
		}
		if root, appErr := p.API.GetPost(post.RootId); appErr != nil {
			p.API.LogError("workbench: get root post failed", "root_id", post.RootId, "error", appErr.Error())
		} else if root != nil {
			addReply(root.UserId)
		}
	}
	if len(order) == 0 {
		return
	}
	snippet := snippetOf(post.Message)
	items := make([]*store.InboxItem, 0, len(order))
	for _, id := range order {
		items = append(items, &store.InboxItem{UserID: id, Kind: kinds[id], TeamID: ch.TeamId, ChannelID: ch.Id,
			PostID: post.Id, RootID: post.RootId, ActorID: post.UserId, Snippet: snippet})
	}
	inserted, err := p.inbox.UpsertPostItems(ctx, items)
	if err != nil {
		p.API.LogError("workbench: upsert inbox items failed", "post_id", post.Id, "error", err.Error())
		return
	}
	for _, it := range inserted {
		p.publishToUser("inbox_item", it.UserID, map[string]any{"item": it})
	}
}

// MessageHasBeenUpdated refreshes issue refs and inbox snippets of an edited post.
func (p *Plugin) MessageHasBeenUpdated(_ *plugin.Context, newPost, _ *model.Post) {
	defer p.recoverHook("MessageHasBeenUpdated")
	if !p.hooksReady(newPost) {
		return
	}
	ctx := context.Background()
	ch, appErr := p.API.GetChannel(newPost.ChannelId)
	if appErr != nil {
		p.API.LogError("workbench: get channel failed", "channel_id", newPost.ChannelId, "error", appErr.Error())
		return
	}
	p.syncPostRefs(ctx, newPost, ch)
	if err := p.inbox.UpdatePostSnippet(ctx, newPost.Id, snippetOf(newPost.Message)); err != nil {
		p.API.LogError("workbench: update inbox snippet failed", "post_id", newPost.Id, "error", err.Error())
	}
}

// MessageHasBeenDeleted drops the refs and inbox items of a deleted post.
func (p *Plugin) MessageHasBeenDeleted(_ *plugin.Context, post *model.Post) {
	defer p.recoverHook("MessageHasBeenDeleted")
	if p.refs == nil || p.inbox == nil || post == nil {
		return
	}
	ctx := context.Background()
	if err := p.refs.DeleteRefsBySource(ctx, "post", post.Id); err != nil {
		p.API.LogError("workbench: delete refs failed", "post_id", post.Id, "error", err.Error())
	}
	if err := p.inbox.DeletePostItems(ctx, post.Id); err != nil {
		p.API.LogError("workbench: delete inbox items failed", "post_id", post.Id, "error", err.Error())
	}
}

// recoverHook keeps a panic in a hook from taking the plugin process down.
func (p *Plugin) recoverHook(name string) {
	if r := recover(); r != nil {
		p.API.LogError("workbench: hook panicked", "hook", name, "panic", fmt.Sprint(r))
	}
}
