# hand-off
_Last updated: 2026-12-23, Phase 3 H18 Custom cards closed (PR #19). Read this, then `todo.md`, then the ADRs (latest is ADR-195)._

## State
- **Phase 3 H18 Custom cards closed** (2026-12-23). Plan: `docs/plans/phase-3-h18-cards.md`. ADRs 187-195. Branch `ci/h18-cards`, PR #19 (CI green at 0be0a3c1). 100x holds 149/149.
  - Cards is the twelfth product (`/cards`, registered last). Server: `store/card_types.go`, `store/cards.go`, `api_cards.go` (9 routes), `card_notify.go`, inbox kind `card`, migration 000016. Web: `cards_main.tsx`, `card_link.ts` (`?card=`), `card_type_form.tsx`, `card_table.tsx`, `card_board.tsx`, `card_fields.ts`.
  - Lock order is type row, then card row. Fields are hidden, never removed; used options and stages are refused with 409. Notices go out only on a stage entry, never to the actor; Telegram gets the stage name, not the title.
  - A new product changes 13 test files and 4 100x checks; the full list is in §2 of the H19 plan.
  - Not checked in a running app: the table and board, and opening a card notice from another team (reading the host code says it works).
- **Phase 3 H17 Controlled documents closed** (2026-12-23). Plan: `docs/plans/phase-3-h17-qms.md`. ADRs 180-186. Branch `ci/h17-doc-control`, PR #18 (CI ran at 3683c042; the later commit is docs and 100x rows only). 100x holds 125/125.
  - Submit for approval freezes a copy (`wb_doc_releases`, migration 000015); all approvers must approve; it then becomes effective and the whole team is asked to confirm reading. Server: `store/doc_control.go`, `api_doc_control.go`, notices in `docs_notify.go`. Web: `components/doc_control.tsx` (bar above the editor), `doc_release_form.tsx`.
  - Team members come from `GetUsersInTeam`, paged by 200 on the raw page size. Never `GetUsers` with `InTeamId`: it ignores the team.
  - Not checked in a browser: the bar on a short window with Details or the submit form open (the editor may collapse).
  - `go test -race` does not start on this machine (0xc0000139); CI's `go` job runs it.
- **Phase 3 H16 Test management closed** (2026-12-22). Plan: `docs/plans/phase-3-h16-tests.md`. ADRs 173-179. Branch `ci/h16-tests`, on master c4b16c49 (PR #17 CI green at 447f7589; the later commits are docs and 100x rows only). 100x holds 103/103.
  - Tracker "Tests" view (5th view, not a product): `components/qa_view.tsx`, `qa_cases.tsx`, `qa_runs.tsx`. Server: migration 000014, `store/qa_cases.go`, `store/qa_runs.go`, `api_qa_cases.go`, `api_qa_runs.go`.
  - A run snapshots 1..1000 cases, so deleting a case keeps its results. A result links to one issue in the same project; "Create issue" uses the existing issue route.
  - 100x gotcha: the checks pin exact source text. A new Tracker view breaks `h15-time-view-not-a-product` and `h16-qa-view-not-a-product`; a new `sp.errorText` use breaks `h16-qa-no-new-errortext`. Update the pinned text, then mutate and sync.
- **Phase 3 H15 Time reports closed** (2026-12-22). Plan: `docs/plans/phase-3-h15-time.md`. ADRs 166-172. Branch `ci/h15-time`, on master af2410fd (PR #15 CI green). 100x holds 88/88.
  - Migration 000013: `wb_issues.estimate_minutes` (not in `store.Issue`/issue JSON, does not bump `update_at`) and `wb_time_reports` (integer minutes 1-1440, `work_date` local day, `created_by`, denormalised `project_id`). `store/time.go`, `api_time.go`.
  - Rights: own entries; a team admin logs for another member and edits/deletes any; any member sets the estimate. Report: Tracker "Time" view (4th view, not a product), ≤366 days, ≤5000 rows with `truncated`, soft-deleted issues excluded. No ws event, inbox or activity.
  - Guard tests a new migration trips: the 10 store tests pinning the max migration version (now 13).
  - 100x id rule: ids must be lowercase (`h15-time-local-day-no-tolocale`). Adding routes/fields to `api.go`, `plugin.go`, `client.ts`, `types.ts` makes ~12 older rows stale; re-run their checks, then `100x verify sync` with a note.
  - C: fills during `100x verify mutate` (copies to temp); delete leftover `verify-mutate-*` temp copies if it reports disk full.
- **Phase 3 H14 AI assistant closed** (2026-12-21). Plan: `docs/plans/phase-3-h14-ai.md`. ADRs 157-165. Branch `ci/h14-ai`, on master (PR #14 CI green incl. agents-smoke 8/8). 100x holds 75/75.
  - Fork of Mattermost Agents v2.16.0 at `G:/saas-run/agents` = public vjk7989/Sticky-Pegion-Agents (release v2.16.0-sp.1, asset `mattermost-ai-2.16.0-sp.1.tar.gz`). Plugin id stays `mattermost-ai`. Source Available `enterprise/` replaced by our Apache `enterprise/license.go` (Enterprise level; EA caps denied); tests pin levels with `enterprisetest.CheckerAt`. Fork CI `.github/workflows/build.yml` (independence check, Go + pgvector, web + i18n, dist, release on `v*` tags). Fork i18n keys are content hashes: regenerate with formatjs CLI 6.18.0 (command in ADR notes / plan).
  - Workbench: `agents_mcp.go` (plugin MCP server, 403 unless `Mattermost-Plugin-ID: mattermost-ai`; user from `X-Mattermost-UserID`; registers disabled with auto_run_in_dm) and `ai_tools.go` (`search_issues`, `get_issue`, caller's teams only, caps 20 / 4,000 runes). Root route `/mcp` in `api.go`. Admin enables "Sticky Pigeon Workbench" in Agents MCP settings; no provider configured by default.
  - Agents namespaces tools as `sticky_pigeon_workbench__<tool>` and loads them lazily (`load_tool`); its "not loaded" hint shows the bare name, which is misleading. The fake LLM in `e2e-tests/agents-smoke/` follows load_tool matches; smoke.mjs dumps the LLM request log on failure.
  - A new draft PR may show mergeable UNKNOWN and run no pull_request workflows; a further push fixes it.
  - 100x: 10 h14 rows are static checks (no Go recompile, disk); 3 fork-only rows (plugin id, no default service, no MM actions) are not checkable from this repo. Use `MSYS_NO_PATHCONV=1` for 100x properties starting with `/`.
- **Phase 3 H13b GitHub two-way issue sync closed** (2026-12-21). Plan: `docs/plans/phase-3-h13b-github.md`. ADRs 150-156. Branch `ci/h13b-github`, on master a9f0a5bb (PR #13 CI green). 100x holds 65/65.
  - A team admin connects a Tracker project to one repo from the "GitHub" button on the project header (`components/github_dialog.tsx`) with a fine-grained PAT (Issues + Webhooks read/write). `api_github.go` GET/PUT/DELETE `/api/v1/projects/{id}/github`; PUT checks the repo, creates the GitHub webhook and stores token + per-connection secret AES-GCM sealed (`github_crypto.go`, key in plugin KV `gh_enckey`). Migration 000012 (`wb_github_repos`, `wb_github_issue_links`).
  - Inbound: `github_webhook.go` POST `/webhooks/github/{project_id}` on the root router, HMAC-SHA256 `X-Hub-Signature-256` with hmac.Equal over the raw body; creates/patches Tracker issues, never pushes back (watermark `gh_updated_at` + per-project lock `ghLock`). Outbound: `github_sync.go` `ghPushAsync` from the create/patch hooks in `api_issues.go`; delete only drops the link. Errors land in `last_error` (unauthorized/forbidden/not_found) shown in the dialog.
  - Live check needs a public https Site URL GitHub can reach; CI uses httptest fakes only.
  - Guard tests a new migration trips: the 10 store tests that pin the max migration version (now 12; list in the plan §2).
- **Phase 3 H13a Telegram notifications closed** (2026-12-20). Plan: `docs/plans/phase-3-h13-integrations.md`. ADRs 144-149. Branch `ci/h13a-telegram`, on master (PR #12 CI green). 100x holds 56/56.
  - Admin sets `TelegramBotToken` (secret plugin setting); with an https Site URL the plugin calls getMe + setWebhook (`configuration.go`, newest-setup-wins via `cfgGen`). `telegram.go` client (errors never carry the token), KV link helpers (`tgcode_`, `tgchat_`, `tguser_`). `api_telegram.go` GET/POST link/DELETE under /api/v1; `telegram_webhook.go` POST `/webhooks/telegram` on the root router with a constant-time secret header. `telegram_notify.go` forwards every inbox item from `publishToUser`: label + snippet capped at 140 runes + Inbox link (user's choice; snippets can come from private channels). Web: `components/telegram_dialog.tsx` (Inbox header button; fetch on open only; visible "Open Telegram" link because the popup is often blocked).
  - Live check needs a public https Site URL (ports 443/80/88/8443); CI uses httptest fakes only. README section "Telegram notifications".
  - Guard tests a new Inbox header control trips: inbox_event_edge "Tab reaches the item" (counts tab stops).
- **Phase 3 H12 Virtual office closed** (2026-12-20). Plan: `docs/plans/phase-3-h12-office.md`. ADRs 136-143. Branch `ci/h12-office`, on master 8773241b (PR #11 CI green, merged by the fast-forward). 100x holds 48/48.
  - `/office` is the 11th workbench product: a team room map (12x24 grid, sides 1..6). A room is a public channel `room-<id>`; any member creates, moves, resizes, deletes rooms; delete keeps the channel (user's choices). Migration 000011 (`wb_rooms`); `store/rooms.go` takes a per-team advisory lock before the overlap scan (ADR-140). API `api_rooms.go` returns `name`/`channel_name` and publishes `rooms_changed`. Web: `rooms_store.ts`, `calls_presence.ts`, `components/room_map.tsx`, `office_main.tsx`.
  - Video: fork of Mattermost Calls v1.12.7 at `G:/saas-run/calls` = public vjk7989/Sticky-Pegion-Calls (main 82b0015, release v1.12.7-sp.2). Licence gate stubbed, enterprise LICENSE removed, ICE default empty, calls on in all channels (user's choices), own independence checker, `build.yml` builds on Linux and publishes a GitHub Release on `v*` tags. Plugin id stays `com.mattermost.calls`.
  - The plugin only runs on Linux; this machine can't run it (Docker broken). `.github/workflows/calls-smoke.yml` + `e2e-tests/calls-smoke/` prove it on a GitHub runner: plugins active, unlicensed group calls, calls on by default, room via API, 3 users in one call, map shows 3 occupants (no audio/video assertion). Runs on PRs touching the workbench.
  - Guard tests a new product trips: as in H11 plus calendar_main_edge (ws handler sum) and its import order; migration pins now [1..11].
- **Phase 3 H11 Inventory closed** (2026-12-19). Plan: `docs/plans/phase-3-h11-inventory.md`. ADRs 130-135. Branch `ci/h11-inventory`, on master (PR #10 CI green).
  - Flat categories; every product needs a same-team category; variants embedded and replaced via PUT; optional SKU unique per team ignoring case (all user's choices). Any team member edits. `/inventory` is the 10th product. One migration, 000010; migration pins are now [1..10].
  - Process change (user asked for speed): one test writer per wave, devs briefed copy-and-rename with exact lines, next feature planned while CI runs. Devs must never run git stash/checkout/reset while others edit.
- **Phase 3 H10 Recruiting closed** (2026-12-19). Plan: `docs/plans/phase-3-h10-recruiting.md`. ADRs 123-129. Branch `ci/h10-recruiting`, on master (PR #9 CI green).
  - Candidates are H8 person contacts; deleting a person removes their applications. Each vacancy has its own stage list (1-20; user's choice). Any team member edits (user's choice). `/recruiting` is the 9th product (Pipeline board, Vacancies, Candidates). One migration, 000009; migration pins are now [1..9].
  - Guard tests a new product trips: as in H9 below, plus index_crm_edge (bases list).
  - Local DB collation is English_India.1252, so a missing `COLLATE "C"` often passes locally and fails only in CI. Edge sort tests need a title set that differs under C vs locale order (see vacancies_edge_test).
- **Phase 3 H9 CRM closed** (2026-12-19). Plan: `docs/plans/phase-3-h9-crm.md`. ADRs 116-122. Branch `ci/h9-crm`, on master (PR #8 CI green; closed after the fast-forward).
  - `/crm` is the eighth workbench product (after Contacts), with tabs Leads (drag-and-drop board), Customers, Funnels.
  - Server: migration `000008_crm`; stores `store/funnels.go`, `store/leads.go`; APIs `api_funnels.go`, `api_leads.go`. `store/contacts.go` DeleteContact clears `wb_leads.customer_id` in the same transaction.
  - Webapp: `src/types.ts`, `src/client.ts` (funnel and lead calls), `crm_store.ts`, `components/leads_board.tsx`, `customers_tab.tsx`, `funnels_tab.tsx`, `crm_main.tsx`. `hr_form_dialog.tsx` gained an `extraActions` footer slot.
  - Customers are H8 organization contacts (ADR-116). No deal value (ADR-118, user's choice). Any team member edits funnels (ADR-119, user's choice).
  - Guard tests a new product trips: as in H8 below, plus index_contacts_edge; migration pins are now [1..8].
- **Phase 3 H8 Contacts + HR closed** (2026-12-19). Plan: `docs/plans/phase-3-h8-contacts.md`. ADRs 109-115. Branch `ci/h8-contacts-hr`, on master (PR #7 CI green; closed after the fast-forward).
  - `/contacts` is the seventh workbench product (after Inbox), with tabs People, Contacts, Departments, Org chart, Time off.
  - Server: migration `000007_contacts_hr`; stores `store/departments.go`, `hr_profiles.go`, `contacts.go`, `time_off.go`; APIs `api_departments.go`, `api_people.go`, `api_contacts.go`, `api_time_off.go`; `permissions.go` `isTeamAdmin`.
  - Webapp: `src/types.ts`, `src/client.ts` (listTeamUsers pages core users), `people_store.ts`, `contacts_store.ts`, `time_off_store.ts`, `components/hr_form_dialog.tsx`, the five tab components, `contacts_main.tsx`.
  - People are core users (ADR-109). Permissions: self basics, admin rest (ADR-110, user's choice). Org chart is a view (ADR-111). Time off is date-only, no approvals (ADR-112).
  - Guard tests a new product trips (update them in the same change): product count/order in index.test, index_edge, inbox_main(_edge), docs_main_edge, store_resync_edge; `sp.errorText` count in danger_text_edge (now 26/25); the toLocale* 24h scan; migration pins in store tests (now [1..7]); icon guard `webapp/channels/src/sp_icons/used_classes_mapped.test.ts`.
- **Phase 3 H7 Drive closed** (2026-12-19). Plan: `docs/plans/phase-3-h7-drive.md`. ADRs 104-108.
  - Team folders and files in the workbench at `/drive` (sixth product, after Docs): breadcrumb, upload and drop, attachment-only download, rename, move dialog, delete (inline confirm).
  - Server: `workbench/server/api_drive.go`, `api_drive_files.go`; store `store/drive.go`, `store/drive_files.go`, migration `000006_drive`. Webapp: `src/client.ts` (Drive calls), `src/drive_store.ts`, `components/drive_main.tsx`, `components/drive_move_dialog.tsx`.
  - Bytes go through core UploadFile with no channel (ADR-104); access is team membership (ADR-105); deletes are soft and bytes stay (ADR-107).
  - Evidence on f994d7c7: Workbench verify 50378492732, Independence 50378501765, Web App CI 50378501665, Server CI 50378501794, fork-verify 50378492547; H7.0 spike Server CI 50361509271.
  - Lesson: run the WHOLE workbench jest suite and the whole `./store` Go package before pushing. CI's first run caught 13 older guard tests (product count, error-colour count, 24h scan, migration lists) that only the full suites run.
- **Phase 4 Stage 1 closed** (2026-12-18). Master has all of it, plus P4.1.13c: licence pointers name LICENSE.txt and NOTICE.txt (ADR-094). Mobile 834187e and desktop 9ed96fe are pushed to their vjk7989 repos.
- **Phase 4 Stage 3 (Go module path rename) closed** (2026-12-18). Master 70eff280 + todo 6eacd4f9. Plan: `docs/plans/phase-4-stage3.md`. ADRs 095-097.
  - The new main module is `github.com/stickypigeon/sticky-pigeon/server` (`/v8` dropped). `server/public` keeps `github.com/mattermost/mattermost/server/public`. No `replace` was added (ADR-095).
  - Evidence: fork-verify 50287477301 green (branch and baseline). Master Tools CI (govet on Linux), Web App, API and Docs CI are green. 100x holds 11/11, including `s3-module-path`.
  - A branch made before the rename is rebased with `python branding/rename_module.py --apply`, then gofmt.
- **Phase 4 Stage 6 part 1 (static independence check) closed** (2026-12-18). Plan: `docs/plans/phase-4-stage6.md`. ADRs 101-103.
  - `branding/check_independence.py` scans shipped code for Mattermost service hosts, git-hosted mattermost npm deps, `uses: mattermost/` actions, Huly and the Giphy key. It has 57 tests. The allowlist is `branding/independence_allowlist.tsv`: every entry needs a reason, and an unused entry fails.
  - `.github/workflows/independence.yml` runs the scanner plus the no-enterprise, no-prepackaged-plugin and package-name guards (their first CI runs). Web App CI scans the built app after `npm run build`.
  - A new allowed hit needs an allowlist line with a reason; never use a broad `*` glob.
  - The "Mattermost" word check in built artifacts was rejected (ADR-101: 34k hits, all licence headers and module names).
  - `Dockerfile.buildenv-fips` is deleted.
- **Phase 4 Stage 4 (Server CI on our own repo) closed** (2026-12-18). Plan: `docs/plans/phase-4-stage4.md`. ADRs 098-100.
  - Server CI now runs green with no Mattermost secrets, images or registries. The build image is built in each run from `server/build/Dockerfile.buildenv` as `localhost/sp-build-server`. FIPS, Codecov, Zephyr, webhooks and Sentry are dropped. Shards run on `ubuntu-latest`.
  - Evidence: Server CI 50311104758 (102 packages, about 20k tests in 4 shards, plus mmctl, lint, vet-api, generated files and build) and fork-verify 50311106980.
  - Guard: `server/build/check_server_ci.sh` (runs as the first Server CI step), with harness `check_server_ci_test.sh` (51 cases).
  - Server CI is the real server gate from now on. Fork-verify stays as a second check.
- **Server guard scripts** (run from `server/`, POSIX sh): `build/check_no_prepackaged_plugins.sh`, `build/check_no_enterprise.sh`, `build/check_package_names.sh`, `build/check_dockerfile.sh` (set `PYTHON=` to the Python313 path; the package and dockerfile checks take ~2-5 min).
- **Org push gate (ADR-058):** nothing goes to github.com/stickypigeon until the user gives an explicit go after full verification.

## Deferred (backlog)
- **Calls fork:** five build-time GitHub deps from Mattermost repos (calls-common etc., ADR-143) to vendor/fork; bump v4 actions off Node 20; S3 `docs-preview-cleanup` job also fails on PR close (same missing AWS credentials as docs-preview/deploy).
- **P4.4.x (CI/org):** DOCKERHUB secrets (P4.4.2); `server-ci-artifacts.yml` still uses Mattermost S3 (`pr-builds.mattermost.com`) and registry names; E2E image paths (`/mattermost/bin/mmctl` in playwright `mmctl_container.ts`, cypress benchmark `bin/mattermost`) and Giphy key literals in e2e configs (P4.4.7); the upstream `docs-preview` workflows fail on PRs (missing Mattermost AWS creds); prune with P4.4.1.
- **Desktop rebrand (P4.4.5):** appId, productName, MSI upgradeCode, package name, `mattermost-desktop-*` artifact names, help/academy links in `constants.ts`. The desktop update feed must publish versions without a leading `v`.
- **100x:** r1-text-denylist rests on a hand-typed red run; `100x verify mutate r1-text-denylist --replace-red` would replace it.
- **3b.8.17:** rendered email capture. Needs Docker Desktop restarted (daemon I/O error, os error 5). After that, run `node G:/saas-run/preview/pw/ve.js`.
- **3b.8.19:** sidebar filter button alpha 0.64 → 0.72, and fix the `.SidebarFilters_filterButtontton` selector typo at `_sidebar-left.scss:205` (ADR-081).
- **P2 polish:** the rows listed in ADR-080 and ADR-082.
- **Translator note:** the `en.json` `navbar_dropdown.about` description still says the site name "defaults to Mattermost".
- **Bug:** `UnreadsStatusHandler` sets the title only in `componentDidUpdate`, never on first mount (predates the fork).
- **Windows-only test failures (predate this work):** check_icu.test.js EACCES; mmctl `TestComplianceExportDownloadCmdF/download_job_with_error` (file lock); `TestUpdateAssetsSubpath/no_client_dir` (local `server/client` symlink).
- **Mobile push:** deferred from v1. Remind the user at mobile ML1 or before v1.
- **Branding tests stale since Stage 1 (fail on master too):** 4 RealRepo tests in `branding/tests/test_rebrand_text*.py` expect the old push strings (`admin.email.agreeHPNS`, `push-test.mattermost.com` example). Update their base to the Stage 1 text.
- **Check in a running app:** the H17 approval bar on a short window with Details or the submit form open; H18 cards (table, board, a card notice from another team).
- **en.json push wording (P4.6.x):** `server/i18n/en.json:16514` tells admins to use push.mattermost.com; `:16559,16564` call push-test.mattermost.com "the Sticky Pigeon test push proxy" (wrong fact).
- **P4.6.2 / P4.6.3:** offline smoke test; desktop and mobile independence gates (both repos fail the gate today).
- **drive_store stale error:** `drive_store` keeps an old error after a successful reload (the H8 stores were fixed to clear it; Drive predates H8).
- **H8b follow-ups:** time-off approvals (deferred, ADR-112).
- **H7b (Drive follow-ups):** previews (need a sanitised path, ADR-106), sharing, websocket updates, recursive delete, bytes cleanup / plugin DeleteFile (ADR-107).
- **Phase 3 workbench backlog:** H4f.1; H5b items. See `todo.md` and `docs/plans/phase-3-huly.md`.

## Next step
- **H20 Tracker upgrade (current), branch `ci/h20-tracker`.** User answers 2026-12-25: comments and files live on the issue (inbox notice to mentioned, assigned and already involved people); due dates; blocked-by links; templates; saved views; bulk edit; repeating sprints that start by themselves and move unfinished issues on; no Linear import. The user runs and tests the app when it is done. Plan: `docs/plans/phase-3-h20-tracker.md`.
- The Go build cache was cleared 2026-12-25 with the user's yes, so the next Go build is slow. The throwaway Postgres cluster is deleted; recreate it on 5455 (see Gotchas).
0. **H19 PR 1 (surveys), 2026-12-24.** Code committed on `ci/h19-surveys` (79082165). Local gate green: web 252 suites / 7,145 pass + 1 todo; server root 1,327 and store 1,015, no failures; branding 429 pass and the 4 known failures. Next:
   - Surveys: merged to master 2026-12-24 (PR #20). Known CI failures only: docs-preview, deploy / deploy, the S3 preview deletion.
   - Recorder: merged to master 2026-12-25 (PR #21). The user chose to merge before trying it. **Still open: the user's real recording check** (§8 of the plan): with and without microphone, stop from the browser's own bar, switch channel while recording, send, play, panel position, long channel name. Problems go into a new PR. The preview already has this build; the user starts it in their own PowerShell window (see Local preview), because Claude Code stops background servers when memory is low.
   - H19.T5: planted bugs 53, all caught after one new test (reload warning, `recorder_edge.test.ts`). Rerun: `G:/gotmp/h19t5`.
   - H19.T4: planted bugs 49/49 caught 2026-12-25 (user approved the planted-bug checks for T4, T5 and V100). The user also approved that the Haiku runner marks H19.13-.15 and R1.
   - 100x: 178/178 hold (V100 finished 2026-12-25; mutation runs go one at a time, the ledger has no lock).
   - Board marks for T4, T5, R1, .13-.15 and V100 were set by the orchestrator on 2026-12-25 with the user's one-time approval, after the Haiku runner's green final run. The rule itself is unchanged: only Haiku sets `[x]`.
   - Accepted limits: in teams of 200 or more, a person at a page edge can get two notices or none if members change during a send; an author who left the team but is a system admin can probably still open the results.
   - The test database must be up on 5455 for store tests (see the Postgres rule above).
1. H19 Surveys + screen recorder: plan in `docs/plans/phase-3-h19-surveys-recorder.md`, two PRs (`ci/h19-surveys`, then `ci/h19-recorder`). User answers 2026-12-23: the author chooses named or anonymous, new surveys are announced by inbox notice to the team AND an optional channel message, only the author sees results, the recorder records your own screen. No limit on how often someone can publish.
2. LangBot: not adopted at H14 (ADR-157); the workbench MCP server is standard MCP, so LangBot could use it later (backlog).
3. Disk: D:\$WINDOWS.~TMP (6.6 GB) needs admin: the user runs Disk Cleanup → Clean up system files. The Enzi leftover-folder cleanup was stopped partway twice; resume only if the user asks.
4. The user may later ask to move the work to a cloud agent. Wait for them to say when, and what to clean up afterwards.

## Gotchas (keep)
- **`go test -race` runs only in CI** (0xc0000139 here). In tests, finish writing shared maps and variables before starting goroutines that read them.
- **Never run store tests on port 5432.** That is the user's own Postgres (service `postgresql-x64-17`, starts by itself after a reboot, holds other projects' databases), and the tests default to it. Run the throwaway cluster on 5455 and put `CI_POSTGRES_HOST=localhost CI_POSTGRES_PORT=5455` in every store test command.
- **Store tests need Postgres.** Start a throwaway cluster: `B="/c/Program Files/PostgreSQL/17/bin"; D=G:/gotmp/pgdata; rm -rf $D; echo sp_preview_local > G:/gotmp/pw.txt; "$B/initdb" -D $D -U sp_preview --pwfile=G:/gotmp/pw.txt -A scram-sha-256 -E UTF8; "$B/pg_ctl" -D $D -o "-p 5455 -c listen_addresses=localhost" -l G:/gotmp/pg.log start >/dev/null 2>&1 </dev/null; sleep 5; PGPASSWORD=sp_preview_local "$B/createdb" -U sp_preview -h localhost -p 5455 workbench_test`. Redirect pg_ctl's output and stdin or the shell hangs. Stop with `"$B/pg_ctl" -D $D -m fast stop; rm -rf $D G:/gotmp/pw.txt`.
- **Workbench eslint on this CRLF checkout:** run `npx eslint --rule '@stylistic/linebreak-style: off' src` in `webapp/workbench`; CI (LF) runs the real rule.
- **Haiku marks `[x]`:** its own rules say "report files only", so the brief must say the project CLAUDE.md makes the runner set `[x]`.
- **Known PR failures:** docs-preview, deploy, and the S3 "Delete preview" cleanup on close (missing Mattermost AWS credentials).
- **Low C: space breaks jest:** run the web suite with `TMP=G:/gotmp TEMP=G:/gotmp TMPDIR=G:/gotmp` and `--maxWorkers=2 --cacheDirectory=G:/gotmp/jestcache`; otherwise workers die with out-of-memory/disk-full.
- **Never delete `C:/Users/vijay/.cache/codebase-memory-mcp`:** it's the code-graph index.
- **CRLF in files the 100x edits touch:** `branding/check_independence.py` has CRLF; mutate find-text must use `\r\n`. Shell scripts are committed LF (git converts), so CI runs them fine.
- **Calls plugin builds only on Linux:** never try a local Go build of `G:/saas-run/calls`; use its CI.
- **100x and line endings:** a re-checkout that switches LF/CRLF makes ledger rows stale with no real change; `100x verify sync <id>` re-records them (done for the four h7 rows).
- **Go cache on G:** always `export GOCACHE=G:/gocache GOTMPDIR=G:/gotmp`; C: fills up (cleared twice with user approval).
- **Postgres collation:** CI's Postgres locale ignores punctuation when sorting; use `COLLATE "C"` for any name sort a test asserts.
- **Push / gh 403:** other sessions switch the gh active account. Use a per-command vjk7989 token: `GH_TOKEN=$(gh auth token -u vjk7989)` for gh, and an `http.extraheader` for git push. Don't run `gh auth switch`.
- **Running PR-only CI before master:** Independence and Web App CI trigger only on master and pull requests. Open a draft PR from the `ci/` branch on vjk7989/Sticky-Pegion, then close it after fast-forwarding master.
- **CI watchers:** Claude Code kills background shells under memory pressure. Keep watchers to a light `gh run view` poll every 3-4 min; restart one only if the run is still going.
- **Disk:** C: and G: are near full. A full server `go build` needs about 3 GB of Go build cache. The user approved `go clean -cache` once (2026-12-18); ask again before deleting anything.
- **Windows-only Go failures:** healthcheck/packet and report goldens (CRLF via core.autocrlf), govet configtelemetry (backslash paths), shard-split.test.js (stray `G:/package.json` with type=module). CI on Linux covers them.
- **Method:** GSD. At phase end, one agent runs 100x (`100x verify run`, `verify/`; ADR-083), never for small changes.
  - Opus plans; Sonnet `lean-developer` codes; a separate Opus `lean-test-writer` writes tests; Haiku `lean-test-runner` runs them.
  - Only Haiku sets `[x]`, after the orchestrator accepts a green run.
  - At most 2 extra Opus agents at once; 3-4 Sonnet developers in parallel with exact briefs, heavy jobs (Go suites, CI) one at a time.
- **Full Go suite:** `go test ./... -timeout 30m` (the store package alone takes ~280s and can exceed the 10m default under load).
- **Workbench lint:** `npm run check -w workbench`; run `eslint --fix` from `webapp/workbench`, not `webapp/`, or it uses the wrong config.
- **Small fixes:** verify with the tests and do not rebuild or recapture (user, 2026-12-17). A dev webpack rebuild wipes the Workbench plugin bundle. Re-enable the plugin through the API, or rebuild `webapp/workbench` and upload the tar.
- **Haiku run rules:**
  - Any SCSS change: run the whole `src/sass` folder (about 11–20 min). Sweep tests pin line numbers and counts, e.g. `metropolis_sweep_edge.test.ts` pins `recaps.scss` at 486 lines.
  - Colour or token sweeps: also grep and run tests **outside** `src/sass` that assert the old value. CI went red for 8 commits because of this; fixed in 3b.8.20.
  - Run one command at a time, in the foreground. Never `git stash` in the shared tree.
  - jest does not type-check, so always run tsc too.
- **jest:** use `TZ=UTC` (Git Bash drops `Etc/UTC`) and `-w 1`.
- **eslint:** `--rule '@stylistic/linebreak-style: off'` (the tree is CRLF, the blobs are LF).
- **Tests:** must not read git HEAD (CI clones shallow). `test.skip` is lint-banned; use `test.failing` with KNOWN DEFECT.
- **Pinned files:**
  - `_buttons.scss` is 493 lines, pinned in `accent_rgb_tsx_edge.test.tsx:121` and `danger_buttons_edge.test.tsx:366-367`.
  - Same-line edits keep the line pins (ADR-054).
- **Generated files:** `_sp_tokens.scss` is generated from `sp_tokens.ts`; never hand-edit it.
- **Accent and danger text:** text-safe accent is `--sp-link` (ADR-067); danger text is `--sp-danger-text` (ADR-068).
- **Compass buttons:** recolour through `--button-fg` (ADR-073).
- **Healthcheck goldens:** the index is LF. Strip CR before `go test -update`, or the goldens are written CRLF.
- **i18n:** edit `en.json` directly. Never run `make i18n-extract` (ADR-013).
- **Python:** `/c/Users/vijay/AppData/Local/Programs/Python/Python313` (use `python`, not `python3`).
- **Server tests:** CI or the `ci/<task>` fork-verify branch. Server CI is blocked on DOCKERHUB secrets (P4.4.2).
- **Keep "Mattermost"** in legal names, plugin names, UA detection, logs, identifiers (CLI help now says Sticky Pigeon, ADR-085), push/HPNS hosts, and the `mattermost:` autolink scheme.
- **Desktop repo:** `npm ci --ignore-scripts` (VS Build Tools lack ATL for `windows-focus-assist`; 2 cf-prefs suites can't load); lint with `ESLINT_USE_FLAT_CONFIG=false ./node_modules/.bin/eslint --ext .ts,.tsx,.js` (a stray `G:\eslint.config.js` hijacks ESLint). `python3` is not installed; agents use perl/node for edits.
- **mmctl docs:** `make mmctl-docs` on Windows writes backslash `--config` paths; restore forward slashes before committing.
- **Background shells:** Claude Code may kill them under memory pressure. Start it with `CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1` to avoid that.

## Local preview
- **Now (2026-12-24):** the workbench plugin is the H19 recorder build (server + web); the main app is still the 12-15/12-17 build. Start from `server/`: `MM_SERVICESETTINGS_LISTENADDRESS=127.0.0.1:8065 /g/saas-run/preview/mattermost.exe server -c G:/saas-run/preview/config.json`. A Windows-only plugin tar is enough: `G:/gotmp/com.stickypigeon.workbench-h19.tar.gz`.
- **Server:** `http://localhost:8065`, admin / `Preview-pass-123!`. Binary `G:/saas-run/preview/mattermost.exe`, config `G:/saas-run/preview/config.json`, DB `sp_preview` (Postgres 17).
- **Webapp:** build with `cd webapp/channels && npx webpack --mode development` (`npm run build` OOMs).
- **Workbench:** `cd webapp/workbench && npm run build`. Then swap `webapp/dist/main.js` into the preview tar and `POST /api/v4/plugins?force=true`, then enable it.
- **Captures:** `G:/saas-run/preview/pw` (`lib.js` reads `OUTDIR` and `NOFIX`; groups `v7.js`, `v8.js`, `x.js`; `cfgtoggle.js` toggles the marketplace config).

## Commands
- **Webapp:** `cd webapp/channels && TZ=UTC nice -n 19 npx jest -w 1 <paths>`, then `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit`, then eslint.
- **Server:** `cd server && nice -n 19 go test ./<pkg>/...` (for packages without a DB TestMain).
- **CI:** `gh run list --workflow "Web App CI" --limit 3` after every push.
- **Branding:** `python branding/build_assets.py --verify`; `python -m unittest discover -s branding/tests`.
