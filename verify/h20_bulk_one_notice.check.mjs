// H20: A bulk edit writes one activity per changed issue but one notice per person, on their first issue, with "and N
// more issues"; whoever did it gets none.
import {expect, done, goFn, order, count} from './lib.mjs';

const F = 'api_issue_bulk.go';
const b = goFn(F, 'recordBulkActivity');
expect(order(b, 'count := map[string]int{}', 'for n, c := range changed {', 'acts[n] = &store.Activity{', 'seen := map[string]bool{"": true, actor: true}',
    '[]string{c.After.AssigneeID, c.Before.AssigneeID} {\n\t\t\tif seen[id] {\n\t\t\t\tcontinue\n',
    'if count[id] == 0 {\n\t\t\t\trecipients[n] = append(recipients[n], id)\n\t\t\t}\n\t\t\tcount[id]++'), 'recordBulkActivity: a person can get more than one notice, or the actor one');
expect(count(b, /recipients\[/g) === 2 && count(b, /count\[id\]/g) === 2 && count(b, /map\[string\]int\{\}/g) === 1, 'recordBulkActivity: recipients are added another way');
expect(order(b, 'case n == 2:\n\t\t\tsnippets[id] = "and 1 more issue"', 'case n > 2:\n\t\t\tsnippets[id] = fmt.Sprintf("and %d more issues", n-1)', 'AddActivities(r.Context(), acts, recipients, snippets)') && count(b, /AddActivities\(/g) === 1, 'recordBulkActivity: the notice does not say how many more');
const h = goFn(F, 'handleBulkIssues');
expect((/\n\tp\.recordBulkActivity\(r, changed, proj\.TeamID\)\n/).test(h) && !(/recordActivity\(|publishToUser|AddActivit/).test(h), 'handleBulkIssues: tells people once per issue');
expect(goFn('store/inbox.go', 'addActivityTx').includes('Snippet: snippets[r]}') && goFn('store/inbox.go', 'AddActivities').includes('addActivityTx(ctx, tx, act, recipients[n], snippets, now)'), 'AddActivities: the notice loses its text or its person');
done('H20 bulk one notice');
