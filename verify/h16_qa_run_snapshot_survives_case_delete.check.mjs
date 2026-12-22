// H16: a run result copies suite name, case title and steps, so deleting or editing a case leaves it as it was.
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

const sql = nl('workbench/server/store/migrations/000014_qa.up.sql');
const res = sql.split('\n').find((l) => l.startsWith('CREATE TABLE wb_test_results ')) || '';
expect(res.includes('case_id VARCHAR(26) REFERENCES wb_test_cases(id) ON DELETE SET NULL,'), 'migration: deleting a case does not just null case_id');
expect(res.includes('suite_name VARCHAR(128) NOT NULL, case_title VARCHAR(256) NOT NULL, steps TEXT NOT NULL'), 'migration: results lack the snapshot columns');
expect((res.match(/REFERENCES wb_test_/g) || []).length === 2 && !res.includes('wb_test_suites'), 'migration: results reference more than their run and case');
const sr = nl('workbench/server/store/qa_runs.go');
expect(sr.includes('INSERT INTO wb_test_results (id, run_id, case_id, suite_name, case_title, steps, update_at)\n\t\tSELECT substr(md5($1::text || c.id), 1, 26), $1::varchar, c.id, s.name, c.title, c.steps, $2::bigint'), 'qa_runs.go: the snapshot does not copy name, title and steps');
const sel = sr.slice(sr.indexOf('testResultSelect = `'), sr.indexOf('`\n)', sr.indexOf('testResultSelect = `')));
expect(sel.includes("COALESCE(r.case_id, ''), r.suite_name, r.case_title, r.steps,"), 'qa_runs.go: results are not read from the snapshot columns');
expect(!(/wb_test_cases|wb_test_suites/).test(sel), 'qa_runs.go: reading a result joins the case tables');
expect(!(/wb_test_results|wb_test_runs/).test(nl('workbench/server/store/qa_cases.go')), 'qa_cases.go: case code touches runs or results');
done('H16 a run snapshot survives case deletion');
