#!/usr/bin/env bash
# Provisions a running server for the Agents smoke test and writes out/state.json.
# Env: BASE (default http://localhost:8065), WORKBENCH_TGZ, AGENTS_TGZ (the workflow downloads $AGENTS_URL to it),
#      FAKE_LLM_PORT (default 18080), FAKE_LLM_QUERY (default SMOKE).
# Starts the fake LLM, creates admin + user A (team "smoke") + user B (team "other" only), a Tracker project with one
# issue, installs and enables both plugins, enables the workbench MCP server, and saves the Agents config.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
BASE="${BASE:-http://localhost:8065}"
PW='Smoke-Passw0rd!x1'
OUT="$HERE/out"
mkdir -p "$OUT"
: "${WORKBENCH_TGZ:?}" "${AGENTS_TGZ:?}"
FAKE_LLM_PORT="${FAKE_LLM_PORT:-18080}"
export FAKE_LLM_PORT FAKE_LLM_QUERY="${FAKE_LLM_QUERY:-SMOKE}" FAKE_LLM_LOG="$OUT/fake_llm.jsonl"
WB=com.stickypigeon.workbench
AGENTS=mattermost-ai
BOT_NAME=smokebot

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

echo "== starting the fake LLM on 127.0.0.1:$FAKE_LLM_PORT"
: >"$FAKE_LLM_LOG"
nohup node "$HERE/fake_llm.mjs" >"$OUT/fake_llm.log" 2>&1 &
echo $! >"$OUT/fake_llm.pid"
for _ in $(seq 1 20); do
    curl -fsS "http://127.0.0.1:$FAKE_LLM_PORT/v1/models" >/dev/null 2>&1 && break
    sleep 0.5
done
curl -fsS "http://127.0.0.1:$FAKE_LLM_PORT/v1/models" >/dev/null || { echo "fake LLM did not start" >&2; exit 1; }

TOKEN=""
# The first user created on an empty server becomes the system admin.
api POST /api/v4/users "{\"email\":\"admin@example.com\",\"username\":\"smokeadmin\",\"password\":\"$PW\"}" >/dev/null
TOKEN="$(login smokeadmin)"
[ -n "$TOKEN" ] || { echo "admin login failed" >&2; exit 1; }

TEAM_ID="$(api POST /api/v4/teams '{"name":"smoke","display_name":"Smoke","type":"I"}' | jq -r .id)"
OTHER_TEAM_ID="$(api POST /api/v4/teams '{"name":"other","display_name":"Other","type":"I"}' | jq -r .id)"
USER_A="$(api POST /api/v4/users "{\"email\":\"smokea@example.com\",\"username\":\"smokeusera\",\"password\":\"$PW\"}" | jq -r .id)"
USER_B="$(api POST /api/v4/users "{\"email\":\"smokeb@example.com\",\"username\":\"smokeuserb\",\"password\":\"$PW\"}" | jq -r .id)"
api POST "/api/v4/teams/$TEAM_ID/members" "{\"team_id\":\"$TEAM_ID\",\"user_id\":\"$USER_A\"}" >/dev/null
api POST "/api/v4/teams/$OTHER_TEAM_ID/members" "{\"team_id\":\"$OTHER_TEAM_ID\",\"user_id\":\"$USER_B\"}" >/dev/null

echo "== installing plugins"
for f in "$WORKBENCH_TGZ" "$AGENTS_TGZ"; do
    curl -sS --fail-with-body -X POST -H "Authorization: Bearer $TOKEN" -F "plugin=@$f" -F force=true "$BASE/api/v4/plugins" >/dev/null
done
api POST "/api/v4/plugins/$WB/enable" >/dev/null
api POST "/api/v4/plugins/$AGENTS/enable" >/dev/null

echo "== waiting for both plugins to run (state 2)"
ok=""
for _ in $(seq 1 60); do
    st="$(api GET /api/v4/plugins/statuses)"
    n="$(jq "[.[] | select((.plugin_id==\"$WB\" or .plugin_id==\"$AGENTS\") and .state==2)] | length" <<<"$st")"
    [ "$n" = "2" ] && { ok=1; break; }
    sleep 2
done
echo "$st" | jq -c '[.[] | {plugin_id, state, version}]'
[ -n "$ok" ] || { echo "FAIL: plugins not both active" >&2; exit 1; }

echo "== seeding a Tracker project and one issue"
MARKER="$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')"
TITLE="SMOKE login failure $MARKER"
PROJ="$(api POST "/plugins/$WB/api/v1/teams/$TEAM_ID/projects" '{"identifier":"SMK","name":"Smoke project"}')"
PROJECT_ID="$(jq -r .id <<<"$PROJ")"
STATUS_ID="$(api GET "/plugins/$WB/api/v1/projects/$PROJECT_ID" | jq -r '.statuses[0].id')"
ISSUE="$(api POST "/plugins/$WB/api/v1/projects/$PROJECT_ID/issues" "$(jq -nc --arg t "$TITLE" --arg s "$STATUS_ID" '{title:$t,status_id:$s}')")"
ISSUE_KEY="SMK-$(jq -r .number <<<"$ISSUE")"
echo "issue: $ISSUE_KEY $TITLE"

echo "== waiting for the workbench MCP server to register with Agents"
TOOLS_CFG='{"enabled":true,"tool_configs":[{"name":"search_issues","policy":"auto_run_in_dm","enabled":true},{"name":"get_issue","policy":"auto_run_in_dm","enabled":true}]}'
ok=""
for _ in $(seq 1 60); do
    if api PUT "/plugins/$AGENTS/admin/mcp/plugin-servers/$WB" "$TOOLS_CFG" >/dev/null 2>&1; then ok=1; break; fi
    sleep 2
done
[ -n "$ok" ] || { echo "FAIL: workbench MCP server never registered" >&2; exit 1; }

echo "== saving the Agents config (fake LLM service + bot)"
CFG="$(api GET "/plugins/$AGENTS/admin/config")"
NEWCFG="$(jq -c --arg url "http://127.0.0.1:$FAKE_LLM_PORT" --arg wb "plugin://$WB" --arg bn "$BOT_NAME" '
    .services = [{id:"fakesvc",name:"Fake LLM",type:"openaicompatible",apiKey:"test",apiURL:$url,defaultModel:"fake-model"}]
    | .bots = [{id:"smokebotid",name:$bn,displayName:"Smoke Bot",serviceID:"fakesvc",model:"fake-model",customInstructions:"",
        enabledMCPTools:[{server_origin:$wb,tool_name:"search_issues"},{server_origin:$wb,tool_name:"get_issue"}],autoEnableNewMCPTools:false}]
    | .mcp.enabled = true' <<<"$CFG")"
api PUT "/plugins/$AGENTS/admin/config" "$NEWCFG" >/dev/null

echo "== waiting for the bot user"
BOT_ID=""
ATOKEN="$(login smokeusera)"
for _ in $(seq 1 60); do
    BOT_ID="$(curl -sS -H "Authorization: Bearer $ATOKEN" "$BASE/plugins/$AGENTS/ai_bots" | jq -r --arg bn "$BOT_NAME" '.bots[]? | select(.username==$bn) | .id' 2>/dev/null || true)"
    [ -n "$BOT_ID" ] && break
    sleep 2
done
[ -n "$BOT_ID" ] || { echo "FAIL: bot $BOT_NAME not listed by /ai_bots" >&2; exit 1; }

jq -n --arg base "$BASE" --arg pw "$PW" --arg bot "$BOT_ID" --arg botName "$BOT_NAME" --arg key "$ISSUE_KEY" --arg title "$TITLE" \
    --arg a "$USER_A" --arg b "$USER_B" --arg tid "$TEAM_ID" --arg otid "$OTHER_TEAM_ID" --arg log "$FAKE_LLM_LOG" \
    --arg wb "$WB" --arg agents "$AGENTS" \
    '{base:$base,password:$pw,botId:$bot,botName:$botName,issueKey:$key,issueTitle:$title,userA:{id:$a,username:"smokeusera"},userB:{id:$b,username:"smokeuserb"},teamId:$tid,otherTeamId:$otid,fakeLlmLog:$log,workbenchId:$wb,agentsId:$agents}' >"$OUT/state.json"
echo "provisioned; state in $OUT/state.json"
