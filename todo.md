# todo

## Phase 0: setup
- Index codebase in code graph (project `G-saas-run-mattermost`) [x]
- Write codebase map `docs/codebase-map/` (README, server, webapp, tooling) [x]
- Write deterministic work rules in `CLAUDE.md` [x]
- Create todo / ADR / hand-off docs [x]
- Wipe git history, init fresh repo, single initial commit [x]
- Create public GitHub repo `vjk7989/Sticky-Pegion` and push `master` [x]

## Phase 1: surface rebrand to "Sticky Pigeon" (plan: docs/plans/phase-1-surface-rebrand.md)
- Record brand/theme/links/i18n decisions (ADR-004..008) [x]
- Copy logo source art into `branding/source/` [x]
- Install toolchain: Go 1.27.5, make 4.4.1, Node 24.11.1 + npm 11.6.2 (nvm path) [x]
- Containers: Podman 6.2.1 machine instead of Docker Desktop (Kiri distro present but stopped) [x]
- Plan Phase 1 tasks/sub-tasks (lean-planner) [x]
- Wave 0
  - T0 setup + baselines (go build -p=2 green 233s, tsc 0 errors, theme jest 98/98) [x]
    - T0.1 Fix Windows path bug in `platform/shared/build/parcel-namer-shared.ts` [x]
    - T0.2 Edge-case tests for the namer: 23 cases, mutation-checked [x]
    - T0.3 Run tests + full postinstall: green [x]
  - I0a Remove non-English-catalog rule from 5 AGENTS files [x]
  - A1 `branding/build_assets.py` + favicons/logos (35 tests green) [x]
- Wave 1
  - I1 `branding/rebrand_text.py` + locale/server catalogs + glossary (73 tests, 1 fix round, 0 new i18n errors) [x]
  - S1 Server phone-home defaults off, SiteName, `model.ProductLinkBase` (CI green vs master, 3 fix rounds) [x]
  - L0 `branding/rebrand_links.py` (257 selftests + 99 tests, 1 fix round) [x]
  - TH1 Theme core (2 Sticky Pigeon themes, legacy map) [x]
- Wave 2
  - I2 defaultMessage sweep + en.json extract (115 py + 664 jest tests, tsc 0, 1 fix round) [x]
  - LGO Go link sweep (20 files; CI branch job green) [x]
  - F1 Fonts DM Sans + Space Mono (31 tests, 1 fix round: template fonts) [x]
  - TH2a Theme consumers [x]
- Wave 3
  - WLIT Non-i18n brand literals (explorer map: KEEP UA detection, legacy theme types, plugin/legal names, dev log text) [x]
    - WLIT-1 about_build_modal(+cloud), enterprise/team/starter edition panels (127 tests) [x]
    - WLIT-2 SiteName fallbacks: switch_product_about, product_branding, admin_navbar_dropdown, signup, create_team (183 tests, 1 fix round: empty SiteName) [x]
    - WLIT-3 password_reset_send_link, password_reset_form, site_name_and_description, admin_definition_ldap_wizard, help/formatting (40 tests, 1 fix round) [x]
    - WLIT-4 browser_info.ts, report_a_problem.ts, header_footer_template.tsx (+ tests) (74 tests) [x]
  - S2 Go product-name strings (from S3: channels/app/email/service.go:226-251 getLicenseSkuName/getPrefixedLicenseSkuName/getConfigSiteName 'Mattermost' fallbacks + TrimPrefix; email_test.go:53-90) + mfa issuer (CI green, 1 fix round) [x]
  - A2 Logo React components [x]
    - A2-a widgets/icons/mattermost_logo.tsx → img of square mark (+6 scss rules svg→svg,img) (158 tests, 1 fix round: scss) [x]
    - A2-b logo_dark_blue_svg.tsx → img of wordmark (theme-aware on global header) + header_footer_route/header.tsx (141 tests, 1 fix round) [x]
    - A2-c linking_landing_page.tsx: logo.svg → png + ' Mattermost' app sentence + SiteName fallback (40 tests) [x]
  - TH2b Theme picker [x]
- Wave 4
  - LTS TS link sweep + `PRODUCT_LINK_BASE` + catalogs (86 files, 57 catalogs; 2 fix rounds) [x]
  - S3 Email/static templates (5 templates; 14 tests; 1 fix round) [x]
  - P1 Page title + PWA manifest (19 tests) [x]
  - TH2c Remaining theme tests; lane: 395 tests green, tsc 0, 1 fix round (contrast) [x]
- Wave 5
  - THadm Admin default-theme options + locale strings (356 tests, 1 fix round) [x]
  - TH3 Server allowed-theme validation (config/themes.go accepts sticky_pigeon_* keys; en.json error text) (CI green, 1 fix round) [x]
  - I0b Remaining docs + drop i18n CI locale guard [x]
    - I0b-1 CI guard: check_changes.mjs + tests + workflow comment + tooling.md (90 tests; 1 Windows-only EPERM baseline) [x]
    - I0b-2 Docs (6 files + 21-test doc check, 2 fix rounds) [x]
- Wave 6
  - F2 Font-family sweep (77 files, 98 tests) [x]
  - TH5 Playwright + Cypress theme names (static review; not browser-run) [x]
- Cross-repo (from desktop/mobile plans)
  - X1 Webapp SSO hand-off scheme → `stickypigeon:` (`desktop_auth_token.tsx:84-86`) (CI green) [x]
  - SV1 Server default `AppCustomURLSchemes` adds `stickypigeonauth://` first (`config.go:349-350`) (CI green) [x]
  - SV2 Webapp open-in-app scheme `linking_landing_page.tsx:77` → `stickypigeon` (CI green) [x]
  - Note: I1's `rebrand_text.py` must accept explicit paths + flat `{id: string}` catalogs (mobile reuses it) [x]
- Upstream bug noticed (not ours): `server/channels/utils/api.go:138` RenderMobileError looks up `u.Scheme` in a list whose entries end in `://`, so it never matches (mobile error page always links to SiteURL) [ ]
- Final gate (webapp check-types/lint/test, i18n verify, server build/tests, glossary): Web App CI green on master; i18n icu/glossary/server verify 0 new errors vs afd460b1; branding 326 tests; fork-verify branch job green [x]

## Desktop: Rust/Tauri rewrite (repo `G:\saas-run\desktop` → vjk7989/Sticky-Pegion-Desktop)
- Clone, fresh history, push (ADR-010) [x]
- Feature inventory of Electron app → `docs/port-inventory.md` [x]
- Plan Rust port → `docs/plans/rust-port.md`, ADR-011 [x]
- W0 scaffolding: W0.1 toolchain [ ] · W0.2 move Electron → legacy-electron/ [ ] · W0.3 icons [ ] · W0.4 workspace [ ] · C6 dto [ ] · W0.5 Leptos shell [ ] · W0.6 Tauri shell [ ]
- W1 spikes + core: SP1 multi-webview [ ] · SP2 remote IPC [ ] · SP3 toast [ ] · C1 config [ ] · C2 server [ ] · C5 unread/ua/downloads [ ] · C3 deeplink/nav [ ] · C4 desktop_api [ ] · U0 UI skeleton [ ]
- W2: S1 shim + contract test [ ] · T0 app skeleton/state [ ]
- W3: T1 views [ ] · T2 commands/probe [ ] · T3 ipc [ ] · T4 notify [ ] · T5 tray [ ] · T6 deeplink [ ] · T7 downloads [ ] · U1 tabbar [ ] · U2 server form [ ] · U3 status [ ] · U4 downloads UI [ ] · U5 settings [ ]
- W4: P1 NSIS installer [ ] · P2 smoke script [ ] · L1 delete legacy (after user MVP sign-off) [ ]
- Blocked on: disk space (needs ~5-7 GB on G:), RAM (server/webapp jobs first)

## Mobile: rebrand + Android build (repo `G:\saas-run\mobile` → vjk7989/Sticky-Pegion-Mobile)
- Clone, fresh history, push (ADR-010) [x]
- Rebrand map + Android build prerequisites → `docs/rebrand-map.md` [x]
- Plan → `docs/plans/rebrand-android.md`, ADR-012 [x]
- W0: W0.1 LF + longpaths + G: dirs [ ] · W0.2 npm ci [ ] · W0.3 JS baselines [ ] · W0.4 Gradle baseline [ ]
- W1: MTH1 themes [ ] · MID app id + Firebase placeholder [ ] · MA1 Android art [ ] · MN1 name [ ] · MSCH schemes [ ]
- W2: MTH2 theme tests [ ] · MI1 catalogs [ ] · MIOS1 iOS ids [ ] · ML1 links [ ]
- W3: MF1 fonts (optional) [ ] · MI2 defaultMessages [ ] · MLIT literals [ ] · MIOS2 iOS art [ ]
- W4: MB1 gate + release APK [ ]
- Blocked on: ≥15 GB free on G:

## Phase 3: Huly-style Sticky Pigeon (ADR-016; plan: docs/plans/phase-3-huly.md)
- Research Huly (license EPL-2.0, frozen upstream, stack, palette, feature list) [x]
- User decision: restyle + re-implement all features in this codebase, no Huly code copied [x]
- Roadmap + architecture plan → docs/plans/phase-3-huly.md, ADR-017..020; user decisions: keep fonts, Huly grey text, planned order, fork+rebrand Calls/Agents [x]
- H0 restyle: H0.1 palettes (339 tests) [x] · H0.2 rail default on [x] · H0.3 rail look [x] · H0.4 full-height shell [x] · H0.5 panels/density [x] · H0.6 user menu + switcher menu at rail bottom [x]
- H1 foundation [x]: H1.1 server scaffold [x] · H1.2a webapp workspace [x] · H1.2b webapp entry (62 tests, team-scoped) [x] · H1.3 bundle/deploy (31 tests, 1 fix round) [x] · H1.4 CI workflow (green, proven red on failure) [x] · H1.5 migration runner (1 fix round) [x] · H1.6 API base (124 server tests) [x]
- H2 Tracker MVP: H2.1 schema+projects [x] · H2.2 issues store [x] · H2.3 project REST [x] · H2.4 issue REST [x] · H2.5 webapp client+state [x] · H2.6 navigator+project create [x] · H2.7 issue list [x] · H2.8 issue aside [x] · H2.9 board [x] · H2.10 reconnect resync [x]
- H3 Inbox+MetaBrain [x] · H4 Tracker v2 (plan §7, ADR-024..026) [x] · H5 Documents (ADR-027..034) [x] · H6 Calendar+Planner (plan §9, ADR-035..042) [x] · H7 Drive [ ] · H8 Contacts+HR [ ] · H9 CRM [ ] · H10 Recruiting [ ] · H11 Inventory [ ] · H12 Video office (Calls fork) [ ] · H13 Integrations [ ] · H14 AI (Agents fork) [ ]
- H15 Time reports (ADR-051) [ ]
- H16 Test management [ ]
- H17 Controlled documents / QMS [ ]
- H18 Custom cards + processes [ ]
- H19 Surveys/polls + screen recorder (recorder with H12) [ ]
- H3 Inbox + MetaBrain (ADR-021..023; plan §6): H3.1 migration+refs store [x] · H3.2 inbox/activity store [x] · H3.3 post hooks + publishToUser [x] · H3.4 inbox/backlinks API [x] · H3.5 tracker activity + description refs [x] · H3.6 client+types [x] · H3.7 inbox store+ws [x] · H3.8 inbox UI+product [x] · H3.9 tracker deep link [x] · H3.10 chat linkify [x] · H3.11 aside backlinks [x] · H3.12 activity kind on inbox items [x]
- H4 Tracker v2 (ADR-024..026; plan §7): H4.1 migration 000003 + meta store [x] · H4.2 issue fields + labels store [x] · H4.3 search store [x] · H4.4 meta REST + events [x] · H4.5 issue REST fields + search route [x] · H4.6 types + client [x] · H4.7 store meta + ws [x] · H4.8 filters [x] · H4.9 table view [x] · H4.12 search box [x] · H4.10 aside pickers [x] · H4.11 meta manager [x]
- H5 Documents MVP (ADR-027..034; plan §8): H5.1 ProseMirror validation + text extraction [x] · H5.2 migration 000004 + teamspace/doc store [x] · H5.3 comments/stars/backlinks/search store [x] · H5.4 refs + inbox accept docs [x] · H5.5 teamspace + doc REST + events [x] · H5.6 comment/star/version/backlink/search routes [x] · H5.7 doc refs + mentions [x] · H5.8 types + client [x] · H5.13 doc items in inbox + backlinks [x] · H5.9 docs_store + ws [x] · H5.10 editor [x] · H5.11 aside [x] · H5.12 DocsMain + navigator + product [x]
- H4 follow-up: H4f.1 tracker patch handlers detect no-ops by stale update_at; return a store changed flag like H5.6 (issues, labels, milestones, components) [ ]
- H0 follow-up: H0.4f structure_* SCSS tests read the root commit via git show; CI shallow clone fails them (Web App CI red since 25af74a3); use a fixture [x]
- H5f.1 inbox list drops doc items (api_inbox.go checks channel for every non-issue kind) [x]
- H6 Calendar + Planner (ADR-035..042; plan §9): H6.9 tz helpers [x] · H6.1 RRULE subset [x] · H6.2 migration 000005 + calendars store [x] · H6.3 events store [x] · H6.4 inbox event items [x] · H6.5 calendar/event REST + audience events [x] · H6.6 participant invitations [x] · H6.7 assigned-issues route [x] · H6.8 types + client [x] · H6.11 calendar_store + ws [x] · H6.10 layout [x] · H6.12 time grid [x] · H6.13 month grid [x] · H6.14 event dialog [x] · H6.17 inbox event items [x] · H6.15 CalendarMain + /calendar [x] · H6.16 Planner + /planner [x]
- Phase 3 plan: H6 wave plan + ADR-035..042 [x]

## Phase 3b: Huly look-and-feel, design and icon systems, pigeon loader (user request 2026-12-15)
- Audit leftover Mattermost branding (loading, logos, pages) [x]
- Research Huly design tokens, components and icons (+ icon licence) [x]
- Plan (lean-planner) docs/plans/phase-3b-design-system.md [x]
- Independent plan review (Fable): approve with changes, applied in plan §16 [x]
- User decisions D1-D8 (text .8, IBM Plex, Huly colours, ring <24px, © Sticky Pigeon, drop texture, add H15-H19, stroke 1.5) [x]

### 3b.1 Branding + pigeon loader
- 3b.1.1 noscript text [x]
- 3b.1.2a footer source (en.json + desktop page) [x]
- 3b.1.2b footer locales via rebrand_text.py [x]
- 3b.1.3 pigeon design (Fable) [x]
- 3b.1.4 PigeonLoader component [x]
- 3b.1.5 first-load screen [x]
- 3b.1.6 LoadingScreen / LoadingSpinner [x]
- 3b.1.7 apng removal [x]
- 3b.1.8a host export PigeonLoader [x]
- 3b.1.8b workbench loading [x]
- 3b.1.9 onboarding media + notification/PWA icon check [x]
- 3b.1.9f TourTip step-dot key fix [x]

### 3b.2 Tokens + font
- 3b.2.1 token source + generator [x]
- 3b.2.2 data-sp-theme in applyThemeStyles [x]
- 3b.2.3 theme values (ADR-044) [x] (dark mention badge 3.21:1 open for user)
- 3b.2.5 compass-ui bridge [x]
- 3b.2.6 design-system doc [x]
- 3b.2.7 IBM Plex fonts [x]
- 3b.2.8 font literal sweep [x]

### 3b.3 Icons
- 3b.3.0 recon (plan §17) [x]
- 3b.3.1 map A-L [x]
- 3b.3.2 map M-Z [x]
- 3b.3.3 generator [x]
- 3b.3.4 wire-in [x]
- 3b.3.5 compass codepoint fixes [x]
- 3b.3.6 visual review (include: favourite star filled vs outline, plugin screens) [ ]
- 3b.3.7 fill to color (groups a-n + TSX; list G:/saas-run/logs/fill-groups.txt) [x]
- 3b.3.7f pre-existing unresolved v() in custom_status.scss:177 (color: v(button-bg) dropped by browsers; fix to var(--button-bg)) [x]
- 3b.3.8 Font Awesome masks [x]
- check_icu.test.js "cannot read: EACCES" fails on Windows only (chmod ignored); pre-existing, not Phase 3b [ ]

### 3b.4 Restyle (~29 sub-tasks, planned after 3b.2/3b.3) [.] detailed plan being written (lean-planner)
### 3b.5 Workbench alignment (~8 sub-tasks) [ ]
### 3b.6 Roadmap: add H15-H19 to phase-3-huly.md [x]
