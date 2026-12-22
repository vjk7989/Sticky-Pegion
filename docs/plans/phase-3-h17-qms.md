# Phase 3 H17 — Controlled documents (QMS)

Base: master c4b16c49, new branch `ci/h17-doc-control`. Server paths are relative to `workbench/server/`. Web paths are relative to `webapp/workbench/src/`. ADRs start at 180. The migration is 000015. `plugin.json` does not change. There is no new product, so the product count stays eleven.

## 0. Huly reference and the smallest slice
Roadmap text (`docs/plans/phase-3-huly.md:85`): "goal: regulated docs with approval; entities: controlled document, effective version, sign-off, training record; approval workflow, effective versions". It is rated L/XL, depends on H5, and its scope is "decided at wave planning". ADR-051 names the same four items (`architecture-record-document.md:443`).

Huly QMS (general knowledge, unverified, no code copied):
- document spaces with categories, templates and document codes
- roles for author, reviewer and approver, with separate review and approval steps
- major and minor versions, and planned effective dates
- change control, and training with questions and attempts

Our slice:
- Any existing document can be submitted for approval, which freezes a copy called a **release**.
- Named approvers sign it. When all have approved, it becomes the **effective version** and the previous one becomes superseded.
- Every current team member then confirms "I have read and understood this version". That is the training record.
- The document stays editable as the working draft for the next version.

Out of scope:
- document codes, categories, a separate reviewer step, major/minor versions
- scheduled effective dates, periodic review, reminders to people who have not confirmed, choosing or excluding readers
- quizzes, change requests, e-signature certificates, PDF or CSV export
- private teamspaces, live websocket updates of the panel, AI/MCP tools
- a team-wide register of controlled documents (first follow-up to offer)

## 1. User decisions (answered 2026-12-22: Q1 A, Q2 A, Q3 A, Q4 B)

| # | Question | Options | Answer |
|---|---|---|---|
| Q1 | Who has to approve a document before it becomes official? | **A** The author picks one or more approvers. All must approve, one rejection sends it back, and authors cannot approve their own document. **B** As A, but one approval is enough. **C** As A, but authors may approve their own. | **A** |
| Q2 | How does a person sign? | **A** One click; we record name, date and time. **B** They must also type their full name. **C** They must re-enter their password. | **A** |
| Q3 | When does an approved version become the official one? | **A** Immediately after the last approval; the old version stays official until then. **B** On a date the author chooses. | **A** |
| Q4 | Who must confirm they have read the new version? | **A** People the author picks each time. **B** Everyone in the team, always. **C** No reading confirmations. | **B** |

How Q4 = B works:
- "Everyone" means the team's current active, non-bot members, worked out live. That includes guests, the submitter and the approvers. An approval does not count as a reading confirmation.
- People who join later must confirm too. People who leave drop out of the "not yet confirmed" list, but their past confirmation stays on record.
- Each new effective version starts again from zero.

Defaults taken without asking (tell the user):
- It lives inside Documents, on any document.
- Any team member may submit and may read all releases, sign-offs and reading confirmations, matching ADR-030.
- The submitter or a team admin can withdraw a pending release. Only a team admin can retire an effective one.
- A document with a pending or effective release cannot be deleted.

## 2. Findings

**Documents today**
- **Versions cannot serve as effective versions.** `snapshotDoc` overwrites the latest row within 10 minutes for the same author and keeps only 50 (`store/docs.go:20-21,603-625`, ADR-031). Releases need their own immutable table.
- **Permissions:** any team member reads and writes every doc (ADR-030). `docAccess` (`api_docs.go:62-79`) does id 400 → load 404 → `teamAccess`.
- **Draft conflicts:** `base_version` mismatch → `ErrConflict` (`store/docs.go:509-516`). Submit reuses this idea with the doc's `version`.
- **Row lock:** `getDoc(ctx, q, id, true)` is `SELECT … FOR UPDATE OF d` and returns only live docs in live teamspaces (`store/docs.go:455-470`).
- **Delete:** `DeleteDoc` soft-deletes the subtree (`store/docs.go:629-674`, UPDATE at `:661`). `DocMeta` JSON is at `:49-63`.
- **Comments** exist (`api_doc_extras.go:77-175`), so H17 adds no review comments.

**Inbox**
- `AddDocItems` (`docs_notify.go:14-16`, `store/inbox.go:351-395`) needs no migration and has no item limit. It runs one INSERT per item inside one transaction, and one invalid item rejects the whole call. Large sets must therefore be split and must not run inside the request.
- The publish pattern is `docs_notify.go:107-114`; `snippetOf` is at `hooks.go:40`. `publishToUser` also starts one `forwardTelegram` goroutine per inbox item (`websocket.go:85-88`); it returns early when Telegram is off or the user has no linked chat (`telegram_notify.go:32-41`).
- Background pattern: `ghPushAsync` (`github_sync.go:15-27`), which uses a goroutine, `recoverHook` and a timeout context.
- The UI shows "title — snippet" and links to `/docs?doc=` (`components/inbox_main.tsx:101-102,154-156`). The client needs its own item per user (`store.ts:369-374`), so one team-wide event would not work.

**Server helpers**
- `isTeamAdmin` `permissions.go:18`; `writeStoreError` `api_projects.go:28`; `requestUser` `:44`; `teamAccess` `:50`.
- `decodeBodyLimit` `api_issues.go:101`; `validPathID` as used in `api_docs.go:44`.
- `GetUsersByIds` (`server/public/plugin/api.go:145`) checks approvers and resolves usernames.
- Team members come from `GetUsersInTeam(teamID, page, perPage)` (`api.go:176`), ordered by username. It includes deactivated users and bots, so filter `DeleteAt == 0 && !IsBot`. **Never use `GetUsers` with `InTeamId`**: it ignores the team filter (`server/channels/store/sqlstore/user_store.go:684-720`).
- `GetTeamStats` counts bots as active members (`server/channels/store/sqlstore/team_store.go:1134-1141`), so it is not used for totals.
- Wiring: field after `plugin.go:78`, assignment after `plugin.go:166`, routes after `api.go:157`, 503 wrapper pattern `api_qa_cases.go:34`.

**Web**
- `DocsMain` renders `DocEditor` inside `<main>` (`components/docs_main.tsx:150-202`, editor at `:166`).
- The TipTap extension list is at `components/doc_editor.tsx:259-264`.
- **Do not add a fourth aside tab.** `doc_aside.test.tsx:66,79-80` and `doc_aside_edge.test.tsx:647-662` pin exactly Comments/History/Links and "End = Links". The new UI goes above the editor.
- The three `docs_main*.test.tsx` files mock `../client` with `requireActual` (`docs_main.test.tsx:45`, `_edge:46`, `_tokens_edge:22`). A new fetch there must fail quietly.
- `listTeamUsers` `client.ts:252`; load pattern `issue_time.tsx:107-121`. `TeamUser` (`types.ts:350`) has no bot flag.
- `danger_text_edge.test.tsx:292-297` pins 26 `sp.errorText` uses, so use `ErrorBanner` from `components/hr_form_dialog.tsx:42`.
- Local day pattern: `components/qa_runs.tsx:25-30`.
- A refused doc delete already shows the server message (`components/docs_nav.tsx:204-211`), so the nav needs no change.

**Migration pins at 14 (10 files, all under `store/`)**
- `calendars_edge_test.go:585,609`
- `contacts_hr_migration_test.go:35,42`
- `docs_edge_test.go:1142`
- `funnels_edge_test.go:79,82`
- `inventory_migration_test.go:21`
- `meta_edge_test.go:836`
- `meta_test.go:31,33`
- `recruiting_migration_test.go:21`
- `refs_edge_test.go:511,522`
- `rooms_migration_test.go:21`

`qa_cases_test.go:28` uses `Contains` and is not a pin.

## 3. Design (Q1 A, Q2 A, Q3 A, Q4 B)

### 3.1 Migration `store/migrations/000015_doc_control.up.sql`
```sql
CREATE TABLE wb_doc_releases (id VARCHAR(26) PRIMARY KEY, doc_id VARCHAR(26) NOT NULL REFERENCES wb_docs(id), number INTEGER NOT NULL DEFAULT 0, status VARCHAR(10) NOT NULL DEFAULT 'review' CHECK (status IN ('review','effective','superseded','rejected','withdrawn','retired')), title VARCHAR(256) NOT NULL, content JSONB NOT NULL, change_note VARCHAR(500) NOT NULL DEFAULT '', submitted_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, effective_at BIGINT NOT NULL DEFAULT 0, closed_by VARCHAR(26) NOT NULL DEFAULT '', closed_at BIGINT NOT NULL DEFAULT 0);
CREATE INDEX wb_doc_releases_doc ON wb_doc_releases (doc_id, create_at);
CREATE UNIQUE INDEX wb_doc_releases_one_review ON wb_doc_releases (doc_id) WHERE status = 'review';
CREATE UNIQUE INDEX wb_doc_releases_one_effective ON wb_doc_releases (doc_id) WHERE status = 'effective';
CREATE UNIQUE INDEX wb_doc_releases_number ON wb_doc_releases (doc_id, number) WHERE number > 0;
CREATE TABLE wb_doc_signoffs (release_id VARCHAR(26) NOT NULL REFERENCES wb_doc_releases(id) ON DELETE CASCADE, user_id VARCHAR(26) NOT NULL, role VARCHAR(8) NOT NULL, state VARCHAR(8) NOT NULL, note VARCHAR(500) NOT NULL DEFAULT '', signed_at BIGINT NOT NULL DEFAULT 0, PRIMARY KEY (release_id, user_id, role), CHECK ((role = 'approver' AND state IN ('pending','approved','rejected')) OR (role = 'reader' AND state = 'read')));
```
Approver rows are created as `pending` at submit. Reader rows exist only after a person has confirmed, so readers have no pending state.

A document counts as controlled when it has at least one release. There is no flag on `wb_docs`.

### 3.2 Store `store/doc_control.go`
Types (snake_case JSON):
- `DocRelease{ID, DocID, TeamID, Number, Status, Title, ChangeNote, SubmittedBy, CreateAt, EffectiveAt, ClosedBy, ClosedAt, Approvers, Approved, Confirmed int, MyAction string}`.
  - `Confirmed` is the number of reader rows. There is no member total here, so the list route never loads the team.
  - `MyAction` is `approve` (status review and my approver row is pending), `read` (status effective and I have **no** reader row) or empty.
- `DocSignoff{UserID, Role, State, Note, SignedAt}`
- `DocReleaseDetail{Release *DocRelease; Content json.RawMessage; Signoffs []DocSignoff}` (`Signoffs` holds approvers only)
- `DocReleaseInput{DocID, UserID string; Version int64; ChangeNote string; ApproverIDs []string}`

Functions:
- `SubmitDocRelease(ctx, in) (*DocRelease, error)`, one transaction:
  - lock the doc; `Version` ≠ doc version → `ErrConflict`
  - copy title and content from `wb_docs`; note trimmed, ≤500 runes
  - approver ids valid and deduplicated, 1..20, not the submitter; else `ErrInvalid`
  - an existing review release → `ErrConflict`
- `ListDocReleases(ctx, docID, userID) ([]*DocRelease, error)`: no content; review and effective first, then `create_at DESC, id`; `LIMIT 100`; empty list `[]`. The doc must be live, else `ErrNotFound`.
- `GetDocRelease(ctx, id, userID) (*DocReleaseDetail, error)`: live doc only. Approver sign-offs ordered by user_id.
- `ListDocReaders(ctx, releaseID) ([]DocSignoff, error)`: reader rows ordered by `signed_at, user_id`; empty list `[]`.
- `SignDocRelease(ctx, id, userID, decision, note) (*DocRelease, error)`: lock the **doc row first**, then re-read the release.
  - Unknown decision, or reject with an empty note → `ErrInvalid`. Wrong status → `ErrConflict`.
  - `approve` or `reject` needs status review and my approver row. No row → `ErrNotFound`; already signed → `ErrConflict`.
  - `read` needs status effective. It runs `INSERT … ON CONFLICT DO NOTHING`; 0 rows inserted means already confirmed → `ErrConflict`. The store does not check team membership; the API does.
  - A rejection sets status `rejected`, `closed_by` and `closed_at`.
  - The last approval first sets the old effective release to `superseded`, then this one to `effective` with `number = max(number)+1` and `effective_at = now`.
- `CloseDocRelease(ctx, id, userID, expected) (*DocRelease, error)`: lock the doc row. Status ≠ `expected` → `ErrConflict`. `review` → `withdrawn`; `effective` → `retired`.

`store/docs.go` `DeleteDoc`: **after** the soft-delete UPDATE at `:661` and in the same transaction, if any deleted id has a `review` or `effective` release, return `ErrConflict` "withdraw or retire the controlled document first". The rollback restores everything. Checking after the UPDATE closes the race with a concurrent submit.

No function updates `title` or `content` of a release. `PatchDoc`, `store.Doc` and `DocMeta` JSON are unchanged.

### 3.3 API `api_doc_control.go`
Interface `docControlStore`, field `p.docControl`, wrapper `withDocControl` (503), strict 32 KiB bodies.

| Method, path | Body | Success |
|---|---|---|
| GET `/docs/{doc_id}/releases` | — | 200 `{releases, can_admin}` |
| POST `/docs/{doc_id}/releases` | `{version, change_note, approver_ids}` | 201 release |
| GET `/doc-releases/{release_id}` | — | 200 `{release, content, signoffs, usernames}` |
| GET `/doc-releases/{release_id}/readers` | — | 200 `{total, missing, confirmed, usernames}` |
| POST `/doc-releases/{release_id}/sign` | `{decision: approve\|reject\|read, note?}` | 200 release |
| POST `/doc-releases/{release_id}/close` | — | 200 release |

- **Access:** doc routes use `docAccess`. Release routes do bad id 400 → load 404 → `teamAccess(release.team_id)`. This is also the membership check for `read`.
- **Submit:** all approvers must be active, non-bot team members (`GetUsersByIds` + `HasPermissionToTeam`), else 400.
- **Sign:** always as the caller; the body has no user id.
- **Close:** a review release needs the submitter or a team admin, an effective one needs a team admin, else 403; any other status → 409. Pass the status just checked as `expected`.
- **`usernames`:** a map of user id → username for every id in that response, because the web app may not have the profiles loaded.
- **Readers route:**
  - `confirmed` is every reader row, including people who have since left.
  - `total` is the number of current members, and `missing` is the ids of current members with no row. The UI shows "`total − missing` of `total`".
  - If the release is not effective, `total` is 0 and `missing` is `[]`, because comparing an old version with today's team would mislead.
  - A failed member lookup → 500, never a partial list.

Member lookup: one helper `eachTeamMemberPage(teamID, fn)` in `api_doc_control.go`.
- It calls `GetUsersInTeam` in pages of 200 until a page holds fewer than 200 **raw** rows, and only then filters out deactivated users and bots.
- It has no page cap, so the total is never silently wrong. The readers route also removes duplicate ids, because a rename during paging can shift a row.
- Only the readers route and the background notice use it. A team of 5,000 needs 26 queries when someone opens the readers list, and none when a document is opened.

Notices (`docs_notify.go`):
- `notifyDocUsers(ctx, docID, teamID, actorID, text, userIDs)` skips the actor, calls `AddDocItems` once and sends one `inbox_item` event per user. It only logs failures.
- **On submit** (in the request, at most 20 people): "Approval requested" to the approvers.
- **On rejection** (in the request): "Release rejected" to the submitter.
- **When a version becomes effective** (background): "Version N is official. Please read and confirm it" to the whole team except the last approver, who sees the button at once. The submitter gets this instead of a separate "approved" notice.
- The background send is `notifyTeamToReadAsync`, a goroutine with `recoverHook` and a 5 minute timeout, as in `ghPushAsync`. It calls a plain `notifyTeamToRead` so tests can run it directly. Each page of 200 is one `AddDocItems` call and its events, then the next page. A failed insert is logged and the next page continues; a failed member lookup is logged and stops the send. There are no retries.

There are no other websocket events and no activity entries.

### 3.4 Webapp
- `types.ts`: `DocReleaseStatus`, `DocRelease`, `DocSignoff`, `DocReleaseDetail`, `DocReaders`.
- `client.ts`: `listDocReleases`, `submitDocRelease`, `getDocRelease`, `getDocReaders`, `signDocRelease`, `closeDocRelease` (pattern `client.ts:377-401`).
- `components/doc_release_form.tsx` `DocReleaseForm({docId, teamId, userId, onDone, onCancel})`:
  - change note, "Filter people" input, one checkbox group "Approvers" without the current user
  - fixed line: "Everyone in the team will be asked to read and confirm the new version."
  - Submit is disabled until one approver is ticked
  - sends the doc's `version` from `getDocs()`; a 409 shows the server message in `ErrorBanner` and keeps the input
- `components/doc_control.tsx` `DocControl({docId, teamId, userId})`:
  - No releases: one small "Submit for approval" button.
  - Otherwise a one-line bar, for example "Version 2 effective since 2026-12-22 · The text below is the working draft". It also shows "Waiting for approval (1 of 2)" when pending, and "Please read and confirm" when `my_action` is `read`.
  - "Details" opens a section with the selected release (effective by default, else the newest), the approvals with names and dates, the release list, and the allowed buttons: Approve, Reject (note required), "I have read and understood this version", Withdraw, Retire (inline confirm).
  - "Reading confirmations (N)" is a closed toggle showing `confirmed`. Opening it calls `getDocReaders` and shows "X of Y team members have confirmed", the names still missing, and the confirmed names with dates. For a version that is no longer effective it shows only the confirmed names.
  - The user must open the release text before Approve or the reading button is enabled.
  - Release text renders in a read-only TipTap editor (`editable: false`, same StarterKit, TaskList and TaskItem) inside class `wb-doc-editor`.
  - Refetch after every action, including the readers list if it is open. A failed list load renders nothing; a failed readers load shows muted "Reading confirmations are unavailable."
- `components/docs_main.tsx`: `<DocControl key={docId} …/>` above `DocEditor`.
- `doc_aside.tsx`, `doc_editor.tsx`, `docs_nav.tsx` and `docs_store.ts` do not change.
- `sp` tokens only, no new icons, no new `sp.errorText`, no `toLocale*String`/`toISOString`.

## 4. Verify commands
Env as H16 (`GOCACHE=G:/gocache GOTMPDIR=G:/gotmp GOFLAGS=-p=1 TMP=G:/gotmp TEMP=G:/gotmp`); throwaway Postgres (hand-off Gotchas). One heavy command at a time across all agents.
- V-GO-RUN `<re>`: `cd /g/saas-run/mattermost/workbench/server && go vet ./... && go test . -count=1 -run '<re>'`; `gofmt -l` on touched files is empty.
- V-STORE-RUN `<re>`: `cd /g/saas-run/mattermost/workbench/server && go test ./store -count=1 -run '<re>'`.
- V-STORE (CI): `go vet ./... && go test ./store -count=1 -timeout 20m`.
- V-JEST `<pattern>`: `cd /g/saas-run/mattermost/webapp && export PATH=/c/Users/vijay/AppData/Roaming/nvm/v24.11.1:$PATH TZ=UTC TMP=G:/gotmp TEMP=G:/gotmp TMPDIR=G:/gotmp; npm run check-types -w workbench && npm run test -w workbench -- --ci --maxWorkers=2 --cacheDirectory=G:/gotmp/jestcache <pattern>`.
- V-WEB (CI): check-types + check + whole workbench jest.
- V-IND: `python -m pytest branding/tests -q && python branding/check_independence.py`.
- V-MAP-H17: `cd /g/saas-run/mattermost && for f in 000015_doc_control store/doc_control.go api_doc_control.go doc_control.tsx doc_release_form.tsx; do grep -q "$f" docs/codebase-map/workbench.md || echo "MISSING $f"; done; grep -c "registers eleven products" docs/codebase-map/workbench.md` prints no MISSING and `1`.

## 5. Tasks

| ID | Dev | Files (≤5) | Deps | Size | Verify |
|---|---|---|---|---|---|
| H17.1 | A | `store/migrations/000015_doc_control.up.sql`, `store/doc_control.go` (types, submit, list, get, readers), `store/doc_control_test.go` | — | L | V-STORE-RUN `DocControl` |
| H17.2 | A | `store/doc_control.go` (sign, close), `store/doc_control_sign_test.go`, `store/docs.go` (delete guard) | .1 | L | V-STORE-RUN `DocControl\|Doc.*Delete\|Delete.*Doc` |
| H17.3 | B | pins 14→15: `calendars_edge`, `contacts_hr_migration`, `docs_edge`, `funnels_edge`, `inventory_migration` `_test.go` | .1 | S | V-STORE-RUN `Migrat\|Version\|Schema` |
| H17.4 | B | pins 14→15: `meta_edge`, `meta`, `recruiting_migration`, `refs_edge`, `rooms_migration` `_test.go` | .3 | S | V-STORE-RUN `Migrat\|Version\|Schema`; V-STORE in CI |
| H17.5 | C | `types.ts`, `client.ts`, `client_doc_control.test.ts` | — | M | V-JEST `client_doc_control` |
| H17.6 | B | `api_doc_control.go`, `api_doc_control_test.go`, `api.go`, `plugin.go` | .2 | L | V-GO-RUN `DocControl` |
| H17.7 | B | `docs_notify.go`, `api_doc_control.go`, `doc_control_notify_test.go` | .6 | M | V-GO-RUN `DocControl\|Notify\|Doc` |
| H17.8 | C | `components/doc_release_form.tsx`, `components/doc_release_form.test.tsx` | .5 | M | V-JEST `doc_release_form\|danger_text\|style_tokens` |
| H17.9 | C | `components/doc_control.tsx`, `components/doc_control.test.tsx` | .8 | L | V-JEST `doc_control\|danger_text\|style_tokens` |
| H17.10 | A | `components/docs_main.tsx`, `components/docs_main_control.test.tsx` | .9 | S | V-JEST `docs_main\|doc_aside\|doc_editor\|danger_text` |
| H17.11 | A | `docs/codebase-map/workbench.md` | .7, .10 | S | V-MAP-H17 |
| H17.T1 | test-writer | `store/doc_control_edge_test.go` | .2 | M | V-STORE-RUN `DocControl` |
| H17.T2 | test-writer | `api_doc_control_edge_test.go` | .7 | M | V-GO-RUN `DocControl` |
| H17.T3 | test-writer | `client_doc_control_edge.test.ts`, `components/doc_release_form_edge.test.tsx`, `components/doc_control_edge.test.tsx` | .10 | M | V-JEST `doc_control\|doc_release_form` |
| H17.R | orchestrator | whole suites, push, draft PR, CI | all | — | V-STORE (CI), V-GO-RUN `.`, V-WEB, V-IND, V-MAP-H17 |
| H17.V100 | 1 agent | `verify/h17_doc_control_*.check.mjs` | .R | M | `100x verify run` |

**Points:** A 8 (.1 → .2 → .10 → .11), B 7 (.3 → .4 → .6 → .7), C 7 (.5 → .8 → .9).

**File ownership:** A owns `store/doc_control.go`, `store/docs.go`, `docs_main.tsx`. B owns `api.go`, `plugin.go`, `api_doc_control.go`, `docs_notify.go` and all pins. C owns `types.ts`, `client.ts` and both new components. No file is in two queues.

**Waves:**
1. A.1, C.5
2. A.2, B.3-.4, C.8 (T1 after A.2)
3. B.6-.7, C.9 (T2 after B.7)
4. A.10 → T3 → A.11 → R → V100

`.10` goes to A for balance although it depends on C. Run only one Go store test at a time. Commit .1-.4 together.

**Guard ACs (every task):**
- Product count stays eleven. `store.Doc`, `DocMeta` and `PatchDoc` unchanged.
- `danger_text_edge` stays 26/25. No `toLocale*String`/`toISOString` in new files. `sp` tokens only, no new icons, LF endings.
- Pins move only in .3/.4. `plugin.json` and `manifest_test.go` unchanged. Existing `doc_aside*`, `doc_editor*`, `docs_nav*` and `docs_main*` tests untouched and green. All existing 100x rows stay green.

**Task ACs:**
- **.1** Release text is unchanged after the draft is edited. A stale `version`, or a second submit while one is pending → conflict. 0 or 21 approvers, or the submitter as approver → invalid. Duplicate ids are stored once. Submit creates no reader rows. `MyAction` is `read` for any user without a reader row on an effective release. The CHECK refuses a reader row with state `pending`.
- **.2**
  - The first of two approvals keeps status review; the last makes it effective and supersedes the old one. Two last approvals at the same time give exactly one effective release.
  - Numbers run 1, 2, 3 with no gap after a rejection.
  - Nobody can confirm reading before the release is effective or after it is superseded or retired. A second confirmation → conflict and still one row; two at the same time → one success, one conflict. The submitter and an approver can confirm. A new effective version starts with 0 confirmations and the old rows stay.
  - Reject without a note → invalid.
  - Deleting a doc, or its parent, with a review or effective release → conflict and nothing is deleted. Deleting after retire works.
- **.6**
  - Routes, status codes and rights exactly as §3.3. Unknown body fields 400 (including `reader_ids`). Nil store 503. Non-member 403. Deleted doc 404.
  - The list and detail routes never call `GetUsersInTeam`.
  - Readers route: a full first page of 200 containing bots still loads page 2. Bots and deactivated users are in neither `total` nor `missing`. A person who left stays in `confirmed` with a username. A member lookup error → 500.
- **.7** Only the three notices; never to the actor. An inbox failure still returns 200 or 201. The team notice does not delay the sign response, makes one `AddDocItems` call per page, skips bots and deactivated users, and goes on after a failed insert. The submitter gets it; a rejection sends no team notice. Existing mention notices unchanged.
- **.8** One picker only; the current user is not offered. The "Everyone in the team" line is shown. The request has no `reader_ids`. Filtering keeps ticked people. A failed submit keeps the input.
- **.9** Buttons appear only for `my_action`, the submitter or an admin. Approve and the reading button stay disabled until the release text has loaded. `getDocReaders` is called only when the toggle is opened. Names come from `usernames`. A failed list load shows nothing: no alert, no unhandled rejection.
- **.10** The bar shows only when a doc is selected and remounts per doc. The editor and aside behave as before.

## 6. ADR candidates
- **180** H17 scope: Q1 A, Q2 A, Q3 A, Q4 B, and the defaults; out-of-scope list in §0.
- **181** A release is an immutable snapshot in `wb_doc_releases`, separate from `wb_doc_versions` (throttled, overwritten, capped at 50). A doc is controlled when it has a release; there is no flag on `wb_docs` or in `DocMeta`.
- **182** Release states, at most one review and one effective per doc (partial unique indexes). The number is assigned only when effective, so rejections leave no gaps.
- **183** Approvals and training records share `wb_doc_signoffs` (role approver or reader). All approvers must approve, one rejection closes, and the submitter cannot approve. Required readers are the team's current active, non-bot members, computed live from `GetUsersInTeam` and never stored. This includes guests, the submitter and the approvers. A reader row is written only when the person confirms, and the primary key allows one per release. Signing is a click by the logged-in user, not a certified e-signature.
- **184** Every control write locks the doc row first, and `DeleteDoc` checks for active releases after its UPDATE. Docs with a review or effective release cannot be deleted.
- **185** H17 writes inbox items through the existing `doc` kind (unlike ADR-171/178). The "please read" notice goes to the whole team from a background goroutine, 200 people at a time, with no retry. The bar on the document, not the inbox item, is the reliable reminder. No other events.
- **186** The UI is a bar above the editor, not a fourth aside tab or a product. The draft stays editable during review.

## 7. 100x rows (H17.V100)
h17-doc-control-team-member-only, h17-doc-control-strict-bodies, h17-doc-control-release-immutable, h17-doc-control-submit-version-checked, h17-doc-control-one-review-one-effective, h17-doc-control-all-approvers-required, h17-doc-control-no-self-approval, h17-doc-control-approver-cap, h17-doc-control-sign-as-self-only, h17-doc-control-reject-needs-note, h17-doc-control-numbers-without-gaps, h17-doc-control-read-only-when-effective, h17-doc-control-one-confirmation-per-person, h17-doc-control-readers-live-members, h17-doc-control-list-never-loads-team, h17-doc-control-retire-admin-only, h17-doc-control-delete-blocked, h17-doc-control-doc-json-unchanged, h17-doc-control-notices-best-effort, h17-doc-control-team-notice-paged-in-background, h17-doc-control-not-a-product, h17-doc-control-no-new-errortext.

## 8. Risks
- **Not a compliance claim.** Click-to-sign suits general quality processes. Nobody has checked it against ISO 9001 or 21 CFR Part 11, so do not advertise compliance.
- **Readers land on the draft.** Inbox and doc links open the editor. The bar must say clearly that the text below is the working draft.
- **Autosave gap.** The editor saves about 1 s after the last edit. The server freezes the last saved text, so approvers should read the frozen copy (enforced in .9).
- **An approver who leaves the team** blocks a release. The submitter or an admin withdraws and resubmits.
- **Bots in the approver list.** `TeamUser` has no bot flag, so a bot may be offered as approver and then refused with 400. Bots never count as readers.
- **Large teams.** In a team of 5,000, each new effective version writes about 5,000 inbox rows and sends about 5,000 events, in 25 batches after the approver's click has returned. A plugin restart during the send loses the remaining notices. Those people still see the bar when they open the document.
- **Telegram.** Each notice is also forwarded to users who linked Telegram, in bursts of up to 200. Telegram limits bulk sending (general knowledge, roughly 30 messages a second), so some messages may be refused. They are logged and not retried; the inbox item is unaffected.
- **People who join later** get no inbox notice for versions that are already effective. They count as missing and see the bar on the document.
- **System admins outside the team** may pass the team permission check. If one confirms, the record is kept but does not change the "X of Y" count.
- **Notice fatigue.** Every new version asks everyone again, even for a typo fix. This follows from Q4 = B.
- **Layout.** `<main>` scrolls and the editor is `height: 100%` (`docs_main.tsx:24-31`, `doc_editor.tsx:49`), so the bar may cause a second scrollbar. Check it in the preview.
- **Storage.** Each release copies up to about 1 MiB and is never pruned. This is intended.
- `./store` is red between .1 and .4: commit together and verify .1/.2 with `-run DocControl`.
- Low disk and memory: V-STORE and V-WEB run in CI only.

---

**Not verified**
- All Huly QMS behaviour, and the current H16 CI state.
- That the read-only TipTap view renders in jsdom. The existing editor tests suggest it will.
- That the `-run` pattern in .3/.4 reaches every pin. It is copied from H16.3, so V-STORE in CI is the real gate.
- No tests or builds were run; this was read-only planning.
