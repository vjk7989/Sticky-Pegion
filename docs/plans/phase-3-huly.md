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
