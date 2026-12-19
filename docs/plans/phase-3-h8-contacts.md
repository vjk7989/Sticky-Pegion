# Phase 3 H8: Contacts + HR, plan (2026-12-19)

Base: master 1732ecba, branch `ci/h8-contacts-hr`. H8 adds a team-scoped people directory with HR fields, external contacts, departments, an org chart and time off to the workbench plugin. Approvals are deferred. Structure, sizing and verify style follow `docs/plans/phase-3-h7-drive.md`. Planned by lean-planner (Opus).

## 0. Decisions
| Question | Decision |
|---|---|
| People directory | Reuse Mattermost team members; copy no user data. The webapp gets identity (name, username, position) from core `GET /api/v4/users?in_team=&active=true` (core applies privacy settings). The plugin stores only HR fields in `wb_hr_profiles (team_id, user_id)`: `title, department_id, manager_id, phone, location, start_date`. An empty `title` shows the core `position`. |
| External contacts | One `wb_contacts` table, team-scoped. `kind` is `person` or `organization` and cannot change after create. Fields: `name, organization_id (person → org), title, email, phone, location, notes`. |
| Departments | `wb_departments`: a tree (`parent_id`, depth ≤ 10, no cycles) with `head_user_id`. Membership is `wb_hr_profiles.department_id`, one department per person. |
| Org chart | A view over the department tree (head, then members, plus a "No department" group); no table. `manager_id` is display-only: no reporting-line tree, no cycle check beyond "not yourself". |
| Time off | Own table `wb_time_off(user_id, kind, start_date, end_date, note)`, date-only (`YYYY-MM-DD`, Postgres `DATE`). Shown as a month list, not via the H6 calendar (`month_grid.tsx` is bound to CalendarEvent/RRULE). Overlaps allowed. No approvals. |
| Permissions | Read = team membership (ADR-105 style). Admin = `HasPermissionToTeam(PermissionManageTeam)`. Profile: you edit your own title, phone, location; only an admin changes department, manager, start date, or edits anyone else. Departments: admin only. Contacts: any member. Time off: own entries, or any entry as admin. |
| Product | One `/contacts` product "Contacts", icon `icon-account-multiple-outline`, tabs People, Contacts, Departments, Org chart, Time off. Registered 7th, after Inbox. Tabs are local state; no deep links. |
| Phasing | H8a = migration (all four tables) + people, departments, contacts. H8b = time off + org chart + the two tabs. Cut after H8.16. One migration 000007, so the version-pin tests change once. |

## 1. Goals and non-goals
Goals: the items above, team-scoped, reloading after the user's own changes (as Drive does).
Non-goals (YAGNI): approvals and leave balances, websocket events, reporting-line tree and manager-cycle detection, custom fields, contact import/export, avatar upload, search endpoints (the client filters lists ≤ 5000), deep links, calendar integration, contact↔CRM links (H9), audit history, soft delete.

## 2. Facts (file:line)
- Routes: `workbench/server/api.go:110-123`; Drive block `v := p.withDrive`, then `return router` at :123. New blocks go between :122 and :123. `route()` :130, `requireUser` :145.
- Plugin fields: `plugin.go:56-58` (`drive driveStore`, `blobs blobStore`); wiring multi-assign at `plugin.go:86`. Append new fields to both sides.
- Team gate: `teamAccess` (`api_projects.go:50-61`) answers 503 when `p.store == nil`, so API test fakes must set `p.store`. `requireTeamMember` `permissions.go:18-26`. `validPathID` `api_meta.go:48`; `decodeBody`/`decodeBodyLimit` `api_issues.go:96,101`; `writeStoreError` `api_projects.go:28`.
- Load-by-id pattern: `driveFolderAccess` (`api_drive.go:36-54`); `with*` 503 guard `api_drive.go:25-33`; fake-API tests `api_drive_test.go:104`.
- Store helpers: `invalid`/`validText` (`store/projects.go:69-78`), `notFoundIf` (`store/meta.go:108`), 23505 → ErrConflict as in `metaErr` (`store/meta.go:100-106`). Tree code to copy: `driveDepth` :74, `driveSubtree` :85, `checkDriveParent` :111, `PatchDriveFolder` :185, `DeleteDriveFolder` :234 (`store/drive.go`). `FOR SHARE`: `lockDriveFolder` (`drive_files.go:40`). Ids `model.NewId()`, times `model.GetMillis()`, email `model.IsValidEmail`.
- Store tests: per-test schema (`store/testhelper_test.go:41`), local PG.
- Webapp: `client.ts` has `request`/`send`/`readResponse`/`pathSeg`/`query`; host API precedent `autocompleteUsers` (`client.ts:207-217`, `hostBase()`). Store shape `drive_store.ts:9-89`. Hooks `useCurrentTeamId` (`components/tracker_main.tsx:63`), `useCurrentUserId` (:52). Registration `index.tsx:116-129`.
- Icons already mapped (no map edit): `account-multiple-outline, account-plus-outline, account-outline, office-building-outline, sitemap-outline, beach-umbrella-outline, phone-outline, email-outline, map-marker-outline, plus, pencil-outline, trash-can-outline, chevron-left, chevron-right, magnify, close`. Use no others. Guard: `webapp/channels/src/sp_icons/used_classes_mapped.test.ts`.

## 3. Data model: `workbench/server/store/migrations/000007_contacts_hr.up.sql`
No BEGIN/COMMIT. Deletes are hard.
```sql
CREATE TABLE wb_departments (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, parent_id VARCHAR(26) NOT NULL DEFAULT '', name VARCHAR(128) NOT NULL, head_user_id VARCHAR(26) NOT NULL DEFAULT '', create_at BIGINT NOT NULL, update_at BIGINT NOT NULL, CHECK (parent_id <> id));
CREATE UNIQUE INDEX wb_departments_name ON wb_departments (team_id, lower(name));
CREATE INDEX wb_departments_parent ON wb_departments (parent_id);
CREATE TABLE wb_hr_profiles (team_id VARCHAR(26) NOT NULL, user_id VARCHAR(26) NOT NULL, title VARCHAR(128) NOT NULL DEFAULT '', department_id VARCHAR(26) NOT NULL DEFAULT '', manager_id VARCHAR(26) NOT NULL DEFAULT '', phone VARCHAR(64) NOT NULL DEFAULT '', location VARCHAR(128) NOT NULL DEFAULT '', start_date DATE, update_at BIGINT NOT NULL, PRIMARY KEY (team_id, user_id), CHECK (manager_id <> user_id));
CREATE INDEX wb_hr_profiles_department ON wb_hr_profiles (department_id);
CREATE TABLE wb_contacts (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, kind VARCHAR(16) NOT NULL CHECK (kind IN ('person','organization')), name VARCHAR(255) NOT NULL, organization_id VARCHAR(26) NOT NULL DEFAULT '', title VARCHAR(128) NOT NULL DEFAULT '', email VARCHAR(254) NOT NULL DEFAULT '', phone VARCHAR(64) NOT NULL DEFAULT '', location VARCHAR(128) NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL, CHECK (organization_id <> id));
CREATE INDEX wb_contacts_team ON wb_contacts (team_id);
CREATE INDEX wb_contacts_org ON wb_contacts (organization_id);
CREATE TABLE wb_time_off (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, user_id VARCHAR(26) NOT NULL, kind VARCHAR(16) NOT NULL CHECK (kind IN ('vacation','sick','personal','other')), start_date DATE NOT NULL, end_date DATE NOT NULL, note VARCHAR(255) NOT NULL DEFAULT '', created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL, CHECK (end_date >= start_date));
CREATE INDEX wb_time_off_range ON wb_time_off (team_id, start_date, end_date);
```
Store rules:
- Text trimmed and checked with `validText`, length caps as the columns; names 1-N runes; notes ≤ 4000.
- Dates: `time.Parse("2006-01-02")` (rejects `2027-02-30`); written `$n::date`, read `to_char(col,'YYYY-MM-DD')`; profile `start_date` NULL ↔ `""`.
- Time off: `end_date >= start_date`, at most 366 inclusive days. List range `to >= from`, span ≤ 400 days.
- Sorts: departments and contacts `lower(name) COLLATE "C", id`; profiles `user_id`; time off `start_date, user_id, id`.
- List caps 5000 (departments 1000).

## 4. API contract
Base `/plugins/com.stickypigeon.workbench/api/v1`; JSON snake_case; strict decode (unknown field → 400).
- `HRProfile {team_id, user_id, title, department_id, manager_id, phone, location, start_date, update_at}`
- `PeopleListing {profiles: HRProfile[], can_admin: boolean}`
- `Department {id, team_id, parent_id, name, head_user_id, create_at, update_at}`
- `Contact {id, team_id, kind, name, organization_id, title, email, phone, location, notes, created_by, create_at, update_at}`
- `TimeOff {id, team_id, user_id, kind, start_date, end_date, note, created_by, create_at, update_at}`

| Method, path | Body / query | Who | Success | Errors |
|---|---|---|---|---|
| GET `/teams/{team_id}/people` | none | member | 200 PeopleListing | 400, 403 |
| PUT `/teams/{team_id}/people/{user_id}` | `{title, department_id, manager_id, phone, location, start_date}` (full replace) | self (only title/phone/location may change) or admin | 200 HRProfile | 400 bad field, target or manager not a member, dept in other team; 403 |
| GET `/teams/{team_id}/departments` | none | member | 200 Department[] | 400, 403 |
| POST `/teams/{team_id}/departments` | `{name, parent_id, head_user_id}` | admin | 201 | 400 name/parent/depth/head; 403; 409 name |
| PATCH `/departments/{department_id}` | `{name?, parent_id?, head_user_id?}` | admin | 200 | 400 cycle/depth; 403; 404; 409 |
| DELETE `/departments/{department_id}` | none | admin | 204 (clears members' department_id in the tx) | 403, 404, 409 "department has sub-departments" |
| GET `/teams/{team_id}/contacts` | none | member | 200 Contact[] | 400, 403 |
| POST `/teams/{team_id}/contacts` | `{kind, name, organization_id, title, email, phone, location, notes}` | member | 201 | 400 |
| PATCH `/contacts/{contact_id}` | any field except kind | member | 200 | 400, 404 |
| DELETE `/contacts/{contact_id}` | none | member | 204 (org delete clears persons' organization_id in the tx) | 404 |
| GET `/teams/{team_id}/time-off` | `?from=&to=` required | member | 200 TimeOff[] overlapping `[from,to]` | 400, 403 |
| POST `/teams/{team_id}/time-off` | `{user_id? (""=me), kind, start_date, end_date, note}` | self, or admin for anyone | 201 | 400; 403 |
| PATCH `/time-off/{time_off_id}` | `{kind?, start_date?, end_date?, note?}` | owner or admin | 200 | 400, 403, 404 |
| DELETE `/time-off/{time_off_id}` | none | owner or admin | 204 | 403, 404 |

Check order:
- Team routes: `teamAccess` → admin check (403) → decode → referenced users must be team members (`HasPermissionToTeam(ref, team, ViewTeam)`, else 400 "user is not a team member") → store → `writeStoreError`.
- By-id routes: `validPathID` → load row (404) → `teamAccess(row.TeamID)` → role check.
- Non-admin PUT of own profile: `GetHRProfile` (ErrNotFound = empty). If department_id, manager_id or start_date differ from stored → 403 "only a team admin can change department, manager or start date".
No websocket events.

## 5. Webapp
- Product `/contacts`, `icon-account-multiple-outline`, "Contacts", registered last.
- `contacts_main.tsx`: `<h2>` title (style tokens); tab bar `role=tablist`: People | Contacts | Departments (H8a), Org chart | Time off (H8b); one `ErrorBanner` for load errors; `loadPeople(teamId)` on team change.
- `hr_form_dialog.tsx`: exports `FormDialog` and `ErrorBanner`; holds the only new `sp.errorText` use.
- `people_tab.tsx`: search (`magnify`; name, username, title, department); columns avatar (`userImageUrl`), name + @username, title (falls back to position), department, manager, location, phone, start date; Edit (`pencil-outline`) when `me === id || canAdmin`; dialog disables department, manager, start date for non-admins.
- `departments_tab.tsx`: indented tree from `departmentTree()`, head name and member count; admin only: New (`plus`), Edit (name, parent select excluding self, head select), inline delete confirm (`trash-can-outline`).
- `external_contacts_tab.tsx`: kind filter (All / People / Organizations) and search; columns icon (`account-outline`/`office-building-outline`), name, organization, title, email (`mailto:`), phone; New, Edit, Delete for any member; kind only on create.
- `org_chart.tsx` (H8b): nested department cards (head name and title, then members), children indented, then "No department".
- `time_off_tab.tsx` (H8b): month navigation (`chevron-left`/`chevron-right`, fixed English month names); columns person, type, from, to, days, note; Add (`beach-umbrella-outline`): person select (admin only), kind, from/to (`type=date`), note; Edit and Delete for owner or admin.
- Rules: only `style_tokens` and `controls` (ADR-050); loading via `components/loading.tsx`; no `toLocale*String` and no new `sp.errorText` in tab files; dates render as `YYYY-MM-DD` strings.

## 6. Verify commands
- Developers run targeted tests for their files. Before each commit Haiku runs the full suites, one at a time (heavy). No local webpack, no `-race` (CI only).
- V-GO: `cd /g/saas-run/mattermost/workbench/server && export GOCACHE=G:/gocache GOTMPDIR=G:/gotmp GOFLAGS=-p=1 && test -z "$(gofmt -l .)" && go vet ./... && go test ./... -count=1`
- V-WEB: `cd /g/saas-run/mattermost/webapp && export PATH=/c/Users/vijay/AppData/Roaming/nvm/v24.11.1:$PATH TZ=UTC && npm run check-types -w workbench && npm run check -w workbench && npm run test -w workbench -- --ci`
- V-ICON (UI sub-tasks): `cd /g/saas-run/mattermost/webapp/channels && npx jest --ci src/sp_icons/used_classes_mapped.test.ts`

## 7. Sub-tasks
Server paths relative to `workbench/server/`, web to `webapp/workbench/src/`. Guard files are one-line pin edits.

### H8a
| ID | Dev | Size | Files | Deps | Verify |
|---|---|---|---|---|---|
| H8.1 | A | S | `store/migrations/000007_contacts_hr.up.sql`; guard: `store/meta_test.go`, `meta_edge_test.go`, `calendars_edge_test.go`, `refs_edge_test.go`, `docs_edge_test.go` | none | V-GO |
| H8.2 | A | M | `store/departments.go` | H8.1 | V-GO |
| H8.3 | A | M | `store/hr_profiles.go` | H8.2 | V-GO |
| H8.4 | B | M | `store/contacts.go` | H8.1 | V-GO |
| H8.5 | C | S | `components/hr_form_dialog.tsx`; guard `danger_text_edge.test.tsx` (25→26 total, 24→25 colour) | none | V-WEB + V-ICON |
| H8.6 | C | M | `api_departments.go`, `permissions.go`, `api.go`, `plugin.go` | H8.2 | V-GO |
| H8.7 | C | M | `api_contacts.go`, `api.go`, `plugin.go` | H8.4, H8.6 | V-GO |
| H8.8 | C | M | `api_people.go`, `api.go`, `plugin.go` | H8.3, H8.6 | V-GO |
| H8.9 | D | M | `types.ts`, `client.ts` (all H8 + H8b types and calls) | none | V-WEB |
| H8.10 | D | M | `people_store.ts` | H8.9 | V-WEB |
| H8.11 | B | S | `contacts_store.ts` | H8.9 | V-WEB |
| H8.12 | D | M | `components/people_tab.tsx` | H8.5, H8.10 | V-WEB + V-ICON |
| H8.13 | C | M | `components/departments_tab.tsx` | H8.5, H8.10 | V-WEB + V-ICON |
| H8.14 | B | M | `components/external_contacts_tab.tsx` | H8.5, H8.10, H8.11 | V-WEB + V-ICON |
| H8.15 | D | M | `components/contacts_main.tsx`, `index.tsx`; guard: `index.test.tsx`, `index_edge.test.tsx`, `store_resync_edge.test.ts`, `components/inbox_main.test.tsx`, `components/inbox_main_edge.test.tsx`, `components/docs_main_edge.test.tsx` (6→7 products) | H8.12-H8.14 | V-WEB + V-ICON |
| H8.16 | B | S | `docs/codebase-map/workbench.md` | H8.8, H8.15 | map check |

### H8b
| ID | Dev | Size | Files | Deps | Verify |
|---|---|---|---|---|---|
| H8.17 | A | M | `store/time_off.go` | H8.1 | V-GO |
| H8.18 | C | M | `api_time_off.go`, `api.go`, `plugin.go` | H8.17, H8.8 | V-GO |
| H8.19 | B | S | `time_off_store.ts` | H8.9 | V-WEB |
| H8.20 | B | M | `components/time_off_tab.tsx` | H8.5, H8.10, H8.19 | V-WEB + V-ICON |
| H8.21 | A | M | `components/org_chart.tsx` | H8.10 | V-WEB + V-ICON |
| H8.22 | D | S | `components/contacts_main.tsx` | H8.15, H8.20, H8.21 | V-WEB + V-ICON |
| H8.23 | B | S | `docs/codebase-map/workbench.md` | H8.18, H8.22 | map check |
| H8.R | orch. | M | push + draft PR | all | §10 |
| H8.V100 | orch. | M | `verify/*` | H8.R | §11 |

Map check: every new file name above appears in `docs/codebase-map/workbench.md`, and it says "seven products".

### Exact edit notes
- H8.1: write §3 verbatim; change each `[]int64{1, 2, 3, 4, 5, 6}` to `{1, 2, 3, 4, 5, 6, 7}` and `int64(6)` to `int64(7)` in `docs_edge_test.go`. AC: max migration = 7.
- H8.2 `store/departments.go`: `Department`, `DepartmentPatch{Name, ParentID, HeadUserID *string}`; `ListDepartments(ctx, teamID)`, `GetDepartment(ctx, id)` (ErrNotFound), `CreateDepartment(ctx, *Department)`, `PatchDepartment(ctx, id, DepartmentPatch)`, `DeleteDepartment(ctx, id)`. Copy the drive tree helpers (no `delete_at` filter): parent in same team; depth + height ≤ 10; move under own subtree → ErrInvalid. Name trim, 1-128 runes. `head_user_id` "" or `model.IsValidId`. 23505 → ErrConflict "department name already used". Delete tx: `FOR UPDATE`; children → ErrConflict "department has sub-departments"; clear `wb_hr_profiles.department_id`; `DELETE`.
- H8.3 `store/hr_profiles.go`: `HRProfile`; `ListHRProfiles(ctx, teamID)`, `GetHRProfile(ctx, teamID, userID)`, `PutHRProfile(ctx, *HRProfile)`. Put tx: lengths (title 128, phone 64, location 128); start_date "" or valid; manager_id "" or valid id and ≠ user_id; department_id "" or a row in the same team (`FOR SHARE`), else ErrInvalid "department"; upsert `ON CONFLICT (team_id,user_id)`.
- H8.4 `store/contacts.go`: `Contact`, `ContactPatch{Name, OrganizationID, Title, Email, Phone, Location, Notes *string}`; List/Get/Create/Patch/Delete. kind ∈ {person, organization}; email "" or valid; notes ≤ 4000. Organization must have organization_id ""; a person's org must exist in the same team with kind organization (`FOR SHARE`). Delete tx: `FOR UPDATE`, clear persons if organization, `DELETE`.
- H8.5 `hr_form_dialog.tsx`:
  ```ts
  export type FormField = {key: string; label: string; type: 'text' | 'date' | 'textarea' | 'select'; options?: Array<{value: string; label: string}>; required?: boolean; disabled?: boolean; maxLength?: number};
  export function ErrorBanner({message}: {message: string}): JSX.Element | null; // role="alert", color sp.errorText; null when ''
  export function FormDialog(p: {title: string; fields: FormField[]; initial: Record<string, string>; submitLabel: string; onSubmit: (v: Record<string, string>) => Promise<void>; onClose: () => void}): JSX.Element;
  ```
  Modal skeleton from `drive_move_dialog.tsx`; Escape closes; submit disabled while pending or a required field is blank; reject shows message and keeps values; resolve calls onClose.
- H8.6: `permissions.go` `isTeamAdmin(userID, teamID) bool` (PermissionManageTeam). `api_departments.go`: `departmentStore`, `withDepartments` (503), `departmentAccess`, handlers, `requireTeamUser(w, teamID, userID, what) bool`. Field `departments departmentStore`; routes `/teams/{team_id}/departments` (GET, POST), `/departments/{department_id}` (PATCH, DELETE).
- H8.7: `contactStore`, `withContacts`, field `contacts`; routes `/teams/{team_id}/contacts` (GET, POST), `/contacts/{contact_id}` (PATCH, DELETE); `decodeBodyLimit(…, 64<<10)`; `created_by` = `requestUser(r)`.
- H8.8: `peopleStore`, `withPeople`, field `people`; routes `/teams/{team_id}/people` GET, `/teams/{team_id}/people/{user_id}` PUT. GET `{profiles: [] never null, can_admin}`. Body has no team_id/user_id.
- H8.9: types per §4 plus `TeamUser {id, username, first_name, last_name, nickname, position}` and input types. `listTeamUsers(teamId)` pages `/api/v4/users?in_team&active=true&per_page=200` until a short page, max 25 pages; `userImageUrl(id)`; all H8/H8b calls; every id via `pathSeg`.
- H8.10 `people_store.ts`: state `{teamId, users, profiles, departments, canAdmin, loading, error}`; `usePeople`, `getPeopleState`, `loadPeople` (stale-team guard), `saveProfile`, `createDept`, `patchDept`, `deleteDept`; pure `displayName(u)` and `departmentTree(depts)` (pre-order, name then id, cycle-safe, orphans become roots).
- H8.11 `contacts_store.ts`: `useContacts`, `loadContacts`, `addContact`, `editContact`, `removeContact`.
- H8.15: `ContactsIcon`, `registerProduct('/contacts', …, 'Contacts', '/contacts', ContactsMain, null, null, true, false, true, undefined, true)` after Inbox; guards 6→7.
- H8.17 `store/time_off.go`: `TimeOff`, `TimeOffPatch{Kind, StartDate, EndDate, Note *string}`; `ListTimeOff(ctx, teamID, from, to)`, Get/Create/Patch/Delete; rules §3; patch re-validates merged dates.
- H8.18: `timeOffStore`, `withTimeOff`, field `timeOff`; routes `/teams/{team_id}/time-off` (GET, POST), `/time-off/{time_off_id}` (PATCH, DELETE).
- H8.21 `org_chart.tsx` also exports pure `buildOrgTree(depts, profiles, users)`.
- H8.20 month range from integers (`Date.UTC(y, m, 0)`), inclusive days via `Date.UTC` differences.

## 8. Queues (no file in two queues)
| Dev | Queue |
|---|---|
| A (store, org chart) | H8.1 → H8.2 → H8.3 → H8.17 → H8.21 |
| B (contacts, time off UI, map) | H8.4 → H8.11 → H8.14 → H8.19 → H8.20 → H8.16 → H8.23 |
| C (API, owns api.go/plugin.go/permissions.go; dialog; departments UI) | H8.5 → H8.6 → H8.7 → H8.8 → H8.13 → H8.18 |
| D (client/types, people store, owns contacts_main.tsx/index.tsx) | H8.9 → H8.10 → H8.12 → H8.15 → H8.22 |

## 9. Test-writer focus
- H8.1: migration idempotent; CHECKs reject `parent_id = id`, `manager_id = user_id`, `end < start`, bad kind.
- H8.2: depth 10 ok, 11 → invalid; move under self/child/grandchild → invalid; parent in other team → invalid; case-insensitive duplicate → conflict; delete with children → conflict, nothing changes; delete clears members; C collation sort.
- H8.3: upsert twice = one row; dept in other team → invalid; `2027-02-30`, `27-1-1` → invalid; empty date ↔ NULL; 129-rune title → invalid; NUL → invalid.
- H8.4: person → org same team ok; → person / other team / missing → invalid; org with organization_id → invalid; bad email → invalid; org delete clears persons; kind not patchable.
- H8.5: blank required disables submit; reject keeps input; Escape closes; double click submits once; ErrorBanner null for ''; errorText guard 26.
- H8.6: non-admin 403 on writes, 200 on GET; non-member 403; malformed id 400 before store; head not a member 400; conflict 409; nil store 503.
- H8.7: any member writes; other-team contact 403; unknown field 400; body > 64 KiB rejected.
- H8.8: self edits title/phone/location 200; self changing dept/manager/start 403, same values 200; admin edits anyone; target not member 400; manager = self 400; can_admin only for ManageTeam; profiles `[]`.
- H8.9: pagination (200, 200, 3 → 3 calls), 25-page cap; pathSeg rejects `.`, `..`, ''; CSRF header on writes.
- H8.10/11/19: stale guard; departmentTree cycle/orphan/order; displayName fallbacks; rejection keeps state.
- UI: edit buttons only self/admin; disabled admin fields; department buttons hidden for non-admin; search; empty states; time off across month ends; "No department"; no toLocale*String / sp.errorText in tab files; icons mapped.
- H8.15: seven products, Contacts last, team scoped; tab switch; one ErrorBanner.
- H8.17/18: 366 inclusive days ok, 367 → 400; to < from → 400; 401-day range → 400; boundary overlap; non-admin for another user 403; owner patch/delete; other member 403; admin anyone.

## 10. H8.R
Local V-GO then V-WEB + V-ICON, one at a time. Push `ci/h8-contacts-hr` with the per-command vjk7989 token; draft PR on vjk7989/Sticky-Pegion following the PR template; watch workbench-verify, Independence, Web App CI. Red → fix plan to the developer who wrote it. Nothing goes to github.com/stickypigeon (ADR-058).

## 11. H8.V100 rows
`h8-hr-team-gate`, `h8-admin-only`, `h8-no-user-copy`, `h8-date-only`, `h8-name-collate-c`.

## 12. ADR candidates
109 people directory reuses core team members; 110 H8 permissions; 111 org chart is a view; 112 time off date-only table, no approvals; 113 hard deletes with same-tx reference clearing, immutable contact kind; 114 one `/contacts` product, single errorText source; 115 one migration 000007 for all H8 tables.

## 13. Risks
5000-row caps truncate silently; deactivated or departed users leave orphan HR rows (UI shows the id); ManageTeam includes system admins and custom schemes; contact PII is visible to all team members; H9 may need a later migration for contact kind or soft delete; date input format is browser-controlled (wire stays ISO); D's H8.9 → H8.10 is the critical path; an unlisted guard test may trip (full suites mitigate).
