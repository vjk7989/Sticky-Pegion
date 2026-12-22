// H16: test management touches no websocket, inbox, activity or GitHub code: the store interface is 15 methods and the handlers call nothing else.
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

const bad = /websocket|publish|inbox|activity|github(?!\.com)|notify|telegram|\.events?\b/i;
for (const f of ['api_qa_cases.go', 'api_qa_runs.go', 'store/qa_cases.go', 'store/qa_runs.go']) {
    const src = code(nl(`workbench/server/${f}`));
    expect(!bad.test(src), `${f}: uses ${(bad.exec(src) || [''])[0]}`);
}
const itf = body(nl('workbench/server/api_qa_cases.go'), 'type qaStore interface');
const n = (itf.match(/\n\t[A-Z]\w+\(ctx/g) || []).length;
expect(n === 15, `api_qa_cases.go: qaStore has ${n} methods, not 15`);
const h = (code(nl('workbench/server/api_qa_cases.go')) + code(nl('workbench/server/api_qa_runs.go'))).match(/\bp\.\w+\b/g) || [];
const allowed = new Set(['p.qa', 'p.writeStoreError', 'p.projectAccess', 'p.testSuiteAccess', 'p.testCaseAccess', 'p.testRunAccess', 'p.Title', 'p.Steps', 'p.Status', 'p.Note', 'p.IssueNumber', 'p.id']);
for (const x of new Set(h)) {
    expect(allowed.has(x) || (/^p\.handle/).test(x), `handlers touch ${x}`);
}
done('H16 test management has no websocket event, inbox item or activity entry');
