# hand-off

_Last updated: 2026-12-17. 3b.7 visual-fix wave mostly done; see "3b.7 fix wave (2026-12-17)" below first._

## 3b.7 fix wave (2026-12-17) — read this first
- **Plan:** `docs/plans/phase-3b7-visual-fixes.md` (audit: `docs/phases/3b/VISUAL-AUDIT.md`). ADR-067..072. todo.md section "3b.7".
- **Committed + pushed (all Opus edge tests + Haiku green):** V1.1, 3b.7.1, .2, .3, .5, .6, .7, .8, .9, .10, .11, .12, .13, .14, .15, .16-18, .19, .20/21/33/35, .22, .23, .24, .25/27/31/38, .26, .32/36, .34. master head 04124cab.
- **In flight:** 3b.8 VF fix wave (plan docs/plans/phase-3b8-vf-fixes.md, audit docs/phases/3b/VF-AUDIT.md). Batch 1 devs: 3b.8.3 (lane A, owns jest src/sass), 3b.8.1, 3b.8.9 (owns en.json), 3b.8.4, 3b.8.8. 3b.7 code all committed (head a7e79be4); 3b.7.37/7.R awaiting Haiku marks.
- **Not started:** 3b.7.30 notch (shares `input.scss`/`auth_pages.test.ts`), then the solo sweeps 3b.7.28 (Metropolis -> IBM Plex) and 3b.7.29 (primary-as-text -> --sp-link + guard; also `.color--link`, `$primary-color`/`$link-color` in `utils/_variables.scss`), then 3b.7.37 (rebuild platform dists + webapp dev build + workbench plugin) and 3b.7.R recapture (`fix:false`), VF audit, phase-end VERIFICATION.md.
- **Open findings (todo, not blocking):** dark `--sp-panel-bg` == `--sp-app-bg` (1:1); `.signup-team-dir:hover` white; tour-dot offset over "+" (check at recapture; prop in `composer_plus_tour_tip.tsx`); `doc_aside.tsx:58` 12h times; dead `UpgradeExportDataModal`; locale catalogs keep removed ids; `--dnd-indicator` hex/rgb twin mismatch; build_sp_icons knockout assumes viewBox origin 0 0; console sidebar `shouldDisplay` throw unguarded.
- **Gotchas (new):** jest needs `TZ=UTC` (Git Bash drops `TZ=Etc/UTC`); Haiku pre-commit runs cover all `src/sass/restyle`; tests must not read git HEAD (shallow CI) — pin a commit and register only when `git cat-file -e` finds it, `test.skip` is lint-banned; en.json shared across sub-tasks: stage per task by writing a blob (`git hash-object -w` + `update-index --cacheinfo`), `git add -p` is unavailable.

## State
- Repos (fresh history, public):
  - `G:\saas-run\mattermost` → vjk7989/Sticky-Pegion (server + webapp). master is at `afd976d5` + this docs commit.
  - `G:\saas-run\desktop` → vjk7989/Sticky-Pegion-Desktop. Plan: `docs/plans/rust-port.md` (ADR-009/011). Not started.
  - `G:\saas-run\mobile` → vjk7989/Sticky-Pegion-Mobile. Plan: `docs/plans/rebrand-android.md` (ADR-010/012). Not started.
- **Phase 1 done** (each task: edge-case tests + Haiku run; server tasks also CI-verified):
  - Brand art (A1), logo components (A2), page title and PWA manifest (P1).
  - Themes Sticky Pigeon Light/Dark (TH1–TH3, THadm, TH5).
  - Fonts DM Sans/Space Mono (F1, F2).
  - Product name in every catalog (I1), webapp defaultMessages (I2) and remaining literals (WLIT).
  - Links to the placeholder base `https://stickypigeon.example` (L0, LTS, LGO, S3).
  - Server phone-home defaults off (S1), Go product strings (S2).
  - Deep links `stickypigeon://` and `stickypigeonauth://` (X1/SV1/SV2).
  - i18n rules for the fork (I0a/I0b).
- **Final gate:**
  - Upstream "Web App CI" is green on master: types, lint, i18n, all jest shards, build.
  - i18n gates (ICU, glossary, server verify) show 0 new errors vs the root commit afd460b1.
  - 326 branding tests pass.
  - The fork-verify branch job is green for the server packages app, app/email, app/platform, web, api4, healthcheck and public/model.

## Session state (2026-12-16 night)
- **3b.4 restyle and 3b.5 workbench alignment are DONE** (all rows [x], committed; last 929a57f8). 3b.5: 24 --sp-label-* tokens (Huly palette restated, own names, grey default #A1A1A1), workbench/src/style_tokens.ts (sp map + labels list; keys incl. navText->--sp-nav-text, navSelected, shadowPopup/Modal, overlay, warning/onWarning, labelDefault), every workbench component on sp (no var(--/hex/rgba left except meta_manager '#a1a1a1' fallback).
- **Next:** visual audits V1-V7, VE, VF (rebuild preview webapp + workbench plugin, screenshots light+dark, Fable reviews), then phase-end VERIFICATION.md, then Phase 4 Stage 1.
- **G: cleanup (user-approved, done 2026-12-16):** deleted pavii-ade/.cache/target, 13 .next dirs, enzi .turbo, 6 node_modules (field-assist x4, first-sto, equinox-22), 2 flutter zips, android-studio exe, ollama-setup, llvm tar.xz. G: 2.7 MB -> 24 GB free. User declined deleting the 26 GB enzi stub node_modules. Personal media, wallets, Chrome, GnuPG untouched.
- **CI:** Web App CI green again from e95bedc5 (generator fix). Server CI still blocked on DOCKERHUB secrets (Phase 4 P4.4.2).
- **Visual-audit notes (V3):** dark active nav text --sp-primary on nav-selected 2.13:1; medium priority #F2994A glyph 2.23:1 on light (shape differs); switcher selected row invisible on dark-sidebar custom themes; marketplace tab CSS dead; tertiary < 4.5 by design; emoji desktop surface + send-options :has need browser check.
- **Gotchas learned:** in React inline styles never mix a shorthand (border) with a longhand (borderColor) across merged states; Haiku eslint globs must list files (other testers' WIP files match globs); run jest -w 1 when several agents test; use --cacheDirectory on C: if G: is tight.

## Phase 3b status (2026-12-16)
- **Method (ADR-052, GSD):** discuss (CONTEXT.md) -> plan (Opus planner + Opus review) -> execute (Sonnet lean-developer, <=5 files) -> Opus lean-test-writer edge tests -> Haiku lean-test-runner -> commit green only. At most 2 extra Opus agents at once. Fable only for visual judgement.
- **Done and pushed:** branding leftovers + legal line "(c) {year} Sticky Pigeon" (3b.1.1-1.2, 1.9), pigeon loader everywhere (3b.1.4-1.8), tokens `--sp-*` + `data-sp-theme` + Huly palettes (3b.2.x), IBM Plex fonts + sweep (3b.2.7-2.8), Lucide icon set + generator (3b.3.1-3.3), wire-in (3b.3.4, e794a80b), no compass codepoints (3b.3.5), icon colour via `color` not `fill` + changeCss guard/lookup fix + two unresolved `v()` colours (3b.3.7, e794a80b), Font Awesome as masks (3b.3.8, 2699bb4a).
- **In flight:** 3b.8 VF fix wave (plan docs/plans/phase-3b8-vf-fixes.md, audit docs/phases/3b/VF-AUDIT.md). Batch 1 devs: 3b.8.3 (lane A, owns jest src/sass), 3b.8.1, 3b.8.9 (owns en.json), 3b.8.4, 3b.8.8. 3b.7 code all committed (head a7e79be4); 3b.7.37/7.R awaiting Haiku marks.
- **Blocked on disk:** 3b.3.6 Fable visual review (needs a fresh preview build; G: ~2 GB free). Include the channel-header favourite star (now an outline) and plugin screens.
- **Open user decisions:** dark mention badge contrast 3.21:1, light secondary text 4.17:1, unread favicon badge indigo vs Huly blue, PWA theme_color; H6 single-occurrence cancel notices and moving events between calendars.
- **Gotchas:** tests must not read git history (CI clones shallow; use committed fixtures). `changeCss` selectors must use the browser-serialised form (`[fill="none"]`). Masked hand-written `::before` need forced-colors + print rules and `display`. Plain declarations go above nested `@media` (Sass mixed-decls). Known local-only failures: floating_timestamp / post_list (IST), toast_wrapper "since" wording (IST), check_icu EACCES (Windows chmod).

## Phase 3 status (2026-12-15 night: H0-H6 done)
- **Done waves:** H0 restyle (Huly palettes, app-bar shell), H1 plugin scaffold, H2 Tracker MVP, H3 Inbox + MetaBrain, H4 Tracker v2, H5 Documents MVP (ADR-027..034), **H6 Calendar + Planner** (ADR-035..042).
- **H6 commits:** 64122133 (H5f.1 inbox keeps doc items), a6990fd4 (tz), d26281c4 (RRULE), 6046494b/8d261b54/f52c4be4 (client, layout, calendar store), e1b025ee (migration 000005 + calendars), b12d2c28/4c303cc2 (time grid, month grid), e806fab8/7ae2e0a6 (events store, inbox event items), a111778c (event dialog), 7c65d235 (calendar REST + audience WS, invitations, assigned issues), 5612158b (Calendar + Planner products, inbox event rows). Products now: Tracker, Documents, Calendar, Planner, Inbox.
- **H6 decisions made in fix rounds (not ADRs):** DST "compatible" rule on server and web (gap moves forward, ambiguous takes earlier); range max 50 days, exdates max 100, event times within years 1..9999; range cap ordered by time; only the owner writes to a personal calendar and sees its private events; all-day events never block Planner slots; Planner slots 09:00-18:00; participants get `updated` only for time/title/location/tz/rrule changes; occurrence deletes (exdates) do not notify; team->private patch omits the new audience from the team `deleted` broadcast.
- **H6 accepted limits / follow-ups:** cross-batch duplicate invitations; notify does 2 RPCs per participant (no bulk lookup); system admins/guests with view-team are invited; webapp can't move an event to another calendar (EventPatch has no calendar_id); Calendar and Planner share one calendar store range; the full workbench jest run OOMs locally with default workers (use `-w 2`).
- **H6b backlog (ADR-042):** ICS feed and download, reminders, RSVP, free/busy; Google/Outlook sync in H13.
- **H5 commits:** 9398789a (types/client), 338189a4 (docs store), 482e43a3 (inbox/backlinks), a55f7802 (editor), ccd63aec (aside), 02760b53 (server H5.1-H5.7), 0f4e6e23 (Documents product). Every sub-task had separate Opus edge tests (about 520 new tests in H5), fix rounds, then a Haiku run.
- **Map:** `docs/codebase-map/workbench.md` describes the plugin (added this session; the map had no workbench entry before).
- **CI:** `Workbench verify` (Go with `-race` + Postgres, webapp jest/tsc/lint/build) is green on 02760b53. Upstream `Web App CI` was red since H0.4 (25af74a3) because three structure SCSS tests ran `git show afd460b1` on a shallow clone; fixed in 6ff5b60c (H0.4f, fixture file). Upstream `Server CI` fails on most pushes; not yet investigated.
- **Open follow-ups:** H4f.1 (tracker patch handlers detect no-ops by stale `update_at`; return a store `changed` flag as H5.6 does).
- **Accepted H5 limits:** no live co-editing (409 + conflict banner), restore discards unsaved edits after a confirm, created snapshot is overwritten within 10 min (ADR-031), navigator capped at 5000 docs, search is ILIKE without an index, bundle is about 506 KB (TipTap).
- **H5b backlog:** Yjs co-editing, private teamspaces, mention picker, version diff, inline comments, tables/images, Markdown import/export, sibling reorder and cross-teamspace moves, trash, follower notifications, issue chips, chat previews.

## Local preview (user-authorized)
- Server: http://localhost:8065, admin / Preview-pass-123!. Binary `G:/saas-run/preview/mattermost.exe` (built from master before H0.1), config `G:/saas-run/preview/config.json`, DB `sp_preview` on local Postgres 17 (sp_preview / sp_preview_local).
- Start from `server/` with env `MM_FEATUREFLAGS_PRODUCTRAIL=true` (until the binary is rebuilt with H0.2); output goes to `G:/saas-run/preview/server.out`.
- Workbench plugin: `bash workbench/build.sh`, then `MM_ADMIN_USER=admin MM_ADMIN_PASSWORD=... bash workbench/deploy.sh`.
- Test DB `workbench_test` (owner sp_preview) is used by the workbench store tests.
- Screenshots go to `G:/saas-run/preview/screens/` (playwright-core in `G:/saas-run/preview/pw`).

## Next step
1. Check `Workbench verify` and `Web App CI` on 7c65d235 and 5612158b (were running at hand-off). Web App CI was green on 6ff5b60c.
2. H7 Drive: run lean-planner for its plan section (sub-tasks, ADRs), then lanes B (Go) and C (webapp) as in H5/H6.
3. H4f.1 when convenient. Later waves: H8 Contacts/HR, H9 CRM, H10 Recruiting, H11 Inventory, H12 Video (Calls fork), H13 Integrations, H14 AI (Agents fork).
4. Rebuild the preview (workbench `build.sh` + `deploy.sh`) once disk allows; take Documents, Calendar and Planner screenshots.
5. Older items: mobile plan W0..W4, desktop Rust/Tauri port, Phase 2 deep rename (not planned).

## Gotchas
- **Server tests:** GitHub Actions only.
  - Push a temp-index commit to `ci/<task>`; `.github/workflows/fork-verify.yml` runs `VERIFY_PKGS` on the branch and on master.
  - Before calling a failure "baseline", check it against afd460b1. Our catalog rebrands changed text that some tests assert.
  - Upstream "Server CI" can't run in the fork (it needs registry secrets).
- **Webapp final check:** watch upstream "Web App CI" on master pushes.
  - Locally: `node ../node_modules/typescript/bin/tsc6 -b`, and eslint with `--rule '@stylistic/linebreak-style: off'` (the tree is CRLF, the blobs are LF).
  - Windows extract (`npm run i18n-extract` breaks), from webapp/channels: `node ../node_modules/@formatjs/cli/bin/formatjs extract 'src/**/*.{js,jsx,ts,tsx}' '../platform/shared/src/**/*.{js,jsx,ts,tsx}' '../platform/components/src/**/*.{js,jsx,ts,tsx}' --additional-function-names localizeMessage --ignore '**/*.d.ts' --ignore '../**/*.d.ts' --ignore '**/*.test.*' --out-file src/i18n/en.json --format scripts/formatter.js --id-interpolation-pattern '[sha512:contenthash:base64:6]' --preserve-whitespace`
- **Never run `make i18n-extract` in server/** (ADR-013).
- **Local-only test failures:**
  - `datetime.test.ts` "12am" fails on IST time.
  - `TestFindManifest_FolderPermission` and `run.test.mjs` EPERM fail on Windows.
  - healthcheck packet/report goldens fail locally because of CRLF.
- **Memory:** Claude Code may kill background shells under memory pressure. Start it with `CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1` to avoid that.
- **Keep "Mattermost"** in: legal names, plugin names, user-agent detection, log text, CLI help, identifiers, legacy theme type names, push/HPNS hosts, and the `mattermost:` autolink scheme (kept alongside `stickypigeon:`).
- **Workbench jest locally:** run with `-w 2`; the default worker count OOMs. Pin `Intl.DateTimeFormat` to en-US in tests that format dates (machine locale is en-IN).
- **Agents:** agents from earlier sessions can't be resumed. Re-brief a fresh agent against the partial diff.

## Commands
- Server build: `cd server && GOFLAGS=-p=2 go build ./...`. Native tests run only for packages without a DB TestMain.
- Webapp: `cd webapp/channels && nice -n 19 npx jest <paths>`, then tsc6 and eslint.
- Branding: `python branding/build_assets.py --verify`; `python branding/rebrand_links.py go|ts|catalogs|templates --dry-run`; `python branding/rebrand_text.py --check catalogs|source`; `python -m unittest discover -s branding/tests`.
