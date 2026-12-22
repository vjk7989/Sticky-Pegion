// H16: the case list returns at most 2000 cases and says it is cut; the run list returns at most 200 runs.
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

const sc = nl('workbench/server/store/qa_cases.go');
expect((/testCasesLimit += 2000\n/).test(sc), 'qa_cases.go: testCasesLimit is not 2000');
const l = body(sc, 'func (s *Store) ListTests(');
expect(l.includes('ORDER BY title COLLATE "C", id LIMIT $2`, projectID, testCasesLimit+1)'), 'ListTests: does not ask for limit+1 cases');
expect(l.includes('if len(cases) > testCasesLimit {\n\t\treturn suites, cases[:testCasesLimit], true, nil\n\t}\n\treturn suites, cases, false, nil'), 'ListTests: the cut is not flagged');
const sr = nl('workbench/server/store/qa_runs.go');
expect((/testRunLimit += 200\n/).test(sr), 'qa_runs.go: testRunLimit is not 200');
expect(body(sr, 'func (s *Store) ListTestRuns(').includes('ORDER BY u.create_at DESC, u.id LIMIT $2`, projectID, testRunLimit)'), 'ListTestRuns: not the newest 200');
expect(body(nl('workbench/server/api_qa_cases.go'), 'func (p *Plugin) handleListTests(').includes('"truncated": truncated'), 'api_qa_cases.go: truncated is not returned');
expect(nl('webapp/workbench/src/components/qa_cases.tsx').includes("{data.truncated && <p style={styles.muted}>{'Showing the first 2000 cases'}</p>}"), 'qa_cases.tsx: the cut is not shown');
done('H16 test lists are capped');
