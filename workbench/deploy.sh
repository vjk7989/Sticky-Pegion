#!/usr/bin/env bash
# Uploads and enables the workbench plugin on a Mattermost server.
# Env: MM_URL (default http://localhost:8065), MM_ADMIN_TOKEN or MM_ADMIN_USER + MM_ADMIN_PASSWORD.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
MM_URL="${MM_URL:-http://localhost:8065}"
ID="$(sed -n 's/.*"id": *"\([^"]*\)".*/\1/p' "$HERE/plugin.json" | head -n1)"
VERSION="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$HERE/plugin.json" | head -n1)"
TARBALL="$HERE/dist/$ID-$VERSION.tar.gz"
[ -f "$TARBALL" ] || { echo "missing $TARBALL; run build.sh first" >&2; exit 1; }

TOKEN="${MM_ADMIN_TOKEN:-}"
if [ -z "$TOKEN" ]; then
    : "${MM_ADMIN_USER:?set MM_ADMIN_TOKEN or MM_ADMIN_USER and MM_ADMIN_PASSWORD}"
    : "${MM_ADMIN_PASSWORD:?set MM_ADMIN_TOKEN or MM_ADMIN_USER and MM_ADMIN_PASSWORD}"
    json_escape() {
        local v=$1
        v=${v//\\/\\\\}
        v=${v//\"/\\\"}
        v=${v//$'\n'/\\n}
        v=${v//$'\r'/\\r}
        v=${v//$'\t'/\\t}
        printf '%s' "$v"
    }
    BODY="{\"login_id\":\"$(json_escape "$MM_ADMIN_USER")\",\"password\":\"$(json_escape "$MM_ADMIN_PASSWORD")\"}"
    HDRS="$(curl -sS -D - -o /dev/null -X POST -H 'Content-Type: application/json' -d "$BODY" "$MM_URL/api/v4/users/login")"
    echo "$HDRS" | head -n1 | grep -q ' 200' || { echo "login failed: $(echo "$HDRS" | head -n1)" >&2; exit 1; }
    TOKEN="$(echo "$HDRS" | tr -d '\r' | sed -n 's/^[Tt]oken: *//p')"
    [ -n "$TOKEN" ] || { echo "login returned no token" >&2; exit 1; }
fi

curl -sS --fail-with-body -X POST -H "Authorization: Bearer $TOKEN" \
    -F "plugin=@$TARBALL" -F force=true "$MM_URL/api/v4/plugins" >/dev/null
curl -sS --fail-with-body -X POST -H "Authorization: Bearer $TOKEN" \
    "$MM_URL/api/v4/plugins/$ID/enable" >/dev/null
echo "deployed and enabled $ID $VERSION on $MM_URL"
