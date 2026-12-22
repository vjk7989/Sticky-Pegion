// H16: suite and run names are 1-128 characters and case titles 1-256, in the store and in the columns.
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
const sr = nl('workbench/server/store/qa_runs.go');
expect((/maxTestSuiteName = 128\n/).test(sc), 'qa_cases.go: maxTestSuiteName is not 128');
expect((/maxTestCaseTitle = 256\n/).test(sc), 'qa_cases.go: maxTestCaseTitle is not 256');
expect((/maxTestRunName += 128\n/).test(sr), 'qa_runs.go: maxTestRunName is not 128');
expect(body(sc, 'func (s *Store) CreateTestSuite(').includes('contactText("name", t.Name, 1, maxTestSuiteName)'), 'CreateTestSuite: name not bounded');
expect(body(sc, 'func (s *Store) RenameTestSuite(').includes('contactText("name", name, 1, maxTestSuiteName)'), 'RenameTestSuite: name not bounded');
expect(body(sc, 'func (s *Store) CreateTestCase(').includes('contactText("title", c.Title, 1, maxTestCaseTitle)'), 'CreateTestCase: title not bounded');
expect(body(sc, 'func (s *Store) PatchTestCase(').includes('contactText("title", *p.Title, 1, maxTestCaseTitle)'), 'PatchTestCase: title not bounded');
const run = body(sr, 'func (s *Store) CreateTestRun(');
expect(run.includes('name := strings.TrimSpace(run.Name)\n\tif n := utf8.RuneCountInString(name); n < 1 || n > maxTestRunName {\n\t\treturn nil, invalid('), 'CreateTestRun: name not bounded');
const ct = body(nl('workbench/server/store/contacts.go'), 'func contactText(');
expect(ct.includes('v = strings.TrimSpace(v)') && ct.includes('n := utf8.RuneCountInString(v); n < min || n > max {\n\t\treturn "", invalid('), 'contactText: does not trim and bound runes');
const sql = nl('workbench/server/store/migrations/000014_qa.up.sql');
const col = (t, c) => ((sql.split('\n').find((l) => l.startsWith(`CREATE TABLE ${t} `)) || '').match(new RegExp(`[ (]${c} VARCHAR\\((\\d+)\\)`)) || [])[1];
for (const [t, c, n] of [['wb_test_suites', 'name', '128'], ['wb_test_cases', 'title', '256'], ['wb_test_runs', 'name', '128'], ['wb_test_results', 'suite_name', '128'], ['wb_test_results', 'case_title', '256']]) {
    expect(col(t, c) === n, `${t}.${c} is not VARCHAR(${n})`);
}
done('H16 test names and titles are bounded');
