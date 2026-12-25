// H20: Deleting a comment removes its inbox notices, and editing it rewrites their text, in the same transaction; a
// notice is only added while a lock holds off that edit or delete.
import {expect, done, goFn, goFiles, order, count, uses} from './lib.mjs';

const S = 'store/issue_comments.go';
const LOCK = 'issueCommentColsSQL+issueCommentFromSQL+` FOR UPDATE OF c`, id)';
for (const [name, ...writes] of [
    ['DeleteIssueComment', 'UPDATE wb_issue_comments SET delete_at = $2, update_at = $2 WHERE id = $1`, id, now)', '`DELETE FROM wb_inbox WHERE comment_id = $1 AND comment_id <> \'\'`, id)'],
    ['PatchIssueComment', 'UPDATE wb_issue_comments SET message = $2', '`UPDATE wb_inbox SET snippet = $2 WHERE comment_id = $1 AND comment_id <> \'\'`, id, truncRunes(msg, maxSnippetRunes))'],
]) {
    const b = goFn(S, name);
    expect(order(b, 's.db.BeginTx(', LOCK, ...writes, 'tx.Commit()'), `${name}: the comment and its notices do not change together`);
    expect(count(b, /tx\.Commit\(\)/g) === 1 && count(b, /s\.db\./g) === 1, `${name}: more than one transaction`);
}
const add = goFn(S, 'AddCommentNotices');
expect(order(add, 's.db.BeginTx(', 'issueCommentFromSQL+` FOR SHARE OF c`, commentID)', 'INSERT INTO wb_inbox', 'actorID, snippet, commentID, now)', 'tx.Commit()') && count(add, /s\.db\./g) === 1,
    'AddCommentNotices: a notice can be added to a comment being deleted, or without its comment id');
expect(uses(goFiles(), /UPDATE wb_issue_comments SET delete_at/g) === S && uses(goFiles(), /DELETE FROM wb_issue_comments/g) === '', 'a comment is deleted some other way');
done('H20 comment delete clears inbox');
