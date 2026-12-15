# Phase 3 plan: Huly-style Sticky Pigeon

ADR-016 (user decision): restyle Sticky Pigeon to Huly's look and re-implement all Huly feature areas in this codebase. No Huly code is copied (Huly is EPL-2.0); it is a reference for behaviour and look only. Plan by lean-planner, 2026-12-15.

## 0. Findings that shape the plan
- **The left app-bar already exists.** `webapp/channels/src/components/product_rail/product_rail.tsx` is a vertical rail that sits between the team sidebar and the LHS.
  - Every product registered with `registerProduct` (`plugins/registry.ts:1403`) becomes a rail item that swaps the LHS and the center.
  - The rail is gated by feature flag `ProductRail`, default false (`server/public/model/feature_flags.go:283`; selector `isProductRailEnabled`).
  - The shell grid is in `sass/base/_structure.scss:113-127`.
- **Upstream moved its products out of core.** `plugins/products.ts` is empty; Boards and Playbooks are plugins that call `registerProduct`.
- **The plugin API covers our needs:**
  - Direct SQL: `pluginapi.StoreService.GetMasterDB()`.
  - Websocket: `PublishWebSocketEvent`.
  - Permissions: `HasPermissionToChannel/Team`.
  - Files: `UploadFile` (needs a channel).
  - HTTP hijack.
  - Plugin Go tests use `public/plugin/plugintest`, so they run natively on Windows.
- **TipTap 3 is already a webapp dependency.** Plugins reach the editor through `plugins/published_editor.ts`.
- **Prepackaged plugins** (downloaded at package time) and their licences:
  - calls, rtcd, boards: AGPL-3.0 source; compiled builds are MIT.
  - github, playbooks, agents, mscalendar, google-calendar: Apache-2.0.

## 1. Architecture: hybrid with one in-repo "workbench" plugin (ADR-017)
- **Core changes cover the shell only:** themes, rail on by default, Huly layout and density, user menu on the rail. About 10 core files.
- **All feature areas live in one plugin, `com.stickypigeon.workbench`:**
  - Go server in `workbench/server`. It has its own `go.mod` with a replace to `../../server/public`.
  - Webapp as npm workspace `webapp/workbench`. It uses hoisted `node_modules`, so it needs no new install.
  - Each area calls `registerProduct` once, so it gets a rail item.
  - REST under `/plugins/com.stickypigeon.workbench/api/v1/...`.
  - Websocket events named `custom_com.stickypigeon.workbench_<event>`.
  - Data in Postgres `wb_*` tables via `GetMasterDB`, with an embedded migration runner guarded by `pg_advisory_xact_lock` (ADR-020).
- **Why not core changes:** core needs store layers, mocks and morph migrations. Its tests run only in fork-verify CI, and a huge core diff makes hand-porting upstream fixes expensive.
- **Why one plugin:** one binary, one build, one migration chain and one CI job, which suits this machine. Cross-area joins are also needed: backlinks, inbox, CRM↔Contacts↔Recruiting, Planner↔Tracker.
- **Trade-offs:**
  - No new core permissions. Access is the team membership check (ADR-021).
  - Search is plugin SQL.
  - `registerProduct` is marked internal; that is fine because we own the fork.
- **Reuse (ADR-023):**
  - Calls for video.
  - Agents for the AI assistant.
  - mattermost-plugin-github for notifications. Tracker's two-way sync is our own code; borrowed Apache code needs a NOTICE.
  - google-calendar as the reference for calendar sync.
  - Boards is not reused: its card model does not fit, and its webapp build is heavy.
- **Verification (ADR-024):** `.github/workflows/workbench-verify.yml` runs Go with a Postgres service, plus jest for the workspace.

## 2. Theme mapping (H0.1). Keys stay `sticky_pigeon_light` / `sticky_pigeon_dark`
| Theme key | Sticky Pigeon Dark | Sticky Pigeon Light |
|---|---|---|
| sidebarTeamBarBg (app-bar) | `#0E0F10` | `#D9D9DD` |
| sidebarBg, sidebarHeaderBg (navpanel) | `#0E0F10` | `#FBFBFC` |
| sidebarText | `#8a8f98` | `#3c4149` |
| sidebarUnreadText, sidebarTextActiveColor, sidebarHeaderTextColor | `#FFFFFF`* | `#000000`* |
| sidebarTextHoverBg | `#22262B` | `#e0e0e0` |
| sidebarTextActiveBorder, mentionBg, mentionBj, newMessageSeparator | `#5e6ad2` | `#6e79d6` |
| centerChannelBg | `#161719` | `#FFFFFF` |
| centerChannelColor | `#8a8f98` (Huly grey, user choice) | `#3c4149` |
| buttonBg / buttonColor | `#205DC2` / `#FFFFFF` | same |
| linkColor, mentionHighlightLink | `#377AE6` | `#377AE6` |
| onlineIndicator | `#05A05C` | `#05A05C` |
| dndIndicator, errorTextColor | `#CB4B42` | `#CB4B42` |
| awayIndicator, mentionHighlightBg, codeTheme | keep current | keep current |

\* Not in Huly's palette (emphasis text in the sidebar only). centerChannelColor uses Huly's grey exactly (user choice, ADR-019). Fonts stay DM Sans/Space Mono. Calls/Agents are forked and rebranded (ADR-020).

## 3. Roadmap
| Wave | Area | Size | Depends on | MVP | Later |
|---|---|---|---|---|---|
| H0 | Restyle | L | — | palettes, rail on, Huly app-bar look, full-height rail, panel layout, user menu on rail | typography, login/admin pages |
| H1 | Foundation | L | — | plugin scaffold, bundle/deploy, CI, migration runner, API base | — |
| H2 | Tracker MVP | XL | H1 | projects, issues `KEY-n`, sub-issues, 5 status categories, priority, assignee, list + board, issue aside, live updates | — |
| H3 | Inbox + MetaBrain | L/XL | H2 | `wb_refs`, mention parser, backlinks, `wb_activity`, Inbox merging core mentions/threads | saved filters, snooze |
| H4 | Tracker v2 | L | H2, H3 | labels, milestones/sprints, components, table view, filters, search | saved views, estimates |
| H5 | Documents | XL | H3 | teamspace doc tree, TipTap editor, comments, version snapshots | live co-editing (Yjs) |
| H6 | Calendar + Planner | L/XL | H2 | events, day/week/month views, time-blocking from issues | Google Calendar sync |
| H7 | Drive | L | H1 | folders + files (spike: channel-less upload) | previews, sharing |
| H8 | Contacts + HR | L | H1 | people directory, external contacts, departments, org chart, vacations | approvals |
| H9 | CRM/Leads | L | H8 | customers, funnels, leads board | Gmail threads |
| H10 | Recruiting | M/L | H8, H9 | vacancies, candidates, pipeline | interviews |
| H11 | Inventory | M | H1 | categories, products, variants | stock |
| H12 | Virtual office / video | M | H0 | Calls enabled, rooms = persistent channels + room map | recordings |
| H13 | Integrations | XL | H4, H9 | GitHub two-way issue sync, Telegram notifications | Gmail |
| H14 | AI assistant | S/M | H0 | Agents plugin, provider-agnostic | workbench tools |
| H15 | Time reports | M | H2, H4 | goal: track estimates vs time spent; entities: estimate, time report; issue estimate field, log time on issue, per-user and per-project report | decided at wave planning |
| H16 | Test management | L | H2, H4 | goal: manage QA in the tracker; entities: test suite, test case, test run, result; results link to issues | decided at wave planning |
| H17 | Controlled documents / QMS | L/XL | H5 | goal: regulated docs with approval; entities: controlled document, effective version, sign-off, training record; approval workflow, effective versions | decided at wave planning |
| H18 | Custom cards + processes | XL | H1, H5 | goal: user-defined records and automation; entities: card type, card, process, step; define type and fields, simple workflow automation | decided at wave planning |
| H19 | Surveys/polls + recorder | M | H0, H12 | goal: collect feedback and capture screens; entities: survey, question, response; build and answer survey, results view; screen/video recorder rides on H12 video office | decided at wave planning |

## 4. Detailed sub-tasks (H0, H1, start of H2)
Lanes: A core/shell, B plugin API, C store/webapp/build.

Where tests run:
- local-jest: `cd webapp/channels && nice -n 19 npx jest <paths>` + tsc6.
- local-go: native `go test`.
- local-pg: Go test against local Postgres DB `workbench_test`.
- CI-fv: fork-verify.
- CI-wb: workbench-verify.
- CI-web: upstream Web App CI.

### H0 restyle
**H0.1 Huly palettes**: S · A
- Files: `mattermost-redux/src/constants/preferences.ts:96-153`, `utils/theme_rebrand.test.ts`.
- AC: presets equal §2; keys and types unchanged; still exactly 2 themes.
- Verify: jest theme_rebrand, theme_utils, user_settings_theme, theme_provider; tsc6.

**H0.2 ProductRail on by default**: S · A
- Files: `server/public/model/feature_flags.go:283`, `feature_flags_test.go`, and `e2e-tests/playwright/lib/src/server/default_feature_flags.ts` (generated by `make default-feature-flags`).
- Verify: `go test ./model -run FeatureFlag` (public module), then CI-fv.

**H0.3 Rail as Huly app-bar**: M · A
- Files: `product_rail.scss`, `product_rail.tsx:799-852`, test.
- AC:
  - 56px icon-only rail with 40×40 targets.
  - Tooltip labels, kept as aria-label.
  - Active item primary-tinted.
  - Badges and drag reorder unchanged.

**H0.4 Full-height app-bar shell**: M · A
- Files: `_structure.scss:119-127`, `global_header.scss`, `left_controls.tsx` (hide SwitchProductMenu when the rail is shown), test, `docs/codebase-map/webapp.md`.
- AC:
  - Team sidebar and rail run full height.
  - Header spans main + app-sidebar only.
  - Switcher hidden only when the rail shows.
  - Admin console grid unchanged.

**H0.5 Panel layout and density**: M · A
- Files: `_structure.scss`, `_sidebar-left.scss`, `_headers.scss`, `global_header.scss`.
- AC:
  - Back background.
  - 8px-radius panels with 4px gaps and 1px dividers.
  - 28px sidebar items, 13px text.
  - Mobile unchanged.

**H0.6 User menu at the bottom of the rail**: M · A
- Files: `right_controls.tsx:71`, `product_rail.tsx`, tests.
- AC: exactly one user menu in both modes; status menu works; focus order rail → menu.

### H1 foundation
**H1.1 Server scaffold**: M · B
- Files: `workbench/plugin.json`, `workbench/server/{go.mod,go.sum,main.go,plugin.go,plugin_test.go}`.
- AC: ping 401 without user, 200 with user; 404 for unknown routes.
- Verify: `cd workbench/server && go mod tidy && go vet ./... && go test ./...`. Tidy runs only in the workbench module.

**H1.2a Webapp workspace**: M · C
- Files: `webapp/package.json` (workspaces), lockfile, `webapp/workbench/{package.json,webpack.config.js,tsconfig.json}`.
- AC: no new external packages; dev build emits `dist/main.js`; shared deps are externals.

**H1.2b Webapp entry**: S · C
- Files: `webapp/workbench/src/{index.tsx,manifest.ts,index.test.tsx}`.
- AC: registers the "Tracker" product exactly once.

**H1.3 Bundle + local deploy**: M · C
- Files: `workbench/{build.sh,deploy.sh,README.md}`, `.gitignore`.
- AC: the tarball has plugin.json, the linux and windows binaries, and main.js; the rail shows "Tracker" on the local preview.

**H1.4 CI workflow**: S · A
- Files: `.github/workflows/workbench-verify.yml`, pinned actions.
- AC: both jobs are green on `ci/h1-4`, and a deliberate failing test turns them red.

**H1.5 Migration runner + store base**: M · B
- Files: `workbench/server/store/{store.go,migrate.go,migrate_test.go,testhelper_test.go}`.
- AC: ordered; idempotent; rollback on failure; concurrent-safe; empty dir OK; wired into OnActivate.

**H1.6 API base**: M · B
- Files: `workbench/server/{api.go,permissions.go,websocket.go,plugin.go,api_test.go}`.
- AC: 401/403; JSON errors without internal paths; `publishToTeam` sets the TeamId.

### H2 Tracker (server start)
**H2.1 Schema + project store**: M · C
- Tables: `wb_projects`, `wb_statuses`, `wb_issues`.
- AC: identifier `^[A-Z]{2,5}$` and unique per team; default statuses created atomically; soft delete.

**H2.2 Issue store**: L · C
- AC: gap-free numbers under concurrency; parent in the same project with no cycles; status in the project; priority 0–4; title required.

**H2.3 Project REST**: M · B
- AC: 403 for non-members; 400 for invalid input; publishes `project_created`.

**H2.4 Issue REST + live events**: L · B
- AC: access via the project's team; PATCH accepts known fields only; issue created/updated/deleted events; cross-project parent returns 400.

**Next:** H2.5 webapp client + reducer · H2.6 navigator + project create · H2.7 list view · H2.8 issue create + detail aside · H2.9 board view · H2.10 live updates.

**Balance (3 devs):**
- A: H0.1→H0.6, then H1.4.
- B: H1.1, H1.5, H1.6, H2.3, H2.4.
- C: H1.2a, H1.2b, H1.3, H2.1, H2.2.

Shared files stay in one lane. Only one heavy job runs at a time. Never run the channels production webpack build locally.

## 5. Risks
- **Scope:** months of work. Every area ships as an MVP first.
- **Machine:** about 4.3 GB free disk. No Yjs server or GitHub tunnel locally.
- **Upstream:** ProductRail is an experimental upstream flag.
- **Plugin API limits:** no custom permissions; uploads need a channel (Drive spike); search is SQL; Inbox merges client-side.
- **Licences:**
  - No Huly code.
  - Calls source is AGPL; the compiled build is MIT but may gate group calls when unlicensed (H12 spike).
  - Borrowed Apache code needs a NOTICE.

## 6. Wave H3: Inbox + MetaBrain (ADR-021..023)
- **Migration `000002_inbox.up.sql`** (new file; never edit 000001). Tables:
  - `wb_refs (issue_id, source_kind post|issue, source_id, team_id, channel_id, create_at)`, PK (issue_id, source_kind, source_id).
  - `wb_activity (id, issue_id, team_id, actor_id, kind created|updated|deleted, changes JSONB, create_at)`.
  - `wb_inbox (id, user_id, kind mention|reply|issue, team_id, channel_id, post_id, root_id, activity_id, actor_id, snippet ≤300, create_at, read_at)`. Unique (user_id, post_id) where post_id <> ''; a mention beats a reply.
- **API:**
  - `GET /inbox?page&per_page` returns `{items, unread_count}`, permission-filtered on read.
  - `POST /inbox/read {ids≤200}` and `POST /inbox/read_all`.
  - `GET /issues/{id}/backlinks`, capped at 50.
  - Websocket event `inbox_item` goes to the recipient only (`publishToUser`).
- **Webapp:**
  - Second product `/inbox`.
  - Clicking an item marks it read and navigates: post permalink, or tracker `?issue=KEY`.
  - `registerMessageWillFormatHook` linkify.
  - Aside "Mentioned in" section.
  - Reconnect resync (H2.10).
- **Lane B (server):**
  - H3.1: migration + refs store (`refs.go`, `ParseIssueKeys`, `ResolveIssueKeys`, `ReplaceRefs`, `ListBacklinks`).
  - H3.2: inbox and activity store (`inbox.go`).
  - H3.3: post hooks (`hooks.go`) + `publishToUser` + plugin wiring.
  - H3.4: `api_inbox.go` (inbox, read, read_all, backlinks).
  - H3.5: activity and description refs in `api_issues.go`.
- **Lane C (webapp):**
  - H2.10: reconnect resync (`store.ts`, `index.tsx`).
  - H3.6: client and types.
  - H3.9: tracker `?issue=KEY` deep link.
  - H3.10: `linkify.ts` + format hook.
  - H3.7: `inbox_store.ts` + websocket.
  - H3.8: `inbox_main.tsx` + product.
  - H3.11: aside backlinks.
- **Verify:**
  - Go: `cd workbench/server && GOFLAGS=-p=1 go vet ./... && go test ./... -count=1 -p=1`.
  - Web: `cd webapp/workbench && npx jest && npx tsc --noEmit && npm run check -w workbench` (from `webapp/`).

## 7. Wave H4: Tracker v2 (ADR-024..026)
- **Migration `000003_tracker_v2.up.sql`** (never edit 000001/000002):
  - `wb_labels (id, team_id, name ≤64, color #rrggbb, created_by, create_at, update_at)`, unique `(team_id, lower(name))`.
  - `wb_milestones (id, project_id FK, name ≤128, start_at, target_at, ...)`, CHECK start ≤ target when both set, unique `(project_id, lower(name))`.
  - `wb_components (id, project_id FK, name ≤64, ...)`, unique `(project_id, lower(name))`.
  - `wb_issue_labels (issue_id FK, label_id FK ON DELETE CASCADE, PK both)`, index on `label_id`.
  - `wb_issues` + `milestone_id`, `component_id` (VARCHAR(26) DEFAULT ''), partial indexes.
- **REST:** `GET|POST /teams/{team_id}/labels`, `PATCH|DELETE /labels/{id}`, `POST /projects/{id}/milestones`, `PATCH|DELETE /milestones/{id}`, `POST /projects/{id}/components`, `PATCH|DELETE /components/{id}`; `GET /projects/{id}` adds `milestones` and `components`; issue create/patch accept `milestone_id`, `component_id`, `label_ids`; `GET /teams/{team_id}/issues/search?q&page&per_page`.
- **Websocket:** `label_*`, `milestone_*`, `component_*` created/updated/deleted via `publishToTeam`.
- **Webapp:** types/client, store meta + 9 ws handlers + resync, `filters.ts` + filter bar (URL query), table view, aside pickers, meta manager from project nav, search box.
- **Lane B (server):** H4.1 migration + meta store · H4.2 issue fields/labels in store · H4.3 search store · H4.4 meta REST + events · H4.5 issue REST fields + search route.
- **Lane C (webapp):** H4.6 types + client · H4.7 store meta + ws · H4.8 filters · H4.9 table view · H4.12 search box · H4.10 aside pickers · H4.11 meta manager.
- **Risks:** issueCols change affects every issue read; filters only cover the loaded 200 issues per project; cascade clears send no issue_updated; cross-team/project ids must be rejected.


## 8. Wave H5: Documents MVP (ADR-027..034)
- **Migration `000004_documents.up.sql`:** `wb_teamspaces`, `wb_docs` (content JSONB, text, ref_text, is_template, sort_order, version, parent_id, delete_at), `wb_doc_versions`, `wb_doc_comments`, `wb_doc_links`, `wb_doc_stars`. Widen the `wb_refs.source_kind` and `wb_inbox.kind` CHECKs with `doc`, and add `wb_inbox.doc_id`. The migration-list pins in `meta_test.go` and `meta_edge_test.go` become `{1,2,3,4}`.
- **REST:**
  - `GET /teams/{team_id}/docs` (navigator: teamspaces, doc metas, starred)
  - teamspace POST/PATCH/DELETE
  - doc POST/GET/PATCH (with `base_version`)/DELETE (subtree)
  - versions list/get
  - comments list/create, and patch/delete by the author only
  - star POST/DELETE
  - doc backlinks
  - doc search
  - Doc bodies up to 1 MiB; other bodies keep 64 KB.
- **Websocket:** `teamspace_*`, `doc_*` (meta only, no content), `doc_comment_*`.
- **Webapp:**
  - A third product, `/docs`, between Tracker and Inbox.
  - The navigator: search, Starred, Recent, teamspace trees with drag-to-reparent.
  - A TipTap editor with toolbar, autosave and conflict banner, plus a link picker.
  - An aside with Comments, History and Links.
  - Doc items in the inbox and in issue backlinks.
- **Lane B (server):** H5.1 ProseMirror validation and text extraction · H5.2 migration plus teamspace/doc store · H5.3 comments, stars, doc backlinks and search store · H5.4 refs and inbox accept docs · H5.5 teamspace and doc REST plus events · H5.6 comment, star, version, backlink and search routes · H5.7 doc refs and mentions into refs and inbox.
- **Lane C (webapp):** H5.8 types and client · H5.13 doc items in the inbox and backlinks · H5.9 docs_store plus ws · H5.10 editor · H5.11 aside · H5.12 DocsMain, navigator and product.
- **H5b follow-ups:**
  - Yjs live co-editing and presence
  - private teamspaces
  - mention picker
  - version diff
  - inline comments
  - tables and images
  - Markdown import and export
  - sibling reorder and cross-teamspace moves
  - trash
  - follower notifications
  - issue chips in the editor
  - doc previews in chat
- **Risks:**
  - The bundle grows to about 450 KB.
  - Hoisted TipTap versions can drift.
  - "Keep mine" overwrites the other edit; snapshots allow recovery.
  - The navigator is capped at 5000 docs per team.
  - Search runs ILIKE with no index.
  - The CHECK constraint names are assumed Postgres auto-names.

## 9. Wave H6: Calendar + Planner (ADR-035..042)
- **Migration `000005_calendar.up.sql`** (never edit 000001-000004):
  - `wb_calendars (id, team_id, owner_id, name VARCHAR(64), color #rrggbb, created_by, create_at, update_at)`. `owner_id = ''` marks a team calendar; a user id marks that user's personal calendar. Unique `(team_id, owner_id) WHERE owner_id <> ''` and unique `(team_id, lower(name)) WHERE owner_id = ''`.
  - `wb_events (id, calendar_id FK ON DELETE CASCADE, team_id, title VARCHAR(256), description TEXT ≤4000 runes, location VARCHAR(256), start_at, end_at BIGINT, all_day, tz VARCHAR(64), rrule VARCHAR(256), exdates JSONB '[]', series_end_at BIGINT (0 = open), visibility team|private, issue_id, created_by, updated_by, create_at, update_at, CHECK end_at > start_at)`. Indexes on `(team_id, start_at)`, `(calendar_id)` and `(issue_id) WHERE issue_id <> ''`.
  - `wb_event_participants (event_id FK ON DELETE CASCADE, user_id, create_at, PK both)`, with an index on `user_id`.
  - `wb_inbox.kind` CHECK gains `event`; add `wb_inbox.event_id` (default `''`, partial index).
  - The migration pins in `meta_test.go` and `meta_edge_test.go` become `{1,2,3,4,5}`.
- **REST:**
  - `GET /teams/{t}/calendars`: team calendars plus the caller's personal one, created on first read.
  - `POST /teams/{t}/calendars`.
  - `PATCH|DELETE /calendars/{id}`: a personal calendar can be patched by its owner only and can't be deleted. Deleting a team calendar cascades.
  - `GET /teams/{t}/events?from&to`: range ≤ 50 days, returns `{events, occurrences, truncated}`. Recurrences are expanded on the server, visibility is filtered on read, max 2000 occurrences.
  - `POST /calendars/{id}/events`.
  - `GET|PATCH|DELETE /events/{id}`: `participant_ids` and `exdates` are full replaces; a no-op returns `changed=false`.
  - `GET /teams/{t}/issues/assigned`: the caller's open issues, max 200, with `key`.
- **Websocket:**
  - `calendar_created|updated|deleted`: team calendars go to the team, personal ones to the owner.
  - `calendar_event_created|updated|deleted`: sent to the event's audience (ADR-036). Private events are published per user, never to the whole team.
  - `inbox_item` kind `event` goes to newly added participants.
- **Webapp:**
  - `/calendar`: Day/Week/Month views, calendar toggles, event dialog, URL `?view&date&event`.
  - `/planner`: an assigned-issues sidebar plus a one-day grid. Drop an issue to create a block, or drag across empty time to create one.
  - The inbox shows `event` items.
  - Times use the user's Mattermost timezone. Drag and resize use Pointer Events with a 15-minute snap. A reconnect reloads the range.
- **Lane B (server):** H5f.1 inbox filter fix · H6.9 tz helpers (webapp, taken by B for balance) · H6.1 RRULE subset · H6.2 migration + calendars store · H6.3 events store · H6.4 inbox event items · H6.5 calendar/event REST + audience events · H6.6 participant invitations · H6.7 assigned-issues route.
- **Lane C (webapp):** H6.8 types + client · H6.11 calendar_store + ws · H6.10 layout · H6.12 time grid · H6.13 month grid · H6.14 event dialog · H6.17 inbox event items · H6.15 CalendarMain + /calendar · H6.16 Planner + /planner.
- **Commit rule:** a store change is committed together with the plugin code that uses it (this applies to H6.4 and H6.7). New store methods go behind new plugin interfaces with a 503 guard.
- **H6b backlog:**
  - per-occurrence overrides; RRULE BYMONTHDAY/BYSETPOS/YEARLY
  - a to-do backlog with done state, and "mark issue done" from a block
  - reminders, RSVP, free/busy
  - a cross-team "my week" view
  - ICS download and a token-secured feed
  - a week-start preference
  - dragging recurring occurrences
  - event comments and chat chips
  - **H13:** Google/Outlook sync (reference: the Apache-2.0 google-calendar and mscalendar plugins).
- **Risks:**
  - Private events leaking over websocket. A test asserts no `publishToTeam` call for them.
  - DST math. Tests use America/New_York and Australia/Lord_Howe.
  - `time/tzdata` adds about 450 KB.
  - Range queries scan the team's recurring series.
  - A team calendar delete is a hard cascade, so it needs a confirm.
  - The host's `useAutomaticTimezone` is a string.
  - jsdom has no `setPointerCapture`.
  - The rail grows to five workbench items.
