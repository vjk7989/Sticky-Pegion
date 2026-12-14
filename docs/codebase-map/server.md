# Server (Go backend) navigation map

Root: `server/`. Paths below are relative to it. Verified to exist at commit fce08d7cbe. `public/` is a separate Go module (excluded from the code graph; use Grep/Glob there). API handlers/App method counts are large: always search by name.

## 1. Layering and request flow

    cmd/mattermost -> web/ -> channels/api4 -> channels/app -> channels/store -> Postgres

| Layer | Key files |
|---|---|
| Entry | `cmd/mattermost/main.go`; `cmd/mattermost/commands/server.go` (`runServer`: `app.NewServer`, `api4.Init(server)`, `web.New(server)`); `cmd/mattermost/commands/root.go`, `jobserver.go`, `db.go`. CLI `cmd/mmctl` is a separate tool. |
| Web (non-API HTTP) | `channels/web/web.go` (`New`, registers OAuth/webhooks/SAML/magic link/static), `channels/web/handlers.go` (`Handler.ServeHTTP`, CSRF, metrics), `channels/web/context.go` (request `Context`, `c.Err`), `channels/web/params.go` (path/query params: `Page`, `PerPage`...), `channels/web/scoped_session.go` |
| API v4 | `channels/api4/api.go`: `Init(srv)` builds `BaseRoutes` (mux subrouters, e.g. `Users`, `User`, `Teams`, `Team`), then calls `api.InitUser()`, `InitBot()`, `InitTeam()`, `InitChannel()`, `InitPost()`... (~line 351+). `InitLocal` (line ~424) registers the local-mode (unix socket, mmctl) routes in `*_local.go` files. |
| Handler wrappers | `channels/api4/handlers.go`: `APIHandler`, `APISessionRequired`, `APISessionRequiredMfa`, `APISessionRequiredTrustRequester`, `APISessionRequiredDisableWhenBusy`, `*Gzip` variants, `APILocal`, `RemoteClusterTokenRequired`. Handler signature `func(c *web.Context, w http.ResponseWriter, r *http.Request)`. |
| App | `channels/app/app.go` (`App`), `channels/app/server.go` (`Server`, `NewServer` ~227, `Start` ~1178), `channels/app/channels.go` (`Channels`, `NewChannels`, plugin env, jobs, AccessControl ~89/207). One file per domain: `post.go`, `channel.go`, `user.go`, `team.go`... |
| Platform service | `channels/app/platform/service.go` (`PlatformService`: store wiring ~343, config store, hub, cluster, search engine, license, metrics), `options.go`, `config.go`, `feature_flags.go`, `web_hub.go`, `web_conn.go` |
| Store interface | `channels/store/store.go` (`Store` interface with `PropertyGroup()/PropertyField()/PropertyValue()` etc.; `//go:generate go run layer_generators/main.go`), `channels/store/errors.go`, `context.go` |
| Store impl | `channels/store/sqlstore/store.go` (+ `*_store.go` per entity, `utils.go`, `migrate.go`) |
| Layers (wrapping order, outermost first) | `localcachelayer` -> `timerlayer` -> `searchlayer` -> `retrylayer` -> `sqlstore`; assembled in `channels/app/platform/service.go:343-354` |
| Generated layers | `channels/store/timerlayer/`, `channels/store/retrylayer/` generated from `channels/store/layer_generators/{timer_layer.go.tmpl,retry_layer.go.tmpl,main.go}`. `searchlayer/` and `localcachelayer/` are hand-written. |
| DB migrations | `channels/db/migrations/postgres/NNNNNN_name.{up,down}.sql` (latest: 000246), `channels/db/migrations/migrations.list`, rules in `channels/db/migrations/README.md`. Runner: `channels/store/sqlstore/migrate.go` (morph). Go-code data migrations: job dirs `channels/jobs/*migration*`. |

Typical flow: gorilla/mux route (api4 `Init*`) -> wrapper builds `web.Context` (session, params, CSRF, audit) -> handler checks permission/preconditions (`c.App.SessionHasPermissionTo...`, `c.RequireXxxId()`) -> `c.App.Method(c.AppContext, ...)` -> `a.Srv().Store().Xxx().Method(...)` -> `c.Err` set on failure / JSON written.

## 2. Directory tables

### server/
| Dir | Purpose |
|---|---|
| `cmd/` | `mattermost` (server binary + commands), `mmctl` (admin CLI) |
| `channels/` | Core product logic (api, app, store, jobs, web, wsapi...) |
| `platform/` | Shared services and infrastructure (cache, filestore, mail, telemetry...) |
| `public/` | Separate module: shared models, plugin API, plugin client lib (importable by plugins) |
| `einterfaces/` | Interfaces for enterprise-only features; OSS has nil/stub impls |
| `enterprise/` | Import hooks/placeholders for the private enterprise repo (`external_imports.go`, `local_imports.go`; elasticsearch, message_export, metrics dirs) |
| `config/` | Config store (file/database backends), env overrides, client-config generation (`client.go`), emitter, diff |
| `i18n/` | Server translation catalogs (`en.json` is edited by hand; other locales by translation run or branding scripts) |
| `templates/` | Email/HTML templates (mjml compiled by `make build-templates`) |
| `build/` | Docker/packaging scripts |
| `scripts/`, `tests/`, `fonts/`, `fips/`, `bin/` | helper scripts, test fixtures, fonts, FIPS build bits, tool binaries |
| `Makefile`, `config.mk`, `docker-compose*.yml`, `go.mod`, `path.go` | build/dev env |

### server/channels/
| Dir | Purpose |
|---|---|
| `api4/` | REST v4 handlers + tests (`apitestlib.go` test harness) |
| `app/` | Business logic; subpackages `platform/`, `email/`, `featureflag/`, `slashcommands/` |
| `store/` | Store interface, sqlstore, layers, `storetest/` shared tests, `searchtest/` |
| `web/` | Router glue, handlers, params, OAuth/SAML/webhooks/static serving |
| `wsapi/` | Inbound websocket request handlers (`api.go`) |
| `jobs/` | Job server, schedulers, workers (one subdir per built-in job) |
| `db/` | SQL migrations |
| `audit/` | Audit logging helpers |
| `utils/` | Misc utils (license, config helpers, fileutils) |
| `testlib/` | Test helpers (DB setup, `main_test` helpers) |
| `manualtesting/` | Manual test endpoints |
| `doc/`, `README.md` | Notes |

### server/platform/
| Dir | Purpose |
|---|---|
| `services/cache` | Cache provider (LRU / cluster-aware) |
| `services/searchengine` | Search engine interface (`interface.go`) + mocks; bleve/ES/OpenSearch impls are enterprise |
| `services/telemetry`, `awsmeter`, `docextractor`, `imageproxy`, `marketplace` | Telemetry, AWS metering, text extraction, image proxy, plugin marketplace client |
| `services/remotecluster`, `sharedchannel` | Shared-channels / remote cluster federation |
| `shared/filestore` | File store backends: `filesstore.go` (interface), `localstore.go`, S3, `azurestore.go` |
| `shared/mail` | SMTP mail sending |
| `shared/templates`, `shared/web`, `shared/mfa`, `shared/healthcheck`, `shared/releases` | HTML templates, web helpers, MFA, health checks, release info |

### server/public/ (separate module)
| Dir | Purpose |
|---|---|
| `model/` | All shared structs (Config, Post, User, Property*, Permission, Role, FeatureFlags, errors `AppError`) |
| `plugin/` | Plugin API (`api.go`), hooks (`hooks.go`), RPC (`client_rpc.go`), environment/supervisor; `*_generated.go` are generated |
| `pluginapi/` | Higher-level plugin helper client |
| `shared/` | `mlog`, `request` (`request.CTX`), `i18n`, `driver` etc. |
| `utils/` | Small utils |

## 3. Key subsystems

- Websockets: hub `channels/app/platform/web_hub.go`, connection `web_conn.go`, router `websocket_router.go`, reliable delivery `websocket_reliable.go`, inbound handlers `channels/wsapi/api.go`, events `public/model/websocket_message.go`, publish via `a.Publish(...)` (platform service), api4 `channels/api4/websocket.go`.
- Plugins: API/hook interfaces `public/plugin/api.go`, `hooks.go`; env/supervisor `public/plugin/environment.go`; server side `channels/app/plugin.go`, `plugin_api.go`, `plugin_install.go`, `plugin_requests.go`, `plugin_signature.go`, `plugin_statuses.go`, `plugin_key_value_store.go`, `plugin_access_control.go`; REST `channels/api4/plugin.go`. Adding an API method requires `make pluginapi` (regenerates glue).
- Jobs: `channels/jobs/server.go`, `jobs.go`, `base_workers.go`, `base_schedulers.go`, `batch_worker.go`; per-job dirs; model `public/model/job.go`; REST `channels/api4/job.go`, `channels/app/job.go`.
- Config: model + defaults `public/model/config.go` (`Config`, `SetDefaults` ~4481); store `config/` (`file.go`, `database.go`, `environment.go` for `MM_*` env overrides); client config `config/client.go` (`GenerateClientConfig`, `GenerateLimitedClientConfig`); app `channels/app/config.go`, `platform/config.go`; REST `channels/api4/config.go`.
- Feature flags: struct `public/model/feature_flags.go` (`FeatureFlags`); sync `channels/app/featureflag/feature_flags_sync.go`; platform `channels/app/platform/feature_flags.go`; env `MM_FEATUREFLAGS_*`.
- i18n: `server/i18n/en.json` (+ `AGENTS.md`, `README.md`); use `i18n.T` / `model.NewAppError("Where", "app.xxx.id", ...)`; extraction via `tools/mmgotool` (not used in this fork; ADR-013).
- Email: `channels/app/email/`, `platform/shared/mail/`, `templates/`.
- Files: `channels/app/file.go`, `file_info.go`, `upload.go` (api4 `file.go`, `upload.go`); backends `platform/shared/filestore/`.
- Search: interface `platform/services/searchengine/interface.go`; app `channels/app/searchengine.go`, `platform/searchengine.go`, `search_backfill.go`; store-level `channels/store/searchlayer/`; ES/OpenSearch/bleve are in the enterprise repo (`einterfaces`, `enterprise/elasticsearch`); api4 `elasticsearch.go`.
- Cluster: `einterfaces/cluster.go`; `channels/app/cluster.go`, `platform/cluster.go`, `cluster_discovery.go`, `cluster_handlers.go`; api4 `cluster.go`; message types `public/model/cluster_message.go`.
- Licensing: `public/model/license.go`, `channels/utils/license*.go`, `channels/app/license.go`, `platform/license.go`, `einterfaces/license.go`, api4 `license.go`.
- Enterprise interfaces: `einterfaces/*.go` (ldap, saml, cloud, compliance, data_retention, message_export, metrics, access_control, pap/pdp, intune, ip_filtering, notification, oauthproviders, autotranslation, jobs/); mocks in `einterfaces/mocks`; registered via `app.RegisterXxxInterface` in `channels/app` init funcs; nil in OSS builds.
- Slash commands: `channels/app/slashcommands/` (`command_*.go`), `channels/app/command.go`, `command_autocomplete.go`; api4 `command.go`.
- Permissions/roles: `public/model/permission.go`, `role.go`; `channels/app/authorization.go` (`SessionHasPermissionTo*`, role/scheme checks), `role.go`, `scheme.go`; api4 `role.go`, `scheme.go`, `permission.go`.
- ABAC / access control: `einterfaces/access_control.go`, `pap.go`, `pdp.go`; `channels/app/access_control.go`, `access_control_decision.go`, `access_control_masking.go`, `access_control_membership*.go`; `channels/api4/access_control.go`; models `public/model/access_control_*.go`, `property_access*.go`. Per root AGENTS.md: read `../enterprise/abac/rules/` before changing any of it.
- Property system / attributes: models `public/model/property_field.go`, `property_value.go`, `property_group.go`, `property_option.go`, `property_permissions*.go`, `property_sync.go`; bounds `public/model/property_field_bounds.go` (`PropertyBounds`), `property_field_attrs_validation.go`; store `channels/store/sqlstore/property_{field,value,group}_store.go`, `property_field_options.go`, `property_field_option_edges.go`; app `channels/app/property_field.go`, `property_value.go`, `property_group.go`, `property_options.go`, `property_field_permissions.go`, `property_field_v3.go`, `property_sync.go`, `property_bounds_breaches.go` (what a bounds change would break), `property_value_plugin_hook.go`, `property_errors.go`; api4 `custom_profile_attributes.go` (`InitCustomProfileAttributes`), `property_options.go`, `property_channel_compliance.go`; app `properties_global_attributes.go`.
- Other domains: content flagging (`app/content_flagging*.go`, api4 `content_flagging.go`), shared channels (`platform/services/sharedchannel`, `remotecluster`, api4 `shared_channel.go`, `remote_cluster.go`), recaps, scheduled posts, drafts, bookmarks.

## 4. Recipes

### New REST endpoint
1. Route + handler in `channels/api4/<domain>.go`, registered from that file's `func (api *API) InitXxx()`; for a new file add the `api.InitXxx()` call in `channels/api4/api.go` (~351+) and, if needed, a `BaseRoutes.Xxx` subrouter in `Init`.
2. Wrap with the right wrapper from `channels/api4/handlers.go` (usually `api.APISessionRequired`); also add `_local.go` variant + `InitLocal` entry if mmctl needs it.
3. Permission/precondition checks in the handler (not app). Use `c.Params.Page/PerPage` directly.
4. Logic in `channels/app/<domain>.go`; return `*model.AppError` (check `channels/app/apperror_baseline.txt` conventions: recent commits migrate AppError -> error).
5. Model types in `public/model/`; client method in `public/model/client4.go`.
6. Tests: `channels/api4/<domain>_test.go` (`Setup`/`SetupConfig`, see `apitestlib.go`). API docs live in `../api/` (`make vet-api` checks).
7. Audit (if mutating): `c.LogAudit...` / audit helpers in `channels/audit/`.

### New store method
1. Add to the entity interface in `channels/store/store.go`.
2. Implement in `channels/store/sqlstore/<entity>_store.go`.
3. `make store-layers` (go generate ./channels/store -> timerlayer, retrylayer) and `make store-mocks` (mockery, `channels/store/.mockery.yaml`).
4. If cached: edit `channels/store/localcachelayer/<entity>_layer.go`; if searchable: `searchlayer/`.
5. Tests in `channels/store/storetest/<entity>_store.go` (shared suite) invoked by `sqlstore/<entity>_store_test.go`.

### New config setting
1. Field + `SetDefaults` + `isValid` in `public/model/config.go` (struct, default, validation).
2. Expose to client if needed: `config/client.go`.
3. Admin console in `webapp` (see webapp map); config diffs/audit via `config/diff.go` automatically.
4. Add any i18n error id in `server/i18n/en.json`.

### New server i18n string
1. Use the id in code (`model.NewAppError(where, "app.domain.what.error", nil, ...)` or `i18n.T`).
2. Edit only `server/i18n/en.json` (include `description`), keeping key order (never `make i18n-extract` in this fork: it drops enterprise-only ids); check with `make i18n-verify`. Other locales are edited only by script (branding).

### New DB migration
1. `make new-migration name=<desc>` (morph; creates up/down in `channels/db/migrations/postgres/`).
2. Follow `channels/db/migrations/README.md` (no table locks, backward compatible to last ESR, never edit shipped migrations).
3. `make migrations-extract` to update `migrations.list`.
4. Update store code/model; add `migration_NNNNNN_test.go` in `channels/store/sqlstore/` if data transforms.

### New feature flag
1. Add field to `FeatureFlags` in `public/model/feature_flags.go` (+ `SetDefaults` entry there); add a `FEATURE_FLAG_REMOVAL:` comment.
2. Read via `a.Config().FeatureFlags.X` (flags in `Init*` route registration need restart; handlers read at runtime).
3. `make default-feature-flags` (regenerates Playwright defaults).
4. Webapp type in `webapp/platform/types` if used client-side.

## 5. Build/test commands (all present in server/Makefile)
- Run: `make run-server` (deps: setup-go-work, start-docker, client), `make run` (server + webapp), `make stop-server`, `make run-cli`, `make run-job-server`, `make run-node`.
- Env: `make setup-go-work`, `make start-docker` / `update-docker` / `stop-docker`.
- Tests: `make test-server`, `test-server-quick` (-short), `test-server-race`, `test-server-ee`, `test-server-elasticsearch`, `test-server-opensearch`, `test-compile`. Single package: `go test ./channels/api4 -run TestName` (needs docker DB).
- Lint: `make check-style` (plugin-checker, vet, golangci-lint, check-go-fix), `make vet`, `make golangci-lint`, `make vet-api`.
- Generated: `make generated` (all), `make layers` (store-layers + pluginapi), `make store-layers`, `make pluginapi`, `make mocks` (store-mocks, filestore-, ldap-, plugin-, einterfaces-, searchengine-, sharedchannel-, misc-, email-, platform-, mmctl-, cache-mocks), `make gen-serialized`, `make migrations-extract`, `make build-templates`, `make default-roles-permissions`, `make default-feature-flags`.
- Other: `make modules-tidy` (never raw `go mod tidy`), `make i18n-verify`, `make new-migration name=...`.

## 6. Gotchas
- `go.work` is gitignored; created by `make setup-go-work`. It points `server/public` at the local dir; read public types from there, not the version in go.mod.
- Authorization lives in api4 handlers; app methods assume the caller is authorized.
- `c.Params.PerPage` defaults to 60, capped at 200 (`channels/web/params.go`); Page defaults to 0. No per-handler clamping.
- Feature-flag checks inside `Init*` need a restart; in tests set them via `SetupConfig`, handler-read flags via `th.App.UpdateConfig`.
- `SetupConfig` already runs `InitLogin` (admin, system manager, team admin, basic user); call `InitBasic` only for basic team/channels/posts.
- Store layer: no `context.Context` in store signatures; use `request.CTX` (`rctx.Context()` only internally). Prefer request-scoped loggers.
- Do not interpolate filesystem/file-store paths into user-visible error text.
- Generated files (`timerlayer`, `retrylayer`, `public/plugin/*_generated.go`, mocks, `migrations.list`) must be regenerated, not hand-edited.
- Integration tests use `CI_*_HOST/PORT` (default localhost); do not `t.Skip` when unset.
- Only `i18n/baseline.json` is reserved for translation runs (branding scripts may edit other catalogs); ABAC changes require reading `../enterprise/abac/rules/`.
- Enterprise code (bleve, ES, LDAP, SAML impls) is not in this repo; only `einterfaces/` contracts are. Tool-graph note: `server/public` is not in the code graph.
