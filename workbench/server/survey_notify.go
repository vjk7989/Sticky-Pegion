package main

import (
	"context"
	"errors"
	"time"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

type surveyInboxStore interface {
	AddSurveyItems(ctx context.Context, items []*store.InboxItem) ([]*store.InboxItem, error)
}

// notifySurvey adds a notice for every team member but the actor, one page of
// members at a time, and publishes it. The survey is already stored, so
// failures are only logged and a failed page does not stop the next one. It
// writes nothing more once the survey is deleted.
func (p *Plugin) notifySurvey(ctx context.Context, surveyID, teamID, title, actorID string) {
	deleted := false
	err := p.eachTeamMemberPage(teamID, func(users []*model.User) {
		if deleted {
			return
		}
		items := []*store.InboxItem{}
		for _, u := range users {
			if u.Id != actorID {
				items = append(items, &store.InboxItem{UserID: u.Id, Kind: "survey", TeamID: teamID, SurveyID: surveyID, ActorID: actorID})
			}
		}
		added, err := p.surveyInbox.AddSurveyItems(ctx, items)
		if errors.Is(err, store.ErrNotFound) {
			deleted = true
			return
		}
		if err != nil {
			p.API.LogError("workbench: add survey inbox items failed", "survey_id", surveyID, "error", err.Error())
			return
		}
		for _, it := range added {
			it.SurveyTitle = title
			p.publishToUser("inbox_item", it.UserID, map[string]any{"item": it})
		}
	})
	if err != nil && !deleted {
		p.API.LogError("workbench: get team members failed", "survey_id", surveyID, "error", err.Error())
	}
}

// notifySurveyAsync runs notifySurvey after the response, on its own context
// because the request's is cancelled by then. It reads the survey before it
// returns, so the caller keeps sole use of it.
func (p *Plugin) notifySurveyAsync(survey *store.Survey, actorID string) {
	if p.surveyInbox == nil {
		return
	}
	id, teamID, title := survey.ID, survey.TeamID, survey.Title
	go func() {
		defer p.recoverHook("notifySurvey")
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
		defer cancel()
		p.notifySurvey(ctx, id, teamID, title, actorID)
	}()
}
