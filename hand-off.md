# hand-off
_Last updated: 2026-12-18, at the end of Phase 4 Stage 1 (pending final CI). Read this, then `todo.md`, then the ADRs (latest is ADR-093)._

## State
- **Phase 4 Stage 1 (cut runtime dependencies on Mattermost services): all 20 tasks pass locally.** Plan: `docs/plans/phase-4-stage1.md`. ADRs 084-093.
  - Wave 1 (67fd486e) and wave 2 (32342985) are on master; their CI is green (Server CI fails only on DOCKERHUB, P4.4.2).
  - Wave 3 (df72ab80) and wave 4 (0ccce895) are committed locally and pushed only to `ci/p4-1-wave3` and `ci/p4-stage1` (fork-verify runs 50227504384 and 50232593540). Master was held back so the renamed `sticky-pigeon` package never sits beside the old Dockerfile.
  - Mobile (`G:/saas-run/mobile`, 834187e) and desktop (`G:/saas-run/desktop`, 9ed96fe) Stage 1 commits are local only; push to their vjk7989 repos after the user is told.
  - 100x (P4.1.V100): `verify/` now has s1-egress, s1-no-enterprise, s1-no-giphy-key, s1-packaging; 10/10 rows hold. These files are not yet committed.
- **Server guard scripts** (run from `server/`, POSIX sh): `build/check_no_prepackaged_plugins.sh`, `build/check_no_enterprise.sh`, `build/check_package_names.sh`, `build/check_dockerfile.sh` (set `PYTHON=` to the Python313 path; the package and dockerfile checks take ~2-5 min).
- **Org push gate (ADR-058):** nothing goes to github.com/stickypigeon until the user gives an explicit go after full verification.

## Open question for the user
- Root `LICENSE.txt:7` and `NOTICE.txt` (3 places) still say "see MIT-COMPILED-LICENSE.md", which is no longer shipped (P4.1.13b, ADR-085 kept LICENSE.txt unchanged). Options: leave, remove the stale references, or point them at LICENSE.txt/NOTICE.txt. Not decided; do not edit legal text without the user.

## Deferred (backlog)
- **P4.4.x (CI/org):** DOCKERHUB secrets (P4.4.2); `server-ci-artifacts.yml` still uses Mattermost S3 (`pr-builds.mattermost.com`) and registry names; E2E image paths (`/mattermost/bin/mmctl` in playwright `mmctl_container.ts`, cypress benchmark `bin/mattermost`) and Giphy key literals in e2e configs (P4.4.7); `Dockerfile.buildenv-fips` comment names the deleted Dockerfile.fips.
- **Desktop rebrand (P4.4.5):** appId, productName, MSI upgradeCode, package name, `mattermost-desktop-*` artifact names, help/academy links in `constants.ts`. The desktop update feed must publish versions without a leading `v`.
- **100x:** r1-text-denylist rests on a hand-typed red run; `100x verify mutate r1-text-denylist --replace-red` would replace it.
- **3b.8.17:** rendered email capture. Needs Docker Desktop restarted (daemon I/O error, os error 5). After that, run `node G:/saas-run/preview/pw/ve.js`.
- **3b.8.19:** sidebar filter button alpha 0.64 → 0.72, and fix the `.SidebarFilters_filterButtontton` selector typo at `_sidebar-left.scss:205` (ADR-081).
- **P2 polish:** the rows listed in ADR-080 and ADR-082.
- **Translator note:** the `en.json` `navbar_dropdown.about` description still says the site name "defaults to Mattermost".
- **Bug:** `UnreadsStatusHandler` sets the title only in `componentDidUpdate`, never on first mount (predates the fork).
- **Windows-only test failures (predate this work):** check_icu.test.js EACCES; mmctl `TestComplianceExportDownloadCmdF/download_job_with_error` (file lock); `TestUpdateAssetsSubpath/no_client_dir` (local `server/client` symlink).
- **Mobile push:** deferred from v1. Remind the user at mobile ML1 or before v1.
- **Phase 3 workbench backlog:** H4f.1; H5b items. See `todo.md` and `docs/plans/phase-3-huly.md`.

## Next step
Stage 1 is closed (2026-12-18): fork-verify runs 50227504384 and 50232593540 green, master 9cf73f8c Web App/Docs/API/Tools CI green (Server CI DOCKERHUB = P4.4.2), 100x 10/10 hold, and Haiku marked P4.1.1b, P4.1.R and P4.1.V100 `[x]`.
1. Get the user's licence-text decision (see Open question), and ask before pushing the mobile (834187e) and desktop (9ed96fe) commits.
2. Then Stage 2+ of `docs/plans/phase-4-independence.md`, or the Phase 3 roadmap (H7 Drive, then H8-H19), as the user chooses.

## Gotchas (keep)
- **Method:** GSD. At phase end, one agent runs 100x (`100x verify run`, `verify/`; ADR-083), never for small changes.
  - Opus plans; Sonnet `lean-developer` codes; a separate Opus `lean-test-writer` writes tests; Haiku `lean-test-runner` runs them.
  - Only Haiku sets `[x]`, after the orchestrator accepts a green run.
  - At most 2 extra Opus agents at once, and at most 2 developers at once (the machine is heavily loaded).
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
- **Server:** `http://localhost:8065`, admin / `Preview-pass-123!`. Binary `G:/saas-run/preview/mattermost.exe`, config `G:/saas-run/preview/config.json`, DB `sp_preview` (Postgres 17).
- **Webapp:** build with `cd webapp/channels && npx webpack --mode development` (`npm run build` OOMs).
- **Workbench:** `cd webapp/workbench && npm run build`. Then swap `webapp/dist/main.js` into the preview tar and `POST /api/v4/plugins?force=true`, then enable it.
- **Captures:** `G:/saas-run/preview/pw` (`lib.js` reads `OUTDIR` and `NOFIX`; groups `v7.js`, `v8.js`, `x.js`; `cfgtoggle.js` toggles the marketplace config).

## Commands
- **Webapp:** `cd webapp/channels && TZ=UTC nice -n 19 npx jest -w 1 <paths>`, then `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit`, then eslint.
- **Server:** `cd server && nice -n 19 go test ./<pkg>/...` (for packages without a DB TestMain).
- **CI:** `gh run list --workflow "Web App CI" --limit 3` after every push.
- **Branding:** `python branding/build_assets.py --verify`; `python -m unittest discover -s branding/tests`.
