// H16: a result links only to a live issue of its own project, looked up by number.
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
expect(b.includes('`SELECT id FROM wb_issues WHERE project_id = $1 AND number = $2 AND delete_at = 0`,\n\t\t\t\tcur.ProjectID, *p.IssueNumber).Scan(&issueID)'), 'PatchTestResult: the issue is not looked up within the result project');
expect(b.includes('if errors.Is(err, sql.ErrNoRows) {\n\t\t\t\treturn nil, invalid("issue_number",'), 'PatchTestResult: an unknown number is not refused');
expect((b.match(/set\("issue_id", /g) || []).length === 1 && b.includes('set("issue_id", issueID)'), 'PatchTestResult: issue_id is set from somewhere else');
expect(nl('workbench/server/store/qa_runs.go').includes('COALESCE(r.case_id'), 'qa_runs.go: result select not found');
done('H16 issue links stay in the project');
