package store

import (
	"context"
	"testing"

	"github.com/mattermost/mattermost/server/public/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSurveyInboxItems(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v := newSurvey(t, s, model.NewId())
	user := model.NewId()
	item := &InboxItem{UserID: user, Kind: "survey", TeamID: v.TeamID, SurveyID: v.ID, ActorID: v.CreatedBy}

	added, err := s.AddSurveyItems(ctx, []*InboxItem{item})
	require.NoError(t, err)
	require.Len(t, added, 1)
	assert.NotEmpty(t, added[0].ID)
	assert.NotZero(t, added[0].CreateAt)

	_, err = s.db.Exec(`UPDATE wb_surveys SET title = 'Renamed' WHERE id = $1`, v.ID)
	require.NoError(t, err)
	got, err := s.ListInbox(ctx, user, 0, 0)
	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, added[0].ID, got[0].ID)
	assert.Equal(t, "survey", got[0].Kind)
	assert.Equal(t, v.TeamID, got[0].TeamID)
	assert.Equal(t, v.ID, got[0].SurveyID)
	assert.Equal(t, "Renamed", got[0].SurveyTitle)
	assert.Empty(t, got[0].Snippet)
}

func TestSurveyInboxDeletedSurvey(t *testing.T) {
	s := newProjectStore(t)
	ctx := context.Background()
	v := newSurvey(t, s, model.NewId())
	user := model.NewId()
	items := []*InboxItem{{UserID: user, Kind: "survey", TeamID: v.TeamID, SurveyID: v.ID, ActorID: v.CreatedBy}}
	_, err := s.AddSurveyItems(ctx, items)
	require.NoError(t, err)

	require.NoError(t, s.DeleteSurvey(ctx, v.ID))
	_, err = s.AddSurveyItems(ctx, items)
	require.ErrorIs(t, err, ErrNotFound)
	got, err := s.ListInbox(ctx, user, 0, 0)
	require.NoError(t, err)
	assert.Empty(t, got)
}
