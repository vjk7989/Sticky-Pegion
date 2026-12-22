// H16: a link to a soft-deleted issue reads as no link, and a deleted issue cannot be linked.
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

const sr = nl('workbench/server/store/qa_runs.go');
const i = sr.indexOf('testResultSelect = `');
const sel = sr.slice(i, sr.indexOf('`\n)', i));
expect(sel.includes('LEFT JOIN wb_issues i ON i.id = r.issue_id AND i.delete_at = 0'), 'testResultSelect: a deleted issue is still joined');
expect(sel.includes("COALESCE(i.id, ''), COALESCE(i.number, 0),"), 'testResultSelect: id and number are not read from the live issue');
expect(!sel.includes('r.issue_id, '), 'testResultSelect: the raw issue_id is returned');
for (const f of ['GetTestResult', 'GetTestRun']) {
    expect(body(sr, `func (s *Store) ${f}(`).includes('testResultSelect+'), `${f}: does not use testResultSelect`);
}
expect(body(sr, 'func (s *Store) PatchTestResult(').includes('number = $2 AND delete_at = 0`'), 'PatchTestResult: a deleted issue can be linked');
done('H16 deleted issues read as unlinked');
