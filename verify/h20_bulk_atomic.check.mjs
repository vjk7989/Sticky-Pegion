// H20: A bulk edit is one project and one transaction, all or nothing: every issue is locked in id order and must
// exist before the first is changed, any error ends it, and people hear of it only after the commit.
import {expect, done, goFn, order, count} from './lib.mjs';

const b = goFn('store/issue_bulk.go', 'BulkPatchIssues');
expect(order(b, 's.db.BeginTx(', 'defer func() { _ = tx.Rollback() }()',
    'lockIssues(ctx, tx, `SELECT id FROM wb_issues WHERE id = ANY($1) AND project_id = $2 AND delete_at = 0 ORDER BY id FOR UPDATE`',
    'issuesByID(ctx, tx, projectID, unique)', 'if len(before) != len(unique) {\n\t\treturn nil, ErrNotFound\n',
    'if c.After, err = patchIssueTx(ctx, tx, id, patch); err != nil {\n\t\t\t\treturn nil, err\n', '\n\t}\n\tif err = tx.Commit()'), 'BulkPatchIssues: the issues are not locked, found and changed as a whole');
expect(count(b, /s\.db\./g) === 1 && count(b, /tx\.Commit\(\)/g) === 1 && count(b, /patchIssueTx\(/g) === 1 && !(/\.PatchIssue\(|\bcontinue\b|SAVEPOINT/).test(b), 'BulkPatchIssues: more than one transaction, or an issue is skipped');
expect(goFn('store/issue_bulk.go', 'issuesByID').includes('WHERE i.id = ANY($1) AND i.project_id = $2 AND i.delete_at = 0`'), 'issuesByID: takes issues of another project or deleted ones');
expect(!(/\.Commit\(|BeginTx|\bs\.db\b/).test(goFn('store/issues.go', 'patchIssueTx')), 'patchIssueTx: writes outside the caller\'s transaction');
const h = goFn('api_issue_bulk.go', 'handleBulkIssues');
expect(order(h, 'p.projectAccess(w, r, mux.Vars(r)["project_id"])\n\tif proj == nil {\n\t\treturn\n', 'BulkPatchIssues(r.Context(), proj.ID, body.IssueIDs,', 'if err != nil {\n\t\tp.writeStoreError(w, err)\n\t\treturn\n', 'p.publishToTeam(', 'p.recordBulkActivity(', 'p.ghPushManyAsync(') && count(h, /BulkPatchIssues\(/g) === 1, 'handleBulkIssues: something is sent before the whole edit is stored');
done('H20 bulk atomic');
