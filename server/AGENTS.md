# AGENTS.md

Never run `go mod tidy` directly. Always run `make modules-tidy` instead — it excludes private enterprise imports that would otherwise break the tidy.

In this fork, never run `make i18n-extract` (ADR-013: it drops 171 enterprise-only ids). Edit `i18n/en.json` directly, keeping key order and each entry's `description`, then check with `make i18n-verify`.

Every entry in `i18n/en.json` carries a `description` explaining where the string appears and how it is used. It is context for translators, human or AI, and the one field a person is expected to write by hand: a new id needs one, and CI fails until it has it. The server never reads it — go-i18n parses only `id` and `translation` and discards the rest — so it is not worth stripping before release.

Locale catalogs may be edited by branding scripts (`branding/rebrand_text.py`, `branding/rebrand_links.py`).

Do not interpolate internal file-store or filesystem paths into error text shown to non-admin users. Keep that text generic and put the path only in the server log; error details reach any client when developer mode is enabled.

Prefer request-scoped loggers when logging from request paths. If a method needs to log and does not have access to the request logger, it is reasonable to add `request.CTX` to the method signature when the caller can provide it.
In the store layer, do not use `context.Context` in store method signatures. Use `request.CTX` and only call `rctx.Context()` inside internals that require a standard `context.Context`.

## Modules

The main module is `github.com/stickypigeon/sticky-pigeon/server` (ADR-095; renamed from the upstream `server/v8` module). `server/public` keeps its upstream path `github.com/mattermost/mattermost/server/public`. On a branch made before the rename, run `python branding/rename_module.py --apply`, then `gofmt -w` the changed files.

`server/go.work` (gitignored, created by `make setup-go-work`, which the local `make` targets and CI run) resolves `github.com/mattermost/mattermost/server/public` to the local `server/public` directory. Read public types from `server/public`, not from the version pinned in `server/go.mod`. A new symbol in `server/public` needs no `replace` directive or version bump in `server/go.mod`.

## API layer (`channels/api4`)

- Do permission, ownership and request-precondition checks in the api4 handler before calling the app layer. App methods called from api4 assume the caller is already authorized; add a new endpoint's checks in the handler.
- `c.Params.Page` and `c.Params.PerPage` are parsed in `channels/web/params.go` before the handler runs: `Page` defaults to 0, and `PerPage` defaults to 60 and is capped at 200. Use them directly, without per-handler defaulting or clamping.
- A feature-flag check inside an `Init*` route-registration function runs once at startup, so enabling that flag needs a restart. Flags read inside a handler take effect at runtime. In tests, set route-gating flags through `SetupConfig`; flags read inside handlers can be changed with `th.App.UpdateConfig`.

## Tests

- In api4 tests, `SetupConfig(t, fn)` already calls `InitLogin`, which creates and logs in the system admin, system manager, team admin and basic users. Call `InitBasic` only when the test needs the basic team, channels or posts.
- Integration tests reach backing services (MinIO, Azurite, Postgres, LDAP, Inbucket) through `CI_*_HOST`/`CI_*_PORT` and default to localhost, as started by `make start-docker`. Follow that pattern; do not `t.Skip` when the variables are unset.
