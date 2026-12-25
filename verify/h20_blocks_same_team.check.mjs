// H20: A blocked-by link joins two live issues of one team, so everyone who sees one end can see the other.
import {expect, done, goFn, goFiles, order, uses} from './lib.mjs';

const S = 'store/issue_blocks.go';
const add = goFn(S, 'AddIssueBlock');
expect(order(add,
    '`SELECT p.team_id`+liveIssueSQL, issueID).Scan(&team)',
    '`SELECT p.team_id`+liveIssueSQL, blockedByID).Scan(&blockerTeam)',
    'if team != blockerTeam {\n\t\treturn false, invalid("blocked_by", "belongs to another team")\n',
    'INSERT INTO wb_issue_blocks (issue_id, blocked_by_id, created_by, create_at) VALUES ($1, $2, $3, $4)`,\n\t\tissueID, blockedByID, userID,'), 'AddIssueBlock: the teams of both live issues are not compared before the link is written');
expect((/liveIssueSQL = ` FROM wb_issues i JOIN wb_projects p ON p\.id = i\.project_id\s+WHERE i\.delete_at = 0 AND p\.delete_at = 0 AND i\.id = \$1`/).test(goFiles().find(([f]) => f === 'store/issue_comments.go')[1]), 'liveIssueSQL: a deleted issue or project counts');
expect(uses(goFiles(), /INSERT INTO wb_issue_blocks|UPDATE wb_issue_blocks/g) === S, 'a link is written some other way');
const F = 'api_issue_blocks.go';
for (const [h, call] of [['handleListIssueBlocks', 'p.writeIssueBlocks(w, r, http.StatusOK, issue.ID)'], ['handleAddIssueBlock', 'AddIssueBlock(r.Context(), issue.ID, body.BlockedByID, requestUser(r))'], ['handleRemoveIssueBlock', 'RemoveIssueBlock(r.Context(), issue.ID, blockedByID)']]) {
    expect(order(goFn(F, h), 'p.issueAccess(w, r)\n\tif issue == nil {\n\t\treturn\n', call), `${h}: the caller's team is not checked first`);
}
done('H20 blocks same team');
