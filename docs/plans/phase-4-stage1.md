# Phase 4 Stage 1: cut runtime service dependencies (final plan, 2026-12-17)

The lean-planner wrote this from `phase-4-independence.md`, using §3 Stage 1 as overridden by §10–§12. Every path was re-checked at 9210a173. ADRs start at **084**, because 083 is the 100x rule.

## Reconciliation
- **P4.1.1:** split into 1.1a (Docker image from our dist), 1.1b (wait-for-dep → busybox `nc` loop; service name `start_dependencies` kept, so no workflow changes) and 1.1c (dead dev scripts).
- **P4.1.3:** webapp only. The server MHPNS constants stay as detection-only, because they clear MHPNS URLs; they are allowlisted in 6.1.
- **P4.1.4:** plus E2: `EnableGifPicker` defaults to false.
- **P4.1.6:** delete the dead cloud-preview controller chain (E4).
- **P4.1.7** then **P4.1.10:** first inline the mmctl constants, then delete `server/enterprise` and remove the `sourceavailable` dev default.
- **P4.1.8:** split into 8a (feed and links) and 8b (diagnostics online ping). The publisher moves to 1.14c.
- **Moved to Stage 4:**
  - P4.1.11, the submodule. Removing it now breaks Docs CI. It becomes part of 4.4.1.
  - P4.1.12, the E2E images. It becomes new P4.4.7, after 4.4.1; GHCR in the org is behind the org gate.
- **P4.1.13:** split into 13a (AGPL §13 source link in About) and 13b (ship `LICENSE.txt` in place of MIT-COMPILED). **13b is blocked on Q1.**
- **P4.1.14** (ADR-058 trademark): split into 14a (binary, dist and tarball names), 14b (CLI help plus the regenerated mmctl docs) and 14c (desktop publisher).
- **New P4.1.15:** delete `docs-cd.yml`. It deploys to Mattermost's AWS and fails on every docs push. Delete it rather than disable it, because disabling it is server-side state outside git.
- **Server CI (DOCKERHUB)** stays in P4.4.2. Until then the interim server gate is a fork-verify run on a `ci/**` branch.

## Sub-tasks (lane, size, deps)
| ID | Task | Lane/Size | Deps | Verify (failing form) |
|---|---|---|---|---|
| 1.15 | Delete `.github/workflows/docs-cd.yml`; update the map row `docs/codebase-map/tooling.md` | A·S | — | `test ! -e .github/workflows/docs-cd.yml && ! git grep -n docs-cd -- .github docs/codebase-map` |
| 1.2 | No prepackaged plugin downloads: `server/Makefile` 163-187 and 317-324, `server/build/release.mk` 233-275 and 317, delete `build/plugin-production-public-key.gpg` | C·S | — | `! grep -nE "plugins\.releases\.mattermost\|PLUGIN_PACKAGES\|gpg" Makefile build/release.mk && make -n package-linux-amd64 BUILD_NUMBER=1` |
| 1.4 | Giphy: admin key only, picker off by default. Files: `config/client.go:463-475`, `client_test.go:352`, `public/model/config.go:145,543,917-918`, `Makefile:214` | A·M | 1.2 | grep for the key names and literal returns nothing; `go vet ./config/`; `go test ./model/ -run 'SetDefaults\|ServiceSettings'`; fork-verify on `ci/p4-1-4` |
| 1.7 | Inline the mmctl compliance-export constants (`compliance_export.go`, `_e2e_test.go`) | A·S | — | `go list -deps -test -tags 'sourceavailable production' ./cmd/mmctl/...` lists no `enterprise/message_export`; `go vet` |
| 1.10 | Delete `server/enterprise` and `LICENSE.enterprise`. Also: `cmd/mattermost/main.go:16`, `mmctl enterprise.go:21`, delete `channels/app/metrics_test.go`, `Makefile:96-98,604-625`, `codebase-map/server.md:35`. No modules-tidy. | A·M | 1.7, 1.4 | `go list -deps` under all tag sets shows no enterprise; `go build ./...`; fork-verify on `ci/p4-1-10` |
| 1.1c | Delete `build/local-test-env.sh` and `scripts/diff-config.sh`, plus `Makefile:939-941` | C·S | 1.10 | files gone; `make -n help` |
| 1.14a | Artifact names: server binary, dist dir and tarball become `sticky-pigeon` (`.exe` on Windows); mmctl unchanged; rename at package time | C·L | 1.1c, Q2 | `make -n package-linux-amd64` shows `sticky-pigeon` and no `mattermost` tar or bin |
| 1.1a | Dockerfile takes our dist through `ARG PACKAGE`, uses public Chainguard bases and `/sticky-pigeon/bin/sticky-pigeon`. Delete `Dockerfile.fips` and `docker-preview/` | C·M | 1.14a | grep for `mattermost\.com\|cgr\.dev/mattermost\|MM_PACKAGE` returns nothing; podman stub build if RAM allows |
| 1.13b | Ship `LICENSE.txt` and `NOTICE.txt`, not MIT-COMPILED; change the Team Edition panel text | C·S | 1.14a, **Q1** | grep finds no MIT-COMPILED in release.mk; jest license_settings; tsc |
| 1.3 | Push settings show only Off and Custom (`push_settings.tsx`, new test, `constants.tsx:2050-2056`, `en.json`, `product_link_base.test.ts`) | B·M | — | grep finds no push hosts or MHPNS ids; jest; i18n check; tsc |
| 1.6 | Remove the cloud preview chain (keep `preview_modal_content.*` and `Client4.getCloudPreviewModalData`) | B·M | 1.3 | grep finds no preview assets or controller; jest incl. `src/sass`; i18n; tsc |
| 1.13a | AGPL §13 "Source code" link in About → `github.com/stickypigeon/sticky-pigeon/tree/<BuildHash>`; repo root for empty, `dev` or `none` | B·S | 1.6 | jest about_build_modal; i18n; tsc |
| 1.5 | Release URL → `api.github.com/repos/stickypigeon/sticky-pigeon/releases/latest`; loadtest URL → raw stickypigeon | A·S | — | grep finds no `repos/mattermost` or raw mattermost URL in `*.go`; `go test ./platform/shared/releases/` |
| 1.14b | CLI help says Sticky Pigeon (both root.go files); regenerate the mmctl docs | A·M | Q2 | `make mmctl-docs`; grep finds no `Slack-alternative`; vet |
| 1.1b | `start_dependencies` uses busybox with a bounded `nc -z` loop (generator `main.go:55`, both compose files) | C·S | — | grep finds no `mattermost-wait-for-dep`; compose config; fork-verify |
| 1.9 | Mobile `assets/base/config.json` links → stickypigeon; Sentry stays empty | B·S | — | grep plus a JSON check |
| 1.8a | Desktop feed → `stickypigeon.github.io/sticky-pigeon-desktop`; store URLs `''`; Linux release links → org | B·S | desktop `npm ci` | grep; jest `updateNotifier`; tsc |
| 1.8b | Desktop diagnostics no longer pings `community.mattermost.com` (delete the step1 internet check) | B·S | 1.8a | grep; jest diagnostics; tsc |
| 1.14c | Desktop: `azureSignOptions` null; author `Sticky Pigeon <feedback@stickypigeon.example>`; homepage → org | B·S | 1.8b | grep; `npm run check-build-config`; tsc |
| R | fork-verify on `ci/p4-stage1`, then Web App CI and Docs CI on master; no docs-cd run | Haiku | all | |
| V100 | Stage 1 100x invariants: no Mattermost egress hosts in shipped paths, no enterprise in deps, no Giphy literal | 1 agent | R | |

## Waves (at most 2 developers; one heavy job at a time)
- **Ownership:** Dev 1 owns `server/Makefile` and `release.mk`. Dev 2 owns webapp `en.json`.
1. Dev 1: 1.2 → 1.4. Dev 2: 1.15 → 1.3.
2. Dev 1: 1.7 → 1.10. Dev 2: 1.6 → 1.13a.
3. Dev 1: 1.1c → 1.14a. Dev 2: 1.5 → 1.14b → 1.1b.
4. Dev 1: 1.1a → 1.13b (after Q1). Dev 2: desktop `npm ci` (run alone) → 1.9 → 1.8a → 1.8b → 1.14c.
5. R, then V100.

## i18n check (Windows-safe)
Edit `en.json` directly. To check it, run the formatjs extract command from `hand-off.md` into a temp file, then `diff --strip-trailing-cr` it against `src/i18n/en.json`. `npm run i18n-extract` breaks on Windows.

## Questions
- **Q1 (blocks 1.13b):** stop shipping `MIT-COMPILED-LICENSE.md`; ship `LICENSE.txt` and `NOTICE.txt`; the panel text becomes "Sticky Pigeon is licensed under AGPL v3.0 (server) and Apache 2.0 (webapp and admin tools). See LICENSE.txt and NOTICE.txt in your install directory."
- **Q2 (default applies unless the user objects):** the server binary, dist and tarball become `sticky-pigeon`; `mmctl` keeps its name.

## ADRs
Written so far: 084 reconciliation and docs-cd; 085 Q1 licence and Q2 binary name; 086 MHPNS; 087 Giphy. Still to write, as each task lands: server/enterprise deleted, busybox waiter, Docker image from our dist, desktop feed and signing, deletions and generated files exempt from the 5-file limit, AGPL §13 link.

## Outside Stage 1 (for the desktop rebrand / P4.4.5)
- The desktop `appId`, `productName` "Mattermost" and the MSI `upgradeCode` are still Mattermost's, so our installer would replace an installed Mattermost Desktop.
- The package `name` `mattermost-desktop` drives the artifact names.
