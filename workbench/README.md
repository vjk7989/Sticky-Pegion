# Sticky Pigeon Workbench plugin

Server (Go) and webapp (React) halves of `com.stickypigeon.workbench`.

## Test

    cd workbench/server && go test ./...
    cd webapp/workbench && npx jest && npx tsc --noEmit
    cd webapp && npm run check -w workbench

## Build

    bash workbench/build.sh

Writes `workbench/dist/com.stickypigeon.workbench-<version>.tar.gz` (version from `plugin.json`).

## Deploy

The server needs `PluginSettings.Enable=true` and `PluginSettings.EnableUploads=true`.
The Tracker rail entry also needs the `ProductRail` feature flag.

    MM_ADMIN_TOKEN=... bash workbench/deploy.sh
    # or
    MM_ADMIN_USER=admin MM_ADMIN_PASSWORD=... bash workbench/deploy.sh

`MM_URL` defaults to `http://localhost:8065`.
