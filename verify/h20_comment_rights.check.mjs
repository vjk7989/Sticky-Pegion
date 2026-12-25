// H20: Only a comment's author edits it, only the author or a team admin deletes it, and both must still see its issue.
import {expect, done, goFn, goFiles, order, uses, FORBID} from './lib.mjs';

const F = 'api_issue_comments.go';
const ACCESS = 'c, issue, proj := p.issueCommentAccess(w, r)\n\tif c == nil {\n\t\treturn\n';
const patch = goFn(F, 'handlePatchIssueComment');
expect(order(patch, ACCESS, `if c.UserID != requestUser(r) {\n\t\t${FORBID}`, 'p.issueComments.PatchIssueComment(r.Context(), c.ID,'), 'edit: the store is reached before the author check');
expect(!(/isTeamAdmin|requireTeamAdmin/).test(patch), 'edit: a team admin is let in');
expect(order(goFn(F, 'handleDeleteIssueComment'), ACCESS,
    `if user := requestUser(r); c.UserID != user && !p.isTeamAdmin(user, proj.TeamID) {\n\t\t${FORBID}`,
    'p.issueComments.DeleteIssueComment(r.Context(), c.ID)'), 'delete: someone other than the author or a team admin is let in');
expect(order(goFn(F, 'issueCommentAccess'),
    'issue, proj := p.issueAccess(w, mux.SetURLVars(r, map[string]string{"issue_id": c.IssueID}))\n\tif issue == nil {\n\t\treturn nil, nil, nil\n',
    'return c, issue, proj'), 'issueCommentAccess: the team is not checked through the comment\'s issue');
for (const [name, call] of [['handleListIssueComments', 'ListIssueComments(r.Context(), issue.ID)'], ['handleCreateIssueComment', 'CreateIssueComment(r.Context(), issue.ID, requestUser(r), body.Message)']]) {
    expect(order(goFn(F, name), 'p.issueAccess(w, r)\n\tif issue == nil {\n\t\treturn\n', call), `${name}: no team check, or the writer is not the signed-in user`);
}
expect(uses(goFiles(), /\.(Patch|Delete)IssueComment\(/g) === `${F},${F}`, 'a comment is edited or deleted outside the two handlers');
done('H20 comment rights');
