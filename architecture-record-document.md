# Architecture Record Document

Append-only. Never edit a past ADR; supersede it with a new one.

## ADR-001: Fresh repository with no upstream history (2026-12-14)
- **Status:** Accepted
- **Context:** The working copy was a clone of `mattermost/mattermost`
  (24,391 commits, 1.42 GiB pack). The user wants the project to look like a
  repo created from scratch.
- **Decision:** Delete the old `.git` (no backup, user's choice), `git init` on
  `master`, one initial commit of the current tree, push to the new public repo
  `github.com/vjk7989/Sticky-Pegion`. The `docs/vendor/mattermost-plugin-agents`
  submodule is kept as a gitlink at the same commit with `.gitmodules` unchanged.
  License files (`LICENSE.txt`, `LICENSE.enterprise`, `NOTICE.txt`) stay.
- **Consequences:** No `git blame`/history for upstream code; upstream fixes
  must be ported by hand. Upstream CI workflows under `.github/workflows/` are
  kept; many need Mattermost secrets and will fail on this repo (see
  `docs/codebase-map/tooling.md`).

## ADR-002: Multi-agent delivery pipeline (2026-12-14)
- **Status:** Accepted
- **Decision:** Opus orchestrates and plans; Sonnet `lean-developer` agents
  implement; a separate Opus `lean-test-writer` writes edge-case tests per
  sub-task; Haiku `lean-test-runner` runs them; failures are fixed before the
  next task. YAGNI governs every diff. Rules live in `CLAUDE.md`.

## ADR-003: Codebase map as the first read (2026-12-14)
- **Status:** Accepted
- **Decision:** `docs/codebase-map/` holds per-area navigation maps; the code
  graph handles symbol lookups. Agents read the map before exploring, and
  changes that alter structure update the map in the same commit.

## ADR-004: Brand identity "Sticky Pigeon" (2026-12-14)
- **Status:** Accepted
- **Decision:** User-visible product name is "Sticky Pigeon" (repo name
  `Sticky-Pegion` stays). Source art in `branding/source/` (Gemini-generated
  PNGs; the sparkle watermark is painted out by the asset script). Palette and
  fonts come from the user's shadcn/Tailwind tokens (light `:root`, `.dark`):
  primary indigo, secondary teal, accent amber, DM Sans UI font, Space Mono code
  font. No Tailwind is added to the webapp; tokens are converted to hex theme
  presets.
- **Themes:** The 5 upstream themes (Denim, Sapphire, Quartz, Indigo, Onyx) are
  replaced by exactly two: Sticky Pigeon Light (default) and Sticky Pigeon Dark.

## ADR-005: Rebrand in two phases (2026-12-14)
- **Status:** Accepted
- **Decision:** Phase 1 (surface) changes everything a user sees and cuts default
  outbound calls to Mattermost services. Phase 2 (deep) renames technical
  identifiers (Go module path, npm scopes, binaries, cookies, env vars). Plugin
  API compatibility is decided at Phase 2 start.
- **Links:** No domain yet. Every mattermost.com link goes through one
  placeholder base `https://stickypigeon.example` (one Go const, one TS const).

## ADR-006: Translations are ours to edit (2026-12-14)
- **Status:** Accepted
- **Context:** Upstream forbids editing non-English catalogs outside its
  translation pipeline. A rebrand must change the product name in every locale.
- **Decision:** The product name is replaced in all locale catalogs. The
  upstream rule is removed from `AGENTS.md`, `webapp/AGENTS.md` and
  `server/AGENTS.md`.

## ADR-007: Local toolchain (2026-12-14)
- **Status:** Accepted
- **Decision:** Go and GNU make via scoop, Node 24.11.1 via nvm-windows, Docker
  Desktop for Postgres/MinIO test services.

## ADR-008: Podman instead of Docker Desktop (2026-12-14)
- **Status:** Accepted. Supersedes the Docker part of ADR-007.
- **Decision:** The user chose Podman for containers (Postgres, MinIO and the
  other test services). Docker Desktop stays installed but is not started.
  `docker`/`docker compose` calls in Makefiles go through Podman's
  Docker-compatible CLI and socket.
- **Node/npm:** `C:\Program Files\nodejs` is a real Node 22 install, not nvm's
  symlink. Commands prepend `C:\Users\vijay\AppData\Roaming\nvm\v24.11.1` to
  PATH and run npm as
  `node $NVM_HOME/v24.11.1/node_modules/npm/bin/npm-cli.js`, because the repo
  pins npm 11.6.2 and the global npm is 11.17.
