// H20: Every issue file route checks, through the live issue and its project, that the caller is in the team before it
// touches the bytes or the row; only the uploader or a team admin deletes.
import {expect, done, goFn, goFiles, code, nl, order, uses, FORBID, SV} from './lib.mjs';

const F = 'api_issue_files.go';
const handlers = [...code(nl(`${SV}/${F}`)).matchAll(/\nfunc \(p \*Plugin\) (handle\w+)\(/g)].map((m) => m[1]);
expect(handlers.length === 4, `${handlers.length} issue file handlers, not 4`);
for (const h of handlers) {
    expect((/^\nfunc [^\n]+\{\n\t(issue|f), \w+ := p\.issue(File)?Access\(w, r\)\n\tif \1 == nil \{\n\t\treturn\n/).test(goFn(F, h)), `${h}: does not check team access first`);
}
expect(order(goFn(F, 'issueFileAccess'), 'p.issueFiles.GetIssueFile(r.Context(), id)',
    'p.issueAccess(w, mux.SetURLVars(r, map[string]string{"issue_id": f.IssueID}))\n\tif issue == nil {\n\t\treturn nil, nil\n', 'return f, proj'), 'issueFileAccess: the team is not checked through the file\'s issue');
expect(order(goFn('api_issues.go', 'issueAccess'), 'proj := p.projectAccess(w, r, issue.ProjectID)\n\tif proj == nil {\n\t\treturn nil, nil\n', 'return issue, proj'), 'issueAccess: the project is not checked');
expect(order(goFn('api_projects.go', 'projectAccess'), 'if !p.teamAccess(w, r, proj.TeamID) {\n\t\treturn nil\n', 'return proj'), 'projectAccess: the team is not checked');
expect(order(goFn(F, 'handleDeleteIssueFile'), `if user := requestUser(r); f.CreatedBy != user && !p.isTeamAdmin(user, proj.TeamID) {\n\t\t${FORBID}`,
    'p.issueFiles.DeleteIssueFile(r.Context(), f.ID)'), 'delete: someone other than the uploader or a team admin is let in');
expect(goFn(F, 'handleUploadIssueFile').includes('CreatedBy: requestUser(r)}'), 'upload: the uploader is not the signed-in user');
expect(goFn('store/issue_files.go', 'GetIssueFile').includes('issueFileFromSQL+` AND f.id = $1`') &&
    (/issueFileFromSQL = ` FROM wb_issue_files f\s+JOIN wb_issues i ON i\.id = f\.issue_id AND i\.delete_at = 0\s+JOIN wb_projects p ON p\.id = i\.project_id AND p\.delete_at = 0\s+WHERE f\.delete_at = 0`/).test(nl(`${SV}/store/issue_files.go`)), 'GetIssueFile: a deleted file, issue or project is still served');
expect(uses(goFiles(), /\.GetIssueFile\(/g) === F, 'a file is read outside issueFileAccess');
done('H20 issue file team gate');
