// Three browsers join one room's call; then a fourth browser (the admin) checks the Office map.
// Usage: node smoke.mjs   (reads out/state.json written by provision.sh)
import {readFileSync, mkdirSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

import {chromium} from 'playwright';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'out');
mkdirSync(out, {recursive: true});
const st = JSON.parse(readFileSync(join(out, 'state.json'), 'utf8'));
const CALLS = 'com.mattermost.calls';
const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({
    args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        '--disable-features=WebRtcHideLocalIpsWithMdns',
        '--autoplay-policy=no-user-gesture-required',
    ],
});

async function open(username) {
    const ctx = await browser.newContext({baseURL: st.base, permissions: ['microphone', 'camera'], viewport: {width: 1280, height: 800}});
    const res = await ctx.request.post('/api/v4/users/login', {
        data: {login_id: username, password: st.password},
        headers: {'X-Requested-With': 'XMLHttpRequest'},
    });
    if (!res.ok()) {
        throw new Error(`login ${username}: ${res.status()}`);
    }
    const token = res.headers().token;
    if (token) {
        await ctx.addCookies([{name: 'MMAUTHTOKEN', value: token, url: st.base}]);
    }
    const jar = (await ctx.cookies()).map((c) => c.name).join(',');
    log(`[${username}] logged in; cookies=${jar}`);
    await ctx.addInitScript(() => {
        try {
            window.localStorage.setItem('__landingPageSeen__', 'true');
        } catch {}
    });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => log(`[${username}] pageerror`, e.message));
    page.on('console', (m) => m.type() === 'error' && log(`[${username}] console.error`, m.text().slice(0, 300)));
    return {ctx, page, username};
}

// Sessions in the room's call, read the way the Office map reads them (/channels), as `who`.
async function sessions(who) {
    const res = await who.ctx.request.get(`/plugins/${CALLS}/channels`, {headers: {'X-Requested-With': 'XMLHttpRequest'}});
    if (!res.ok()) {
        return {n: -1, users: []};
    }
    const list = await res.json();
    const ch = list.find((c) => c.channel_id === st.channelId);
    const ss = ch?.call?.sessions ?? [];
    return {n: ss.length, users: ss.map((s) => s.user_id)};
}

async function waitSessions(who, want, ms) {
    const end = Date.now() + ms;
    let s;
    while (Date.now() < end) {
        s = await sessions(who);
        if (s.n >= want) {
            return s;
        }
        await sleep(1000);
    }
    return s;
}

async function joinCall(who, observer, want) {
    await who.page.goto(`/${st.team}/channels/${st.channelName}`);
    try {
        await who.page.locator('#post_textbox').waitFor({timeout: 60000});
    } catch (e) {
        await who.page.screenshot({path: join(out, `fail-load-${who.username}.png`)});
        log(`[${who.username}] url=${who.page.url()} title=${await who.page.title()}`);
        throw e;
    }
    // Give the Calls plugin time to register its connectCall listener.
    await sleep(3000);
    const attempts = [
        ['postMessage connectCall (what the Office map uses)', () => who.page.evaluate((id) => window.postMessage({type: 'connectCall', channelID: id}, window.origin), st.channelId)],
        ['slash command', async () => {
            await who.page.locator('#post_textbox').fill(want === 1 ? '/call start' : '/call join');
            await who.page.keyboard.press('Enter');
        }],
    ];
    for (const [name, run] of attempts) {
        log(`[${who.username}] joining via ${name}`);
        await run();
        const s = await waitSessions(observer, want, 30000);
        if (s && s.n >= want) {
            log(`[${who.username}] joined; sessions=${s.n}`);
            await who.page.screenshot({path: join(out, `call-${who.username}.png`)});
            return name;
        }
        log(`[${who.username}] not joined after ${name}; sessions=${s?.n}`);
        await who.page.screenshot({path: join(out, `fail-${who.username}-${want}.png`)});
    }
    throw new Error(`${who.username} could not join the call`);
}

let failed = '';
try {
    const people = [];
    for (const u of st.users.filter((x) => x.username !== 'smokeadmin')) {
        people.push(await open(u.username));
    }
    const admin = await open('smokeadmin');
    // A third participant: the admin; the map is checked from a separate browser context afterwards.
    const callers = [...people, admin];
    const via = [];
    for (let i = 0; i < callers.length; i++) {
        via.push(await joinCall(callers[i], callers[0], i + 1));
    }
    const final = await waitSessions(callers[0], 3, 30000);
    log('final sessions', JSON.stringify(final));
    if (final.n !== 3 || new Set(final.users).size !== 3) {
        throw new Error(`expected 3 distinct sessions, got ${JSON.stringify(final)}`);
    }
    log('PASS: 3 sessions connected in one call; join methods:', via.join(' | '));

    if (st.roomId) {
        // The admin is in the call in the browser above, so look at the map from a fresh context as user 1.
        const viewer = await open('smokeuser1');
        await viewer.page.goto(`/${st.team}/office`);
        const tile = viewer.page.locator(`[data-testid="room-${st.roomId}"]`);
        await tile.waitFor({timeout: 60000});
        let n = 0;
        for (let i = 0; i < 30; i++) {
            n = await tile.locator('span[title]').count();
            if (n >= 3) {
                break;
            }
            await sleep(1000);
        }
        await viewer.page.screenshot({path: join(out, 'office-map.png')});
        if (n !== 3) {
            throw new Error(`Office map tile shows ${n} occupants, expected 3`);
        }
        log('PASS: Office map room tile shows 3 occupants');
    } else {
        log('SKIP: Office map check (no rooms API in this checkout)');
    }
} catch (e) {
    failed = String(e?.stack || e);
    log('FAIL', failed);
}
await browser.close();
process.exit(failed ? 1 : 0);
