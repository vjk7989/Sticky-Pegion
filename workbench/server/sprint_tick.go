package main

import (
	"context"
	"time"

	"github.com/mattermost/mattermost/server/public/model"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

const (
	sprintTickInterval = time.Minute
	// sprintStepTimeout bounds the due list and each project's rollover.
	sprintStepTimeout = 30 * time.Second
)

// startSprintTick rolls over ended sprints now and then every minute, on its
// own goroutine. stopSprintTick must run before it is started again.
func (p *Plugin) startSprintTick() {
	interval := p.sprintInterval
	if interval == 0 {
		interval = sprintTickInterval
	}
	now := p.sprintNow
	if now == nil {
		now = model.GetMillis
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	p.sprintStop = func() {
		cancel()
		<-done
	}
	go func() {
		defer close(done)
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for ctx.Err() == nil {
			p.rollDueSprints(ctx, now())
			select {
			case <-ctx.Done():
			case <-ticker.C:
			}
		}
	}()
}

// stopSprintTick cancels the sprint check and waits for a running one to end.
func (p *Plugin) stopSprintTick() {
	if p.sprintStop != nil {
		p.sprintStop()
		p.sprintStop = nil
	}
}

func (p *Plugin) rollDueSprints(ctx context.Context, now int64) {
	defer p.recoverHook("sprintCheck")
	listCtx, cancel := context.WithTimeout(ctx, sprintStepTimeout)
	defer cancel()
	due, err := p.sprints.DueSprintProjects(listCtx, now)
	if err != nil {
		p.API.LogError("workbench: listing due sprints failed", "error", err.Error())
		return
	}
	for _, proj := range due {
		if ctx.Err() != nil {
			return
		}
		p.rollProjectSprints(ctx, proj, now)
	}
}

func (p *Plugin) rollProjectSprints(ctx context.Context, proj *store.Project, now int64) {
	defer p.recoverHook("sprintRoll")
	ctx, cancel := context.WithTimeout(ctx, sprintStepTimeout)
	defer cancel()
	rolled, err := p.sprints.RollSprints(ctx, proj.ID, now)
	if err != nil {
		p.API.LogError("workbench: sprint rollover failed", "project_id", proj.ID, "error", err.Error())
		return
	}
	if rolled {
		p.publishSprintsChanged(proj)
	}
}
