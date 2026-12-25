// H20: Blocked-by links never form a loop of any length: one writer per team walks the live links up from the blocker
// before it writes, and an issue never blocks itself.
import {expect, done, goFn, nl, order, count, SV} from './lib.mjs';

const add = goFn('store/issue_blocks.go', 'AddIssueBlock');
expect(order(add, 'if issueID == blockedByID {\n\t\treturn false, invalid(', 's.db.BeginTx('), 'AddIssueBlock: an issue can block itself');
expect(order(add, '`SELECT pg_advisory_xact_lock(hashtext(\'wb_issue_blocks:\' || $1))`, team)', 'WITH RECURSIVE up',
    'case loop:\n\t\treturn false, invalid("blocked_by", "would make a loop")', 'INSERT INTO wb_issue_blocks', 'tx.Commit()'), 'AddIssueBlock: the walk and the write are not under the team lock, or a loop is accepted');
expect(count(add, /s\.db\./g) === 1 && count(add, /tx\.Commit\(\)/g) === 1, 'AddIssueBlock: more than one transaction');
const walkUp = (/WITH RECURSIVE up \(id\) AS \(([\s\S]*?)\n\t\t\)\n/).exec(add);
const sql = (walkUp ? walkUp[1] : '').replace(/\s+/g, ' ').trim();
expect(sql === 'SELECT $2::text UNION SELECT b.blocked_by_id::text FROM up JOIN wb_issue_blocks b ON b.issue_id = up.id JOIN wb_issues i ON i.id = b.blocked_by_id AND i.delete_at = 0 JOIN wb_projects p ON p.id = i.project_id AND p.delete_at = 0',
    'AddIssueBlock: the walk does not follow every live link up from the blocker, or may never end');
expect(add.includes('EXISTS (SELECT 1 FROM up WHERE id = $1)') && add.includes('issueID, blockedByID).Scan(&exists, &loop, &blockers)'), 'AddIssueBlock: the loop is not looked for at the blocked issue');
expect(nl(`${SV}/store/migrations/000018_issue_talk.up.sql`).includes('CHECK (issue_id <> blocked_by_id)'), 'migration 18: the table takes a self link');
done('H20 blocks no loop');
