# Phase 3 H14: AI assistant (Agents fork + workbench tools)

Branch `ci/h14-ai` (from master 1bcd7a3d). Server paths are relative to `workbench/server/`. Fork paths are relative to `G:/saas-run/agents` (set up like `G:/saas-run/calls`).

## 1. Research summary (2026-12-21, upstream v2.16.0)

- **Version.** Newest mattermost-plugin-agents is v2.16.0 (2026-12-17); releases are about weekly. `plugin.json`: `id: mattermost-ai`, `min_server_version: 12.0.0` (ours is 12.3.0). Go module `github.com/mattermost/mattermost-plugin-agents/v2`, go 1.27.4, pins a newer `server/public`. Node 24.11.
- **Plugin id.** Core hard-codes `mattermost-ai` (`server/channels/app/agents.go`, `agents_bridge.go`, webapp `constants.tsx`, `product_rail.tsx`, `agents_settings.tsx`), so the id stays (as Calls, ADR-136).
- **Licence.** Main code Apache-2.0. `enterprise/` and `LICENSE.enterprise` are Mattermost Source Available (E20) code we may not redistribute. All gates go through `enterprise.LicenseChecker` (`Level`, `Allows`, `Check`, `AgentLimit`, `ServiceLimit`). Unlicensed: 1 agent, 1 LLM service, no remote or plugin MCP (`handleMCPRegister` blocked), no state-changing tools, no tool policies. Without a replacement package workbench tools cannot work. About 60 test files reference licence levels.
- **Mattermost-hosted calls.** No Rudder/Segment. `telemetry/` is OpenTelemetry to an admin-set OTLP endpoint. Hard-coded URLs are admin-chosen third-party presets plus fixtures; one fixture hit (`channels/developers_webapp.json`, community.mattermost.com). Upstream workflows use `mattermost/actions/*` and are deleted. No git dependencies on Mattermost repos (npm registry only).
- **Providers** (bifrost): openai, openaicompatible (Ollama, vLLM, LM Studio), azure, anthropic, bedrock, gemini, vertex, cohere, mistral, scale, north. Nothing configured by default.
- **Plugin MCP.** Another plugin registers with `POST /plugins/mattermost-ai/bridge/v1/mcp/register` `{name, path, enabled, default_tool_policies}`; Agents calls `/{pluginID}{path}` through PluginHTTP with `X-Mattermost-UserID`. Upstream helper `external/pluginmcp` (Apache, ~550 lines, `modelcontextprotocol/go-sdk v1.8.0`). Tool policies: `ask`, `auto_run_in_dm`, `auto_run_everywhere`.
- **Identity on our core** (`server/channels/app/plugin_requests.go:105-113,202`): inter-plugin requests carry `Mattermost-Plugin-ID` set by core (client value deleted). The workbench trusts `X-Mattermost-UserID` only when `Mattermost-Plugin-ID == mattermost-ai`; `requireUser` would reject these calls, so `/mcp` has its own check.
- **Build.** `CGO_ENABLED=0` for linux, darwin and windows-amd64, so unlike Calls it may run on the local Windows preview (spike confirms).
- **LangBot** (Apache-2.0, Python): separate bot service, community Mattermost adapter, no in-app UI, own deployment. Not adopted; the workbench MCP server could serve it later (backlog).

## 2. Decisions

| # | Question | Decision |
|---|---|---|
| G1 | Approach | **User: fork Agents v2.16.0**, workbench tools as a plugin MCP server |
| G2 | Fork location | Default (Calls precedent, ADR-136): new public `vjk7989/Sticky-Pegion-Agents` |
| G3 | Replacement licence level | **User: fixed Enterprise**; Enterprise Advanced off |
| G4 | Providers | Default: keep all upstream types, none configured |
| G5 | First tool set | **User: Tracker read-only** `search_issues`, `get_issue` |
| G6 | Admin opt-in | **User: registered disabled; admin enables** |
| G7 | Tool approval | **User: `auto_run_in_dm`** (asks elsewhere; admin can change per tool) |

Defaults (no user decision): pin v2.16.0, no upstream tracking; manual admin upload of the release tar (nothing prepackaged, P4.1.2); no workbench UI in H14; CI smoke test with a fake OpenAI-compatible server and no real keys; every tool acts as the requesting user via `requireTeamMember` (`permissions.go:23`).

Privacy: only the admin-configured provider receives data: the DM or pane conversation plus tool results (issue key, title, status, project name, assignee username, link; `get_issue` adds the description capped at 4,000 runes).

## 3. H14.0 spike (gates everything)

1. Local build: `go build` (windows and linux) and `npm ci && npm run build` in a throwaway v2.16.0 copy; time and memory; decide local vs fork-CI verify.
2. Activation on the local 12.3 preview: activates, migrations apply, no missing plugin API methods.
3. Test churn with a throwaway fixed-Enterprise checker: list failing tests in batches of ≤5 files.
4. Rebrand list: user-visible "Mattermost" strings in `webapp/src` and `i18n/en.json`; `plugin.json` URLs; what `developers_webapp.json` is for.
5. Fake server spec: path bifrost calls for openaicompatible, streaming, `/v1/models` on save, `tool_calls` response shape.
6. Does the LLM client follow `AllowedUntrustedInternalConnections`?
7. Plugin MCP path: `X-Mattermost-UserID` arrives and `Mattermost-Plugin-ID == mattermost-ai`.
8. Provisioning API for the smoke test (service, agent, enabling a plugin MCP server).
9. Independence: Calls fork checker over the tree after deleting upstream workflows; target 0 unexplained hits.

No-go: plugin fails to activate on 12.3, or test churn above ~15 files → report to the user with fallback G1(b) (H14.1–H14.3 still apply).

## 4. Verify commands

| Key | Command |
|---|---|
| V-FORK | `cd /g/saas-run/agents && nice -n 19 go build ./... && nice -n 19 go test ./enterprise/... ./agents/... ./api/... ./mcp/... -count=1` (or fork CI if the spike rules out local builds) |
| V-FORK-IND | `cd /g/saas-run/agents && python scripts/check_independence.py` |
| V-WB | `cd /g/saas-run/mattermost/workbench/server && nice -n 19 go vet ./ && nice -n 19 go test ./ -run 'TestAgentsMCP\|TestAITools' -count=1` |
| V-SMOKE-LINT | `cd /g/saas-run/mattermost/e2e-tests/agents-smoke && node --check smoke.mjs && node --check fake_llm.mjs && bash -n provision.sh` |
| V-SMOKE | agents-smoke workflow run on `ci/h14-ai`, `gh run watch --exit-status` |
| V-IND | `python -m pytest branding/tests -q && python branding/check_independence.py` |
| V-MAP | `grep -c "agents_mcp.go\|ai_tools.go\|agents-smoke" docs/codebase-map/workbench.md` (≥3) |

## 5. Sub-tasks

Fork track (`vjk7989/Sticky-Pegion-Agents`, checkout `G:/saas-run/agents`):

| ID | Dev | Size | Files | AC | Verify |
|---|---|---|---|---|---|
| H14.F1 | orch | S | import v2.16.0; delete `.github/workflows/*`, `LICENSE.enterprise` | not pushed until F2 green; first pushed commit has no Source Available files (Calls 5b4c48e pattern) | `git status` |
| H14.F2 | A | L | `enterprise/license.go`, `license_test.go`, `enterprisetest/checker.go`, `enterprise/LICENSE` (deleted) | clean-room Apache package, same exported API as call sites; `NewLicenseChecker` reports the G3 level; nil checker is Unlicensed; `CheckerAt`/`StubLicense` keep signatures; builds | V-FORK |
| H14.F2b..n | A | M each | spike item 3 batches | below-G3 "denied" tests become "allowed"; above-G3 still denied; nothing deleted or skipped | V-FORK |
| H14.F3 | B | M | `plugin.json`, `README.md`, `i18n/en.json`, webapp strings (≤5) | URLs → vjk7989 fork; visible "Mattermost" → "Sticky Pigeon"; id stays `mattermost-ai`; licence notices kept | plugin.json assert |
| H14.F4 | B | S | `scripts/check_independence.py`, `scripts/independence_allowlist.tsv` (from Calls) | 0 hits, each allowlist entry reasoned | V-FORK-IND |
| H14.F5 | A | S | `.github/workflows/build.yml` (from Calls) | checker + `go test ./enterprise/...` + `make dist`; release on `v*` tags; no `mattermost/*` actions | fork CI |
| H14.F6 | orch | S | tag `v2.16.0-sp.1` | release asset `mattermost-ai-2.16.0-sp.1.tar.gz` | `gh release view` |

Main repo:

| ID | Dev | Size | Files | AC | Verify |
|---|---|---|---|---|---|
| H14.1 | C | M | `agents_mcp.go` (new), `go.mod`, `go.sum` | adapted from upstream `pluginmcp` (Apache header kept), one file; 403 unless `Mattermost-Plugin-ID == mattermost-ai`; empty user → tool error, no data; registers `enabled:false` (G6) and `auto_run_in_dm` (G7); dep `modelcontextprotocol/go-sdk v1.8.0` | `go build ./ && go vet ./` |
| H14.2 | C | L | `ai_tools.go`, `ai_tools_test.go` | `search_issues{query}` over the caller's teams (`requireTeamMember` each), `p.search.SearchIssues`, merged, cap 20, fields key/title/status/project/URL; `get_issue{key}` via `GetIssueByKey` in the caller's teams only, adds assignee username and description capped at 4,000 runes; no store writes; nil store → "workbench is not ready"; empty input rejected | V-WB |
| H14.3 | D | M | `api.go`, `plugin.go`, `agents_mcp_test.go` | root `/mcp` next to the webhooks, outside `/api/v1`; `OnActivate` starts registration after migrate; tests for wrong/missing plugin id, empty user, member result, reregister header | V-WB |
| H14.4 | B | M | `e2e-tests/agents-smoke/{package.json,provision.sh,smoke.mjs,fake_llm.mjs}` (from calls-smoke) | fake OpenAI-compatible server (turn 1 tool call, turn 2 echo, logs bodies); provision admin, user A (member), user B (other team), project + issue, service + agent, enable workbench MCP; smoke asserts both plugins active unlicensed, server registered+enabled, A's DM reply has the issue key, B gets no issue data, fake log has the tool result | V-SMOKE-LINT |
| H14.5 | B | S | `.github/workflows/agents-smoke.yml` (from calls-smoke.yml) | PRs touching `workbench/**` or `e2e-tests/agents-smoke/**`; no `secrets.*`; logs artifact | V-SMOKE |
| H14.6 | D | S | `docs/codebase-map/workbench.md`, `workbench/README.md` | map rows; admin steps (upload, service, agent, enable workbench tools, Ollama note); privacy paragraph | V-MAP, V-IND |
| H14.R | orch | | push, draft PR | CI green incl. agents-smoke | `gh pr checks` |
| H14.V100 | 1 agent | M | `verify/h14_*.check.mjs` | ledger green | `100x verify run` |

## 6. Developer queues (disjoint files)

| Dev | Queue |
|---|---|
| A (fork) | F2 → F2b..n → F5 |
| B (fork, then main) | F3 → F4 → H14.4 → H14.5 |
| C (workbench core) | H14.1 → H14.2 |
| D (wiring, docs) | H14.3 (after H14.1 green) → H14.6 |

A and B use separate fork worktrees. Only one heavy Go test job at a time.

## 7. Templates

Calls fork commit 5b4c48e and `server/enterprise/license.go`; `G:/saas-run/calls/scripts/`; `G:/saas-run/calls/.github/workflows/build.yml`; `.github/workflows/calls-smoke.yml`; `e2e-tests/calls-smoke/`; upstream `external/pluginmcp`; `api.go:21-22` root routes; `permissions.go:23`, `api_search.go:20`; H13b README admin section.

## 8. Test-writer focus

- Wave 1 (fork): every capability at the G3 level allowed; Enterprise Advanced denied with a `LicenseError`; nil checker and nil client Unlicensed; limits uncapped; `CheckerAt` still honoured; `handleMCPRegister` accepted unlicensed.
- Wave 2 (workbench): missing/wrong-case/core plugin id → 403; empty or whitespace user → error, no data; key in another team → not found (no existence leak); two teams merged and capped at 20; description cap at 4,000/4,001 and multibyte; deleted issues/projects excluded; nil store; empty input; registration payload; reregister 202/410; client `GET /mcp` → 403.
- Wave 3 (smoke): user B isolation; no `secrets.`; no fake-server request before configuration; stalled fake server fails instead of hanging.

## 9. ADR candidates

157 fork Agents v2.16.0 in `vjk7989/Sticky-Pegion-Agents`, id stays, LangBot not adopted · 158 clean-room licence package at the G3 level, no Source Available file pushed · 159 no default LLM service, all providers kept, local servers need `AllowedUntrustedInternalConnections` · 160 workbench MCP at root `/mcp`, trusts the user only when core set `Mattermost-Plugin-ID = mattermost-ai`; 100x root-route row widens · 161 first tools read-only Tracker, caller-scoped, caps · 162 register disabled, `auto_run_in_dm`, privacy statement · 163 `modelcontextprotocol/go-sdk`, pluginmcp adapted into one file · 164 CI smoke with a fake provider and isolation check · 165 fork has no build-time Mattermost GitHub dependency.

## 10. Risks

Newer `server/public` pin vs our 12.3 core (spike 2; fallback older v2.x); licence test churn (spike 3); clean-room discipline for F2; fast upstream (pinned); plugin tables in the server DB; tool data reaching the provider (double opt-in, caps, read-only); smoke test is Linux CI only; low disk (C: ~5 GB, G: ~2 GB free) for the fork checkout and webapp build.

## 11. 100x rows

h14-fork-no-source-available, h14-fork-plugin-id, h14-fork-no-default-service, h14-fork-no-mm-actions, h14-mcp-plugin-id-check, h14-mcp-empty-user-rejected, h14-tools-read-only, h14-tools-team-check, h14-tools-caps, h14-register-disabled, h14-root-routes, h14-smoke-no-secrets, h14-smoke-isolation.
