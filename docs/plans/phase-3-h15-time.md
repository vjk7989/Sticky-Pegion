# Phase 3 H15 — Time reports

Base: master b8cf9bd7, branch `ci/h15-time`. Server paths are relative to `workbench/server/`; web paths to `webapp/workbench/src/`. ADRs start at 166. Migration 000013. `plugin.json` is unchanged. There is no new product: the product count stays eleven.

## 0. Spike: Huly time tracking, and the smallest fit
From Huly's tracker model (not re-checked online).
- Estimate per issue (`estimation`, hours).
- Reported time = sum of the issue's time reports. Each report has an employee, a date, a value in hours and a description; the issue's time popup lists them with add, edit, delete.
- Remaining = max(0, estimate − reported). A parent shows sub-issue totals (`childInfo`).
- Per-user time otherwise lives in Huly's Planner / Team planner (scheduling).
- Smallest version for our Tracker: an estimate per issue; work-log entries (date, minutes, who, note); reported and remaining in the issue panel; one per-project report view (date range, totals per user and per issue, user filter).
- Out of scope: timer, roll-ups, CSV, websocket live updates, inbox or activity entries, AI tools, GitHub sync of time.

## 1. User decisions (answered 2026-12-21)
| # | Question | Answer |
|---|---|---|
| T1 | Where is time logged? | **A** Issue panel form only (date, hours, note). |
| T2 | Who logs and changes entries? | **B** Each member logs and edits their own; a team admin can edit or delete any entry **and can log time for another team member** (same rule as Time off, `api_time_off.go:93-102`). |
| T3 | Reports and export | **A** A fourth Tracker view "Time", per project: From/To (default this month), totals per user and per issue, user filter. No export. |
| T4 | Estimates | **A** One estimate per issue, decimal hours in the UI, integer minutes stored. Remaining = max(0, estimate − reported). No sub-issue roll-up. |

## 2. Findings
- `store.Issue` is at `store/issues.go:20-38`, `issueCols` at `:66`, `PatchIssue` at `:321`. Adding a field to `Issue` would trip the key list in `api_assigned_edge_test.go:146-148` and change the issue JSON used by search (`store/search.go`), the AI `get_issue` tool and GitHub sync. So the estimate is stored on `wb_issues` but read and written only through the time routes.
- `IssuePatch` has no `ProjectID`: issues never change project, so `project_id` can be copied into each time row. Issue delete is soft (`delete_at`).
- Access: `projectAccess` (`api_projects.go:141-162`) is the team-member check; `issueAccess` at `api_issues.go:166-185`; `isTeamAdmin` at `permissions.go:18-20`; owner-or-admin rule at `api_time_off.go:50`; admin-for-others rule and `requireTeamUser` at `api_time_off.go:93-102`.
- Dates: `parseISODate` at `store/time_off.go:51-57`; `to_char(date,'YYYY-MM-DD')` scanning at `store/time_off.go:14`; `monthRange` and `pad` at `time_off_store.ts:80-85`.
- Wiring: store fields after `plugin.go:101`, assigned after `:159`; routes after `api.go:167`; `with*` 503 pattern `api_issues.go:32-40`.
- Tracker view: `type View` at `tracker_main.tsx:82`, `VIEW_NAMES` at `:84`, `readView` (`:88-95`) accepts only board and table; render branches `:406-435`; `FilterBar` at `:384`; host profiles selector `:123`, `:311`.
- Issue panel: `issue_aside.tsx` mounts `<Backlinks>` at `:407`; the delete block starts at `:422`. `ErrorBanner` is `hr_form_dialog.tsx:42`.
- Migration pins at 12 (10 files): `calendars_edge_test.go:585,609`; `contacts_hr_migration_test.go:35,42`; `docs_edge_test.go:1142`; `funnels_edge_test.go:79,82`; `inventory_migration_test.go:21`; `meta_edge_test.go:836`; `meta_test.go:31,33`; `recruiting_migration_test.go:21`; `refs_edge_test.go:511,522`; `rooms_migration_test.go:21`. Not pins: `migrate_edge_test.go:440-467`.
- 5 `issue_aside*.test.tsx` and 2 `tracker_deeplink*` tests mock `../client` with `...jest.requireActual`: a new fetch in the panel runs for real there and fails, so it must fail quietly (H15.7).

## 3. Design
### 3.1 Migration `store/migrations/000013_time.up.sql`
```sql
ALTER TABLE wb_issues ADD COLUMN estimate_minutes INT NOT NULL DEFAULT 0 CHECK (estimate_minutes BETWEEN 0 AND 59940);
CREATE TABLE wb_time_reports (id VARCHAR(26) PRIMARY KEY, issue_id VARCHAR(26) NOT NULL REFERENCES wb_issues(id) ON DELETE CASCADE, project_id VARCHAR(26) NOT NULL REFERENCES wb_projects(id) ON DELETE CASCADE, user_id VARCHAR(26) NOT NULL, work_date DATE NOT NULL CHECK (work_date BETWEEN '2000-01-01' AND '2099-12-31'), minutes INT NOT NULL CHECK (minutes BETWEEN 1 AND 1440), note VARCHAR(500) NOT NULL DEFAULT '', created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE INDEX wb_time_reports_issue ON wb_time_reports (issue_id);
CREATE INDEX wb_time_reports_project_date ON wb_time_reports (project_id, work_date);
```
59,940 minutes = 999 hours. `created_by` records who logged it (differs from `user_id` when an admin logs for someone, T2=B).

### 3.2 Store `store/time.go`
Types:
- `TimeReport{ID, IssueID, ProjectID, UserID, WorkDate string; Minutes int; Note, CreatedBy string; CreateAt, UpdateAt int64}`, JSON `id, issue_id, project_id, user_id, work_date, minutes, note, created_by, create_at, update_at`.
- `IssueTime{EstimateMinutes, ReportedMinutes int; Reports []*TimeReport}`.
- `TimeReportPatch{WorkDate *string; Minutes *int; Note *string}`.
- `ProjectTimeRow{TimeReport; IssueNumber int64; IssueTitle string; IssueEstimateMinutes int}`, JSON `issue_number, issue_title, issue_estimate_minutes`.

Methods:
- `GetIssueTime(ctx, issueID)`: `ErrNotFound` when the issue is missing or deleted; `ReportedMinutes` = SUM over all entries; `Reports` = newest 500 by `work_date DESC, create_at DESC, id`.
- `SetIssueEstimate(ctx, issueID, minutes)`: `ErrInvalid` outside 0..59940; `ErrNotFound` when missing or deleted; does **not** change `update_at`.
- `CreateTimeReport(ctx, *TimeReport)`: validates date (`parseISODate`, years 2000-2099), minutes 1..1440, note trimmed ≤500 runes, `UserID` and `CreatedBy` non-empty; fills `ID` (`model.NewId`), `ProjectID` from the live issue, `CreateAt`, `UpdateAt`; one `INSERT … SELECT … FROM wb_issues WHERE id=$ AND delete_at=0`; no row → `ErrNotFound`.
- `GetTimeReport(ctx, id)`: `ErrNotFound` when missing.
- `PatchTimeReport(ctx, id, TimeReportPatch)`: same validation; empty patch returns the row unchanged; a real change bumps `update_at`; `ErrNotFound` when missing. `user_id` is not patchable.
- `DeleteTimeReport(ctx, id)`: `ErrNotFound` when missing.
- `ListProjectTime(ctx, projectID, from, to)` → `([]*ProjectTimeRow, truncated bool, error)`: both dates via `parseISODate`; from > to or span > 366 days → `ErrInvalid`; only entries of non-deleted issues; order `work_date, create_at, id`; `LIMIT 5001`, return 5000 and `truncated=true` when more.
- Errors follow `store/projects.go:115-121`.

### 3.3 API `api_time.go`
Interface `timeStore` (methods above), field `p.time`, wrapper `withTime` (503), wired `p.time = st` after `plugin.go:159`.

| Method, path | Auth | Success | Errors |
|---|---|---|---|
| GET `/issues/{issue_id}/time` | team member (`issueAccess`) | 200 `{estimate_minutes, reported_minutes, can_log_for_others, reports:[TimeReport & {can_edit}]}`; `can_edit` = owner or team admin; `can_log_for_others` = team admin; admin check runs once | as issueAccess; deleted issue 404 |
| PUT `/issues/{issue_id}/estimate`, strict body `{minutes}` | team member | 200 `{estimate_minutes}` | 400 invalid body or range |
| POST `/issues/{issue_id}/time`, strict body `{user_id?, work_date, minutes, note}` | team member. `user_id` empty → caller. `user_id` ≠ caller → caller must be team admin (else 403) and `requireTeamUser(teamID, user_id)` (as `api_time_off.go:93-102`). `created_by` = caller | 201 TimeReport & `{can_edit:true}` | 400 validation; 403 not admin for other user; 404 deleted issue; non-member target as requireTeamUser |
| PATCH `/time/{report_id}`, strict body `{work_date?, minutes?, note?}` | team member of the report's project, and owner (`user_id`) or team admin | 200 TimeReport & `{can_edit:true}` | 400 invalid id or body; 404 missing; 403 non-member, or not owner and not admin |
| DELETE `/time/{report_id}` | same as PATCH | 204 | same as PATCH |
| GET `/projects/{project_id}/time?from=&to=` | team member (`projectAccess`) | 200 `{reports: ProjectTimeRow[], truncated}` | 400 missing or bad dates, from > to, span > 366 days |

PATCH/DELETE order: invalid id 400 → load (404) → `projectAccess(report.ProjectID)` → owner or `isTeamAdmin(me, proj.TeamID)`, else 403. No websocket event, inbox item or activity entry; GitHub sync not called.

### 3.4 Webapp
- `types.ts`: `TimeReport` (incl. `created_by`), `TimeReportView = TimeReport & {can_edit: boolean}`, `IssueTime = {estimate_minutes; reported_minutes; can_log_for_others: boolean; reports: TimeReportView[]}`, `ProjectTimeRow = TimeReport & {issue_number; issue_title; issue_estimate_minutes}`, `ProjectTime = {reports: ProjectTimeRow[]; truncated: boolean}`.
- `client.ts`: `getIssueTime(issueId)`, `setIssueEstimate(issueId, minutes)` (PUT), `addTimeReport(issueId, {user_id?, work_date, minutes, note})`, `patchTimeReport(id, patch)`, `deleteTimeReport(id)`, `getProjectTime(projectId, from, to)`.
- `time_units.ts`: `hoursToMinutes(text): number | null` (decimal hours, `,` or `.`, rounded to whole minutes; null for empty, non-numeric, negative, NaN); `formatMinutes(min)` → `"1h 30m"`, `"45m"`, `"0h"`; `todayLocal()` → local `YYYY-MM-DD` built with `pad`, never `toISOString`, never `toLocale*`.
- `components/issue_time.tsx`, `IssueTime({issueId, teamId, currentUserId})`: section "Time"; estimate (hours input saving on blur or Enter), "Reported", "Remaining"; add form: Date (default `todayLocal()`), Hours, Note, "Add". **When `can_log_for_others`, a "Person" select (default "You") lists team members** (reuse the team-user list the Contacts/Time off code already uses — `client.listTeamUsers`; check `time_off` UI for the picker pattern). Entries newest first: date, user ("You" or host-profile username, else id), time, note; rows with `can_edit` have Edit and Delete (inline confirm). A failed load shows muted "Time is unavailable." (no `role=alert`); action errors use `ErrorBanner`. `sp` tokens only, no icons, no new `sp.errorText`.
- `components/time_report.tsx`, `TimeReport({project})`: From/To (default `monthRange` of the current local month); User select built from users in the fetched rows ("All"); total, "By person" (person, time) and "By issue" (key `IDENT-n`, title, estimate, reported), each sorted by time desc then name/number; "Showing the first 5000 entries" when `truncated`. Pure exported `summarize(rows, userId?)`.
- `tracker_main.tsx`: `View` gets `'time'`; `VIEW_NAMES.time = 'Time'`; `readView` accepts `'time'`; in the time view hide `FilterBar` and the issue views and render `<TimeReport project={selected}/>`.

## 4. Verify commands
- **V-GO-RUN `<re>`:** `cd /g/saas-run/mattermost/workbench/server && export GOCACHE=G:/gocache GOTMPDIR=G:/gotmp GOFLAGS=-p=1 TMP=G:/gotmp TEMP=G:/gotmp && go vet ./... && go test . -count=1 -run '<re>'`; `gofmt -l` on touched files.
- **V-STORE-RUN `<re>`:** same env, `go test ./store -count=1 -run '<re>'` (throwaway Postgres cluster, hand-off Gotchas).
- **V-STORE (heavy; prefer CI `workbench-verify.yml`):** same env, `go vet ./... && go test ./store -count=1 -timeout 20m`.
- **V-JEST `<pattern>`:** `cd /g/saas-run/mattermost/webapp && export PATH=/c/Users/vijay/AppData/Roaming/nvm/v24.11.1:$PATH TZ=UTC TMP=G:/gotmp TEMP=G:/gotmp TMPDIR=G:/gotmp; npm run check-types -w workbench && npm run test -w workbench -- --ci --maxWorkers=2 --cacheDirectory=G:/gotmp/jestcache <pattern>`.
- **V-WEB (heavy):** same env, `npm run check-types -w workbench && npm run check -w workbench && npm run test -w workbench -- --ci --maxWorkers=2 --cacheDirectory=G:/gotmp/jestcache`.
- **V-IND:** `cd /g/saas-run/mattermost && python -m pytest branding/tests -q && python branding/check_independence.py`.
- **V-MAP-H15:** `cd /g/saas-run/mattermost && for f in api_time.go store/time.go 000013_time time_units.ts issue_time.tsx time_report.tsx; do grep -q "$f" docs/codebase-map/workbench.md || echo "MISSING $f"; done; grep -q "registers eleven products" docs/codebase-map/workbench.md && echo MAP-OK`.

## 5. Tasks
| ID | Dev | Files (≤5) | Deps | Size | Verify |
|---|---|---|---|---|---|
| H15.1 | A | `store/migrations/000013_time.up.sql`, `store/time.go`, `store/time_test.go` | — | L | V-STORE-RUN `Time` |
| H15.2 | A | pins in `store/calendars_edge_test.go`, `contacts_hr_migration_test.go`, `docs_edge_test.go`, `funnels_edge_test.go`, `inventory_migration_test.go` | .1 | S | V-STORE-RUN `Migrat\|Version\|Schema` |
| H15.3 | A | pins in `store/meta_edge_test.go`, `meta_test.go`, `recruiting_migration_test.go`, `refs_edge_test.go`, `rooms_migration_test.go` | .2 | S | V-STORE (CI) |
| H15.6 | B | `types.ts`, `client.ts`, `time_units.ts`, `client_time.test.ts`, `time_units.test.ts` | — | S | V-JEST `client_time\|time_units` |
| H15.4 | B | `api_time.go`, `api_time_test.go`, `api.go`, `plugin.go` (GET issue time, PUT estimate, POST entry incl. admin-for-others) | .1 | L | V-GO-RUN `Time` |
| H15.5 | B | `api_time.go`, `api_time_test.go`, `api.go` (PATCH/DELETE `/time/{id}`, project report) | .4 | M | V-GO-RUN `Time` |
| H15.7 | C | `components/issue_time.tsx`, `components/issue_time.test.tsx`, `components/issue_aside.tsx` | .6 | L | V-JEST `issue_time\|issue_aside\|tracker_deeplink\|backlinks\|danger_text` |
| H15.8 | D | `components/time_report.tsx`, `components/time_report.test.tsx`, `components/tracker_main.tsx` | .6 | L | V-JEST `time_report\|tracker_\|filters_edge\|danger_text\|style_tokens` |
| H15.9 | C | `docs/codebase-map/workbench.md` | .3 .5 .7 .8 | S | V-MAP-H15 |
| H15.R | orch. | whole suites, push, draft PR, CI | all | — | V-STORE (CI), V-GO-RUN without `-run`, V-WEB, V-IND, V-MAP-H15 |
| H15.V100 | 1 agent | `verify/h15_time_*.check.mjs` | .R | M | `100x verify run` |

Queues: A .1 → .2 → .3; B .6 → .4 → .5 (owns `api.go`, `plugin.go`, `types.ts`, `client.ts`); C .7 → .9; D .8. No file in two queues.
Waves: (1) A.1, B.6. (2) A.2-.3, B.4, C.7, D.8. (3) B.5. (4) C.9 → R → V100. Commit .1-.3 together (store package red between them).

Templates: .1 migration style `000012_github.up.sql`, dates `store/time_off.go:14,51-57`, tests like `store/projects_test.go:12-17`, plus a test that version 13 exists and `estimate_minutes` defaults to 0. .2/.3 replace `[1..12]`→`[1..13]` and max 12→13 only at the §2 lines. .4/.5 wrapper `api_issues.go:32-40`, routes after `api.go:167`, field after `plugin.go:101`, owner/admin `api_time_off.go:50`, admin-for-others `api_time_off.go:93-102`; tests with a fake `timeStore` and `projReq` (`api_projects_test.go:47`). .6 copy `client.ts` request helpers; `pad` per `time_off_store.ts:80`. .7 mount `<IssueTime …/>` between `<Backlinks>` (`issue_aside.tsx:407-421`) and the delete block (`:422`); host-profiles selector per `tracker_main.tsx:123`. .8 change `tracker_main.tsx:82,84,88-95`, hide `FilterBar` (`:384`) in the time view, add the branch next to `:406-435`.

Guard ACs (every task): product count stays eleven; `store.Issue` and issue JSON unchanged (`api_assigned_edge_test.go:146` green); `danger_text_edge` stays 26/25; no `toLocale*String`, no `toISOString` for local days; `sp` tokens only, no hex/`rgb()`; no new icon classes; LF endings in workbench sources; pins move to 13 only via .2/.3; `plugin.json`, `manifest_test.go`, V-IND unchanged; all 75 100x rows stay green; whole workbench jest and `./store` (CI) before push.

H15.7 extra AC: a failed `getIssueTime` shows the muted text, no alert role, no unhandled rejection; all `issue_aside*` and `tracker_deeplink*` tests stay green without editing them (if one needs a mock, that is a separate S task for C and the plan is amended).

## 6. ADR candidates
- 166 H15 scope: T1-T4 answers; out of scope timer, CSV, roll-up, cross-project report.
- 167 Estimate is `wb_issues.estimate_minutes`, read/written only through the time routes; not in `store.Issue` or issue JSON; does not bump `update_at`.
- 168 Units: integer minutes; entry 1-1440, estimate 0-59,940; UI decimal hours; `work_date` = client's local day.
- 169 Entry rights: own entries; a team admin may log for another team member (`created_by` records who) and may edit/delete any; any member sets the estimate.
- 170 Report is a per-project Tracker "Time" view, not a product; server rows capped at 5000 with `truncated` over ≤366 days; client totals; soft-deleted issues excluded.
- 171 No websocket event, inbox item or activity entry for time; views refetch when opened.
- 172 `wb_time_reports.project_id` denormalised for the report index (issues never move projects).

## 7. 100x rows (H15.V100)
h15-time-minutes-integer, h15-time-entry-bounds, h15-time-owner-or-admin-edits, h15-time-admin-logs-for-others-only, h15-time-team-member-only, h15-time-estimate-not-in-issue-json, h15-time-estimate-keeps-update-at, h15-time-report-excludes-deleted-issues, h15-time-report-range-capped, h15-time-report-truncates-5000, h15-time-no-ws-or-inbox, h15-time-view-not-a-product, h15-time-local-day-no-toLocale.

## 8. Risks
- Client mocks use `requireActual` (H15.7 quiet-failure AC).
- Local Postgres collation differs from CI: sort tests use `COLLATE "C"` or title sets that differ in letters only.
- Disk is low: run V-STORE and V-WEB in CI, one heavy job at a time.
