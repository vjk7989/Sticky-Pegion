package store

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"
	"unicode/utf8"

	"github.com/lib/pq"

	"github.com/mattermost/mattermost/server/public/model"
)

const (
	maxSnippetRunes = 300
	maxMarkReadIDs  = 200
)

// Activity is one change to an issue.
type Activity struct {
	ID       string          `json:"id"`
	IssueID  string          `json:"issue_id"`
	TeamID   string          `json:"team_id"`
	ActorID  string          `json:"actor_id"`
	Kind     string          `json:"kind"`
	Changes  json.RawMessage `json:"changes"`
	CreateAt int64           `json:"create_at"`
}

// InboxItem is one entry in a user's inbox. IssueKey, IssueTitle and Changes
// are read-only values joined in for kind "issue",
// CardTitle for kind "card", SurveyTitle for kind "survey".
type InboxItem struct {
	ID           string          `json:"id"`
	UserID       string          `json:"user_id"`
	Kind         string          `json:"kind"`
	TeamID       string          `json:"team_id"`
	ChannelID    string          `json:"channel_id"`
	PostID       string          `json:"post_id"`
	RootID       string          `json:"root_id"`
	ActivityID   string          `json:"activity_id"`
	ActorID      string          `json:"actor_id"`
	Snippet      string          `json:"snippet"`
	CreateAt     int64           `json:"create_at"`
	ReadAt       int64           `json:"read_at"`
	IssueKey     string          `json:"issue_key,omitempty"`
	IssueTitle   string          `json:"issue_title,omitempty"`
	Changes      json.RawMessage `json:"changes,omitempty"`
	ActivityKind string          `json:"activity_kind,omitempty"`
	DocID        string          `json:"doc_id"`
	DocTitle     string          `json:"doc_title,omitempty"`
	EventID      string          `json:"event_id,omitempty"`
	EventTitle   string          `json:"event_title,omitempty"`
	EventStartAt int64           `json:"event_start_at,omitempty"`
	CardID       string          `json:"card_id,omitempty"`
	CardTitle    string          `json:"card_title,omitempty"`
	SurveyID     string          `json:"survey_id,omitempty"`
	SurveyTitle  string          `json:"survey_title,omitempty"`
}

func truncRunes(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

func optionalID(field, v string) error {
	if v != "" && !model.IsValidId(v) {
		return invalid(field, "must be empty or a valid id")
	}
	return nil
}

// AddActivity records act and, in the same transaction, one "issue" inbox item
// per distinct recipient other than the actor. It fills act.ID and CreateAt.
func (s *Store) AddActivity(ctx context.Context, act *Activity, recipients []string) ([]*InboxItem, error) {
	return s.AddActivities(ctx, []*Activity{act}, [][]string{recipients}, nil)
}

// AddActivities is AddActivity for several rows in one transaction.
// recipients[n] belong to acts[n]; snippets holds an item's text by user id.
func (s *Store) AddActivities(ctx context.Context, acts []*Activity, recipients [][]string, snippets map[string]string) ([]*InboxItem, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	now := model.GetMillis()
	ids := make([]string, len(acts))
	items := []*InboxItem{}
	for n, act := range acts {
		added, err := addActivityTx(ctx, tx, act, recipients[n], snippets, now)
		if err != nil {
			return nil, err
		}
		ids[n] = added.id
		items = append(items, added.items...)
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	for n, act := range acts {
		act.ID, act.CreateAt = ids[n], now
	}
	return items, nil
}

type addedActivity struct {
	id    string
	items []*InboxItem
}

func addActivityTx(ctx context.Context, tx *sql.Tx, act *Activity, recipients []string, snippets map[string]string, now int64) (addedActivity, error) {
	none := addedActivity{}
	switch {
	case !model.IsValidId(act.IssueID):
		return none, invalid("issue_id", "must be a valid id")
	case !model.IsValidId(act.TeamID):
		return none, invalid("team_id", "must be a valid id")
	case !model.IsValidId(act.ActorID):
		return none, invalid("actor_id", "must be a valid id")
	case act.Kind != "created" && act.Kind != "updated" && act.Kind != "deleted":
		return none, invalid("kind", "must be created, updated or deleted")
	}
	changes, err := validChanges(act.Changes)
	if err != nil {
		return none, err
	}
	seen := map[string]bool{act.ActorID: true}
	var rcpt []string
	for _, r := range recipients {
		if !model.IsValidId(r) {
			return none, invalid("recipient", "must be a valid id")
		}
		if !seen[r] {
			seen[r] = true
			rcpt = append(rcpt, r)
		}
	}

	id := model.NewId()
	if _, err := tx.ExecContext(ctx, `INSERT INTO wb_activity (id, issue_id, team_id, actor_id, kind, changes, create_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7)`, id, act.IssueID, act.TeamID, act.ActorID, act.Kind, string(changes), now); err != nil {
		return none, err
	}
	items := make([]*InboxItem, 0, len(rcpt))
	ids := make([]string, 0, len(rcpt))
	users := make([]string, 0, len(rcpt))
	texts := make([]string, 0, len(rcpt))
	for _, r := range rcpt {
		it := &InboxItem{ID: model.NewId(), UserID: r, Kind: "issue", TeamID: act.TeamID, ActivityID: id,
			ActorID: act.ActorID, CreateAt: now, Changes: changes, ActivityKind: act.Kind, Snippet: snippets[r]}
		items = append(items, it)
		ids = append(ids, it.ID)
		users = append(users, r)
		texts = append(texts, it.Snippet)
	}
	if len(items) > 0 {
		if _, err := tx.ExecContext(ctx, `INSERT INTO wb_inbox (id, user_id, kind, team_id, activity_id, actor_id, snippet, create_at)
			SELECT r.id, r.user_id, 'issue', $3::text, $4::text, $5::text, r.snippet, $6::bigint FROM unnest($1::text[], $2::text[], $7::text[]) AS r(id, user_id, snippet)`,
			pq.Array(ids), pq.Array(users), act.TeamID, id, act.ActorID, now, pq.Array(texts)); err != nil {
			return none, err
		}
	}
	return addedActivity{id: id, items: items}, nil
}

// UpsertPostItems inserts mention and reply items. When the user already has an
// item for the post, a mention replaces a reply and nothing else changes. It
// returns the items that were inserted or upgraded.
func (s *Store) UpsertPostItems(ctx context.Context, items []*InboxItem) ([]*InboxItem, error) {
	for _, it := range items {
		switch {
		case it.Kind != "mention" && it.Kind != "reply":
			return nil, invalid("kind", "must be mention or reply")
		case !model.IsValidId(it.UserID), !model.IsValidId(it.PostID), !model.IsValidId(it.ActorID):
			return nil, invalid("item", "user, post and actor must be valid ids")
		}
		if err := optionalID("team_id", it.TeamID); err != nil {
			return nil, err
		}
		if err := optionalID("channel_id", it.ChannelID); err != nil {
			return nil, err
		}
		if err := optionalID("root_id", it.RootID); err != nil {
			return nil, err
		}
		if err := validText("snippet", it.Snippet); err != nil {
			return nil, err
		}
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	out := []*InboxItem{}
	for _, it := range items {
		c := *it
		c.ID = model.NewId()
		c.Snippet = truncRunes(c.Snippet, maxSnippetRunes)
		if c.CreateAt == 0 {
			c.CreateAt = model.GetMillis()
		}
		c.ReadAt = 0
		var id string
		err := tx.QueryRowContext(ctx, `INSERT INTO wb_inbox (id, user_id, kind, team_id, channel_id, post_id, root_id, actor_id, snippet, create_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
			ON CONFLICT (user_id, post_id) WHERE post_id <> '' DO UPDATE
			SET kind = 'mention', actor_id = EXCLUDED.actor_id, snippet = EXCLUDED.snippet, create_at = EXCLUDED.create_at, read_at = 0
			WHERE wb_inbox.kind = 'reply' AND EXCLUDED.kind = 'mention'
			RETURNING id`, c.ID, c.UserID, c.Kind, c.TeamID, c.ChannelID, c.PostID, c.RootID, c.ActorID, c.Snippet, c.CreateAt).Scan(&id)
		if err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				continue
			}
			return nil, err
		}
		c.ID = id
		out = append(out, &c)
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return out, nil
}

// UpdatePostSnippet sets the snippet of every item for an edited post.
func (s *Store) UpdatePostSnippet(ctx context.Context, postID, snippet string) error {
	if !model.IsValidId(postID) {
		return invalid("post_id", "must be a valid id")
	}
	if err := validText("snippet", snippet); err != nil {
		return err
	}
	_, err := s.db.ExecContext(ctx, `UPDATE wb_inbox SET snippet = $2 WHERE post_id = $1`, postID, truncRunes(snippet, maxSnippetRunes))
	return err
}

// DeletePostItems removes every item for a deleted post.
func (s *Store) DeletePostItems(ctx context.Context, postID string) error {
	if !model.IsValidId(postID) {
		return invalid("post_id", "must be a valid id")
	}
	_, err := s.db.ExecContext(ctx, `DELETE FROM wb_inbox WHERE post_id = $1`, postID)
	return err
}

// ListInbox returns a user's items newest first. PerPage defaults to 60 and is
// capped at 200.
func (s *Store) ListInbox(ctx context.Context, userID string, page, perPage int) ([]*InboxItem, error) {
	if !model.IsValidId(userID) {
		return nil, invalid("user_id", "must be a valid id")
	}
	if perPage <= 0 {
		perPage = defaultPerPage
	}
	if perPage > maxPerPage {
		perPage = maxPerPage
	}
	if page < 0 {
		page = 0
	}
	if page > math.MaxInt/perPage {
		return []*InboxItem{}, nil
	}
	rows, err := s.db.QueryContext(ctx, `SELECT n.id, n.user_id, n.kind, n.team_id, n.channel_id, n.post_id, n.root_id, n.activity_id, n.actor_id,
			CASE WHEN n.kind = 'event' THEN '' ELSE n.snippet END, n.create_at, n.read_at, n.doc_id, COALESCE(d.title, ''),
			COALESCE(p.identifier || '-' || i.number::text, ''), COALESCE(i.title, ''), COALESCE(a.changes::text, ''), CASE WHEN n.kind = 'event' THEN n.snippet ELSE COALESCE(a.kind, '') END,
			n.event_id, COALESCE(ev.title, ''), COALESCE(ev.start_at, 0), n.card_id, COALESCE(c.title, ''),
			n.survey_id, COALESCE(sv.title, '')
		FROM wb_inbox n
		LEFT JOIN wb_activity a ON a.id = n.activity_id AND n.activity_id <> ''
		LEFT JOIN wb_issues i ON i.id = a.issue_id
		LEFT JOIN wb_projects p ON p.id = i.project_id
		LEFT JOIN wb_docs d ON d.id = n.doc_id AND n.doc_id <> ''
		LEFT JOIN wb_events ev ON ev.id = n.event_id AND n.event_id <> ''
		LEFT JOIN wb_cards c ON c.id = n.card_id AND n.card_id <> ''
		LEFT JOIN wb_surveys sv ON sv.id = n.survey_id AND n.survey_id <> ''
		WHERE n.user_id = $1
		ORDER BY n.create_at DESC, n.id DESC LIMIT $2 OFFSET $3`, userID, perPage, page*perPage)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*InboxItem{}
	for rows.Next() {
		var it InboxItem
		var changes string
		if err := rows.Scan(&it.ID, &it.UserID, &it.Kind, &it.TeamID, &it.ChannelID, &it.PostID, &it.RootID, &it.ActivityID, &it.ActorID,
			&it.Snippet, &it.CreateAt, &it.ReadAt, &it.DocID, &it.DocTitle, &it.IssueKey, &it.IssueTitle, &changes, &it.ActivityKind,
			&it.EventID, &it.EventTitle, &it.EventStartAt, &it.CardID, &it.CardTitle,
			&it.SurveyID, &it.SurveyTitle); err != nil {
			return nil, err
		}
		if changes != "" {
			it.Changes = json.RawMessage(changes)
		}
		out = append(out, &it)
	}
	return out, rows.Err()
}

// UnreadCount returns how many of the user's items are unread.
func (s *Store) UnreadCount(ctx context.Context, userID string) (int, error) {
	if !model.IsValidId(userID) {
		return 0, invalid("user_id", "must be a valid id")
	}
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT count(*) FROM wb_inbox WHERE user_id = $1 AND read_at = 0`, userID).Scan(&n)
	return n, err
}

// MarkRead marks the user's own items among ids as read. Other ids are ignored.
func (s *Store) MarkRead(ctx context.Context, userID string, ids []string) error {
	if !model.IsValidId(userID) {
		return invalid("user_id", "must be a valid id")
	}
	if len(ids) > maxMarkReadIDs {
		return invalid("ids", fmt.Sprintf("at most %d", maxMarkReadIDs))
	}
	for _, id := range ids {
		if !model.IsValidId(id) {
			return invalid("id", "must be a valid id")
		}
	}
	if len(ids) == 0 {
		return nil
	}
	_, err := s.db.ExecContext(ctx, `UPDATE wb_inbox SET read_at = $3 WHERE user_id = $1 AND id = ANY($2) AND read_at = 0`,
		userID, pq.Array(ids), model.GetMillis())
	return err
}

// MarkAllRead marks every unread item of the user as read.
func (s *Store) MarkAllRead(ctx context.Context, userID string) error {
	if !model.IsValidId(userID) {
		return invalid("user_id", "must be a valid id")
	}
	_, err := s.db.ExecContext(ctx, `UPDATE wb_inbox SET read_at = $2 WHERE user_id = $1 AND read_at = 0`, userID, model.GetMillis())
	return err
}

// validChanges returns changes as a JSON object Postgres jsonb accepts: empty
// becomes {}; anything but a valid object, or any string holding NUL or invalid
// UTF-8, is ErrInvalid.
func validChanges(raw json.RawMessage) (json.RawMessage, error) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 {
		return json.RawMessage(`{}`), nil
	}
	var obj map[string]any
	if !json.Valid(raw) || raw[0] != '{' || json.Unmarshal(raw, &obj) != nil {
		return nil, invalid("changes", "must be a JSON object")
	}
	if bytes.IndexByte(raw, 0) >= 0 || !utf8.Valid(raw) || hasNul(obj) {
		return nil, invalid("changes", "must not contain NUL or invalid UTF-8")
	}
	return raw, nil
}

func hasNul(v any) bool {
	switch x := v.(type) {
	case string:
		return strings.ContainsRune(x, 0)
	case []any:
		for _, e := range x {
			if hasNul(e) {
				return true
			}
		}
	case map[string]any:
		for k, e := range x {
			if strings.ContainsRune(k, 0) || hasNul(e) {
				return true
			}
		}
	}
	return false
}

// AddDocItems inserts "doc" items (a mention in a doc or doc comment) in one
// transaction. Each item needs kind "doc" and valid doc_id, team_id, user_id and
// actor_id; it fills ID and CreateAt. Nothing is written when any item is invalid.
func (s *Store) AddDocItems(ctx context.Context, items []*InboxItem) ([]*InboxItem, error) {
	for _, it := range items {
		if it == nil {
			return nil, invalid("item", "must not be nil")
		}
		switch {
		case it.Kind != "doc":
			return nil, invalid("kind", "must be doc")
		case !model.IsValidId(it.DocID):
			return nil, invalid("doc_id", "must be a valid id")
		case !model.IsValidId(it.TeamID):
			return nil, invalid("team_id", "must be a valid id")
		case !model.IsValidId(it.UserID):
			return nil, invalid("user_id", "must be a valid id")
		case !model.IsValidId(it.ActorID):
			return nil, invalid("actor_id", "must be a valid id")
		}
		if err := validText("snippet", it.Snippet); err != nil {
			return nil, err
		}
	}
	if len(items) == 0 {
		return items, nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	now := model.GetMillis()
	for _, it := range items {
		it.Snippet = truncRunes(it.Snippet, maxSnippetRunes)
		id := model.NewId()
		if _, err := tx.ExecContext(ctx, `INSERT INTO wb_inbox (id, user_id, kind, team_id, doc_id, actor_id, snippet, create_at)
			VALUES ($1, $2, 'doc', $3, $4, $5, $6, $7)`, id, it.UserID, it.TeamID, it.DocID, it.ActorID, it.Snippet, now); err != nil {
			return nil, err
		}
		it.ID, it.CreateAt = id, now
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return items, nil
}

// AddCardItems inserts "card" items (a card created in or moved to a stage) in
// one transaction. Each item needs kind "card" and valid card_id, team_id,
// user_id and actor_id; it fills ID and CreateAt. Nothing is written when any
// item is invalid.
func (s *Store) AddCardItems(ctx context.Context, items []*InboxItem) ([]*InboxItem, error) {
	for _, it := range items {
		if it == nil {
			return nil, invalid("item", "must not be nil")
		}
		switch {
		case it.Kind != "card":
			return nil, invalid("kind", "must be card")
		case !model.IsValidId(it.CardID):
			return nil, invalid("card_id", "must be a valid id")
		case !model.IsValidId(it.TeamID):
			return nil, invalid("team_id", "must be a valid id")
		case !model.IsValidId(it.UserID):
			return nil, invalid("user_id", "must be a valid id")
		case !model.IsValidId(it.ActorID):
			return nil, invalid("actor_id", "must be a valid id")
		}
		if err := validText("snippet", it.Snippet); err != nil {
			return nil, err
		}
	}
	if len(items) == 0 {
		return items, nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	now := model.GetMillis()
	for _, it := range items {
		it.Snippet = truncRunes(it.Snippet, maxSnippetRunes)
		id := model.NewId()
		if _, err := tx.ExecContext(ctx, `INSERT INTO wb_inbox (id, user_id, kind, team_id, card_id, actor_id, snippet, create_at)
			VALUES ($1, $2, 'card', $3, $4, $5, $6, $7)`, id, it.UserID, it.TeamID, it.CardID, it.ActorID, it.Snippet, now); err != nil {
			return nil, err
		}
		it.ID, it.CreateAt = id, now
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return items, nil
}

// AddSurveyItems inserts "survey" items for one survey in one transaction. Each
// item needs kind "survey" and valid survey_id, team_id, user_id and actor_id;
// it fills ID and CreateAt. Nothing is written when any item is invalid, or when
// the survey no longer exists (ErrNotFound). The snippet stays empty.
func (s *Store) AddSurveyItems(ctx context.Context, items []*InboxItem) ([]*InboxItem, error) {
	for _, it := range items {
		if it == nil {
			return nil, invalid("item", "must not be nil")
		}
		switch {
		case it.Kind != "survey":
			return nil, invalid("kind", "must be survey")
		case !model.IsValidId(it.SurveyID):
			return nil, invalid("survey_id", "must be a valid id")
		case it.SurveyID != items[0].SurveyID:
			return nil, invalid("survey_id", "must be the same for every item")
		case !model.IsValidId(it.TeamID):
			return nil, invalid("team_id", "must be a valid id")
		case !model.IsValidId(it.UserID):
			return nil, invalid("user_id", "must be a valid id")
		case !model.IsValidId(it.ActorID):
			return nil, invalid("actor_id", "must be a valid id")
		}
	}
	if len(items) == 0 {
		return items, nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	// The lock holds off DeleteSurvey until these rows are committed, so it
	// removes them too.
	var one int
	if err := tx.QueryRowContext(ctx, `SELECT 1 FROM wb_surveys WHERE id = $1 FOR KEY SHARE`, items[0].SurveyID).Scan(&one); err != nil {
		return nil, notFoundIf(err)
	}
	now := model.GetMillis()
	for _, it := range items {
		id := model.NewId()
		if _, err := tx.ExecContext(ctx, `INSERT INTO wb_inbox (id, user_id, kind, team_id, survey_id, actor_id, create_at)
			VALUES ($1, $2, 'survey', $3, $4, $5, $6)`, id, it.UserID, it.TeamID, it.SurveyID, it.ActorID, now); err != nil {
			return nil, err
		}
		it.ID, it.CreateAt, it.Snippet = id, now, ""
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return items, nil
}

// EventInboxItem is one invitation or change notice for a calendar event.
// ActivityKind is invited, updated or cancelled.
type EventInboxItem struct {
	UserID       string
	TeamID       string
	EventID      string
	ActorID      string
	ActivityKind string
}

// AddEventItems inserts "event" items in one transaction and returns the rows
// it wrote. An item for its own actor is skipped, and repeats of the same user,
// event and activity kind in the batch collapse to one. Nothing is written when
// any item is invalid. The activity kind is kept in the snippet column; the
// title and start are joined in by ListInbox, and stay empty once the event is
// gone, so a cancelled event still lists.
func (s *Store) AddEventItems(ctx context.Context, items []*EventInboxItem) ([]*InboxItem, error) {
	type key struct{ user, event, kind string }
	seen := map[key]bool{}
	var todo []*EventInboxItem
	for _, it := range items {
		if it == nil {
			return nil, invalid("item", "must not be nil")
		}
		switch {
		case !model.IsValidId(it.EventID):
			return nil, invalid("event_id", "must be a valid id")
		case !model.IsValidId(it.TeamID):
			return nil, invalid("team_id", "must be a valid id")
		case !model.IsValidId(it.UserID):
			return nil, invalid("user_id", "must be a valid id")
		case !model.IsValidId(it.ActorID):
			return nil, invalid("actor_id", "must be a valid id")
		case it.ActivityKind != "invited" && it.ActivityKind != "updated" && it.ActivityKind != "cancelled":
			return nil, invalid("activity_kind", "must be invited, updated or cancelled")
		}
		k := key{it.UserID, it.EventID, it.ActivityKind}
		if it.UserID == it.ActorID || seen[k] {
			continue
		}
		seen[k] = true
		todo = append(todo, it)
	}
	out := []*InboxItem{}
	if len(todo) == 0 {
		return out, nil
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback() }()
	now := model.GetMillis()
	for _, it := range todo {
		id := model.NewId()
		if _, err := tx.ExecContext(ctx, `INSERT INTO wb_inbox (id, user_id, kind, team_id, event_id, actor_id, snippet, create_at)
			VALUES ($1, $2, 'event', $3, $4, $5, $6, $7)`, id, it.UserID, it.TeamID, it.EventID, it.ActorID, it.ActivityKind, now); err != nil {
			return nil, err
		}
		out = append(out, &InboxItem{ID: id, UserID: it.UserID, Kind: "event", TeamID: it.TeamID, EventID: it.EventID,
			ActorID: it.ActorID, ActivityKind: it.ActivityKind, CreateAt: now})
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return out, nil
}
