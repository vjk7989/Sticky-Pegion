// H16: every test-management endpoint checks team membership before it reads or writes project data, and all routes use withQA.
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

const api = nl('workbench/server/api_qa_cases.go') + nl('workbench/server/api_qa_runs.go');
const proj = 'proj := p.projectAccess(w, r, mux.Vars(r)["project_id"])\n\tif proj == nil {\n\t\treturn\n\t}';
const suite = 'suite := p.testSuiteAccess(w, r)\n\tif suite == nil {\n\t\treturn\n\t}';
const kase = 'c := p.testCaseAccess(w, r)\n\tif c == nil {\n\t\treturn\n\t}';
const first = {
    handleListTests: proj,
    handleCreateTestSuite: proj,
    handleRenameTestSuite: suite,
    handleDeleteTestSuite: suite,
    handleCreateTestCase: suite,
    handlePatchTestCase: kase,
    handleDeleteTestCase: kase,
    handleListTestRuns: proj,
    handleCreateTestRun: proj,
    handleGetTestRun: 'run, results := p.testRunAccess(w, r)\n\tif run == nil {\n\t\treturn\n\t}',
    handleDeleteTestRun: 'run, _ := p.testRunAccess(w, r)\n\tif run == nil {\n\t\treturn\n\t}',
};
for (const [h, g] of Object.entries(first)) {
    expect(body(api, `func (p *Plugin) ${h}(`).includes(`{\n\t${g}`), `${h} does not start with its team-access check`);
}
const pr = body(api, 'func (p *Plugin) handlePatchTestResult(');
const at = pr.indexOf('if p.projectAccess(w, r, res.ProjectID) == nil {\n\t\treturn\n\t}');
expect(at > 0 && at < pr.indexOf('decodeBody(') && at < pr.indexOf('p.qa.PatchTestResult('), 'handlePatchTestResult does not check the result project before it patches');
const handlers = (api.match(/func \(p \*Plugin\) handle\w+/g) || []).length;
expect(handlers === 12, `${handlers} test handlers, not the 12 this check covers`);
for (const [f, obj] of [['testSuiteAccess', 'suite'], ['testCaseAccess', 'c'], ['testRunAccess', 'run']]) {
    expect(body(api, `func (p *Plugin) ${f}(`).includes(`if p.projectAccess(w, r, ${obj}.ProjectID) == nil {\n\t\treturn nil`), `${f} skips projectAccess`);
}
const lines = nl('workbench/server/api.go').split('\n').filter((l) => (/HandleFunc\(".*\/(tests|test-suites|test-cases|test-runs|test-results)\b/).test(l));
expect(lines.length === 8, `api.go: ${lines.length} test routes, not 8`);
for (const l of lines) {
    const methods = (l.match(/http\.Method\w+:/g) || []).length;
    expect((l.match(/: qa\(p\.handle\w+\)/g) || []).length === methods, `api.go: a route is not wrapped in withQA: ${l.trim()}`);
}
done('H16 test endpoints are for team members only');
