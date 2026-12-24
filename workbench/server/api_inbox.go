package main

import (
	"context"
	"errors"
	"net/http"
	"strconv"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// inboxAPIStore is what the inbox and backlinks routes need from the store.
type inboxAPIStore interface {
	ListInbox(ctx context.Context, userID string, page, perPage int) ([]*store.InboxItem, error)
	UnreadCount(ctx context.Context, userID string) (int, error)
	MarkRead(ctx context.Context, userID string, ids []string) error
	MarkAllRead(ctx context.Context, userID string) error
	ListBacklinks(ctx context.Context, issueID string) ([]store.Ref, error)
}

// withInboxAPI answers 503 when the inbox store is not configured.
func (p *Plugin) withInboxAPI(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if p.inboxAPI == nil {
			writeError(w, http.StatusServiceUnavailable, "workbench is not ready")
			return
		}
		h(w, r)
	}
}

// teamScopedKinds are checked against team access; other kinds need channel access.
var teamScopedKinds = map[string]bool{"issue": true, "doc": true, "event": true, "card": true, "survey": true}

// handleListInbox returns the caller's items the caller can still see. The
// unread count comes from the store and may include items filtered out here.
func (p *Plugin) handleListInbox(w http.ResponseWriter, r *http.Request) {
	userID := requestUser(r)
	q := r.URL.Query()
	var page, perPage int
	for name, dst := range map[string]*int{"page": &page, "per_page": &perPage} {
		if !q.Has(name) {
			continue
		}
		n, err := strconv.Atoi(q.Get(name))
		if err != nil || n < 0 {
			writeError(w, http.StatusBadRequest, "invalid "+name)
			return
		}
		*dst = n
	}
	all, err := p.inboxAPI.ListInbox(r.Context(), userID, page, perPage)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	unread, err := p.inboxAPI.UnreadCount(r.Context(), userID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	perms := p.newPerms(userID)
	items := []*store.InboxItem{}
	for _, it := range all {
		if teamScopedKinds[it.Kind] {
			if it.TeamID == "" || !perms.team(it.TeamID) {
				continue
			}
		} else {
			if it.ChannelID == "" || !perms.channel(it.ChannelID) {
				continue
			}
		}
		items = append(items, it)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "unread_count": unread})
}

func (p *Plugin) handleMarkRead(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IDs []string `json:"ids"`
	}
	if !decodeBody(w, r, &body, true) {
		return
	}
	if err := p.inboxAPI.MarkRead(r.Context(), requestUser(r), body.IDs); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (p *Plugin) handleMarkAllRead(w http.ResponseWriter, r *http.Request) {
	if err := p.inboxAPI.MarkAllRead(r.Context(), requestUser(r)); err != nil {
		p.writeStoreError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// backlink is one place that mentions an issue; fields not used by its kind are omitted.
type backlink struct {
	Kind      string `json:"kind"`
	PostID    string `json:"post_id,omitempty"`
	ChannelID string `json:"channel_id,omitempty"`
	TeamID    string `json:"team_id,omitempty"`
	Snippet   string `json:"snippet,omitempty"`
	IssueID   string `json:"issue_id,omitempty"`
	Key       string `json:"key,omitempty"`
	Title     string `json:"title,omitempty"`
	CreateAt  int64  `json:"create_at"`
}

// handleBacklinks lists the posts and issues that mention an issue, leaving out
// sources that are deleted or that the caller cannot see.
func (p *Plugin) handleBacklinks(w http.ResponseWriter, r *http.Request) {
	issue, _ := p.issueAccess(w, r)
	if issue == nil {
		return
	}
	perms := p.newPerms(requestUser(r))
	refs, err := p.inboxAPI.ListBacklinks(r.Context(), issue.ID)
	if err != nil {
		p.writeStoreError(w, err)
		return
	}
	out := []backlink{}
	for _, ref := range refs {
		var bl *backlink
		switch ref.SourceKind {
		case "post":
			bl = p.postBacklink(perms, ref)
		case "issue":
			bl = p.issueBacklink(r.Context(), perms, ref)
		}
		if bl != nil {
			out = append(out, *bl)
		}
	}
	writeJSON(w, http.StatusOK, out)
}

func (p *Plugin) postBacklink(perms *permCache, ref store.Ref) *backlink {
	post, appErr := p.API.GetPost(ref.SourceID)
	if appErr != nil || post == nil || post.DeleteAt > 0 {
		return nil
	}
	if !perms.channel(post.ChannelId) {
		return nil
	}
	return &backlink{Kind: "post", PostID: post.Id, ChannelID: post.ChannelId, TeamID: ref.TeamID, Snippet: snippetOf(post.Message), CreateAt: ref.CreateAt}
}

func (p *Plugin) issueBacklink(ctx context.Context, perms *permCache, ref store.Ref) *backlink {
	src, err := p.issues.GetIssue(ctx, ref.SourceID)
	if err != nil {
		p.logSourceErr(err, ref)
		return nil
	}
	if src == nil || src.DeleteAt > 0 {
		return nil
	}
	proj, err := p.store.GetProject(ctx, src.ProjectID)
	if err != nil {
		p.logSourceErr(err, ref)
		return nil
	}
	if proj == nil || proj.DeleteAt > 0 {
		return nil
	}
	if !perms.team(proj.TeamID) {
		return nil
	}
	return &backlink{Kind: "issue", IssueID: src.ID, Key: proj.Identifier + "-" + strconv.FormatInt(src.Number, 10), Title: src.Title, CreateAt: ref.CreateAt}
}

// logSourceErr logs unexpected store errors for a backlink source; a missing
// source is normal and stays silent.
func (p *Plugin) logSourceErr(err error, ref store.Ref) {
	if !errors.Is(err, store.ErrNotFound) {
		p.API.LogError("workbench: load backlink source failed", "source_id", ref.SourceID, "error", err.Error())
	}
}

// permCache remembers a user's channel and team permission answers for one request.
type permCache struct {
	p        *Plugin
	userID   string
	channels map[string]bool
	teams    map[string]bool
}

func (p *Plugin) newPerms(userID string) *permCache {
	return &permCache{p: p, userID: userID, channels: map[string]bool{}, teams: map[string]bool{}}
}

func (c *permCache) channel(id string) bool {
	ok, seen := c.channels[id]
	if !seen {
		ok = c.p.API.HasPermissionToChannel(c.userID, id, model.PermissionReadChannel)
		c.channels[id] = ok
	}
	return ok
}

// team reports team membership as requireTeamMember does (valid id and view access).
func (c *permCache) team(id string) bool {
	ok, seen := c.teams[id]
	if !seen {
		ok = c.p.requireTeamMember(c.userID, id) == nil
		c.teams[id] = ok
	}
	return ok
}
