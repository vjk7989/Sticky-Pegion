package main

import (
	"context"
	"errors"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/mattermost/mattermost/server/public/plugin"
	"github.com/mattermost/mattermost/server/public/pluginapi"

	"github.com/vjk7989/Sticky-Pegion/workbench/store"
)

// Plugin is the Sticky Pigeon Workbench server plugin.
type Plugin struct {
	plugin.MattermostPlugin

	// migrate runs the database migrations; nil means the real implementation.
	migrate func() error

	// store is set by OnActivate; tests inject a fake.
	store  projectStore
	issues issueStore
	refs   refsStore
	inbox  inboxStore

	// issueComments serves issue comments and their notices.
	issueComments issueCommentStore

	// issueFiles serves the files attached to issues; their bytes are in blobs.
	issueFiles issueFileStore

	// issueBlocks serves blocked-by links between issues.
	issueBlocks issueBlockStore

	// trackerViews serves issue templates and saved views.
	trackerViews trackerViewStore

	// issueBulk edits many issues at once.
	issueBulk issueBulkStore

	// sprints serves a project's sprints and rolls them over.
	sprints sprintStore

	// sprintStop ends the sprint check; nil when it is not running.
	sprintStop func()

	sprintInterval time.Duration // tests only; zero means sprintTickInterval

	sprintNow func() int64 // tests only; nil means model.GetMillis

	// inboxAPI serves the inbox and backlinks routes.
	inboxAPI inboxAPIStore
	activity activityStore

	// meta serves labels, milestones and components.
	meta metaStore

	// docs serves teamspaces and documents.
	docs docStore

	// docExtras serves doc versions, comments, stars, backlinks and search.
	docExtras docExtraStore

	// docInbox adds inbox items for doc and doc comment mentions.
	docInbox docInboxStore

	// eventInbox adds inbox items for event invitations and changes.
	eventInbox eventInboxStore

	// calendar serves calendars and events.
	calendar calendarStore

	// assigned serves the planner's assigned-issues list.
	assigned assignedStore

	// search serves issue search.
	search searchStore

	// drive serves the team Drive folders and files.
	drive driveStore
	// blobs holds the Drive file bytes (Mattermost file storage).
	blobs blobStore

	// departments serves the team departments.
	departments departmentStore

	// contacts serves the team's external contacts.
	contacts contactStore

	// people serves the team's HR profiles.
	people peopleStore

	// timeOff serves the team's time-off entries.
	timeOff timeOffStore

	// time serves issue estimates and time reports.
	time timeStore

	// qa serves test suites and cases.
	qa qaStore

	// docControl serves controlled document releases.
	docControl docControlStore

	// funnels serves the team's CRM funnels.
	funnels funnelStore

	// leads serves the team's CRM leads.
	leads leadStore

	// vacancies serves the team's recruiting vacancies.
	vacancies vacancyStore

	// applications serves the team's recruiting applications.
	applications applicationStore

	// productCategories serves the team's inventory product categories.
	productCategories productCategoryStore

	// products serves the team's inventory products and their variants.
	products productStore

	// rooms serves the team's video office rooms.
	rooms roomStore

	// cards serves the team's custom card types and cards.
	cards cardStore

	// cardInbox adds inbox items for cards that enter a stage.
	cardInbox cardInboxStore

	// surveys serves the team's surveys.
	surveys surveyStore

	// surveyInbox adds inbox items for published surveys.
	surveyInbox surveyInboxStore

	// tg is the live Telegram bot, nil when unconfigured or setup failed.
	tg atomic.Pointer[telegramState]

	telegramBase string // tests only

	// github serves the project GitHub connections and issue links.
	github githubStore

	githubBase string // tests only

	ghPause time.Duration // tests only; zero means ghBulkPause

	// ghMu holds one *sync.Mutex per project id (see ghLock).
	ghMu sync.Map

	// cfgGen numbers configuration changes so a stale Telegram setup is dropped.
	cfgGen atomic.Uint64

	// agentsMCP serves /mcp for the Agents plugin; set by OnActivate.
	agentsMCP *agentsMCP
}

// OnActivate is called when the plugin is activated.
func (p *Plugin) OnActivate() error {
	p.stopSprintTick()
	migrate := p.migrate
	if migrate == nil {
		migrate = p.migrateDB
	}
	if err := migrate(); err != nil {
		return err
	}
	if p.API != nil {
		p.agentsMCP = newAgentsMCP(p.API, p.API.LogError)
		p.registerAITools(p.agentsMCP)
		p.agentsMCP.startRegistrationAsync()
	}
	if p.sprints != nil {
		p.startSprintTick()
	}
	return nil
}

// OnDeactivate stops the sprint check and unregisters the workbench MCP server
// from the Agents plugin.
func (p *Plugin) OnDeactivate() error {
	p.stopSprintTick()
	if p.agentsMCP != nil {
		if err := p.agentsMCP.stopRegistration(); err != nil {
			p.API.LogError("workbench MCP unregister from Agents failed", "error", err.Error())
		}
	}
	return nil
}

func (p *Plugin) migrateDB() error {
	cfg := p.API.GetConfig()
	if cfg == nil || cfg.SqlSettings.DriverName == nil {
		return errors.New("workbench: server SQL driver name unavailable")
	}
	db, err := pluginapi.NewClient(p.API, p.Driver).Store.GetMasterDB()
	if err != nil {
		return err
	}
	st, err := store.New(db, *cfg.SqlSettings.DriverName)
	if err != nil {
		return err
	}
	if err := st.Migrate(context.Background()); err != nil {
		return err
	}
	p.store, p.issues, p.refs, p.inbox, p.inboxAPI, p.activity, p.meta, p.search, p.docs, p.docExtras, p.docInbox, p.calendar, p.assigned, p.eventInbox, p.drive, p.departments, p.contacts, p.people, p.timeOff, p.funnels, p.leads, p.vacancies, p.applications, p.productCategories, p.products, p.rooms = st, st, st, st, st, st, st, st, st, st, st, st, st, st, st, st, st, st, st, st, st, st, st, st, st, st
	p.time = st
	p.issueComments = st
	p.issueFiles = st
	p.issueBlocks = st
	p.trackerViews = st
	p.issueBulk = st
	p.sprints = st
	p.qa = st
	p.docControl = st
	p.cards, p.cardInbox = st, st
	p.surveys, p.surveyInbox = st, st
	p.github = st
	p.blobs = pluginBlobs{p}
	return nil
}

// ServeHTTP routes plugin HTTP requests.
func (p *Plugin) ServeHTTP(_ *plugin.Context, w http.ResponseWriter, r *http.Request) {
	newRouter(p).ServeHTTP(w, r)
}
