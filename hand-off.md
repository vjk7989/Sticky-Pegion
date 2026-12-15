# hand-off

_Last updated: 2026-12-15. **Phase 1 (surface rebrand) is complete and on master.** Next: desktop and mobile (blocked on disk), then Phase 2._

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
