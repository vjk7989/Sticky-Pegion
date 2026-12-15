# hand-off

_Last updated: 2026-12-15 (afternoon). Phase 1 done; **Phase 3 (Huly-style) in progress**: plan `docs/plans/phase-3-huly.md`, ADR-016..020._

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

## Phase 3 status (2026-12-15, H0 + H3 + H4 done, H5 in progress)
- **On master (pushed), all green locally:**
  - H0 Huly restyle complete: palettes, rail default on, icon app-bar, full-height shell, panels/density (efe6ad70), menus at rail bottom.
  - H1 workbench foundation; H2 Tracker MVP (projects, issues KEY-n, list + board, aside, live updates, reconnect resync).
  - H3 Inbox + MetaBrain complete (03d91a6a, e14e3d40, f90fd58f).
  - H4 Tracker v2 complete (ADR-024..026): migration 000003 + meta/issue/search store (7985a625), meta REST + issue fields + search route (e76d0d64, CI green), web meta/filters/pickers (3d3b02c8), table view + meta manager (a6d9fd2f), search box (7ff7d68c).
- **In flight: H5 Documents MVP** (ADR-027..034, plan docs/plans/phase-3-huly.md §8). Lane B (Go): H5.1 ExtractDoc done (edge tests running), H5.2 migration 000004 + teamspace/doc store in progress, then H5.3..H5.7. Lane C (web): H5.8 types+client done (edge tests running, uncommitted: types.ts, client.ts, client_docs.test.ts, backlinks.tsx, inbox_main.tsx, client_inbox_edge.test.ts), H5.9 docs_store in progress, then H5.13, H5.10, H5.11, H5.12. Status per sub-task is in todo.md.
- **Lesson:** never commit a store change alone when the plugin package consumes its types (7985a625 broke master go CI until e76d0d64). Commit store + API together or check `go vet ./...` against the committed tree.
- **CI:** workbench-verify runs Go tests with `-race` (Linux only; -race can't run on this Windows box). Store timing asserts use `budget()` (x10 under race). Check the latest master run with `gh run list --workflow workbench-verify.yml --limit 1`.
- **Then:** H6 Calendar/Planner ... H14 per the roadmap table in docs/plans/phase-3-huly.md.
- **Lanes:** B plugin server, C workbench webapp, A core shell (idle). Agent ids don't survive compaction: re-brief fresh lean-developer agents from todo + plan.
- **Workbench gotchas:**
  - `route()` helper in `workbench/server/api.go`: per-route methods, 405 JSON before auth.
  - Migrations: digits-only versions, no BEGIN/COMMIT. 000001..000003 are committed (000001/000002 applied on the preview DB): never edit them; new schema goes in 000004+.
  - Plugin RPC gob-encodes ws payloads: always go through `wirePayload`.
  - Store tests use local DB `workbench_test`; run Go tests with `-p=1`.
  - Tests must never compare against `HEAD`; use root commit afd460b1.
  - Webapp tests: edge tests pin current behaviour labelled FINDING; a fix round flips them.
  - Disk: G: ~1 GB free, C: ~6 GB. Run heavy jobs one at a time with `nice -n 19`. The preview binary/webapp are stale (pre-H0.1); rebuilding needs disk.

## Local preview (user-authorized)
- Server: http://localhost:8065, admin / Preview-pass-123!. Binary `G:/saas-run/preview/mattermost.exe` (built from master before H0.1), config `G:/saas-run/preview/config.json`, DB `sp_preview` on local Postgres 17 (sp_preview / sp_preview_local).
- Start from `server/` with env `MM_FEATUREFLAGS_PRODUCTRAIL=true` (until the binary is rebuilt with H0.2); output goes to `G:/saas-run/preview/server.out`.
- Workbench plugin: `bash workbench/build.sh`, then `MM_ADMIN_USER=admin MM_ADMIN_PASSWORD=... bash workbench/deploy.sh`.
- Test DB `workbench_test` (owner sp_preview) is used by the workbench store tests.
- Screenshots go to `G:/saas-run/preview/screens/` (playwright-core in `G:/saas-run/preview/pw`).

## Next step
1. Disk: desktop needs ~5 GB and Android ≥15 GB on G:. C: and G: each have ~4.5 GB now.
2. Mobile plan W0..W4, then the desktop Rust/Tauri port W0..W4 (see their todo sections).
3. Phase 2 (deep rename: Go module path, npm scopes, binaries, cookies, env vars, CLI help) is not yet planned. Run lean-planner first.
4. Optional: the upstream bug in todo (`server/channels/utils/api.go:138` RenderMobileError scheme match).
5. To set a real domain later, change `model.ProductLinkBase` and `PRODUCT_LINK_BASE` (webapp utils/constants), then re-run `branding/rebrand_links.py catalogs` with `--base`.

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
- **Agents:** agents from earlier sessions can't be resumed. Re-brief a fresh agent against the partial diff.

## Commands
- Server build: `cd server && GOFLAGS=-p=2 go build ./...`. Native tests run only for packages without a DB TestMain.
- Webapp: `cd webapp/channels && nice -n 19 npx jest <paths>`, then tsc6 and eslint.
- Branding: `python branding/build_assets.py --verify`; `python branding/rebrand_links.py go|ts|catalogs|templates --dry-run`; `python branding/rebrand_text.py --check catalogs|source`; `python -m unittest discover -s branding/tests`.
