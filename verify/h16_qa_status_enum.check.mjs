// H16: a result status is one of untested, passed, failed, blocked, in the store, the column and the web type.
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

const b = body(nl('workbench/server/store/qa_runs.go'), 'func (s *Store) PatchTestResult(');
expect(b.includes('if !slices.Contains([]string{"untested", "passed", "failed", "blocked"}, *p.Status) {\n\t\t\treturn nil, invalid("status",'), 'PatchTestResult: status is not limited to the four');
expect(nl('workbench/server/store/migrations/000014_qa.up.sql').includes("status VARCHAR(8) NOT NULL DEFAULT 'untested' CHECK (status IN ('untested','passed','failed','blocked'))"), 'migration: status CHECK differs');
expect(nl('webapp/workbench/src/types.ts').includes("export type TestStatus = 'untested' | 'passed' | 'failed' | 'blocked';"), 'types.ts: TestStatus differs');
expect(nl('webapp/workbench/src/components/qa_runs.tsx').includes("const STATUS_NAMES: Record<TestStatus, string> = {untested: 'Untested', passed: 'Passed', failed: 'Failed', blocked: 'Blocked'};"), 'qa_runs.tsx: status options differ');
done('H16 result status is an enum of four');
