# Phase 3 H9: CRM / Leads plan (2026-12-19)

Same structure, sizing and verify style as `docs/plans/phase-3-h8-contacts.md`. Base master f7446d96, branch `ci/h9-crm`. Server paths are relative to `workbench/server/`, web paths to `webapp/workbench/src/`.

## 0. Decisions
| Question | Decision |
|---|---|
| Customers | Reuse H8 `wb_contacts` rows with `kind='organization'`; no new table. A lead's `customer_id` is `""` or an organization in the same team. `DeleteContact` (`store/contacts.go:215-238`) also runs `UPDATE wb_leads SET customer_id=''` when deleting an organization, in the same tx (as ADR-113). |
| Board | New `components/leads_board.tsx` copying the Tracker pattern; no shared component (`IssueBoard` is tied to the tracker store). Copy the column layout, HTML5 drag (`issue_board.tsx` 159-215) and the optimistic move with rollback (102-130). Keyboard: Enter on a card opens the lead dialog, which has a Stage select. |
| Product | One `/crm` product "CRM", icon `icon-chart-line`, registered 8th after Contacts, tabs Leads (board), Customers, Funnels. Local tab state, no deep links. |
| Permissions | **User decision (2026-12-19): any team member** reads and manages leads, funnels and customers (team gate `teamAccess`, as H8 contacts). |
| Migration | One `000008_crm` with `wb_funnels`, `wb_funnel_stages`, `wb_leads`. |
| Money | **User decision (2026-12-19): none in H9.** No value or currency columns. |
| Stages | Ordered by integer `position` (0..n-1), edited as one ordered list through `PUT /funnels/{id}`; array index = position. Stage-name uniqueness per funnel (case-insensitive) checked in Go, no unique index. Removing a stage with leads → 409. Deleting a funnel with leads → 409. |
| Lead | `title`, `funnel_id` (immutable), `stage_id` (in that funnel), `customer_id`, `owner_id` (team member; `""` on create = requester), `status` (`open`/`won`/`lost`, independent of stage). Hard deletes. No websocket; client reloads after its own changes. |
| Sorts | Funnels `ORDER BY lower(name) COLLATE "C", id`. Stages `ORDER BY funnel_id, position`. Leads `ORDER BY create_at, id`. Caps: funnels 200, leads 5000. |

Non-goals: Gmail threads, automation, forecasting, approvals, custom fields, money, websocket events, a per-customer endpoint, ordering within a column, moving a lead to another funnel, search endpoints, deep links.

## 1. Facts (file:line)
- Routes: `api.go:132-135` (time-off block ends :134, `return router` :135; insert between).
- Plugin fields `plugin.go:63-70`; store wiring is one multi-assign at `plugin.go:98` — append `p.funnels, p.leads` and `st, st`.
- Helpers: `teamAccess` (`api_projects.go:50-61`, 503 when `p.store==nil`), `requireTeamUser(w, teamID, userID, what)` (`api_departments.go:55`, `""` passes), `requireTeamAdmin` (:66), `validPathID` (`api_meta.go:48`), `decodeBodyLimit` (`api_issues.go:101`), `writeStoreError` (`api_projects.go:28`), `requestUser(r)`. Load-by-id pattern: `contactAccess` (`api_contacts.go:34-50`) with `withContacts` (:22).
- Store: `invalid`/`validText` (`store/projects.go:69-78`), `notFoundIf` (`store/meta.go:108`), 23505 → ErrConflict in `metaErr` (`store/meta.go:100-106`), `retryable`. Org check pattern: `lockContactOrg` (`store/contacts.go:92-117`, `FOR SHARE`).
- Webapp: `client.ts` `request`, `pathSeg` (:81), contacts calls (:283-289). `contacts_store.ts` `useContacts`, `loadContacts`, `addContact` (:34-76). `people_store.ts` `usePeople`, `loadPeople`, `displayName(u)`. `hr_form_dialog.tsx` `FormDialog` (text/date/textarea/select), `ErrorBanner`. `useCurrentTeamId` from `components/tracker_main`. Tab shell: `contacts_main.tsx:18-72`. Registration `index.tsx:132-145`.
- Icons already mapped (use only these): `chart-line, plus, pencil-outline, trash-can-outline, chevron-up, chevron-down, magnify, close, office-building-outline, account-outline, filter-variant, check-circle-outline, close-circle-outline`.

## 2. Migration `store/migrations/000008_crm.up.sql` (no BEGIN/COMMIT, no FKs)
```sql
CREATE TABLE wb_funnels (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, name VARCHAR(128) NOT NULL, created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE UNIQUE INDEX wb_funnels_name ON wb_funnels (team_id, lower(name));
CREATE TABLE wb_funnel_stages (id VARCHAR(26) PRIMARY KEY, funnel_id VARCHAR(26) NOT NULL, name VARCHAR(64) NOT NULL, position INTEGER NOT NULL CHECK (position >= 0), create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE INDEX wb_funnel_stages_funnel ON wb_funnel_stages (funnel_id, position);
CREATE TABLE wb_leads (id VARCHAR(26) PRIMARY KEY, team_id VARCHAR(26) NOT NULL, funnel_id VARCHAR(26) NOT NULL, stage_id VARCHAR(26) NOT NULL, customer_id VARCHAR(26) NOT NULL DEFAULT '', title VARCHAR(255) NOT NULL, owner_id VARCHAR(26) NOT NULL, status VARCHAR(8) NOT NULL DEFAULT 'open' CHECK (status IN ('open','won','lost')), created_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE INDEX wb_leads_team ON wb_leads (team_id, create_at);
CREATE INDEX wb_leads_stage ON wb_leads (stage_id);
CREATE INDEX wb_leads_customer ON wb_leads (customer_id);
```
Store rules: trim text, `validText` (rejects NUL). Funnel name 1-128 runes, stage name 1-64, 1-20 stages, lead title 1-255. Ids `model.IsValidId`, times `model.GetMillis()`.

## 3. API (base `/plugins/com.stickypigeon.workbench/api/v1`, snake_case, strict decode, 64 KiB body)
- `FunnelStage {id, funnel_id, name, position}`; `Funnel {id, team_id, name, stages (never null, by position), created_by, create_at, update_at}`.
- `Lead {id, team_id, funnel_id, stage_id, customer_id, title, owner_id, status, created_by, create_at, update_at}`.

| Method, path | Body | Success | Errors |
|---|---|---|---|
| GET `/teams/{team_id}/funnels` | — | 200 Funnel[] | 400, 403 |
| POST `/teams/{team_id}/funnels` | `{name, stages:[{name}]}` | 201 | 400 (name, 0 or >20 stages, duplicate stage name); 409 name used |
| PUT `/funnels/{funnel_id}` | `{name, stages:[{id ("" = new), name}]}` full replace | 200 | 400 (foreign/repeated stage id, duplicate name); 404; 409 stage has leads / name used |
| DELETE `/funnels/{funnel_id}` | — | 204 (stages deleted in tx) | 404; 409 funnel has leads |
| GET `/teams/{team_id}/leads` | — | 200 Lead[] | 400, 403 |
| POST `/teams/{team_id}/leads` | `{title, funnel_id, stage_id, customer_id, owner_id, status}` | 201 | 400 (funnel not in team, stage not in funnel, customer not an org of the team, owner not member, bad status) |
| PATCH `/leads/{lead_id}` | `{title?, stage_id?, customer_id?, owner_id?, status?}` (no funnel_id) | 200 | 400, 404 |
| DELETE `/leads/{lead_id}` | — | 204 | 404 |

Check order: team routes `teamAccess` → decode → `requireTeamUser(owner,"owner")` → store → `writeStoreError`. By-id routes `validPathID` → load (404) → `teamAccess(row.TeamID)` (403).

## 4. Verify commands
- V-GO-STORE: `cd /g/saas-run/mattermost/workbench/server && export GOCACHE=G:/gocache GOTMPDIR=G:/gotmp GOFLAGS=-p=1 && go vet ./... && go test ./store -count=1` (gofmt -l on new/changed files only; old files show CRLF)
- V-GO-API: same with `go test . -count=1`
- V-GO (heavy): same with `go test ./... -count=1`
- V-JEST `<pattern>`: `cd /g/saas-run/mattermost/webapp && export PATH=/c/Users/vijay/AppData/Roaming/nvm/v24.11.1:$PATH TZ=UTC; npm run check-types -w workbench && npm run test -w workbench -- --ci <pattern>`
- V-WEB (heavy): `... npm run check-types -w workbench && npm run check -w workbench && npm run test -w workbench -- --ci`
- V-ICON (heavy): `cd /g/saas-run/mattermost/webapp/channels && export PATH=/c/Users/vijay/AppData/Roaming/nvm/v24.11.1:$PATH TZ=UTC; npx jest --ci src/sp_icons/used_classes_mapped.test.ts`
- Heavy steps run one at a time through the Haiku runner. No `-race`, no webpack locally.

## 5. Sub-tasks
| ID | Dev | Files | Deps | Verify |
|---|---|---|---|---|
| H9.1 | A | `store/migrations/000008_crm.up.sql`; pins in `store/meta_test.go`, `meta_edge_test.go`, `calendars_edge_test.go`, `refs_edge_test.go`, `contacts_hr_migration_test.go`, `docs_edge_test.go` | — | V-GO-STORE |
| H9.2 | A | `store/funnels.go` | H9.1 | V-GO-STORE |
| H9.3 | A | `store/leads.go`, `store/contacts.go` (DeleteContact only) | H9.2 | V-GO-STORE |
| H9.4 | C | `api_funnels.go`, `api.go`, `plugin.go` | H9.2 | V-GO-API |
| H9.5 | C | `api_leads.go`, `api.go`, `plugin.go` | H9.3, H9.4 | V-GO-API |
| H9.6 | D | `types.ts`, `client.ts` | — | V-JEST `client` |
| H9.7 | D | `crm_store.ts` | H9.6 | V-JEST `crm_store` |
| H9.8 | B | `components/leads_board.tsx` | H9.7 | V-JEST `leads_board` + V-ICON |
| H9.9 | C | `components/funnels_tab.tsx` | H9.7 | V-JEST `funnels_tab` + V-ICON |
| H9.10 | B | `components/customers_tab.tsx` | H9.7 | V-JEST `customers_tab` + V-ICON |
| H9.11 | D | `components/crm_main.tsx` | H9.8-H9.10 | V-JEST `crm_main` + V-ICON |
| H9.12 | D | `index.tsx` + product pins | H9.11 | V-WEB + V-ICON |
| H9.13 | A | `docs/codebase-map/workbench.md` | H9.5, H9.12 | every new file in the map; "eight products" |

### Exact edit notes
- **H9.1:** write §2 verbatim. `[]int64{1..7}` → `{1..8}` at `meta_test.go:31,33`, `meta_edge_test.go:836`, `calendars_edge_test.go:585,609`, `refs_edge_test.go:511,522`, `contacts_hr_migration_test.go:42`. `int64(7)` → `int64(8)` at `docs_edge_test.go:1142`; `EqualValues(t, 7, max)` → `8` at `contacts_hr_migration_test.go:35`. Do NOT touch `meta_edge_test.go:843` or `docs_test.go:368` (timestamp / doc version). AC: max version 8; migration idempotent.
- **H9.2 `store/funnels.go`:** types `FunnelStage{ID, FunnelID, Name string; Position int}`, `Funnel{ID, TeamID, Name string; Stages []*FunnelStage; CreatedBy string; CreateAt, UpdateAt int64}`. `ListFunnels(ctx, teamID)` = 2 queries (funnels sorted; then `wb_funnel_stages WHERE funnel_id = ANY($1) ORDER BY funnel_id, position`), never nil, Stages never nil. `GetFunnel` (ErrNotFound). `CreateFunnel` one tx, positions 0..n-1. `PutFunnel(ctx, id, name, stages)` tx: `FOR UPDATE` (404) → validate (name, 1-20, names unique via `strings.ToLower`, each non-empty id is a current stage of this funnel, once) → removed stage with a lead (`SELECT 1 FROM wb_leads WHERE stage_id=$1 LIMIT 1`) → ErrConflict "stage has leads" → delete removed → update kept (name, position, update_at) → insert new (`model.NewId()`) → update funnel. `DeleteFunnel` tx: `FOR UPDATE` → any lead → ErrConflict "funnel has leads" → delete stages → delete funnel. 23505 → ErrConflict "funnel name already used".
- **H9.3 `store/leads.go`:** `Lead{ID, TeamID, FunnelID, StageID, CustomerID, Title, OwnerID, Status, CreatedBy string; CreateAt, UpdateAt int64}`, `LeadPatch{Title, StageID, CustomerID, OwnerID, Status *string}`. `ListLeads` (sorted, `LIMIT 5000`, never nil), `GetLead`, `CreateLead`, `PatchLead(ctx, id, LeadPatch)`, `DeleteLead`. Helper `lockLeadRefs(ctx, q, l)`: funnel `team_id = l.TeamID` (`FOR SHARE`, else invalid "funnel_id"); stage `funnel_id = l.FunnelID` (else invalid "stage_id"); customer `""` or same-team `kind='organization'` contact (else invalid "customer_id"); owner valid id; status in set. Patch: `FOR UPDATE`, merge, re-run `lockLeadRefs`. In `store/contacts.go` `DeleteContact`, inside `if kind == ContactOrganization` (:225-229) add `UPDATE wb_leads SET customer_id = '', update_at = $2 WHERE customer_id = $1`.
- **H9.4 `api_funnels.go`:** `funnelStore` interface, `withFunnels` (503 when nil), `funnelAccess(w, r, id) *store.Funnel`, `handleListFunnels`, `handleCreateFunnel`, `handlePutFunnel`, `handleDeleteFunnel`. `plugin.go`: field `funnels funnelStore` after `timeOff`, extend :98. `api.go` before `return router`: `fu := p.withFunnels`; `/teams/{team_id}/funnels` GET, POST; `/funnels/{funnel_id}` PUT, DELETE. `created_by` = `requestUser(r)`.
- **H9.5 `api_leads.go`:** `leadStore`, `withLeads`, `leadAccess`, List/Create/Patch/Delete. Create: empty owner → requester; `requireTeamUser(w, teamID, owner, "owner")`; empty status → `open`. Patch: `owner_id` present must be non-empty and pass `requireTeamUser`. Field `leads leadStore`. Routes `le := p.withLeads`; `/teams/{team_id}/leads` GET, POST; `/leads/{lead_id}` PATCH, DELETE.
- **H9.6:** `types.ts`: `FunnelStage`, `Funnel`, `FunnelInput {name; stages: Array<{id?: string; name: string}>}`, `Lead`, `LeadStatus = 'open'|'won'|'lost'`, `LeadInput {title; funnel_id; stage_id; customer_id; owner_id; status}`, `LeadPatch` (Partial of title/stage_id/customer_id/owner_id/status). `client.ts`: `listFunnels(teamId)`, `createFunnel(teamId, input)`, `putFunnel(id, input)`, `deleteFunnel(id)`, `listLeads(teamId)`, `createLead(teamId, input)`, `patchLead(id, patch)`, `deleteLead(id)`; every id through `pathSeg`; style of :283-289.
- **H9.7 `crm_store.ts`:** shape of `contacts_store.ts`. State `{teamId, funnels, leads, loading, error}` (error cleared on success). Exports `useCrm`, `getCrmState`, `loadCrm(teamId)` (both lists, stale-team guard), `saveFunnel(id | '', input)` (create or put, then reload), `removeFunnel`, `addLead`, `editLead`, `removeLead`, `moveLead(id, stageId)` (optimistic; rollback + error on reject; same stage no-op). Pure: `leadColumns(funnel, leads, status: LeadStatus | 'all')` → `Array<{stage, leads}>` in stage order, only that funnel's leads; `leadsForCustomer(leads, customerId)`.
- **H9.8 `components/leads_board.tsx`:** toolbar: funnel `<select>` (first by default), status filter (Open default / Won / Lost / All, `filter-variant`), "New lead" (`plus`). Columns from `leadColumns` with counts. Card: title, customer name or "No customer", owner `displayName`, won/lost badge. Drag → `moveLead`. Enter/click → `FormDialog` (title, customer select None + orgs, stage, owner, status) + Delete with inline confirm (`trash-can-outline`). Empty: "No funnels yet. Create one in the Funnels tab."
- **H9.9 `components/funnels_tab.tsx`:** list funnels (name, stages in order, lead count) with New / Edit / Delete (inline confirm; 409 in `ErrorBanner`). Own dialog in the file: name input, stage rows (name, up/down `chevron-up`/`chevron-down`, remove `close`, add `plus`), keeps stage `id`. Submit disabled while pending or a name is blank.
- **H9.10 `components/customers_tab.tsx`:** organizations from `useContacts()`, search (`magnify`), columns name (`office-building-outline`), email, phone, open leads count. "New customer" → `FormDialog` (name required, email, phone) → `addContact({kind:'organization', …})`. Selecting a row shows `leadsForCustomer`: title, funnel, stage, status, owner.
- **H9.11 `components/crm_main.tsx`:** `<h2>` "CRM", tablist Leads | Customers | Funnels (copy `contacts_main.tsx`). On team change: `loadCrm`, `loadContacts`, `loadPeople`. One `ErrorBanner` with the first non-empty error.
- **H9.12 `index.tsx`:** `CrmIcon = () => <i className='icon icon-chart-line'/>`; `registerProduct('/crm', <CrmIcon/>, 'CRM', '/crm', CrmMain, null, null, true, false, true, undefined, true)` after Contacts. Pins: `index.test.tsx:28` 7→8; `index_edge.test.tsx:114,134,301` 7→8; `index_contacts_edge.test.tsx:43` 7→8 (title :41 "registered 7th, exactly once"; any "last" assertion checks `calls[7]` is `/crm`); `store_resync_edge.test.ts:384` 7→8; `components/inbox_main.test.tsx:179` append `'/crm'`; `components/inbox_main_edge.test.tsx:533,538` "eight", 8; `components/docs_main_edge.test.tsx:461` append `'/crm'`.

### Guard ACs (not edited)
- `danger_text_edge.test.tsx` stays 26/25: no new `sp.errorText` (reuse `ErrorBanner`).
- No `toLocale*String` in new files (24h scan).
- Only §1 icons (V-ICON).

## 6. Queues
| Dev | Queue |
|---|---|
| A (store, map) | H9.1 → H9.2 → H9.3 → H9.13 |
| B (board, customers) | H9.8 → H9.10 (after H9.7) |
| C (API, owns api.go/plugin.go; funnels UI) | H9.4 (after H9.2) → H9.5 → H9.9 |
| D (types/client/store, crm_main, index, product pins) | H9.6 → H9.7 → H9.11 → H9.12 |

## 7. Test-writer focus
- H9.1: idempotent; CHECK rejects bad status / negative position; max version 8.
- H9.2: positions 0..n-1 after reorder; swapping two names in one PUT works; duplicate names any case → invalid; 0 or 21 stages → invalid; foreign stage id → invalid; removing a stage with leads → conflict, nothing changes; delete with leads → conflict; duplicate funnel name any case → conflict; C-collation order; Stages never nil.
- H9.3: stage from another funnel, funnel from another team, customer person/other team/missing → invalid; patch re-validates; deleting an org clears `customer_id` in the same tx, a person does not; order create_at, id; NUL in title → invalid.
- H9.4/H9.5: member writes 2xx; non-member 403; other team's row 403; malformed id 400 before store; unknown field 400; >64 KiB rejected; nil store 503; owner not member 400; empty owner = requester; patch `owner_id:""` 400; patch with `funnel_id` 400.
- H9.6: pathSeg rejects `.`, `..`, `''`; CSRF header on writes.
- H9.7: stale-team guard; moveLead rollback; same-stage no-op; `leadColumns` filters funnel/status, keeps stage order.
- UI: drag calls moveLead once; Enter opens dialog; empty states; stage rows reorder and keep ids; 409 shown; no toLocale*/sp.errorText; icons mapped.
- H9.12: eight products, CRM last, Contacts 7th.

## 8. H9.R
V-GO, V-WEB, V-ICON one at a time; push `ci/h9-crm`; draft PR on vjk7989/Sticky-Pegion; watch workbench-verify, Independence, Web App CI. Nothing to github.com/stickypigeon.

## 9. H9.V100 candidates
`h9-team-gate`, `h9-stage-in-funnel`, `h9-org-delete-clears-leads`, `h9-name-collate-c`, `h9-customers-reuse-contacts`, `h9-errortext-26`.

## 10. ADR candidates
116 customers are H8 org contacts; 117 stages replaced as one ordered list, 409 with leads; 118 lead model, no money (user); 119 permissions any team member (user); 120 board copies Tracker pattern; 121 one `/crm` product, errorText 26/25; 122 one migration 000008.

## 11. Risks
5000-lead cap truncates silently; departed owner shows a raw id; deleting a contact in `/contacts` clears lead customers; D's queue is the critical path; unlisted guards (full suites before push).
