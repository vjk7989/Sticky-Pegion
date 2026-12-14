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
