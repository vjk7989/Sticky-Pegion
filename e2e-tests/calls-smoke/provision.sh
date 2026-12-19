#!/usr/bin/env bash
# Provisions a running server for the Calls smoke test and writes out/state.json.
# Env: BASE (default http://localhost:8065), WORKBENCH_TGZ, CALLS_TGZ.
# Creates admin + 2 users + team, installs both plugins, asserts they run and
# that Calls allows group calls without a licence, then makes the call channel
# (through the workbench rooms API when this checkout has it, else a plain public channel).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
BASE="${BASE:-http://localhost:8065}"
PW='Smoke-Passw0rd!x1'
OUT="$HERE/out"
mkdir -p "$OUT"
: "${WORKBENCH_TGZ:?}" "${CALLS_TGZ:?}"

api() { # method path [json]; prints body, fails on non-2xx
    local m=$1 p=$2 d=${3:-}
    if [ -n "$d" ]; then
        curl -sS --fail-with-body -X "$m" -H "Authorization: Bearer ${TOKEN:-}" -H 'Content-Type: application/json' -d "$d" "$BASE$p"
    else
        curl -sS --fail-with-body -X "$m" -H "Authorization: Bearer ${TOKEN:-}" "$BASE$p"
    fi
}
login() { # login_id -> token on stdout
    curl -sS -D - -o /dev/null -X POST -H 'Content-Type: application/json' \
        -d "{\"login_id\":\"$1\",\"password\":\"$PW\"}" "$BASE/api/v4/users/login" | tr -d '\r' | sed -n 's/^[Tt]oken: *//p'
}

TOKEN=""
# The first user created on an empty server becomes the system admin.
api POST /api/v4/users "{\"email\":\"admin@example.com\",\"username\":\"smokeadmin\",\"password\":\"$PW\"}" >/dev/null
TOKEN="$(login smokeadmin)"
[ -n "$TOKEN" ] || { echo "admin login failed" >&2; exit 1; }

TEAM_JSON="$(api POST /api/v4/teams '{"name":"smoke","display_name":"Smoke","type":"O"}')"
TEAM_ID="$(jq -r .id <<<"$TEAM_JSON")"
ADMIN_ID="$(api GET /api/v4/users/me | jq -r .id)"

USERS='[]'
for n in 1 2; do
    u="$(api POST /api/v4/users "{\"email\":\"smoke$n@example.com\",\"username\":\"smokeuser$n\",\"password\":\"$PW\"}")"
    uid="$(jq -r .id <<<"$u")"
    api POST "/api/v4/teams/$TEAM_ID/members" "{\"team_id\":\"$TEAM_ID\",\"user_id\":\"$uid\"}" >/dev/null
    USERS="$(jq -c ". + [{\"id\":\"$uid\",\"username\":\"smokeuser$n\"}]" <<<"$USERS")"
done
USERS="$(jq -c ". + [{\"id\":\"$ADMIN_ID\",\"username\":\"smokeadmin\"}]" <<<"$USERS")"

echo "== installing plugins"
for f in "$WORKBENCH_TGZ" "$CALLS_TGZ"; do
    curl -sS --fail-with-body -X POST -H "Authorization: Bearer $TOKEN" -F "plugin=@$f" -F force=true "$BASE/api/v4/plugins" >/dev/null
done
api POST /api/v4/plugins/com.stickypigeon.workbench/enable >/dev/null
api POST /api/v4/plugins/com.mattermost.calls/enable >/dev/null

echo "== waiting for both plugins to run (state 2)"
ok=""
for _ in $(seq 1 60); do
    st="$(api GET /api/v4/plugins/statuses)"
    n="$(jq '[.[] | select((.plugin_id=="com.stickypigeon.workbench" or .plugin_id=="com.mattermost.calls") and .state==2)] | length' <<<"$st")"
    [ "$n" = "2" ] && { ok=1; break; }
    sleep 2
done
echo "$st" | jq -c '[.[] | {plugin_id, state, version}]'
[ -n "$ok" ] || { echo "FAIL: plugins not both active" >&2; exit 1; }

echo "== Calls client config (as a normal user): group calls must be allowed without a licence"
UTOKEN="$(login smokeuser1)"
CFG="$(curl -sS --fail-with-body -H "Authorization: Bearer $UTOKEN" "$BASE/plugins/com.mattermost.calls/config")"
echo "$CFG" | jq -c '{GroupCallsAllowed, DefaultEnabled, HostControlsAllowed, ICEServersConfigs}'
[ "$(jq -r .GroupCallsAllowed <<<"$CFG")" = "true" ] || { echo "FAIL: GroupCallsAllowed is not true" >&2; exit 1; }
LIC="$(api GET /api/v4/license/client?format=old | jq -c '{IsLicensed}')"
echo "server licence: $LIC"

ROOM_ID=""
if [ -f "$HERE/../../workbench/server/api_rooms.go" ]; then
    echo "== creating the room through the workbench rooms API"
    R="$(api POST "/plugins/com.stickypigeon.workbench/api/v1/teams/$TEAM_ID/rooms" '{"name":"Smoke room","x":0,"y":0,"w":2,"h":2}')"
    echo "$R" | jq -c .
    ROOM_ID="$(jq -r .id <<<"$R")"
    CHANNEL_ID="$(jq -r .channel_id <<<"$R")"
    CHANNEL_NAME="$(jq -r .channel_name <<<"$R")"
else
    echo "== no rooms API in this checkout; using a plain public channel"
    C="$(api POST /api/v4/channels "{\"team_id\":\"$TEAM_ID\",\"name\":\"smoke-room\",\"display_name\":\"Smoke room\",\"type\":\"O\"}")"
    CHANNEL_ID="$(jq -r .id <<<"$C")"
    CHANNEL_NAME="smoke-room"
fi
# Calls lists only channels the asking user belongs to, so everyone joins up front.
for uid in $(jq -r '.[].id' <<<"$USERS"); do
    api POST "/api/v4/channels/$CHANNEL_ID/members" "{\"user_id\":\"$uid\"}" >/dev/null || true
done

# The client config reports DefaultEnabled=false, so calls are off in new channels: enable them here.
api POST "/plugins/com.mattermost.calls/$CHANNEL_ID" '{"enabled":true}' >/dev/null

jq -n --arg base "$BASE" --arg team "smoke" --arg tid "$TEAM_ID" --arg cid "$CHANNEL_ID" --arg cn "$CHANNEL_NAME" \
    --arg room "$ROOM_ID" --arg pw "$PW" --argjson users "$USERS" \
    '{base:$base,team:$team,teamId:$tid,channelId:$cid,channelName:$cn,roomId:$room,password:$pw,users:$users}' >"$OUT/state.json"
echo "provisioned; state in $OUT/state.json"
