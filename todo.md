# todo — GSD board

How this file works (ADR-052 GSD loop):
- Each row is one task or sub-task, and moves through **Discuss → Plan → Execute (Sonnet dev) → Test (Opus writer, Haiku runner) → Ship**.
- **Status** column: `[ ]` backlog · `[.]` in progress (the Note says the stage, for example "dev", "edge tests", "fix round 1", "Haiku run") · `[x]` done.
- **Only the Haiku test runner sets `[x]`**, and only after the final run is green and the orchestrator has accepted it (no open findings). Developers and test writers never set `[x]`. The orchestrator moves rows to `[.]`, writes the stage note, and commits.
- Markers stay inside the Status column so the session hook still finds them.

## Board (kanban)

| Backlog | Execute (dev) | Test (writer → runner) | Fix round | Done (accepted) |
|---|---|---|---|---|
| 3b.8.17 (Docker) · 3b.8.19 (P2) | | | — | P4.1.1a · P4.1.13b · P4.1.9 · P4.1.8a · P4.1.8b · P4.1.14c · P4.1.14a · P4.1.14b · P4.1.5 · P4.1.1c · P4.1.10 · P4.1.7 · P4.1.6 · P4.1.13a · P4.1.15 · P4.1.2 · P4.1.4 · P4.1.3 · Phase 3b closed 2026-12-17 (3b.1–3b.9 + 3b.V100 100x) · P4.1.1b · P4.1.R · P4.1.V100 · P4.1.13c · P4.3.0 · P4.3.1 · P4.3.2 · P4.3.4 · P4.3.3 · P4.3.V100 · P4.3.R · Phase 4 Stage 3 closed 2026-12-18 · Phase 4 Stage 4 closed 2026-12-18 (P4.4.2a-f, P4.4.3, P4.4.7a, P4.4.R) · Phase 4 Stage 6 part 1 closed 2026-12-18 (P4.6.1a-d, P4.6.1R) · H7 |

Waiting on the user: move to the `stickypigeon` org only after the full product is verified (ADR-058) · mobile push reminder.
## Phase 0: setup

| ID | Task | Status | Note |
|---|---|---|---|
|  | Index codebase in code graph (project `G-saas-run-mattermost`) | `[x]` |  |
|  | Write codebase map `docs/codebase-map/` (README, server, webapp, tooling) | `[x]` |  |
|  | Write deterministic work rules in `CLAUDE.md` | `[x]` |  |
|  | Create todo / ADR / hand-off docs | `[x]` |  |
|  | Wipe git history, init fresh repo, single initial commit | `[x]` |  |
|  | Create public GitHub repo `vjk7989/Sticky-Pegion` and push `master` | `[x]` |  |

## Phase 1: surface rebrand to "Sticky Pigeon" (plan: docs/plans/phase-1-surface-rebrand.md)

| ID | Task | Status | Note |
|---|---|---|---|
|  | Record brand/theme/links/i18n decisions (ADR-004..008) | `[x]` |  |
|  | Copy logo source art into `branding/source/` | `[x]` |  |
|  | Install toolchain: Go 1.27.5, make 4.4.1, Node 24.11.1 + npm 11.6.2 (nvm path) | `[x]` |  |
|  | Containers: Podman 6.2.1 machine instead of Docker Desktop (Kiri distro present but stopped) | `[x]` |  |
|  | Plan Phase 1 tasks/sub-tasks (lean-planner) | `[x]` |  |
|  | Wave 0 | `—` |  |
| T0 | setup + baselines (go build -p=2 green 233s, tsc 0 errors, theme jest 98/98) | `[x]` |  |
| T0.1 | Fix Windows path bug in `platform/shared/build/parcel-namer-shared.ts` | `[x]` |  |
| T0.2 | Edge-case tests for the namer: 23 cases, mutation-checked | `[x]` |  |
| T0.3 | Run tests + full postinstall: green | `[x]` |  |
| I0a | Remove non-English-catalog rule from 5 AGENTS files | `[x]` |  |
| A1 | `branding/build_assets.py` + favicons/logos (35 tests green) | `[x]` |  |
|  | Wave 1 | `—` |  |
| I1 | `branding/rebrand_text.py` + locale/server catalogs + glossary (73 tests, 1 fix round, 0 new i18n errors) | `[x]` |  |
| S1 | Server phone-home defaults off, SiteName, `model.ProductLinkBase` (CI green vs master, 3 fix rounds) | `[x]` |  |
| L0 | `branding/rebrand_links.py` (257 selftests + 99 tests, 1 fix round) | `[x]` |  |
| TH1 | Theme core (2 Sticky Pigeon themes, legacy map) | `[x]` |  |
|  | Wave 2 | `—` |  |
| I2 | defaultMessage sweep + en.json extract (115 py + 664 jest tests, tsc 0, 1 fix round) | `[x]` |  |
|  | LGO Go link sweep (20 files; CI branch job green) | `[x]` |  |
| F1 | Fonts DM Sans + Space Mono (31 tests, 1 fix round: template fonts) | `[x]` |  |
| TH2a | Theme consumers | `[x]` |  |
|  | Wave 3 | `—` |  |
|  | WLIT Non-i18n brand literals (explorer map: KEEP UA detection, legacy theme types, plugin/legal names, dev log text) | `[x]` |  |
|  | WLIT-1 about_build_modal(+cloud), enterprise/team/starter edition panels (127 tests) | `[x]` |  |
|  | WLIT-2 SiteName fallbacks: switch_product_about, product_branding, admin_navbar_dropdown, signup, create_team (183 tests, 1 fix round: empty SiteName) | `[x]` |  |
|  | WLIT-3 password_reset_send_link, password_reset_form, site_name_and_description, admin_definition_ldap_wizard, help/formatting (40 tests, 1 fix round) | `[x]` |  |
|  | WLIT-4 browser_info.ts, report_a_problem.ts, header_footer_template.tsx (+ tests) (74 tests) | `[x]` |  |
| S2 | Go product-name strings (from S3: channels/app/email/service.go:226-251 getLicenseSkuName/getPrefixedLicenseSkuName/getConfigSiteName 'Mattermost' fallbacks + TrimPrefix; email_test.go:53-90) + mfa issuer (CI green, 1 fix round) | `[x]` |  |
| A2 | Logo React components | `[x]` |  |
| A2-a | widgets/icons/mattermost_logo.tsx → img of square mark (+6 scss rules svg→svg,img) (158 tests, 1 fix round: scss) | `[x]` |  |
| A2-b | logo_dark_blue_svg.tsx → img of wordmark (theme-aware on global header) + header_footer_route/header.tsx (141 tests, 1 fix round) | `[x]` |  |
| A2-c | linking_landing_page.tsx: logo.svg → png + ' Mattermost' app sentence + SiteName fallback (40 tests) | `[x]` |  |
| TH2b | Theme picker | `[x]` |  |
|  | Wave 4 | `—` |  |
|  | LTS TS link sweep + `PRODUCT_LINK_BASE` + catalogs (86 files, 57 catalogs; 2 fix rounds) | `[x]` |  |
| S3 | Email/static templates (5 templates; 14 tests; 1 fix round) | `[x]` |  |
| P1 | Page title + PWA manifest (19 tests) | `[x]` |  |
| TH2c | Remaining theme tests; lane: 395 tests green, tsc 0, 1 fix round (contrast) | `[x]` |  |
|  | Wave 5 | `—` |  |
|  | THadm Admin default-theme options + locale strings (356 tests, 1 fix round) | `[x]` |  |
| TH3 | Server allowed-theme validation (config/themes.go accepts sticky_pigeon_* keys; en.json error text) (CI green, 1 fix round) | `[x]` |  |
| I0b | Remaining docs + drop i18n CI locale guard | `[x]` |  |
| I0b-1 | CI guard: check_changes.mjs + tests + workflow comment + tooling.md (90 tests; 1 Windows-only EPERM baseline) | `[x]` |  |
| I0b-2 | Docs (6 files + 21-test doc check, 2 fix rounds) | `[x]` |  |
|  | Wave 6 | `—` |  |
| F2 | Font-family sweep (77 files, 98 tests) | `[x]` |  |
| TH5 | Playwright + Cypress theme names (static review; not browser-run) | `[x]` |  |
|  | Cross-repo (from desktop/mobile plans) | `—` |  |
| X1 | Webapp SSO hand-off scheme → `stickypigeon:` (`desktop_auth_token.tsx:84-86`) (CI green) | `[x]` |  |
| SV1 | Server default `AppCustomURLSchemes` adds `stickypigeonauth://` first (`config.go:349-350`) (CI green) | `[x]` |  |
| SV2 | Webapp open-in-app scheme `linking_landing_page.tsx:77` → `stickypigeon` (CI green) | `[x]` |  |
|  | Note: I1's `rebrand_text.py` must accept explicit paths + flat `{id: string}` catalogs (mobile reuses it) | `[x]` |  |
|  | Upstream bug noticed (not ours): `server/channels/utils/api.go:138` RenderMobileError looks up `u.Scheme` in a list whose entries end in `://`, so it never matches (mobile error page always links to SiteURL) | `[ ]` |  |
|  | Final gate (webapp check-types/lint/test, i18n verify, server build/tests, glossary): Web App CI green on master; i18n icu/glossary/server verify 0 new errors vs afd460b1; branding 326 tests; fork-verify branch job green | `[x]` |  |

## Desktop: Rust/Tauri rewrite (repo `G:\saas-run\desktop` → vjk7989/Sticky-Pegion-Desktop)

| ID | Task | Status | Note |
|---|---|---|---|
|  | Clone, fresh history, push (ADR-010) | `[x]` |  |
|  | Feature inventory of Electron app → `docs/port-inventory.md` | `[x]` |  |
|  | Plan Rust port → `docs/plans/rust-port.md`, ADR-011 | `[x]` |  |
| W0.1 | toolchain | `[ ]` | W0 scaffolding |
| W0.2 | move Electron → legacy-electron/ | `[ ]` | W0 scaffolding |
| W0.3 | icons | `[ ]` | W0 scaffolding |
| W0.4 | workspace | `[ ]` | W0 scaffolding |
| C6 | dto | `[ ]` | W0 scaffolding |
| W0.5 | Leptos shell | `[ ]` | W0 scaffolding |
| W0.6 | Tauri shell | `[ ]` | W0 scaffolding |
| SP1 | multi-webview | `[ ]` | W1 spikes + core |
| SP2 | remote IPC | `[ ]` | W1 spikes + core |
| SP3 | toast | `[ ]` | W1 spikes + core |
| C1 | config | `[ ]` | W1 spikes + core |
| C2 | server | `[ ]` | W1 spikes + core |
| C5 | unread/ua/downloads | `[ ]` | W1 spikes + core |
| C3 | deeplink/nav | `[ ]` | W1 spikes + core |
| C4 | desktop_api | `[ ]` | W1 spikes + core |
| U0 | UI skeleton | `[ ]` | W1 spikes + core |
| S1 | shim + contract test | `[ ]` | W2 |
| T0 | app skeleton/state | `[ ]` | W2 |
| T1 | views | `[ ]` | W3 |
| T2 | commands/probe | `[ ]` | W3 |
| T3 | ipc | `[ ]` | W3 |
| T4 | notify | `[ ]` | W3 |
| T5 | tray | `[ ]` | W3 |
| T6 | deeplink | `[ ]` | W3 |
| T7 | downloads | `[ ]` | W3 |
| U1 | tabbar | `[ ]` | W3 |
| U2 | server form | `[ ]` | W3 |
| U3 | status | `[ ]` | W3 |
| U4 | downloads UI | `[ ]` | W3 |
| U5 | settings | `[ ]` | W3 |
| P1 | NSIS installer | `[ ]` | W4 |
| P2 | smoke script | `[ ]` | W4 |
| L1 | delete legacy (after user MVP sign-off) | `[ ]` | W4 |
|  | Blocked on: disk space (needs ~5-7 GB on G:), RAM (server/webapp jobs first) | `—` |  |

## Mobile: rebrand + Android build (repo `G:\saas-run\mobile` → vjk7989/Sticky-Pegion-Mobile)

| ID | Task | Status | Note |
|---|---|---|---|
|  | Clone, fresh history, push (ADR-010) | `[x]` |  |
|  | Rebrand map + Android build prerequisites → `docs/rebrand-map.md` | `[x]` |  |
|  | Plan → `docs/plans/rebrand-android.md`, ADR-012 | `[x]` |  |
| W0.1 | LF + longpaths + G: dirs | `[ ]` | W0 |
| W0.2 | npm ci | `[ ]` | W0 |
| W0.3 | JS baselines | `[ ]` | W0 |
| W0.4 | Gradle baseline | `[ ]` | W0 |
| MTH1 | themes | `[ ]` | W1 |
|  | MID app id + Firebase placeholder | `[ ]` | W1 |
| MA1 | Android art | `[ ]` | W1 |
| MN1 | name | `[ ]` | W1 |
|  | MSCH schemes | `[ ]` | W1 |
| MTH2 | theme tests | `[ ]` | W2 |
| MI1 | catalogs | `[ ]` | W2 |
| MIOS1 | iOS ids | `[ ]` | W2 |
| ML1 | links | `[ ]` | W2 |
| MF1 | fonts (optional) | `[ ]` | W3 |
| MI2 | defaultMessages | `[ ]` | W3 |
|  | MLIT literals | `[ ]` | W3 |
| MIOS2 | iOS art | `[ ]` | W3 |
| W4 | MB1 gate + release APK | `[ ]` |  |
|  | Blocked on: ≥15 GB free on G: | `—` |  |

## Phase 3: Huly-style Sticky Pigeon (ADR-016; plan: docs/plans/phase-3-huly.md)

| ID | Task | Status | Note |
|---|---|---|---|
|  | Research Huly (license EPL-2.0, frozen upstream, stack, palette, feature list) | `[x]` |  |
|  | User decision: restyle + re-implement all features in this codebase, no Huly code copied | `[x]` |  |
|  | Roadmap + architecture plan → docs/plans/phase-3-huly.md, ADR-017..020; user decisions: keep fonts, Huly grey text, planned order, fork+rebrand Calls/Agents | `[x]` |  |
| H0.1 | palettes (339 tests) | `[x]` | H0 restyle |
| H0.2 | rail default on | `[x]` | H0 restyle |
| H0.3 | rail look | `[x]` | H0 restyle |
| H0.4 | full-height shell | `[x]` | H0 restyle |
| H0.5 | panels/density | `[x]` | H0 restyle |
| H0.6 | user menu + switcher menu at rail bottom | `[x]` | H0 restyle |
| H1 | foundation | `[x]` | : H1.1 server scaffold [x] |
| H1.2a | webapp workspace | `[x]` |  |
| H1.2b | webapp entry (62 tests, team-scoped) | `[x]` |  |
| H1.3 | bundle/deploy (31 tests, 1 fix round) | `[x]` |  |
| H1.4 | CI workflow (green, proven red on failure) | `[x]` |  |
| H1.5 | migration runner (1 fix round) | `[x]` |  |
| H1.6 | API base (124 server tests) | `[x]` |  |
| H2.1 | schema+projects | `[x]` | H2 Tracker MVP |
| H2.2 | issues store | `[x]` | H2 Tracker MVP |
| H2.3 | project REST | `[x]` | H2 Tracker MVP |
| H2.4 | issue REST | `[x]` | H2 Tracker MVP |
| H2.5 | webapp client+state | `[x]` | H2 Tracker MVP |
| H2.6 | navigator+project create | `[x]` | H2 Tracker MVP |
| H2.7 | issue list | `[x]` | H2 Tracker MVP |
| H2.8 | issue aside | `[x]` | H2 Tracker MVP |
| H2.9 | board | `[x]` | H2 Tracker MVP |
| H2.10 | reconnect resync | `[x]` | H2 Tracker MVP |
| H3 | Inbox+MetaBrain | `[x]` |  |
| H4 | Tracker v2 (plan §7, ADR-024..026) | `[x]` |  |
| H5 | Documents (ADR-027..034) | `[x]` |  |
| H6 | Calendar+Planner (plan §9, ADR-035..042) | `[x]` |  |
| H7 | Drive (plan docs/plans/phase-3-h7-drive.md; sub-tasks in ### H7 below) | `[x]` | closed; V100 pending |
| H8 | Contacts+HR (plan docs/plans/phase-3-h8-contacts.md; sub-tasks in ### H8 below) | `[x]` | done (ADR-109..115); 100x H8.V100 next |
| H9 | CRM (plan docs/plans/phase-3-h9-crm.md; sub-tasks in ### H9 below) | `[x]` | PR #8 CI green; ADR-116..122 |
| H10 | Recruiting (plan docs/plans/phase-3-h10-recruiting.md; sub-tasks in ### H10 below) | `[x]` | PR #9 CI green; ADR-123..129 |
| H11 | Inventory | `[x]` | PR #10 CI green; ADR-130..135 |
| H12 | Video office (Calls fork) | `[x]` | closed; ADR-136..143 |
| H13 | Integrations | `[x]` | H13a Telegram + H13b GitHub on master; calendar sync backlog |
| H14 | AI (Agents fork) | `[x]` | AI assistant; master after V100 |
| H14 | note (2026-12-16): evaluate LangBot (github.com/langbot-app/LangBot, Apache-2.0, Python) as an optional external bot service next to the Agents fork: LLM providers, RAG, MCP, Dify/n8n; its Mattermost adapter is community-maintained. Decide at H14 planning | `[ ]` |  |
| H15 | Time reports (ADR-051) | `[x]` | closed 2026-12-22; ADRs 166-172 |
| H16 | Test management | `[x]` | closed |
| H17 | Controlled documents (QMS) | `[x]` | closed |
| H18 | Custom cards | `[x]` | closed |
| H19 | Surveys + screen recorder | `[.]` | both parts merged to master (PR #20, PR #21); open: one real recording by the user |
| H20 | Tracker upgrade (comments, files, due dates, blocked-by, templates, saved views, bulk edit, sprints) | `[.]` | all 3 PRs built and tested (#22, #23 CI clean, #24 in CI); waits for the user's test and the merges |
| H3 | Inbox + MetaBrain (ADR-021..023; plan §6): H3.1 migration+refs store | `[x]` |  |
| H3.2 | inbox/activity store | `[x]` |  |
| H3.3 | post hooks + publishToUser | `[x]` |  |
| H3.4 | inbox/backlinks API | `[x]` |  |
| H3.5 | tracker activity + description refs | `[x]` |  |
| H3.6 | client+types | `[x]` |  |
| H3.7 | inbox store+ws | `[x]` |  |
| H3.8 | inbox UI+product | `[x]` |  |
| H3.9 | tracker deep link | `[x]` |  |
| H3.10 | chat linkify | `[x]` |  |
| H3.11 | aside backlinks | `[x]` |  |
| H3.12 | activity kind on inbox items | `[x]` |  |
| H4.1 | migration 000003 + meta store | `[x]` | H4 Tracker v2 (ADR-024..026; plan §7) |
| H4.2 | issue fields + labels store | `[x]` | H4 Tracker v2 (ADR-024..026; plan §7) |
| H4.3 | search store | `[x]` | H4 Tracker v2 (ADR-024..026; plan §7) |
| H4.4 | meta REST + events | `[x]` | H4 Tracker v2 (ADR-024..026; plan §7) |
| H4.5 | issue REST fields + search route | `[x]` | H4 Tracker v2 (ADR-024..026; plan §7) |
| H4.6 | types + client | `[x]` | H4 Tracker v2 (ADR-024..026; plan §7) |
| H4.7 | store meta + ws | `[x]` | H4 Tracker v2 (ADR-024..026; plan §7) |
| H4.8 | filters | `[x]` | H4 Tracker v2 (ADR-024..026; plan §7) |
| H4.9 | table view | `[x]` | H4 Tracker v2 (ADR-024..026; plan §7) |
| H4.12 | search box | `[x]` | H4 Tracker v2 (ADR-024..026; plan §7) |
| H4.10 | aside pickers | `[x]` | H4 Tracker v2 (ADR-024..026; plan §7) |
| H4.11 | meta manager | `[x]` | H4 Tracker v2 (ADR-024..026; plan §7) |
| H5.1 | ProseMirror validation + text extraction | `[x]` | H5 Documents MVP (ADR-027..034; plan §8) |
| H5.2 | migration 000004 + teamspace/doc store | `[x]` | H5 Documents MVP (ADR-027..034; plan §8) |
| H5.3 | comments/stars/backlinks/search store | `[x]` | H5 Documents MVP (ADR-027..034; plan §8) |
| H5.4 | refs + inbox accept docs | `[x]` | H5 Documents MVP (ADR-027..034; plan §8) |
| H5.5 | teamspace + doc REST + events | `[x]` | H5 Documents MVP (ADR-027..034; plan §8) |
| H5.6 | comment/star/version/backlink/search routes | `[x]` | H5 Documents MVP (ADR-027..034; plan §8) |
| H5.7 | doc refs + mentions | `[x]` | H5 Documents MVP (ADR-027..034; plan §8) |
| H5.8 | types + client | `[x]` | H5 Documents MVP (ADR-027..034; plan §8) |
| H5.13 | doc items in inbox + backlinks | `[x]` | H5 Documents MVP (ADR-027..034; plan §8) |
| H5.9 | docs_store + ws | `[x]` | H5 Documents MVP (ADR-027..034; plan §8) |
| H5.10 | editor | `[x]` | H5 Documents MVP (ADR-027..034; plan §8) |
| H5.11 | aside | `[x]` | H5 Documents MVP (ADR-027..034; plan §8) |
| H5.12 | DocsMain + navigator + product | `[x]` | H5 Documents MVP (ADR-027..034; plan §8) |
| H4 | follow-up: H4f.1 tracker patch handlers detect no-ops by stale update_at; return a store changed flag like H5.6 (issues, labels, milestones, components) | `[ ]` |  |
| H0 | follow-up: H0.4f structure_* SCSS tests read the root commit via git show; CI shallow clone fails them (Web App CI red since 25af74a3); use a fixture | `[x]` |  |
| H5f.1 | inbox list drops doc items (api_inbox.go checks channel for every non-issue kind) | `[x]` |  |
| H6 | Calendar + Planner (ADR-035..042; plan §9): H6.9 tz helpers | `[x]` |  |
| H6.1 | RRULE subset | `[x]` |  |
| H6.2 | migration 000005 + calendars store | `[x]` |  |
| H6.3 | events store | `[x]` |  |
| H6.4 | inbox event items | `[x]` |  |
| H6.5 | calendar/event REST + audience events | `[x]` |  |
| H6.6 | participant invitations | `[x]` |  |
| H6.7 | assigned-issues route | `[x]` |  |
| H6.8 | types + client | `[x]` |  |
| H6.11 | calendar_store + ws | `[x]` |  |
| H6.10 | layout | `[x]` |  |
| H6.12 | time grid | `[x]` |  |
| H6.13 | month grid | `[x]` |  |
| H6.14 | event dialog | `[x]` |  |
| H6.17 | inbox event items | `[x]` |  |
| H6.15 | CalendarMain + /calendar | `[x]` |  |
| H6.16 | Planner + /planner | `[x]` |  |
|  | Phase 3 plan: H6 wave plan + ADR-035..042 | `[x]` |  |

### H7 Drive (plan docs/plans/phase-3-h7-drive.md) `[x]`
| ID | Task | Status | Note |
|---|---|---|---|
| H7.0 | Spike: core UploadFile with empty channel (contract test) | `[x]` | green: Server CI 50361509271 |
| H7.1 | Store: 000006_drive migration + folders (drive.go) | `[x]` | green: 23 store tests (16 subtests) local PG; -race in CI |
| H7.2 | Store: files (drive_files.go) + listing files | `[x]` | green: 19 file edge tests + H7.1 suite, local PG; -race in CI |
| H7.3 | API: folders + listing (api_drive.go, routes, plugin field) | `[x]` | green: core 6 + 29 edge tests (117 subtests), full package |
| H7.4 | API: upload/download/patch/delete files + blobStore | `[x]` | green: core + 25 edge tests, full package, store Drive, linux build; fix round 1 = name check before Put |
| H7.5 | Webapp: Drive types + client | `[x]` | green: 452 client tests (57 drive), tsc, eslint |
| H7.6 | Webapp: drive_store.ts | `[x]` | green: 35 store tests (31 edge), eslint, tsc |
| H7.7 | Webapp: drive_main.tsx + /drive product | `[x]` | green: 119 tests (105 edge), icon guard, tsc, eslint; fix round 1 = lint (inline delete confirm, icon helper) |
| H7.8 | Webapp: move dialog | `[x]` | green: dialog 9 core + 24 edge, drive suite all pass, icon guard, tsc, eslint |
| H7.9 | Codebase map rows | `[x]` | map rows for Drive server, store, webapp |
| H7.R | Push ci/h7-drive: Server CI (H7.0) + workbench-verify green | `[x]` | green on f994d7c7 after fix 1 (guard tests for 6th product, date-only column, migrations 6, C collation); run ids 50361509271 (H7.0 dispatch), 50378492732, 50378501765, 50378501665, 50378501794, 50378492547 |
| H7.V100 | 100x Drive invariants | `[x]` | green: 16/16 hold; 4 Drive rows, mutations killed |

### H8 Contacts + HR (plan docs/plans/phase-3-h8-contacts.md) `[x]`
| ID | Task | Status | Note |
|---|---|---|---|
| H8.1 | Store: migration 000007 + version pins | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.2 | Store: departments.go | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.3 | Store: hr_profiles.go | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.4 | Store: contacts.go | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.5 | Webapp: hr_form_dialog.tsx + errorText guard | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.6 | API: departments + isTeamAdmin | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.7 | API: contacts | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.8 | API: people | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.9 | Webapp: H8 types + client | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.10 | Webapp: people_store.ts | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.11 | Webapp: contacts_store.ts | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.12 | Webapp: people_tab.tsx | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.13 | Webapp: departments_tab.tsx | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.14 | Webapp: external_contacts_tab.tsx | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.15 | Webapp: contacts_main.tsx + /contacts product + guards | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.16 | Codebase map (H8a) | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.17 | Store: time_off.go (H8b) | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.18 | API: time off (H8b) | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.19 | Webapp: time_off_store.ts (H8b) | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.20 | Webapp: time_off_tab.tsx (H8b) | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.21 | Webapp: org_chart.tsx (H8b) | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.22 | Webapp: Org chart + Time off tabs (H8b) | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.23 | Codebase map (H8b) | `[x]` | green: full suites local; edge tests by Opus writer |
| H8.R | Push ci/h8-contacts-hr + draft PR, CI green | `[x]` | PR #7 CI green |
| H8.V100 | 100x H8 invariants | `[x]` | 21/21 hold (5 H8 rows); r1-text-denylist hand-typed red is backlog |

### H9 CRM (plan docs/plans/phase-3-h9-crm.md) `[x]`
| ID | Task | Status | Note |
|---|---|---|---|
| H9.1 | Store: migration 000008 + version pins | `[x]` | green: full suites local; edge tests by Opus writer |
| H9.2 | Store: funnels.go | `[x]` | green: full suites local; edge tests by Opus writer |
| H9.3 | Store: leads.go + DeleteContact clears leads | `[x]` | green: full suites local; edge tests by Opus writer |
| H9.4 | API: funnels + routes/plugin wiring | `[x]` | green: full suites local; edge tests by Opus writer |
| H9.5 | API: leads | `[x]` | green: full suites local; edge tests by Opus writer |
| H9.6 | Webapp: types + client | `[x]` | green: full suites local; edge tests by Opus writer |
| H9.7 | Webapp: crm_store.ts | `[x]` | green: full suites local; edge tests by Opus writer |
| H9.8 | Webapp: leads_board.tsx | `[x]` | green: full suites local; edge tests by Opus writer |
| H9.9 | Webapp: funnels_tab.tsx | `[x]` | green: full suites local; edge tests by Opus writer |
| H9.10 | Webapp: customers_tab.tsx | `[x]` | green: full suites local; edge tests by Opus writer |
| H9.11 | Webapp: crm_main.tsx | `[x]` | green: full suites local; edge tests by Opus writer |
| H9.12 | Webapp: /crm product + guard pins | `[x]` | green: full suites local; edge tests by Opus writer |
| H9.13 | Codebase map rows | `[x]` | green: full suites local; edge tests by Opus writer |
| H9.R | Push ci/h9-crm + draft PR, CI green | `[x]` | PR #8 CI green (22 pass; docs-preview/deploy known upstream-AWS failures) |
| H9.V100 | 100x H9 invariants | `[x]` | 27/27 hold (6 H9 rows); r1-text-denylist hand-typed red is backlog |

### H10 Recruiting (plan docs/plans/phase-3-h10-recruiting.md) `[x]`

| ID | Task | Status | Note |
|---|---|---|---|
| H10.1 | Store: migration 000009 + version pins | `[x]` | full local gate green |
| H10.2 | Store: vacancies + stages; DeleteDepartment clears vacancy dept | `[x]` | full local gate green |
| H10.3 | Store: applications; DeleteContact person removes applications | `[x]` | full local gate green |
| H10.4 | API: vacancies routes + plugin wiring | `[x]` | full local gate green |
| H10.5 | API: applications routes | `[x]` | full local gate green |
| H10.6 | Web: types + client calls | `[x]` | full local gate green |
| H10.7 | Web: recruiting_store | `[x]` | full local gate green |
| H10.8 | Web: pipeline board | `[x]` | full local gate green |
| H10.9 | Web: vacancies tab + stage editor | `[x]` | full local gate green |
| H10.10 | Web: candidates tab | `[x]` | full local gate green |
| H10.11 | Web: recruiting_main | `[x]` | full local gate green |
| H10.12 | Web: /recruiting product 9th + pins | `[x]` | full local gate green |
| H10.13 | Codebase map rows | `[x]` | full local gate green |
| H10.R | Push ci/h10-recruiting + draft PR, CI green | `[x]` | PR #9 CI green (24 pass; docs-preview + deploy known upstream-creds fails) |
| H10.V100 | 100x H10 invariants | `[x]` | 100x 34/34 holding (7 h10 rows, real reds; 5 rows synced after H10 edits) |

### H11 Inventory (plan docs/plans/phase-3-h11-inventory.md) `[x]`

| ID | Task | Status | Note |
|---|---|---|---|
| H11.1 | Store: migration 000010 + version pins | `[x]` | gate green |
| H11.2 | Store: product_categories.go | `[x]` | gate green |
| H11.3 | Store: products.go (variants, SKU) | `[x]` | gate green |
| H11.4 | API: product categories | `[x]` | gate green |
| H11.5 | API: products | `[x]` | gate green |
| H11.6 | Web: types + client | `[x]` | gate green |
| H11.7 | Web: inventory_store | `[x]` | gate green |
| H11.8 | UI: products tab + dialog | `[x]` | gate green |
| H11.9 | UI: categories tab | `[x]` | gate green |
| H11.10 | UI: inventory_main | `[x]` | gate green |
| H11.11 | index.tsx /inventory 10th + pins | `[x]` | gate green |
| H11.12 | Codebase map | `[x]` | gate green |
| H11.R | Push ci/h11-inventory + draft PR, CI green | `[x]` | PR #10 CI green (23 pass; docs-preview + deploy known upstream-creds fails) |
| H11.V100 | 100x H11 invariants | `[x]` | 100x 41/41 holding (7 h11 rows, real reds) |

### H12 Virtual office (plan docs/plans/phase-3-h12-office.md) `[.]`

| ID | Task | Status | Note |
|---|---|---|---|
| H12.0 | Spike: Calls plugin (v1.12.7 chosen) | `[x]` | spike note §8 verified; fork repo public |
| H12.1 | Store: migration 000011 rooms + pins | `[x]` | gate green |
| H12.2 | Store: rooms.go | `[x]` | gate green |
| H12.3 | API: rooms (channel create + rollback, rooms_changed) | `[x]` | gate green |
| H12.4 | Web: types + client | `[x]` | gate green |
| H12.5 | Web: rooms_store | `[x]` | gate green |
| H12.6 | UI: room_map | `[x]` | gate green |
| H12.7 | UI: office_main | `[x]` | gate green |
| H12.8 | index.tsx /office 11th + pins | `[x]` | gate green |
| H12.9 | Calls presence + Join | `[x]` | gate green |
| H12.10 | Independence: calls.mattermost.com term | `[x]` | gate green |
| H12.11 | Codebase map | `[x]` | gate green |
| H12.C1 | New public repo vjk7989/Sticky-Pegion-Calls from v1.12.7 | `[x]` | public repo |
| H12.C2 | Fork: licence checker replaced, enterprise removed | `[x]` | licence gate removed |
| H12.C3 | Fork: ICE default empty, links blanked, calls-common pinned, checker | `[x]` | ICE empty, links neutral, checker OK |
| H12.C4 | Fork: Linux build workflow | `[x]` | build + release on tags |
| H12.C5 | Smoke: 3-user call from the map | `[x]` | CI smoke: 3-user call + map, calls on by default |
| H12.R | Push ci/h12-office + draft PR, CI green | `[x]` | PR #11 + master CI green (8773241b) |
| H12.V100 | 100x H12 invariants | `[x]` | 48/48 holding |

### H13a Telegram notifications
Plan: `docs/plans/phase-3-h13-integrations.md`. User: Telegram first, calendar sync to backlog, each user links own chat, include message snippet.

| ID | Task | Status | Note |
|---|---|---|---|
| H13a.1 | Telegram client + KV link helpers | `[x]` | gate green |
| H13a.2 | Secret setting + OnConfigurationChange | `[x]` | gate green |
| H13a.3 | API: status/link/unlink | `[x]` | gate green |
| H13a.4 | Webhook /webhooks/telegram | `[x]` | gate green |
| H13a.5 | Forward inbox items (label + snippet + link) | `[x]` | gate green |
| H13a.6 | Web: types + client | `[x]` | gate green |
| H13a.7 | UI: Telegram dialog in Inbox | `[x]` | gate green |
| H13a.8 | Codebase map + README | `[x]` | gate green |
| H13a.R | Whole suites, push, draft PR, CI green | `[x]` | PR #12 green; master 8dc9aa29 |
| H13a.V100 | 100x H13a invariants | `[x]` | 56/56 holding |

### H13b GitHub sync

Plan: `docs/plans/phase-3-h13b-github.md`

| ID | Task | Status | Note |
|---|---|---|---|
| H13b.1 | Store: migration 000012 + github store | `[x]` | local gate green |
| H13b.2 | Migration pins part 1 | `[x]` | local gate green |
| H13b.3 | Migration pins part 2 | `[x]` | local gate green |
| H13b.4 | GitHub API client | `[x]` | local gate green |
| H13b.5 | Token encryption | `[x]` | local gate green |
| H13b.6 | Connect/disconnect API | `[x]` | local gate green |
| H13b.7 | GitHub webhook | `[x]` | local gate green |
| H13b.8 | Outbound sync | `[x]` | local gate green |
| H13b.9 | Web types + client | `[x]` | local gate green |
| H13b.10 | GitHub dialog in Tracker | `[x]` | local gate green |
| H13b.11 | Map + README | `[x]` | local gate green |
| H13b.R | Whole suites, push, draft PR, CI green | `[x]` | PR #13 green; master a9f0a5bb |
| H13b.V100 | 100x H13b invariants | `[x]` | 65/65 holding |

### H14 AI assistant

| ID | Task | Status | Note |
|---|---|---|---|
| H14.0 | Spike: fork feasibility (build, activation, test churn, rebrand list, fake LLM spec, MCP path, provisioning, independence) | `[x]` | GO; 38 licence test files, user chose rewrite (no deletes) |
| H14.F1 | Fork repo import + cleanup (no Source Available files) | `[x]` | pushed, no Source Available files |
| H14.F2 | Fork: clean-room licence package at Enterprise level | `[x]` | fork CI run 50686726723 green (3120941) |
| H14.F2b | Fork: licence test updates (batches from spike) | `[x]` | fork CI run 50686726723 green (3120941) |
| H14.F3 | Fork: rebrand + neutral links, id stays mattermost-ai | `[x]` | fork CI run 50686726723 green (3120941) |
| H14.F3b | Fork: tsx defaultMessage rebrand + regenerate webapp en.json | `[x]` | fork CI run 50686726723 green (3120941) |
| H14.F4 | Fork: independence checker | `[x]` | fork CI run 50686726723 green (3120941) |
| H14.F5 | Fork: build + release workflow | `[x]` | fork CI run 50686726723 green (3120941) |
| H14.F6 | Fork: release v2.16.0-sp.1 | `[x]` | release v2.16.0-sp.1 published |
| H14.1 | Workbench MCP server core (agents_mcp.go) | `[x]` | local gate green |
| H14.2 | Tools search_issues / get_issue (read-only, caller-scoped) | `[x]` | local gate green |
| H14.3 | Wiring: root /mcp route, OnActivate registration, handler tests | `[x]` | local gate green |
| H14.4 | agents-smoke files (fake LLM, provision, smoke) | `[x]` | agents-smoke run 50708516291 green, 8/8 |
| H14.5 | agents-smoke workflow | `[x]` | agents-smoke run 50708516291 green, 8/8 |
| H14.6 | Map rows + README admin/privacy section | `[x]` | local gate green |
| H14.R | Whole suites, push, draft PR, CI green | `[x]` | PR #14 CI green; master 6833a5a5 (fast-forward) |
| H14.V100 | 100x H14 invariants | `[x]` | 100x 75/75; 10 h14 rows mutate-proven; 3 fork-only rows not checkable from this repo |

### H15 Time reports (plan: docs/plans/phase-3-h15-time.md)

| ID | Task | Status | Note |
|---|---|---|---|
| H15.1 | Migration 000013 + store/time.go + tests | `[x]` | local gate green; full ./store in CI |
| H15.2 | Migration pins 12→13 (first 5 files) | `[x]` | local gate green; full ./store in CI |
| H15.3 | Migration pins 12→13 (other 5 files) | `[x]` | local gate green; full ./store in CI |
| H15.4 | api_time.go: issue time, estimate, log entry (admin for others) | `[x]` | local gate green |
| H15.5 | api_time.go: edit/delete entry, project report | `[x]` | local gate green |
| H15.6 | types, client, time_units | `[x]` | local gate green |
| H15.7 | Issue panel Time section | `[x]` | local gate green |
| H15.8 | Tracker Time view | `[x]` | local gate green |
| H15.9 | Codebase map | `[x]` | local gate green |
| H15.R | Whole suites, PR, CI, merge | `[x]` | CI green PR #15; on master af2410fd |
| H15.V100 | 100x H15 invariants | `[x]` | 100x 88/88 |

### H16 Test management (plan: docs/plans/phase-3-h16-tests.md)

| ID | Task | Status | Note |
|---|---|---|---|
| H16.1 | Migration 000014 + store/qa_cases.go + tests | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H16.2 | store/qa_runs.go + tests | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H16.3 | Migration pins 13→14 (first 5 files) | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H16.4 | Migration pins 13→14 (other 5 files) | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H16.5 | types, client (12 QA calls) | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H16.6 | api_qa_cases.go: suites and cases routes | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H16.7 | api_qa_runs.go: runs and results routes | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H16.8 | Tests view: cases (qa_cases.tsx) | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H16.9 | Tests view: runs (qa_runs.tsx) | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H16.10 | qa_view + Tracker 'Tests' view | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H16.11 | Codebase map | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H16.R | Whole suites, PR, CI, merge | `[x]` | CI green (known docs-preview, deploy, S3 delete-preview only) |
| H16.V100 | 100x H16 invariants | `[x]` | 103/103 |

### H17 Controlled documents (plan: docs/plans/phase-3-h17-qms.md)

| ID | Task | Status | Note |
| --- | --- | --- | --- |
| H17.1 | Migration 000015 + store/doc_control.go (submit, list, get, readers) | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H17.2 | Store sign, close, delete guard | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H17.3 | Migration pins 14→15 (first 5 files) | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H17.4 | Migration pins 14→15 (other 5 files) | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H17.5 | types, client (6 calls) | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H17.6 | api_doc_control.go: routes, wiring | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H17.7 | Inbox notices (approval, rejected, team read) | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H17.8 | doc_release_form.tsx | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H17.9 | doc_control.tsx | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H17.10 | docs_main.tsx wiring | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H17.11 | Codebase map | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H17.T1 | Edge tests: store | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H17.T2 | Edge tests: API | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H17.T3 | Edge tests: web | `[x]` | local gate green; full suites in CI; 4 known branding RealRepo fails baseline |
| H17.R | Whole suites, PR, CI, merge | `[x]` | CI green (known docs-preview, deploy; unstable baseline-only TestRevokeScopedSessionsForPlugin) |
| H17.V100 | 100x H17 invariants | `[x]` | 125/125 |

### H18 Custom cards (plan: docs/plans/phase-3-h18-cards.md)

| ID | Task | Status | Note |
| --- | --- | --- | --- |
| H18.1 | Migration 000016 + store/card_types.go | `[x]` | done |
| H18.2 | store/cards.go | `[x]` | done |
| H18.3 | Migration pins 15→16 (first 5 files) | `[x]` | done |
| H18.4 | Migration pins 15→16 (other 5 files) | `[x]` | done |
| H18.5 | Inbox kind `card` (server) | `[x]` | done |
| H18.6 | api_cards.go: 9 routes, wiring | `[x]` | done |
| H18.7 | Stage notices (card_notify.go) | `[x]` | done |
| H18.8 | types, client (9 calls) | `[x]` | done |
| H18.9 | card_fields.ts helpers | `[x]` | done |
| H18.10 | card_type_form.tsx | `[x]` | done |
| H18.11 | Inbox kind `card` (web) | `[x]` | done |
| H18.12 | card_table.tsx, card_board.tsx | `[x]` | done |
| H18.13 | cards_main.tsx, card_link.ts | `[x]` | done |
| H18.14 | Product 12: index.tsx + count pins | `[x]` | done |
| H18.15 | Last count pin + codebase map | `[x]` | done |
| H18.T1 | Edge tests: store | `[x]` | written: 33 tests, 52 of 53 planted bugs caught (the miss changes nothing) |
| H18.T2 | Edge tests: API, notices | `[x]` | written: 29 tests, 40 of 40 planted bugs caught |
| H18.T3 | Edge tests: web parts | `[x]` | written: 310 tests, 44 of 45 planted bugs caught (the miss changes nothing); its 1 defect is fixed |
| H18.T4 | Edge tests: Cards screen, inbox, index | `[x]` | written: 130 tests, 55 of 58 planted bugs caught (the 3 misses change nothing); both defects fixed |
| H18.R | Whole suites, PR, CI, merge | `[x]` | CI green (known docs-preview, deploy) |
| H18.V100 | 100x H18 invariants | `[x]` | 24 rows; 149 of 149 hold |

### H20 Tracker upgrade (plan: docs/plans/phase-3-h20-tracker.md)

| ID | Task | Status | Note |
| --- | --- | --- | --- |
| H20.1 | A: store/migrations/000018_issue_talk.up.sql, store/issue_comments.go, store/issue_comments_test.go | `[x]` | done 2026-12-25 |
| H20.2 | A: store/issue_files.go, store/issue_files_test.go, store/issue_blocks.go, store/issue_blocks_test.go | `[x]` | done 2026-12-25 |
| H20.3 | A: store/issues.go, store/issue_due_test.go, api_issues.go, api_issues_due_test.go | `[x]` | done 2026-12-25 |
| H20.4 | B: pins 17→18, group P1 | `[x]` | done 2026-12-25 |
| H20.5 | B: pins 17→18, group P2 | `[x]` | done 2026-12-25 |
| H20.6 | B: api_issue_comments.go, api_issue_comments_test.go, issue_comment_notify.go, api.go, plugin.go | `[x]` | done 2026-12-25 |
| H20.7 | B: api_issue_files.go, api_issue_files_test.go, api_drive_files.go, api.go, plugin.go | `[x]` | done 2026-12-25 |
| H20.8 | B: api_issue_blocks.go, api_issue_blocks_test.go, api.go, plugin.go | `[x]` | done 2026-12-25 |
| H20.9 | C: types.ts, client.ts, client_issue_talk.test.ts, issue_events.ts, issue_events.test.ts | `[x]` | done 2026-12-25 |
| H20.10 | C: components/issue_comments.tsx, components/issue_files.tsx and their .test.tsx | `[x]` | done 2026-12-25 |
| H20.11 | C: components/issue_blocks.tsx, components/assignee_picker.tsx and their .test.tsx | `[x]` | done 2026-12-25 |
| H20.12 | C: components/issue_aside.tsx, index.tsx, components/inbox_main.tsx, components/inbox_main_edge.test.tsx, components/issue_aside_talk.test.tsx | `[x]` | done 2026-12-25 |
| H20.13 | A: due_date.ts, due_date.test.ts, components/issue_list.tsx, components/issue_board.tsx, components/issue_table.tsx | `[x]` | done 2026-12-25 |
| H20.14 | B: docs/codebase-map/workbench.md | `[x]` | done 2026-12-25 |
| H20.T1 | test writer: store/issue_comments_edge_test.go, store/issue_files_edge_test.go, store/issue_blocks_edge_test.go, store/issue_due_edge_test.go | `[x]` | done 2026-12-25; 29 tests, planted mistakes 27/27 caught, 1 real bug found and fixed |
| H20.T2 | test writer: api_issue_comments_edge_test.go, api_issue_files_edge_test.go, api_issue_blocks_edge_test.go, api_issues_due_edge_test.go | `[x]` | done 2026-12-25; 35 tests, planted mistakes 33/33 caught |
| H20.T3 | test writer: client_issue_talk_edge.test.ts, components/issue_comments_edge.test.tsx, components/issue_files_edge.test.tsx, components/issue_blocks_edge.test.tsx, due_dat | `[x]` | done 2026-12-25; 164 tests, planted bugs 50/50 caught, 2 real bugs found and fixed |
| H20.G1 | runner (Haiku): run every PR 1 verify line, V-LINT, V-IND | `[x]` | done 2026-12-25 |
| H20.R1 | orchestrator: push, PR 1, CI, merge on the user's word | `[.]` | PR #22, CI clean (26 pass, only the 2 known AWS failures); waits for the user to approve the merge |
| H20.15 | A: store/migrations/000019_tracker_views.up.sql, store/issue_templates.go, store/issue_templates_test.go, store/tracker_views.go, store/tracker_views_test.go | `[x]` | done 2026-12-25 |
| H20.16 | A: store/issue_bulk.go, store/issue_bulk_test.go, store/issues.go | `[x]` | done 2026-12-25 |
| H20.17 | B: pins 18→19, group P1 | `[x]` | done 2026-12-25 |
| H20.18 | B: pins 18→19, group P2 | `[x]` | done 2026-12-25 |
| H20.19 | B: api_tracker_views.go (templates and views), api_tracker_views_test.go, api.go, plugin.go | `[x]` | done 2026-12-25 |
| H20.20 | B: api_issue_bulk.go, api_issue_bulk_test.go, github_sync.go, api.go, plugin.go | `[x]` | done 2026-12-25 |
| H20.21 | C: types.ts, client.ts, client_tracker_views.test.ts | `[x]` | done 2026-12-25 |
| H20.22 | C: components/templates_dialog.tsx, components/template_select.tsx and their .test.tsx | `[x]` | done 2026-12-25 |
| H20.23 | C: components/saved_views.tsx, components/saved_views.test.tsx | `[x]` | done 2026-12-25 |
| H20.24 | A: components/bulk_bar.tsx, components/bulk_bar.test.tsx | `[x]` | done 2026-12-25 |
| H20.25 | C: components/tracker_main.tsx, components/issue_list.tsx, components/issue_table.tsx, components/tracker_bulk.test.tsx | `[x]` | done 2026-12-25 |
| H20.26 | B: docs/codebase-map/workbench.md | `[x]` | done 2026-12-25 |
| H20.T4 | test writer: store/issue_templates_edge_test.go, store/tracker_views_edge_test.go, store/issue_bulk_edge_test.go | `[x]` | done 2026-12-25; 28 tests, no bug found; planted mistakes (with T5) 101/102 caught, 1 equivalent |
| H20.T5 | test writer: api_tracker_views_edge_test.go, api_issue_bulk_edge_test.go, github_bulk_edge_test.go | `[x]` | done 2026-12-25; 20 tests, no bug found |
| H20.T6 | test writer: components/templates_edge.test.tsx, components/saved_views_edge.test.tsx, components/bulk_bar_edge.test.tsx, components/tracker_bulk_edge.test.tsx | `[x]` | done 2026-12-25; 147 tests, planted mistakes 44/45 caught (1 equivalent), 4 real bugs found and fixed; waits for the final run |
| H20.G2 | runner (Haiku): as G1, PR 2 lines | `[x]` | done 2026-12-25 |
| H20.R2 | orchestrator: push, PR 2, CI, merge on the user's word | `[.]` | PR #23, CI clean (26 pass, only the 2 known AWS failures); merge after #22 on the user's word |
| H20.27 | A: store/migrations/000020_sprints.up.sql, store/sprints.go, store/sprints_test.go | `[x]` | done 2026-12-25 |
| H20.28 | B: pins 19→20, group P1 | `[x]` | done 2026-12-25 |
| H20.29 | B: pins 19→20, group P2 | `[x]` | done 2026-12-25 |
| H20.30 | A: store/issues.go, store/issue_bulk.go, store/issue_sprint_test.go | `[x]` | done 2026-12-25 |
| H20.31 | B: api_sprints.go, api_sprints_test.go, api_projects.go, api.go, plugin.go | `[x]` | done 2026-12-25 |
| H20.32 | B: sprint_tick.go, sprint_tick_test.go, plugin.go | `[x]` | done 2026-12-25 |
| H20.33 | B: api_issues.go, api_issue_bulk.go, api_issues_sprint_test.go | `[x]` | done 2026-12-25 |
| H20.34 | C: types.ts, client.ts, store.ts, store_sprints.test.ts, store_edge.test.ts | `[x]` | done 2026-12-25 |
| H20.35 | C: sprints.ts, filters.ts, components/filter_bar.tsx, sprints.test.ts, components/filter_sprint.test.tsx | `[x]` | done 2026-12-25 |
| H20.36 | A: components/sprint_dialog.tsx, components/sprint_dialog.test.tsx | `[x]` | done 2026-12-25 |
| H20.37 | C: components/tracker_main.tsx, components/issue_aside.tsx, components/bulk_bar.tsx, components/issue_table.tsx, components/tracker_sprints.test.tsx | `[x]` | done 2026-12-25 |
| H20.38 | B: docs/codebase-map/workbench.md | `[x]` | done 2026-12-25 |
| H20.T7 | test writer: store/sprints_edge_test.go, store/issue_sprint_edge_test.go | `[x]` | done 2026-12-25; 33 tests, planted mistakes 57/58 caught (1 equivalent), 1 real bug found and fixed |
| H20.T8 | test writer: api_sprints_edge_test.go, sprint_tick_edge_test.go | `[x]` | done 2026-12-25; 18 tests, planted mistakes 43/43 caught |
| H20.T9 | test writer: sprints_edge.test.ts, store_sprints_edge.test.ts, components/sprint_dialog_edge.test.tsx, components/tracker_sprints_edge.test.tsx | `[x]` | done 2026-12-25; 165 tests, planted mistakes 46/46 caught, 1 real bug found and fixed |
| H20.G3 | runner (Haiku): as G1, PR 3 lines | `[x]` | done 2026-12-25 |
| H20.R3 | orchestrator: push, PR 3, CI, manual test in §10, merge on the user's word | `[.]` | draft PR #24, CI running again with the Cuba test dates fixed; preview has all 3 parts, user's test (plan section 10) open; merge after #22 and #23 |
| H20.V100 | 1 agent: rows in §8 | `[x]` | 22 new rows, 200/200 hold, planted mistakes 75/75 caught, done 2026-12-25 |

### H19 Surveys + screen recorder (plan: docs/plans/phase-3-h19-surveys-recorder.md)

| ID | Task | Status | Note |
| --- | --- | --- | --- |
| H19.1 | Migration 000017 + store/surveys.go | `[x]` | done 2026-12-24 |
| H19.2 | store/survey_answers.go | `[x]` | done 2026-12-24 |
| H19.3 | Migration pins 16→17 (first 5 files) | `[x]` | done 2026-12-24 |
| H19.4 | Migration pins 16→17 (other 5 files) | `[x]` | done 2026-12-24 |
| H19.5 | api_surveys.go: 7 routes, wiring | `[x]` | done 2026-12-24 |
| H19.6 | types, client (10 calls) | `[x]` | done 2026-12-24 |
| H19.7 | survey_form.tsx | `[x]` | done 2026-12-24 |
| H19.8 | survey_answer.tsx, survey_results.tsx | `[x]` | done 2026-12-24 |
| H19.9 | surveys_main.tsx, survey_share.tsx | `[x]` | done 2026-12-24 |
| H19.10 | Product 13: index.tsx + count pins | `[x]` | done 2026-12-24 |
| H19.11 | More count pins | `[x]` | done 2026-12-24 |
| H19.12 | Last count pins + codebase map | `[x]` | done 2026-12-24 |
| H19.16 | Inbox kind `survey` (server) | `[x]` | done 2026-12-24 |
| H19.17 | Inbox kind `survey` (web) | `[x]` | done 2026-12-24 |
| H19.18 | Team notice (survey_notify.go) | `[x]` | done 2026-12-24 |
| H19.T1 | Edge tests: store | `[x]` | done 2026-12-24 |
| H19.T2 | Edge tests: API, notices | `[x]` | done 2026-12-24 |
| H19.T3 | Edge tests: client, form, answer, results | `[x]` | done 2026-12-24 |
| H19.T4 | Edge tests: Surveys screen, inbox, index | `[x]` | 154 tests, planted bugs 49/49 caught, done 2026-12-25 |
| H19.R1 | Surveys: whole suites, PR 1, CI, merge | `[x]` | merged 2026-12-24 (PR #20), CI clean |
| H19.13 | recorder.ts | `[x]` | done 2026-12-25 |
| H19.14 | recorder_panel.tsx | `[x]` | done 2026-12-25 |
| H19.15 | Channel header button + codebase map | `[x]` | done 2026-12-25 |
| H19.T5 | Edge tests: recorder | `[x]` | 110 tests, planted bugs 53/53 caught, done 2026-12-25 |
| H19.R2 | Recorder: web suite, PR 2, CI, manual check | `[.]` | merged to master 2026-12-25 (PR #21), CI clean (known fails only), on the user's word before the recording check; a real recording has NOT been tried yet |
| H19.V100 | 100x H19 invariants | `[x]` | 178/178 hold, planted defects 104/104 caught, done 2026-12-25 |

## Phase 3b: Huly look-and-feel, design and icon systems, pigeon loader (user request 2026-12-15)

| ID | Task | Status | Note |
|---|---|---|---|
|  | Audit leftover Mattermost branding (loading, logos, pages) | `[x]` |  |
|  | Research Huly design tokens, components and icons (+ icon licence) | `[x]` |  |
|  | Plan (lean-planner) docs/plans/phase-3b-design-system.md | `[x]` |  |
|  | Independent plan review (Fable): approve with changes, applied in plan §16 | `[x]` |  |
|  | User decisions D1-D8 (text .8, IBM Plex, Huly colours, ring <24px, © Sticky Pigeon, drop texture, add H15-H19, stroke 1.5) | `[x]` |  |

### 3b.1 Branding + pigeon loader

| ID | Task | Status | Note |
|---|---|---|---|
| 3b.1.1 | noscript text | `[x]` |  |
| 3b.1.2a | footer source (en.json + desktop page) | `[x]` |  |
| 3b.1.2b | footer locales via rebrand_text.py | `[x]` |  |
| 3b.1.3 | pigeon design (Fable) | `[x]` |  |
| 3b.1.4 | PigeonLoader component | `[x]` |  |
| 3b.1.5 | first-load screen | `[x]` |  |
| 3b.1.6 | LoadingScreen / LoadingSpinner | `[x]` |  |
| 3b.1.7 | apng removal | `[x]` |  |
| 3b.1.8a | host export PigeonLoader | `[x]` |  |
| 3b.1.8b | workbench loading | `[x]` |  |
| 3b.1.9 | onboarding media + notification/PWA icon check | `[x]` |  |
| 3b.1.9f | TourTip step-dot key fix | `[x]` |  |

### 3b.2 Tokens + font

| ID | Task | Status | Note |
|---|---|---|---|
| 3b.2.1 | token source + generator | `[x]` |  |
| 3b.2.2 | data-sp-theme in applyThemeStyles | `[x]` |  |
| 3b.2.3 | theme values (ADR-044) | `[x]` | (dark mention badge 3.21:1 open for user) |
| 3b.2.5 | compass-ui bridge | `[x]` |  |
| 3b.2.6 | design-system doc | `[x]` |  |
| 3b.2.7 | IBM Plex fonts | `[x]` |  |
| 3b.2.8 | font literal sweep | `[x]` |  |

### 3b.3 Icons

| ID | Task | Status | Note |
|---|---|---|---|
| 3b.3.0 | recon (plan §17) | `[x]` |  |
| 3b.3.1 | map A-L | `[x]` |  |
| 3b.3.2 | map M-Z | `[x]` |  |
| 3b.3.3 | generator | `[x]` |  |
| 3b.3.4 | wire-in | `[x]` |  |
| 3b.3.5 | compass codepoint fixes | `[x]` |  |
| 3b.3.6 | visual review (include: favourite star filled vs outline, plugin screens) | `[x]` | superseded: VISUAL-AUDIT → VF-AUDIT → VF-REAUDIT; star checked in 3b8 V1 shots; plugin screens = ADR-046 exception |
| 3b.3.7 | fill to color (groups a-n + TSX; list G:/saas-run/logs/fill-groups.txt) | `[x]` |  |
| 3b.3.7f | pre-existing unresolved v() in custom_status.scss:177 (color: v(button-bg) dropped by browsers; fix to var(--button-bg)) | `[x]` |  |
| 3b.3.8 | Font Awesome masks | `[x]` |  |
|  | check_icu.test.js "cannot read: EACCES" fails on Windows only (chmod ignored); pre-existing, not Phase 3b | `[ ]` |  |
|  | CI-RED fix: Web App CI red since the icon commits (check-lint: generated sp_icons components; check-types: 8 new test files). No new commits of features until green | `[x]` |  |

### 3b.4 Restyle (plan docs/plans/phase-3b-restyle.md, ADR-053..056) `[x]`

| ID | Task | Status | Note |
|---|---|---|---|
| 3b.4.0 | SCSS test helper | `[x]` |  |
| 3b.4.1 | token additions (overlay, button states, focus per theme, aliases, tooltip text/chip) | `[x]` |  |
| 3b.4.2 | app bar 68px | `[x]` | Haiku green: 992 tests, stylelint/eslint/tsc clean |
| 3b.4.3 | team sidebar + global header | `[x]` |  |
| 3b.4.4 | left sidebar | `[x]` |  |
| 3b.4.5 | shell surfaces + cards | `[x]` | Haiku green: 304 tests, stylelint/eslint/tsc clean |
| 3b.4.6 | channel header | `[x]` |  |
| 3b.4.7 | channel intro + mobile navbar | `[x]` |  |
| 3b.4.8 | post rows | `[x]` |  |
| 3b.4.9 | post chrome, hover menu, reactions, composer container (+ from 3b.4.8: post--highlight --sp-selected, pinned/flagged tint, post-code --sp-code-bg radius 4; check .post-row__padding matches 8/20; .post-row__padding.bottom 1em should add to the 8px row bottom) | `[x]` |  |
| 3b.4.9b | date separator + new-messages line (components/widgets/separator/separator.scss, notification-separator.scss): 12/500 secondary, --sp-divider line, --new-message-separator | `[x]` | Haiku green: 387 tests, stylelint/eslint/tsc clean |
| 3b.4.10 | RHS + thread viewer (+ _post-right.scss:135 compact comment time: drop opacity .73, colour is already tertiary) | `[x]` |  |
| 3b.4.11 | threads list (+ global threads header: thread_pane.scss, thread_list.scss, widgets/header/header.scss still 56px literals, border-default, center-channel-bg; thread_viewer.scss:16 --center-channel-color-32) | `[x]` | Haiku green: 256 tests, stylelint/eslint/tsc clean |
| 3b.4.12 | composer box (box lives on .AdvancedTextEditor__body; .textarea-wrapper stays unboxed) | `[x]` |  |
| 3b.4.13 | composer extras | `[x]` | Haiku green: 822 tests, stylelint/eslint/tsc clean |
| 3b.4.14 | menus + autocomplete | `[x]` |  |
| 3b.4.14b | menu group header (menu_header.scss: 12/600 tertiary) + group divider (menu_group.scss: --sp-divider) + dangerous hover excludes .disabled | `[x]` |  |
| 3b.4.15 | popovers + tooltips | `[x]` |  |
| 3b.4.16 | base modals | `[x]` |  |
| 3b.4.17 | settings + confirm modals | `[x]` | Haiku green: 505 tests, stylelint/eslint/tsc clean |
| 3b.4.18 | buttons | `[x]` |  |
| 3b.4.19 | inputs + forms | `[x]` | Haiku green: 450 tests, stylelint/eslint/tsc clean |
| 3b.4.20 | console variables (follow theme)  (next: also fixes white hover/active text and filter shadow left on --sys-*) | `[x]` | Haiku green: 436 tests, stylelint/eslint/tsc clean |
| 3b.4.21 | console sidebar | `[x]` | Haiku green: 777 tests, stylelint/eslint/tsc clean |
| 3b.4.22 | console body | `[x]` | Haiku green: 632 tests, stylelint/eslint/tsc clean |
| 3b.4.23 | unthemed pages follow OS scheme | `[x]` |  |
| 3b.4.24 | login, signup, MFA  (+ inputs on pages without .app__body still Bootstrap-styled: login, signup, error) | `[x]` | Haiku green: 168 tests, stylelint/eslint/tsc clean |
| 3b.4.25 | auth chrome + error page | `[x]` | Haiku green: 94 tests, stylelint/eslint/tsc clean |
| 3b.4.26 | emoji picker | `[x]` | Haiku green: 482 tests, stylelint/eslint/tsc clean |
| 3b.4.27 | search + files (+ global header search box: 32, radius 4, 14px) | `[x]` | Haiku green: 918 tests, stylelint/eslint/tsc clean |
| 3b.4.28 | toasts | `[x]` | Haiku green: 470 tests (toast_wrapper IST baseline ignored), stylelint/eslint/tsc clean |
| 3b.4.29 | banners | `[x]` | Haiku green: 797 tests, stylelint/eslint/tsc clean |
| 3b.4.29b | CI fix: move --sp-positive-solid / --sp-on-warning into sp_tokens.ts generator (Web App CI red since 8dc37b57) + ADR-061 secondary text 0.6 -> 0.72 | `[x]` | Haiku green: 3581 tests, generator check/stylelint/eslint/tsc clean |
| 3b.4.30 | loader colours | `[x]` | Haiku green: 502 tests, stylelint/eslint/tsc clean |
| 3b.4.31-34 | email templates, 4 groups | `[x]` |  |
| 3b.4.35 | channel switcher + browse channels | `[x]` | Haiku green: 444 tests, stylelint/eslint/tsc clean |
| 3b.4.36 | profile popover + channel members RHS | `[x]` | Haiku green: 204 tests, stylelint/eslint/tsc clean |
| 3b.4.37 | user settings modal + marketplace + drafts  (+ drafts header: drafts_and_schedule_posts.scss:16 border-default beats .Header divider; 56px literals at :13,27,31) | `[x]` | Haiku green: 1226 tests, stylelint/eslint/tsc clean |
| 3b.4.V1-V7 | , VE, VF visual audits (blocked on disk except VE) (V3 notes: billing bottom tooltip arrow outline tie _tooltip.scss:36 vs billing_subscriptions.scss:50; V2: code blocks mostly show the .hljs theme bg, --sp-code-bg only in 5px bands; V3: open dropdown-toggle primary uses Bootstrap #286090) | `[x]` | Fable review done: V4/V5/V7 fail, others pass-with-fixes (docs/phases/3b/VISUAL-AUDIT.md); 3b.6 fix wave being planned; P0 3b.V1.1 shell grid in dev — closed by 3b.9.C (superseded by 3b.8.R / VF-REAUDIT) |
| 3b.V1.1 | P0 shell grid: ProductRail main row minmax(0, 1fr) (header band ~420px) | `[x]` | Haiku green: 3972 jest (src/sass, 54 suites), stylelint/eslint clean |

### 3b.5 Workbench alignment `[x]`

| ID | Task | Status | Note |
|---|---|---|---|
| 3b.5.1 | label palette tokens (24, captured from Huly) | `[x]` | Haiku green: 3863 tests, generator/stylelint/eslint/tsc clean |
| 3b.5.2 | style_tokens.ts | `[x]` | Haiku green: channels 3511 + workbench 3110 tests, generator/stylelint/eslint/tsc clean (first workbench run: 5 load timeouts, green with -w 2) |
| 3b.5.3 | calendar inline styles | `[x]` | Haiku green: 577, tsc/eslint clean, grep only DEFAULT_COLOR x2 (3b.5.8) |
| 3b.5.4 | docs inline styles | `[x]` | Haiku green: 489 tests, tsc/eslint/grep clean |
| 3b.5.5 | misc inline styles | `[x]` | Haiku green: 272, tsc/eslint/grep clean |
| 3b.5.6 | tracker list rows | `[x]` | Haiku green: 235, tsc/eslint/grep clean |
| 3b.5.7 | tracker board + aside | `[x]` | Haiku green: 141/141 focused (8 suites), 3203/3203 full workbench, tsc/eslint/grep clean |
| 3b.5.8 | tracker labels on palette | `[x]` | Haiku green: 481/481 targeted (14 suites), 3464/3464 full workbench (108 suites), tsc/eslint clean, grep only #a1a1a1 fallback |

### 3b.6 Roadmap: add H15-H19 to phase-3-huly.md `[x]`
### 3b.7 Visual-audit fix wave (plan docs/plans/phase-3b7-visual-fixes.md, audit docs/phases/3b/VISUAL-AUDIT.md, ADR-067..072) `[x]`

| ID | Task | Status | Note |
|---|---|---|---|
| 3b.7.6 | Tokens --sp-color-scheme, --sp-danger-text, placeholder 0.67 (ADR-068/072) | `[x]` | Haiku green: 4050; dark danger 5.6 accepted; 3 contrast todos (placeholder on app-bg 4.28, popover-title danger 4.18) |
| 3b.7.1 | Input widget transparent surface (auth/console) | `[x]` | Haiku green: 487 |
| 3b.7.2 | Console fields themed, 32px | `[x]` | Haiku green: 460; fix rounds 3 (data grid leftovers, lint) |
| 3b.7.11 | Icon ::before flex-shrink 0 | `[x]` | Haiku green: 487; 8.8px→18px measured on preview |
| 3b.7.7 | Workbench shared controls (issue aside, filter bar) | `[x]` | Haiku green: 3497; Milestone/Component selects in 3b.7.8 |
| 3b.7.3 | Auth text colours | `[x]` | Haiku green: 9 |
| 3b.7.19 | Console section headers 0.72 | `[x]` | Haiku green: 584; revoke colour moved to 3b.7.15; pre-existing undefined --sys-color-sidebar-text-rgb noted |
| 3b.7.9 | Theme link/separator colours (ADR-067) | `[x]` | Haiku green: 30 |
| 3b.7.10 | Legacy vars + base anchors | `[x]` | Haiku green: 4829 tests / 72 suites; .color--link/$primary-color left for 3b.7.29 |
| 3b.7.4 | Reset page dark + copyright | `[x]` | Haiku green: 5019; dark panel==app-bg and .signup-team-dir:hover left as todos |
| 3b.7.5 | Auth header logo + edition badge | `[x]` | Haiku green: 9 |
| 3b.7.14 | Remove edition menu item/badge | `[x]` | Haiku green: 3755; i18n-extract:check red on master pre-existing (formatjs exif2css.d.ts), locale catalogs keep 4 orphan ids |
| 3b.7.15 | Console upsell + user links | `[x]` | Haiku green: 8211 |
| 3b.7.16 | Marketplace banner | `[x]` | Haiku green: 347; locale catalogs keep orphan ids |
| 3b.7.12 | Knock-out icons | `[x]` | Haiku green: 306; latent non-zero viewBox origin todo |
| 3b.7.8 | Workbench dialogs | `[x]` | Haiku green: 3550/3550 workbench jest, eslint 0 err, tsc clean |
| 3b.7.28 | Sweep Metropolis → IBM Plex (ADR-071) | `[x]` | Haiku green: sass 76 suites/5121 tests; components 55 suites/614 tests; server template synthesised 600 (todo) |
| 3b.7.23 | Buttons 32px | `[x]` | Haiku green: 3716 passed (50 suites restyle+login+signup), generic_modal 14 passed, stylelint and eslint clean |
| 3b.7.30 | Floating-label notch | `[x]` | no CSS cause found (input.scss, input.tsx, login.scss checked; headless render opens notch); re-check on live login at 3b.7.R; regression test input_notch.test.ts uncommitted — closed by 3b.9.C (superseded by 3b.8.R / VF-REAUDIT) |
| 3b.7.17 | Footer copyright + community copy | `[x]` | Haiku green: 347; locale catalogs keep orphan ids |
| 3b.7.18 | Error page copy | `[x]` | Haiku green: 347; locale catalogs keep orphan ids |
| 3b.7.13 | Icon map guard + Documents icon | `[x]` | Haiku green: 3550/3550 workbench jest + 640/640 channels jest, eslint 0 err both sides |
| 3b.7.20 | Sidebar text contrast | `[x]` | Haiku green: 21 |
| 3b.7.21 | Labels to secondary | `[x]` | Haiku green: 21 |
| 3b.7.22 | Menu rows 32px + danger text | `[x]` | Haiku green: 8211 |
| 3b.7.24 | Workbench navigator width | `[x]` | Haiku green: 3550/3550 workbench jest, eslint 0 err, tsc clean |
| 3b.7.25 | Workbench accent + ID text | `[x]` | Haiku green: 3629 |
| 3b.7.26 | Calendar default colour | `[x]` | Haiku green: 26 |
| 3b.7.29 | Sweep primary-as-text → --sp-link (ADR-067/071) | `[x]` | Haiku green: 5572; todos alert_banner:76 hex, _modal:1132 invalid colour, 7 TSX hits |
| 3b.7.27 | Workbench page titles | `[x]` | Haiku green: 3629 |
| 3b.7.31 | Docs tree icons | `[x]` | Haiku green: 3629 |
| 3b.7.T | Trace: green dot, drafts badge, code block, browse footer, dropdown clip, tooltip #000, shield icon, 8px gap, 403 URLs, calendar time | `[x]` | explorer trace delivered (plan "Traced follow-ups"); Haiku closes it with 3b.7.R — closed by 3b.9.C (superseded by 3b.8.R / VF-REAUDIT) |
| 3b.7.32 | Tour pulsating dot on tokens | `[x]` | Haiku green: 34; dot offset over "+" checked at recapture |
| 3b.7.33 | Drafts badge selector | `[x]` | Haiku green: 21 |
| 3b.7.34 | Code block single surface + Windows webpack regex | `[x]` | Haiku green: 30 |
| 3b.7.35 | Browse channels footer + dividers | `[x]` | Haiku green: 21 |
| 3b.7.36 | Category selector clip | `[x]` | Haiku green: 34 |
| 3b.7.37 | Rebuild platform dists before recapture (stale #000 tooltip) | `[x]` | rebuilt at 31499906 (platform dists, dev webpack, workbench plugin); smoke OK; awaiting Haiku mark — closed by 3b.9.C (superseded by 3b.8.R / VF-REAUDIT) |
| 3b.7.38 | Calendar 24h formatters | `[x]` | Haiku green: 3629; doc_aside 12h times out of scope (todo) |
| 3b.7.R | Recapture: members RHS, search-files-query, VE samples; re-audit | `[x]` | recaptured 137 shots to screens/3b7 (fix:false); VF audit docs/phases/3b/VF-AUDIT.md: not done, 2 P0 + 7 P1 -> 3b.8 — closed by 3b.9.C (superseded by 3b.8.R / VF-REAUDIT) |
### 3b.8 VF fix wave (plan docs/plans/phase-3b8-vf-fixes.md, audit docs/phases/3b/VF-AUDIT.md) `[x]` (3b.8.17, 3b.8.19 deferred: ADR-080/081)

| ID | Task | Status | Note |
|---|---|---|---|
| 3b.8.1 | Columns/Duration boxes not white (V4-1, P0) | `[x]` | Haiku green: 5607 |
| 3b.8.2 | Team Membership list on tokens (V4-2, P0) | `[x]` | Haiku green: 5607; todo: TeamRow link/.warning/.btn-tertiary rules not in live markup; admin_panel.scss:52 alpha-color unimported (pre-existing) |
| 3b.8.3 | Sweep: rgb-form primary text → --sp-link + guard (N1) | `[x]` | Haiku green: 6460; todo: add_to_channels.scss:38 alpha 0.88, jobs/table.scss --button-fg, icon color= props |
| 3b.8.4 | Accent text: Following, Manage, Messages tab (N1) | `[x]` | Haiku green: 5762; todo: light .is-active:hover:active 4.28:1 (pre-existing leveled-bg 0.24) |
| 3b.8.5 | Sweep: TSX primary text + TSX guard | `[x]` | Haiku green: 6460 |
| 3b.8.6 | Danger text: compass destructive + Tag (N4) | `[x]` | Haiku green: 6189; 2 fix rounds (dim states, inverted, disabled); system_users.scss override kept (asserted by existing test) |
| 3b.8.7 | Input widget error text + focus label (N4, N7) | `[x]` | Haiku green: 5986 (1 fail attributed to in-flight 3b.8.6 _buttons.scss line count; HEAD=477); todo: policy forms focus beats error, member_profile_inputs.scss:48 --error-text 3.6:1 dark |
| 3b.8.8 | Workbench danger token (N4) | `[x]` | Haiku green: 3621 (month_grid excluded: in-flight 3b.8.15); custom themes delegate to --error-text (by design) |
| 3b.8.9 | Licence page: drop the upsell (N3) | `[x]` | Haiku green: 306 jest; tsc clean on re-run (first run hit a stash race); todo: renewLicenseCard unguarded by enterpriseReady (license_settings.tsx:276, unreachable on TE) |
| 3b.8.10 | No route for unlicensed discovery pages (V4-6) | `[x]` | Haiku green: 1184; todo: all-blocked definition loops the Redirect (pre-existing), shouldDisplay throw unguarded at admin_console.tsx:161 |
| 3b.8.11 | Remove locked Manage User Settings (V4-6) | `[x]` | Haiku green: 1184 |
| 3b.8.12 | Error page follows theme logged out (N2) | `[x]` | Haiku green: 254 |
| 3b.8.13 | Marketplace description contrast (V3-6) | `[x]` | Haiku green: 968; todo: .item_error tint loses to row bg (pre-existing) |
| 3b.8.14 | Docs title and breadcrumbs (V7-8/9) | `[x]` | Haiku green: 3746; todo: doc_editor status/muted opacity 0.7 |
| 3b.8.15 | Other-month dates (V7-9) | `[x]` | Haiku green: 3746 |
| 3b.8.16 | 32px controls: console + settings footer (V4-8) | `[x]` | Haiku green: 6220 + tsc clean; 1 fix round (link buttons excluded, dead indicator rule removed) |
| 3b.8.17 | VE rendered email capture (Inbucket; defer if Docker fails) | `[ ]` | deferred: Docker daemon I/O error (os error 5) on `docker image ls`; nothing changed; re-run after a Docker Desktop restart |
| 3b.8.18 | "Find channel" light contrast 3.87 → ~4.8 (V1-5, ADR-072) | `[x]` | Haiku green: 6222 (src/sass 84 suites) + eslint + stylelint + tsc clean |
| 3b.8.19 | Sidebar filter button 0.64 → 0.72 and fix the `.SidebarFilters_filterButtontton` selector typo (ADR-081) | `[ ]` | P2 follow-up, deferred |
| 3b.8.20 | Web App CI red: 2 stale accent pins outside src/sass (product_rail_huly, change_css_fill_edge) | `[x]` | Haiku green: 181 (product_rail + change_css_fill_edge) + eslint + tsc; Web App CI green on 5525a998 (all 13 jobs) |
| 3b.8.R | Rebuild, recapture screens/3b8, probe, Opus re-audit | `[x]` | Haiku accepted: screens/3b8 (162 + recaptures), VF-REAUDIT.md 0 P0/P1 NOT FIXED; ADR-079/080/081; V1-5 by jsdom tests |

### 3b.9 Phase-end blockers (verifier 2026-12-17: R1 PARTIAL, R2 PARTIAL; R3-R6 PASS) `[x]`
| ID | Task | Status | Note |
|---|---|---|---|
| 3b.9.1 | B1 health report: name, logo, Plex fonts, accent (`server/platform/shared/healthcheck/report/report.html.tmpl` + goldens) | `[x]` | Haiku green: go report pkg + 483 targeted + 6222 src/sass + eslint + stylelint + tsc |
| 3b.9.2 | B2a five admin-console list spinners `fa-spinner fa-2x` → `LoadingSpinner size=32` (pigeon) | `[x]` | Haiku green: go report pkg + 483 targeted + 6222 src/sass + eslint + stylelint + tsc |
| 3b.9.3 | B2b recap 48px ring → pigeon; B3 `:mattermost:` emoji → pigeon; two `|| 'Mattermost'` fallbacks | `[x]` | Haiku green: go report pkg + 483 targeted + 6222 src/sass + eslint + stylelint + tsc |
| 3b.9.4 | ADR: un-ADR'd P2 rows (V5-7, V7-7, 12h/24h mix, console teams search box dark) | `[x]` | ADR-082 |
| 3b.9.C | Close process rows (3b.3.6, 3b.4.V1-V7, 3b.7.30, 3b.7.T, 3b.7.37, 3b.7.R) | `[x]` | process rows closed as superseded by 3b.8.R / VF-REAUDIT |
| 3b.V100 | Phase-end 100x verification (user 2026-12-17): install pinned 100x, build invariants for R1–R6, fix findings | `[x]` | Haiku green: 6/6 100x invariants hold (R1–R5; 17 planted bugs caught); no product defects; R6 visual covered by VF-REAUDIT |

## Phase 4: Independence + GitHub organization (user request 2026-12-16; plan: docs/plans/phase-4-independence.md)

| ID | Task | Status | Note |
|---|---|---|---|
|  | Plan: inventory of runtime service deps, build deps, fork set, repo layout, org migration, verification (lean-planner) | `[.]` | Stage 1 final plan docs/plans/phase-4-stage1.md (2026-12-17); Haiku marks with P4.1.R |
|  | REMINDER for user: mobile push notifications (own push proxy, Firebase/APNs) deferred from v1 at user request; raise again when mobile ML1 lands or before v1 release | `[ ]` |  |
|  | User step: create GitHub org (done: github.com/stickypigeon, user is admin) | `[x]` |  |
|  |  | Server CI on GitHub: exec bits restored (a835d554); now blocked at setup-buildenv (needs upstream DOCKERHUB secrets to pull mattermost build images). Fix = P4.4.2 / E3 (own build image) | `[ ]` | Server CI red on every commit since repo start; Web App CI is the live gate |
| Move repos into the org: ONLY after the app is completely built, working and verified, with the user's explicit go-ahead | `[ ]` |  |

### 4.1 Stage 1: cut runtime service dependencies (plan docs/plans/phase-4-stage1.md) `[x]`
| ID | Task | Status | Note |
|---|---|---|---|
| P4.1.15 | Delete docs-cd workflow (Mattermost AWS) | `[x]` | green: Haiku run + fork-verify ci/p4-1-wave1 (Fork verify, Workbench verify) + master Web App CI and Docs CI on 67fd486e |
| P4.1.2 | No prepackaged plugin downloads (Makefile, release.mk, gpg key) | `[x]` | green: Haiku run + fork-verify ci/p4-1-wave1 (Fork verify, Workbench verify) + master Web App CI and Docs CI on 67fd486e |
| P4.1.4 | Giphy admin key only, picker off by default | `[x]` | green: Haiku run + fork-verify ci/p4-1-wave1 (Fork verify, Workbench verify) + master Web App CI and Docs CI on 67fd486e; e2e key literals → P4.4.7 |
| P4.1.3 | Webapp push settings: Off and Custom only | `[x]` | green: Haiku run + fork-verify ci/p4-1-wave1 (Fork verify, Workbench verify) + master Web App CI and Docs CI on 67fd486e |
| P4.1.7 | Inline mmctl compliance-export constants | `[x]` | green: Haiku vet x3, 2 plain + 54 unit-suite tests (Windows-only download cleanup fail is pre-existing), go list no enterprise, build ok; CI with wave 2 push |
| P4.1.10 | Delete server/enterprise; no sourceavailable default | `[x]` | green: Haiku 7/7 (check_no_enterprise.sh, plugins check, build, vet, mmctl guards) + fork-verify ci/p4-1-wave2 on 32342985 |
| P4.1.6 | Remove cloud preview chain | `[x]` | green: Haiku 114 suites/1611 tests + src/sass 6222 + eslint 0 err + tsc 0 + i18n extract diff empty; CI with wave 2 push |
| P4.1.13a | AGPL §13 source link in About | `[x]` | green: Haiku jest 3 suites + eslint 0 err + tsc 0 + i18n diff empty; CI with wave 2 push |
| P4.1.1c | Delete dead dev scripts (local-test-env, diff-config) | `[x]` | green: Haiku 5/5 (files gone, make -n help, no callers, enterprise + plugins checks OK); file deletion, no unit tests |
| P4.1.14a | Artifact names sticky-pigeon (mmctl kept) | `[x]` | green: Haiku check_package_names.sh 16 ok (7 planted bugs caught) + plugins + enterprise checks; Dockerfile consumers → P4.1.1a |
| P4.1.5 | Release + loadtest URLs to stickypigeon | `[x]` | green: Haiku releases tests 5/5 (3 new guards, planted bugs caught) + vet + build + grep clean; loadtest package tests need DB → CI |
| P4.1.14b | CLI help Sticky Pigeon + regenerated mmctl docs | `[x]` | green: Haiku 5 branding tests + vet x4 + build + --help + docs diff description-only; subpath no_client_dir = local server/client symlink, not this diff |
| P4.1.1b | start_dependencies: busybox nc waiter | `[x]` | fork-verify 50227504384 green (busybox waiter) |
| P4.1.1a | Docker image from our dist (public Chainguard) | `[x]` | green: Haiku check_dockerfile.sh strict 39 ok (21 plants caught) + fix 1 passwd home + enterprise/plugins checks; no docker build (Docker broken locally); e2e image paths → P4.4.7 |
| P4.1.13b | Ship LICENSE.txt not MIT-COMPILED | `[x]` | green: Haiku check_package_names (team + enterprise branch licence copies) + jest license_settings 150 + eslint 0 err + tsc; open Q for user: LICENSE.txt:7 + NOTICE.txt still cite MIT-COMPILED |
| P4.1.9 | Mobile config links | `[x]` | green: Haiku config values + Sentry/Rudder empty + no mattermost URLs + 3-line diff (mobile repo, uncommitted until Stage 1 push) |
| P4.1.8a | Desktop update feed + release links | `[x]` | green: Haiku updater/buildConfig/UpdateAvailable/preload tests + full suite + tsc + build-config + eslint 0 err; fix 1 (Windows non-store → manual download) tested (desktop repo, uncommitted until Stage 1 push) |
| P4.1.8b | Desktop diagnostics: no community.mattermost.com ping | `[x]` | green: Haiku jest diagnostics 7 suites/57 (20 new, planted bugs caught) + tsc + eslint 0 err + grep clean (desktop repo, uncommitted until Stage 1 push) |
| P4.1.14c | Desktop publisher / signing / author | `[x]` | green: Haiku packagingConfig tests (planted bugs caught) + check-build-config + tsc + eslint; appId/productName/upgradeCode left for P4.4.5 (desktop repo, uncommitted) |
| P4.1.R | fork-verify ci/p4-stage1 + Web App CI + Docs CI | `[x]` | fork-verify 50232593540 green; master 9cf73f8c Web App/Docs/API/Tools CI green; Server CI DOCKERHUB = P4.4.2 |
| P4.1.V100 | Stage 1 100x invariants | `[x]` | 100x 10/10 hold; r1-text-denylist red is hand-typed (pre-existing, deferred) |
| P4.1.13c | LICENSE.txt + NOTICE.txt point at LICENSE.txt/NOTICE.txt, not MIT-COMPILED (user decision 2026-12-18) | `[x]` | green: Haiku grep + check_package_names.sh 20 ok (3 plants caught: MIT-COMPILED back, bad target, stale .md) |

### 4.3 Stage 3: Go module path rename (plan docs/plans/phase-4-stage3.md) `[x]`
| ID | Task | Status | Note |
|---|---|---|---|
| P4.3.0 | Probe GOWORK=off at baseline | `[x]` | GOWORK=off resolves at baseline (rc=0, public v0.6.1 from proxy); go.work present, 158 pkgs; no replace added (Q1 default) |
| P4.3.1 | branding/rename_module.py + unittest | `[x]` | green: Haiku 48 unittests (8 core + 40 edge; 6 plants caught); real-repo --check 1203 pending |
| P4.3.2 | Scripted rename (~1,206 files + govet testdata move) + gofmt, one commit | `[x]` | green: Haiku build + mmctl split + store-layers (rename-only) + healthcheck/rules/templates + make vet; fix round 1 = stale linkSweep allowlist + slices.Sort (pre-existing); CRLF goldens + govet configtelemetry = Windows env, CI covers |
| P4.3.4 | verify/s1_no_enterprise.check.mjs regex to new path | `[x]` | green: s1-no-enterprise PASS on new path; planted import caught |
| P4.3.3 | server/AGENTS.md + codebase map name the new path | `[x]` | green: docs name new path; ADR-095/096/097 |
| P4.3.R | Local checks + fork-verify ci/p4-stage3 + master Tools CI | `[x]` | fork-verify 50287477301 green (branch + baseline); master 70eff280 Tools/Web App/API/Docs CI green; Server CI DOCKERHUB = P4.4.2 |
| P4.3.V100 | 100x invariant s3-module-path | `[x]` | 100x 11/11 hold (new s3-module-path; mutation caught; found + fixed stale store.go comment URL) |

### 4.4 Stage 4: Server CI on our own repo, no Mattermost secrets (plan docs/plans/phase-4-stage4.md) `[x]`
| ID | Task | Status | Note |
|---|---|---|---|
| P4.4.2a | Build-env actions build our image in the run (no registry, no FIPS); drop build-server-image.yml | `[x]` | green: Server CI 50311104758 + fork-verify 50311106980 |
| P4.4.2f | check_dockerfile / check_package_names stop reading server-ci-artifacts.yml | `[x]` | green: Server CI 50311104758 + fork-verify 50311106980 |
| P4.4.2b | server-ci.yml: no secrets, FIPS, artifacts, sentry; runs check_server_ci.sh | `[x]` | green: Server CI 50311104758 + fork-verify 50311106980 |
| P4.4.3 | dependabot (actions, gomod, npm) + CODEOWNERS `* @vjk7989` | `[x]` | green: Server CI 50311104758 + fork-verify 50311106980 |
| P4.4.2c | Test, mmctl and report templates: no secrets, login, Codecov, Zephyr, webhooks, 8-core runner | `[x]` | green: Server CI 50311104758 + fork-verify 50311106980 |
| P4.4.7a | E2E configs: empty Giphy key | `[x]` | green: Server CI 50311104758 + fork-verify 50311106980 |
| P4.4.2d | Weekly + i18n workflows: no FIPS, DOCKERHUB, id-token | `[x]` | green: Server CI 50311104758 + fork-verify 50311106980 |
| P4.4.2e | Guard server/build/check_server_ci.sh | `[x]` | green: Server CI 50311104758 + fork-verify 50311106980; harness check_server_ci_test.sh 51/51 (3 guard gaps fixed) |
| P4.4.R | ci/p4-stage4: Server CI + fork-verify green | `[x]` | Server CI 50311104758 fully green (102 pkgs, ~20k tests, 4 shards + mmctl + lint + vet-api + generated + build); fork-verify 50311106980 green; fix round 1 = enterprise leftovers, go.mod tidy, lint, ci-complete, mmctl tests |

### 4.6 Stage 6 part 1: static independence check (plan docs/plans/phase-4-stage6.md) `[x]`
| ID | Task | Status | Note |
|---|---|---|---|
| P4.6.1a | branding/check_independence.py + core tests | `[x]` | green: Independence 50341242430, Web App CI 50341242288 (dist scan OK), Server CI 50341242535, fork-verify 50341237083 |
| P4.6.1b | independence.yml (static + guards) + Web App CI dist scan + tooling map | `[x]` | green: Independence 50341242430, Web App CI 50341242288 (dist scan OK), Server CI 50341242535, fork-verify 50341237083 |
| P4.6.1d | Delete Dockerfile.buildenv-fips; buildenv-tag.sh single Dockerfile | `[x]` | green: Independence 50341242430, Web App CI 50341242288 (dist scan OK), Server CI 50341242535, fork-verify 50341237083 |
| P4.6.1c | branding/independence_allowlist.tsv (19 src + 1 dist, each with reason) | `[x]` | green: Independence 50341242430, Web App CI 50341242288 (dist scan OK), Server CI 50341242535, fork-verify 50341237083 |
| P4.6.1R | Push ci/p4-stage6: Independence + Web App CI + Server CI green | `[x]` | all green on 3d4ce435; fix round 1 = backslash-root edge test Windows-only; docs-preview fails on missing upstream AWS creds (P4.4.1, not ours) |
| P4.6.V100 | 100x s6-independence-gate row; s3 check reads tracked files only; s1 rows re-synced | `[x]` | 12/12 hold (s6-independence-gate added; s3 tracked-only; s1 re-synced) |
| P4.6.x | Fix en.json push wording: 16514 points admins at push.mattermost.com; 16559/16564 call push-test.mattermost.com "the Sticky Pigeon test push proxy" (wrong fact) | `[ ]` | backlog |

