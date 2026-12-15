# Codebase map

Read this before exploring. Look up symbols and call chains in the code graph
(codebase-memory-mcp, project `G-saas-run-mattermost`). Open files only after
you know where to look.

| Map | Covers |
|---|---|
| [server.md](server.md) | Go backend: layers (web → api4 → app → store → migrations), subsystems, how-to recipes, make targets |
| [webapp.md](webapp.md) | React/Redux frontend: workspaces, `channels/src` layout, data flow, recipes, npm scripts |
| [workbench.md](workbench.md) | Workbench plugin (Phase 3 Huly-style features): Go server, store and migrations, React webapp, recipes |
| [tooling.md](tooling.md) | `api/` OpenAPI, `e2e-tests/`, `i18n/`, `tools/`, `docs/`, `.github/` workflows (and which fail without secrets), dev setup |

## At a glance
- **Stack:** Go 1.27 server (`server/`), Node 24 webapp (`webapp/`), PostgreSQL.
- **Size:** about 2,055 Go files and 3,034 TS files. 531 HTTP routes are indexed.
- **Entry points:** `server/cmd/mattermost/main.go` (server), `server/cmd/mmctl/mmctl.go` (CLI),
  `webapp/channels/src/entry.tsx` (web).
- **Request path:** `channels/web` → `channels/api4` (auth/permission checks) →
  `channels/app` (logic) → `channels/store` (localcache → timer → search → retry → sqlstore).
- **Hotspots (highest fan-in):** `store.Wrap`, `app.Srv`, `app.Store`. Changes to these spread widely.
- **Cross-module coupling:** channels↔platform, channels→einterfaces (enterprise interfaces),
  enterprise↔channels.
- **Not in the code graph:** `server/public`, `docs`, `i18n`, `tools`, generated/test-data dirs.
  Use Grep/Glob for those.

## Rules for editing anything
See root `AGENTS.md` (i18n, ABAC, PR format) and `CLAUDE.md` (work rules).
