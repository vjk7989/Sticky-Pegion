// H16: Create issue uses the existing issue route and then links by number; test-management code creates no issue itself.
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

const tsx = nl('webapp/workbench/src/components/qa_runs.tsx');
const i = tsx.indexOf('const create = () => issueAction(');
const b = tsx.slice(i, tsx.indexOf('\n    });\n', i));
const c = b.indexOf('const issue = await createIssue(project.id, {');
const l = b.indexOf('await patchTestResult(result.id, {issue_number: issue.number});');
expect(i >= 0 && c > 0 && l > c, 'qa_runs.tsx: create does not call createIssue then link by number');
expect(b.includes('created but not linked'), 'qa_runs.tsx: a failed link is not reported');
expect(nl('webapp/workbench/src/client.ts').includes("export const createIssue = (projectId: string, i: NewIssue) => request<Issue>('POST', () => `/projects/${pathSeg(projectId)}/issues`, i);"), 'client.ts: createIssue is not the existing issue route');
for (const f of ['api_qa_cases.go', 'api_qa_runs.go', 'store/qa_cases.go', 'store/qa_runs.go']) {
    expect(!(/CreateIssue|INSERT INTO wb_issues|UPDATE wb_issues/).test(code(nl(`workbench/server/${f}`))), `${f}: creates or changes issues`);
}
done('H16 issues are created by the existing route');
