# Tooling map: everything except server/ and webapp/

Verified against the working tree (master, clean). Paths are relative to the repo root.

## 1. Root files

| File | Purpose |
| --- | --- |
| `AGENTS.md` | Agent rules; imports `server/AGENTS.md` and `e2e-tests/playwright/AGENTS.md`. Covers i18n (edit only `en.json`), PR template rules, issue filing, review-bot replies, ABAC (read `../enterprise/abac/rules/`, a sibling repo not in this tree). |
| `CONTRIBUTING.md` | Short pointer to the Mattermost contribution guide on docs.mattermost.com. `api/CONTRIBUTING.md` covers API spec rules. |
| `mise.toml` | mise toolchain: `node = 24.11.1` only (must match `.nvmrc`; CI does not read it). |
| `.nvmrc` | Node `24.11.1`. |
| `.gitmodules` | One submodule, see section 9. |
| `.gitpod.yml` | One line: `mainConfiguration` points at `mattermost/mattermost-gitpod-config`. |
| `enable-claude-docs.sh` | Copies each `CLAUDE.OPTIONAL.md` to a gitignored `CLAUDE.md`. Re-running overwrites local edits. Example: `e2e-tests/playwright/CLAUDE.OPTIONAL.md`. |
| `.coderabbit.yaml`, `.editorconfig`, `.yamllint`, `CODEOWNERS` | Review-bot config, editor style, YAML lint config, owners. |
| `CHANGELOG.md`, `SECURITY.md`, `LICENSE.*`, `NOTICE.txt` | Metadata and legal. |

| `verify/` | 100x phase-end invariants (ADR-083): `ledger.tsv` (one row per check), `r1_branding` … `r5_fonts` `.check.mjs` (Phase 3b R1–R5) and `s1_egress`, `s1_no_enterprise`, `s1_no_giphy_key`, `s1_packaging` (Phase 4 Stage 1), `s3_module_path` (Phase 4 Stage 3, id `s3-module-path`), `edits/` planted bugs, `red/` and `mutation/` evidence. Run `100x verify run` or `node verify/<row>.check.mjs`. `.100x/` is local and git-excluded. |
## 2. api/ (OpenAPI spec)

| Path | Purpose |
| --- | --- |
| `api/v4/source/*.yaml` | Hand-written spec, one file per resource (users, teams, channels, posts, ...). `introduction.yaml` is the header. |
| `api/v4/html/` | Built output; the merged YAML goes to `api/v4/html/static/mattermost-openapi-v4.yaml`. |
| `api/playbooks/` | `extract.js`, `merge-definitions.js`, `merge-tags.js`, `tags.yaml`: pull and merge the Playbooks plugin spec. |
| `api/server/` | Small Go module (`main.go`) that serves the built spec. |
| `api/Makefile`, `package.json`, `README.md`, `CONTRIBUTING.md` | Build and authoring rules. |

How the API docs are built: `make build` in `api/` runs `build-v4`. It first runs `node_modules` and `playbooks`. It then concatenates `merged-tags.yaml` (or `introduction.yaml` if the playbooks merge is absent) and every `v4/source/*.yaml` into the single OpenAPI YAML. The lint and validation run through npm scripts in `api/package.json`. The workflow `.github/workflows/api.yml` runs on push and PR. The Go vet analyzer `tools/mattermost-govet/openApiSync` checks that handlers and spec agree.

The published docs site (Docusaurus) is separate: `docs/site/scripts/build-openapi.mjs` and `docs/api/index.mdx`.

## 3. e2e-tests/

| Path | Purpose |
| --- | --- |
| `e2e-tests/README.md` | Docker Compose flow (Cypress; Playwright used it earlier). |
| `e2e-tests/Makefile` | Targets: `run` (generate-server, start-server, run-test), `run-specs`, `start-server`, `stop-server`, `restart-server`, `start-dashboard`, `report`, `cloud-init`, `fmt`. |
| `e2e-tests/.ci/` | Shell glue: `server.generate.sh`, `server.start.sh`, `server.run_playwright.sh`, `server.run_cypress.sh`, `dashboard.*`, `report.*`. |
| `e2e-tests/cypress/` | Cypress suite: `cypress.config.ts`, `run_tests.js`, `run_test_cycle.js`, `generate_test_cycle.js`, `save_report.js`. |
| `e2e-tests/playwright/` | Playwright suite (primary). |
| `playwright/specs/`, `upgrade-specs/` | Test specs; the upgrade-path project is separate. |
| `playwright/lib/` | Fixtures and helpers: `src/test_fixture.ts`, `src/server/feature_flags.ts`, `default_config.ts`, `migrations.ts`, `test_config.ts`. |
| `playwright/playwright.config.ts`, `playwright.testcontainers-up.config.ts` | Config; the second one boots a Testcontainers server. |
| `playwright/sample.env`, `global_setup.ts`, `mock_file_server.js`, `mock_libre_translate.js`, `report.webhookgen.js` | Env template, setup, mocks, report webhook. |
| `playwright/docs/`, `CLAUDE.OPTIONAL.md`, `script/` | Test-writing docs, optional agent notes, lint and post-install scripts. |

Playwright rules from `e2e-tests/playwright/AGENTS.md`:
- One worker per server (`PW_WORKERS=1`). Never use parallel mode. CI parallelizes with many servers.
- `pw.ensureFeatureFlag(...)` restarts the server. Call it inside each test body, and keep one flag combination per spec file.
- The fixture resets the server env before each spec file and resets config and roles before each test (`resetConfigAndRoles`). Restore any other setting to the value you found, using `restore()` in a `finally` block.
- Scheme specs need `pw.ensurePhase2MigrationCompleted()`.
- Use `pw.ensureLicense()` then `pw.skipIfNoLicense()`.
- `setupFileServer()` goes at describe scope.

How to run Playwright locally:
1. `cd e2e-tests/playwright && npm install`. The `postinstall` hook runs `script/post_install.sh` and builds the workspaces.
2. Copy `sample.env` to `.env`. The server comes from Testcontainers (Docker required). Check `README.md` there for the current flow.
3. Smoke run: `npm run test:smoke` (chrome, `@smoke`). Full run: `npm test`. CI variant: `npm run test:ci`.
4. Checks: `npm run check` (eslint, prettier, tsc, test-docs lint).
5. Cypress or the Docker Compose flow: `make` from `e2e-tests/` (needs docker, docker-compose, make, git, jq, node). `make run-specs` runs specific specs.

## 4. i18n/

| Path | Purpose |
| --- | --- |
| `i18n/README.md` | How translation runs work; contributors edit only English. |
| `i18n/AGENTS.md` | Brief for the translating agents. |
| `i18n/glossary/` | `README.md` plus one `<locale>.json` per language (about 30, plus `en.json`). |
| `i18n/scripts/` | `check_changes.mjs` (CI: blocks `i18n/baseline.json` edits off `translations/*` branches; checks translation runs and en.json descriptions), `check_glossary.mjs`, and their tests. |
| `i18n/style.json`, `baseline.json`, `eslint.config.mjs` | Style rules, baseline snapshot, lint config. |

Catalogs live elsewhere: `server/i18n/*.json` and `webapp/channels/src/i18n/*.json`. Server: `make i18n-extract` regenerates `en.json`. Translation runs use `.claude/skills/translate-i18n`.

## 5. tools/

| Path | Purpose |
| --- | --- |
| `tools/README.md` | Index. |
| `tools/mattermost-govet/` | Custom go vet analyzers (about 25: structured logging, `appErrorReturn`, `rawSql`, `openApiSync`, `noSelectStar`, `wraperrors`, ...). Own go.mod, Makefile. |
| `tools/mmgotool/` | CLI for i18n checks (`mmgotool i18n ...`). Install: `go install github.com/mattermost/mattermost/tools/mmgotool`. |
| `tools/sharedchannel-test/` | Integration tester for shared-channel sync (posts, reactions, membership, HA). |

CI: `.github/workflows/tools-ci.yml`.

## 6. docs/

| Path | Purpose |
| --- | --- |
| `docs/main/` | User docs in MDX: administration, deployment, end-user, integrations, security, product-overview, recipes, use-case, get-help. |
| `docs/develop/` | Developer docs (`contribute`, `integrate`). |
| `docs/api/` | `index.mdx` and `examples.mdx` for the API reference. |
| `docs/site/` | Docusaurus app (`docusaurus.config.ts`, `sidebars/`, `src/`, `static/`, `scripts/` with the build and link checkers). |
| `docs/scripts/` | `build-offline-bundle.py`, README. |
| `docs/styles/Mattermost` | Prose-lint (Vale style) rules. |
| `docs/vendor/mattermost-plugin-agents` | Empty submodule dir (see section 9). |
| `docs/codebase-map/` | Created for these maps. |

## 7. .github/

Templates: `PULL_REQUEST_TEMPLATE.md`; `ISSUE_TEMPLATE/bug_report.yml` and `documentation_issue.yml`.
Other: `actions/` (composite actions: `setup-buildenv`, `run-in-buildenv`, `webapp-setup`, `restore-*-cache`, `e2e-status-lanes`, ...), `scripts/` (changelog, migration and e2e helper scripts with tests), `prompts/` (AI doc and review prompts), `codeql/`, `dependabot.yml`, `codecov.yml`, `e2e-status-lanes.json`, `e2e-tests-workflows.md` (E2E workflow overview), `holopin.yml`.

### Workflows (62 files in `.github/workflows/`)
Fork column: OK = runs on a fork with no Mattermost secrets; FAIL/SKIP = needs secrets, or is guarded to `mattermost/mattermost`.

| Workflow | Purpose | Fork |
| --- | --- | --- |
| `server-ci.yml` | Main server CI: guard, lint, vet, generated files, 4 Postgres shards, mmctl, build | Runs green (ADR-098). Build image is built in the run from `server/build/Dockerfile.buildenv` as `localhost/sp-build-server`; no secrets. Guard step `server/build/check_server_ci.sh` (harness `check_server_ci_test.sh`). |
| `independence.yml` | Independence: job `static` runs the `branding/check_independence.py` unit tests and scan; job `guards` runs `check_no_enterprise.sh`, `check_no_prepackaged_plugins.sh`, `check_package_names.sh` (Go, make, python+pyyaml). `webapp-ci.yml` `build` also runs `check_independence.py --dist webapp/channels/dist` | Runs green on a fork (no secrets) |
| `server-test-template.yml`, `server-test-merge-template.yml`, `mmctl-test-template.yml` | Reusable test jobs | Run inside server-ci on `ubuntu-latest`; no secrets, Codecov or Zephyr (ADR-098). |
| (deleted) `server-ci-artifacts.yml`, `sentry.yaml`, `build-server-image.yml` | Mattermost-only upload, Sentry and image publishing | Removed (ADR-099). |
| `server-ci-report.yml`, `server-image-check.yml` | Test report publishing (webhooks removed) | report runs; image-check unchanged |
| `server-ci-weekly.yml`, `server-ci-nightly-race.yml`, `server-ci-cache-warm.yml` | Scheduled test, race and cache jobs | No FIPS lanes; load-buildenv builds the image when no artifact exists (ADR-098). |
| `webapp-ci.yml`, `webapp-ci-cache-warm.yml` | Webapp lint, typecheck, jest; cache warm | OK (CODECOV_TOKEN upload is optional) |
| `tools-ci.yml` | Tools build and test | OK |
| `api.yml` | OpenAPI lint and build | OK |
| `yamllint.yml` | YAML lint | OK |
| `config-change-checker.yml`, `changelog-link-check.yml`, `changelog-scripts-test.yml` | Config diff check; changelog checks | OK |
| `i18n-ci-pr.yml`, `i18n-ci-template.yml` | i18n checks | Uses DOCKERHUB_*; FAIL on Docker Hub login |
| `build-server-image.yml` | BuildEnv image build | FAIL (DOCKERHUB_*) |
| `docker-push-mirrored.yml` | Push mirrored images | SKIP (repo guard; DOCKERHUB_DEV_*) |
| `codeql-analysis.yml`, `scorecards-analysis.yml` | Security scans | CodeQL is repo-guarded; scorecards needs SCORECARD_READ_TOKEN |
| `pluginapi-testhelper-ci.yml` | Plugin API test helper CI | Needs MM_E2E_TEST_LICENSE_ONPREM_ENT; licensed tests fail or skip |
| `e2e-tests-ci.yml`, `e2e-tests-on-merge.yml`, `e2e-tests-on-release.yml` | E2E entrypoints (dispatch) | Manual only. Need MM_E2E_* secrets and a license. FAIL |
| `e2e-tests-playwright*.yml`, `e2e-tests-cypress*.yml`, `e2e-tests-playwright-rolling-upgrades*.yml`, `e2e-tests-lane-result.yml` | Reusable E2E lanes and results | FAIL without MM_LICENSE, REPORT_WEBHOOK_URL, CWS_*, ANTHROPIC_API_KEY |
| `e2e-tests-check.yml`, `e2e-tests-status-wiring.yml`, `e2e-tests-verified-label.yml`, `e2e-tests-override-status.yml`, `e2e-tests-rerun.yml`, `e2e-tests-autofix-on-merge.yml` | PR gating, status and label wiring, reruns, Cursor autofix | Check and wiring run; verified-label and autofix need webhooks and are not useful on a fork |
| `e2e-ci-cache-warm.yml`, `e2e-ci-cache-warm-cypress-deps.yml` | E2E dependency caches | OK |
| `claude.yml` | Claude Code on comments | FAIL (ANTHROPIC_API_KEY) |
| `docs-ci.yaml`, `docs-ime-render.yml`, `docs-editor-review-label.yml` | Docs lint and build | CI OK |
| `docs-preview*.yml`, `docs-preview-fork.yml` | PR docs preview on AWS | FAIL (AWS_DOCS_PR_PREVIEW_*) |
| `docs-gap.yml`, `docs-review.yml`, `docs-writer-merged-pr.yml`, `docs-needed-reminder.yml` | AI docs gap, review and writer; reminders | FAIL/SKIP (ANTHROPIC_API_KEY, DOCS_AI_APP_PRIVATE_KEY; reminder is repo-guarded) |
| `generate-changelog.yml` | Scheduled changelog generation | SKIP (repo guard; keys) |
| `migration-automation.yml` | DB migration review and release notes (AI) | FAIL (ANTHROPIC_API_KEY) |
| `pr-test-analysis.yml`, `pr-test-analysis-override.yml` | AI PR test analysis | FAIL/SKIP (ANTHROPIC_API_KEY, GH_TOKEN, hub webhook) |
| `conflicts-babysit.yml` | Merge conflict automation via Cursor webhook | SKIP (repo guard) |
| `sentry.yaml` | Sentry upload (reusable) | FAIL (SENTRY_*) |
| `tag-public-module.yaml` | Tag `server/public` module (dispatch) | Manual only |

Secrets that will fail on a fresh fork: DOCKERHUB_USERNAME/TOKEN, DOCKERHUB_DEV_*, CODECOV_TOKEN (upload only), AWS PR builds and docs-preview keys, WIZ_DEVOPS_*, SENTRY_*, MM_E2E_* (license, dashboard, CWS, webhook, Zephyr), MM_LICENSE, ANTHROPIC_API_KEY, CURSOR_* webhooks, WEBHOOK_* flaky-test hooks.
Note: this list of repo guards was found by grep for `github.repository ==` and `repository_owner ==` in 9 workflows. Check each job before relying on it.

## 8. .claude/ and .cursor/

| Path | Contents |
| --- | --- |
| `.claude/agents/` | `i18n-describer.md`, `i18n-glossary.md`, `i18n-translator.md` |
| `.claude/skills/translate-i18n/SKILL.md` | The translation-run recipe |
| `.cursor/README.md`, `cursor.md`, `Dockerfile`, `environment.json` | Cursor Cloud Agent environment. `cursor.md` is materialized as `.cursor/AGENTS.md` at start. |
| `.cursor/scripts/` | `cloud-agent-install.sh`, `cloud-agent-start.sh`, `cloud-agent-lib.sh`, `super-env.sh` |

## 9. Local dev prerequisites

- Go: `go 1.27.4` (from `server/go.mod`).
- Node: `24.11.1` (`.nvmrc`, `mise.toml`). npm 11.6.2 comes with it.
- Also needed: Docker with Compose, make, git, jq. Server tests also use xmlsec1 (per `.cursor/README.md`).
- Run `make setup-go-work` (via the make targets) to create `server/go.work`.
- Compose files: `server/build/docker-compose.yml` and `docker-compose.common.yml`; `server/docker-compose.yaml` and `docker-compose.makefile.yml` (the one used by `make start-docker`); `docker-compose.pgvector.yml`.
- Services (common file): postgres, minio, azurite, inbucket (mail), openldap, elasticsearch, opensearch, redis, dejavu, keycloak, prometheus, grafana, loki, otel-collector, ingress-sharedsecret. The makefile file adds `mm-test`. `docker-compose.yaml` lists the same set without azurite, loki and otel-collector in its first ten entries (I did not read the whole file).

## 10. Submodules

`.gitmodules` has one entry: `docs/vendor/mattermost-plugin-agents`, URL `https://github.com/mattermost/mattermost-plugin-agents.git`, branch `master`. The directory exists but is empty (0 entries), so the submodule is not initialized. Run `git submodule update --init` to fetch it.
