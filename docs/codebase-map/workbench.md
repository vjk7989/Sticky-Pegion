# Workbench plugin map

The Huly-style features (Phase 3, ADR-016..034) live in one in-repo Mattermost plugin,
`com.stickypigeon.workbench` (ADR-017). It has a Go server half and a React webapp half.
The plan and wave list are in `docs/plans/phase-3-huly.md`.

## Layout

| Path | What |
|---|---|
| `workbench/plugin.json` | Manifest (id, min server version, server and webapp bundles) |
| `workbench/build.sh`, `deploy.sh` | Build the bundle into `workbench/dist`; upload and enable it on a running server |
| `workbench/server/` | Go module `github.com/vjk7989/Sticky-Pegion/workbench` (own `go.mod`) |
| `workbench/server/store/` | Postgres store and SQL migrations (`migrations/00000N_*.up.sql`) |
| `webapp/workbench/` | npm workspace `workbench`: React 18, TypeScript, webpack, TipTap (bundled) |
| `.github/workflows/workbench-verify.yml` | CI: Go `go test ./... -race` with a Postgres service, plus webapp jest, tsc, lint and build |
| `e2e-tests/agents-smoke/`, `.github/workflows/agents-smoke.yml` | API-only smoke test of the AI assistant: a fake OpenAI-compatible server, the Agents plugin and the workbench on a live server, plus a user-B isolation check (an issue in another team reads as not found) |

## Server (`workbench/server`)

Request path: `api.go` router → `route()` (per-route methods, 405 before auth) → auth and
`teamAccess` → handler → store → `writeStoreError` → websocket event.

| File | Role |
|---|---|
| `plugin.go` | Plugin lifecycle; `migrateDB` opens the store and wires the store interfaces |
| `api.go` | Route table; `route()`, `withMeta`/`withDocs`/`withDocExtras` (503 when a store is nil) |
| `api_projects.go` | Projects; `writeStoreError` (ErrInvalid 400, ErrNotFound 404, ErrConflict/ErrRetry 409, else 500), `teamAccess` |
| `api_issues.go`, `api_meta.go`, `api_search.go` | Tracker issues, labels/milestones/components, issue search; `decodeBody`/`decodeBodyLimit` |
| `api_issue_comments.go` | Issue comment routes (`GET/POST /issues/{id}/comments`, `PATCH/DELETE /issue_comments/{id}`): plain text; any team member reads and writes, the author edits, the author or a team admin deletes; `publishIssueDetail` sends `issue_detail_changed {issue_id}` to the team for comments, files and links |
| `issue_comment_notify.go` | Comment inbox notices: a new comment tells mentioned people, the assignee and earlier commenters, an edit only newly mentioned people; skips bots, deactivated users and non-members (the store skips the writer); failures are logged only |
| `api_issue_files.go` | Issue file routes (`GET/POST /issues/{id}/files`, `GET /issue_files/{id}/download`, `DELETE /issue_files/{id}`): raw upload body read by `readUpload` (shared with Drive), attachment-only download, delete by uploader or team admin |
| `api_issue_blocks.go` | Blocked-by routes (`GET/POST /issues/{id}/blocks`, `DELETE /issues/{id}/blocks/{blocked_by_id}`): any team member; a change sends `issue_detail_changed` for both issues |
| `api_tracker_views.go` | Issue template routes (`GET/POST /projects/{id}/issue-templates`, `PATCH/DELETE /issue_templates/{id}`: any team member) and saved view routes (`GET/POST /projects/{id}/views`, `DELETE /tracker_views/{id}`: the owner, or a team admin for a shared view; another person's private view is 404) |
| `api_issue_bulk.go` | `POST /projects/{id}/issues/bulk`: one patch for up to 100 issues, all or nothing; one `issue_updated` and one activity row per changed issue, one inbox notice per person ("and N more issues"), GitHub pushes for status changes only |
| `api_sprints.go` | Sprint routes, team admin only: `POST /projects/{id}/sprints` (turn on), `PATCH` (length), `DELETE` (turn off); each sends `sprints_changed {project_id}`. `GET /projects/{id}` carries `sprints {settings, items}`; issue patch and bulk take `sprint_id` |
| `sprint_tick.go` | Rolls over ended sprints at activation and then every minute, `sprints_changed` when something moved; `OnDeactivate` stops it and waits |
| `api_docs.go`, `api_doc_extras.go` | Documents: teamspaces and docs (1 MiB bodies, `base_version`), comments, stars, versions, backlinks, search |
| `api_inbox.go` | Inbox list and mark-read; `teamScopedKinds` (issue, doc, event, card, survey use the team check, the rest the channel check) |
| `api_calendar.go` | Calendars and events (ADR-035..039): `calendarStore` interface (503 via `withCalendar`), edit rights (team calendar: any member; personal: owner only), private-event visibility, `eventAudience` + `publishEventUpdate` (team event to the team, private to owner/creator/participants one by one; removed users get `calendar_event_deleted`), `issue_id` must be a same-team issue |
| `calendar_notify.go` | Event invitations (ADR-041): `eventNotices` (create: invited; patch: added invited, removed cancelled, staying participants updated only for time, rrule, location or title changes; delete: cancelled), `notifyEventParticipants` skips the actor, bots, deactivated users and non-members, then `AddEventItems` and an `inbox_item` websocket event per recipient; failures are logged only |
| `api_drive.go` | Drive listing and folder routes (`GET /teams/{id}/drive`, `POST .../drive/folders`, `/drive/folders/{id}`): `driveStore` interface (503 via `withDrive`); team membership gates every route |
| `api_drive_files.go` | Drive file routes (`POST .../drive/files`, `/drive/files/{id}`, `.../download`): `blobStore` over `pluginBlobs` (core `UploadFile` with no channel, contract in `server/channels/app/file_no_channel_test.go`); downloads are attachment-only, octet-stream with nosniff; deletes are soft and the bytes stay orphaned (no plugin delete API) |
| `api_people.go` | People routes (`GET /teams/{id}/people`, `PUT /teams/{id}/people/{user}`): HR fields only (title, department, manager, phone, location, start date); identity from core users; self edits title, phone and location, admin the rest |
| `api_departments.go` | Department routes (`/teams/{id}/departments`, `/departments/{id}`): member read, team-admin write; parent cycle and depth checks |
| `api_contacts.go` | External contact routes (`/teams/{id}/contacts`, `/contacts/{id}`): any team member reads and writes |
| `api_time_off.go` | Time-off routes (`/teams/{id}/time-off?from=&to=`, `/time-off/{id}`): member read, owner or admin write |
| `api_funnels.go` | Funnel routes (`/teams/{id}/funnels`, `/funnels/{id}`): any team member reads and writes; PUT replaces the stage list |
| `api_leads.go` | Lead routes (`/teams/{id}/leads`, `/leads/{id}`): any team member reads and writes; owner must be a team member |
| `api_vacancies.go` | Vacancy routes (`/teams/{id}/vacancies`, `/vacancies/{id}`): any team member reads and writes; hiring manager must be a team member; PUT replaces the stage list |
| `api_applications.go` | Application routes (`/teams/{id}/applications`, `/applications/{id}`): any team member reads and writes; PATCH moves stage or sets status |
| `api_product_categories.go` | Product category routes (`/teams/{id}/product-categories`, `/product-categories/{id}`): any team member reads and writes; PATCH renames |
| `api_products.go` | Product routes (`/teams/{id}/products`, `/products/{id}`): any team member reads and writes; PUT replaces the variant list |
| `api_rooms.go` | Office room routes (`/teams/{id}/rooms`, `/rooms/{id}`): any team member reads and writes; POST makes the room's public channel first and deletes it again if the row fails; PATCH moves; DELETE keeps the channel; responses add the channel `name` and `channel_name`; each write publishes `rooms_changed` |
| `hooks.go` | Post hooks: `@mention` parsing (`parseMentions`), issue-key refs from posts (ADR-023) |
| `docs_notify.go` | Doc saves and comments: issue refs into `wb_refs`, new `@mentions` into the inbox (ADR-032/033); release notices: `notifyDocUsers` (approval requested, rejected), `notifyTeamToRead` and `notifyTeamToReadAsync` (new official version, whole team, in the background) |
| `websocket.go` | `wirePayload`, `publishToTeam`, `publishToUser` |
| `telegram.go` | Telegram Bot API client (`tgClient`: `getMe`, `setWebhook`, `sendMessage`; errors never carry the token), `webhookSecret` (HMAC of the token), KV link helpers `tgChat`, `tgLink`, `tgUnlink` (`tgchat_`, `tguser_`, `tgcode_` keys) |
| `configuration.go` | `OnConfigurationChange`: reads the `TelegramBotToken` secret setting (plugin.json `settings_schema`); with a token and an https Site URL it runs `getMe` and `setWebhook` in a goroutine and stores `p.tg`; otherwise Telegram stays off |
| `api_telegram.go` | Per-user Telegram endpoints (status, connect code, disconnect) |
| `telegram_webhook.go` | `POST /webhooks/telegram` on the root router, checked against the secret header; links a chat on the connect code and unlinks on `/stop` |
| `telegram_notify.go` | `forwardTelegram`: `publishToUser` forwards each `inbox_item` to the user's linked chat (kind label, snippet capped at 140 runes, Inbox link); a 403 unlinks the chat |
| `github.go` | GitHub REST client (`ghClient`: `getRepo`, `createHook`, `deleteHook`, `createIssue`, `updateIssue`; `ghStatus` reads status and rate limit; errors never carry the token) |
| `github_crypto.go` | AES-GCM seal and open for the GitHub token and webhook secret, bound to the project id and a purpose; the key is created once in plugin KV (`gh_enckey`) |
| `api_github.go` | Per-project GitHub endpoints `GET/PUT/DELETE /projects/{id}/github`: status (any member), connect and disconnect (team admin only); connect checks the repo, creates the webhook, stores the sealed token; disconnect removes the webhook |
| `api_time.go` | Time routes: `GET/POST /issues/{id}/time`, `PUT /issues/{id}/estimate`, `PATCH/DELETE /time/{id}`, `GET /projects/{id}/time?from=&to=`; member read, owner or team admin edits, admin can log for others |
| `api_qa_cases.go` | Test suite and case routes (`GET /projects/{id}/tests`, `POST /projects/{id}/test-suites`, `PATCH/DELETE /test-suites/{id}`, `POST /test-suites/{id}/cases`, `PATCH/DELETE /test-cases/{id}`); `qaStore` interface (503 via `withQA`); any member of the project reads and writes |
| `api_qa_runs.go` | Test run and result routes (`GET/POST /projects/{id}/test-runs`, `GET/DELETE /test-runs/{id}`, `PATCH /test-results/{id}`: status, note, `issue_number`) |
| `api_doc_control.go` | Controlled document routes (`GET/POST /docs/{doc_id}/releases`, `GET /doc-releases/{release_id}`, `GET /doc-releases/{release_id}/readers`, `POST /doc-releases/{release_id}/sign`, `POST /doc-releases/{release_id}/close`); `docControlStore` interface (503 via `withDocControl`); `eachTeamMemberPage`; any team member submits and reads, the submitter or a team admin withdraws, only a team admin retires |
| `api_cards.go` | Custom card routes (`GET/POST /teams/{id}/card-types`, `PUT/DELETE /card-types/{id}`, `GET/POST /card-types/{id}/cards`, `GET/PATCH/DELETE /cards/{id}`): any team member reads and writes; strict bodies (types 256 KB, cards 64 KB); a new person value must be a team member |
| `card_notify.go` | `notifyCardStage`: after a card is created in or moved to a stage, tells the people named on it (inbox item and `inbox_item` event), never the actor; failures are only logged |
| `api_surveys.go` | Survey routes (`GET/POST /teams/{id}/surveys`, `GET/DELETE /surveys/{id}`, `POST /surveys/{id}/answers`, `POST /surveys/{id}/close`, `GET /surveys/{id}/results`): any team member lists, reads, creates and answers; results are for the author alone; close and delete for the author or a team admin; strict bodies (256 KB) |
| `survey_notify.go` | `notifySurveyAsync`: after a survey is published, adds an inbox notice for every team member but the author, one member page at a time, on its own context; stops writing once the survey is deleted; failures are only logged |
| `github_webhook.go` | `POST /webhooks/github/{project_id}` on the root router, checked by HMAC `X-Hub-Signature-256`; applies `issues` events (opened, edited, closed, reopened create or update an issue; deleted, transferred only unlink) |
| `github_sync.go` | `ghPushAsync` (goroutine with recover, no retry) mirrors a created or edited issue (title, description, open or closed) to GitHub and links it on first touch; a failure sets the repo `last_error`; `ghPushManyAsync` pushes a bulk edit's issues one at a time, a second apart |
| `agents_mcp.go` | Plugin MCP server for the Agents plugin (`mattermost-ai`): `agentsMCP.ServeHTTP` answers 403 unless `Mattermost-Plugin-ID` is exactly `mattermost-ai`, then takes the user from `X-Mattermost-UserID` (`mcpUserID`, empty user is a tool error); stateless streamable HTTP with JSON responses. Registers with Agents through `PluginHTTP` (`/bridge/v1/mcp/register`, `enabled:false`, default policy `auto_run_in_dm` for both tools), retries with backoff, honours the reregister header, unregisters on stop |
| `ai_tools.go` | `registerAITools`: read-only MCP tools `search_issues` (cap 20) and `get_issue` (description cut to 4,000 runes); only the caller's teams (`requireTeamMember`), an issue in another team reads as not found; no store write |
| `api.go` (`/mcp`) | Root route `/mcp` outside `/api/v1`, next to the webhook routes, served by `agentsMCP`; 503 when the workbench is not ready |
| `plugin.go` (AI) | `OnActivate` builds the MCP server, registers the tools and starts registration; `OnDeactivate` stops it (unregister) |
| `permissions.go` | Team permission checks; `isTeamAdmin` (team admin = ManageTeam) gates HR admin writes |

Store (`workbench/server/store`):

| File | Tables / role |
|---|---|
| `store.go`, `migrate.go` | Connection, error values (`ErrInvalid`, `ErrNotFound`, `ErrConflict`, `ErrRetry`), migration runner |
| `projects.go`, `issues.go`, `meta.go`, `search.go` | Tracker (`wb_projects`, `wb_issues`, labels, milestones, components) |
| `store/github.go` | GitHub connection and issue link rows: create, get, delete repo, `SetGithubRepoError`, link by issue or number |
| `store/time.go` | Time reports and estimates: list per issue, add, patch, delete, `ListProjectTime` (date range, capped rows, `truncated`) |
| `store/qa_cases.go` | Test suites and cases: list per project (capped cases, `truncated`), create, rename or patch, delete |
| `store/qa_runs.go` | Test runs and results: a run is a snapshot of the selected suites' cases (all suites if none given), list, get, delete; a result links one issue by number in the same project (0 unlinks) |
| `store/doc_control.go` | Controlled documents: a release is a frozen copy of a doc; submit, list, get, readers, sign (approve, reject, read) and close (withdraw, retire); every write locks the doc row first |
| `store/card_types.go` | Card types: fields (seven kinds) and stages stored as JSONB, server-assigned ids, versioned full replace; a field is hidden rather than removed, and a used option, stage or type cannot be removed |
| `store/cards.go` | Cards: values keyed by field id and checked by kind, hidden values kept but not returned, `StageEntry` for notices; lock order is type row, then card row; delete clears its inbox items |
| `store/surveys.go` | Surveys: questions stored as JSONB with server-assigned ids, at most 100 per team; close and delete (delete also clears its inbox items) |
| `store/issue_comments.go` | Issue comments (newest 200) and their inbox notices (`AddCommentNotices`); edit updates and delete removes the notices |
| `store/issue_files.go` | Files attached to an issue, at most 50; soft delete |
| `store/issue_blocks.go` | Blocked-by links: same team only, no loops, at most 20 blockers |
| `store/issue_templates.go` | Issue templates, at most 50 per project; reads return only labels that still exist |
| `store/tracker_views.go` | Saved views (filter text, layout, shared flag), at most 50 per person per project |
| `store/issue_bulk.go` | `BulkPatchIssues`: up to 100 issues of one project in one transaction, rows locked in id order; returns each issue before and after |
| `store/sprints.go` | Sprint settings and sprints: enable, change length, disable, rollover (moves unfinished issues to the next sprint), due projects; two sprints stay open while on |
| `store/survey_answers.go` | Survey answers and results: one answer per person, no user id kept on anonymous answers, anonymous results hidden while open or with fewer than 3 answers |
| `refs.go` | `wb_refs` (post, issue and doc sources → issues), `ParseIssueKeys`, backlinks |
| `inbox.go` | `wb_inbox` (mention, reply, issue, doc, event, card and survey items; `AddCardItems` adds card items, `AddSurveyItems` adds one survey's items unless it was deleted, `ListInbox` joins the current survey title, `ListInbox` joins the current card title; `AddEventItems` keeps the activity kind in `snippet`, `ListInbox` joins the event title and start); `AddActivities` writes several activity rows and their items, with a snippet per user, in one transaction |
| `rrule.go` | RRULE subset (`ParseRRule`, `SeriesEnd`, `Expand`, `ValidEventTZ`), wall-clock stepping in the event zone |
| `calendars.go`, `events.go` | `wb_calendars` (team and personal), `wb_events` and participants; range listing expands series, earliest `limit` occurrences win |
| `docs.go` | `wb_teamspaces`, `wb_docs`, `wb_doc_versions`, `wb_doc_links`; tree, versioning, snapshots; `DeleteDoc` refuses a subtree with a release in review or effective |
| `drive.go` | Drive folders: `ListDrive`, `ValidDriveName`, folder depth 10, move cycle check, same-team folder lock |
| `drive_files.go` | Drive files and soft delete |
| `migrations/000006_drive.up.sql` | `wb_drive_folders`, `wb_drive_files` |
| `migrations/000007_contacts_hr.up.sql` | `wb_departments`, `wb_hr_profiles`, `wb_contacts`, `wb_time_off` |
| `migrations/000008_crm.up.sql` | `wb_funnels`, `wb_funnel_stages`, `wb_leads` |
| `migrations/000009_recruiting.up.sql` | `wb_vacancies`, `wb_vacancy_stages`, `wb_applications` (unique per vacancy and candidate) |
| `migrations/000010_inventory.up.sql` | `wb_product_categories`, `wb_products`, `wb_product_variants` (SKU unique per team when non-empty) |
| `migrations/000011_rooms.up.sql` | `wb_rooms`: one row per office room (team, channel, x/y/w/h on the map) |
| `migrations/000012_github.up.sql` | `wb_github_repos` (one per project: repo, sealed token and secret, hook id, `last_error`), `wb_github_issue_links` (issue to GitHub number, unique per project and number) |
| `migrations/000013_time.up.sql` | `wb_time_reports` (issue, user, work date, minutes, note, `created_by`) and `wb_issues.estimate_minutes` |
| `migrations/000014_qa.up.sql` | `wb_test_suites`, `wb_test_cases`, `wb_test_runs`, `wb_test_results` (copy of suite name, title and steps; `case_id` and `issue_id` set null on delete) |
| `migrations/000015_doc_control.up.sql` | `wb_doc_releases` (one in review and one effective per doc), `wb_doc_signoffs` (approver and reader rows) |
| `migrations/000016_cards.up.sql` | `wb_card_types`, `wb_cards`, and the `card` kind and `card_id` column on `wb_inbox` |
| `migrations/000017_surveys.up.sql` | `wb_surveys`, `wb_survey_voters`, `wb_survey_answers`, and the `survey` kind and `survey_id` column on `wb_inbox` |
| `migrations/000018_issue_talk.up.sql` | `wb_issues.due_date`, `wb_issue_comments`, `wb_issue_files`, `wb_issue_blocks`, the `comment` activity kind and `comment_id` on `wb_inbox` |
| `migrations/000019_tracker_views.up.sql` | `wb_issue_templates` and `wb_tracker_views` |
| `migrations/000020_sprints.up.sql` | `wb_sprint_settings`, `wb_sprints` and `wb_issues.sprint_id` |
| `departments.go` | Department tree store: unique names, parent cycle and depth guard, head user; delete clears `wb_vacancies.department_id` |
| `hr_profiles.go` | HR fields per user and team (not identity); full-replace put |
| `contacts.go` | External people and organizations: kind fixed at create, email lowercased, person-to-organization link locked in tx, org delete unlinks people and clears `wb_leads.customer_id`, person delete removes its `wb_applications` |
| `time_off.go` | Date-only time-off entries: range list, at most 366 days, overlaps allowed |
| `funnels.go` | Funnels with ordered stages: `PutFunnel` replaces the stage list in one tx, a stage or funnel that has leads cannot be removed (409), unique name per team |
| `leads.go` | Leads: funnel fixed at create, stage must belong to the funnel, customer empty or an organization of the team, refs share-locked in tx |
| `vacancies.go` | Vacancies with per-vacancy ordered stages: `PutVacancy` replaces the stage list in one tx, a stage that has applications cannot be removed and a vacancy that has applications cannot be deleted (409); department empty or of the team |
| `applications.go` | Applications (candidate in a vacancy): vacancy and candidate fixed at create, candidate must be a person contact, stage must belong to the vacancy, one per vacancy and candidate (409), refs share-locked in tx; patch changes stage or status |
| `product_categories.go` | Product categories: names unique per team (case-insensitive), rename, delete blocked while products exist (409) |
| `products.go` | Products with ordered variants: `PutProduct` replaces the variant list in one tx, category must be of the team, SKU optional and unique per team (409) |
| `rooms.go` | Office rooms: geometry validation, one room per channel, create, move, delete |
| `doc_text.go` | ProseMirror validation and text extraction (`ExtractDoc`: text, ref_text, linked doc ids) |
| `doc_comments.go`, `doc_search.go` | Comments, stars, doc backlinks; doc search |

Migrations are append-only: never edit a committed `00000N` file; add the next number.

## Webapp (`webapp/workbench/src`)

`index.tsx` registers thirteen products (Tracker `/tracker`, Documents `/docs`, Drive `/drive`, Calendar `/calendar`, Planner `/planner`, Inbox `/inbox`, Contacts `/contacts`, CRM `/crm`, Recruiting `/recruiting`, Inventory `/inventory`, Office `/office`, Cards `/cards`, Surveys `/surveys`), the "Record your screen" channel header button with `RecorderPanel` (only where the browser can record) and
the websocket handlers, and reloads stores on reconnect.

| File | Role |
|---|---|
| `client.ts` | REST client (`request`, `query`, `pathSeg`) |
| `types.ts` | Shared types |
| `store.ts`, `filters.ts` | Tracker state and websocket handlers; URL-backed filters |
| `sprints.ts` | Current, next and closed sprints, their names and dates; turns the `current` and `next` filter words into a sprint id. `startSprintRead` in `store.ts` guards the project's sprints against stale reads; `sprints_changed` rereads the project and its issues |
| `docs_store.ts` | Documents state: teamspaces, doc metas, stars, comments; team-epoch guards, tombstones, recent docs |
| `inbox_store.ts` | Inbox state |
| `calendar_store.ts` | Calendar state: calendars, events and occurrences of the loaded range, hidden set (localStorage); team-epoch guards, tombstones, optimistic event patch, websocket handlers |
| `drive_store.ts` | Drive state: current folder, listing, sequential uploads, stale-response guard; Drive types and calls live in `types.ts` and `client.ts` |
| `people_store.ts` | People state: team users, HR profiles, departments, `canAdmin`; stale-response guard, mutate-then-reload |
| `contacts_store.ts` | External contacts state with the same load and mutate pattern |
| `crm_store.ts` | Funnels and leads state: stale-team guard, optimistic `moveLead` with rollback; pure `leadColumns`, `leadsForCustomer` |
| `recruiting_store.ts` | Vacancies and applications state: stale-team guard, optimistic `moveApplication` with rollback; pure `applicationColumns`, `applicationsForCandidate` |
| `inventory_store.ts` | Categories and products state: stale-team guard, mutations reload both lists; pure `productsInCategory` |
| `rooms_store.ts` | Office rooms state: stale-team guard, reloads on the `rooms_changed` websocket event |
| `calls_presence.ts` | Room occupants read from the Calls plugin, and Join through `postMessage` |
| `time_off_store.ts` | Time-off state for the loaded month range; `monthRange`, `inclusiveDays` |
| `time_units.ts` | Time helpers: `hoursToMinutes`, `formatMinutes`, `todayLocal` |
| `calendar_layout.ts`, `tz.ts` | Pure layout (week days, month grid, day segments, overlap columns, snap, month chips) and zone math on native `Intl` |
| `event_form.ts` | Event dialog model: RRULE build/parse (ADR-038 subset), form state, validation, edit diff |
| `components/tracker_main.tsx` + `issue_*`, `meta_*`, `project_nav`, `filter_bar` | Tracker UI (list, board, table, Time and Tests views; Tests is the 5th Tracker view, not a product) |
| `components/docs_main.tsx`, `docs_nav.tsx` | Documents product: navigator tree, search, starred, recent, restore; `docs_main` shows the release bar above the editor |
| `components/doc_editor.tsx`, `doc_link_picker.tsx` | TipTap editor, autosave on per-doc sessions, conflict banner, link picker |
| `components/doc_control.tsx` | Release bar of a doc: status, details, approve, reject, confirm reading, withdraw, retire, reading confirmations |
| `components/doc_release_form.tsx` | Submit for approval: change note and approver picker |
| `components/doc_aside.tsx` | Comments, History and Links tabs |
| `components/inbox_main.tsx`, `backlinks.tsx` | Inbox and "Mentioned in" lists |
| `components/telegram_dialog.tsx` | Inbox Telegram dialog: connect, status, disconnect (`client.ts` has the matching telegram calls) |
| `components/github_dialog.tsx` | Tracker GitHub button and dialog (per project): admin connect form with repo and token, status link, error hints, disconnect (`client.ts` has the matching github calls) |
| `components/sprint_dialog.tsx` | Tracker "Sprints" button and dialog (per project): sprint list; a team admin turns sprints on or off and changes the length |
| `components/issue_time.tsx` | Issue panel Time section: estimate, reported, remaining, add/edit/delete entries; admin can log for others |
| `components/time_report.tsx` | Tracker "Time" view: per-project time report by date range and user |
| `components/qa_view.tsx` | Tracker "Tests" view (`tests` in `tracker_main.tsx`): Cases/Runs toggle |
| `components/qa_cases.tsx` | Test suites and their cases (title and steps) |
| `components/qa_runs.tsx` | Test runs and results: link an issue by number, or Create issue (existing `createIssue` route, then patches the result) |
| `components/calendar_main.tsx` | Calendar product: toolbar, calendar list, day/week/month, `?event=&at=` deep link, event create/edit/delete wiring |
| `components/drive_main.tsx`, `drive_move_dialog.tsx` | Drive product: breadcrumb, folder/file table, upload and drop, rename, inline delete confirm; move dialog |
| `components/contacts_main.tsx` | Contacts product (`/contacts`): People, Contacts, Departments, Org chart and Time off tabs; loads people data |
| `components/hr_form_dialog.tsx` | Shared `FormDialog` and `ErrorBanner` for the HR and contacts tabs; optional `extraActions` prop for a dialog-footer button |
| `components/people_tab.tsx`, `departments_tab.tsx` | People table with profile edit (self basics, admin rest); department tree CRUD for admins |
| `components/external_contacts_tab.tsx` | External contacts: kind filter, search, create, edit, inline delete confirm |
| `components/org_chart.tsx` | Nested department cards with head and members |
| `components/time_off_tab.tsx` | Month list of time off, add, owner-or-admin edit and delete |
| `components/crm_main.tsx` | CRM product (`/crm`): Leads, Customers and Funnels tabs; loads CRM and contacts data |
| `components/leads_board.tsx` | Leads board: funnel and status filter, stage columns, drag or dialog Stage select to move, lead dialog with inline delete confirm |
| `components/funnels_tab.tsx` | Funnel CRUD: ordered stage list editor (add, rename, reorder, remove); delete blocked while leads exist |
| `components/customers_tab.tsx` | Customers (organization contacts) with their leads; search by name or email; "New customer" creates an organization contact through the shared form dialog |
| `components/recruiting_main.tsx` | Recruiting product (`/recruiting`): Pipeline, Vacancies and Candidates tabs; loads recruiting, contacts and people data |
| `components/pipeline_board.tsx` | Pipeline board: vacancy and status filter, stage columns, drag to move, application dialog (stage, status) with inline delete confirm |
| `components/vacancies_tab.tsx` | Vacancy CRUD: title, department, hiring manager, open or closed, ordered stage list editor; delete blocked while applications exist |
| `components/candidates_tab.tsx` | Candidates (person contacts) with their applications; search by name or email; "New candidate" creates a person contact through the shared form dialog |
| `components/inventory_main.tsx` | Inventory product (`/inventory`): Products and Categories tabs; loads inventory data on team change |
| `components/products_tab.tsx` | Product CRUD: category filter, table (variants count, SKUs), dialog with ordered variant rows (name, SKU); inline delete confirm; New disabled until a category exists |
| `components/categories_tab.tsx` | Category list with product count: create and rename through the shared form dialog, inline delete confirm, 409 (category has products) in the error banner |
| `components/room_map.tsx` | Office map: draggable and resizable room tiles with occupants and a Join button |
| `components/office_main.tsx` | Office product (`/office`): room map, new-room form; loads rooms on team change |
| `components/cards_main.tsx` | Cards product (`/cards`): card type picker, table and board (types with stages), card dialog; opens `?card=ID` |
| `components/card_type_form.tsx` | New and edit card type: name, fields with options, hide and show, stages |
| `components/card_table.tsx`, `card_board.tsx` | Cards of one type: table with text filter and column sort; board with drag between stages |
| `components/card_fields.ts` | Pure helpers: form fields, display text, changed values and sort order per field kind |
| `components/card_link.ts` | `useCardLink(teamId, param = 'card')`: the open item in that query parameter (`?card=`, `?survey=`) |
| `recorder.ts` | The tab's one screen recording (ready, recording, review, sending): captures screen and optional microphone, stops at 95% of the file limit (at most 100 MB), uploads and posts it |
| `components/recorder_panel.tsx` | Floating panel in Channels for that recording: target channel, microphone, timer, Stop, preview, Send, Save, Discard |
| `components/surveys_main.tsx` | Surveys product (`/surveys`): the team's surveys (Open or Closed, answer count, Answered) and the one in `?survey=ID`: answer it; results for the author; share (author, while open), close and delete (author or team admin) |
| `components/survey_form.tsx` | New survey: title, questions and options, named or anonymous, publish |
| `components/survey_answer.tsx`, `survey_results.tsx` | Answer a survey; results per option (count, percentage, bar) and texts |
| `components/survey_share.tsx` | Share dialog, after publishing and from Share: posts the title (as a code span) and link to one of the user's public or private channels of the team, or Skip |
| `issue_events.ts` | `issue_detail_changed` handler, listener list and the `useIssueDetail` load hook for the issue panel sections; reloads after a reconnect |
| `components/issue_comments.tsx`, `issue_files.tsx`, `issue_blocks.tsx` | Issue panel sections: comments, attached files, blocked-by and blocking links |
| `components/assignee_picker.tsx` | A select of the team's people for the issue assignee (renders nothing until they load) |
| `due_date.ts` | Due dates (calendar days without a time zone): `isOverdue` in the viewer's zone, `formatDueDate` |
| `components/templates_dialog.tsx`, `template_select.tsx` | "Templates" button and dialog; the template list of the "New issue" row |
| `components/saved_views.tsx` | Save the current filters and layout under a name, apply or delete a saved view |
| `components/bulk_bar.tsx` | Bulk edit bar for the selected issues ("Select all shown" takes at most 100) |
| `components/planner_main.tsx` | Planner product: assigned-issue backlog, one-day time grid, drop or "Schedule" an issue as a 30-minute private block |
| `components/time_grid.tsx`, `month_grid.tsx`, `event_dialog.tsx` | Day/week time grid (pointer create, move, resize), month grid, event dialog |

## Recipes

- **New table:** add `store/migrations/00000N_name.up.sql` (digits-only version, no BEGIN/COMMIT),
  then bump the migration-list pins in `store/meta_test.go` and `meta_edge_test.go`.
- **New route:** add a `route()` entry in `api.go`, do access checks in the handler, map store errors
  with `writeStoreError`, publish an event only when the store reports a change.
- **New product:** register it in `index.tsx`. Tests that count `registerProduct` calls must be updated.

## Commands

- Go: `cd workbench/server && GOFLAGS=-p=1 go vet ./... && go test . -count=1 && go test ./store/ -count=1 -p=1`
  (store tests need the local `workbench_test` DB). `-race` runs only in CI.
- Webapp: `cd webapp/workbench && npx jest && npx tsc --noEmit && npx webpack --mode production`, then
  `npm run check -w workbench` from `webapp/`. Workbench sources must use LF line endings.

- Loading states use `components/loading.tsx`: the host's `window.Components.PigeonLoader` when present (one `role=status` named "Loading…"), plain text otherwise.

See also: [design system](../design-system.md) (tokens, themes, fonts, icons).
