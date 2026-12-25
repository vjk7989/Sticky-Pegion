# Architecture Record Document

Append-only. Never edit a past ADR; supersede it with a new one.

## ADR-001: Fresh repository with no upstream history (2026-12-14)
- **Status:** Accepted
- **Context:** The working copy was a clone of `mattermost/mattermost`
  (24,391 commits, 1.42 GiB pack). The user wants the project to look like a
  repo created from scratch.
- **Decision:** Delete the old `.git` (no backup, user's choice), `git init` on
  `master`, one initial commit of the current tree, push to the new public repo
  `github.com/vjk7989/Sticky-Pegion`. The `docs/vendor/mattermost-plugin-agents`
  submodule is kept as a gitlink at the same commit with `.gitmodules` unchanged.
  License files (`LICENSE.txt`, `LICENSE.enterprise`, `NOTICE.txt`) stay.
- **Consequences:** No `git blame`/history for upstream code; upstream fixes
  must be ported by hand. Upstream CI workflows under `.github/workflows/` are
  kept; many need Mattermost secrets and will fail on this repo (see
  `docs/codebase-map/tooling.md`).

## ADR-002: Multi-agent delivery pipeline (2026-12-14)
- **Status:** Accepted
- **Decision:** Opus orchestrates and plans; Sonnet `lean-developer` agents
  implement; a separate Opus `lean-test-writer` writes edge-case tests per
  sub-task; Haiku `lean-test-runner` runs them; failures are fixed before the
  next task. YAGNI governs every diff. Rules live in `CLAUDE.md`.

## ADR-003: Codebase map as the first read (2026-12-14)
- **Status:** Accepted
- **Decision:** `docs/codebase-map/` holds per-area navigation maps; the code
  graph handles symbol lookups. Agents read the map before exploring, and
  changes that alter structure update the map in the same commit.

## ADR-004: Brand identity "Sticky Pigeon" (2026-12-14)
- **Status:** Accepted
- **Decision:** User-visible product name is "Sticky Pigeon" (repo name
  `Sticky-Pegion` stays). Source art in `branding/source/` (Gemini-generated
  PNGs; the sparkle watermark is painted out by the asset script). Palette and
  fonts come from the user's shadcn/Tailwind tokens (light `:root`, `.dark`):
  primary indigo, secondary teal, accent amber, DM Sans UI font, Space Mono code
  font. No Tailwind is added to the webapp; tokens are converted to hex theme
  presets.
- **Themes:** The 5 upstream themes (Denim, Sapphire, Quartz, Indigo, Onyx) are
  replaced by exactly two: Sticky Pigeon Light (default) and Sticky Pigeon Dark.

## ADR-005: Rebrand in two phases (2026-12-14)
- **Status:** Accepted
- **Decision:** Phase 1 (surface) changes everything a user sees and cuts default
  outbound calls to Mattermost services. Phase 2 (deep) renames technical
  identifiers (Go module path, npm scopes, binaries, cookies, env vars). Plugin
  API compatibility is decided at Phase 2 start.
- **Links:** No domain yet. Every mattermost.com link goes through one
  placeholder base `https://stickypigeon.example` (one Go const, one TS const).

## ADR-006: Translations are ours to edit (2026-12-14)
- **Status:** Accepted
- **Context:** Upstream forbids editing non-English catalogs outside its
  translation pipeline. A rebrand must change the product name in every locale.
- **Decision:** The product name is replaced in all locale catalogs. The
  upstream rule is removed from `AGENTS.md`, `webapp/AGENTS.md` and
  `server/AGENTS.md`.

## ADR-007: Local toolchain (2026-12-14)
- **Status:** Accepted
- **Decision:** Go and GNU make via scoop, Node 24.11.1 via nvm-windows, Docker
  Desktop for Postgres/MinIO test services.

## ADR-008: Podman instead of Docker Desktop (2026-12-14)
- **Status:** Accepted. Supersedes the Docker part of ADR-007.
- **Decision:** The user chose Podman for containers (Postgres, MinIO and the
  other test services). Docker Desktop stays installed but is not started.
  `docker`/`docker compose` calls in Makefiles go through Podman's
  Docker-compatible CLI and socket.
- **Node/npm:** `C:\Program Files\nodejs` is a real Node 22 install, not nvm's
  symlink. Commands prepend `C:\Users\vijay\AppData\Roaming\nvm\v24.11.1` to
  PATH and run npm as
  `node $NVM_HOME/v24.11.1/node_modules/npm/bin/npm-cli.js`, because the repo
  pins npm 11.6.2 and the global npm is 11.17.

## ADR-009: Desktop app rewritten in Rust on Tauri 2 (2026-12-14)
- **Status:** Accepted (user request: "convert it from TypeScript to Rust").
- **Context:** Mattermost Desktop is Electron + TypeScript. The chat UI is the
  server's web app; the desktop adds tabs per server, tray, notifications, deep
  links, downloads, certificates, updates and a preload API the web app calls.
- **Decision:** New Rust app in `vjk7989/Sticky-Pegion-Desktop` on Tauri 2.
  Native/main-process logic is Rust. The app's own screens (server list, tabs,
  settings, dialogs) are Leptos (Rust → WASM), so no TypeScript remains. The
  server web app loads in Tauri webviews and keeps the desktop API contract the
  web app expects (bridged by a small injected script, the one unavoidable JS
  shim). Electron sources stay as reference until feature parity, then are deleted.
- **Consequences:** Feature parity is tracked against `docs/port-inventory.md`
  in the desktop repo. Windows builds first; macOS/Linux later.

## ADR-010: Companion repos with fresh history (2026-12-14)
- **Status:** Accepted
- **Decision:** `mattermost/desktop` → `G:\saas-run\desktop` →
  `vjk7989/Sticky-Pegion-Desktop`; `mattermost/mattermost-mobile` →
  `G:\saas-run\mobile` → `vjk7989/Sticky-Pegion-Mobile`. Both public, each one
  initial commit; mobile keeps the private `libraries/@mattermost/intune`
  submodule pointer (not fetchable; internal builds only).
- **Mobile builds:** Android on this Windows machine (SDK at `G:\asdk`); iOS
  needs macOS + Xcode and is out of reach here.

## ADR-011: Desktop port architecture (2026-12-14)
- **Status:** Accepted (plan: `desktop/docs/plans/rust-port.md`).
- **Decision:**
  - One `main` window holds a Leptos UI webview plus one child webview per server. This needs
    tauri's `unstable` multi-webview feature, so tauri is pinned exactly. Window-per-server is the
    fallback only if spike SP1 fails.
  - Server webviews append the User-Agent compatibility tokens `Mattermost/6.5.0 Electron/45.2.1`,
    so stock and our servers detect the desktop app. There are no UA-parsing changes server-side.
  - Deep-link scheme is `stickypigeon://` only. Our webapp's SSO hand-off is patched to match (X1).
  - `window.desktopAPI` comes from one init-script shim that calls a single `desktop_api` command,
    allowed by a per-server runtime capability and origin-pinned again in Rust. Tier-2 methods are stubbed.
  - Config lives in `%APPDATA%\com.stickypigeon.desktop\config.json`, with a one-time import of a
    Mattermost Desktop v4 config.
  - Packaging: NSIS per-user installer, unsigned, Windows first.
  - Toolchain is pinned to Rust 1.95.0 with one shared `CARGO_TARGET_DIR` on G:, because disk is tight.

## ADR-012: Mobile rebrand approach (2026-12-14)
- **Status:** Accepted (plan: `mobile/docs/plans/rebrand-android.md`).
- **Decision:**
  - Change only `applicationId` (`com.stickypigeon.app`). The Android `namespace` and the
    Kotlin/Java packages stay `com.mattermost.*`.
  - Deep-link scheme is `stickypigeon://`, and one auth scheme, `stickypigeonauth://`, covers both
    config keys. The server default lists the new scheme first and keeps `mmauth`/`mmauthbeta`;
    a saved server config needs an admin change.
  - A placeholder `google-services.json` with format-valid dummy values and no Mattermost project
    data, so push stays off until the user supplies a real file.
  - The deliverable is `assembleRelease` for arm64-v8a, signed with the debug key until the user's
    keystore exists.
  - The mobile asset generator lives in `branding/` in this repo and writes to the mobile repo
    through `--mobile-root`.
  - The mobile build uses system Node 22.18, with Gradle home, npm cache and TEMP on G:, and LF
    line endings in the mobile tree.
  - The `Mattermost Mobile/` UA and the RN component name `Mattermost` stay.

## ADR-013: i18n gates are measured against baseline (2026-12-14)
- **Status:** Accepted
- **Context:** On the unmodified tree, `make i18n-verify`, `npm run i18n-verify-translations`
  and `i18n/scripts/check_glossary.mjs` already fail. Upstream locale catalogs are out of sync
  with en.json (thousands of missing/extra ids). The checkers also want LF, and the Windows
  working copy is CRLF (`core.autocrlf=true`; the committed blobs are LF). `make i18n-extract`
  on the server drops 171 enterprise-only ids (e.g. `app.pap.*`), because the enterprise source
  is not in this repo.
- **Decision:** An i18n gate passes when a change adds no new errors versus the HEAD baseline
  and no error involves brand text. **Never run `make i18n-extract` in `server/`.** Server
  en.json is edited by script or by hand. The webapp extract (`npm run i18n-extract`) is still
  used because the webapp source is complete.

## ADR-014: Server Go tests run in a Linux container (2026-12-14)
- **Status:** Accepted
- **Context:** On native Windows, the server test packages can't run:
  - `channels/testlib` needs symlink privilege.
  - The config DB store joins embed paths with backslashes.
  - Temp-dir and permission tests assume Unix.
  Upstream CI runs them on Linux.
- **Decision:** Build checks (`go build`, `go vet`) still run on Windows. Go *tests* run in a
  `golang` container on the Podman machine, with the repo mounted and the network shared with
  the `mm-postgres` container (postgres:15; host port 5433, because a native Windows Postgres
  owns 5432). Go caches live in the named volumes `mm-gocache` and `mm-gomod`.
  `TestFindManifest_FolderPermission` is a known Windows-only baseline failure.

## ADR-015: Server Go tests are verified in GitHub Actions (2026-12-14)
- **Status:** Accepted (user choice). Supersedes the local-container part of ADR-014.
- **Context:** The local Podman container fills drive C: and crashes the VM. Native Windows
  cannot run the server test packages.
- **Decision:** `.github/workflows/fork-verify.yml` runs only on pushes to `ci/**` branches.
  - It starts upstream's compose dependencies and runs `go test` in the `golang` image on the
    same network, the way upstream CI does.
  - Two matrix jobs run the same packages, one on the branch and one on `master` as a baseline.
    A failure counts only if it is new on the branch.
  - Packages are set by `VERIFY_PKGS` and `VERIFY_PUBLIC_PKGS`.
  - A server change is pushed to `ci/<task>` and lands on `master` only when green.
- **Note:** The upstream workflows trigger on `master`/`release-*` pushes and on PRs. A `ci/**`
  push runs only fork-verify.

## ADR-016: Huly-style UI and feature set (2026-12-15)
- **Status:** Accepted (user choice).
- **Context:** The user wants Sticky Pigeon to look like Huly (hcengineering/platform) and to have all of its features.
  - Huly is EPL-2.0.
  - Its upstream is frozen ("no longer actively maintained").
  - It is a Svelte/TypeScript microservice stack on CockroachDB, Elasticsearch, MinIO and Redpanda.
- **Decision:** Keep the Mattermost-based Sticky Pigeon.
  - Restyle it to Huly's layout and colours, then re-implement Huly's features in this codebase (Go + React).
  - **No Huly source code is copied.** Huly is a reference for behaviour and look only, because EPL-2.0 does not mix cleanly with this codebase's licences.
- **Huly reference palette** (from `packages/theme/styles/_colors.scss`):

  | Token | Dark | Light |
  |---|---|---|
  | bg | `#161719` | `#F1F1F4` |
  | back | `#0E0F10` | `#D9D9DD` |
  | panel | `#161719` | `#FFFFFF` |
  | navpanel | `#0E0F10` | `#FBFBFC` |
  | popup | `#1F2328` | `#FFFFFF` |
  | accent card | `#22262B` | — |
  | primary | `#5e6ad2` | `#6e79d6` |
  | divider | `#303236` | `#e0e0e0` |
  | content text | `#8a8f98` | `#3c4149` |

  - Shared: button `#205DC2`, link `#377AE6`, positive `#05A05C`, negative `#CB4B42`.
- **Details:** the roadmap is in `docs/plans/phase-3-huly.md`, from lean-planner.

## ADR-017: Feature architecture: core shell plus one in-repo workbench plugin (2026-12-15)
- **Status:** Accepted
- **Decision:** Shell, theme and layout changes go in core, about 10 files. All Huly-style feature areas go in one plugin, `com.stickypigeon.workbench`.
  - Server: `workbench/server`, with its own `go.mod` and a replace to `server/public`.
  - Webapp: workspace `webapp/workbench`.
  - Each area registers one product in the ProductRail.
  - Data lives in Postgres `wb_*` tables through `GetMasterDB`, with an embedded migration runner and an advisory lock. Core tables are never touched.
- **Access:** teamspace = Mattermost team. MVP access is team membership.
- **Verification:** `.github/workflows/workbench-verify.yml`.
- **Details:** `docs/plans/phase-3-huly.md` §1.

## ADR-018: ProductRail is the Huly app-bar (2026-12-15)
- **Status:** Accepted
- **Decision:**
  - The upstream `ProductRail` feature flag defaults to true in the fork.
  - The rail is restyled into Huly's icon app-bar and runs full height.
  - The global header spans only the main columns.
  - The user menu moves to the bottom of the rail.

## ADR-019: Sticky Pigeon themes take the Huly palettes (2026-12-15)
- **Status:** Accepted. Supersedes the colour part of ADR-004.
- **Decision:** Sticky Pigeon Light and Dark use the Huly palettes in `docs/plans/phase-3-huly.md` §2.
  - Theme keys stay the same.
  - Fonts stay DM Sans and Space Mono (user choice).
  - Main text uses Huly's grey exactly (user choice): dark centerChannelColor `#8a8f98`, light `#3c4149`. Secondary text is derived from it, so it is lower-contrast; accepted.

## ADR-020: Calls and Agents are forked from source and rebranded (2026-12-15)
- **Status:** Accepted (user choice, for H12 and H14).
- **Decision:** Fork the source of mattermost-plugin-calls (AGPL-3.0) and mattermost-plugin-agents (Apache-2.0) into Sticky Pigeon repos, rebrand them, and build them ourselves.
  - Licence notices are kept.
  - The Calls fork stays AGPL.
  - Licence gating for group calls is looked at during that wave.
- **ADR-019 addendum (2026-12-15):** Huly's link blue `#377AE6` and dark error red `#CB4B42` are kept exactly, on the user's colour preference. They fall below WCAG AA for text:
  - link on light panel: 4.13
  - link on dark panel: 4.35
  - dark error text: 3.95

  The theme tests pin these measured floors. mentionHighlightLink keeps the earlier accessible values, because it is not part of Huly's palette.

## ADR-021: Inbox by server-side fan-out in plugin hooks (2026-12-15)
- **Status:** Accepted. Supersedes plan §5 "Inbox merges client-side".
- **Decision:** the workbench plugin's MessageHasBeenPosted/Updated/Deleted hooks and the issue API write one `wb_inbox` row per recipient; read state (`read_at`) lives in the plugin. Kinds: `mention` (`@username` only), `reply` (thread followers plus root author), `issue` (tracker activity for creator and current/previous assignee).
- **Why:** Client4 isn't exported to plugins; merging three core feeds client-side means full-text mention search, CRT-owned read state and broken paging. Fan-out gives one read model, real paging and local Go tests, with no core changes.
- **Accepted limits (MVP):** no `@channel/@here/@all`, keyword or group mentions; posts before install aren't covered; Inbox read state is separate from CRT; snippets stored at post time, permission re-checked on read.

## ADR-022: Tracker activity recorded in the API handlers (2026-12-15)
- **Status:** Accepted.
- **Decision:** create/patch/delete handlers record one `wb_activity` row (patch: a JSONB diff of changed fields; description recorded without text) after the store call succeeds; a no-op patch records nothing. Failure to record is logged and does not fail the request.

## ADR-023: Issue keys resolve within one team (2026-12-15)
- **Status:** Accepted.
- **Decision:** `KEY-N` resolves only against live projects of the channel's (or issue's) team; DM/GM posts create no refs. Chat linkify rewrites only identifiers of projects known in the current team, never inside code, links, URLs or @mentions.

## ADR-024: Tracker v2 scopes (2026-12-15)
- **Status:** Accepted.
- **Decision:** labels are team-scoped (one set across a team's projects); milestones (optional `start_at`/`target_at`; a milestone with both dates set serves as a sprint) and components are project-scoped. An issue has at most one milestone and one component and up to 20 labels.

## ADR-025: Issue labels and meta deletes (2026-12-15)
- **Status:** Accepted.
- **Decision:** issue create/patch carry `label_ids` as a full replace; a same-set patch changes nothing. Deleting a label, milestone or component is a hard delete that, in the same transaction, clears it from issues and bumps their `update_at`; it records no activity and sends only the `*_deleted` event. Clients render unknown ids as unset.

## ADR-026: Filters client-side, search server-side (2026-12-15)
- **Status:** Accepted.
- **Decision:** tracker filters (status, priority, assignee, label, milestone, component; `none` = unset) live in the URL query and apply client-side to loaded issues (first 200 per project). Search is server-side, team-scoped SQL ILIKE on title/description plus exact `KEY-N` first, paged 60/200.

## ADR-027: Documents editor is TipTap 3 bundled in the workbench, content stored as ProseMirror JSON (2026-12-15)
- **Status:** Accepted.
- **Decision:** the workbench bundles the TipTap 3.35.1 packages already hoisted in `webapp/node_modules` (MIT; StarterKit, TaskList/TaskItem, Placeholder), with no `package.json` or lockfile change. The host's chat composer is not used (it needs a channel, and Enter submits). Content is stored as `content JSONB`. At save time the server derives `text` (for search) and `ref_text` (code blocks and code marks left out, for issue keys and mentions). Bundle growth to about 450 KB is accepted. Markdown import and export are follow-ups.

## ADR-028: No live co-editing in the Documents MVP; optimistic version check (2026-12-15)
- **Status:** Accepted.
- **Decision:** `wb_docs.version` rises only on title or content change. A PATCH carrying title or content must send `base_version`; a mismatch gives 409. The client autosaves 1 s after the last edit and on blur, and shows a Load latest / Keep mine banner on a conflict or when a remote update arrives while edits are unsaved. Yjs co-editing is a follow-up (H5b): it needs four new dependencies and a relay design, because there is no Go Yjs library to merge on the server. The schema stays compatible (a later `ydoc BYTEA`).

## ADR-029: Document tree by parent_id and sort_order (2026-12-15)
- **Status:** Accepted.
- **Decision:** root documents have `parent_id = ''`. The parent must be a live doc in the same teamspace. Depth is at most 10, and moves that create a cycle are refused. Delete soft-deletes the whole subtree and, in the same transaction, removes its refs, outgoing links and inbox rows. Cross-teamspace moves, sibling drag reorder and trash are follow-ups.

## ADR-030: Teamspaces are team-scoped and public within the team (2026-12-15)
- **Status:** Accepted.
- **Decision:** any team member can read and write every teamspace of the team. All access goes through one helper, so private teamspaces (follow-up) change one place. Names are unique per team, case-insensitive, among live teamspaces. Deleting a teamspace that still has live docs gives 409.

## ADR-031: Document versions are throttled snapshots (2026-12-15)
- **Status:** Accepted.
- **Decision:** a version row is written at create. A content save adds a new row when the latest row is at least 10 minutes old or by another author; otherwise it overwrites that row. At most 50 rows per doc are kept. Restore is a client PATCH of the old title and content with the current `base_version`.

## ADR-032: Doc references reuse wb_refs; doc-to-doc links in wb_doc_links (2026-12-15)
- **Status:** Accepted.
- **Decision:** issue keys in a doc's `ref_text` resolve within the team (ADR-023) and are stored in `wb_refs` with source kind `doc`, so issues list docs under "Mentioned in". Links with `href` containing `/docs?doc=<id>` (at most 50, same team, live) go to `wb_doc_links` and feed doc backlinks.

## ADR-033: Doc mentions use the inbox (2026-12-15)
- **Status:** Accepted.
- **Decision:** `wb_inbox` gains kind `doc` and a `doc_id` column. A body save notifies only newly added `@username` mentions; a comment notifies all of its mentions. Recipients are live team members other than the actor. In the MVP, mentions are typed as plain text; a picker is a follow-up.

## ADR-034: Doc search and stars server-side, recent docs client-side, templates by flag (2026-12-15)
- **Status:** Accepted.
- **Decision:** `GET /teams/{team_id}/docs/search` uses team-scoped ILIKE on title and text, title matches first, paged 60/200. Stars are stored in `wb_doc_stars`. Recent docs are the last 8 ids in localStorage per user and team. Any doc can be flagged `is_template`; "New from template" copies it on the client.

## ADR-035: Calendars are team-scoped: shared team calendars plus one personal calendar per user per team (2026-12-15)
- **Status:** Accepted.
- **Decision:**
  - `wb_calendars.owner_id = ''` marks a team calendar. Any team member can read and write it and its events (as in ADR-030).
  - `owner_id = <user>` marks that user's personal calendar in that team. Each user has exactly one per team, created on the first `GET /teams/{team_id}/calendars` with `INSERT … ON CONFLICT DO NOTHING`. Only the owner can rename or recolour it, and it can't be deleted.
  - Deleting a team calendar hard-deletes its events, participants and inbox rows in one transaction.
  - A team gets no default team calendar; the UI shows an empty state instead.
  - Cross-team views are a follow-up.

## ADR-036: Event visibility, edit rights and websocket audience (2026-12-15)
- **Status:** Accepted.
- **Decision:**
  - **Visibility:** `team` or `private`. Events on a team calendar are always `team`. A `private` event exists only on a personal calendar and is visible to the calendar owner and the participants.
  - **Edit rights:** the owner alone edits personal-calendar events; any member edits team-calendar events. Participants (max 50, each must be a team member) can only read.
  - **Audience:** a `team` event goes to the team. A `private` event goes to the owner plus participants, published one user at a time.
  - **Audience changes on a patch:** the new audience gets `calendar_event_updated`; users who were only in the old audience get `calendar_event_deleted`.
  - **Conflicts:** last write wins, with no version check. A patch that writes nothing returns `changed=false` and publishes nothing.

## ADR-037: Time model: UTC instants, per-event IANA zone, rendering in the Mattermost user timezone (2026-12-15)
- **Status:** Accepted.
- **Decision:**
  - **Storage:** `start_at`/`end_at` are UTC milliseconds. Each event stores its creator's IANA `tz`, validated with `time.LoadLocation` and used only for recurrence expansion. The Go store imports `time/tzdata`.
  - **Display:** the webapp renders in the user's Mattermost timezone, using the same rules as `getUserCurrentTimezone`. `useAutomaticTimezone` may be the string "true". Fallbacks are the browser zone, then UTC; an invalid zone becomes UTC.
  - **All-day events** are floating dates: UTC midnights with an exclusive end, never shifted by zone.
  - **Zone math** uses native `Intl.DateTimeFormat` helpers. A time that falls in a DST gap moves forward; an ambiguous time takes the earlier instant. No luxon or moment-timezone.
  - Weeks start on Monday. Text limits count runes.

## ADR-038: Recurrence is a server-expanded RRULE subset with series-level edits (2026-12-15)
- **Status:** Accepted.
- **Decision:**
  - **Allowed rules:** `FREQ=DAILY|WEEKLY|MONTHLY`, `INTERVAL=1..99`, `BYDAY` (WEEKLY only), and at most one of `COUNT=1..730` or `UNTIL=...Z`. Anything else gives 400. Rules are stored in canonical form. MONTHLY skips months that lack the start's day.
  - **Range pruning:** `series_end_at` is computed at write time.
  - **Expansion:** `GET /events` expands occurrences in the event's `tz` (all-day events in UTC), with a per-series iteration cap and at most 2000 occurrences per response (`truncated`).
  - **Edits** apply to the whole series. "Delete this occurrence" adds an exdate (max 100). Per-occurrence overrides are H6b. Recurring occurrences can't be dragged.
  - **Why it's in the MVP:** standups and 1:1s are the main use of a team calendar.

## ADR-039: The Planner is a view over personal-calendar events with an optional issue_id (2026-12-15)
- **Status:** Accepted.
- **Decision:**
  - A time block is a `private` event on the user's personal calendar.
  - Dropping an issue creates a block with `issue_id` (the issue must be live and in the same team, per ADR-023) and the title `KEY-N title`. Dragging across empty time creates an ad-hoc block.
  - The sidebar lists `GET /teams/{t}/issues/assigned`: the caller's live issues that aren't completed or canceled, max 200, ordered by priority, then update time.
  - A deleted issue leaves its block in place.
  - A to-do backlog and done state are H6b.

## ADR-040: Grid interaction with native pointer events; overlap layout by clusters and greedy columns (2026-12-15)
- **Status:** Accepted.
- **Decision:**
  - **Moving and resizing:** Pointer Events with `setPointerCapture`, a 15-minute snap, and an optimistic PATCH that reverts on error.
  - **Dragging from the Planner sidebar:** HTML5 drag-and-drop (`application/x-wb-issue`). No new dependency. Keyboard users edit times in the dialog.
  - **Week and day layout:**
    - Split each event into per-day segments, clipped to the zoned day.
    - Sort by start, longer first, and group transitively overlapping segments into clusters.
    - Within a cluster, each segment takes the first column whose last end ≤ its start. Width is 1/columns.
    - Minimum height is 15 minutes. All-day and multi-day timed events go in the all-day row.
  - **Month view:** 42 days, up to 3 chips per day plus "+N more".

## ADR-041: Event invitations use the inbox; inbox kinds are team- or channel-scoped (2026-12-15)
- **Status:** Accepted.
- **Decision:**
  - `wb_inbox` gains kind `event` and an `event_id` column.
  - **Who is notified:** creating an event notifies all participants; a patch notifies only newly added ones. The actor, deactivated users, bots and non-members are never notified.
  - **Scoping:** `GET /inbox` treats `issue`, `doc` and `event` as team-scoped kinds (team permission check) and `mention`/`reply` as channel-scoped. This also fixes doc items, which the H5 filter dropped (H5f.1).
  - The list joins the event title and start. Deleting an event or calendar deletes its inbox rows.

## ADR-042: External calendar integration and ICS are deferred (2026-12-15)
- **Status:** Accepted.
- **Decision:**
  - Google Calendar and Outlook sync move to H13.
  - The ICS feed moves to H6b, together with a one-off authenticated `.ics` download. A feed needs per-user secret tokens, because calendar apps can't send the session.
  - Reminders, RSVP and free/busy move to H6b.

## ADR-043: Design tokens as one `--sp-*` CSS layer (2026-12-15)
- **Status:** Accepted. Plan: `docs/plans/phase-3b-design-system.md` §2 and §16.
- **Decision:**
  - The tokens are generated from `webapp/channels/src/sass/tokens/sp_tokens.ts` into `_sp_tokens.scss`, with a `--check` drift test.
  - The Mattermost theme object stays the source for its 26 slots, and `--sp-*` aliases them.
  - Huly surface colours are fixed only for built-in themes (`data-sp-theme="dark|light"`, set in `applyThemeStyles`). Custom themes get values derived from the slot rgb vars (`custom-dark|custom-light`).
  - The shared scales cover colour ramps, type, space, radius, shadow, motion and shell sizes.
  - A bridge, imported from `entry.tsx` after compass-ui styles, re-points compass-ui's root vars to `--sp-*`.
  - New SCSS uses `--sp-*` only.
- **Why:** this gives the whole app (host and workbench) Huly's look from one source while the theme editor and custom themes keep working. Colour values and sizes are facts restated as our own tokens (ADR-016).

## ADR-044: Theme values revision (2026-12-15)
- **Status:** Accepted (user decisions D1 and D3). This supersedes the colour and font parts of ADR-019.
- **Decision:**
  - Text: Huly's .8 alpha made opaque, `#D0D1D1` dark and `#333333` light. Secondary shades use the Huly alpha ramp.
  - Accent: Huly blue, `#5190EC` dark and `#205DC2` light, replacing indigo.
  - Away `#9099A2`, new-message separator `#F47758`, light app bar `#FBFBFC`.
  - The light centre stays `#FFFFFF`, with `#F1F1F4` as the app background.
- **Consequence:** `setThemeDefaults` already resolves built-in types to the current preset, so every user on a preset sees the new colours at once. Custom themes are untouched.

## ADR-045: (withdrawn): saved-preset refresh not needed; `resolveTheme` → `setThemeDefaults` already does it.

## ADR-046: Icon system from Lucide via CSS masks and aliased components (2026-12-15)
- **Status:** Accepted (D8: stroke 1.5).
- **Decision:**
  - The `@mattermost/compass-icons` font classes are replaced by generated CSS-mask classes with the same names.
  - `@mattermost/compass-icons/components` (index and `.js` subpaths) is aliased in webpack and jest to generated components with the same names and props.
  - Glyph source order: Lucide (ISC), then Tabler (MIT), then the original compass path (MIT).
  - The chosen source SVGs and a NOTICE are committed under `src/sp_icons/src/`, and the generator reads only from the repo.
  - The `mattermost` glyph maps to the pigeon mark.
  - Masks carry forced-colours and print rules.
  - Icon `fill:` rules move to `color`.
  - Font Awesome uses gets mask classes from the same generator.
  - The compass font file stays loaded for prepackaged plugins, whose own bundled icons keep the old look.
  - No Huly icons are used (EPL-2.0).
- **Why:** this restyles every icon with no call-site edits. A per-call-site migration would touch about 700 files, and an icon font would need a stroke-outline toolchain fixed at stroke 2.

## ADR-047: Pigeon loader (2026-12-15)
- **Status:** Accepted (D4, D6).
- **Decision:**
  - An original SVG pigeon designed by Fable, with a CSS wing flap and body bob, readable in light and dark.
  - The pigeon is used at 24px and up: first load, `LoadingScreen`, `LoadingSpinner` at 24px and up, the workspace screens, and the workbench via `window.Components.PigeonLoader`.
  - Below 24px and inside buttons, the theme-coloured ring stays.
  - With reduced motion, the wings stop.
  - The first-load screen keeps a short exit fade on `LoadingAnimation__pigeon-shrink`, plus a watchdog timeout so it can never hang.
  - The hex-texture background is deleted.

## ADR-048: Font IBM Plex Sans and Plex Mono (2026-12-15)
- **Status:** Accepted (user decision D2). This supersedes the DM Sans and Space Mono choice (ADR-019, Phase 1 F1).
- **Decision:**
  - Self-hosted woff2 from IBM/Google Fonts (OFL, licence file committed), never from Huly. Subset latin and latin-ext, weights 400–700 plus 400 italic.
  - All font-family literals use `var(--sp-font-sans)` or `var(--sp-font-mono)`.

## ADR-049: Legal footer (2026-12-15)
- **Status:** Accepted (user decision D5).
- **Decision:**
  - The email footer (`api.templates.email_footer_v2`, all locales) and the unsupported-desktop-app page say "© {year} Sticky Pigeon", with no address.
  - The About box keeps the upstream "Copyright Mattermost, Inc." code attribution, under the legal-inc rule.

## ADR-050: The workbench takes visual values only from the host (2026-12-15)
- **Status:** Accepted.
- **Decision:**
  - The plugin uses host `var(--sp-*)` names, through `workbench/src/style_tokens.ts`, which holds names only.
  - It uses the host loader through `window.Components.PigeonLoader`, with a text fallback.
  - It has no palette of its own. Label colours use `--sp-label-*`, under our own names.

## ADR-051: Roadmap additions (2026-12-15)
- **Status:** Accepted (user decision D7: all four groups).
- **Decision:** after H14, add these waves:
  - H15 Time reports (estimates, reported time, per-user and per-project reports).
  - H16 Test management (suites, cases, runs and results linked to issues).
  - H17 Controlled documents / QMS (approval workflow, sign-off, effective versions, training records).
  - H18 Custom cards and processes (user-defined record types, workflow automation).
  - H19 Surveys and polls.
  - Screen and video recording joins H12.
  - Smaller items join existing waves: approvals in H8, public share and print in H5b, message templates, PR diffs in H13.
  - Each wave gets its own plan section when it starts.

## ADR-052: Working method: GSD phase loop with fixed model roles (2026-12-16)
- **Status:** Accepted (user request: follow open-gsd/gsd-core for structure).
- **Decision:** every phase runs the GSD loop, used as a method only (the tool isn't installed).
  - **Discuss:** user decisions go into `docs/phases/<phase>/CONTEXT.md`, which states the goal, decisions and requirement ids.
  - **Plan:** Opus does the research and the plan (`docs/plans/<phase>.md`). A second, independent Opus agent checks the plan before execution. At most 2 Opus planning or orchestration agents run besides the main session.
  - **Execute:** waves of parallel Sonnet `lean-developer` agents. Each one gets a fresh context and a complete brief, follows YAGNI, touches at most 5 files and has one verify command. Developers are always Sonnet.
  - **Verify:**
    - Opus `lean-test-writer` writes the edge tests for each sub-task.
    - Haiku `lean-test-runner` runs them and reports.
    - At the end of a phase, an Opus verifier checks goal, decision and requirement coverage, and writes `docs/phases/<phase>/VERIFICATION.md` with fix plans.
    - Fixes go back to the developer who wrote the code, and Haiku re-runs.
  - **Ship:** commit green work, push, and update `todo.md`, the ADRs and `hand-off.md`.
  - **Exception:** Fable (CLAUDE.md R3.9) is kept for visual judgement only, such as the pigeon art and screenshot reviews.
- **Why:** fresh-context subagents avoid context rot. Recorded decisions and requirements let the verifier check that what was built matches what was decided.

## ADR-053: Restyle token-use rule (2026-12-16)
- **Status:** Accepted. Plan: `docs/plans/phase-3b-restyle.md` §1 and §8.9.
- **Decision:** Every declaration a 3b.4 sub-task adds or changes uses a `--sp-*` token. Theme variables that have a theme-following token are banned. Those without one stay allowed: active border/colour, unread, sidebar header, mention, new-message separator, `--error-text`, `--sidebar-text-hover-bg` and their `-rgb` forms. No hex or `rgb()` literals. The 3b.4.0 helper enforces this in tests. Email HTML keeps literal hex.
- **Custom themes:** `--sp-focus` follows `--button-bg` in `custom-*`. Danger uses `--error-text`. Alias tokens `--sp-error-text`, `--sp-mention-bg` and `--sp-nav-active` point at the theme slots.

## ADR-054: Frozen-diff fixtures move with the code (2026-12-16)
- **Status:** Accepted.
- **Decision:** When a 3b.4 sub-task changes a line pinned by `__fixtures__/icon_fill_to_color_{a_h,i_n}.json`, the same sub-task updates that file's fixture entries. The invariant checks never loosen: no unguarded svg fill, no unresolved `v()`, compile.

## ADR-055: Email template colours (2026-12-16)
- **Status:** Accepted.
- **Decision:** Emails stay light. They use literal hex, because mail clients don't support CSS variables. Mapping:
  - #1C58D9, #2389D7, #1C6FBC, #2962FF, #1E53E6 → #205DC2
  - #145DBF, #1E325C → #1C52AB
  - #6DA4EB → #5190EC
  - #3F4350, #3D3C40 → #333333
- **Sources:** the `.mjml` sources and `partials/` are the source of truth. Each built `.html` is edited identically.

## ADR-056: Restyle layout and theming choices (2026-12-16, user)
- **Status:** Accepted.
- **Decisions:**
  - App bar 68px, Huly's width (`--sp-appbar-width`).
  - The System Console follows the user's theme: `--sys-*` point at tokens.
  - The 24 tracker label colours are restated from Huly's palette under our own names. They are declared as literal `#rrggbb` in one theme-independent block, and the picker stores the resolved hex, so the server contract is unchanged.
  - Derived button states use fixed hexes for built-in themes and `color-mix` only for custom ones, because the browser targets predate `color-mix`.
  - Unthemed pages follow `prefers-color-scheme`.

## ADR-057: Independence from Mattermost and Huly (2026-12-16, user)
- **Status:** Accepted. Plan: `docs/plans/phase-4-independence.md`.
- **Decision:**
  - The shipped product makes no runtime calls to Mattermost-run or Huly-run services.
  - Pinned open-source libraries from public registries are allowed.
  - We fork only:
    - git-sourced dependencies
    - code we modify
    - services we must run ourselves
- **Organization:** the GitHub org is `sticky-pigeon` (user creates it in the web UI). Repos are `sticky-pigeon`, `sticky-pigeon-desktop` and `sticky-pigeon-mobile`. Library forks are fresh imports, with no "mattermost" in their names.
- **Domain:** none yet; GitHub URLs stand in.
- **Mobile push:** not in v1. Revisit with our own push proxy later; the user wants a reminder.
- **Enterprise code:** `server/enterprise/` is deleted in the org repo and never linked.
- **Detailed decisions** (`server/public` path kept with a replace, npm scope rename deferred, no Mattermost prepackaged plugins, no FIPS): recorded in plan §2 and §9.

## ADR-058: Org name, code rename and trademark rename (2026-12-16, user)
- **Status:** Accepted. This amends ADR-057.
- **Org name:** the user created the org as **`stickypigeon`** (no hyphen; https://github.com/stickypigeon). The repos will be `stickypigeon/sticky-pigeon`, `stickypigeon/sticky-pigeon-desktop` and `stickypigeon/sticky-pigeon-mobile`.
- **Go module path:** rename to `github.com/stickypigeon/sticky-pigeon/server` **after the 3b restyle** (Stage 3). `server/public` keeps its import path, with an in-repo `replace`. The npm scope rename is deferred.
- **Trademark:** rename the Mattermost mark in shipped artifacts **now**. This covers the server binary, dist and tarball names, CLI help, and the desktop publisher. A built-artifact branding check is added to the independence gate.
- **Gate (user, 2026-12-16):** nothing is pushed or transferred to the `stickypigeon` org until the application is completely built, working and verified. Work continues on the current `vjk7989/*` repos. Stage 5 (transfer, forks, rulesets) runs only after the final verification and the user's go-ahead.

## ADR-059: todo.md as a GSD board; only the test runner marks done (2026-12-16, user)
- **Status:** Accepted.
- **Decision:** `todo.md` becomes a GSD-style board: a kanban summary on top, then one table per phase (ID | Task | Status | Note). The `[ ]`/`[.]`/`[x]` markers stay in the Status column.
- **Who marks done:** a row reaches `[x]` only when the Haiku test runner's final run is green and the orchestrator has accepted the result. The runner writes the marker and the test counts; developers and test writers never set it.
- **Process change:** every Haiku commit-check brief names the row to mark on green.
- **Also updated:** CLAUDE.md rule 7.

## ADR-060: Theme `-rgb` slots allowed in the console variable bridge (2026-12-16)
- **Status:** Accepted. Amends ADR-053.
- **Context:** In `_sys_css_variables.scss` (3b.4.20), the `--sys-*-rgb` variables must point at the theme's own `-rgb` slots. No `--sp-*-rgb` token exists for these seven: `--away-indicator-rgb`, `--button-color-rgb`, `--center-channel-bg-rgb`, `--dnd-indicator-rgb`, `--link-color-rgb`, `--online-indicator-rgb`, `--sidebar-bg-rgb`. ADR-053 bans some of these.
- **Decision:**
  - These `-rgb` slots are allowed in `_sys_css_variables.scss` only. It is a bridge file, not a styling rule.
  - The test pins the exact list.
  - We add no new `--sp-*-rgb` tokens until a styling task needs them (YAGNI).
- **Note:** `--sys-away-indicator-dark` now follows `--away-indicator-dark` (#c79e3f), where it used to be a fixed #997113. Its unused `-rgb` literal stays at the old value. Nothing reads it, and a test pins that.

## ADR-061: Text contrast and AA-only tokens (2026-12-16, user)
- **Status:** Accepted. Amends ADR-053.
- **Context:** Edge tests measured Huly's `--sp-text-secondary` (base text at 0.6 alpha) at 3.7:1 on white in the light theme, below WCAG AA 4.5:1. It is used in about 55 places (subtitles, descriptions, hints). Tertiary (0.5) measures about 2.8:1.
- **Decision (user, 2026-12-16, "Darken secondary only"):** `--sp-text-secondary` alpha goes from 0.6 to 0.72 in `src/sass/tokens/sp_tokens.ts`, giving about 5:1 on white. `--sp-text-tertiary` stays at 0.5 and is used only for small meta text (timestamps, footers, counts). Body or descriptive text must not use tertiary.
- **Also:** two `:root` AA tokens for solid bars, `--sp-positive-solid` (#037A47) and `--sp-on-warning` (#1E1F21), are added to the generator, not hand-edited into `_sp_tokens.scss`.
- **Rule:** `_sp_tokens.scss` is generated. Edit `sp_tokens.ts` and run `node scripts/build_sp_tokens.mjs`. `sp_tokens.test.ts` fails on drift.

## ADR-067: Text blue is `--sp-link`; primary is for fills (2026-12-17)
- **Status:** Accepted. Amends ADR-053. Source: visual audit R1 (`docs/phases/3b/VISUAL-AUDIT.md`).
- **Context:** `#205DC2` (`--sp-primary`/`--button-bg`) measures 2.1-2.9:1 as text on dark surfaces. Built-in `linkColor` `#377ae6` is 4.13:1 on white.
- **Decision:** Built-in `linkColor` becomes light `#205dc2` and dark `#6aa0f0` (≥4.9:1 on every built-in surface, including popup hover `#2C3139`). `#5190EC` was rejected (4.08 on `#2C3139`). `--sp-link` is the accent for text and icons. `--button-bg` and `--sp-primary` are for fills only. A guard test (3b.7.29) fails on `color: var(--button-bg|--sp-primary)` in SCSS. Light `newMessageSeparator` becomes `#c43e26` (5.2:1). Custom themes are unchanged.

## ADR-068: Tokens `--sp-color-scheme` and `--sp-danger-text` (2026-12-17)
- **Status:** Accepted.
- **Decision:** `--sp-color-scheme` (light/dark) is applied as `:root { color-scheme: var(--sp-color-scheme) }`, so native controls, including workbench date pickers, follow the theme with no per-input override. `--sp-danger-text` is light `#B34139`, dark `#F47171`, custom `var(--error-text)`, and is used for destructive text. The theme's `errorTextColor` stays, because `--error-text` is also used as a fill under white text. Both are generated from `sp_tokens.ts`.

## ADR-069: Enterprise upsell and Mattermost branding removed from the UI (2026-12-17)
- **Status:** Accepted. Follows the user's rebrand direction and ADR-057 (independence).
- **Decision:** Remove licence-gated console upsell (key icons, "Contact sales" items, the unlicensed Export button), the edition badges and the product-menu edition item, the external marketplace banner, the "© Mattermost" footer and template lines, and the Mattermost community and forum copy. **Kept:** the About modal's `about.copyright` legal notice, as AGPL §5(d) requires.

## ADR-070: sp_icons generator rules (2026-12-17)
- **Status:** Accepted. Amends ADR-054.
- **Context:** Audit R3: icons drawn as solid discs or squares, or collapsed to 4-8px. The 3b.3.7 fill-to-color change is not the cause.
- **Decision:**
  - `"fill": "knockout"` icons cut their inner shapes out with an SVG mask.
  - The base `::before` gets `flex-shrink: 0`.
  - Every `icon-*` class used in channels or workbench TSX must exist in `map_a_l` or `map_m_z`, enforced by a guard test.

## ADR-071: One-regex sweeps may exceed 5 files (2026-12-17)
- **Status:** Accepted. Exception to CLAUDE.md rule 2.
- **Decision:** A sweep that applies one regex in place (the same line, so pinned fixture line numbers do not move) and adds a guard test may touch more than 5 files. Examples: 3b.7.28 (Metropolis to `var(--sp-font-sans)`) and 3b.7.29 (primary as text to `--sp-link`). A sweep runs alone among channels-SCSS work.

## ADR-072: Placeholder text reaches about 4.5:1 (2026-12-17, user)
- **Status:** Accepted. Amends ADR-061.
- **Decision (user, "Raise to ~4.5:1"):** `--sp-text-placeholder` alpha goes from 0.4 to about 0.67, enough to reach ≥4.5:1 on the light panel and on dark surfaces. Secondary stays 0.72, so placeholders remain slightly lighter than secondary text. Tertiary stays 0.5 for meta text only.

## ADR-073: Compass buttons are recoloured through `--button-fg` (2026-12-17)
- **Status:** Accepted. Extends ADR-067 and ADR-068.
- **Context:** The compass button label span reads `color: var(--button-fg)`, so a `color` override on the button never reaches the label (3b.8.6).
- **Decision:** Recolour compass buttons by setting `--button-fg`, scoped by `[class*='_button--…_']` prefix matches, because the hash suffix changes between builds. Unfilled destructive buttons get `--sp-danger-text` at (0,5,0), which beats compass rest rules whatever the load order. The rule excludes primary (filled), inverted and disabled buttons. A (0,7,0) rule covers compass's (0,4,0) dim hover, focus and active states.

## ADR-074: ADR-067 guards cover rgb forms, platform and TSX (2026-12-17)
- **Status:** Accepted. Extends ADR-067.
- **Decision:** The guards `accent_text_guard` (scss, channels and platform) and `TSX_FILL_AS_TEXT` reject fill-blue used as text in these forms, in any case: `var(--button-bg|--sp-primary[, fallback])`, `functions.v(...)`, and `rgb[a](var(--button-bg-rgb)[, 1|1.0|100%])`. The TSX guard also rejects quoted `'var(--button-bg)'` inside `${}` interpolations. Alpha below 1, `background-*`, `border-*`, JSX `color=` props and comment lines are allowed.

## ADR-075: Unlicensed upsell pages are not routable; licence page is legal-only (2026-12-17)
- **Status:** Accepted. Extends ADR-069.
- **Decision:**
  - `AdminConsole.renderRoutes` skips any item whose `restrictedIndicator.shouldDisplay()` is true. This is the sidebar's rule, so a typed URL falls through to the first enabled page.
  - Without a licence, the licence page shows only the left-panel legal notices, verbatim: no right panel, Compare Plans or EE Terms.
  - The locked "Manage User Settings" button is removed.
  - Renaming the legal notices would be new copy and needs the user.

## ADR-076: Signed-out error page follows the OS theme (2026-12-17)
- **Status:** Accepted.
- **Decision:** `ErrorPageTheme` calls `useUserTheme` only from a signed-in child. A signed-out `/error` gets the same unthemed, OS-following Sticky Pigeon theme as login.

## ADR-077: Control heights in the console and settings footer (2026-12-17)
- **Status:** Accepted.
- **Decision:** The following controls are 32px: compass medium buttons inside `.admin-console` and `.setting-list-item__buttons` (6 + 20 + 6), the console rows-per-page select, and modal footer buttons. These keep their own heights: the composer, auth pages, the floating-label `Input` and the workbench. Workbench control heights are deferred to their own pass (N14).

## ADR-078: Workbench danger text uses `--sp-danger-text` (2026-12-17)
- **Status:** Accepted. Extends ADR-068.
- **Decision:** Workbench `style_tokens.errorText` is `var(--sp-danger-text)`. Custom themes fall back to `--error-text`.

## ADR-079: Modal footer buttons keep 40px; corrects ADR-077 (2026-12-17)
- **Status:** Accepted. Amends ADR-077.
- **Context:** ADR-077 listed "modal footer buttons" among the 32px controls. The shipped rule (`_buttons.scss`, 3b.8.16) is scoped to `.admin-console` and `.setting-list-item__buttons`. Modals render in a portal outside `.admin-console`, so confirm modals opened from the console (for example Revoke all sessions) keep 40px. The 3b.8.R re-audit flagged the mismatch.
- **Decision:** Modal footer buttons keep the Compass medium height (40px). Only the console and the settings Save/Cancel footer are 32px. A sitewide modal pass would touch every modal and its pinned tests; it is not needed for any accepted finding.

## ADR-080: 3b.8 re-audit deferrals (2026-12-17)
- **Status:** Accepted.
- **Context:** `docs/phases/3b/VF-REAUDIT.md` found no P0 or P1 NOT FIXED. Some items were deferred in `docs/plans/phase-3b8-vf-fixes.md` without an ADR.
- **Decision:** These stay deferred past Phase 3b and are recorded here:
  - All P2 rows marked "DEFERRED (plan)" in VF-REAUDIT.md: V1-7, V1-8, V1-9, V2-6, V2-8, V2-9, V3-12, V6-3, V6-4, V7-5, V7-10…V7-14, the empty global header, N6, N8, N9, N10 (marketplace error banner, product decision pending), N11, N12, N13, N15, N16.
  - V3-7: the tag colour is fixed; the truncated "Permission required" text is a layout change, deferred.
  - V1-2 / N5: the rail and console team initials already use IBM Plex Sans, the sidebar's face. Not a defect; no change.
  - VE-1, VE-2 (email templates): verification waits on 3b.8.17, which needs Docker Desktop working again.
  - The licence "Remove" link (N4) cannot be shown on an unlicensed server; it is covered by the `_buttons.scss` destructive-link rule and its tests.

## ADR-081: Sidebar header buttons use alpha 0.72 (2026-12-17)
- **Status:** Accepted. Applies ADR-072's 4.5:1 target to the sidebar.
- **Decision:** The shared rest-state colour of the sidebar's Find channel, invite, back and forward buttons (`_sidebar-left.scss:211`) is `rgba(var(--sidebar-text-rgb), 0.72)`: light 4.83:1, dark 6.17:1 against the 0.08 button tint (was 3.89 / 5.17 at 0.64). The line carries the `// ADR-072` marker.
- **Known gap:** the same rule's selector list has a typo (`.SidebarFilters_filterButtontton`). The real filter button gets its colour from `_sidebar-left.scss:286` at 0.64, about 4.13:1 in light. It is deferred as a P2 follow-up (3b.8.19), because fixing it moves pinned lines.

## ADR-082: Phase 3b P2 deferral addendum (2026-12-17)
- **Status:** Accepted. Extends ADR-080.
- **Context:** The phase-end verifier found P2 rows in `docs/phases/3b/VF-REAUDIT.md` that are PARTLY fixed or new, with no ADR.
- **Decision:** These are deferred past Phase 3b. None blocks a requirement (R6 PASS):
  - V5-7: the error page's theme is fixed (ADR-076); its left-anchored layout stays.
  - V7-7: the workbench navigator is 282px against Huly's 280px.
  - The 12h/24h mix: workbench docs history shows 12-hour time while the calendar week view shows 24-hour.
  - Re-audit new regression 2: in dark, the console teams-list search input does not fill its bordered wrapper, and its placeholder is 4.27:1.

## ADR-083: 100x invariants at phase end (2026-12-17)
- **Status:** Accepted (user request).
- **Decision:** At the end of each phase or big task, one agent runs the 100x engineer skill (0.1.8, installed from the checksum-pinned release) to turn the phase requirements into invariants under `verify/`. Each check must fail on a planted bug. Findings are fixed through the normal GSD loop. It is not run for small changes. Phase 3b: 6/6 rows hold (R1–R5), 17 planted bugs caught, no product defects. R6 stays covered by `VF-REAUDIT.md`.
- **Consequence:** `verify/` is tracked. `.100x/` stays local. Re-run `100x verify run` before a phase closes.

## ADR-084: Phase 4 Stage 1 reconciliation (2026-12-17)
- **Status:** Accepted.
- **Decision:** The final Stage 1 plan is `docs/plans/phase-4-stage1.md`. It applies §10–§12 of `phase-4-independence.md`.
  - P4.1.11 (submodule) moves to 4.4.1.
  - P4.1.12 (E2E images) becomes P4.4.7.
  - `docs-cd.yml`, which deploys to Mattermost's AWS, is deleted in Stage 1 rather than disabled. Disabling a workflow is server-side state that lives outside git.
  - Server CI (DOCKERHUB) stays in P4.4.2. Until then, fork-verify on a `ci/**` branch is the server gate.

## ADR-085: Licence files shipped and server binary name (user decisions, 2026-12-17)
- **Status:** Accepted. Answers user questions Q1 and Q2.
- **Q1:**
  - Stop shipping `MIT-COMPILED-LICENSE.md`. That grant covers only Mattermost-built binaries.
  - Ship `LICENSE.txt` and `NOTICE.txt` in the dist.
  - The Team Edition licence panel reads: "Sticky Pigeon is licensed under AGPL v3.0 (server) and Apache 2.0 (webapp and admin tools). See LICENSE.txt and NOTICE.txt in your install directory."
  - The root `LICENSE.txt` is unchanged. Task: P4.1.13b.
- **Q2:**
  - The server binary, dist directory and release tarball are named `sticky-pigeon` (`sticky-pigeon.exe` on Windows). The rename happens at package time, so `cmd/mattermost` is unchanged.
  - `mmctl` keeps its name, because CI, E2E and the docs depend on it.
  - The CLI help text says Sticky Pigeon. This supersedes the hand-off note to "keep Mattermost in CLI help". Tasks: P4.1.14a and P4.1.14b.

## ADR-086: Push servers: the webapp offers Off and Custom only (2026-12-17)
- **Status:** Accepted.
- **Decision:**
  - The System Console push dropdown offers Off and Custom for every licence. A stored MHPNS or MTPNS URL shows as Custom, with the URL kept.
  - The server's MHPNS constants (`push_notification.go`) stay, as detection only: they clear MHPNS URLs. The 6.1 egress gate allowlists them.
  - Mobile push is still deferred from v1 (D7).

## ADR-087: Giphy uses the admin key only; the picker is off by default (2026-12-17)
- **Status:** Accepted.
- **Decision:**
  - `getGiphySdkKey` returns the configured key in every environment, or `""` when none is set.
  - The built-in Mattermost key, the test key constant and the `MM_GIPHY_SDK_KEY` LDFLAG are removed.
  - `EnableGifPicker` defaults to false. An admin who adds their own key turns it on.

## ADR-088: In-tree server/enterprise deleted; no sourceavailable dev default (2026-12-17)
- **Status:** Accepted. Task: P4.1.10 (with P4.1.7 first).
- **Decision:**
  - `server/enterprise` (76 files, Mattermost Source Available licence), the root `LICENSE.enterprise`, `cmd/mmctl/commands/enterprise.go` (enterprise-tag dep pins only) and `channels/app/metrics_test.go` are deleted.
  - mmctl keeps the 8 compliance-export job-data keys as local constants (P4.1.7), so nothing in the server module imports `server/v8/enterprise` under any tag set.
  - Dev builds no longer add the `sourceavailable` tag.
  - The Elasticsearch/OpenSearch make targets and their two `server-ci.yml` jobs are removed: they only tested the deleted in-tree code.
  - The Makefile hooks for the separate private repo (`BUILD_ENTERPRISE_DIR`, `test-server-ee`) stay; they do nothing without `../../enterprise`.
  - No `go mod tidy` / `make modules-tidy` (the deleted code was in the same module).
- **Guard:** `server/build/check_no_enterprise.sh` (9 checks, 12 planted bugs caught).

## ADR-089: Deletions and generated files are exempt from the 5-file sub-task limit (2026-12-17)
- **Status:** Accepted.
- **Decision:** The ≤5-file rule counts hand-edited files. Whole-file deletions (e.g. 76 files in P4.1.10, 10 in P4.1.6) and regenerated outputs (goldens, generated docs) do not count, as long as the sub-task keeps one AC set and one verify command.

## ADR-090: AGPL §13 source offer in the About dialog (2026-12-17)
- **Status:** Accepted. Task: P4.1.13a.
- **Decision:**
  - The non-cloud About dialog shows a "Source code" link (`about.sourceCode`) to `https://github.com/stickypigeon/sticky-pigeon/tree/<BuildHash>`, or to the repo root when BuildHash is empty, missing, `dev` or `none` (exact match, not trimmed; BuildHash is build-set).
  - The URL is a constant in `about_build_modal.tsx` (no config option, YAGNI). It names the org repo ahead of the org push (ADR-058 gate); the link resolves once the repo is published.
  - ExternalLink adds no UTM params for github.com; it opens with `noopener noreferrer`.

## ADR-091: start_dependencies waits with public busybox, not Mattermost's image (2026-12-18)
- **Status:** Accepted. Task: P4.1.1b.
- **Decision:**
  - The `start_dependencies` service (generator `build/docker-compose-generator`, `build/docker-compose.yml`, `docker-compose.yaml`) uses `busybox:1.36` with `sh -c <script> wait host:port...` in place of `mattermost/mattermost-wait-for-dep:latest`. The service name is unchanged, so workflows need no edits.
  - The script tries `nc -w 1 host port </dev/null` up to 300 times, 1s apart, per dependency; it prints `ok host:port`, or `timeout waiting for host:port` and exits 1.
  - `-w` is used, not `-z`: in busybox 1.36 `-z` exists only under the optional `NC_110_COMPAT`, while `-w` is under `NC_EXTRA` (default on).
  - Every shell `$` is written `$$` in the compose files and in the generator output, which is piped to `docker compose`.
- **Verification:** generator tests in `build/docker-compose-generator/main_test.go` (stub `nc`); real busybox `nc` is exercised by fork-verify, which runs `start_dependencies`.

## ADR-092: Desktop update feed, diagnostics and signing cut from Mattermost (2026-12-18)
- **Status:** Accepted. Tasks: P4.1.8a, P4.1.8b, P4.1.14c (desktop repo `vjk7989/Sticky-Pegion-Desktop`).
- **Decision:**
  - Update feed `https://stickypigeon.github.io/sticky-pigeon-desktop`. Linux update and release links go to `github.com/stickypigeon/sticky-pigeon-desktop/releases` (the release link keeps `/releases/tag` because the code appends `/v<version>`; the feed must publish versions without a leading `v`).
  - Mac App Store and Windows Store URLs are `''`. Non-store Windows builds now show "Download update" and download manually (renderer reads `window.process.windowsStore` from the preload), as non-store Mac builds already did; only an AppX build shows "Open Windows Store".
  - Diagnostics no longer pings `community.mattermost.com`: the internet-connection step and `IS_ONLINE_ENDPOINT` are removed; `isOnline` resolves false without a URL instead of falling back.
  - Windows code signing: `azureSignOptions: null` (no Mattermost Azure profile). Author `Sticky Pigeon <feedback@stickypigeon.example>`, homepage the org repo. No publish section added.
  - Left for the desktop rebrand (P4.4.5): `appId`, `productName`, MSI `upgradeCode`, package `name`, the `mattermost-desktop-*` artifact names the manual-download URL expects, and the help/academy/report links in `constants.ts`.
- **Environment notes:** desktop `npm ci` needs `--ignore-scripts` on this machine (VS Build Tools lack ATL for `windows-focus-assist`); desktop lint needs `ESLINT_USE_FLAT_CONFIG=false` because a stray `G:\eslint.config.js` hijacks ESLint 8.

## ADR-093: Docker image is built from our own sticky-pigeon package on public bases (2026-12-18)
- **Status:** Accepted. Task: P4.1.1a (pulled forward from wave 4 so master never pairs the renamed package with the old Dockerfile).
- **Decision:**
  - `server/build/Dockerfile` takes `ARG PACKAGE` (no default; a `test -n` guard fails the build when empty) pointing at our `sticky-pigeon-team-linux-amd64.tar.gz`. It extracts at `/`, so the install root is `/sticky-pigeon`; CMD is `/sticky-pigeon/bin/sticky-pigeon`, HEALTHCHECK `/sticky-pigeon/bin/mmctl`.
  - Bases default to the public `cgr.dev/chainguard/static:latest-glibc` and `cgr.dev/chainguard/go:latest-dev` (unpinned; pin digests in the org CI, P4.4).
  - The `mattermost` user keeps uid/gid 2000 and its name; its home moves to `/sticky-pigeon` so lib/pq finds `$HOME/.postgresql`.
  - `Dockerfile.fips` and `docker-preview/` are deleted. `server-ci-artifacts.yml` passes `--build-arg PACKAGE=${MM_PACKAGE}`; its S3 and registry names are P4.4 work.
- **Guard:** `server/build/check_dockerfile.sh` (39 checks, cross-checked against `make -n` packaging).
- **Not verified locally:** an actual image build (Docker broken on this machine).

## ADR-094: Licence pointers name LICENSE.txt and NOTICE.txt (2026-12-18)
- Context: `MIT-COMPILED-LICENSE.md` is no longer shipped (P4.1.13b), but `LICENSE.txt:7` and three copies in `NOTICE.txt` still pointed at it.
- Decision (user): the four lines now read "See LICENSE.txt and NOTICE.txt included in compiled versions for details". No other licence wording changes; ADR-085 still holds for the rest of `LICENSE.txt`.
- Guard: `server/build/check_package_names.sh` fails if MIT-COMPILED returns, if a pointer names a missing file, or if `build/MIT-COMPILED-LICENSE.md` reappears.

## ADR-095: Go module path is github.com/stickypigeon/sticky-pigeon/server (2026-12-18)
- Context: Phase 4 Stage 3. The main module was `github.com/mattermost/mattermost/server/v8`.
- Decision: rename it to `github.com/stickypigeon/sticky-pigeon/server` with `branding/rename_module.py` (one scripted commit). Drop `/v8`, because the main module is never fetched by another module. `server/public` and the `@mattermost/*` npm names stay (D5 deferred).
- No `server/public` `replace` is added (amends ADR-058). P4.3.0 showed `GOWORK=off` already resolves, using the published `server/public` v0.6.1. Every real build (make, CI, fork-verify) goes through `go.work` and the local copy. A replace without a permitted `go mod tidy` would change the resolved code in the rename commit.
- Consequence: branches made before the rename are rebased by re-running `rename_module.py --apply` (idempotent) and gofmt.

## ADR-096: Scripted bulk edits with their own tests are exempt from the 5-file limit (2026-12-18)
- Extends ADR-089. A bulk edit is exempt when a script makes it, the script has its own unit tests and a `--check` mode, and the commit holds only the script's output plus gofmt.

## ADR-097: What keeps the old server/v8 path (2026-12-18)
- `docs/**` historical and upstream text, URLs, `verify/*.tsv` and `verify/red/` records, and the rename script and its test fixtures keep `mattermost/mattermost/server/v8` on purpose. The residual grep in `docs/plans/phase-4-stage3.md` allowlists them.

## ADR-098: Server CI builds its own image in the run, no registry or secrets (2026-12-18)
- Context: Server CI failed on every push since the fork, at a DockerHub login for Mattermost's build images.
- Decision: `setup-buildenv` builds `server/build/Dockerfile.buildenv` (public golang base) as `localhost/sp-build-server:<tag>` and passes it as an artifact. `load-buildenv` builds it itself when no artifact exists (weekly, nightly, cache-warm). Dropped: the FIPS lanes (image in Mattermost's private Chainguard registry), Codecov, Zephyr, the flaky-test webhooks and Sentry. Shards run on `ubuntu-latest`. `ci-complete` now fails when any job it needs fails.
- Guard: `server/build/check_server_ci.sh` (denylist, deleted files, exact image name, first FROM, caller/callee secrets and inputs) with harness `check_server_ci_test.sh` (51 cases).
- Evidence: run 50311104758 fully green, about 20,000 tests across 102 packages in 4 shards, plus mmctl, lint, vet-api, generated files and build.
- Alternative deferred: our image cached on GHCR (route C).

## ADR-099: Mattermost-only workflows deleted (2026-12-18)
- `server-ci-artifacts.yml`, `sentry.yaml` and `build-server-image.yml` are deleted, along with `.github/actions/save-junit-report-tms`. The workflow halves of `check_dockerfile.sh` AC5 and `check_package_names.sh` AC4 go with them (amends ADR-093). P4.4.4 `release.yml` will re-check the Dockerfile `PACKAGE` contract.
- Fix round 1 also removed leftovers from the Stage 1 enterprise deletion that CI exposed: the test shards' `find ./enterprise`, 24 go.mod requirements only enterprise used (diff taken from CI modules-tidy, not run locally), and stale mmctl test expectations.

## ADR-100: dependabot and CODEOWNERS on the personal repo (2026-12-18)
- dependabot covers github-actions, gomod (`/server`) and npm (`/webapp`): weekly, at most 5 open, one group each. No `reviewers`. gomod ignores `github.com/mattermost/mattermost/server/public`, which is served locally through go.work.
- `CODEOWNERS` is `* @vjk7989` until the org move (P4.5.4 switches it to the org team).

## ADR-101: independence gate design (2026-12-18)
- `branding/check_independence.py` (stdlib only) checks five rules:
  - `egress`: Mattermost service hosts; a superset of the S1 ledger regex.
  - `npm-git-dep`: git-hosted `mattermost/` npm dependencies.
  - `uses-mattermost`: `mattermost/` actions in workflows.
  - `huly`.
  - `giphy-key`.
- Two scopes: `src` (shipped paths) and `dist` (the built webapp, which Web App CI scans right after `npm run build`).
- Allowlist `branding/independence_allowlist.tsv`: scope, path glob, rule and a required reason. An entry that matches nothing fails, so the list cannot go stale. Today it has 19 src entries and 1 dist entry.
- `.github/workflows/independence.yml` runs the scanner and its 57 tests. It also calls the existing `check_no_enterprise.sh` (which holds the `go list -deps` enterprise check), `check_no_prepackaged_plugins.sh` and `check_package_names.sh`, which had never run in CI before. Nothing is reimplemented.
- `verify/s1_*.check.mjs` stay as the local 100x ledger.
- Rejected: a check that fails on the word "Mattermost" in built artifacts (ADR-058 §11). The local dist has 34,017 hits in 304 files: licence headers that must stay (ADR-085) and internal module names kept by D5. It would need an allowlist covering nearly every file and would catch nothing. User-visible text is already guarded by the branding tests and the r1 ledger. A narrower check of visible English text can be added later if needed.
- Evidence: Independence 50341242430, Web App CI 50341242288 (dist scan OK on a fresh build), Server CI 50341242535 and fork-verify 50341237083, all green on 3d4ce435.

## ADR-102: shipped-path scope for the independence gate (2026-12-18)
- Scanned:
  - server and workbench Go;
  - server build files (Makefile, `*.mk`, Dockerfiles);
  - webapp, platform and workbench `src`;
  - the sibling `src/`, `app/` and `assets/base/` trees;
  - package manifests and lockfiles (npm rule only);
  - workflows and actions.
- Excluded: tests and fixtures, i18n catalogs (text, never dialed), `*.md`, `node_modules`, `docs/`, `e2e-tests/`, `api/`, `tools/`, `.github/scripts/`, `branding/`, `verify/` and the `check_*` guards.
- Dist mode skips `*.map`.
- The `server/public` module path and `@mattermost/*` registry names match no rule, so they need no entries.
- The desktop and mobile repos fail the gate today (14 and 44 hits). Their gates and allowlists are P4.6.3.

## ADR-103: Dockerfile.buildenv-fips deleted (2026-12-18)
- Amends ADR-098. The FIPS lanes are gone, so the FIPS build Dockerfile is dead.
- `buildenv-tag.sh` now hashes only `server/build/Dockerfile.buildenv`. The tag is unchanged (`go1.27.4-node24.11.1`).

## ADR-104: Drive bytes live in the core file store with no channel (2026-12-19)
- Drive uploads go through core `App.UploadFile(data, "", name)` (plugin API `UploadFile` with an empty channel). The FileInfo has empty ChannelId and PostId, and CreatorId "nouser".
- Core hides it from file search and refuses it on `/api/v4/files/{id}`, so the workbench plugin is the only way to reach the bytes.
- `wb_drive_files.file_info_id` links a Drive file to its FileInfo; it is never sent to the client (`json:"-"`).
- Core skips MaxFileSize on this path, so the plugin enforces `FileSettings.MaxFileSize` itself with `http.MaxBytesReader` (413).
- The name and target folder are checked before the body is read, so a bad request stores no bytes.
- Evidence: spike `TestUploadFileWithoutChannel` (server/channels/app/file_no_channel_test.go), Server CI 50361509271 green.

## ADR-105: Drive permissions are team membership (2026-12-19)
- Every Drive route checks that the caller is a member of the folder's or file's team. There are no per-folder ACLs, roles or sharing in H7 (YAGNI; sharing is H7b).
- Deleting a non-empty folder is 409; there is no recursive delete in H7.
- A target folder that is gone is 404 (handler pre-check). The store's ErrInvalid (400) remains only for the race window between check and write.

## ADR-106: Drive downloads are attachment-only (2026-12-19)
- Downloads always send `Content-Disposition: attachment`, `Content-Type: application/octet-stream` and `X-Content-Type-Options: nosniff`. Nothing is served inline, so an uploaded HTML or SVG file cannot run script in the app's origin.
- Previews are deferred to H7b and will need their own sanitised path.

## ADR-107: Drive deletes are soft and the bytes stay (2026-12-19)
- The plugin API has no file delete, so deleting a Drive file or folder sets `delete_at`; the FileInfo and bytes stay in the file store.
- If the FileInfo write succeeds but the Drive row insert fails, the bytes are orphaned and logged with LogWarn.
- A bytes cleanup job (or a plugin DeleteFile API) is H7b.

## ADR-108: Drive naming and depth rules (2026-12-19)
- Names are 1-255 characters; `/`, `\`, `.` and `..` are rejected (`store.ValidDriveName`).
- Names are unique per parent, case-insensitively, through partial unique indexes on live rows. Folders and files are separate namespaces.
- Folders nest at most 10 deep; a move that would exceed it or create a cycle is rejected.
- Listings sort by `lower(name) COLLATE "C", id`, so the order is the same on every Postgres locale. CI's locale collation ignored punctuation and broke the first sort test.

## ADR-109: H8 people reuse core users (2026-12-19)
- The People directory lists the team's existing Mattermost users (core `/api/v4/users?in_team=`, paged, at most 25 pages). No user rows are copied into the workbench.
- `wb_hr_profiles` holds only HR details keyed by (team_id, user_id): title, department, manager, phone, location, start date. A user with no row shows empty details.

## ADR-110: H8 permissions: self basics, admin rest (2026-12-19)
- User's choice. Any team member can edit their own title, phone and location.
- Only team admins (`PermissionManageTeam`, `isTeamAdmin`) can change department, manager and start date, edit other people, and create, edit or delete departments.
- Any team member can manage external contacts. Time off can be added, edited and deleted by its owner or a team admin.
- The self-edit check compares against the stored profile, so a member cannot slip admin-only fields through an edit of their own row.

## ADR-111: The H8 org chart is a view (2026-12-19)
- The org chart is built in the web app from departments (parent and head) and HR profiles (`buildOrgTree`). Nothing extra is stored.
- Departments nest at most 10 deep, with a cycle check; deleting a department with children is 409, and deleting one clears its members' department.

## ADR-112: H8 time off is date-only with no approvals (2026-12-19)
- Entries are inclusive ISO dates (`YYYY-MM-DD`), at most 366 days long; a list request spans at most 400 days. The web app computes months in UTC only, so no time zone shifts a day.
- There is no approval flow (YAGNI; deferred).

## ADR-113: H8 deletes are hard and clear references in the same transaction (2026-12-19)
- Departments, contacts and time off are hard-deleted. Deleting a department clears profile and child references in the same transaction; deleting an organization contact clears its persons' link.
- A contact's kind (person or organization) cannot change after creation. Emails are lowercased before validation and storage.

## ADR-114: H8 is one /contacts product (2026-12-19)
- Contacts is the seventh workbench product (after Inbox), one route with five tabs: People, Contacts, Departments, Org chart, Time off.
- All tabs share one form dialog (`hr_form_dialog.tsx`) and one error banner, so the `sp.errorText` guard counts a single source.

## ADR-115: H8 uses one migration, 000007 (2026-12-19)
- `000007_contacts_hr` creates wb_departments, wb_hr_profiles, wb_contacts and wb_time_off together with their CHECK constraints. Names sort with `COLLATE "C"` as in ADR-108.

## ADR-116: H9 customers are H8 organization contacts (2026-12-19)
- CRM customers are `wb_contacts` rows of kind organization. There is no second customer table.
- A lead's `customer_id` is empty or a same-team organization, checked under `FOR SHARE`. Deleting an organization clears `customer_id` on its leads in the same transaction.

## ADR-117: H9 funnel stages are replaced as one ordered list (2026-12-19)
- `PUT` on a funnel replaces its whole stage list in one transaction: 1 to 20 stages, names 1 to 64 characters, unique case-insensitively (checked in Go).
- Removing a stage that still has leads, or deleting a funnel that has leads, returns 409.

## ADR-118: H9 lead model (2026-12-19)
- A lead has title, customer, funnel, stage, owner and status (open, won or lost). Status is independent of stage.
- A lead's funnel cannot change after creation; its stage must belong to that funnel. An empty owner defaults to the requester. Leads are hard-deleted.
- User's choice: no deal value or currency in H9. A later migration can add it if forecasting arrives.

## ADR-119: Any team member edits H9 funnels (2026-12-19)
- User's choice ("any team member if they have access"). Funnels, stages, leads and customers are gated by team membership only, like H8 external contacts. There is no admin check.

## ADR-120: The H9 leads board copies the Tracker drag pattern (2026-12-19)
- One column per stage, sorted by position. Dragging a card moves the lead optimistically and rolls back on error.
- Lead edit and delete live in the shared form dialog through its new `extraActions` footer slot, so every control stays inside the modal.

## ADR-121: H9 is one /crm product (2026-12-19)
- CRM is the eighth workbench product (after Contacts), one route with three tabs: Leads, Customers, Funnels.
- It reuses `ErrorBanner`, so the `sp.errorText` guard count stays 26/25.

## ADR-122: H9 uses one migration, 000008 (2026-12-19)
- `000008_crm` creates wb_funnels, wb_funnel_stages and wb_leads with their CHECK constraints. Names sort with `COLLATE "C"` as in ADR-108.

## ADR-123: H10 candidates are H8 person contacts (2026-12-19)
- Recruiting candidates are `wb_contacts` rows of kind person. There is no candidate table.
- An application's candidate must be a same-team person contact, checked under `FOR SHARE`. Deleting a person deletes its applications in the same transaction (the organization branch of `DeleteContact` is unchanged).

## ADR-124: Each H10 vacancy owns its ordered stage list (2026-12-19)
- User's choice. Stages live in `wb_vacancy_stages` and are replaced as one ordered list through `PUT /vacancies/{id}`, with the ADR-117 rules (1-20 stages, names 1-64 characters, unique ignoring case, 409 when a removed stage has applications).
- H9 funnels were not reused, to keep recruiting pipelines out of the CRM Funnels tab and out of CRM code. The cost is about 90 lines of stage logic copied from `PutFunnel`. A new vacancy starts with Applied, Screening, Interview and Offer (client-side default).

## ADR-125: H10 vacancy and application model (2026-12-19)
- A vacancy has title, department (H8, cleared when the department is deleted, same transaction), hiring manager (a team member) and status (open or closed). A vacancy with applications cannot be deleted (409).
- One application per candidate per vacancy (unique index; duplicate is 409). Status (active, hired, rejected) is independent of stage. The vacancy and candidate cannot change after creation. The stage row is locked `FOR SHARE` while an application moves into it. Hard deletes. Interviews are out of scope.

## ADR-126: Any team member edits H10 recruiting data (2026-12-19)
- User's choice. Vacancies, stages, applications and candidates are gated by team membership only, as in ADR-119. There is no admin check.

## ADR-127: The H10 pipeline board copies the H9 leads board (2026-12-19)
- One column per stage of the selected vacancy; dragging moves an application optimistically with rollback (ADR-120). Edit and delete use the shared form dialog's `extraActions` slot, and deletes have a pending guard against double clicks.
- The vacancy dialog copies the H9 funnel stage editor.

## ADR-128: H10 is one /recruiting product (2026-12-19)
- Recruiting is the ninth workbench product (after CRM), with tabs Pipeline, Vacancies and Candidates. It reuses `ErrorBanner`, so the `sp.errorText` guard count stays 26/25.

## ADR-129: H10 uses one migration, 000009 (2026-12-19)
- `000009_recruiting` creates wb_vacancies, wb_vacancy_stages and wb_applications with their CHECK constraints and the unique (vacancy_id, candidate_id) index. Vacancy titles sort with `lower(title) COLLATE "C", id` (ADR-108).


## ADR-130: H11 inventory model (2026-12-19)
- Categories are a flat list (user's choice). Every product belongs to one category of the same team (user's choice), checked under `FOR SHARE`. Variants are embedded in the product and the whole list is replaced through `PUT /products/{id}`, as vacancy stages are (ADR-124); kept variant ids stay stable and positions are rewritten 0..n-1. Up to 50 variants per product. No price, description, attributes or stock.

## ADR-131: SKU is optional and unique per team (2026-12-19)
- User's choice. SKUs live on variants only, may be empty, and a non-empty SKU is unique per team ignoring case (partial unique index `(team_id, lower(sku)) WHERE sku <> ''`). A clash is 409 "sku already used". `PutProduct` clears the product's SKUs before re-setting them, so two variants can swap SKUs in one save.

## ADR-132: Any team member edits H11 inventory (2026-12-19)
- User's choice. Categories and products are gated by team membership only, as in ADR-119 and ADR-126.

## ADR-133: H11 delete rules (2026-12-19)
- A category that still has products cannot be deleted (409 "category has products"); the category row is locked `FOR UPDATE` against concurrent product creates. Deleting a product deletes its variants in the same transaction. Hard deletes.

## ADR-134: H11 is one /inventory product (2026-12-19)
- Inventory is the tenth workbench product (after Recruiting), icon `archive-outline`, with tabs Products and Categories. It reuses `ErrorBanner`, so the `sp.errorText` guard count stays 26/25.

## ADR-135: H11 uses one migration, 000010 (2026-12-19)
- `000010_inventory` creates wb_product_categories, wb_products and wb_product_variants with no foreign keys (as earlier workbench migrations). Category and product names sort with `lower(name) COLLATE "C", id` (ADR-108). Stock, warehouses and prices are deferred.

## ADR-136: H12 video uses a fork of Mattermost Calls v1.12.7 (2026-12-20)
- User's choice. Calls v1.12.7 embeds its own pion RTC server, so no external media service is needed; v2 requires LiveKit and was rejected. The fork lives in the public repo vjk7989/Sticky-Pegion-Calls (user's choice), which satisfies the AGPL source-sharing rule. The plugin id stays `com.mattermost.calls`, because the desktop and mobile apps look for it; only user-visible text and links are rebranded.

## ADR-137: The fork removes the Calls licence gate (2026-12-20)
- The gate was only in `server/enterprise/license.go` (Source Available). It is replaced by a stub that allows group calls and host controls and reports recordings, transcriptions and rtcd as unavailable; the enterprise LICENSE file is deleted. Upstream release workflows are disabled; the fork's own `build.yml` runs the independence check, `go test ./server/enterprise/...` and `make dist-linux-amd64`, and publishes a GitHub Release on `v*` tags.

## ADR-138: Calls has no default STUN server and is on in all channels (2026-12-20)
- User's choices. `ICEServersConfigs` defaults to empty: calls work on one network out of the box, and an admin sets STUN/TURN for remote users, so there is no third-party connection by default. `DefaultEnabled` is true (release v1.12.7-sp.2), so a room's channel can start a call without an extra step; admins can still turn calls off per channel.

## ADR-139: An H12 room is a public channel placed on a team grid (2026-12-20)
- `wb_rooms` (migration 000011) stores team, channel and a box on a 12x24 grid with sides 1..6; `channel_id` is unique. Creating a room creates an open channel `room-<id>`; if the room write fails the channel is deleted. Deleting a room keeps its channel and messages (user's choice). Any team member manages rooms (user's choice), as in ADR-132.

## ADR-140: Room writes take a per-team advisory lock (2026-12-20)
- Edge tests showed two concurrent creates of the same box both committed: an empty team has no rows to lock, and at READ COMMITTED a waiter re-checks only the rows it locked. `CreateRoom` and `MoveRoom` now take `pg_advisory_xact_lock(hashtext('wb_rooms:' || team_id))` before the overlap scan. `MoveRoom` reads the room with a plain SELECT before the team lock, so every writer takes the team lock first and cannot deadlock.

## ADR-141: The office map reads presence from the Calls plugin (2026-12-20)
- Occupants come from `GET /plugins/com.mattermost.calls/channels` and refresh on the Calls websocket events (user joined/left, call start/end); only the newest response is applied, and duplicate sessions of one user count once. Join opens the room's channel and posts `connectCall` to `window.origin`. Office is the eleventh workbench product (`/office`, icon `video-outline`).

## ADR-142: The Calls plugin is proven by a CI smoke test, not on this machine (2026-12-20)
- The plugin only runs on Linux, and Docker is broken here. `.github/workflows/calls-smoke.yml` (user's choice) builds our server, web app and workbench on a GitHub runner, installs the Calls release, and checks: both plugins active, group calls allowed and calls on by default on an unlicensed server, a room created through the rooms API, three browser users in one call, and the Office map tile showing three occupants. It does not assert audio or video flow.

## ADR-143: Calls build-time GitHub dependencies stay for now (2026-12-20)
- The fork's web build installs five packages from Mattermost GitHub repos (including `calls-common`, pinned to a commit with no matching npm release). They are build-time only and never contacted at runtime; the fork's independence allowlist records each with a reason. Vendoring or forking them is deferred.

## ADR-144: H13 is split; Telegram first, calendar sync to the backlog (2026-12-20)
- User's choices. H13a forwards Inbox notifications to Telegram (no migration, no new product) and lays the shared groundwork: a secret plugin setting, an unauthenticated signed webhook route and a fakeable outbound client. H13b is GitHub two-way issue sync, planned after H13a. Google/Outlook calendar sync is backlog.

## ADR-145: Integration secrets stay on the server (2026-12-20)
- The Telegram bot token is a `secret: true` plugin setting (sanitized in config responses, visible only to system admins). Link codes and chat ids live in plugin KV. No response or log carries the token; client errors never wrap `*url.Error`, because the Bot API URL path contains the token.

## ADR-146: Unauthenticated webhooks live under /webhooks on the root router (2026-12-20)
- Every `/api/v1` route stays behind `requireUser`. `POST /webhooks/telegram` is registered on the root router, outside `route()`; core strips client user-id headers on plugin requests, so authenticity comes only from a constant-time secret-header check, done before the body is read or KV is touched.

## ADR-147: The Telegram webhook secret is derived from the token (2026-12-20)
- `secret_token = hex(HMAC-SHA256(token, "workbench-telegram-webhook"))`, so there is no second setting. Setup (getMe, setWebhook) runs only when the Site URL is https; Telegram also requires port 443, 80, 88 or 8443. Each config change gets a generation number, and only the newest setup may enable the bot, so clearing or changing the token can't be undone by an older setup still in flight.

## ADR-148: Telegram forwards every Inbox item with a capped snippet (2026-12-20)
- User's choices: each user links their own private chat (single-use 10-minute code via `/start`, `/stop` unlinks; one chat per user and one user per chat; group chats ignored), and a forwarded message carries the kind, up to 140 runes of the message snippet, and a link to the Inbox. Snippets can come from private channels, so that text leaves the server; the workbench README says so. Forwarding hooks the single `publishToUser("inbox_item")` path, runs asynchronously, and a Telegram 403 (bot blocked) unlinks the user.

## ADR-149: Third-party integration hosts need no independence allowlist entry (2026-12-20)
- The independence `egress` rule matches only Mattermost hosts and `api.github.com/repos/mattermost/`; `api.telegram.org` and `t.me` don't match, and the allowlist fails on unused entries, so none is added. Shipped code must never hardcode a mattermost repo owner.

## ADR-150: H13b GitHub sync scope (2026-12-21)
- User's choices. Two-way sync of title, description and open/closed only, between one Tracker project and one GitHub repo (unique server-wide, owner/repo case-insensitive). No backfill: an issue links when it is created or edited on either side after connecting (link-on-touch); after a disconnect and reconnect, editing a previously linked issue creates a duplicate (documented in the README). Deletes and transfers only drop the link. Comments, labels, assignees, milestones and pull requests are out of scope.

## ADR-151: The GitHub token is encrypted at rest with a key in plugin KV (2026-12-21)
- AES-256-GCM, nonce||ciphertext, AAD `wb-github:<project>:<purpose>` so a ciphertext cannot move between projects or between the token and secret columns. The 32-byte key lives in plugin KV `gh_enckey`, created once with KVCompareAndSet. Not a generated config setting: those are empty until an admin saves the console page, and SavePluginConfig would re-run OnConfigurationChange (Telegram setup). The token is never returned to clients or logged.
- Threat model: protects against table dumps, query output, logs and API leaks, not a full database compromise (key and ciphertext share the database). Losing `gh_enckey` means every project reconnects.

## ADR-152: The plugin manages a per-connection GitHub webhook (2026-12-21)
- User's choice: the token needs Issues and Webhooks read/write, so connecting creates the repo webhook through the API and disconnecting deletes it; the webhook secret never leaves the server. Each connection gets a fresh random 32-byte secret (unlike Telegram's derived secret, ADR-147, because the token can change between connections). `/webhooks/github/{project_id}` sits on the root router (ADR-146) and checks `X-Hub-Signature-256` HMAC-SHA256 over the raw body with hmac.Equal before parsing. Requires an https Site URL GitHub can reach.
- The H13a 100x row h13-webhooks-outside-api-v1 was widened from "Telegram is the only root route" to "every root route is a /webhooks/... handle*Webhook route and no /api/v1 route is on the root router"; old wording kept in verify/history.tsv.

## ADR-153: GitHub loop prevention (2026-12-21)
- Inbound webhook changes never trigger an outbound push. Each link stores `gh_updated_at`, the newest GitHub updated_at the plugin pushed or applied; inbound events with updated_at <= it are ignored as echoes. A per-project in-process mutex serializes connect, disconnect, push and inbound, and the push re-reads a fresh snapshot under the lock. Assumes a single node; a cluster could duplicate on a create/opened race. GitHub's 1 s resolution can swallow a human edit made in the same second as our push.

## ADR-154: GitHub status mapping (2026-12-21)
- Tracker `completed` ↔ GitHub closed/completed; `canceled` ↔ closed/not_planned; any other category is open. Inbound close keeps an existing completed/canceled status; inbound reopen or a new open issue goes to the first `unstarted` status, falling back to backlog, then started. A status change within the open categories still pushes (state stays open).

## ADR-155: GitHub errors surface as last_error, with no retries (2026-12-21)
- 401/403(not rate-limited)/404 from a push set `last_error` (unauthorized, forbidden, not_found), shown in the Tracker GitHub dialog and cleared on the next success. 410 drops the link. Rate limits, 422 and 5xx are logged and dropped; there is no retry queue. The update call always sends title, body and state (only an empty state_reason is omitted), so clearing a description reaches GitHub and the create-then-close step never blanks the new issue (both found by edge tests).

## ADR-156: Inbound GitHub changes write no activity or Inbox items (2026-12-21)
- They have no Sticky Pigeon actor. They publish the existing `issue_created`/`issue_updated` websocket events and refresh issue refs. Inbound-created issues use the connecting admin as CreatedBy.

## ADR-157: H14 uses a fork of the Agents plugin v2.16.0 (2026-12-21)
- User's choice (G1). The fork lives in public `vjk7989/Sticky-Pegion-Agents` (Calls precedent, ADR-136); first release v2.16.0-sp.1. The plugin id stays `mattermost-ai` because core, desktop and mobile hard-code it. Pinned to v2.16.0; upstream is not tracked. LangBot is not adopted; the workbench MCP server is standard MCP, so it could serve LangBot later (backlog).
- The fork was pushed before a local build because both drives were full (user's choice); its own CI compiled and tested it, and took three runs to go green with no test deleted.

## ADR-158: The Source Available licence package is replaced with our own Apache-2.0 code (2026-12-21)
- User's choice (G3). `enterprise/` and `LICENSE.enterprise` were removed before the first commit; no Source Available file is in the fork's history. Our `enterprise` package was written from call sites only. `NewLicenseChecker` reports Enterprise whatever the server licence is; Enterprise Advanced capabilities (model fallback, channel auto-reply, attribute-based access) stay denied; a nil checker is Unlicensed. `enterprisetest.CheckerAt(level)` pins a level for tests.
- User's choice on test churn: rewrite, not delete. 38 upstream test files built checkers from stubbed licences; they now pin the intended level, so the level logic stays tested. Two small seams were added: `llmcontext.Builder.SetLicenseChecker` (test-only use) and `AgentLimitError` now returns a `*LicenseError` so the API maps it to 403. Messages naming Mattermost plans were reworded to Sticky Pigeon; plan-limit messages that only show when a cap is hit were left.

## ADR-159: No default AI provider; all upstream provider types kept (2026-12-21)
- Nothing is configured by default, so nothing is sent anywhere until an admin adds a service. All upstream provider types stay (G4). Chat goes through the plugin's own HTTP client, which allows loopback, so local OpenAI-compatible servers (Ollama) work without `AllowedUntrustedInternalConnections`. Provider hosts are admin-chosen and need no independence allowlist entry (as ADR-149).

## ADR-160: The workbench gives Agents its tools as a plugin MCP server at root `/mcp` (2026-12-21)
- `/mcp` sits on the root router (like the webhooks, ADR-146). Core sets `Mattermost-Plugin-ID` on inter-plugin requests and strips any client value (server/channels/app/plugin_requests.go), so the handler returns 403 unless it is exactly `mattermost-ai`, and only then trusts `X-Mattermost-UserID`. Agents sends `Mattermost-User-Id` empty on these calls. A missing or blank user gives a tool error and touches no store. The 100x row h13-webhooks-outside-api-v1 is widened to allow `/mcp`.

## ADR-161: First tools are read-only Tracker search and read, as the asking user (2026-12-21)
- User's choice (G5). `search_issues` searches only the caller's teams (`GetTeamsForUser` + `requireTeamMember`), merged and capped at 20. `get_issue` looks only in the caller's teams; an issue in another team returns the same "issue not found" as a missing key. Descriptions are cut at 4,000 runes. The tools call no store write method.

## ADR-162: Workbench tools register disabled; read tools auto-run in DMs (2026-12-21)
- User's choice (G6, G7). The registration sends `"enabled":false` explicitly (omitting it means enabled in Agents) and per-tool `auto_run_in_dm`. An admin enables "Sticky Pigeon Workbench" in the Agents MCP settings and can change policies per tool. Privacy: only the configured provider receives the conversation plus tool results (key, title, status, project, link; get_issue adds assignee and description).

## ADR-163: The MCP server adapts upstream pluginmcp into one file (2026-12-21)
- New workbench dependency `github.com/modelcontextprotocol/go-sdk v1.8.0`. Upstream's Apache `external/pluginmcp` helper is adapted into `agents_mcp.go` rather than importing the fork module, which would pull its whole dependency graph into the workbench. Registration retries with backoff while Agents is absent; OnDeactivate unregisters.

## ADR-164: Agents is proven by a CI smoke test with a fake provider (2026-12-21)
- `agents-smoke.yml` runs our server with both plugins on an unlicensed server, a zero-dependency fake OpenAI-compatible server (streaming chat completions, tool call then echo), no secrets. It checks both plugins activate, the workbench MCP server is registered and enabled, user A's DM reply contains the seeded issue key, user B (another team) gets no issue data, and the tool result reached only the configured provider.

## ADR-165: The Agents fork has no build-time dependency on Mattermost GitHub (2026-12-21)
- Unlike Calls (ADR-143), the web build uses only the npm registry. The fork's own independence checker scans all Go and shipped web code; three reasoned allowlist entries (a comment example, a doc link, the optional FIPS build image reference). Its `build.yml` runs the checker, Go tests with a public pgvector Postgres, web tests and i18n check, builds the 5-platform tar and publishes a Release on `v*` tags. Integration tests that need Mattermost's enterprise Docker image are not run.

## ADR-166: H15 Time reports scope (2026-12-21)
- User answers T1-T4: time is logged only from the issue panel form (date, hours, note); each member logs and edits their own entries; reports are a per-project Tracker "Time" view; one estimate per issue with remaining = max(0, estimate - reported). Out of scope: a running timer, CSV export, sub-issue roll-up and cross-project reports.

## ADR-167: The estimate lives in `wb_issues.estimate_minutes`, outside the issue model (2026-12-21)
- It is read and written only through the time routes. It is not in `store.Issue` or the issue JSON, and setting it does not bump `update_at`, so issue list, sync and GitHub watermark behaviour are unchanged.

## ADR-168: Time units are integer minutes (2026-12-21)
- An entry is 1-1440 minutes and an estimate 0-59,940 (999 hours). The UI shows and accepts decimal hours. `work_date` is the client's local day, built without `toLocale*String` or `toISOString`.

## ADR-169: Entry rights follow the Time off rule (2026-12-21)
- A member logs, edits and deletes their own entries. A team admin may log time for another team member (`created_by` records who logged it) and may edit or delete any entry. Any team member may set the estimate.

## ADR-170: The report is a Tracker view, capped on the server (2026-12-21)
- A fourth per-project Tracker view "Time", not a twelfth product (product count stays eleven). The server returns at most 5000 rows over at most 366 days, with `truncated` set when capped; the client computes totals per user and per issue. Soft-deleted issues are excluded.

## ADR-171: Time changes send no events (2026-12-21)
- No websocket event, inbox item or activity entry is written for time entries or estimates. The panel and the view refetch when opened.

## ADR-172: `wb_time_reports.project_id` is denormalised (2026-12-21)
- It backs the report index. Issues never move between projects, so the copy cannot go stale.

## ADR-173: H16 Test management scope (2026-12-22)
- User answers U1-U6 (all A): a per-project Tracker view; flat suites → cases, runs → results, no test plans; a case is a title plus plain-text steps; runs are snapshots; a result links one issue or creates one; any team member may change everything. Out of scope: test plans, nested suites, case type/priority/review/assignee, rich text, attachments, export, AI/MCP tools, GitHub sync, results on the issue panel.

## ADR-174: Tests is a fifth Tracker view, not a product (2026-12-22)
- `tracker_main.tsx` adds the 'tests' view (stored per project like the others), which hides the FilterBar and issue views and renders `QaView` keyed by project. The product count stays eleven and no icon is added.

## ADR-175: A test run is a snapshot (2026-12-22)
- Creating a run copies suite name, case title and steps into `wb_test_results` in one transaction. A run holds 1..1000 cases; an empty `suite_ids` means all suites; a suite from another project is rejected. Deleting a case or suite only clears `case_id` (ON DELETE SET NULL); past results keep their text.

## ADR-176: A result links one issue, by number, in the run's project (2026-12-22)
- `PATCH /test-results/{id}` takes `issue_number`; 0 unlinks, otherwise the number is looked up among live issues of the run's own project, else 400. A linked issue that is later soft-deleted reads back as unlinked. "Create issue" runs on the client: the existing `createIssue` route (title "Failed: <case>" capped at 256 runes, first status), then a result patch; if the patch fails the user sees "Issue KEY-n created but not linked" and nothing is rolled back. Issue events, activity and GitHub sync stay on their one existing path.

## ADR-177: QA rights are plain team membership (2026-12-22)
- Every route runs `projectAccess` on the path project or the loaded entity's project (bad id 400 → missing 404 → non-member 403, soft-deleted project 404). There is no admin-only action. `created_by`/`updated_by` always come from the caller.

## ADR-178: QA sends no events and caps its lists (2026-12-22)
- No websocket event, inbox item or activity entry for suites, cases, runs or results; views refetch when opened or after an action. Lists cap at 2000 cases (with `truncated`) and 200 runs.

## ADR-179: `wb_test_cases.project_id` is denormalised; Go files use a `qa` prefix (2026-12-22)
- Cases and issues never change project, so the copy cannot go stale. Files are `api_qa_*.go` / `store/qa_*.go` and tests `TestQA…`, so they cannot be confused with `_test.go` files and `-run QA` selects exactly them.

## ADR-180: H17 Controlled documents scope (2026-12-22)
- User answers: Q1 A (the author picks approvers, all must approve, one rejection closes, no self-approval), Q2 A (one-click signing), Q3 A (effective right after the last approval), Q4 B (everyone in the team confirms reading). Defaults: it lives inside Documents on any doc; any team member submits and reads all releases and sign-offs; the submitter or a team admin withdraws; only a team admin retires. Out of scope: document codes, categories, templates, a reviewer step, major/minor versions, scheduled dates, periodic review, reminders, choosing readers, quizzes, change requests, certified e-signatures, export, a team-wide register, AI/MCP tools. It is not a compliance claim (ISO 9001, 21 CFR Part 11 not assessed).

## ADR-181: A release is an immutable snapshot in its own table (2026-12-22)
- `wb_doc_releases` copies title and content at submit; no code updates them. `wb_doc_versions` cannot serve: it overwrites within 10 minutes and keeps 50 (ADR-031). A doc is controlled when it has a release; there is no flag on `wb_docs` or in `DocMeta`. Releases are never pruned.

## ADR-182: Release states and numbers (2026-12-22)
- review → effective, rejected or withdrawn; effective → superseded or retired. Partial unique indexes allow one review and one effective release per doc. The number (max + 1) is assigned only when a release becomes effective, so rejections leave no gaps.

## ADR-183: Approvals and reading confirmations share `wb_doc_signoffs` (2026-12-22)
- Approver rows (1..20) are created pending at submit. A reader row is written only when a person confirms; the primary key allows one per release. Required readers are the team's current active, non-bot members, guests, the submitter and approvers included, computed live from `GetUsersInTeam` and never stored. `GetUsers` with `InTeamId` must not be used: it ignores the team. The list and detail routes never load the team. Signing is always as the caller.

## ADR-184: Every control write locks the doc row first (2026-12-22)
- Submit, sign and close take the doc's row lock, then re-read the release. `DeleteDoc` checks for a review or effective release after its soft-delete UPDATE in the same transaction and rolls back with a conflict, which closes the race with a concurrent submit.

## ADR-185: H17 writes inbox items (2026-12-22)
- Unlike ADR-171/178, approvers and readers must be told, through the existing `doc` kind: "Approval requested" to approvers, "Release rejected" to the submitter, "Version N is official. Please read and confirm it" to the team except the last approver. The team notice runs in a background goroutine, 200 members per insert, on its own 5 minute context, with no retry. The bar on the doc is the reliable reminder. Notice failures never change the response. No other events.

## ADR-186: The control UI is a bar above the editor (2026-12-22)
- `DocControl` sits above `DocEditor` in `docs_main.tsx`; it is not a fourth aside tab or a product. The draft stays editable during review. "Submit for approval" shows whenever nothing is in review. Details opens on the release waiting for the viewer's approval, else the effective one, else the newest. Approve, Reject and the reading button need the frozen text to be loaded.

## ADR-187: H18 Custom cards scope (2026-12-23)
- User answers: Q1 A (own left-bar item), Q2 B (stages plus notices), Q3 B (any team member defines types), Q4 A (a removed field is hidden and keeps its data). The stage notice is the only automation. Defaults and the out-of-scope list are in `docs/plans/phase-3-h18-cards.md` §0 and §1.

## ADR-188: Cards is the twelfth product, registered last (2026-12-23)
- `/cards`, after Office, so existing product positions stay. The three 100x "not a product" checks move from eleven to twelve and keep their meaning.

## ADR-189: Card definitions and values are JSONB (2026-12-23)
- Fields and stages live on `wb_card_types`; values are a map of strings keyed by field id on `wb_cards`. The server validates each kind. The host property system is not used, because its values could not change in one transaction with a card.

## ADR-190: Card field life cycle (2026-12-23)
- A field's kind is fixed and removing a field means hiding it. Options and stages that a card uses cannot be removed (409), including options of hidden fields. A definition save sends every field and the version it was based on; a stale version is 409. When a type gets its first stages, existing cards move to the first one.

## ADR-191: Card lock order is type row, then card row (2026-12-23)
- A card patch share-locks the type, so a definition change cannot leave a card with a missing option or stage. Creating a card takes the exclusive lock, which keeps the cap of 2,000 cards per type exact. The cap of 50 types per team uses an advisory lock on the team.

## ADR-192: Card rights are plain team membership (2026-12-23)
- Same as ADR-177, for types and cards. The version check, hiding and the refusal to delete used parts replace an admin gate. A person value is checked when it is written or changed, not when that person later leaves the team.

## ADR-193: Stage notices go to everyone named on the card (2026-12-23)
- Everyone in a visible Person field is told, except the actor, deactivated users, bots and people who left the team. The store reports the stage entry from its transaction; the notice is sent after the commit and a failure is only logged. The bulk move to a first stage sends nothing. Repeated moves are not merged.

## ADR-194: Inbox kind `card` (2026-12-23)
- It has its own `card_id` column. Deleting a card deletes its items. The title is joined live; the stage name is stored as text. Telegram gets the stage name, never the title.

## ADR-195: A card's address is `/cards?card=ID` (2026-12-23)
- Backed by `GET /cards/{id}`. Cards create no references. A Link field accepts only http and https addresses.

## ADR-196: H19 Surveys and recorder scope (2026-12-23)
- User answers: the author chooses named or anonymous; a new survey is announced by channel message and by inbox notice; only the author sees results; the recorder records the user's own screen. Two pull requests, surveys first. Call recording and transcription are excluded, which supersedes the "recording joins H12" line of ADR-051. Plan: `docs/plans/phase-3-h19-surveys-recorder.md`.

## ADR-197: Surveys is the thirteenth product, registered last (2026-12-23)
- `/surveys`, after Cards, so existing product positions stay.

## ADR-198: A survey is published at once and never edited (2026-12-23)
- There are no drafts. Questions are JSONB on `wb_surveys` with ids made by the server. Named or anonymous has no preselected value in the form, because it cannot be changed later.

## ADR-199: Who answered and what was answered are separate tables (2026-12-23)
- `wb_survey_voters` keeps one answer per person; `wb_survey_answers` holds the answers, without a user for an anonymous survey. Neither has a time. This hides authors in the app, not from someone with direct database access.

## ADR-200: Anonymous results need a closed survey and 3 answers (2026-12-23)
- Live totals would reveal the latest person's answer. Written answers of an anonymous survey are sorted by their text, so the order says nothing about who wrote them.

## ADR-201: Survey results are for the author only (2026-12-23)
- The author must still be in the team. A team admin can close or delete a survey but gets 403 for its results. If the author leaves the team, nobody can open them.

## ADR-202: A new survey is announced twice (2026-12-23)
- The inbox notice goes to the whole team at publishing. The channel message is a separate step that can be skipped, sent as an ordinary post by the user through the host API. Neither depends on the other. The title is posted inside a code span, so a title such as "@channel" mentions nobody and formats nothing.

## ADR-203: The recorder runs in the browser (2026-12-23)
- It starts from the channel header, because the composer hook can change channel during a recording. Videos are ordinary channel files. Built in the second H19 pull request.

## ADR-204: Inbox kind `survey` (2026-12-23)
- It has its own `survey_id` column. The title is joined live and is never stored in the notice or sent to Telegram. Deleting a survey deletes its notices; the insert locks the survey row, so a delete during sending leaves none behind.

## ADR-205: The team notice follows the H17 pattern (2026-12-23)
- A background goroutine with its own 5-minute limit, pages of 200 members, no retry; a failed page is logged and the next one still goes out. `eachTeamMemberPage` now has a third caller. There is deliberately no limit on how often surveys are published. Notices never contain anything about answers.

## ADR-206: H20 scope: three pull requests (2026-12-25)
- H20 scope, three PRs, user decisions of 2026-12-25.

## ADR-207: Issue comments stay in the plugin (2026-12-25)
- Issue comments are plain text in the plugin and are not copied to or from GitHub.

## ADR-208: Comment notices reuse inbox kind `issue` (2026-12-25)
- A comment notice reuses inbox kind `issue` with activity kind `comment`; `comment_id` lets a delete remove its notices.

## ADR-209: Issue files follow Drive (2026-12-25)
- Issue files follow Drive (ADR-104, 106, 107), belong to the issue rather than a comment, and stop at 50.

## ADR-210: One event without content for issue details (2026-12-25)
- One event without content, `issue_detail_changed`, for comments, files and links.

## ADR-211: A due date is a day (2026-12-25)
- A due date is a day without a time zone; "overdue" is decided by the viewer's day.

## ADR-212: Blocked-by links (2026-12-25)
- Blocked-by links stay in one team, refuse loops, block nothing, and are not shown in lists.

## ADR-213: Issue templates (2026-12-25)
- Templates belong to a project and carry only title, description, priority and labels.

## ADR-214: Saved views store the address filter (2026-12-25)
- A saved view stores the address filter text, which the server does not interpret.

## ADR-215: Bulk edit is one transaction (2026-12-25)
- Bulk edit is one transaction for up to 100 issues, one notice per person, sequential GitHub pushes.

## ADR-216: Sprint rollover by a per-node check (2026-12-25)
- Sprints roll over by a per-node minute check and a row lock, not a cluster job.

## ADR-217: Sprint rights and silent rollover (2026-12-25)
- Sprints belong to a project; only a team admin changes settings; rollover has no actor, so it writes no activity, notice or push.
