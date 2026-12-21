// H13: Telegram calls /webhooks/telegram with no Mattermost user, so it is registered on the root
// router, outside the /api/v1 subrouter and not wrapped in route() (which requires a user). Every
// /api/v1 Telegram route goes through route(). setWebhook points Telegram at that root path.
// H13b adds a second root webhook (GitHub); every root route must be a /webhooks/... handle*Webhook.
import {expect, done, read} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const api = nl('workbench/server/api.go');
const m = (/\nfunc newRouter\(p \*Plugin\) \*mux\.Router \{([\s\S]*?)\n\}/).exec(api);
expect(m, 'api.go: newRouter not found');
const body = m ? m[1] : '';
const lines = body.split('\n');
const sub = lines.findIndex((l) => l === '\tapi := router.PathPrefix("/api/v1").Subrouter()');
expect(sub >= 0, 'api.go: the /api/v1 subrouter is not created from router');
const hook = lines.filter((l) => l.includes('handleTelegramWebhook'));
expect(hook.length === 1, `api.go: handleTelegramWebhook is registered ${hook.length} times, want 1`);
expect(hook[0] === '\trouter.HandleFunc("/webhooks/telegram", p.handleTelegramWebhook)',
    `api.go: the webhook is not registered bare on the root router: ${(hook[0] || '').trim()}`);
expect(api.split('handleTelegramWebhook').length === 2, 'api.go: handleTelegramWebhook is referenced outside newRouter');
expect(!(/router\.(Use|PathPrefix\("\/webhooks)/).test(body), 'api.go: the root router wraps routes in middleware');
const want = {handleTelegramStatus: 'GET', handleTelegramUnlink: 'DELETE', handleTelegramLink: 'POST'};
for (const h of Object.keys(want)) {
    const ls = lines.filter((l) => l.includes(`p.${h}`));
    expect(ls.length === 1, `api.go: ${h} is registered ${ls.length} times, want 1`);
    for (const l of ls) {
        expect((/^\tapi\.HandleFunc\("\/telegram(\/link)?", route\(map\[string\]http\.HandlerFunc\{/).test(l),
            `api.go: ${h} is not an /api/v1 route through route(): ${l.trim()}`);
    }
}
// Root-router routes are webhooks only (Telegram, H13b GitHub): a /webhooks/... path whose handler
// is a handle*Webhook method. The one exception is H14's /mcp, which Agents calls with no Mattermost
// session (h14-root-routes pins its shape). Nothing else, and no /api/v1 route, lives on the root router.
const mcpRoute = '\trouter.HandleFunc("/mcp", func(w http.ResponseWriter, r *http.Request) {';
for (const l of lines) {
    if ((/^\trouter\.(Handle|Path)/).test(l) && l !== mcpRoute) {
        expect((/^\trouter\.HandleFunc\("\/webhooks\/[^"]+", p\.handle[A-Za-z]+Webhook\)$/).test(l),
            `api.go: a root route that is not a /webhooks/... handle*Webhook route: ${l.trim()}`);
    }
}
const r = (/\nfunc route\(handlers map\[string\]http\.HandlerFunc\) http\.HandlerFunc \{[\s\S]*?\n\}/).exec(api);
expect(r && r[0].includes('authed[m] = requireUser(h)'), 'api.go: route() no longer wraps handlers in requireUser');
const id = JSON.parse(read('workbench/plugin.json')).id;
const cfg = nl('workbench/server/configuration.go');
expect(cfg.includes(`strings.TrimRight(siteURL, "/")+"/plugins/${id}/webhooks/telegram"`),
    `configuration.go: setWebhook does not point at /plugins/${id}/webhooks/telegram`);
done('H13 Telegram webhook outside /api/v1');
