// H20: Comments, files and links share one live event, sent to the team with only the issue id; the browser refetches.
import {expect, done, goFiles, goFn, code, nl, order, count, uses, W} from './lib.mjs';

const files = goFiles();
expect(uses(files, /issue_detail_changed/g) === 'api_issue_comments.go' &&
    goFn('api_issue_comments.go', 'publishIssueDetail').replace(/^\nfunc[^\n]*\n/, '') === '\tp.publishToTeam("issue_detail_changed", teamID, map[string]any{"issue_id": issueID})\n}\n', 'issue_detail_changed carries more than the issue id');
const api = files.filter(([f]) => (/^(api_issue_(comments|files|blocks)|issue_comment_notify)\.go$/).test(f));
expect(api.length === 4, `found ${api.length} files, not 4`);
// Besides that event these files send only the inbox item, to its owner.
const all = api.map(([, s]) => s).join('\n');
expect(count(all, /publishTo\w+\(|PublishWebSocketEvent/g) === 2 && all.includes('p.publishToUser("inbox_item", it.UserID, map[string]any{"item": it})'), 'comment, file or link code sends another event');
const calls = [...all.matchAll(/p\.publishIssueDetail\((.*)\)/g)].map((m) => m[1]);
expect(calls.length === 9 && calls.every((c) => (/^proj\.TeamID, (issue\.ID|f\.IssueID|body\.BlockedByID|blockedByID)$/).test(c)), `publishIssueDetail is called with ${calls.join(' | ')}`);
const web = code(nl(`${W}/issue_events.ts`));
expect(order(web, '_issue_detail_changed`]: (msg) => {', "const issueId = (msg?.data as {issue_id?: unknown} | undefined)?.issue_id;", 'if (l.issueId === issueId) {\n                l.onChange();') && count(web, /msg\b/g) === 3, 'issue_events.ts: the event is used for more than a refetch');
done('H20 detail event has no content');
