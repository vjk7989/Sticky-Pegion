package store

import (
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestTrackerViewEdgeText(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	me, face := model.NewId(), "\U0001F600"
	v := &TrackerView{ProjectID: e.p.ID, UserID: me, Name: "\t " + strings.Repeat(face, 64) + " \n", Query: strings.Repeat(face, maxTrackerViewQuery), View: "table", Shared: true}
	require.NoError(t, e.s.CreateTrackerView(e.ctx, v))
	assert.Equal(t, strings.Repeat(face, 64), v.Name)
	assert.True(t, model.IsValidId(v.ID))
	assert.InDelta(t, model.GetMillis(), v.CreateAt, 60000)
	got, err := e.s.GetTrackerView(e.ctx, v.ID, me)
	require.NoError(t, err)
	assert.Equal(t, v, got)

	// The query is kept as it is, whatever it says; names may repeat.
	for _, q := range []string{"", " a=1&b=%zz ", "'; DROP TABLE wb_tracker_views; --", "sprint=active&unknown=1"} {
		v := &TrackerView{ProjectID: e.p.ID, UserID: me, Name: "../a/b", Query: q, View: "list"}
		require.NoError(t, e.s.CreateTrackerView(e.ctx, v))
		got, err := e.s.GetTrackerView(e.ctx, v.ID, me)
		require.NoError(t, err)
		assert.Equal(t, q, got.Query)
	}

	ctx := e.edgeOnePool(t)
	for name, mutate := range map[string]func(*TrackerView){
		"blank name":   func(v *TrackerView) { v.Name = " \t\n" },
		"long name":    func(v *TrackerView) { v.Name = strings.Repeat(face, 65) },
		"nul name":     func(v *TrackerView) { v.Name = "a\x00b" },
		"broken name":  func(v *TrackerView) { v.Name = "a\xf0\x9f" },
		"long query":   func(v *TrackerView) { v.Query = strings.Repeat(face, maxTrackerViewQuery+1) },
		"nul query":    func(v *TrackerView) { v.Query = "\x00" },
		"broken query": func(v *TrackerView) { v.Query = "a\xff" },
		"no layout":    func(v *TrackerView) { v.View = "" },
		"tests layout": func(v *TrackerView) { v.View = "tests" },
		"other case":   func(v *TrackerView) { v.View = "Board" },
		"nul user":     func(v *TrackerView) { v.UserID = strings.Repeat("a", 25) + "\x00" },
	} {
		v := &TrackerView{ProjectID: e.p.ID, UserID: me, Name: "n", View: "list"}
		mutate(v)
		assert.ErrorIs(t, e.s.CreateTrackerView(ctx, v), ErrInvalid, name)
		assert.Empty(t, v.ID, name)
	}
	assert.Equal(t, 5, countRows(t, e.s, "wb_tracker_views"))
	_, err = e.s.ListTrackerViews(ctx, e.p.ID, "a\x00")
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.GetTrackerView(ctx, v.ID, "")
	assert.ErrorIs(t, err, ErrInvalid)
	assert.Zero(t, e.s.db.Stats().InUse)
}

func TestTrackerViewEdgeWhoSeesWhat(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	xyz := e.project(t, "XYZ")
	ann, bob, eve := model.NewId(), model.NewId(), model.NewId()
	add := func(p *Project, user, name string, shared bool) *TrackerView {
		v := &TrackerView{ProjectID: p.ID, UserID: user, Name: name, View: "list", Shared: shared}
		require.NoError(t, e.s.CreateTrackerView(e.ctx, v))
		return v
	}
	annOwn, annShared, bobOwn, bobShared := add(e.p, ann, "c", false), add(e.p, ann, "B", true), add(e.p, bob, "a", false), add(e.p, bob, "D", true)
	far, farOwn := add(xyz, bob, "far", true), add(xyz, ann, "far own", false)
	for name, c := range map[string]struct {
		user string
		p    *Project
		want []*TrackerView
	}{
		"ann":          {ann, e.p, []*TrackerView{annShared, annOwn, bobShared}},
		"bob":          {bob, e.p, []*TrackerView{bobOwn, annShared, bobShared}},
		"someone else": {eve, e.p, []*TrackerView{annShared, bobShared}},
		"xyz":          {ann, xyz, []*TrackerView{far, farOwn}},
	} {
		got, err := e.s.ListTrackerViews(e.ctx, c.p.ID, c.user)
		require.NoError(t, err)
		assert.Equal(t, c.want, got, name)
	}
	for _, id := range []string{annOwn.ID, bobOwn.ID, model.NewId()} {
		_, err := e.s.GetTrackerView(e.ctx, id, eve)
		assert.Equal(t, ErrNotFound, err, "a private view looks like a missing one")
	}
	got, err := e.s.GetTrackerView(e.ctx, annOwn.ID, ann)
	require.NoError(t, err)
	assert.Equal(t, annOwn, got)

	require.NoError(t, e.s.DeleteTrackerView(e.ctx, annShared.ID))
	left, err := e.s.ListTrackerViews(e.ctx, e.p.ID, ann)
	require.NoError(t, err)
	assert.Equal(t, []*TrackerView{annOwn, bobShared}, left)
	assert.Equal(t, 5, countRows(t, e.s, "wb_tracker_views"))
	assert.Equal(t, 1, surveyEdgeWins(t, surveyEdgeAtOnce(t, func() error { return e.s.DeleteTrackerView(e.ctx, bobShared.ID) },
		func() error { return e.s.DeleteTrackerView(e.ctx, bobShared.ID) }), ErrNotFound))
}

// 50 per person and project: neither other people's shared views nor one's own
// in another project count.
func TestTrackerViewEdgeCapRace(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	xyz := e.project(t, "XYZ")
	me, them := model.NewId(), model.NewId()
	create := func(p *Project, user string) func() error {
		return func() error {
			return e.s.CreateTrackerView(e.ctx, &TrackerView{ProjectID: p.ID, UserID: user, Name: "same", View: "list", Shared: true})
		}
	}
	for range 5 {
		require.NoError(t, create(e.p, them)())
		require.NoError(t, create(xyz, me)())
	}
	for range maxTrackerViews - 2 {
		require.NoError(t, create(e.p, me)())
	}
	mine := create(e.p, me)
	assert.Equal(t, 2, surveyEdgeWins(t, e.edgeAtOnceBehind(t, "wb_tracker_views", mine, mine, mine, mine, mine), ErrConflict))
	assert.Equal(t, maxTrackerViews, surveyEdgeInt(t, e.s, `SELECT count(*) FROM wb_tracker_views WHERE project_id = $1 AND user_id = $2`, e.p.ID, me))
	require.NoError(t, create(xyz, me)())
	require.NoError(t, create(e.p, them)())

	ctx := e.edgeOnePool(t)
	for range 2 {
		assert.ErrorIs(t, e.s.CreateTrackerView(ctx, &TrackerView{ProjectID: e.p.ID, UserID: me, Name: "n", View: "list"}), ErrConflict)
	}
	list, err := e.s.ListTrackerViews(ctx, e.p.ID, me)
	require.NoError(t, err)
	for _, v := range list {
		if v.UserID == me {
			require.NoError(t, e.s.DeleteTrackerView(ctx, v.ID))
			break
		}
	}
	require.NoError(t, e.s.CreateTrackerView(ctx, &TrackerView{ProjectID: e.p.ID, UserID: me, Name: "n", View: "list"}), "room again")
	assert.Zero(t, e.s.db.Stats().InUse)
}
