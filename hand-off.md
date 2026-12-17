# hand-off
_Last updated: 2026-12-17, at the close of Phase 3b. Read this, then `todo.md`, then the ADRs (latest is ADR-082)._

## State
- **Phase 3b (Huly look-and-feel, design and icon systems, pigeon loader) is DONE.**
  - Verification is in `docs/phases/3b/VERIFICATION.md`: R1–R6 PASS, with deferrals recorded in ADRs.
  - Visual re-audit: `docs/phases/3b/VF-REAUDIT.md` (0 P0/P1 open).
  - Screenshots: `G:/saas-run/preview/screens/3b8/` (MANIFEST.md, probe.json).
- **Last waves:** 3b.8 VF fixes (3b.8.1–3b.8.16, 3b.8.18, 3b.8.20) and 3b.9 phase-end blockers.
  - 3b.9 covered the health report rebrand, pigeon spinners in the admin lists and on the recap screen, the `:mattermost:` emoji now showing the pigeon, and the "Sticky Pigeon" fallbacks.
- **CI:** Web App CI is green on 5525a998. Check it again for the phase-close commit.
- **Org push gate (ADR-058):** nothing goes to github.com/stickypigeon until the user gives an explicit go after full verification. Pushes go to vjk7989/Sticky-Pegion master only.

## Deferred (backlog)
- **3b.8.17:** rendered email capture. Needs Docker Desktop restarted (daemon I/O error, os error 5). After that, run `node G:/saas-run/preview/pw/ve.js`.
- **3b.8.19:** sidebar filter button alpha 0.64 → 0.72, and fix the `.SidebarFilters_filterButtontton` selector typo at `_sidebar-left.scss:205`. Fixing the typo moves pinned lines (ADR-081).
- **P2 polish:** the rows listed in ADR-080 and ADR-082.
- **Translator note:** the `en.json` `navbar_dropdown.about` description still says the site name "defaults to Mattermost". This is description text only.
- **Bug:** `UnreadsStatusHandler` sets the title only in `componentDidUpdate`, never on first mount. This predates the fork.
- **check_icu.test.js EACCES:** Windows only, and predates Phase 3b.
- **Mobile push:** deferred from v1. Remind the user at mobile ML1 or before v1.
- **Phase 3 workbench backlog:** H4f.1; H5b items (Yjs co-editing, private teamspaces, mention picker, and more). See the Phase 3 section of `todo.md` and `docs/plans/phase-3-huly.md`.

## Next step
1. Confirm Web App CI on the phase-close commit.
2. Phase 4 Stage 1 (independence and the GitHub org): `docs/plans/phase-4-independence.md`. Still no push to the org without the user's go.
3. Phase 3 roadmap: H7 Drive, then H8–H19 (`docs/plans/phase-3-huly.md`).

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
- **Keep "Mattermost"** in legal names, plugin names, UA detection, logs, CLI help, identifiers, push/HPNS hosts, and the `mattermost:` autolink scheme.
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
