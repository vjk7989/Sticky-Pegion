// H17: every release endpoint checks team membership first and all routes use withDocControl.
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
// order: every part is present and each comes after the one before it.
const order = (s, ...parts) => {
    let at = -1;
    return parts.every((p) => {
        at = s.indexOf(p, at + 1);
        return at >= 0;
    });
};

const api = code(nl('workbench/server/api_doc_control.go'));
const guard = (f) => new RegExp(`\\{\\n\\td := p\\.${f}\\(w, r\\)\\n\\tif d == nil \\{\\n\\t\\treturn\\n\\t\\}`);
const first = {
    handleListDocReleases: 'docAccess',
    handleSubmitDocRelease: 'docAccess',
    handleGetDocRelease: 'releaseAccess',
    handleListDocReaders: 'releaseAccess',
    handleSignDocRelease: 'releaseAccess',
    handleCloseDocRelease: 'releaseAccess',
};
for (const [h, f] of Object.entries(first)) {
    expect(guard(f).test(body(api, `func (p *Plugin) ${h}(`)), `${h} does not start with ${f}`);
}
expect((api.match(/func \(p \*Plugin\) handle\w+/g) || []).length === Object.keys(first).length, 'a release handler is not covered by this check');
expect(order(body(api, 'func (p *Plugin) releaseAccess('), 'p.docControl.GetDocRelease(', 'if !p.teamAccess(w, r, d.Release.TeamID) {\n\t\treturn nil', '\treturn d'), 'releaseAccess does not check the team before returning the release');
expect(order(body(code(nl('workbench/server/api_docs.go')), 'func (p *Plugin) docAccess('), 'p.docs.GetDoc(', 'p.teamAccess(w, r, d.TeamID)'), 'docAccess does not check the team');
const lines = nl('workbench/server/api.go').split('\n').filter((l) => (/HandleFunc\("[^"]*(\/releases|\/doc-releases)\b/).test(l));
expect(lines.length === 5, `api.go: ${lines.length} release routes, not 5`);
for (const l of lines) {
    const methods = (l.match(/http\.Method\w+:/g) || []).length;
    expect((l.match(/: dc\(p\.handle\w+\)/g) || []).length === methods, `api.go: a route is not wrapped in withDocControl: ${l.trim()}`);
}
done('H17 team member only');
