# Workbench plugin map

The Huly-style features (Phase 3, ADR-016..034) live in one in-repo Mattermost plugin,
`com.stickypigeon.workbench` (ADR-017). It has a Go server half and a React webapp half.
The plan and wave list are in `docs/plans/phase-3-huly.md`.

## Layout

| Path | What |
|---|---|
| `workbench/plugin.json` | Manifest (id, min server version, server and webapp bundles) |
| `workbench/build.sh`, `deploy.sh` | Build the bundle into `workbench/dist`; upload and enable it on a running server |
| `workbench/server/` | Go module `github.com/vjk7989/Sticky-Pegion/workbench` (own `go.mod`) |
| `workbench/server/store/` | Postgres store and SQL migrations (`migrations/00000N_*.up.sql`) |
| `webapp/workbench/` | npm workspace `workbench`: React 18, TypeScript, webpack, TipTap (bundled) |
| `.github/workflows/workbench-verify.yml` | CI: Go `go test ./... -race` with a Postgres service, plus webapp jest, tsc, lint and build |

## Server (`workbench/server`)

Request path: `api.go` router → `route()` (per-route methods, 405 before auth) → auth and
`teamAccess` → handler → store → `writeStoreError` → websocket event.

| File | Role |
|---|---|
| `plugin.go` | Plugin lifecycle; `migrateDB` opens the store and wires the store interfaces |
| `api.go` | Route table; `route()`, `withMeta`/`withDocs`/`withDocExtras` (503 when a store is nil) |
| `api_projects.go` | Projects; `writeStoreError` (ErrInvalid 400, ErrNotFound 404, ErrConflict/ErrRetry 409, else 500), `teamAccess` |
| `api_issues.go`, `api_meta.go`, `api_search.go` | Tracker issues, labels/milestones/components, issue search; `decodeBody`/`decodeBodyLimit` |
| `api_docs.go`, `api_doc_extras.go` | Documents: teamspaces and docs (1 MiB bodies, `base_version`), comments, stars, versions, backlinks, search |
| `api_inbox.go` | Inbox list and mark-read |
| `hooks.go` | Post hooks: `@mention` parsing (`parseMentions`), issue-key refs from posts (ADR-023) |
| `docs_notify.go` | Doc saves and comments: issue refs into `wb_refs`, new `@mentions` into the inbox (ADR-032/033) |
| `websocket.go` | `wirePayload`, `publishToTeam`, `publishToUser` |
| `permissions.go` | Team permission checks |

Store (`workbench/server/store`):

| File | Tables / role |
|---|---|
| `store.go`, `migrate.go` | Connection, error values (`ErrInvalid`, `ErrNotFound`, `ErrConflict`, `ErrRetry`), migration runner |
| `projects.go`, `issues.go`, `meta.go`, `search.go` | Tracker (`wb_projects`, `wb_issues`, labels, milestones, components) |
| `refs.go` | `wb_refs` (post, issue and doc sources → issues), `ParseIssueKeys`, backlinks |
| `inbox.go` | `wb_inbox` (mention, reply, issue and doc items) |
| `docs.go` | `wb_teamspaces`, `wb_docs`, `wb_doc_versions`, `wb_doc_links`; tree, versioning, snapshots |
| `doc_text.go` | ProseMirror validation and text extraction (`ExtractDoc`: text, ref_text, linked doc ids) |
| `doc_comments.go`, `doc_search.go` | Comments, stars, doc backlinks; doc search |

Migrations are append-only: never edit a committed `00000N` file; add the next number.

## Webapp (`webapp/workbench/src`)

`index.tsx` registers three products (Tracker `/tracker`, Documents `/docs`, Inbox `/inbox`) and
the websocket handlers, and reloads stores on reconnect.

| File | Role |
|---|---|
| `client.ts` | REST client (`request`, `query`, `pathSeg`) |
| `types.ts` | Shared types |
| `store.ts`, `filters.ts` | Tracker state and websocket handlers; URL-backed filters |
| `docs_store.ts` | Documents state: teamspaces, doc metas, stars, comments; team-epoch guards, tombstones, recent docs |
| `inbox_store.ts` | Inbox state |
| `components/tracker_main.tsx` + `issue_*`, `meta_*`, `project_nav`, `filter_bar` | Tracker UI |
| `components/docs_main.tsx`, `docs_nav.tsx` | Documents product: navigator tree, search, starred, recent, restore |
| `components/doc_editor.tsx`, `doc_link_picker.tsx` | TipTap editor, autosave on per-doc sessions, conflict banner, link picker |
| `components/doc_aside.tsx` | Comments, History and Links tabs |
| `components/inbox_main.tsx`, `backlinks.tsx` | Inbox and "Mentioned in" lists |

## Recipes

- **New table:** add `store/migrations/00000N_name.up.sql` (digits-only version, no BEGIN/COMMIT),
  then bump the migration-list pins in `store/meta_test.go` and `meta_edge_test.go`.
- **New route:** add a `route()` entry in `api.go`, do access checks in the handler, map store errors
  with `writeStoreError`, publish an event only when the store reports a change.
- **New product:** register it in `index.tsx`. Tests that count `registerProduct` calls must be updated.

## Commands

- Go: `cd workbench/server && GOFLAGS=-p=1 go vet ./... && go test . -count=1 && go test ./store/ -count=1 -p=1`
  (store tests need the local `workbench_test` DB). `-race` runs only in CI.
- Webapp: `cd webapp/workbench && npx jest && npx tsc --noEmit && npx webpack --mode production`, then
  `npm run check -w workbench` from `webapp/`. Workbench sources must use LF line endings.
