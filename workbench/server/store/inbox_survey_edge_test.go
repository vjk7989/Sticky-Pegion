package store

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func surveyEdgeItem(user string, v *Survey) *InboxItem {
	return &InboxItem{UserID: user, Kind: "survey", TeamID: v.TeamID, SurveyID: v.ID, ActorID: v.CreatedBy}
}

// surveyEdgeItems returns one item for each of n new people.
func surveyEdgeItems(v *Survey, n int) []*InboxItem {
	out := []*InboxItem{}
	for range n {
		out = append(out, surveyEdgeItem(model.NewId(), v))
	}
	return out
}

func surveyEdgeNotify(t *testing.T, s *Store, items ...*InboxItem) []*InboxItem {
	t.Helper()
	got, err := s.AddSurveyItems(context.Background(), items)
	require.NoError(t, err)
	require.Len(t, got, len(items))
	return got
}

// ---- AddSurveyItems ----

func TestSurveyEdgeInboxRejects(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v, other := surveyEdgeNew(t, s, false), surveyEdgeNew(t, s, false)
	refused := func(name, field string, bad *InboxItem) {
		t.Helper()
		// Bad first, in the middle and last.
		for at := range 3 {
			items := surveyEdgeItems(v, 3)
			items[at] = bad
			got, err := s.AddSurveyItems(ctx, items)
			assert.ErrorIs(t, err, ErrInvalid, "%s at %d", name, at)
			assert.ErrorContains(t, err, field, "%s at %d", name, at)
			assert.Nil(t, got, name)
		}
	}
	id := model.NewId()
	for field, set := range map[string]func(*InboxItem, string){
		"survey_id": func(it *InboxItem, x string) { it.SurveyID = x },
		"team_id":   func(it *InboxItem, x string) { it.TeamID = x },
		"user_id":   func(it *InboxItem, x string) { it.UserID = x },
		"actor_id":  func(it *InboxItem, x string) { it.ActorID = x },
	} {
		for _, x := range []string{"", " ", id[:25], id + "a", id[:25] + "'", id[:25] + "\x00", id + " "} {
			bad := surveyEdgeItem(model.NewId(), v)
			set(bad, x)
			refused(fmt.Sprintf("%s %q", field, x), field, bad)
		}
	}
	for _, kind := range []string{"", "Survey", "survey ", "surveys", "mention", "reply", "issue", "doc", "event", "card"} {
		bad := surveyEdgeItem(model.NewId(), v)
		bad.Kind = kind
		refused("kind "+kind, "kind", bad)
	}
	refused("another survey", "survey_id", surveyEdgeItem(model.NewId(), other))
	refused("nil item", "item", nil)

	// A survey that is gone, or never was.
	require.NoError(t, s.DeleteSurvey(ctx, other.ID))
	got, err := s.AddSurveyItems(ctx, surveyEdgeItems(other, 3))
	assert.ErrorIs(t, err, ErrNotFound)
	assert.Nil(t, got)

	for _, none := range [][]*InboxItem{nil, {}} {
		got, err = s.AddSurveyItems(ctx, none)
		assert.NoError(t, err)
		assert.Empty(t, got)
	}
	assert.Zero(t, countRows(t, s, "wb_inbox"))
}

func TestSurveyEdgeInboxFailedInsertWritesNothing(t *testing.T) {
	s := newProjectStore(t)
	items := surveyEdgeItems(surveyEdgeNew(t, s, false), 3)
	cardEdgeExec(t, s.db, `ALTER TABLE wb_inbox ADD CONSTRAINT survey_edge CHECK (user_id <> '`+items[2].UserID+`')`)
	got, err := s.AddSurveyItems(context.Background(), items)
	feCheckCode(t, err, "23514")
	assert.Nil(t, got)
	assert.Zero(t, countRows(t, s, "wb_inbox"))
	cardEdgeExec(t, s.db, `ALTER TABLE wb_inbox DROP CONSTRAINT survey_edge`)
	surveyEdgeNotify(t, s, items...)
	assert.Equal(t, 3, countRows(t, s, "wb_inbox"))
}

func TestSurveyEdgeInboxIgnoresSentValues(t *testing.T) {
	s := newProjectStore(t)
	v := surveyEdgeNew(t, s, true)
	user, sent := model.NewId(), model.NewId()
	it := surveyEdgeItem(user, v)
	it.ID, it.Snippet, it.CreateAt, it.ReadAt, it.SurveyTitle = sent, "Edge \x00 secret", 5, 6, "forged"
	start := model.GetMillis()
	added := surveyEdgeNotify(t, s, it)[0]
	assert.NotEqual(t, sent, added.ID)
	assert.True(t, model.IsValidId(added.ID))
	assert.Empty(t, added.Snippet)
	assert.GreaterOrEqual(t, added.CreateAt, start)
	assert.LessOrEqual(t, added.CreateAt, model.GetMillis())

	list := cardEdgeInbox(t, s, user)
	require.Len(t, list, 1)
	assert.Equal(t, &InboxItem{ID: added.ID, UserID: user, Kind: "survey", TeamID: v.TeamID, ActorID: v.CreatedBy,
		CreateAt: added.CreateAt, SurveyID: v.ID, SurveyTitle: "Edge"}, list[0])
	assert.Equal(t, 1, surveyEdgeInt(t, s, `SELECT count(*) FROM wb_inbox WHERE snippet = ''`), "the title is not stored")
}

func TestSurveyEdgeInboxTwoHundred(t *testing.T) {
	s := newProjectStore(t)
	v := surveyEdgeNew(t, s, false)
	items := surveyEdgeItems(v, 200)
	users := []string{}
	for _, it := range items {
		users = append(users, it.UserID)
	}
	ids := map[string]bool{}
	for i, it := range surveyEdgeNotify(t, s, items...) {
		assert.Equal(t, users[i], it.UserID, "the order is kept")
		assert.Equal(t, items[0].CreateAt, it.CreateAt)
		ids[it.ID] = true
	}
	assert.Len(t, ids, 200)
	assert.Equal(t, 200, surveyEdgeInt(t, s, `SELECT count(DISTINCT user_id) FROM wb_inbox WHERE survey_id = $1 AND read_at = 0`, v.ID))
	for _, i := range []int{0, 99, 199} {
		list := cardEdgeInbox(t, s, users[i])
		require.Len(t, list, 1)
		assert.Equal(t, items[i].ID, list[0].ID)
	}
}

// ---- against DeleteSurvey ----

// The delete came first and is not committed yet: the batch waits, then finds
// no survey.
func TestSurveyEdgeInboxDeleteFirst(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v := surveyEdgeNew(t, s, false)
	tx, err := s.db.Begin()
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	cardEdgeExec(t, tx, `DELETE FROM wb_surveys WHERE id = $1`, v.ID)
	var pid int
	require.NoError(t, tx.QueryRow(`SELECT pg_backend_pid()`).Scan(&pid))

	items := surveyEdgeItems(v, 3)
	var got []*InboxItem
	var addErr error
	var wg sync.WaitGroup
	wg.Go(func() { got, addErr = s.AddSurveyItems(ctx, items) })
	surveyEdgeUntilBlocked(t, s, pid)
	require.NoError(t, tx.Commit())
	mtWithin(t, 10*time.Second, wg.Wait)
	assert.ErrorIs(t, addErr, ErrNotFound)
	assert.Nil(t, got)
	assert.Zero(t, countRows(t, s, "wb_inbox"))
}

// The batch came first and is still writing: it holds the survey, so the delete
// waits and then removes the new rows.
func TestSurveyEdgeInboxBatchFirst(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v := surveyEdgeNew(t, s, false)
	tx, err := s.db.Begin()
	require.NoError(t, err)
	defer func() { _ = tx.Rollback() }()
	// This stops the batch at its first insert.
	cardEdgeExec(t, tx, `LOCK TABLE wb_inbox IN SHARE MODE`)
	var pid int
	require.NoError(t, tx.QueryRow(`SELECT pg_backend_pid()`).Scan(&pid))

	items := surveyEdgeItems(v, 3)
	var addErr, deleteErr error
	var wg sync.WaitGroup
	wg.Go(func() { _, addErr = s.AddSurveyItems(ctx, items) })
	surveyEdgeUntilBlocked(t, s, pid)
	_, err = s.db.Exec(`SELECT 1 FROM wb_surveys WHERE id = $1 FOR UPDATE NOWAIT`, v.ID)
	feCheckCode(t, err, "55P03")
	mtWithin(t, 10*time.Second, func() { err = s.CloseSurvey(ctx, v.ID) })
	assert.NoError(t, err, "closing does not wait for the batch")
	wg.Go(func() { deleteErr = s.DeleteSurvey(ctx, v.ID) })
	require.NoError(t, tx.Commit())
	mtWithin(t, 10*time.Second, wg.Wait)
	assert.NoError(t, addErr)
	assert.NoError(t, deleteErr)
	assert.Zero(t, countRows(t, s, "wb_inbox"))
	assert.Zero(t, countRows(t, s, "wb_surveys"))
}

// surveyEdgeUntilBlocked waits until the backend pid holds up another one.
func surveyEdgeUntilBlocked(t *testing.T, s *Store, pid int) {
	t.Helper()
	require.Eventually(t, func() bool {
		var blocked bool
		err := s.db.QueryRow(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND $1 = ANY(pg_blocking_pids(pid)))`, pid).Scan(&blocked)
		return err == nil && blocked
	}, budget(10*time.Second), 5*time.Millisecond, "the call must wait for the open transaction")
}

func TestSurveyEdgeInboxAgainstDelete(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	kept := surveyEdgeNew(t, s, false)
	surveyEdgeNotify(t, s, surveyEdgeItem(model.NewId(), kept))
	for round := range 16 {
		v := surveyEdgeNew(t, s, false)
		calls := []func() error{}
		for range 4 {
			items := surveyEdgeItems(v, 20)
			calls = append(calls, func() error {
				_, err := s.AddSurveyItems(ctx, items)
				return err
			})
		}
		// Later rounds let the batches get further before the delete.
		calls = append(calls, func() error {
			time.Sleep(time.Duration(round) * time.Millisecond)
			return s.DeleteSurvey(ctx, v.ID)
		})
		errs := surveyEdgeAtOnce(t, calls...)
		require.NoError(t, errs[4], "round %d", round)
		surveyEdgeWins(t, errs[:4], ErrNotFound)
		assert.Equal(t, 1, countRows(t, s, "wb_inbox"), "round %d: only the other survey's notice", round)
	}
}

// ---- ListInbox ----

func TestSurveyEdgeInboxTitleFollowsSurvey(t *testing.T) {
	s := newProjectStore(t)
	v, other := surveyEdgeNew(t, s, true), surveyEdgeNew(t, s, false)
	user := model.NewId()
	surveyEdgeNotify(t, s, surveyEdgeItem(user, v))
	surveyEdgeNotify(t, s, surveyEdgeItem(user, other))
	titles := func() map[string]string {
		out := map[string]string{}
		for _, it := range cardEdgeInbox(t, s, user) {
			out[it.SurveyID] = it.SurveyTitle
		}
		return out
	}
	assert.Equal(t, map[string]string{v.ID: "Edge", other.ID: "Edge"}, titles())
	long := strings.Repeat("😀", 128)
	cardEdgeExec(t, s.db, `UPDATE wb_surveys SET title = $2 WHERE id = $1`, v.ID, long)
	assert.Equal(t, map[string]string{v.ID: long, other.ID: "Edge"}, titles())
	require.NoError(t, s.CloseSurvey(context.Background(), v.ID))
	assert.Equal(t, map[string]string{v.ID: long, other.ID: "Edge"}, titles(), "a closed survey keeps its notice")
	require.NoError(t, s.DeleteSurvey(context.Background(), v.ID))
	assert.Equal(t, map[string]string{other.ID: "Edge"}, titles())
}

func TestSurveyEdgeInboxMixedKinds(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v := surveyEdgeNew(t, s, true)
	user, stranger := model.NewId(), model.NewId()
	want := cardEdgeOtherKinds(t, s, user) // created at 1 to 5
	c := cardEdgeCard(t, s, cardEdgeType(t, s, nil), nil)
	card := cardEdgeNotify(t, s, cardEdgeItem(user, c))[0]
	cardEdgeExec(t, s.db, `UPDATE wb_inbox SET create_at = 6, snippet = 'x' WHERE id = $1`, card.ID)
	want[card.ID] = fmt.Sprintf(`{"id":%q,"user_id":%q,"kind":"card","team_id":%q,"channel_id":"","post_id":"","root_id":"","activity_id":"","actor_id":%q,"snippet":"x","create_at":6,"read_at":0,"doc_id":"","card_id":%q,"card_title":%q}`,
		card.ID, user, c.TeamID, card.ActorID, c.ID, c.Title)
	added := surveyEdgeNotify(t, s, surveyEdgeItem(user, v), surveyEdgeItem(user, v), surveyEdgeItem(stranger, v))
	mine, theirs := added[:2], added[2]
	// Order: survey, card, event, doc, issue, reply, survey, mention.
	cardEdgeExec(t, s.db, `UPDATE wb_inbox SET create_at = 7 WHERE id = $1`, mine[0].ID)
	cardEdgeExec(t, s.db, `UPDATE wb_inbox SET create_at = create_at + 1 WHERE user_id = $1 AND create_at > 1`, user)
	cardEdgeExec(t, s.db, `UPDATE wb_inbox SET create_at = 2 WHERE id = $1`, mine[1].ID)
	for i, it := range mine {
		want[it.ID] = fmt.Sprintf(`{"id":%q,"user_id":%q,"kind":"survey","team_id":%q,"channel_id":"","post_id":"","root_id":"","activity_id":"","actor_id":%q,"snippet":"","create_at":%d,"read_at":0,"doc_id":"","survey_id":%q,"survey_title":"Edge"}`,
			it.ID, user, v.TeamID, v.CreatedBy, []int{8, 2}[i], v.ID)
	}

	list := cardEdgeInbox(t, s, user)
	kinds := []string{}
	for _, it := range list {
		kinds = append(kinds, it.Kind)
		raw, err := json.Marshal(it)
		require.NoError(t, err)
		got := string(raw)
		if it.Kind != "survey" && it.CreateAt > 1 {
			got = strings.Replace(got, fmt.Sprintf(`"create_at":%d,`, it.CreateAt), fmt.Sprintf(`"create_at":%d,`, it.CreateAt-1), 1)
		}
		assert.Equal(t, want[it.ID], got, it.Kind)
	}
	assert.Equal(t, []string{"survey", "card", "event", "doc", "issue", "reply", "survey", "mention"}, kinds)

	// Read state. The other person's item is never shown or touched.
	assert.Equal(t, 8, cardEdgeUnread(t, s, user))
	assert.Equal(t, 1, cardEdgeUnread(t, s, stranger))
	require.NoError(t, s.MarkRead(ctx, stranger, []string{mine[0].ID, mine[1].ID}))
	assert.Equal(t, 8, cardEdgeUnread(t, s, user), "someone else cannot mark it")
	require.NoError(t, s.MarkRead(ctx, user, []string{mine[0].ID, theirs.ID}))
	assert.Equal(t, 7, cardEdgeUnread(t, s, user))
	for _, it := range cardEdgeInbox(t, s, user) {
		assert.Equal(t, it.ID == mine[0].ID, it.ReadAt > 0, it.Kind)
	}
	require.NoError(t, s.MarkAllRead(ctx, user))
	assert.Zero(t, cardEdgeUnread(t, s, user))
	assert.Equal(t, 1, cardEdgeUnread(t, s, stranger))
	list = cardEdgeInbox(t, s, stranger)
	require.Len(t, list, 1)
	assert.Equal(t, theirs.ID, list[0].ID)
	assert.Empty(t, cardEdgeInbox(t, s, model.NewId()))

	// Deleting the survey takes the unread count down, for everyone.
	require.NoError(t, s.DeleteSurvey(ctx, v.ID))
	assert.Zero(t, cardEdgeUnread(t, s, stranger))
	assert.Len(t, cardEdgeInbox(t, s, user), 6)
}
