// H17: the frozen copy of a release is never rewritten.
import {expect, done, read, walk, isTest} from './lib.mjs';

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
const gosrc = () => walk('workbench/server', (p) => p.endsWith('.go') && !isTest(p)).map((p) => code(nl(p))).join('\n');

const all = gosrc();
const updates = [...all.matchAll(/UPDATE wb_doc_releases\b[^`"]*/g)].map((m) => m[0]);
expect(updates.length > 0, 'no release update found');
const allowed = ['status', 'effective_at', 'number', 'closed_by', 'closed_at'];
for (const u of updates) {
    let flat = u;
    while ((/\([^()]*\)/).test(flat)) {
        flat = flat.replace(/\([^()]*\)/g, '');
    }
    const set = flat.match(/\bSET\s+([\s\S]*?)\s+WHERE\b/);
    const cols = set ? set[1].split(',').map((c) => c.split('=')[0].trim()) : ['?'];
    const bad = cols.filter((c) => !allowed.includes(c));
    expect(bad.length === 0, `an update writes ${bad.join(', ')} of a release`);
}
expect(!(/(DELETE FROM|TRUNCATE) wb_doc_releases/).test(all), 'releases are deleted');
const submit = body(code(nl('workbench/server/store/doc_control.go')), 'func (s *Store) SubmitDocRelease(');
expect((/INSERT INTO wb_doc_releases \(id, doc_id, title, content,[^`]*`,\s*id, d\.ID, d\.Title, \[\]byte\(d\.Content\),/).test(submit), 'submit does not copy the doc title and content');
const routes = nl('workbench/server/api.go').split('\n').filter((l) => l.includes('"/doc-releases/'));
expect(routes.length > 0 && !routes.some((l) => (/http\.Method(Put|Patch|Delete)/).test(l)), 'api.go: a route edits or deletes a release');
expect(body(nl('webapp/workbench/src/components/doc_control.tsx'), 'function ReleaseText(').includes('editable: false,'), 'the release text is editable');
done('H17 release immutable');
