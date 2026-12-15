package store

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/mattermost/mattermost/server/public/model"
)

// ikJSONKeys marshals an item and returns its top-level JSON object.
func ikJSONKeys(t *testing.T, it *InboxItem) map[string]any {
	t.Helper()
	b, err := json.Marshal(it)
	require.NoError(t, err)
	m := map[string]any{}
	require.NoError(t, json.Unmarshal(b, &m))
	return m
}

// ikAct records one activity of the given kind for user u and waits so the
// next item gets a later create_at.
func ikAct(t *testing.T, e *issueEnv, issueID, kind string, recipients ...string) []*InboxItem {
	t.Helper()
	items, err := e.s.AddActivity(e.ctx, &Activity{IssueID: issueID, TeamID: e.team, ActorID: model.NewId(), Kind: kind}, recipients)
	require.NoError(t, err)
	time.Sleep(2 * time.Millisecond)
	return items
}

// ikList returns the user's whole inbox.
func ikList(t *testing.T, e *issueEnv, u string) []*InboxItem {
	t.Helper()
	l, err := e.s.ListInbox(e.ctx, u, 0, 200)
	require.NoError(t, err)
	return l
}

func TestIkKindPostItemsEmptyAndOmittedInJSON(t *testing.T) {
	e := newIssueEnv(t, "IKA")
	u := model.NewId()
	_, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{postItem(u, model.NewId(), "mention"), postItem(u, model.NewId(), "reply")})
	require.NoError(t, err)

	l := ikList(t, e, u)
	require.Len(t, l, 2)
	seen := map[string]bool{}
	for _, it := range l {
		seen[it.Kind] = true
		require.Empty(t, it.ActivityKind, "kind %s", it.Kind)
		m := ikJSONKeys(t, it)
		_, ok := m["activity_kind"]
		require.False(t, ok, "activity_kind must be omitted for %s item", it.Kind)
		require.Equal(t, it.Kind, m["kind"])
	}
	require.True(t, seen["mention"] && seen["reply"])
}

func TestIkKindIssueItemPresentInJSON(t *testing.T) {
	e := newIssueEnv(t, "IKB")
	i := e.issue(t, "x")
	u := model.NewId()
	ret := ikAct(t, e, i.ID, "updated", u)
	require.Len(t, ret, 1)
	require.Equal(t, "updated", ikJSONKeys(t, ret[0])["activity_kind"])

	l := ikList(t, e, u)
	require.Len(t, l, 1)
	m := ikJSONKeys(t, l[0])
	require.Equal(t, "updated", m["activity_kind"])
	require.Equal(t, "issue", m["kind"])
}

func TestIkKindEachValueRoundTrips(t *testing.T) {
	for _, kind := range []string{"created", "updated", "deleted"} {
		t.Run(kind, func(t *testing.T) {
			e := newIssueEnv(t, "IKC")
			i := e.issue(t, "x")
			u := model.NewId()
			ikAct(t, e, i.ID, kind, u)
			l := ikList(t, e, u)
			require.Len(t, l, 1)
			require.Equal(t, kind, l[0].ActivityKind)
			require.Equal(t, "issue", l[0].Kind)
		})
	}
}

func TestIkKindMentionUpgradeStaysEmpty(t *testing.T) {
	e := newIssueEnv(t, "IKD")
	u, post := model.NewId(), model.NewId()
	_, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{postItem(u, post, "reply")})
	require.NoError(t, err)
	up, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{postItem(u, post, "mention")})
	require.NoError(t, err)
	require.Len(t, up, 1)
	require.Empty(t, up[0].ActivityKind)

	l := ikList(t, e, u)
	require.Len(t, l, 1)
	require.Equal(t, "mention", l[0].Kind)
	require.Empty(t, l[0].ActivityKind)
	_, ok := ikJSONKeys(t, l[0])["activity_kind"]
	require.False(t, ok)
}

func TestIkKindPagingWithJoins(t *testing.T) {
	e := newIssueEnv(t, "IKE")
	i := e.issue(t, "x")
	u := model.NewId()
	// Interleave a post item so the joins see both NULL and non-NULL rows.
	ikAct(t, e, i.ID, "created", u)
	_, err := e.s.UpsertPostItems(e.ctx, []*InboxItem{postItem(u, model.NewId(), "reply")})
	require.NoError(t, err)
	time.Sleep(2 * time.Millisecond)
	ikAct(t, e, i.ID, "updated", u)
	ikAct(t, e, i.ID, "deleted", u)

	// newest first: deleted, updated, reply(""), created
	want := []string{"deleted", "updated", "", "created"}
	for page := 0; page < 4; page++ {
		l, err := e.s.ListInbox(e.ctx, u, page, 1)
		require.NoError(t, err)
		require.Len(t, l, 1, "page %d", page)
		require.Equal(t, want[page], l[0].ActivityKind, "page %d", page)
	}
	l, err := e.s.ListInbox(e.ctx, u, 1, 2)
	require.NoError(t, err)
	require.Len(t, l, 2)
	require.Equal(t, "", l[0].ActivityKind)
	require.Equal(t, "reply", l[0].Kind)
	require.Equal(t, "created", l[1].ActivityKind)

	l, err = e.s.ListInbox(e.ctx, u, 4, 1)
	require.NoError(t, err)
	require.Empty(t, l)
}

func TestIkKindSurvivesIssueSoftDelete(t *testing.T) {
	e := newIssueEnv(t, "IKF")
	i := e.issue(t, "gone")
	u := model.NewId()
	ikAct(t, e, i.ID, "updated", u)
	require.NoError(t, e.s.DeleteIssue(e.ctx, i.ID))
	ikAct(t, e, i.ID, "deleted", u)

	l := ikList(t, e, u)
	require.Len(t, l, 2)
	require.Equal(t, "deleted", l[0].ActivityKind)
	require.Equal(t, "updated", l[1].ActivityKind)
	for _, it := range l {
		require.Equal(t, "gone", it.IssueTitle)
	}
}

func TestIkKindAddActivityReturnsSameKindForAll(t *testing.T) {
	e := newIssueEnv(t, "IKG")
	i := e.issue(t, "x")
	actor := model.NewId()
	u1, u2, u3 := model.NewId(), model.NewId(), model.NewId()
	act := &Activity{IssueID: i.ID, TeamID: e.team, ActorID: actor, Kind: "deleted"}
	// duplicate recipient and the actor are dropped
	items, err := e.s.AddActivity(e.ctx, act, []string{u1, u2, u1, actor, u3})
	require.NoError(t, err)
	require.Len(t, items, 3)
	for _, it := range items {
		require.Equal(t, act.Kind, it.ActivityKind)
		require.Equal(t, act.ID, it.ActivityID)
	}
	for _, u := range []string{u1, u2, u3} {
		l := ikList(t, e, u)
		require.Len(t, l, 1)
		require.Equal(t, "deleted", l[0].ActivityKind)
	}
	l, err := e.s.ListInbox(e.ctx, actor, 0, 10)
	require.NoError(t, err)
	require.Empty(t, l)
}

func TestIkKindAddActivityZeroRecipients(t *testing.T) {
	e := newIssueEnv(t, "IKH")
	i := e.issue(t, "x")
	actor := model.NewId()
	for name, rcpt := range map[string][]string{"nil": nil, "empty": {}, "only actor": {actor}} {
		t.Run(name, func(t *testing.T) {
			act := &Activity{IssueID: i.ID, TeamID: e.team, ActorID: actor, Kind: "created"}
			items, err := e.s.AddActivity(e.ctx, act, rcpt)
			require.NoError(t, err)
			require.NotNil(t, items)
			require.Empty(t, items)
			require.NotEmpty(t, act.ID)
		})
	}
}

func TestIkKindAddActivityInvalidKindRejected(t *testing.T) {
	e := newIssueEnv(t, "IKI")
	i := e.issue(t, "x")
	for _, kind := range []string{"", "Created", "mention", "archived"} {
		items, err := e.s.AddActivity(e.ctx, &Activity{IssueID: i.ID, TeamID: e.team, ActorID: model.NewId(), Kind: kind}, []string{model.NewId()})
		require.ErrorIs(t, err, ErrInvalid, "kind %q", kind)
		require.Nil(t, items)
	}
}

func TestIkKindMissingActivityRowEmpty(t *testing.T) {
	e := newIssueEnv(t, "IKJ")
	u := model.NewId()
	// wb_inbox.activity_id has no FK to wb_activity, so a dangling id is insertable.
	dangling := model.NewId()
	_, err := e.s.db.Exec(`INSERT INTO wb_inbox (id, user_id, kind, team_id, activity_id, actor_id, create_at)
		VALUES ($1, $2, 'issue', $3, $4, $5, $6)`, model.NewId(), u, e.team, dangling, model.NewId(), model.GetMillis())
	require.NoError(t, err)

	l := ikList(t, e, u)
	require.Len(t, l, 1)
	require.Equal(t, dangling, l[0].ActivityID)
	require.Empty(t, l[0].ActivityKind)
	require.Empty(t, l[0].IssueKey)
	require.Empty(t, l[0].Changes)
	_, ok := ikJSONKeys(t, l[0])["activity_kind"]
	require.False(t, ok)
}
