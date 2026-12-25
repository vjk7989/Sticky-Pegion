// H20: A comment is told to people mentioned, the assignee and earlier commenters, never to its writer, a bot, a
// deactivated user or someone outside the team, and once per person; an edit tells only newly mentioned people.
import {expect, done, goFn, goFiles, nl, order, count, uses, SV} from './lib.mjs';

const N = 'issue_comment_notify.go';
const n = goFn(N, 'notifyIssueComment');
expect(order(n, 'for _, u := range users {\n\t\tif u == nil || u.DeleteAt > 0 || u.IsBot || !p.API.HasPermissionToTeam(u.Id, teamID, model.PermissionViewTeam) {\n\t\t\tcontinue\n\t\t}\n\t\trecipients = append(recipients, u.Id)',
    'AddCommentNotices(r.Context(), commentID, recipients)'), 'notifyIssueComment: a bot, a deactivated user or an outsider is told');
expect(count(n, /recipients = /g) === 1 && !n.includes('recipients :='), 'notifyIssueComment: recipients are added another way');
expect(order(goFn(N, 'notifyNewIssueComment'), 'ids, err := p.issueComments.IssueCommentAuthors(r.Context(), issue.ID)',
    'if issue.AssigneeID != "" {\n\t\tids = append(ids, issue.AssigneeID)', 'p.notifyIssueComment(r, c.ID, teamID, parseMentions(c.Message), ids)'), 'notifyNewIssueComment: not the mentioned, the assignee and the commenters');
expect(goFn('api_issue_comments.go', 'handlePatchIssueComment').includes('if changed {') &&
    goFn('api_issue_comments.go', 'handlePatchIssueComment').includes('p.notifyIssueComment(r, updated.ID, proj.TeamID, newMentions(updated.Message, prev), nil)'), 'edit: tells more than the newly mentioned people');
const S = 'store/issue_comments.go';
expect((/WHERE issue_id = \$1 AND delete_at = 0 ORDER/).test(goFn(S, 'IssueCommentAuthors')), 'IssueCommentAuthors: authors of deleted comments are told');
const add = goFn(S, 'AddCommentNotices');
expect(order(add, 'if r == actorID {\n\t\t\tcontinue\n', 'INSERT INTO wb_inbox', 'ON CONFLICT (comment_id, user_id) WHERE comment_id <> \'\' DO NOTHING', 'if n > 0 {\n\t\t\titems = append(items, it)'), 'AddCommentNotices: the writer is told, or a person twice');
expect(nl(`${SV}/store/migrations/000018_issue_talk.up.sql`).includes('CREATE UNIQUE INDEX wb_inbox_comment_user ON wb_inbox (comment_id, user_id) WHERE comment_id <> \'\';'), 'migration 18: no unique notice per person and comment');
expect(uses(goFiles(), /\.AddCommentNotices\(/g) === N, 'comment notices are written outside notifyIssueComment');
done('H20 comment notice recipients');
