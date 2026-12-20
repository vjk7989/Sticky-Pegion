# Phase 3 H13b — GitHub two-way issue sync

Base: master 5ea0c430, branch `ci/h13b-github`. Server paths are relative to `workbench/server/`; web paths to `webapp/workbench/src/`. ADRs start at 150. Migration 000012. `plugin.json` is unchanged (tokens are per project, in the DB).

## 1. User decisions (2026-12-20, final)
- G1 Two-way sync of title, description, open/closed ↔ Tracker status category.
- G2 One Tracker project ↔ one GitHub repo, unique in both directions server-wide.
- G3 A team admin connects with a fine-grained PAT with **Issues + Webhooks read/write** on one repo (user chose the Webhooks permission so the plugin manages the webhook). Stored encrypted; never returned to clients.
- G4 No backfill. **Link-on-touch**: an issue on either side links the first time it is created or changed after connecting (user's choice; reconnect can duplicate previously linked issues — documented).
- G5 Deletes and transfers only drop the link.
- Out of scope: comments, labels, assignees, milestones, PRs. Calendar sync stays in the backlog.

## 2. Findings
- Issues/projects are soft-deleted (`store/issues.go:448-461`, `store/projects.go:180-191`), so FK cascades never fire normally; Tracker delete drops the link explicitly in `handleDeleteIssue` (`api_issues.go:265-278`). `DeleteProject` has no API caller.
- One create path (`api_issues.go:83`). Outbound hooks at `api_issues.go:87-89` (create), `:255-261` (patch), `:274-276` (delete).
- `CreateIssue` needs a valid `CreatedBy` (`store/issues.go:170`): inbound uses `wb_github_repos.connected_by`.
- Title 1-256 runes trimmed; description valid UTF-8, no NUL (`store/issues.go:88-97`, `store/projects.go:69-74`).
- Status categories are `backlog, unstarted, started, completed, canceled` (`000001_tracker.up.sql` CHECK). Defaults: Backlog, Todo, In Progress, Done, Canceled.
- Team admin: `p.isTeamAdmin(user, teamID)` (`permissions.go:18-20`). Project access: `p.projectAccess` (`api_projects.go:141-162`).
- No project settings screen: the connect UI is a "GitHub" button on the project header in `components/tracker_main.tsx:365-381`, copied from `components/telegram_dialog.tsx`. `icon-github-circle` is already mapped (V-ICON passes).
- Independence: `branding/check_independence.py:19-29` only flags `api.github.com/repos/mattermost/`; the client builds `/repos/<owner>/<repo>` at runtime, tests use owner `acme` → no allowlist entry (ADR-149).
- Migration pins `[1..11]`/`max 11` in: `calendars_edge_test.go:585,609`, `contacts_hr_migration_test.go:35,42`, `docs_edge_test.go:1142`, `funnels_edge_test.go:79,82`, `inventory_migration_test.go:21`, `meta_edge_test.go:836`, `meta_test.go:31,33`, `recruiting_migration_test.go:21`, `refs_edge_test.go:511,522`, `rooms_migration_test.go:21`. Not pins: `docs_test.go:394`, `doc_comments_test.go:115`, `rooms_migration_test.go:23-24` (checks version 11 exists).

## 3. Design

### 3.1 Migration `store/migrations/000012_github.up.sql`
```sql
CREATE TABLE wb_github_repos (project_id VARCHAR(26) PRIMARY KEY REFERENCES wb_projects(id) ON DELETE CASCADE, owner VARCHAR(39) NOT NULL, repo VARCHAR(100) NOT NULL, token_enc BYTEA NOT NULL, secret_enc BYTEA NOT NULL, hook_id BIGINT NOT NULL CHECK (hook_id > 0), last_error VARCHAR(16) NOT NULL DEFAULT '' CHECK (last_error IN ('', 'unauthorized', 'forbidden', 'not_found')), connected_by VARCHAR(26) NOT NULL, create_at BIGINT NOT NULL, update_at BIGINT NOT NULL);
CREATE UNIQUE INDEX wb_github_repos_repo ON wb_github_repos (lower(owner), lower(repo));
CREATE TABLE wb_github_issue_links (issue_id VARCHAR(26) PRIMARY KEY REFERENCES wb_issues(id) ON DELETE CASCADE, project_id VARCHAR(26) NOT NULL REFERENCES wb_github_repos(project_id) ON DELETE CASCADE, gh_number BIGINT NOT NULL CHECK (gh_number > 0), gh_updated_at BIGINT NOT NULL DEFAULT 0, create_at BIGINT NOT NULL);
CREATE UNIQUE INDEX wb_github_issue_links_number ON wb_github_issue_links (project_id, gh_number);
```
Disconnect deletes the repo row; the cascade drops its links. `gh_updated_at` (ms) is the loop watermark: the newest GitHub `updated_at` pushed or applied.

### 3.2 Store `store/github.go`
- `GithubRepo{ProjectID, Owner, Repo string; TokenEnc, SecretEnc []byte; HookID int64; LastError, ConnectedBy string; CreateAt, UpdateAt int64}`; `GithubLink{IssueID, ProjectID string; Number, GHUpdatedAt, CreateAt int64}`.
- `CreateGithubRepo` (23505 → `ErrConflict`), `GetGithubRepo` (`ErrNotFound`), `DeleteGithubRepo` (nil if missing), `SetGithubRepoError(projectID, code)`, `GetGithubLinkByIssue`, `GetGithubLinkByNumber` (`ErrNotFound`), `CreateGithubLink` (23505 → `ErrConflict`), `SetGithubLinkUpdatedAt(issueID, ts)` (`WHERE gh_updated_at < $ts`, monotonic), `DeleteGithubLink(issueID)`, `DeleteGithubLinkByNumber(projectID, number)` (nil if missing). Follow the signature style of the other store files. Validate ids (`model.IsValidId`), number > 0, owner/repo text.

### 3.3 Encryption `github_crypto.go`
- Key in plugin KV `gh_enckey`: 32 bytes from `crypto/rand`, created once with `KVCompareAndSet("gh_enckey", nil, key)`; if the CAS loses, read the stored key. Not a config setting: generated settings aren't populated until a console save, and `SavePluginConfig` re-runs `OnConfigurationChange` (Telegram setup).
- `ghSeal(projectID, purpose, plain)` → `nonce(12) || AES-256-GCM`, AAD `"wb-github:"+projectID+":"+purpose` (purpose `token`|`secret`); `ghOpen` inverse. Generic errors `"github: encryption failed"`/`"github: decryption failed"`.
- Threat model: protects against table dumps, logs and API leaks, not a full DB compromise.

### 3.4 Client `github.go`
- `const githubAPI = "https://api.github.com"`; `ghClient{base, token; hc}` 10 s timeout; tests swap via `Plugin.githubBase`.
- Headers: `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`, `User-Agent: sticky-pigeon-workbench`. Owner/repo `url.PathEscape`d. Reads capped at 1 MiB.
- `getRepo` (returns `full_name`), `createHook(owner, repo, url, secret)` body `{name:"web", active:true, events:["issues"], config:{url, content_type:"json", secret, insecure_ssl:"0"}}`, `deleteHook`, `createIssue(title, body)`, `updateIssue(number, title, body, state, stateReason)`.
- `ghIssue{Number int64; Title string; Body *string; State, StateReason, UpdatedAt string; PullRequest json.RawMessage}`.
- `*ghError{op; status int; rateLimited bool}`: `"github <op>: status <n>"`, transport `"github <op>: request failed"`. Never wraps `*url.Error`, never includes body/token/Authorization (rule from `telegram.go:31-50`). `rateLimited` on 429, or 403 with `X-RateLimit-Remaining: 0` or `Retry-After`.

### 3.5 API `api_github.go` (routes after `api.go:157-158`)
| Method, path | Auth | Success | Errors |
|---|---|---|---|
| GET `/api/v1/projects/{project_id}/github` | member (`projectAccess`) | 200 `{connected, repo, can_manage, last_error}` | as projectAccess |
| PUT same, body `{repo:"owner/name", token}` (strict, 64 KiB) | team admin | 200 status | 400 bad repo/token; 400 "site url must use https"; 409 "project is already connected"; 409 "repository is connected to another project"; 400 "GitHub rejected the token" (401); 400 "repository not found or token has no access" (404); 400 "token lacks Issues or Webhooks permission" (403 not rate-limited); 409 "a webhook for this project already exists in the repository" (422); 503 "GitHub rate limit, try again later"; 502 "GitHub is unreachable" |
| DELETE same | team admin | 204 (also when not connected) | 403; 500 "internal error" |

- PUT order: projectAccess → isTeamAdmin → decode; repo `^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})/[A-Za-z0-9._-]{1,100}$`, not `.`/`..`; token 1-255, no whitespace/control → https Site URL → `ghLock` → existing row 409 → `getRepo` (keep canonical full_name) → random 32-byte hex secret → `createHook` url `<SiteURL>/plugins/com.stickypigeon.workbench/webhooks/github/<project_id>` → seal → `CreateGithubRepo`; on failure best-effort `deleteHook`, then 409/500.
- DELETE: lock → missing → 204; open token, `deleteHook` (errors logged, no token) → `DeleteGithubRepo` → 204.
- `ghLock(projectID) func()`: per-project `*sync.Mutex` in `sync.Map` (`Plugin.ghMu`); connect, disconnect, outbound, inbound all hold it.
- `githubStore` interface (methods in 3.2) declared in `api_github.go`. Plugin fields `github githubStore`, `githubBase string`, `ghMu sync.Map`; `migrateDB` sets `p.github = st` (`plugin.go:128`).

### 3.6 Webhook `github_webhook.go`, `POST /webhooks/github/{project_id}` on the root router (`api.go:21`)
Order: non-POST 405 → `p.github/p.issues/p.store` nil 503 → invalid id 404 → no repo row 404 → body > 1 MiB (`MaxBytesReader`) 413 → `X-Hub-Signature-256` must be `sha256=<64 hex>`, `hmac.Equal` vs `HMAC-SHA256(secret, raw body)`, else 401 (secret decrypt failure 500, logged) → `X-GitHub-Event` ≠ `issues` (incl. `ping`) 200 ignored → lenient decode; `repository.full_name` mismatch (EqualFold) or `issue.pull_request` set → 200 ignored → `ghLock`, dispatch; always 200 after a valid signature.
- `deleted`/`transferred`: `DeleteGithubLinkByNumber`.
- `opened|edited|closed|reopened`, no link: `CreateIssue` (title, body null → "", mapped status, `CreatedBy=connected_by`), `CreateGithubLink` with `gh_updated_at`; if the link insert fails, soft-delete the new issue; `publishToTeam("issue_created")`, `syncIssueRefs`.
- Same, with link: `updated_at(ms) <= gh_updated_at` → ignore (echo). Missing issue → drop link. Patch only differing fields (status only if open/closed category disagrees); set watermark; publish `issue_updated`; `syncIssueRefs` if title/description changed.
- Inbound writes no activity/inbox item and never pushes outbound.
- Mapping: closed + `not_planned` → first `canceled`; other closed → first `completed`; already completed/canceled → keep. Open/reopened while closed-category, or new open issue → first `unstarted` by sort_order, else first `backlog`, else first `started`. No match → keep.

### 3.7 Outbound `github_sync.go`
`p.ghPushAsync(projectID, issueID)`: goroutine with `recoverHook("githubPush")`, 30 s ctx. No repo row → return. Lock, re-read issue (gone → return). State: `completed` → closed/completed; `canceled` → closed/not_planned; else open. Linked → `updateIssue`; unlinked → `createIssue` (+ `updateIssue` for state if closed) + `CreateGithubLink`. Then `SetGithubLinkUpdatedAt(resp.updated_at)`; success clears `last_error`.
Errors: 401 → `unauthorized`; 404 → `not_found`; 403 not rate-limited → `forbidden`; 410 on update → `DeleteGithubLink`; rate-limited/422/5xx → log and drop (no retry). No token in logs.
Hooks in `api_issues.go`: after create → push; patch → push when title, description or status_id changed; delete → `p.github.DeleteGithubLink` (nil-guarded, logged), no GitHub call.

### 3.8 Webapp
- `types.ts`: `GithubStatus = {connected: boolean; repo: string; can_manage: boolean; last_error: string}`.
- `client.ts` (after `:359`): `getGithubStatus(projectId)`, `connectGithub(projectId, repo, token)` (PUT), `disconnectGithub(projectId)` (DELETE).
- `components/github_dialog.tsx`: `GithubButton({projectId})` + dialog copied from `telegram_dialog.tsx` (styles `:13-19`, dialog `:21-166`, button `:168-183`). Label "GitHub", `icon icon-github-circle`, fetch only when opened. Admin not connected: Repository (`owner/name`) + Token (`type=password`, `autoComplete=off`) + Connect; help "Fine-grained token with Issues and Webhooks read and write on this repository. Existing issues are not imported. Deletes are not synced." Token state cleared after every submit; never rendered back. Member not connected: "Not connected. Ask a team admin to connect a GitHub repository." Connected: "Synced with <link owner/repo, target=_blank rel=noopener noreferrer>"; last_error texts: unauthorized "GitHub rejected the token. Disconnect and connect again with a new token."; forbidden "The token lacks Issues or Webhooks permission on this repository."; not_found "The repository is gone or the token lost access to it." Disconnect (`icon-link-variant-off`) admins only. Errors via `ErrorBanner` from `./hr_form_dialog` (keeps `danger_text_edge` 26/25).
- `components/tracker_main.tsx`: `<GithubButton projectId={selected.id}/>` after the View group (`:365-381`), `sp` tokens only.

## 4. Verify commands
- V-GO-RUN `<re>`: `cd /g/saas-run/mattermost/workbench/server && export GOCACHE=G:/gocache GOTMPDIR=G:/gotmp GOFLAGS=-p=1 TMP=G:/gotmp TEMP=G:/gotmp && go vet ./... && go test . -count=1 -run '<re>'` (gofmt-check only touched files: CRLF working copies trip `gofmt -l .`).
- V-STORE-RUN `<re>`: same env, `go test ./store -count=1 -run '<re>'` (local Postgres).
- V-STORE (heavy, ~280 s): same env, `go vet ./... && go test ./store -count=1 -timeout 20m`.
- V-JEST `<pattern>`: `cd /g/saas-run/mattermost/webapp && export PATH=/c/Users/vijay/AppData/Roaming/nvm/v24.11.1:$PATH TZ=UTC TMP=G:/gotmp TEMP=G:/gotmp TMPDIR=G:/gotmp; npm run check-types -w workbench && npm run test -w workbench -- --ci --maxWorkers=2 --cacheDirectory=G:/gotmp/jestcache <pattern>`.
- V-WEB (heavy): same env, `npm run check-types -w workbench && npm run check -w workbench && npm run test -w workbench -- --ci --maxWorkers=2 --cacheDirectory=G:/gotmp/jestcache`.
- V-ICON: `cd /g/saas-run/mattermost/webapp/channels && npx jest --ci src/sp_icons/used_classes_mapped.test.ts`.
- V-IND: `cd /g/saas-run/mattermost && python -m pytest branding/tests -q && python branding/check_independence.py`.
- V-MAP-B: `cd /g/saas-run/mattermost && for f in github.go github_crypto.go api_github.go github_webhook.go github_sync.go store/github.go 000012_github github_dialog.tsx; do grep -q "$f" docs/codebase-map/workbench.md || echo "MISSING $f"; done; grep -q "## GitHub issue sync" workbench/README.md && grep -q "registers eleven products" docs/codebase-map/workbench.md && echo MAP-OK`.

## 5. Tasks
| ID | Dev | Files (≤5) | Deps | Size | Verify |
|---|---|---|---|---|---|
| H13b.1 | A | `store/migrations/000012_github.up.sql`, `store/github.go`, `store/github_test.go` | — | L | V-STORE-RUN `Github` |
| H13b.2 | A | pins in `store/calendars_edge_test.go`, `contacts_hr_migration_test.go`, `docs_edge_test.go`, `funnels_edge_test.go`, `inventory_migration_test.go` | .1 | S | V-STORE-RUN `Migrat\|Version\|Schema` |
| H13b.3 | A | pins in `store/meta_edge_test.go`, `meta_test.go`, `recruiting_migration_test.go`, `refs_edge_test.go`, `rooms_migration_test.go` | .2 | S | V-STORE |
| H13b.4 | B | `github.go`, `github_test.go` | — | L | V-GO-RUN `GithubClient` |
| H13b.5 | C | `github_crypto.go`, `github_crypto_test.go` | — | S | V-GO-RUN `GithubCrypto` |
| H13b.6 | C | `api_github.go`, `api_github_test.go`, `api.go`, `plugin.go` | .1 .4 .5 | L | V-GO-RUN `GithubAPI\|Manifest\|Plugin` |
| H13b.7 | C | `github_webhook.go`, `github_webhook_test.go`, `api.go` | .6 | M | V-GO-RUN `GithubWebhook` |
| H13b.8 | B | `github_sync.go`, `github_sync_test.go`, `api_issues.go` | .6 | L | V-GO-RUN `GithubSync\|Issue` |
| H13b.9 | D | `types.ts`, `client.ts`, `client_github.test.ts` | — | S | V-JEST `client_github` |
| H13b.10 | D | `components/github_dialog.tsx`, `components/github_dialog.test.tsx`, `components/tracker_main.tsx` | .9 | M | V-JEST `github_dialog\|tracker_` && V-ICON |
| H13b.11 | D | `docs/codebase-map/workbench.md`, `workbench/README.md` | .3 .7 .8 .10 | S | V-MAP-B |
| H13b.R | orch. | whole suites, push, draft PR, CI | all | — | V-STORE, V-GO-RUN without -run, V-WEB, V-ICON, V-IND, V-MAP-B |
| H13b.V100 | 1 agent | `verify/h13_gh_*.check.mjs` | .R | M | `100x verify run` |

Queues: A .1→.2→.3 · B .4→.8 · C .5→.6→.7 (owns `api.go`, `plugin.go`) · D .9→.10→.11. Waves: (1) A.1 B.4 C.5 D.9; (2) A.2-.3, C.6, D.10; (3) B.8, C.7; (4) D.11 → R → V100. .1-.3 commit together (store package red between them).

Templates: .1 migration style `000011_rooms.up.sql`, error style `store/projects.go:115-121`, tests `store/projects_test.go:12-17`. .4 copy `telegram.go:17-69` (tg→gh), tests `telegram_test.go:18-93`. .5 KV mocks per `telegram_test.go:108-160`. .6 copy `api_telegram.go:9-36`; routes after `api.go:158`; fields after `plugin.go:100`; Site URL as `configuration.go:27-30`; tests `api_telegram_test.go:17-32` + `fakeStore` (`api_projects_test.go:23`). .7 copy `telegram_webhook.go:30-59`, tests `telegram_webhook_test.go:26-67`. .8 goroutine/recover per `telegram_notify.go:32-75`. .9 copy `client.ts:355-359`, `types.ts:557`, tests `client_telegram.test.ts`. .10 copy `telegram_dialog.tsx` + test. .11 map rows after `workbench.md:53`, store table `:57-68`, migrations `:74`, webapp `:120`; README "## GitHub issue sync" after "## Telegram notifications" (`workbench/README.md:28`): team admin only; PAT with Issues + Webhooks R/W; reachable https Site URL; what syncs; no import; link-on-touch and reconnect duplicates; deletes only unlink; token encrypted, never shown; error states; disconnect removes the webhook; titles/bodies leave the server to GitHub.

Guard ACs: product count stays eleven; reuse `issue_created`/`issue_updated` events; `danger_text_edge` 26/25; no `toLocale*String`; pins → 12 only via .2/.3; V-IND unchanged; `plugin.json`/`manifest_test.go` unchanged; 56 100x rows stay green; whole workbench jest + whole `./store` before pushing.

## 6. ADR candidates
150 scope (user's choices, link-on-touch) · 151 PAT encrypted, KV key, threat model · 152 plugin-managed webhook + per-connection secret, Webhooks permission (user's choice), https Site URL · 153 loop prevention (inbound never pushes, watermark, per-project lock, single node) · 154 status mapping · 155 error surfacing without retries · 156 inbound writes no activity/inbox items.

## 7. Risks
Webhooks need a public https Site URL (local preview can't receive; CI uses fakes). Cluster: per-node lock can duplicate. GitHub `updated_at` 1 s resolution can swallow a same-second human edit. Webhook handler holds the lock (GitHub 10 s timeout). Reconnect duplicates. Titles/bodies leave the server. Key and ciphertext share the DB; losing `gh_enckey` forces reconnects. PAT expiry shows as `unauthorized`.

## 8. 100x rows (H13b.V100)
`h13-gh-token-encrypted`, `h13-gh-token-never-returned`, `h13-gh-webhook-hmac-constant-time`, `h13-gh-webhook-outside-api-v1`, `h13-gh-team-admin-only`, `h13-gh-no-echo-loop`, `h13-gh-no-backfill`, `h13-gh-delete-unlinks-only`, `h13-gh-base-overridable`.
