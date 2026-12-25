package store

import (
	"strings"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestTrackerViewVisibility(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	me, them := model.NewId(), model.NewId()
	got, err := e.s.ListTrackerViews(e.ctx, e.p.ID, me)
	require.NoError(t, err)
	assert.Equal(t, []*TrackerView{}, got)

	create := func(user, name string, shared bool) *TrackerView {
		v := &TrackerView{ProjectID: e.p.ID, UserID: user, Name: name, Query: "priority=1", View: "board", Shared: shared}
		require.NoError(t, e.s.CreateTrackerView(e.ctx, v))
		return v
	}
	mine, secret, common := create(me, " b mine ", false), create(them, "secret", false), create(them, "A common", true)
	assert.Equal(t, "b mine", mine.Name)

	got, err = e.s.ListTrackerViews(e.ctx, e.p.ID, me)
	require.NoError(t, err)
	assert.Equal(t, []*TrackerView{common, mine}, got)
	v, err := e.s.GetTrackerView(e.ctx, common.ID, me)
	require.NoError(t, err)
	assert.Equal(t, common, v)
	_, err = e.s.GetTrackerView(e.ctx, secret.ID, me)
	assert.ErrorIs(t, err, ErrNotFound)

	require.NoError(t, e.s.DeleteTrackerView(e.ctx, mine.ID))
	assert.ErrorIs(t, e.s.DeleteTrackerView(e.ctx, mine.ID), ErrNotFound)
}

func TestTrackerViewInvalidAndCap(t *testing.T) {
	e := newIssueEnv(t, "ABC")
	me := model.NewId()
	valid := func() *TrackerView {
		return &TrackerView{ProjectID: e.p.ID, UserID: me, Name: "n", View: "list"}
	}
	for name, mutate := range map[string]func(*TrackerView){
		"project":    func(v *TrackerView) { v.ProjectID = "a\x00" },
		"user":       func(v *TrackerView) { v.UserID = "" },
		"no name":    func(v *TrackerView) { v.Name = "" },
		"long name":  func(v *TrackerView) { v.Name = strings.Repeat("é", 65) },
		"long query": func(v *TrackerView) { v.Query = strings.Repeat("é", maxTrackerViewQuery+1) },
		"nul query":  func(v *TrackerView) { v.Query = "a\x00" },
		"layout":     func(v *TrackerView) { v.View = "time" },
	} {
		v := valid()
		mutate(v)
		assert.ErrorIs(t, e.s.CreateTrackerView(e.ctx, v), ErrInvalid, name)
	}
	_, err := e.s.ListTrackerViews(e.ctx, "a\x00", me)
	assert.ErrorIs(t, err, ErrInvalid)
	_, err = e.s.GetTrackerView(e.ctx, "a\x00", me)
	assert.ErrorIs(t, err, ErrInvalid)
	assert.ErrorIs(t, e.s.DeleteTrackerView(e.ctx, "a\x00"), ErrInvalid)
	missing := valid()
	missing.ProjectID = model.NewId()
	assert.ErrorIs(t, e.s.CreateTrackerView(e.ctx, missing), ErrNotFound)

	for range maxTrackerViews {
		require.NoError(t, e.s.CreateTrackerView(e.ctx, valid()))
	}
	assert.ErrorIs(t, e.s.CreateTrackerView(e.ctx, valid()), ErrConflict)
	// The cap is per person.
	theirs := valid()
	theirs.UserID = model.NewId()
	require.NoError(t, e.s.CreateTrackerView(e.ctx, theirs))
}
