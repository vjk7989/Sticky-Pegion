// H16: a run holds 1 to 1000 cases; a selection outside that is refused and nothing is stored.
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
expect((/maxTestRunCases += 1000\n/).test(sr), 'qa_runs.go: maxTestRunCases is not 1000');
const b = body(sr, 'func (s *Store) CreateTestRun(');
expect(b.includes('defer func() { _ = tx.Rollback() }()'), 'CreateTestRun: no rollback');
expect(b.includes('LIMIT $6`,\n\t\tid, now, run.ProjectID, len(ids) == 0, pq.Array(ids), maxTestRunCases+1)'), 'CreateTestRun: the snapshot is not limited to 1001');
const check = b.indexOf('if n < 1 || n > maxTestRunCases {\n\t\treturn nil, invalid("suite_ids",');
expect(check > 0 && check < b.indexOf('tx.Commit()'), 'CreateTestRun: the case count is not checked before the commit');
expect(!(/s\.db\.Exec/).test(b), 'CreateTestRun: writes outside the transaction');
done('H16 a run holds 1 to 1000 cases');
