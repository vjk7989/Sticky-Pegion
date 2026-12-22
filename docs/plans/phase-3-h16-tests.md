# Phase 3 H16 — Test management

Base: master 2ab8bc17, branch `ci/h16-tests`. Server paths are relative to `workbench/server/`. Web paths are relative to `webapp/workbench/src/`. ADRs start at 173. The migration is 000014. `plugin.json` does not change. If U1=A there is no new product and the product count stays eleven.

## 0. Huly reference and the smallest slice
Huly Testing (from memory, no code copied): test project → nested suites → cases (title, rich-text steps, type, priority, review status, assignee); test plans; runs with one result per case (Untested/Blocked/Passed/Failed, assignee, comments, linked issues).

Our slice: test assets live inside a Tracker project; flat suites; cases with a title and plain-text steps; a run is a snapshot of the picked cases with one result per case (status, note, one linked issue); "Create issue" from a result.

Out of scope: test plans, nested suites, case type/priority/review/assignee, run assignees, rich text, attachments, websocket live updates, inbox or activity entries, AI/MCP tools, GitHub sync, export, cross-project reports, results on the issue panel.

## 1. User decisions (answered 2026-12-22: U1 A, U2 A, U3 A, U4 A, U5 A, U6 A)

| # | Question | Options | Recommendation |
|---|---|---|---|
| U1 | Where does test management live? | **A** Fifth Tracker view "Tests" per project (hides FilterBar like Time). **B** A 12th product "Testing". | **A** |
| U2 | Entities | **A** Flat suites → cases, runs → results, no plans. **B** A + nested suites. **C** A + test plans. | **A** |
| U3 | Test case fields | **A** Title (≤256) + steps (plain text ≤4000). **B** A + type, priority, review status. **C** B + assignee. | **A** |
| U4 | Run contents | **A** Snapshot at start (results copy suite name, case title, steps). **B** Live. | **A** |
| U5 | Result ↔ issue | **A** Link one issue by number from the same project, unlink, or "Create issue". **B** Link only. **C** A + "Test results" on the issue panel. | **A** |
| U6 | Who changes things | **A** Any team member. **B** A, but only a team admin deletes suites and runs. | **A** |

If U1=B these guards trip: `index.test.tsx:28`, `index_contacts_edge.test.tsx:43`, `index_crm_edge.test.tsx:46`, `index_edge.test.tsx:114,134,301`, `index_recruiting_edge.test.tsx:46-48`, `inbox_main_edge.test.tsx:533-538`, `store_resync_edge.test.ts:384`, map text "registers eleven products" (`workbench.md:108`), the no-new-icon and product-count guards, 100x `h15-time-view-not-a-product` and earlier rows pinning eleven products.

## 2. Findings
- Migration pins at 13 (10 files): `store/calendars_edge_test.go:585,609`, `contacts_hr_migration_test.go:35,42`, `docs_edge_test.go:1142`, `funnels_edge_test.go:79,82`, `inventory_migration_test.go:21`, `meta_edge_test.go:836`, `meta_test.go:31,33`, `recruiting_migration_test.go:21`, `refs_edge_test.go:511,522`, `rooms_migration_test.go:21`. `time_test.go:21` uses `Contains` (not a pin).
- Wiring: store field after `plugin.go:74-75`, assignment after `plugin.go:162`, routes after `api.go:148`, 503 wrapper `api_time.go:26-34`, strict JSON `decodeBody(w, r, v, true)` at `api_issues.go:97-105`.
- Access: `projectAccess` (`api_projects.go:141-162`). Child entity: invalid id 400 → load 404 → `projectAccess(entity.ProjectID)` (as H15 PATCH `/time/{id}`).
- Issues are soft-deleted (`store/issues.go:37,448`) and never move projects. `client.createIssue` at `client.ts:104`; default status pattern `issue_list.tsx:70`.
- Tracker view: `type View` `tracker_main.tsx:83`, `VIEW_NAMES` `:85`, `readView` `:89-92`, buttons `:372`, Time branch hiding FilterBar `:385-392`.
- Go naming: `qa` file prefix, `TestQA…` test functions (`-run QA`).
- `danger_text_edge.test.tsx:292` pins 26 `sp.errorText` uses: Failed is a text label, action errors use `ErrorBanner`.

## 3. Design (recommended U1-U6)

### 3.1 Migration `store/migrations/000014_qa.up.sql`
```sql
CREATE TABLE wb_test_suites (id VARCHAR(26) PRIMARY KEY, project_id VARCHAR(26) NOT NULL REFERENCES wb_projects(id) ON DELETE CASCADE, name VARCHAR(128) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE INDEX wb_test_suites_project ON wb_test_suites (project_id);
CREATE TABLE wb_test_cases (id VARCHAR(26) PRIMARY KEY, suite_id VARCHAR(26) NOT NULL REFERENCES wb_test_suites(id) ON DELETE CASCADE, project_id VARCHAR(26) NOT NULL REFERENCES wb_projects(id) ON DELETE CASCADE, title VARCHAR(256) NOT NULL, steps TEXT NOT NULL DEFAULT '' CHECK (char_length(steps) <= 4000), created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE INDEX wb_test_cases_project ON wb_test_cases (project_id);
CREATE TABLE wb_test_runs (id VARCHAR(26) PRIMARY KEY, project_id VARCHAR(26) NOT NULL REFERENCES wb_projects(id) ON DELETE CASCADE, name VARCHAR(128) NOT NULL, created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL);
CREATE INDEX wb_test_runs_project ON wb_test_runs (project_id, create_at);
CREATE TABLE wb_test_results (id VARCHAR(26) PRIMARY KEY, run_id VARCHAR(26) NOT NULL REFERENCES wb_test_runs(id) ON DELETE CASCADE, case_id VARCHAR(26) REFERENCES wb_test_cases(id) ON DELETE SET NULL, suite_name VARCHAR(128) NOT NULL, case_title VARCHAR(256) NOT NULL, steps TEXT NOT NULL DEFAULT '', status VARCHAR(8) NOT NULL DEFAULT 'untested' CHECK (status IN ('untested','passed','failed','blocked')), note VARCHAR(500) NOT NULL DEFAULT '', issue_id VARCHAR(26) REFERENCES wb_issues(id) ON DELETE SET NULL, updated_by VARCHAR(26) NOT NULL DEFAULT '', update_at BIGINT NOT NULL);
CREATE INDEX wb_test_results_run ON wb_test_results (run_id);
```

### 3.2 Store
`store/qa_cases.go`
- Types `TestSuite{ID, ProjectID, Name, CreateAt, UpdateAt}`, `TestCase{ID, SuiteID, ProjectID, Title, Steps, CreatedBy, CreateAt, UpdateAt}`, `TestCasePatch{Title, Steps *string}`; snake_case JSON.
- `ListTests(ctx, projectID)` → `(suites, cases, truncated, err)`: suites by `name COLLATE "C", id`; cases by `title COLLATE "C", id` `LIMIT 2001` (2000 + truncated); empty lists `[]`.
- `CreateTestSuite`: trimmed name 1..128 runes else `ErrInvalid`; insert only for a live project else `ErrNotFound`.
- `GetTestSuite`, `RenameTestSuite`, `DeleteTestSuite` (cascades cases; results keep snapshots).
- `CreateTestCase`: title 1..256 runes, steps ≤4000 runes, `CreatedBy` set; `ProjectID` from the suite; no suite → `ErrNotFound`.
- `GetTestCase`, `PatchTestCase` (same validation; empty patch unchanged; real change bumps `update_at`), `DeleteTestCase`.

`store/qa_runs.go`
- Types `TestRun{ID, ProjectID, Name, CreatedBy, CreateAt}`, `TestRunSummary{TestRun; Counts{Untested, Passed, Failed, Blocked}}`, `TestResult{ID, RunID, ProjectID, CaseID, SuiteName, CaseTitle, Steps, Status, Note, IssueID, IssueNumber, UpdatedBy, UpdateAt}` (`IssueNumber` 0 when unlinked or the issue is soft-deleted), `TestResultPatch{Status, Note *string; IssueNumber *int64}`.
- `CreateTestRun(ctx, run, suiteIDs)`: name 1..128; empty `suiteIDs` = all suites; a suite from another project → `ErrInvalid`; 0 or >1000 cases → `ErrInvalid`; live project else `ErrNotFound`; one transaction (run + results copied from cases joined to suites).
- `ListTestRuns`: newest 200, `create_at DESC, id`, counts via `COUNT(*) FILTER`.
- `GetTestRun` → summary + results ordered `suite_name COLLATE "C", case_title COLLATE "C", id`; issue number via `LEFT JOIN wb_issues … delete_at=0`.
- `DeleteTestRun`, `GetTestResult` (with `ProjectID`).
- `PatchTestResult(ctx, id, patch, userID)`: status in the set; note ≤500 runes trimmed; `IssueNumber` 0 clears; >0 looked up in the run's project, live only, else `ErrInvalid`; real change sets `updated_by`, `update_at`.
- Errors as `store/projects.go:115-121`.

### 3.3 API
Interface `qaStore` (in `api_qa_cases.go`; .7 adds run methods), field `p.qa`, wrapper `withQA` (503), strict bodies, `projectAccess` on the path or loaded entity's project.

| Method, path | Body | Success |
|---|---|---|
| GET `/projects/{project_id}/tests` | — | 200 `{suites, cases, truncated}` |
| POST `/projects/{project_id}/test-suites` | `{name}` | 201 suite |
| PATCH `/test-suites/{suite_id}` | `{name}` | 200 suite |
| DELETE `/test-suites/{suite_id}` | — | 204 |
| POST `/test-suites/{suite_id}/cases` | `{title, steps}` | 201 case |
| PATCH `/test-cases/{case_id}` | `{title?, steps?}` | 200 case |
| DELETE `/test-cases/{case_id}` | — | 204 |
| GET `/projects/{project_id}/test-runs` | — | 200 `{runs}` |
| POST `/projects/{project_id}/test-runs` | `{name, suite_ids?}` | 201 TestRunSummary |
| GET `/test-runs/{run_id}` | — | 200 `{run, results}` |
| DELETE `/test-runs/{run_id}` | — | 204 |
| PATCH `/test-results/{result_id}` | `{status?, note?, issue_number?}` | 200 result |

400 bad id/body/`ErrInvalid`; 404 missing; 403 non-member. No websocket events, inbox, activity, GitHub sync or AI tools.

### 3.4 Webapp
- `types.ts`: `TestSuite`, `TestCase`, `ProjectTests`, `TestStatus`, `TestRunSummary`, `TestResult`, `TestRunDetail`.
- `client.ts`: 12 calls (`getProjectTests`, `createTestSuite`, `renameTestSuite`, `deleteTestSuite`, `createTestCase`, `patchTestCase`, `deleteTestCase`, `listTestRuns`, `createTestRun`, `getTestRun`, `deleteTestRun`, `patchTestResult`), pattern `client.ts:367-377`.
- `components/qa_cases.tsx` `QaCases({project})`: suites with New/Rename/Delete (inline confirm naming N cases); cases with New/Edit/Delete; steps `pre-wrap`; truncated notice "Showing the first 2000 cases"; failed load = muted "Tests are unavailable." (no `role=alert`); action errors `ErrorBanner`.
- `components/qa_runs.tsx` `QaRuns({project, statuses})`: run list (name, `YYYY-MM-DD` via `pad`, counts); New run (name + suite checkboxes, all checked); open run grouped by suite with title, Steps toggle, Status select, note saved on blur, issue cell (`IDENT-n` + Unlink, or number + Link, or Create issue → `createIssue(project.id, {title: 'Failed: ' + case_title (≤256 runes), description: steps + note, status_id: statuses[0].id})` then patch; disabled with no statuses); delete run with inline confirm.
- `components/qa_view.tsx` `QaView({project, statuses})`: Cases / Runs toggles (`aria-pressed`).
- `tracker_main.tsx`: `View` + `'tests'`, `VIEW_NAMES.tests = 'Tests'`, `readView` accepts it, button list adds it; tests view hides FilterBar and issue views and renders `<QaView key={selected.id} …/>`.
- `sp` tokens only, no new icons, no new `sp.errorText`, no `toLocale*String`/`toISOString`.

## 4. Verify commands
Env as H15 (`GOCACHE=G:/gocache GOTMPDIR=G:/gotmp GOFLAGS=-p=1 TMP=G:/gotmp TEMP=G:/gotmp`); throwaway Postgres (hand-off Gotchas).
- V-GO-RUN `<re>`: `cd /g/saas-run/mattermost/workbench/server && go vet ./... && go test . -count=1 -run '<re>'`; `gofmt -l` touched files empty.
- V-STORE-RUN `<re>`: `go test ./store -count=1 -run '<re>'`.
- V-STORE (CI): `go vet ./... && go test ./store -count=1 -timeout 20m`.
- V-JEST `<pattern>`: `cd /g/saas-run/mattermost/webapp && export PATH=/c/Users/vijay/AppData/Roaming/nvm/v24.11.1:$PATH TZ=UTC TMP=G:/gotmp TEMP=G:/gotmp TMPDIR=G:/gotmp; npm run check-types -w workbench && npm run test -w workbench -- --ci --maxWorkers=2 --cacheDirectory=G:/gotmp/jestcache <pattern>`.
- V-WEB: check-types + check + whole workbench jest.
- V-IND: `python -m pytest branding/tests -q && python branding/check_independence.py`.
- V-MAP-H16: every new file named in `docs/codebase-map/workbench.md`, and "registers eleven products" still present.

## 5. Tasks

| ID | Dev | Files (≤5) | Deps | Size | Verify |
|---|---|---|---|---|---|
| H16.1 | A | `store/migrations/000014_qa.up.sql`, `store/qa_cases.go`, `store/qa_cases_test.go` | — | L | V-STORE-RUN `QA` |
| H16.2 | D | `store/qa_runs.go`, `store/qa_runs_test.go` | .1 | L | V-STORE-RUN `QA` |
| H16.3 | A | pins: calendars_edge, contacts_hr_migration, docs_edge, funnels_edge, inventory_migration | .1 | S | V-STORE-RUN `Migrat\|Version\|Schema` |
| H16.4 | A | pins: meta_edge, meta, recruiting_migration, refs_edge, rooms_migration | .3 | S | V-STORE (CI) |
| H16.5 | C | `types.ts`, `client.ts`, `client_qa.test.ts` | — | M | V-JEST `client_qa` |
| H16.6 | B | `api_qa_cases.go`, `api_qa_cases_test.go`, `api.go`, `plugin.go` | .1 | L | V-GO-RUN `QA` |
| H16.7 | B | `api_qa_runs.go`, `api_qa_runs_test.go`, `api.go` | .6, .2 | L | V-GO-RUN `QA` |
| H16.8 | C | `components/qa_cases.tsx`, `components/qa_cases.test.tsx` | .5 | L | V-JEST `qa_cases\|danger_text\|style_tokens` |
| H16.9 | D | `components/qa_runs.tsx`, `components/qa_runs.test.tsx` | .5 | L | V-JEST `qa_runs\|danger_text\|style_tokens` |
| H16.10 | C | `components/qa_view.tsx`, `components/qa_view.test.tsx`, `components/tracker_main.tsx` | .8, .9 | M | V-JEST `qa_\|tracker_\|time_report\|filters_edge\|danger_text\|style_tokens` |
| H16.11 | A | `docs/codebase-map/workbench.md` | .4, .7, .10 | S | V-MAP-H16 |
| H16.R | orchestrator | whole suites, push, draft PR, CI | all | — | V-STORE (CI), V-GO-RUN, V-WEB, V-IND, V-MAP-H16 |
| H16.V100 | 1 agent | `verify/h16_qa_*.check.mjs` | .R | M | `100x verify run` |

Queues: A .1 → .3 → .4 → .11; B .6 → .7 (owns `api.go`, `plugin.go`); C .5 → .8 → .10 (owns `types.ts`, `client.ts`, `tracker_main.tsx`); D .2 → .9. Waves: (1) A.1, C.5, D.2 (verifies after .1); (2) A.3-.4, B.6, C.8, D.9; (3) B.7, C.10; (4) A.11 → R → V100. Commit .1-.4 together.

Guard ACs (every task): product count stays eleven; `store.Issue` and issue JSON unchanged; `danger_text_edge` 26/25; no `toLocale*String`/`toISOString` for local days; `sp` tokens only; no new icons; LF endings; pins move only in .3/.4; `plugin.json`, `manifest_test.go`, V-IND unchanged; 88 100x rows stay green; `issue_aside*` and `tracker_deeplink*` tests untouched and green.

Extra ACs: .2 — 0 or >1000 cases 400; suite from another project 400; deleted case keeps its result snapshot with empty `case_id`; issue from another project or soft-deleted 400; soft-deleted linked issue reads `issue_number` 0. .10 — stored view `'tests'` restored; Tests hides FilterBar; other views unchanged.

## 6. ADR candidates
- 173 H16 scope (U1-U6); out of scope list in §0.
- 174 Tests is a fifth Tracker view, not a product.
- 175 A run is a snapshot; 1..1000 cases; `case_id` NULL on case delete.
- 176 One issue per result, by number, in the run's project; soft-deleted reads unlinked; Create issue uses the existing route then a patch.
- 177 Rights: any team member via `projectAccess`.
- 178 No ws/inbox/activity; caps 2000 cases (truncated) and 200 runs.
- 179 `project_id` copied onto cases; `qa` file prefix.

## 7. 100x rows (H16.V100)
h16-qa-team-member-only, h16-qa-strict-bodies, h16-qa-name-title-bounds, h16-qa-steps-4000, h16-qa-run-snapshot-survives-case-delete, h16-qa-run-case-bounds, h16-qa-run-suites-same-project, h16-qa-status-enum, h16-qa-issue-link-same-project, h16-qa-deleted-issue-unlinked, h16-qa-create-issue-via-existing-route, h16-qa-list-caps, h16-qa-no-ws-or-inbox, h16-qa-view-not-a-product, h16-qa-no-new-errortext.

## 8. Risks
- `_test.go` name clash: `qa` and `TestQA` prefixes.
- Postgres collation differs locally: `COLLATE "C"` or letter-only title sets.
- `./store` red between .1 and .4: commit together; verify .1/.2 with `-run QA`.
- Create issue is two calls: on patch failure show "Issue KEY-n created but not linked"; no rollback.
- Low disk: V-STORE and V-WEB in CI, one heavy job at a time.
