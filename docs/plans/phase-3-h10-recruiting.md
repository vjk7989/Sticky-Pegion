# Phase 3 H10: Recruiting plan (2026-12-19)

Follows `docs/plans/phase-3-h9-crm.md`. Base master 527d7347. Branch `ci/h10-recruiting`. Server paths are relative to `workbench/server/`, web paths to `webapp/workbench/src/`.

User decisions (2026-12-19): **D1 permissions = any team member** (same as ADR-119). **D2 pipeline = each vacancy owns its ordered stage list.**

## 0. Decisions

| Question | Decision |
|---|---|
| Candidates | Reuse H8 `wb_contacts` rows of kind `person`. No new table. An application's `candidate_id` must be a same-team person contact, checked under `FOR SHARE`. `DeleteContact` (`store/contacts.go:215-238`) deleting a **person** also runs `DELETE FROM wb_applications WHERE candidate_id=$1` in the same tx, in an `else` branch after the existing `if kind == ContactOrganization {` block. The org branch text stays word for word (100x `h9_org_delete_clears_leads` matches it). |
| Pipeline (D2, user) | Each vacancy owns its ordered stage list in `wb_vacancy_stages`, replaced as one list through `PUT /vacancies/{id}`. ADR-117 rules: 1-20 stages, names 1-64 chars, unique ignoring case, 409 when a removed stage still has applications. H9 files stay untouched; `maxStages` is reused (same package). |
| Vacancy | `title` (1-255, not unique), `department_id` (`""` or same-team department under `FOR SHARE`, else 400), `hiring_manager_id` (`""` or a team member via `requireTeamUser`), `status` (`open`/`closed`, empty = `open`). Deleting a vacancy with applications = 409. `DeleteDepartment` (`store/departments.go:246-270`) also clears `wb_vacancies.department_id` in its tx. |
| Application | One per candidate per vacancy (unique index (vacancy_id, candidate_id); duplicate = 409 "candidate already applied to this vacancy"). `stage_id` must be a stage of that vacancy; `status` `active`/`hired`/`rejected` (empty = active), independent of stage. Vacancy and candidate immutable. No owner. Hard deletes. |
| Permissions (D1, user) | Any team member reads and writes vacancies, applications and candidates through `teamAccess`. No `isTeamAdmin`. |
| Product | One `/recruiting` product "Recruiting", icon `icon-account-multiple-plus-outline`, registered 9th after CRM. Tabs Pipeline \| Vacancies \| Candidates. Local tab state. |
| Migration | One `000009_recruiting`. |
| Sorts / caps | Vacancies `ORDER BY lower(title) COLLATE "C", id` LIMIT 200. Stages `ORDER BY vacancy_id, position`. Applications `ORDER BY create_at, id` LIMIT 5000. |
| New vacancy dialog | Prefilled with four stage rows: Applied, Screening, Interview, Offer (client only). |

Non-goals: interviews, scheduling, offers/salary, attachments, scorecards, vacancy description, automation, websocket events, moving an application between vacancies, ordering within a column, deep links, search endpoints, per-candidate endpoint.

## 1. Facts (file:line)
- Routes: `api.go:139-140` leads routes, `return router` at :141. Insert H10 routes between.
- Plugin: fields `plugin.go:72-76`; multi-assign `plugin.go:104` (append `p.vacancies, p.applications` = `st, st`).
- Go models to copy: `store/funnels.go` (`normalizeFunnel` :46-69, `loadStages` :71, `ListFunnels` :97, `GetFunnel` :122, `CreateFunnel` :136, `stageHasLeads` :170, `PutFunnel` :182-250, `DeleteFunnel` :251); `store/leads.go` (`lockLeadRefs` :47-93, `ListLeads` :95, `CreateLead` :122, `PatchLead` :148, `DeleteLead` :178); `api_funnels.go` :13-130; `api_leads.go` :13-150.
- Go helpers: `teamAccess` (`api_projects.go:50-61`), `requireTeamUser` (`api_departments.go:55`, `""` passes), `validPathID` (`api_meta.go:48`), `decodeBodyLimit` (`api_issues.go:101`), `writeStoreError` (`api_projects.go:28`), `contactText` (`store/contacts.go:54`), `lockContactOrg` pattern (`store/contacts.go:92-117`), `notFoundIf`, `retryable`, 23505 → `ErrConflict`.
- Webapp models: `crm_store.ts` (`fetchAll` :39, `loadCrm` :54, `mutate` :63, `moveLead` :83, `leadColumns` :102); `components/leads_board.tsx` (FormDialog + `extraActions` :106-140, drag :204-240); `components/funnels_tab.tsx` (`FunnelDialog` :36-190, list :192-290); `components/customers_tab.tsx`; `components/crm_main.tsx` (TABS :18-22, loads :38-44); `client.ts:291-305`; `types.ts:399-446`; `people_store.ts` (`usePeople` → users, departments; `displayName` :88); `contacts_store.ts` (`useContacts`, `addContact` :72); `index.tsx:44-45` icons, :148-161 CRM block.
- Icons (all mapped): `account-multiple-plus-outline`, `plus`, `pencil-outline`, `trash-can-outline`, `chevron-up`, `chevron-down`, `close`, `magnify`, `account-outline`, `filter-variant`, `check-circle-outline`, `close-circle-outline`. NOT mapped (do not use): `briefcase*`, `account-search*`, `account-tie`, `account-check-outline`.

## 2. Migration `store/migrations/000009_recruiting.up.sql` (no BEGIN/COMMIT, no FKs)
```sql
CREATE TABLE wb_vacancies (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, title VARCHAR(255) NOT NULL, department_id VARCHAR(26) NOT NULL DEFAULT '', hiring_manager_id VARCHAR(26) NOT NULL DEFAULT '', status VARCHAR(8) NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')), created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE INDEX wb_vacancies_team ON wb_vacancies (team_id);
CREATE INDEX wb_vacancies_department ON wb_vacancies (department_id);
CREATE TABLE wb_vacancy_stages (id VARCHAR(26) PRIMARY KEY, vacancy_id VARCHAR(26) NOT NULL, name VARCHAR(64) NOT NULL, position INTEGER NOT NULL CHECK (position >= 0), create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE INDEX wb_vacancy_stages_vacancy ON wb_vacancy_stages (vacancy_id, position);
CREATE TABLE wb_applications (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, vacancy_id VARCHAR(26) NOT NULL, stage_id VARCHAR(26) NOT NULL, candidate_id VARCHAR(26) NOT NULL, status VARCHAR(8) NOT NULL DEFAULT 'active' CHECK (status IN ('active','hired','rejected')), created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE UNIQUE INDEX wb_applications_pair ON wb_applications (vacancy_id, candidate_id);
CREATE INDEX wb_applications_team ON wb_applications (team_id, create_at);
CREATE INDEX wb_applications_stage ON wb_applications (stage_id);
CREATE INDEX wb_applications_candidate ON wb_applications (candidate_id);
```
Store rules: trim text and validate with `contactText`/`validText` (rejects NUL). Ids pass `model.IsValidId`; times from `model.GetMillis()`.

## 3. API (base `/plugins/com.stickypigeon.workbench/api/v1`, snake_case, strict decode, 64 KiB body)
- `VacancyStage {id, vacancy_id, name, position}`
- `Vacancy {id, team_id, title, department_id, hiring_manager_id, status, stages (never null, by position), created_by, create_at, update_at}`
- `Application {id, team_id, vacancy_id, stage_id, candidate_id, status, created_by, create_at, update_at}`

| Method, path | Body | Success | Errors |
|---|---|---|---|
| GET `/teams/{team_id}/vacancies` | — | 200 Vacancy[] | 400, 403 |
| POST `/teams/{team_id}/vacancies` | `{title, department_id, hiring_manager_id, status, stages:[{name}]}` | 201 | 400 |
| PUT `/vacancies/{vacancy_id}` | `{title, department_id, hiring_manager_id, status, stages:[{id ("" = new), name}]}` full replace | 200 | 400 (incl. foreign/repeated stage id); 404; 409 (removed stage has applications) |
| DELETE `/vacancies/{vacancy_id}` | — | 204 (stages deleted in same tx) | 404; 409 (has applications) |
| GET `/teams/{team_id}/applications` | — | 200 Application[] | 400, 403 |
| POST `/teams/{team_id}/applications` | `{vacancy_id, candidate_id, stage_id, status}` | 201 | 400; 409 (already applied) |
| PATCH `/applications/{application_id}` | `{stage_id?, status?}` (`vacancy_id`/`candidate_id` → 400 via strict decode) | 200 | 400, 404 |
| DELETE `/applications/{application_id}` | — | 204 | 404 |

Check order: team routes `teamAccess` → decode → `requireTeamUser(hiring_manager,"hiring_manager")` → store → `writeStoreError`. By-id routes `validPathID` → load (404) → `teamAccess(row.TeamID)` (403).

## 4. Verify commands
- **V-GO-STORE:** `cd /g/saas-run/mattermost/workbench/server && export GOCACHE=G:/gocache GOTMPDIR=G:/gotmp GOFLAGS=-p=1 TMP=G:/gotmp TEMP=G:/gotmp && go vet ./... && go test ./store -count=1 -timeout 30m` (gofmt -l new/changed files only).
- **V-GO-API:** same env, `go vet ./... && go test . -count=1`
- **V-GO (heavy):** same env, `go vet ./... && go test ./... -count=1 -timeout 30m`
- **V-JEST `<pattern>`:** `cd /g/saas-run/mattermost/webapp && export PATH=/c/Users/vijay/AppData/Roaming/nvm/v24.11.1:$PATH TZ=UTC; npm run check-types -w workbench && npm run test -w workbench -- --ci <pattern>`
- **V-WEB (heavy):** `cd /g/saas-run/mattermost/webapp && export PATH=/c/Users/vijay/AppData/Roaming/nvm/v24.11.1:$PATH TZ=UTC; npm run check-types -w workbench && npm run check -w workbench && npm run test -w workbench -- --ci`
- **V-ICON (heavy):** `cd /g/saas-run/mattermost/webapp/channels && export PATH=/c/Users/vijay/AppData/Roaming/nvm/v24.11.1:$PATH TZ=UTC; npx jest --ci src/sp_icons/used_classes_mapped.test.ts`
- **V-MAP:** `cd /g/saas-run/mattermost && for f in 000009_recruiting.up.sql vacancies.go applications.go api_vacancies.go api_applications.go recruiting_store.ts recruiting_main.tsx pipeline_board.tsx vacancies_tab.tsx candidates_tab.tsx; do grep -q "$f" docs/codebase-map/workbench.md || echo "MISSING $f"; done; grep -q "registers nine products" docs/codebase-map/workbench.md && echo MAP-OK`
- Heavy steps one at a time. No `-race`, no webpack locally. Run `eslint --fix` from `webapp/workbench`. C: is nearly full: keep TMP/TEMP on G:.

## 5. Sub-tasks
| ID | Dev | Files | Deps | Verify |
|---|---|---|---|---|
| H10.1 | A | `store/migrations/000009_recruiting.up.sql`; pins in store tests | — | V-GO-STORE |
| H10.2 | A | `store/vacancies.go`, `store/departments.go` (DeleteDepartment only) | H10.1 | V-GO-STORE |
| H10.3 | A | `store/applications.go`, `store/contacts.go` (DeleteContact only) | H10.2 | V-GO-STORE |
| H10.4 | C | `api_vacancies.go`, `api.go`, `plugin.go` | H10.2 | V-GO-API |
| H10.5 | C | `api_applications.go`, `api.go`, `plugin.go` | H10.3, H10.4 | V-GO-API |
| H10.6 | D | `types.ts`, `client.ts` | — | V-JEST `client` |
| H10.7 | D | `recruiting_store.ts` | H10.6 | V-JEST `recruiting_store` |
| H10.8 | B | `components/pipeline_board.tsx` | H10.7 | V-JEST `pipeline_board` + V-ICON |
| H10.9 | C | `components/vacancies_tab.tsx` | H10.7 | V-JEST `vacancies_tab` + V-ICON |
| H10.10 | B | `components/candidates_tab.tsx` | H10.7 | V-JEST `candidates_tab` + V-ICON |
| H10.11 | D | `components/recruiting_main.tsx` | H10.8-H10.10 | V-JEST `recruiting_main` + V-ICON |
| H10.12 | D | `index.tsx` + product pins | H10.11 | V-WEB + V-ICON |
| H10.13 | B | `docs/codebase-map/workbench.md` | H10.5, H10.12 | V-MAP |

H10.1 and H10.12 exceed 5 files only through one-line pin edits that must land together (same as H9.1/H9.12).

### Exact edit notes
- **H10.1:** write §2 word for word. Pins: `[]int64{1..8}` → `{1..9}` at `store/meta_test.go:31,33`, `store/meta_edge_test.go:836`, `store/calendars_edge_test.go:585,609`, `store/refs_edge_test.go:511,522`, `store/contacts_hr_migration_test.go:42`, `store/funnels_edge_test.go:79`. `EqualValues(t, 8, max)` → `9` at `store/contacts_hr_migration_test.go:35` and `store/funnels_edge_test.go:82`. `int64(8)` → `int64(9)` at `store/docs_edge_test.go:1142`. Rename `TestFunnelMigrationIdempotentMax8` (`funnels_edge_test.go:73`) to `TestFunnelMigrationIdempotent`. Do NOT touch `meta_edge_test.go:843`, `docs_test.go:368`, `migrate_test.go:56/81/119` (synthetic). Grep for any other `8` pin the planner missed. AC: highest version 9; idempotent; CHECKs reject bad status and negative position; unique pair index rejects a second application.
- **H10.2 `store/vacancies.go`:** types `VacancyStage{ID, VacancyID, Name string; Position int}`, `Vacancy{ID, TeamID, Title, DepartmentID, HiringManagerID, Status string; Stages []*VacancyStage; CreatedBy string; CreateAt, UpdateAt int64}`. `normalizeVacancy` (copy the `normalizeFunnel` loop; don't edit funnels.go): title 1-255; status empty → open, else open/closed; stages 1-`maxStages`, names 1-64, unique by `strings.ToLower`. `lockVacancyDept(ctx, q, teamID, deptID)`: `""` passes, else `SELECT 1 FROM wb_departments WHERE id=$1 AND team_id=$2 FOR SHARE`, no row → invalid "department_id". `ListVacancies`: two queries (LIMIT 200, then stages `= ANY($1)`), never nil list or `Stages`. `GetVacancy` → `ErrNotFound`. `CreateVacancy` in one tx, positions 0..n-1. `PutVacancy(ctx, id, v)`: copy `PutFunnel` steps — `FOR UPDATE` → validate → dept lock → removed stage with an application (`SELECT 1 FROM wb_applications WHERE stage_id=$1 LIMIT 1`) → ErrConflict "stage has applications" → delete/update/insert stages → update row. `DeleteVacancy` tx: `FOR UPDATE` → any application → ErrConflict "vacancy has applications" → delete stages → delete vacancy. `departments.go` `DeleteDepartment`: after :261 add `UPDATE wb_vacancies SET department_id = '', update_at = $2 WHERE department_id = $1` on `tx`.
- **H10.3 `store/applications.go`:** types `Application{ID, TeamID, VacancyID, StageID, CandidateID, Status, CreatedBy string; CreateAt, UpdateAt int64}`, `ApplicationPatch{StageID, Status *string}`. `lockApplicationRefs`: vacancy with `team_id = a.TeamID` FOR SHARE (else invalid "vacancy_id"); stage with `vacancy_id = a.VacancyID` (else invalid "stage_id"); candidate = same-team `wb_contacts` with `kind='person'` FOR SHARE (else invalid "candidate_id"); status in set (empty → active). `ListApplications` (LIMIT 5000, never nil), `GetApplication`, `CreateApplication` (23505 → ErrConflict "candidate already applied to this vacancy"), `PatchApplication` (FOR UPDATE, merge, re-lock refs), `DeleteApplication`. `contacts.go` `DeleteContact`: change the org branch's closing `}` (:232) to `} else {` + `DELETE FROM wb_applications WHERE candidate_id = $1` on `tx` + `}`. Org branch text unchanged.
- **H10.4 `api_vacancies.go`:** `vacancyStore` interface, `withVacancies` (503 when nil), `vacancyAccess(w, r, id) *store.Vacancy`, `vacancyBody`, List/Create/Put/Delete. Create and Put call `requireTeamUser(w, teamID, body.HiringManagerID, "hiring_manager")`; `created_by` = `requestUser(r)`. `plugin.go`: field `vacancies vacancyStore` after `leads`; extend :104. `api.go` after :140: `va := p.withVacancies`; `/teams/{team_id}/vacancies` GET, POST; `/vacancies/{vacancy_id}` PUT, DELETE.
- **H10.5 `api_applications.go`:** `applicationStore`, `withApplications`, `applicationAccess`, List/Create/Patch/Delete. Field `applications applicationStore`. Routes `ap := p.withApplications`: `/teams/{team_id}/applications` GET, POST; `/applications/{application_id}` PATCH, DELETE.
- **H10.6:** `types.ts`: `VacancyStage`, `VacancyStatus = 'open'|'closed'`, `Vacancy`, `VacancyInput {title; department_id; hiring_manager_id; status; stages: Array<{id?: string; name: string}>}`, `ApplicationStatus = 'active'|'hired'|'rejected'`, `Application`, `ApplicationInput {vacancy_id; candidate_id; stage_id; status}`, `ApplicationPatch` (Partial of stage_id, status). `client.ts` after :305: `listVacancies`, `createVacancy`, `putVacancy`, `deleteVacancy`, `listApplications`, `createApplication`, `patchApplication`, `deleteApplication`; every id through `pathSeg`.
- **H10.7 `recruiting_store.ts`:** copy `crm_store.ts`. State `{teamId, vacancies, applications, loading, error}`. Exports `useRecruiting`, `getRecruitingState`, `loadRecruiting(teamId)` (stale-team guard), `saveVacancy(id | '', input)`, `removeVacancy`, `addApplication`, `editApplication`, `removeApplication`, `moveApplication(id, stageId)` (optimistic, rollback + error on reject, no-op same stage). Pure: `applicationColumns(vacancy, apps, status | 'all')` → `Array<{stage, applications}>` in stage order, that vacancy only; `applicationsForCandidate(apps, candidateId)`.
- **H10.8 `components/pipeline_board.tsx`:** copy `leads_board.tsx`. Toolbar: vacancy `<select>` (first by default; closed ones labelled "(closed)"), status filter (Active default, Hired, Rejected, All; `filter-variant`), "New application" (`plus`). Card: candidate name from `useContacts()` ("Unknown candidate" when missing), hired/rejected badge. Drag → `moveApplication`. Enter/click → `FormDialog` (stage, status) with Delete via `extraActions` + inline confirm. New-application dialog: candidate select (person contacts not already in this vacancy), stage select (first default), status select. Empty states: "No vacancies yet. Create one in the Vacancies tab." / "No candidates yet. Add one in the Candidates tab."
- **H10.9 `components/vacancies_tab.tsx`:** list title, department name, hiring manager `displayName`, status, stages joined ' > ', application count. New/Edit/Delete; Delete inline confirm; 409 in `ErrorBanner`. `VacancyDialog` in the same file copies `FunnelDialog`: title, department select (None + `usePeople().departments`), hiring manager select (None + users), status select, stage rows keeping ids; new vacancy starts with the four default rows; submit disabled while pending or any name blank.
- **H10.10 `components/candidates_tab.tsx`:** copy `customers_tab.tsx`. `contacts.filter((c) => c.kind === 'person')`, search (`magnify`) by name/email; columns name (`account-outline`), email, phone, active application count. "New candidate" → `FormDialog` (name required, email, phone) → `addContact({kind:'person', name, email, phone, organization_id:'', title:'', location:'', notes:''})`. Selected row lists `applicationsForCandidate`: vacancy title, stage name, status.
- **H10.11 `components/recruiting_main.tsx`:** copy `crm_main.tsx`. `<h2>` "Recruiting"; TABS Pipeline, Vacancies, Candidates; on team change `loadRecruiting`, `loadContacts`, `loadPeople`; one `ErrorBanner` with the first non-empty error.
- **H10.12 `index.tsx`:** `RecruitingIcon = () => <i className='icon icon-account-multiple-plus-outline'/>` after :45; register `'/recruiting'` 'Recruiting' `RecruitingMain` with the same 12 args as CRM, right after the CRM block. Pins: `index.test.tsx:28` 8→9; `index_edge.test.tsx:114,134,301` 8→9, :219 16→18, :220 `calls[8]`→`calls[9]`; `index_contacts_edge.test.tsx:43` 8→9; `index_crm_edge.test.tsx:46` 8→9, drop "and last" from the title at :44, replace :51 last-element check with `expect(bases[8]).toBe('/recruiting')` (and CRM stays at index 7); `store_resync_edge.test.ts:384` 8→9; `components/inbox_main.test.tsx:179` append `'/recruiting'`; `components/inbox_main_edge.test.tsx:533` "eight"→"nine", :538 8→9, :539 append `'Recruiting'`; `components/docs_main_edge.test.tsx:461` append `'/recruiting'`. Do NOT touch `docs_main_edge.test.tsx:146`, `docs_nav.test.tsx:172`, `store_meta_edge.test.ts:485`.
- **H10.13 map:** server rows `api_vacancies.go`, `api_applications.go`; store rows `migrations/000009_recruiting.up.sql`, `vacancies.go`, `applications.go`; update `contacts.go` row (person delete removes applications) and `departments.go` row (delete clears vacancy department); webapp line → "registers nine products (… CRM `/crm`, Recruiting `/recruiting`)"; rows `recruiting_store.ts`, `recruiting_main.tsx`, `pipeline_board.tsx`, `vacancies_tab.tsx`, `candidates_tab.tsx`.

### Guard ACs (checked, not edited)
- `danger_text_edge.test.tsx:292-297` stays 26/25: no new `sp.errorText`; reuse `ErrorBanner`.
- `components/workbench_text_time_icons_edge.test.tsx:662`: no `toLocale*String` in new files.
- Only §1 icons.
- Existing 100x rows stay green, especially `h9_org_delete_clears_leads`.

## 6. Queues
| Dev | Queue |
|---|---|
| A (store) | H10.1 → H10.2 → H10.3 |
| B (board, candidates, map) | H10.8, H10.10 (after H10.7) → H10.13 |
| C (API; owns api.go, plugin.go; vacancies UI) | H10.4 (after H10.2) → H10.9 (after H10.7) → H10.5 (after H10.3) |
| D (types, client, store, main, index, pins) | H10.6 → H10.7 → H10.11 → H10.12 |

Waves: 1 A H10.1 + D H10.6; 2 A H10.2 + D H10.7; 3 A H10.3 + C H10.4 + B H10.8; 4 C H10.9 + B H10.10, then C H10.5; 5 D H10.11; 6 D H10.12; 7 B H10.13; 8 H10.R.

## 7. Test-writer focus
- H10.1: idempotent; max 9; CHECKs; unique pair.
- H10.2: positions 0..n-1 after reorder; swapping two names in one PUT; case-insensitive duplicates invalid; 0/21 stages invalid; foreign/repeated stage id invalid; removed stage with applications → conflict, nothing changes; delete with applications → conflict; foreign department invalid; department delete clears in same tx; C collation sort; `Stages` never nil; NUL in title invalid.
- H10.3: foreign stage/vacancy/team, organization/foreign/missing candidate invalid; duplicate pair conflict; patch re-validates; person delete removes applications in same tx; org delete leaves applications (leads clearing still works); order create_at, id.
- H10.4/5: member 2xx; non-member 403; other team's row 403; malformed id 400 before store; unknown field 400; >64 KiB rejected; nil store 503; non-member manager 400; empty manager OK; patch with vacancy_id/candidate_id 400; duplicate 409.
- H10.6: `pathSeg` rejects `.`, `..`, `''`; writes send CSRF header.
- H10.7: stale-team guard; rollback; same-stage no-op; `applicationColumns` filters by vacancy and status, keeps stage order.
- UI: drag calls `moveApplication` once; Enter opens dialog; empty states; candidate select excludes applied; stage rows reorder and keep ids; four default stages; 409 in banner; no `toLocale*`/`sp.errorText`; icons mapped.
- H10.12: nine products, Recruiting at index 8, CRM at 7; called-twice registers 18.

## 8. H10.R
Run V-GO, V-WEB, V-ICON, V-MAP one at a time as whole suites. Push `ci/h10-recruiting` with the per-command vjk7989 token; draft PR on vjk7989/Sticky-Pegion per the template. Watch workbench-verify, Server CI, Independence, Web App CI, fork-verify. Nothing to github.com/stickypigeon (ADR-058).

## 9. H10.V100 rows (target 27 → 34)
| id | Guards |
|---|---|
| `h10-team-gate` | every vacancy/application handler calls `teamAccess`/`*Access` before any store call; no `isTeamAdmin` |
| `h10-stage-in-vacancy` | `lockApplicationRefs` checks the stage belongs to the vacancy; `PutVacancy` conflicts when a removed stage has applications |
| `h10-candidates-reuse-contacts` | no `wb_candidates` table; no `/candidates` route; `candidates_tab.tsx` filters `useContacts()` by `kind === 'person'` |
| `h10-person-delete-clears-applications` | `DeleteContact` deletes `wb_applications` on `tx` in the non-org branch before commit; org branch unchanged |
| `h10-one-application-per-candidate` | 000009 keeps the unique (vacancy_id, candidate_id) index; `CreateApplication` maps 23505 to `ErrConflict` |
| `h10-name-collate-c` | `ListVacancies` uses `ORDER BY lower(title) COLLATE "C", id` |
| `h10-no-interviews` | no `wb_interview*` table, `/interviews` route or interview type |

## 10. ADR candidates (123-129)
123 candidates are H8 person contacts, person delete removes applications; 124 per-vacancy stages, funnels not reused (D2, user); 125 vacancy/application model; 126 any team member (D1, user); 127 board copies the H9 leads board, dialog copies the funnel stage editor; 128 one `/recruiting` product, 9th, errorText 26/25; 129 one migration 000009, C collation.

## 11. Risks
5000-application cap truncates silently; a departed hiring manager shows a raw id; deleting a person in Contacts silently removes their applications; copied stage logic can drift from funnels; 8→9 pins are spread widely, so run whole suites; D is the critical path.
