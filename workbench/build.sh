#!/usr/bin/env bash
# Builds the workbench plugin tarball: workbench/dist/<id>-<version>.tar.gz
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ID="$(sed -n 's/.*"id": *"\([^"]*\)".*/\1/p' "$HERE/plugin.json" | head -n1)"
VERSION="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$HERE/plugin.json" | head -n1)"

(
    cd "$HERE/server"
    rm -rf dist
    GOOS=linux GOARCH=amd64 go build -trimpath -o dist/plugin-linux-amd64 .
    GOOS=windows GOARCH=amd64 go build -trimpath -o dist/plugin-windows-amd64.exe .
)

(cd "$HERE/../webapp/workbench" && npx webpack --mode=production)

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/$ID/server/dist" "$STAGE/$ID/webapp/dist" "$HERE/dist"
cp "$HERE/plugin.json" "$STAGE/$ID/"
cp "$HERE/server/dist/plugin-linux-amd64" "$HERE/server/dist/plugin-windows-amd64.exe" "$STAGE/$ID/server/dist/"
cp "$HERE/../webapp/workbench/dist/main.js" "$STAGE/$ID/webapp/dist/"
tar -czf "$HERE/dist/$ID-$VERSION.tar.gz" -C "$STAGE" "$ID"
echo "built $HERE/dist/$ID-$VERSION.tar.gz"
