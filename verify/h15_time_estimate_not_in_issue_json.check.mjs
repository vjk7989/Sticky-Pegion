// H15: the estimate lives in its own column and its own response; the issue struct, the issue code and the issue type carry none.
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

const iss = nl('workbench/server/store/issues.go');
expect(/\ntype Issue struct \{/.test(iss), 'store/issues.go: type Issue not found');
expect(!(/estimate/i).test(iss), 'store/issues.go: mentions an estimate');
expect(!(/estimate/i).test(body(iss, 'type Issue struct')), 'store.Issue has an estimate field');
expect(!(/estimate/i).test(body(iss, 'type IssuePatch struct')), 'store.IssuePatch has an estimate field');
for (const f of ['workbench/server/store/issues.go', 'workbench/server/api_issues.go']) {
    expect(!(/estimate/i).test(code(nl(f))), `${f}: mentions an estimate`);
}
const ty = nl('webapp/workbench/src/types.ts');
for (const t of ['export type Issue = ', 'export type NewIssue = ', 'export type IssuePatch = ']) {
    const i = ty.indexOf(t);
    expect(i >= 0, `types.ts: ${t.trim()} not found`);
    expect(!(/estimate/i).test(ty.slice(i, ty.indexOf('};', i))), `types.ts: ${t.trim()} has an estimate`);
}
expect(nl('workbench/server/store/time.go').includes('EstimateMinutes int           `json:"estimate_minutes"`'), 'store/time.go: IssueTime no longer carries the estimate');
done('H15 the estimate is not part of the issue JSON');
