// H20: A bulk edit sends GitHub only changed statuses, one issue at a time on one goroutine, a second apart, each with its own 30 seconds.
import {expect, done, goFn, goFiles, code, nl, order, count, uses, SV} from './lib.mjs';

const b = goFn('github_sync.go', 'ghPushManyAsync');
expect(count(b, /\bgo\b/g) === 1 && !(/WaitGroup|errgroup|chan\b|AfterFunc/).test(b), 'ghPushManyAsync: more than one goroutine');
expect(order(b, 'if pause == 0 {\n\t\tpause = ghBulkPause\n', 'push := func(issueID string) {\n\t\tctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)\n\t\tdefer cancel()\n\t\tp.ghPush(ctx, projectID, issueID)\n',
    'go func() {', 'for n, id := range issueIDs {\n\t\t\tif n > 0 {\n\t\t\t\ttime.Sleep(pause)\n\t\t\t}\n\t\t\tpush(id)\n'), 'ghPushManyAsync: the pushes are not one by one, spaced, each with its own time');
expect(code(nl(`${SV}/github_sync.go`)).includes('\nconst ghBulkPause = time.Second\n') && uses(goFiles(), /ghPause\s*[:=]?=?/g) === 'github_sync.go,plugin.go', 'the pause is not one second');
const h = goFn('api_issue_bulk.go', 'handleBulkIssues');
expect(count(h, /ghPush\w*\(/g) === 1 && (/\n\tp\.ghPushManyAsync\(proj\.ID, push\)\n/).test(h), 'handleBulkIssues: pushes issue by issue');
expect(h.includes('if c.Before.StatusID != c.After.StatusID {\n\t\t\tpush = append(push, c.After.ID)') && count(h, /append\(push,/g) === 1, 'handleBulkIssues: sends more than status changes');
done('H20 bulk GitHub sequential');
