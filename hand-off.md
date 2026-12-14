# hand-off

_Last updated: 2026-12-14, end of Phase 0 (setup)._

## State
- Repo re-initialized with no upstream history. It has one initial commit on `master`,
  pushed to the public repo https://github.com/vjk7989/Sticky-Pegion.
- Codebase map is in `docs/codebase-map/` (start at README.md). The code graph project is
  `G-saas-run-mattermost` (fast-mode index, 67,906 nodes).
- Work rules are in `CLAUDE.md`. ADRs 001-003 are recorded.

## In flight
- Nothing.

## Next step
- Wait for the user's first task. Then: plan (Opus) → todo.md Phase 1 → Sonnet developers →
  Opus test writer → Haiku runner → fix until green → commit and push.

## Gotchas
- Many `.github/workflows/*` need Mattermost secrets (DOCKERHUB_*, MM_LICENSE, AWS,
  ANTHROPIC_API_KEY…) and fail on this repo. See `docs/codebase-map/tooling.md`.
- `docs/vendor/mattermost-plugin-agents` is a submodule (gitlink) and is not initialized.
- `../enterprise` (ABAC rules, enterprise code) is not present beside this repo.
- Never edit non-English i18n catalogs. Run `make i18n-extract` after editing `server/i18n/en.json`.
- Never run `go mod tidy`. Use `make modules-tidy`.

## Commands
- Server: `cd server && make run-server` · tests `make test-server` · store layers `make store-layers`
- Webapp: `cd webapp && npm run build` · `npm test` · `npm run check` · `npm run check-types`
- Re-index graph: codebase-memory-mcp `index_repository` (repo_path `G:\saas-run\mattermost`, mode fast)
