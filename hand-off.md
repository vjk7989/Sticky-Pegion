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

## Phase 3 status (2026-12-15)
- **On master:**
  - H0.1 Huly palettes (79ecbd8b).
  - Workbench foundation H1.1–H1.6:
    - plugin server: 0981b5a5
    - webapp workspace + Tracker entry: bb8602d6
    - CI `workbench-verify.yml`: 02c4d537
    - build/deploy scripts: 5ca1dde0
- **Uncommitted, in the pipeline:**
  - H0.2 rail default on: fork-verify CI on `ci/h0-2`.
  - H0.3 rail look: edge tests. Its en.json was hand-edited; verify it with the formatjs extract.
  - H0.4 full-height shell: developer.
  - H2.1 schema/projects, fix done.
  - H2.2 issue store and H2.3 project REST: edge tests.
  - H2.4 issue REST: edge tests.
  - H2.5 webapp client/state: developer.
- **Lanes (agent ids change per session; re-brief fresh agents from these notes):**
  - A: core shell (H0.x).
  - B: plugin API (H2.3/H2.4).
  - C: store + webapp (H2.1/H2.2/H2.5).
- **Next:**
  - H2.6 navigator + project create → H2.7 list view → H2.8 issue aside → H2.9 board → H2.10 live updates.
  - H0.5 panels/density → H0.6 user menu on rail.
  - Commit the H2 server batch after edge tests + Haiku. Push it to `ci/<id>` for workbench-verify; it runs automatically on ci/** and master.
- **Workbench gotchas:**
  - `route()` helper in `workbench/server/api.go`: per-route methods, 405 JSON before auth. Don't use mux `.Methods()` (gorilla 1.8.1 quirk).
  - Migration files: digits-only unique versions, no BEGIN/COMMIT. The unreleased 000001 may still be edited.
  - Store tests use the local DB `workbench_test`. Plugin and store unit tests run natively; no `-race` on this box (MinGW).
  - Tests must never compare against `HEAD` (they break after commit). Assert current state, or compare against the root commit afd460b1.
  - Disk: G: ~2.6 GB free, C: ~9 GB. Put the Go cache and temp on C:.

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
