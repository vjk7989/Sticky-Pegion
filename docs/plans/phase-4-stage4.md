# Phase 4 Stage 4: Server CI on our own repo, no Mattermost secrets (plan, 2026-12-18)

Source: `phase-4-independence.md` Stage 4, overridden by §10.11, §11 (the ADR-058 gate) and §12 E3. Written by lean-planner at 521fe396.

## Facts
- **Server CI fails at the Build Environment step.** `docker/login-action` (`.github/actions/setup-buildenv/action.yml:70-75`) needs empty DOCKERHUB secrets and runs on every non-PR event, so every job after it is skipped (run 50303118638).
- **The regular build image is pulled from Docker Hub.** `setup-buildenv:35-43` (manifest inspect) and `load-buildenv:62-66` both use `mattermost/mattermost-build-server:<tag>`, so the registry dependency is real even without a secret.
- **`server/build/Dockerfile.buildenv` is ours to build.** It is a public `golang:1.27.4-bookworm` base plus apt and Node via nvm, with no COPY, so `docker build - < file` works. `buildenv-tag.sh` prints `go1.27.4-node24.11.1`.
- **The FIPS image is private to Mattermost** (`cgr.dev/mattermost.com`, chainctl). We drop the FIPS lanes.
- **The shard runner is unavailable on the free plan.** `server-test-template.yml:62` defaults to `ubuntu-latest-8-cores`; use `ubuntu-latest`.
- **All test services are public.** They come up through compose, and fork-verify already runs that compose green.
- **Mattermost-only workflows never run here** (`repository_owner == 'mattermost'`): `server-ci-artifacts.yml`, `sentry.yaml` and `build-server-image.yml`. They are deleted. Two guards read `server-ci-artifacts.yml`: `check_dockerfile.sh:39,281-344` and `check_package_names.sh:32,287-346`.
- **No actionlint or yamllint locally.** Python with pyyaml is available.

## Route
- **Chosen (B):** build `Dockerfile.buildenv` inside the run as `localhost/sp-build-server:<tag>` and pass it between jobs as the existing artifact. load-buildenv builds the image itself when the artifact is missing. No registry, no secrets. Because the name starts with `localhost/`, a missing image fails loudly instead of being pulled from Docker Hub.
- **Rejected (A):** host `setup-go` plus `services:`. It changes about 8 files and drifts in behaviour.
- **Deferred (C):** a GHCR image cache under the user's account.

## Sub-tasks
Paths are relative to the repo root. Use LF line endings. gh calls need `GH_TOKEN=$(gh auth token -u vjk7989)`. All developers work in place on master, because the file sets don't overlap. Developers don't commit.

**Contract:** after the merge, no caller passes `secrets:` to server-test-template, mmctl-test-template or server-ci-report, and none of the three declares any.

| ID | Files | Exact edit | Verify (failing form) | Dev |
|---|---|---|---|---|
| P4.4.2a | `.github/actions/setup-buildenv/action.yml`, `.github/actions/load-buildenv/action.yml`, `server/build/Dockerfile.buildenv-fips` (comment only), delete `.github/workflows/build-server-image.yml` | **setup:** delete input `dockerfile-fips` (:15-18). Keep constants `image=localhost/sp-build-server`, `artifact=buildenv-image`, `tmpdir=/tmp/buildenv-save`. Delete the "Resolve regular image" step (:35-43) and the `if: needs-build` lines (:45, :53, :63). Delete :69-115 (FIPS). New description: "Builds the build image from server/build/Dockerfile.buildenv (public golang base, no registry) and uploads it as an artifact for later jobs." **load:** keep the `BUILDENV_ARTIFACT` and `BUILDENV_TMPDIR` constants. Add a first step `Refuse FIPS` (`if: inputs.fips-enabled == 'true'`, run: `echo "::error::No FIPS build image in Sticky Pigeon (ADR-098)"; exit 1`). Download (no fips `if`), then load with `if: steps.download.outcome == 'success'`. New step `Build buildenv (no artifact in this run)`, `if: steps.download.outcome != 'success'`, env `TAG: ${{ inputs.build-server-tag }}`, run: `docker build -t "localhost/sp-build-server:${TAG}" - < server/build/Dockerfile.buildenv`. Delete the fips download/load steps (:43-54). Resolve always echoes `image=localhost/sp-build-server:${TAG}`. Fix the output description (:19). **fips Dockerfile:6** reads `# Load the system FIPS provider config in /etc/ssl, instead of the toolchain's /etc/ssl-3.6.0 opt-in`. | yaml parse of both actions; `! grep -nE "mattermost/mattermost-build-server\|docker/login-action\|setup-chainctl\|CHAINCTL\|fips-image\|manifest inspect"` on both; `localhost/sp-build-server` in setup, and at least 2 in load; no `Dockerfile.fips` in the fips file; build-server-image.yml gone; `bash server/build/buildenv-tag.sh` | 1 |
| P4.4.2f | `server/build/check_dockerfile.sh`, `server/build/check_package_names.sh` | **dockerfile:** delete `WF=` (:39), and the block from `if [ ! -f "$WF" ]; then` (:281) to its outer `fi`. Rename the AC5 header (:268) to `FIPS and preview images gone.` **package_names:** delete `WF=` (:32). Replace AC4 (:287-346) with only the "no workflow names a mattermost-* release package" grep (:297-301) as its own `if … bad … else ok … fi`. The comment at :349 says `build/Dockerfile untars PACKAGE`. | `cd server && sh build/check_dockerfile.sh && sh build/check_package_names.sh && ! grep -n "server-ci-artifacts\|\$WF" build/check_dockerfile.sh build/check_package_names.sh` | 1 |
| P4.4.2b | `.github/workflows/server-ci.yml`; delete `server-ci-artifacts.yml` and `sentry.yaml` | Delete header lines :2 and :4, :30 (`id-token`), :33 (`gomod-changed`), :49-54 (go.mod changed-files) and :75-78 (env). Insert before "Setup build environment" a step named `Check Server CI independence`, with `working-directory: server/` and `run: sh build/check_server_ci.sh`. Delete :191-192 (secrets), :199 (enablecoverage), :201 (`fips-enabled: false`), :219-257 (FIPS shards and merge), :275, and :276-296 (mmctl FIPS). In ci-complete set `if: always()`, with needs buildenv, merge-postgres-test-results, test-mmctl and build-mattermost-server, and drop the FIPS comment at :339-342. Delete :384-387 (report secrets) and :395-442 (ci-artifacts, ci-sentry). | yaml parse; `! grep -nE "secrets\.\|CHAINCTL\|id-token\|server-ci-artifacts\|sentry\|gomod-changed\|fips-enabled\|-fips"`; the check step is present; both files gone | 2 |
| P4.4.3 | `.github/dependabot.yml`, new `.github/CODEOWNERS` | Drop `reviewers` (:4-5) and keep the github-actions block. Add `gomod` at `/server` and `npm` at `/webapp`: weekly, monday, `open-pull-requests-limit: 5`, one group `patterns: ["*"]`, same cooldown. gomod ignores `github.com/mattermost/mattermost/server/public`. CODEOWNERS: `* @vjk7989`. | python asserts the ecosystems are [github-actions, gomod, npm] and each limit ≤5; no `mattermost/core`; `grep -qx "\* @vjk7989" .github/CODEOWNERS` | 2 |
| P4.4.2c | `.github/workflows/server-test-template.yml`, `mmctl-test-template.yml`, `server-ci-report.yml`; delete `.github/actions/save-junit-report-tms/` | **test-template:** :59 reads `(default: ubuntu-latest)` and :62 `default: "ubuntu-latest"`. Delete the secrets block (:68-76), login (:101-108) and Codecov (:280-287). **mmctl:** delete secrets (:25-33), login (:52-58) and Zephyr (:125-131). **report:** delete secrets (:27-33) and :138-265 (webhooks, to EOF). `git rm -r` the action dir. | yaml parse of the 3 files; `! grep -niE "secrets\.\|docker/login-action\|codecov\|ubuntu-latest-8-cores\|zephyr\|WEBHOOK\|mattermost\.com"`; action dir gone | 3 |
| P4.4.7a | `e2e-tests/playwright/lib/src/server/default_config.ts:127`, `e2e-tests/cypress/tests/support/api/{cloud,on_prem}_default_config.json` | Set the Giphy key value to an empty string. | `! git grep -q s0glxvzVg9azvPipKxcPLpXV0q1x1fVP`; both JSON files parse | 3 |
| P4.4.2d | `.github/workflows/server-ci-weekly.yml`, `i18n-ci-pr.yml`, `i18n-ci-template.yml` | **weekly:** delete :10-11 and :60-98 (FIPS). **i18n-pr:** delete :31 (`id-token`) and :33-35 (secrets). **i18n-template:** delete :6-12 (leave a bare `workflow_call:`) and :54-57 (env). | yaml parse of the 3 files; `! grep -nE "secrets\.\|DOCKERHUB\|CHAINCTL\|id-token\|fips-enabled: true"` | 4 |
| P4.4.2e | new `server/build/check_server_ci.sh` (POSIX sh, style of `check_no_prepackaged_plugins.sh`; exit 2 outside `server/`) | **Covered files (C):** workflows server-ci, server-test-template, server-test-merge-template, mmctl-test-template, server-ci-report, server-ci-cache-warm, server-ci-nightly-race, server-ci-weekly, i18n-ci-pr and i18n-ci-template; actions setup-buildenv, load-buildenv, run-in-buildenv and restore-go-cache. **Checks:** (1) all of C exist; (2) server-ci-artifacts.yml, sentry.yaml, build-server-image.yml and actions/save-junit-report-tms are absent; (3) a denylist over C: `uses: *mattermost/`, `mattermostdevelopment`, `mattermost/mattermost-build-server`, `mattermost\.com`, `secrets\.(DOCKERHUB_\|CODECOV_TOKEN\|MM_E2E_ZEPHYR\|WEBHOOK_\|PR_BUILDS_\|WIZ_\|MM_SERVER_SENTRY_)`, `CHAINCTL\|setup-chainctl\|cgr\.dev/mattermost`, `docker/login-action`, `ubuntu-latest-8-cores`, `repository_owner == 'mattermost'`; (4) `localhost/sp-build-server` in both build-env actions, and load contains `docker build` from `server/build/Dockerfile.buildenv`; (5) the Dockerfile.buildenv FROM starts with `golang:`; (6) python+pyyaml: every file in C parses, and for each `uses: ./.github/workflows/X.yml` the caller's `secrets:` keys ⊆ X's declared secrets and its `with:` keys ⊆ X's inputs. Prints `check_server_ci: OK`. | before the merge: red, with ≥5 FAIL lines; after the merge: `cd server && sh build/check_server_ci.sh` | 4 |
| P4.4.R | **HEAVY.** Commit one sub-task per commit, push `ci/p4-stage4`, run `gh workflow run server-ci.yml --ref ci/p4-stage4` | Server CI and fork-verify both report `success`. Expect fix rounds: check-style, check-generated and vet-api have never run in this fork. Each red job gets its own root-cause fix plan; never skip a job. | `gh run list -w "Server CI" -b ci/p4-stage4 -L1 --json conclusion -q '.[0].conclusion'` | Haiku |

## Edge cases (test writer)
- **Guard 2e plants**, each of which must turn the guard red:
  - each denylist pattern, including on a CRLF line and inside a YAML comment;
  - a caller passing an undeclared `CODECOV_TOKEN` or an undeclared `with:` key;
  - a covered file deleted;
  - `sentry.yaml` re-added;
  - different image names in the two actions;
  - `FROM cgr.dev/...` in Dockerfile.buildenv;
  - an empty covered file.
- **Guard 2e environment:** run from the repo root gives exit 2; a python without pyyaml gives red.
- **Guards 2f:** stay green whether or not `server-ci-artifacts.yml` exists, and a `mattermost-team-linux-` name still turns check_package_names red.
- **Actions and YAML:**
  - `buildenv-tag.sh` output is unchanged;
  - `fips-enabled: true` hits the Refuse step first;
  - a bare `workflow_call:` parses as null and is accepted.

## Risks and rollback
- **Jobs that have never run here:** budgeted as fix rounds. Server CI is red today, so nothing regresses.
- **Image build cost:** +3-5 min per run, and the artifact is about 0.5 GB.
- **Rollback:** `git revert` the Stage 4 commits. Fork-verify stays the stand-in gate.

## ADRs
- **098:** Server CI builds its image in the run (no registry). The FIPS, Codecov, Zephyr, flaky-webhook and Sentry lanes are dropped. Shards run on `ubuntu-latest`.
- **099:** `server-ci-artifacts.yml`, `sentry.yaml` and `build-server-image.yml` are deleted, and the workflow halves of two guards are removed (amends ADR-093). P4.4.4 `release.yml` re-checks the `PACKAGE` contract.
- **100:** dependabot has no reviewers. CODEOWNERS is `* @vjk7989` until the org move. The `server/public` module is ignored in gomod updates.

## Deferred
- **Org gate (ADR-058):** release to org GHCR (P4.4.4), rulesets (P4.5.5), org secrets and signing, the org CODEOWNERS.
- **P4.4.7b:** e2e image paths. They move with P4.4.4, because our image isn't published yet.
- **P4.4.1:** prune the other upstream workflows; `keep-workflows.txt`.
- Also: delete `Dockerfile.buildenv-fips`; route C (GHCR cache); P4.4.5 desktop and mobile.
