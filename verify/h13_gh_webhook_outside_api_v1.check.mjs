// H13b: GitHub calls /webhooks/github/{project_id} with no Mattermost user, so it is registered once,
// bare, on the root router, outside the /api/v1 subrouter and route(). The webhook handler itself
// answers only POST. The GitHub /api/v1 routes (GET/PUT/DELETE /projects/{project_id}/github) go
// through route(), and connect points GitHub's hook at that same root path.
import {expect, done, read} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const api = nl('workbench/server/api.go');
const m = (/\nfunc newRouter\(p \*Plugin\) \*mux\.Router \{([\s\S]*?)\n\}/).exec(api);
expect(m, 'api.go: newRouter not found');
const lines = (m ? m[1] : '').split('\n');
const sub = lines.indexOf('\tapi := router.PathPrefix("/api/v1").Subrouter()');
expect(sub >= 0, 'api.go: the /api/v1 subrouter is not created from router');
const hook = lines.filter((l) => l.includes('handleGithubWebhook'));
expect(hook.length === 1 && hook[0] === '\trouter.HandleFunc("/webhooks/github/{project_id}", p.handleGithubWebhook)',
    `api.go: handleGithubWebhook is not registered once, bare, on the root router: ${hook.map((l) => l.trim()).join(' | ')}`);
expect(api.split('handleGithubWebhook').length === 2, 'api.go: handleGithubWebhook is referenced outside newRouter');
const want = '\tapi.HandleFunc("/projects/{project_id}/github", route(map[string]http.HandlerFunc{http.MethodGet: p.handleGithubStatus, http.MethodPut: p.handleGithubConnect, http.MethodDelete: p.handleGithubDisconnect}))';
expect(lines.includes(want), 'api.go: the GitHub /api/v1 route is not GET status, PUT connect, DELETE disconnect through route()');
for (const h of ['handleGithubStatus', 'handleGithubConnect', 'handleGithubDisconnect']) {
    expect(api.split(`p.${h}`).length === 2, `api.go: ${h} is registered more than once`);
}
const r = (/\nfunc route\(handlers map\[string\]http\.HandlerFunc\) http\.HandlerFunc \{[\s\S]*?\n\}/).exec(api);
expect(r && r[0].includes('authed[m] = requireUser(h)'), 'api.go: route() no longer wraps handlers in requireUser');

const wh = nl('workbench/server/github_webhook.go');
const h = (/\nfunc \(p \*Plugin\) handleGithubWebhook\(w http\.ResponseWriter, r \*http\.Request\) \{\n([\s\S]*?)\n\}/).exec(wh);
expect(h && h[1].startsWith('\tif r.Method != http.MethodPost {\n\t\twriteError(w, http.StatusMethodNotAllowed, "method not allowed")\n\t\treturn\n\t}'),
    'github_webhook.go: the webhook does not refuse non-POST first');
expect(!(/requestUser\(|Mattermost-User-ID/).test(h ? h[1] : ''), 'github_webhook.go: the webhook depends on a Mattermost user');

const id = JSON.parse(read('workbench/plugin.json')).id;
const conn = nl('workbench/server/api_github.go');
const hooks = conn.match(/c\.createHook\(ctx, owner, name, ([^,]+), secret\)/g) || [];
expect(hooks.length === 1 && hooks[0].includes(`siteURL+"/plugins/${id}/webhooks/github/"+id`),
    `api_github.go: createHook does not point GitHub at /plugins/${id}/webhooks/github/<project id>`);
done('H13b GitHub webhook outside /api/v1');
