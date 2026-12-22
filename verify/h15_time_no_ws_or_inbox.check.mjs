// H15: time touches no websocket, inbox, activity or GitHub code: the time store interface is the seven methods, and the handlers call nothing else.
import {expect, done, read} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const body = (src, head) => {
    const i = src.indexOf(head);
    if (i < 0) {
        return '';
    }
    const j = src.indexOf('\n}\n', i);
    return src.slice(i, j < 0 ? src.length : j);
};
const code = (s) => s.replace(/\/\/.*$/gm, '');

const api = code(nl('workbench/server/api_time.go'));
const st = code(nl('workbench/server/store/time.go'));
const bad = /websocket|publish|p\.inbox|inbox|activity|github(?!\.com)|notify|p\.eventInbox|telegram|\.events?\b/i;
expect(!bad.test(api), `api_time.go: uses ${(bad.exec(api) || [''])[0]}`);
expect(!bad.test(st), `store/time.go: uses ${(bad.exec(st) || [''])[0]}`);
const itf = body(nl('workbench/server/api_time.go'), 'type timeStore interface');
const n = (itf.match(/\n\t[A-Z]\w+\(ctx/g) || []).length;
expect(n === 7, `api_time.go: timeStore has ${n} methods, not 7`);
const h = api.match(/p\.(\w+)\./g) || [];
const allowed = new Set(['p.time.', 'p.writeStoreError', 'p.isTeamAdmin', 'p.issueAccess', 'p.projectAccess', 'p.requireTeamUser']);
for (const x of new Set(h)) {
    expect(allowed.has(x), `api_time.go: handler touches ${x}`);
}
done('H15 time has no websocket event, inbox item or activity entry');
