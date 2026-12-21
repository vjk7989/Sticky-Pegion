// API-only smoke: the Agents plugin answers a DM using the workbench MCP tools against a fake LLM.
// Usage: node smoke.mjs   (reads out/state.json written by provision.sh)
import {readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const st = JSON.parse(readFileSync(join(here, 'out', 'state.json'), 'utf8'));
const TIMEOUT_MS = Number(process.env.SMOKE_TIMEOUT_MS || 90000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`);
    if (!ok) {
        failed++;
    }
};

async function login(username) {
    const res = await fetch(`${st.base}/api/v4/users/login`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({login_id: username, password: st.password}),
    });
    if (!res.ok) {
        throw new Error(`login ${username}: ${res.status}`);
    }
    return res.headers.get('token');
}
const call = async (token, method, path, body) => {
    const res = await fetch(`${st.base}${path}`, {
        method,
        headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'},
        body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json;
    try {
        json = JSON.parse(text);
    } catch {}
    return {status: res.status, ok: res.ok, json, text};
};

// DMs the bot and returns the bot's finished reply (the one carrying the fake LLM's marker), or ''.
async function askBot(token, userId) {
    const ch = await call(token, 'POST', '/api/v4/channels/direct', [userId, st.botId]);
    if (!ch.ok) {
        throw new Error(`create DM: ${ch.status} ${ch.text}`);
    }
    const sentAt = Date.now();
    const post = await call(token, 'POST', '/api/v4/posts', {channel_id: ch.json.id, message: 'find SMOKE issues'});
    if (!post.ok) {
        throw new Error(`post DM: ${post.status} ${post.text}`);
    }
    while (Date.now() - sentAt < TIMEOUT_MS) {
        await sleep(2000);
        const posts = await call(token, 'GET', `/api/v4/channels/${ch.json.id}/posts?since=${sentAt - 1000}`);
        const reply = Object.values(posts.json?.posts ?? {}).find((p) => p.user_id === st.botId && p.message.includes('SMOKE-REPLY:'));
        if (reply) {
            return reply.message;
        }
    }
    return '';
}

const admin = await login('smokeadmin');
const tokenA = await login(st.userA.username);
const tokenB = await login(st.userB.username);

// (1) both plugins active on an unlicensed server
const statuses = await call(admin, 'GET', '/api/v4/plugins/statuses');
const active = (id) => (statuses.json ?? []).some((p) => p.plugin_id === id && p.state === 2);
const lic = await call(admin, 'GET', '/api/v4/license/client?format=old');
check('1 both plugins active', active(st.workbenchId) && active(st.agentsId));
check('1 server is unlicensed', lic.json?.IsLicensed !== 'true', `IsLicensed=${lic.json?.IsLicensed}`);

// (2) workbench MCP server registered, enabled, tools listed
const tools = await call(admin, 'GET', `/plugins/${st.agentsId}/admin/mcp/tools`);
const wb = (tools.json?.servers ?? []).find((s) => s.serverType === 'plugin' && s.name === 'Sticky Pigeon Workbench');
const toolNames = (wb?.tools ?? []).map((t) => t.name);
check('2 workbench MCP server registered and enabled', Boolean(wb?.enabled), wb ? `name=${wb.name} error=${wb.error ?? ''}` : 'not listed');
check('2 tools listed', toolNames.includes('search_issues') && toolNames.includes('get_issue'), toolNames.join(','));

// (3) user A (team member) gets the issue key
const replyA = await askBot(tokenA, st.userA.id);
check('3 A: bot reply contains the issue key', replyA.includes(st.issueKey), replyA.slice(0, 200) || 'no reply before timeout');

// (4) user B (other team only) gets a reply without the issue
const replyB = await askBot(tokenB, st.userB.id);
check('4 B: bot replied', replyB !== '', replyB.slice(0, 200) || 'no reply before timeout');
check('4 B: reply has neither issue key nor title', replyB !== '' && !replyB.includes(st.issueKey) && !replyB.includes(st.issueTitle));

// (5) the fake LLM saw the tool result for A's run
const entries = readFileSync(st.fakeLlmLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const toolResultWithKey = entries.some((e) => (e.body?.messages ?? []).some((m) => m.role === 'tool' && JSON.stringify(m.content).includes(st.issueKey)));
check('5 fake LLM log has the tool result with the issue key', toolResultWithKey, `${entries.length} requests logged`);

if (failed) {
    const c = (x) => (typeof x === 'string' ? x : JSON.stringify(x ?? '')).slice(0, 200);
    entries.forEach((e, i) => {
        const b = e.body || {};
        console.log(`LLM req ${i}: tools=[${(b.tools || []).map((t) => t.function?.name ?? t.name).join(',')}]`);
        (b.messages || []).forEach((m) => {
            const tc = (m.tool_calls || []).map((x) => `${x.function?.name}#${x.id}(${x.function?.arguments})`).join(' ');
            console.log(`  ${m.role}${m.tool_call_id ? ` tool_call_id=${m.tool_call_id}` : ''}${tc ? ` calls=${tc}` : ''} content=${JSON.stringify(c(m.content))}`);
        });
    });
}
console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
