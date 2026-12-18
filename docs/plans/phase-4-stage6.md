# Phase 4 Stage 6 part 1: static independence check (P4.6.1) (plan, 2026-12-18)

Planned by lean-planner at 09cae111. P4.6.2 (the offline smoke test) and P4.6.3 (the desktop and mobile gates) are out of scope.

## Facts
- **Guards CI never runs:** `check_no_enterprise.sh` (including its `go list -deps` enterprise check at :52-66), `check_no_prepackaged_plugins.sh` and `check_package_names.sh`. Only `check_server_ci.sh` runs, at `server-ci.yml:65-66`. Call these guards from the new workflow; don't reimplement them.
- **`verify/s1_*.check.mjs` is a local ledger.** The S1 host regex is at `s1_egress.check.mjs:5`. The giphy key value `s0glxvzVg9azvPipKxcPLpXV0q1x1fVP` survives only in `docs/plans`.
- **Web App CI builds the webapp without uploading it** (`webapp-ci.yml:311-330`, `npm run build`, `working-directory: webapp`). Catalogs land at `dist/i18n/<lang>.<hash>.json`.
- **The local `webapp/channels/dist` is stale** (built before Stage 1). It still holds the MHPNS hosts, the cloud-preview assets and the push-test placeholder, so it serves as a free positive control for `--dist`.
- **Shipped-scope hits today:**
  - egress 9: `push_notification.go:34-40` ×6, `healthcheck/rules/notifications/push.go:100`, `config.go:282` (OldMarketplaceURL, only compared at :3871), `Dockerfile.buildenv-fips:1`;
  - npm-git-dep 8: the marked and react-bootstrap forks in 3 package files;
  - uses-mattermost 26 lines in 13 upstream workflows;
  - huly 0 and giphy-key 0.
- **Siblings:** desktop has 3 egress hits and 11 `uses:` lines; mobile has 41 `uses:` lines and 3 npm git deps. `--root` on either exits 1 today, which is expected (P4.6.3).
- **CI Python is 3.12.** Don't use 3.13-only APIs.

## Scope (src mode, relative to `--root`, `fnmatch.fnmatchcase`, `*` crosses `/`)
- **Include:**
  - `server/*.go` and `workbench/server/*.go`;
  - `server/Makefile`, `server/build/*.mk` and `server/build/Dockerfile*`;
  - `webapp/channels/src/*`, `webapp/platform/*/src/*` and `webapp/workbench/src/*`;
  - the sibling trees `src/*`, `app/*` and `assets/base/*`;
  - `package.json` and `package-lock.json` at the root and under `webapp/` and `workbench/` (npm rule only);
  - `.github/workflows/*.yml|yaml` and `.github/actions/*action.yml|yaml` (uses rule and egress rule).
- **Exclude everywhere:**
  - tests and fixtures: `*_test.go`, `*.test.*`, `*.spec.*`, `*.snap`, `*/__snapshots__/*`, `*/__mocks__/*`, `*/__fixtures__/*`, `*/testdata/*`, `*/test/*`, `*/tests/*`;
  - `*/i18n/*` and `*.md`;
  - pruned from the walk: `.git` and `node_modules`.
- **Not scanned:** `docs/`, `e2e-tests/`, `api/`, `tools/`, `.github/scripts/`, `webapp/channels/.github/`, `branding/`, `verify/` and the `server/build/check_*` guards.
- **No allowlist entries needed for:** the `server/public` module path or the `@mattermost/*` registry names (D5). Neither matches any rule.
- **Dist mode:** `--dist DIR` scans every file under DIR with the egress, huly and giphy-key rules, skipping `*.map`.

## Script contract: `branding/check_independence.py` (stdlib only)
- **CLI:** `[--root PATH] [--allowlist PATH] [--dist PATH]`.
  - `--root` defaults to the repo root.
  - `--allowlist` defaults to `<root>/branding/independence_allowlist.tsv` if it exists, else empty.
  - `--dist` is relative to the root unless absolute. When given, the run uses scope `dist` and skips src.
- **Exit codes:**
  - 0: clean.
  - 1: hits, or unused entries for this run's scope.
  - 2: usage or config error. Causes: root not a dir, dist dir missing, zero files scanned, or a malformed allowlist (field count, blank reason, unknown scope or rule, duplicate `(scope, glob, rule)`). The message names the line number.
- **Output:**
  - per hit: `<posix relpath>:<line>: [<rule>] <match ±40 chars, \r stripped>`, sorted;
  - per unused entry: `unused allowlist entry line N: <glob> <rule>`;
  - final line: `check_independence: OK` or `check_independence: FAILED (H hits, U unused)`.
- **Rules** (case-insensitive):
  - `egress`: `latest\.mattermost\.com|cgr\.dev/mattermost|releases\.mattermost\.com|pr-builds\.mattermost\.com|push[a-z-]*\.mattermost\.com|hpns[a-z-]*\.mattermost\.com|notices\.mattermost\.com|securityupdatecheck\.mattermost\.com|(api|marketplace)\.integrations\.mattermost\.com|customers\.mattermost\.com|portal\.[a-z.-]*cloud\.mattermost\.com|community\.mattermost\.com/api|api\.github\.com/repos/mattermost/|raw\.githubusercontent\.com/mattermost/|mattermost-cloud-preview-assets|matterlytics` (a superset of S1).
  - `npm-git-dep` (re.M, package files only): `^\s*"(?!(?:url|repository|homepage|bugs)")[^"]+"\s*:\s*"(?:github:|git\+ssh://git@github\.com[:/]|git\+https://github\.com/|git://github\.com/|https://github\.com/)?mattermost/[^"]*"`
  - `uses-mattermost` (re.M, workflow and action files only): `^\s*(?:-\s+)?uses:\s*["']?(?:docker://(?:docker\.io/)?)?mattermost/`
  - `huly`: `huly\.io|hcengineering`
  - `giphy-key`: the literal, built in source as `'s0glxvzVg9azvPip' + 'KxcPLpXV0q1x1fVP'`.
- **Reading files:** read bytes; skip a file if its first 8192 bytes contain NUL; decode as `utf-8, errors='replace'`; `finditer` over the whole text, with line = `text.count('\n',0,start)+1`.
- **Allowlist TSV** (LF; `#` starts a comment): `scope<TAB>path-glob<TAB>rule<TAB>reason`. An entry suppresses every hit of its rule in the files its glob matches. Unused entries are reported only for the current scope.
- **Test API:**
  - `RULES` and `rules_for(rel) -> set`;
  - `load_allowlist(path)`, which raises `AllowlistError`;
  - `scan_text(rel, text, rules) -> list[Hit(path, line, rule, match)]`;
  - `main(argv=None) -> int`.

## Sub-tasks (in place on master; file-disjoint; developers don't commit)
| ID | Files | Exact edit | Verify (failing form) | Dev |
|---|---|---|---|---|
| P4.6.1a | new `branding/check_independence.py`, `branding/tests/test_check_independence.py` | Implement the contract. Core tests in the style of `test_rename_module.py`: one plant per rule, a clean tree, suppression, an unused entry, a blank reason (exit 2), dist scope. | unittest passes; an empty-allowlist repo scan exits 1 with exactly 26 `[uses-mattermost]`, 8 `[npm-git-dep]`, 6 `push_notification.go` egress lines and no huly/giphy; `--root G:/saas-run/desktop` exits 1 | A |
| P4.6.1b | new `.github/workflows/independence.yml`, `.github/workflows/webapp-ci.yml`, `docs/codebase-map/tooling.md` | **independence.yml:** on push to master plus pull_request; `contents: read`; SHA-pinned `actions/checkout@de0fac2e4500dabe0009e67214ff5f5447ce83dd # v6.0.2` (`persist-credentials: false`) and `actions/setup-go@4b73464bb391d4059bd26b0524d20df3927bd417 # v6.3.0`. Job `static` (ubuntu-24.04): the unittest discover for `test_check_independence*.py`, then `python3 branding/check_independence.py`. Job `guards` (ubuntu-24.04, working-directory server): setup-go with `go-version-file: server/go.mod`, `make setup-go-work`, then the three guards, each with `if: ${{ !cancelled() }}`. **webapp-ci.yml:** a step `ci/independence-dist` right after `ci/build`, with `working-directory: ${{ github.workspace }}` and run `python3 branding/check_independence.py --dist webapp/channels/dist`. **tooling.md:** an `independence.yml` row and a corrected workflow count. | yaml parses; jobs `{static, guards}`; each guard named once; every `uses:` SHA-pinned; the dist step follows the build step; the workflow count matches `ls`; check_server_ci passes | B |
| P4.6.1d | delete `server/build/Dockerfile.buildenv-fips`; `server/build/buildenv-tag.sh` | `DOCKERFILES=(server/build/Dockerfile.buildenv)`; drop the FIPS comment; keep `satisfies()`. | file gone; no `buildenv-fips` in server/.github; the tag is still `go1.27.4-node24.11.1`; check_server_ci and the 51/51 harness pass | C |
| P4.6.1c | new `branding/independence_allowlist.tsv` | Header, then 19 src entries plus 1 dist entry, with these reasons. **push_notification.go:** "ADR-086: MHPNS host constants, used only to recognise and refuse Mattermost push hosts; never dialed by default". **push.go:** "ADR-086: health rule recognises push-test.mattermost.com to warn the admin; never dialed". **config.go:** "PluginSettingsOldMarketplaceURL is only compared (config.go:3871) to clear a stale MarketplaceURL; never dialed". **The 3 npm files:** "P4.2.1 (Stage 2): marked/react-bootstrap forks move to our org after the ADR-058 gate". **The 13 workflows:** "P4.4.1: upstream workflow, removed with keep-workflows.txt". **dist `webapp/channels/dist/i18n/*.json` egress:** "non-English admin.email.pushServerEx placeholder shows push-test.mattermost.com as example text; never dialed; en.json uses push.example.com (ADR-086)". | the repo src scan exits 0; a planted dist catalog is suppressed | C (after 1a and 1d) |

## Edge cases (Opus test writer: `branding/tests/test_check_independence_edge.py`)
- **egress:** caught: every S1 host and `PUSH.MATTERMOST.COM`. Not caught: `docs.mattermost.com` and `example.cloud.mattermost.com`.
- **npm-git-dep:** caught: `github:mattermost/a#sha`, `git+ssh://git@github.com:mattermost/…`, a bare `mattermost/a#sha` and a lockfile `resolved` line. Not caught: a `url` field, `@mattermost/types` and `github:stickypigeon/…`.
- **uses-mattermost:** caught: `- uses: mattermost/x@sha`, the quoted form and `docker://mattermost/img`. Not caught: a commented-out line, `actions/checkout`, or a `uses:` line outside workflow files.
- **huly and giphy-key:** huly is case-insensitive. The giphy key is caught in a `.ts` file and in dist.
- **CRLF:** a hit on a CRLF line reports the right line number with no `\r`. A CRLF allowlist still parses.
- **Allowlist entries:**
  - unused entry: exit 1 with its line number;
  - a dist entry is not reported as unused in a src run;
  - blank reason, 3 or 5 fields, unknown rule or scope, or a duplicate: exit 2 with the line number.
- **Scope:**
  - not scanned: tests, testdata, i18n, `.md` and `node_modules`;
  - scanned: `server/build/Dockerfile.x`;
  - `.map` is skipped in dist;
  - zero files, or a missing `--dist`, exits 2.
- **`--root`:** report paths are relative and use POSIX slashes. The default allowlist applies only when it exists. A `G:\…` root works.
- **Binary and encoding:** a file with NUL in its first 8 KB is skipped. A Latin-1 file is still scanned without crashing.

## Heavy (CI only)
The dist build and scan; `check_no_enterprise.sh`; the Server CI run triggered by the `buildenv-tag.sh` change. Budget one fix round each for third-party dist hits and for the guards' first CI run.

## ADRs
- **101:** gate design: five rules, two scopes, a TSV allowlist with a required reason, unused entries fail, existing guards reused.
- **102:** the shipped-path scope.
- **103:** `Dockerfile.buildenv-fips` deleted (amends ADR-098).

## Deferred
- P4.6.2 and P4.6.3.
- P4.6.4: a check for the "Mattermost" mark in built artifacts (ADR-058 §11 mentions it). Asked the user.
- P4.4.1 (prune the upstream workflows and scripts) and P4.2.1 (the npm forks).
- Backlog: `server/i18n/en.json:16514` tells admins to use push.mattermost.com, and `:16559,16564` call push-test.mattermost.com "the Sticky Pigeon test push proxy", which is a wrong fact. Also the 26 locale push placeholders.
