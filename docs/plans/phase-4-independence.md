# Phase 4: Independence and GitHub organization

User request (2026-12-16): the finished product must not depend on Mattermost or Huly servers or anything related to them, because it is a new product. Dependencies may be cloned into our own repos, and everything moves to a new GitHub organization. This plan was written by lean-planner from grep and from reading `go.mod`, `package.json` and lockfiles. Status: **draft, waiting for the second Opus review and the user's Stage 0 decisions.**

## 1. Findings

### 1.1 Huly
There is nothing to cut. The tree has no Huly code, package, server or font (ADR-016, ADR-048). The only hits are the ADR-016 text and a guard test in `webapp/channels/scripts/build_sp_icons_edges.test.js:482-496`. The one Huly item in this phase is to add `huly.io` and `hcengineering` to the denylist gate.

### 1.2 Runtime egress to Mattermost-run services
Phase 1 S1 already switched these off:
- push default `GenericNotificationServer=""`
- `NoticesURL=""`
- CWS URLs
- marketplace
- diagnostics
- `SentryDSN`
- `PropSecurityURL`
- `EnableSecurityFixAlert=false`

These are still live or reachable:

| # | Where | Service | State | Action |
|---|---|---|---|---|
| R1 | `server/build/Dockerfile:13,59` | `latest.mattermost.com/mattermost-enterprise-linux` | **Live**: the image downloads Mattermost's enterprise binary | Build the image from our own dist |
| R2 | `server/build/Dockerfile:3-4`, FIPS Dockerfiles | `cgr.dev/mattermost.com/*` | Live at build time | Switch to public Chainguard images; drop FIPS (D9) |
| R3 | `server/Makefile:163-177,322-323`, `server/build/release.mk:233-269` | `plugins.releases.mattermost.com`: 14 prepackaged plugins, checked with Mattermost's GPG key | Live at package time | Empty the list and drop the fetch (D6) |
| R4 | `webapp/channels/src/utils/constants.tsx:2050-2056`, `push_settings.tsx` | MHPNS and **MTPNS `push-test.mattermost.com`**: an admin can pick them with no licence | **Reachable** | Remove these options from the webapp; keep Custom and Off |
| R5 | `server/config/client.go:463-475`, `config.go:145,543`, `server/Makefile:214` | Giphy with Mattermost-owned keys | Live in dev/test | Use only the key the admin configures |
| R6 | `server/platform/shared/releases/releases.go:19` (+ mmctl health) | `api.github.com/repos/mattermost/...` | Gated; mmctl calls it directly | Point at our org (D1) |
| R7 | `command_loadtest.go:644,701` | `raw.githubusercontent.com/mattermost/...` | Test mode only | Point at our repo (D1) |
| R8 | `cloud_preview_modal/preview_modal_content_data.ts` | Mattermost S3 cloud preview assets | Cloud licence only (E4) | Delete the URLs or the modal |
| R9 | desktop `src/common/config/buildConfig.ts:38` | `releases.mattermost.com/desktop` update feed | Live | Point at our releases feed (and use it in the Rust port) |
| R10 | mobile `assets/base/config.json:9-11` | WebsiteURL and NOTICE links | Links only | Fold into mobile ML1 |
| R11 | Mobile push | Mattermost HPNS serves only Mattermost app IDs | No push today | D7: run our own push proxy |
| R12 | Licence and plugin-signing public keys | Inert trust roots, no egress | Keep (Q4) |

Links to docs.mattermost.com in help text are links, not egress, so they stay. The gate covers egress hosts only.

### 1.3 Build-time dependencies published by Mattermost

| Dependency | Source | Licence | Class |
|---|---|---|---|
| `server/public` (go.mod v0.6.1) | In repo, but only through the gitignored `go.work`; otherwise fetched from the registry | Apache-2.0 | Add `replace => ./public` (D4) |
| go-i18n, gosaml2, ldap, logr, morph, pdf, rsc, squirrel, xml-roundtrip-validator; pq/msgpack replaces | proxy.golang.org + go.sum | MIT/Apache/BSD | (a) keep |
| `mattermost-plugin-ai` bridgeclient | proxy | Apache-2.0 | (a) until the H14 fork |
| `@mattermost/types/client/shared/components/eslint-plugin`, `mattermost-redux` | In-repo workspaces | Apache/AGPL | (a); rename deferred (D5) |
| `@mattermost/compass-icons`, `compass-ui` (verify licence), `desktop-api` | npm + lockfile integrity | MIT / ? | (a) |
| `@mattermost/calls-common` | npm | AGPL / compiled-MIT | (a) until H12 |
| **`marked`** `github:mattermost/marked`, **`react-bootstrap`** `github:mattermost/react-bootstrap` | **git fetch from Mattermost's GitHub on every `npm ci`** | MIT | **(b) fork** |
| Mobile: `@mattermost/calls`, `commonmark-react-renderer`, `mmjstool` (git deps); `intune` private submodule | git | AGPL/MIT/Apache | (b) fork the first 2; drop mmjstool; **(c) remove intune** |
| Mobile and desktop npm `@mattermost/*` packages | npm | MIT/Apache | (a) |
| Docker `mattermost/mattermost-wait-for-dep`, `mattermostdevelopment/*` images | Docker Hub | — | (c) replace with official images and healthchecks |
| GitHub Actions `mattermost/*` (13 workflows) | GitHub | — | (c) these workflows are dropped |
| `server/enterprise/` (source-available) | In repo; mmctl links `enterprise/message_export/shared` with no build tag | Source-available | (c) inline the 8 constants and gate the link (D8) |

**Trade-off (ADR-057 candidate).** Pinned registry modules are not a runtime dependency. Go's sumdb keeps module versions available, and npm does not allow unpublishing after 72 hours. Vendoring, mirroring or forking every library would add upkeep without removing any service dependency. That fails YAGNI, so we fork only git-sourced dependencies, code we modify, and services we must run ourselves.

### 1.4 Rewrite sizes
| Rewrite | Files |
|---|---|
| Go `.../server/v8` paths | ~2,191 |
| Workbench module path | ~50 |
| npm scope `@mattermost/*` workspaces | ~3,136 (deferred, D5) |
| compass imports | 635 (stay, third-party) |

### 1.5 CI
There are 65 workflows; 38 of them use `mattermost/*` actions, `mattermostdevelopment/*` images or upstream secrets. `dependabot.yml` covers only github-actions and names Mattermost reviewers. `CODEOWNERS` names Mattermost teams. Several workflows are upstream-only: docs-cd, sentry, tag-public-module, docker-push-mirrored and the docs previews.

## 2. Stage 0: user decisions
| ID | Decision | Recommendation |
|---|---|---|
| D1 | GitHub org name | `sticky-pigeon` (fall back to `stickypigeon`); the user checks it is free |
| D2 | Real domain to replace `stickypigeon.example` | Buy one before push or update feeds go live; use GitHub URLs until then |
| D3 | Go module path | `github.com/<org>/sticky-pigeon/server` |
| D4 | `server/public` path | Keep the import path and add `replace => ./public`. This keeps prebuilt plugins working, because gob registration carries the package path |
| D5 | npm scope rename | Defer until after H19 (in-repo workspaces, 3,136 files) |
| D6 | Prepackaged plugins | Ship none from Mattermost; ship the workbench from our build; add the Calls and Agents forks at H12 and H14 |
| D7 | Mobile push | Import `mattermost-push-proxy` (Apache-2.0) as `sp-push-proxy` at `push.<domain>`. The user provides Firebase and, later, APNs. Alternative: no push in v1 |
| D8 | `server/enterprise/` | Inline the mmctl constants and add a CI gate that it is never linked; deleting the directory is optional |
| D9 | FIPS images | Drop them |
| D10 | Fix the "Pegion" typo when transferring | `sticky-pigeon`, `sticky-pigeon-desktop`, `sticky-pigeon-mobile` |
| D11 | How library forks are made | Fresh import (mirror + push), no GitHub fork network; keep LICENSE and add NOTICE; no "mattermost" in repo names |

## 3. Stages
Sizes: S=1, M=2, L=3. Developers: A = server, Go and CI; B = webapp, desktop and mobile; C = build, packaging and scripts.

### Stage 1: cut runtime service dependencies (start now, alongside 3b)
| ID | Files | AC | Verify | Size | Deps | Dev |
|---|---|---|---|---|---|---|
| P4.1.1 Docker image from our dist | `server/build/Dockerfile`, delete both FIPS Dockerfiles, two compose files | The image copies our dist tarball; no `MM_PACKAGE` or curl to mattermost; public base images; `wait-for-dep` replaced by healthchecks | `grep -rnE "mattermost\.com\|cgr.dev/mattermost\|mattermost-wait-for-dep" server/build server/docker-compose.yaml` finds nothing, then `podman build` | M | D9 | C |
| P4.1.2 No prepackaged downloads | `server/Makefile`, `server/build/release.mk` | `PLUGIN_PACKAGES` is empty; fetch and GPG steps are gone | `grep -n "plugins.releases.mattermost" server/Makefile server/build/release.mk` finds nothing | S | D6 | C |
| P4.1.3 Webapp push options | `push_settings.tsx` + test, `constants.tsx`, `en.json` | Only Off and Custom remain; no `push.mattermost.com` or `push-test` in source | jest push_settings + check-types | M | — | B |
| P4.1.4 Giphy keys | `server/config/client.go`, `config.go`, `server/Makefile`, a test | Only the key the admin configures is used; the literal and the LDFLAG are gone | `go build ./... && go test ./config/ -run Giphy` | S | 1.2 | C |
| P4.1.5 Release and loadtest URLs | `releases.go`, `command_loadtest.go` | Both point at our org repo | `go build`, then `go test ./platform/shared/releases/` | S | D1 | A |
| P4.1.6 Cloud preview assets | modal data, controller, test | No Mattermost asset URLs; delete the modal if E4 shows it can't be reached | jest + check-types | S | E4 | B |
| P4.1.7 mmctl enterprise link | `cmd/mmctl/commands/compliance_export.go` | Constants inlined; no `server/v8/enterprise/` dependency | `go list -deps ./cmd/mattermost ./cmd/mmctl \| grep server/v8/enterprise/` finds nothing | S | — | A |
| P4.1.8 Desktop update feed | desktop `buildConfig.ts`, `package.json` | Points at our org releases | grep finds nothing + check-types | S | D1 | B |
| P4.1.9 Mobile links | mobile `assets/base/config.json` | Points at our org; Sentry stays empty | grep finds nothing | S | D1 | B |

### Stage 2: fork the minimal set (after Stage 5.1)
| ID | Work | AC | Verify | Size | Deps | Dev |
|---|---|---|---|---|---|---|
| P4.2.1 | Import `sp-marked` and `sp-react-bootstrap`; repoint `package.json` and the lockfile | Same SHAs; no `github.com/mattermost` in the lockfile | `npm ci`, grep count is 0, markdown jest | S | 5.1 | B |
| P4.2.2 | Mobile git deps and intune | Forks for calls-common and commonmark-react-renderer; mmjstool dropped; submodule removed | `npm ci` + grep count is 0 | M | 5.1 | B |
| P4.2.3 | `sp-push-proxy` (only if D7) | Builds and answers `/version`; uses our FCM credentials. **USER**: Firebase, hosting, DNS | `go build`, `go test` | M | 5.1, D2, D7 | A |

### Stage 3: rewrite the module path (freeze window after 3b, before H7's Go lane)
| ID | Files | AC | Verify | Size | Deps | Dev |
|---|---|---|---|---|---|---|
| P4.3.1 | `branding/rename_module.py` + test | `--apply` and `--check`; idempotent; keeps CRLF; leaves `server/public` alone | `python -m unittest branding.tests.test_rename_module` | M | D1, D3 | C |
| P4.3.2 | One scripted commit (~2,241 files), with `go.mod` module line and replace | `--check` clean; builds with `GOWORK=off`; CI green | `rename_module --check`, then `GOWORK=off go build ./...` for server and workbench | L | 3.1, 5.2 | C |
| P4.3.3 | `server/AGENTS.md`, codebase map, `CLAUDE.md` | Docs updated | — | S | 3.2 | orchestrator |

### Stage 4: CI and release on the org
| ID | Files | AC | Verify | Size | Deps | Dev |
|---|---|---|---|---|---|---|
| P4.4.1 | Prune `.github/workflows` | Keep webapp-ci, fork-verify, workbench-verify, api, tools-ci, yamllint, codeql, i18n (once fixed), claude (Q6), independence, release; delete the rest | `diff` against `.github/keep-workflows.txt`; yamllint | M | — | A |
| P4.4.2 | Kept workflows | No `uses: mattermost/`, `mattermostdevelopment` or upstream secrets | grep finds nothing | M | 4.1, E3 | A |
| P4.4.3 | `dependabot.yml`, `CODEOWNERS` | github-actions, gomod, npm; grouped; weekly; at most 5 open; ignore workspaces; owners are the org team | yaml parses; grep count is 0 | S | 5.1 | B |
| P4.4.4 | `release.yml`, `release.mk`, `workbench/build.sh` | On tag: build everything, push image to GHCR, attach release assets; workbench prepackaged (E1) | Dry-run workflow is green | L | 1.1, 1.2, 4.1, 5.2, E1 | C |
| P4.4.5 | Desktop and mobile workflows + dependabot | Same rules as 4.1 and 4.3 | grep finds nothing in each repo | M | 5.2 | B |

### Stage 5: create the org and migrate (mostly USER)
| ID | Step | Who |
|---|---|---|
| P4.5.1 | Create the org in the GitHub web UI (no API exists); turn on 2FA; set Actions policy; send us the name | **USER** |
| P4.5.2 | Transfer the 3 repos with fixed names (`gh api .../transfer`); keeps issues, PRs and redirects | Orchestrator, after the user's explicit OK |
| P4.5.3 | Import the library forks (D11) | Orchestrator |
| P4.5.4 | Update local remotes and the `CLAUDE.md` "Repository" section | Orchestrator |
| P4.5.5 | Rulesets on master (required checks, no force-push); GHCR package public | Orchestrator, with the user's OK |
| P4.5.6 | Secrets for desktop and mobile releases (signing, keystore, `google-services.json`) | **USER** |

### Stage 6: verify independence
| ID | Files | AC | Verify | Size | Deps | Dev |
|---|---|---|---|---|---|---|
| P4.6.1 | `branding/check_independence.py` + test + allowlist + `independence.yml` | Static denylist over shipped paths and the built webapp dist (Mattermost egress hosts, `github:mattermost/`, `uses: mattermost/`, `huly.io`, `hcengineering`, the Giphy key); `go list -deps` enterprise check; allowlist entries need a reason; `--root` for sibling repos | Unit tests + the script on the repo | M | Stage 1 | A |
| P4.6.2 | `e2e-tests/independence/` compose, `run.sh`, smoke spec | On a no-internet network: boot, admin, post, workbench Tracker, wait 5 min; DNS log holds only in-network names; no outbound dials | `bash e2e-tests/independence/run.sh` | L | 1.1, 4.4, 6.1 | A |
| P4.6.3 | Gate in desktop and mobile; manual PCAPdroid check (USER) | Green in both repos | `gh run list` | S | 6.1, 4.5 | B |

### Explorer questions (before the briefs)
- **E1:** Does an unsigned prepackaged plugin load with `RequirePluginSignature=false`?
- **E2:** Does the GIF picker hide when the key is empty?
- **E3:** List the exact Mattermost references and secrets in the kept workflows.
- **E4:** Can a non-cloud licence reach the cloud preview modal?

## 4. Balance
| Dev | Queue | Points |
|---|---|---|
| A | 1.7, 1.5, 4.1, 4.2, 6.1, 6.2 (+2.3 if D7) | 11 (13) |
| B | 1.3, 1.6, 1.8, 1.9, 2.1, 2.2, 4.3, 4.5, 6.3 | 12 |
| C | 1.2, 1.4, 1.1, 3.1, 3.2, 4.4 | 12 |

Shared files: `server/Makefile` and `release.mk` belong to C. Webapp `en.json` and the workflows have a single owner each.

## 5. Order relative to current work
1. **Now:** Stage 0 decisions, E1-E4, Stage 1 (it doesn't touch the 3b SCSS), then 6.1.
2. **Once D1 is known:** Stage 5.1-5.4, then Stage 2 and 4.1-4.3.
3. **When 3b closes, before H7's Go lane:** Stage 3.
4. **Then:** 4.4, 6.2, 4.5, 6.3.
5. **Later:** the Calls and Agents forks at H12 and H14; revisit the npm scope after H19.

## 6. Org repo layout
| Repo | Content |
|---|---|
| `<org>/sticky-pigeon` | server, webapp, workbench, docs |
| `<org>/sticky-pigeon-desktop` | desktop app |
| `<org>/sticky-pigeon-mobile` | mobile app |
| `<org>/sp-marked`, `<org>/sp-react-bootstrap` | git-sourced libraries |
| `<org>/sp-calls-common`, `<org>/sp-commonmark-react-renderer` | mobile git dependencies |
| `<org>/sp-push-proxy` | only if D7 |
| `<org>/sp-plugin-calls`, `<org>/sp-plugin-agents` | H12 and H14 |

Licences: keep LICENSE and NOTICE (AGPL for the server, Apache for the rest). Every fork keeps its upstream LICENSE and adds a NOTICE. `server/enterprise/` stays out of every build.

## 7. ADR candidates
- ADR-057: what independence means
- ADR-058: keep the `server/public` path with a replace
- ADR-059: defer the npm scope rename
- ADR-060: no Mattermost prepackaged plugins
- ADR-061: Docker image built from our dist; no FIPS
- ADR-062: org layout and naming
- ADR-063: independence gates
- ADR-064: enterprise code never linked
- ADR-065: own push proxy (if D7)
- ADR-066: workflow prune

## 8. Open questions
- **Q1:** Decisions D1-D11. D1, D4 and D7 block other work.
- **Q2:** Domain (D2).
- **Q3:** May we run the transfers and rulesets with `gh` once the org exists?
- **Q4:** Keep Mattermost's public keys as inert trust roots?
- **Q5:** Delete `server/enterprise/`, or keep it excluded?
- **Q6:** Keep the `claude.yml` workflow?

## 9. User decisions (2026-12-16)
- **D1:** org `sticky-pigeon`; repos `sticky-pigeon`, `sticky-pigeon-desktop`, `sticky-pigeon-mobile` (D10 accepted).
- **D2:** no domain yet; update feed and links point at the GitHub org.
- **D7:** **no mobile push in v1.** The user asked to be reminded to add it later. P4.2.3 (`sp-push-proxy`) is deferred and tracked in `todo.md`.
- **Q5/D8:** delete `server/enterprise/` in the org repo, and keep a CI gate that it is never linked.
- **Recommendations accepted by default** (no objection raised): D3, D4, D5, D6, D9, D11.

## 10. Review changes (independent Opus review, 2026-12-16; these override everything above)
1. **ADR-057 already settles D1, D2, D7 and D8.**
   - Dropped: P4.2.3, the push-proxy ADR, and Q1, Q2 and Q5.
   - ADR candidates are renumbered from ADR-058.
2. **D8 (delete `server/enterprise`) becomes task P4.1.10.** It must remove or replace every place that links to it:
   - `server/cmd/mattermost/main.go:16` (an untagged import)
   - `cmd/mmctl/commands/enterprise.go:21`
   - `channels/app/metrics_test.go:12`
   - `compliance_export_e2e_test.go:20`
   - `release.mk:222`
   - `LICENSE.enterprise`

   Then delete the directory.
3. **Source-available code is linked by default today.** When `BUILD_NUMBER` is unset, `server/Makefile:31-33,97-98` defaults it to `dev` and adds the `sourceavailable` tag. P4.1.7 removes that default. Every `go list -deps` check also runs with `-tags 'sourceavailable production'`.
4. **Fix the P4.1.1 verify command.** It must ignore `.md` text links. It also covers:
   - `docker-compose-generator/main.go:55`
   - `docker-preview/Dockerfile:22`
   - `local-test-env.sh:35`
   - `scripts/diff-config.sh:19`
   - `server/Makefile:262`

   Removing wait-for-dep affects three workflows: `fork-verify.yml:46`, `mmctl-test-template.yml:89` and `server-test-template.yml:165`. P4.1.1 therefore moves to Dev A, after 4.1. `podman build` has to be spelled out in full: tarball step, context and `-f`.
5. **Verify commands use failing forms.**
   - "Finds nothing" checks use `! grep -q …` or `test -z "$(…)"`.
   - Each names its working directory and the Node or Go PATH prefix.
   - P4.6.3 requires `gh run list -w independence.yml -L1 --json conclusion -q '.[0].conclusion'` to return `success`.
6. **Stage 3 scope is larger than first counted.** It is ~1,259 files (the earlier figures were line counts). It also covers:
   - `apperror_baseline.txt`
   - 9 `.mockery.yaml` files
   - the layer-generator templates
   - `server/Makefile:52,457`
   - `server-test-template.yml`
   - `shard-split.js`, its test and its testdata
   - `.cursor/scripts/super-env.sh`
   - `tools/mattermost-govet`: `util.go:14`, `appErrorReturn.go:45`, the rawSql test, and **moving the testdata directory**

   The acceptance criteria add `gofmt -w` on changed files, then empty `gofmt -l` and `make vet`.
7. **Whether Stage 3 happens is a user decision.** `server/v8` is the main module and is never fetched, so renaming it removes no service dependency. `server/public` and `@mattermost/*` names stay either way. Ask the user whether to rename (ADR) or defer it together with D5.
8. **Egress and git dependencies the first pass missed:**
   - Desktop:
     - `constants.ts:46` (community.mattermost.com ping)
     - Sentry is on by default (the DSN comes from a build env var), so the gate must keep the DSN empty
     - `buildConfig.ts:39-42` (store IDs, releases, docs)
     - `electron-builder.ts:205-208` (Mattermost's Azure signing profile and publisher)

     These go into P4.1.8 and P4.5.6.
   - The main repo has a `.gitmodules` submodule, `docs/vendor/mattermost-plugin-agents`. Remove it (P4.1.11).
   - `api/playbooks/extract.js:30` fetches from mattermost GitHub. Fix or drop it in P4.4.1.
   - The E2E default images are Mattermost's enterprise edition: `default_images.ts:6`, `.e2erc:88`, `server.generate.sh`, `resolve_upgrade_matrix.mjs:18`, plus fixtures from `raw.githubusercontent.com/mattermost`. New task P4.1.12 points them at our image, or drops what the kept workflows don't use.
   - The MHPNS constants in `push_notification.go:34-41` and `server/i18n/en.json`: remove them in P4.1.3 or allowlist them with reasons.
   - P4.2.1 covers both `package.json` files that pull react-bootstrap from git, and switches the lockfile from `git+ssh` to https.
9. **Licence obligations (new task P4.1.13):**
   - Ship `LICENSE.txt` instead of `MIT-COMPILED-LICENSE.md` (`release.mk:225`). The MIT grant applies only to Mattermost-built binaries.
   - Add an AGPL §13 source offer in About: a link to the exact release tag.
   - Keep the Mattermost attribution in `NOTICE.txt`.
10. **Trademark remnants in built artifacts** need a user decision: binary, dist and tarball names, CLI help, and the desktop publisher. The `LICENSE.txt` trademark section requires approval to use "Mattermost". Either add a built-artifact branding check, or defer it in an ADR.
11. **Server CI.** Keep a minimal server workflow on master: build, vet, and the test subset. It becomes a required check alongside webapp-ci and independence (P4.5.5).
12. **User-only steps.**
    - Making the GHCR package public is a USER step, since no API is confirmed.
    - P4.5.6 adds the Apple and Azure signing accounts.
    - Mobile Firebase is covered by mobile W1, which P4.2.2 and P4.4.5 now depend on.

## 11. Later user decisions (ADR-058)
- The org is `stickypigeon` (it already exists). Read `<org>` as `stickypigeon` everywhere in this plan.
- Stage 3 (Go module rename) will happen after the 3b restyle.
- Rename the Mattermost mark in shipped artifacts now. This is new task P4.1.14: binary, dist and tarball names, CLI help text and the desktop publisher. P4.6.1 adds a check that fails if "Mattermost" appears in a built artifact, with an allowlist for legal and attribution text (NOTICE, LICENSE, About credit).
- **Gate (user):** don't push to or transfer into the org until the app is completely built, working and verified. Stage 5 (5.2-5.5) and any fork import into the org move to the **end of the product**, after the final verification and the user's explicit OK.
  - Stages 1, 3, 4 and 6 run on the current repos.
  - Stage 2 forks are staged under the user's personal account or kept local until then. Decide when Stage 2 is briefed.

## 12. Explorer answers (E1-E4, 2026-12-16)
- **E1:** prepackaged plugins **always** need a valid signature (`server/channels/app/plugin.go:1222-1225,1238`), whatever `RequirePluginSignature` says. The trust set is the bundled Mattermost/MFI keys plus any keys an admin adds (`plugin_signature.go:100,111,134`). Consequence for P4.4.4: shipping the workbench as a prepackaged plugin needs our own signing key, bundled in the trust set. New task **P4.4.6**:
  - generate an org plugin-signing key (USER keeps the private key; CI holds it as a secret)
  - add the public key to the bundled set
  - sign the workbench tarball in release
  - drop the Mattermost/MFI keys from the trust set: we ship no Mattermost-signed plugins (ADR-060), and this answers Q4
  - record it as an ADR
- **E2:** an empty Giphy key leaves an empty GIF tab, because the webapp gates on `EnableGifPicker` only (`use_editor_emoji_picker.tsx:38`, `emoji_picker_tabs.tsx:35`). P4.1.4 also sets the `EnableGifPicker` default to **false** (`config.go:917`) and removes the Mattermost key fallback (`client.go:463-475`, `config.go:145,543`).
- **E3:** no `uses: mattermost/…` actions are left in the kept workflows. The real dependency is `.github/actions/load-buildenv/action.yml:63,65`, which pulls the `mattermost/mattermost-build-server(-fips)` images. Those images are used by `server-test-template`, `mmctl-test-template` and i18n (DOCKERHUB secrets, Zephyr key). P4.4.2 replaces `load-buildenv` with `actions/setup-go` plus the official Go image, and drops the DOCKERHUB, Zephyr and Codecov steps or makes them optional. `claude.yml` needs `ANTHROPIC_API_KEY` (Q6).
- **E4:** the cloud preview modal renders only when `license.Cloud === 'true'` and the subscription is a cloud preview (`cloud_preview_modal_controller.tsx:44-45,108-109`), so a self-hosted server can't reach it. P4.1.6 deletes the asset URLs together with the controller mount (`logged_in_route/index.tsx:9,28`), which is dead code here.
