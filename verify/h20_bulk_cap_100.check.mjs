// H20: A bulk edit takes 1 to 100 different issues; the server refuses more before it opens a transaction, and the screen never sends more.
import {expect, done, goFn, code, nl, order, count, SV, W} from './lib.mjs';

expect(code(nl(`${SV}/store/issue_bulk.go`)).includes('\nconst maxBulkIssues = 100\n'), 'the server cap is not 100');
expect(order(goFn('store/issue_bulk.go', 'BulkPatchIssues'), 'if !slices.Contains(unique, id) {\n\t\t\tunique = append(unique, id)', 'if len(unique) == 0 || len(unique) > maxBulkIssues {\n\t\treturn nil, invalid("issue_ids"', 's.db.BeginTx('), 'BulkPatchIssues: the number of issues is not checked first');
const web = code(nl(`${W}/components/bulk_bar.tsx`));
expect(web.includes('const MAX_ISSUES = 100;'), 'bulk_bar.tsx: the cap is not 100');
expect(web.includes('const ready = !pending && issueIds.length > 0 && issueIds.length <= MAX_ISSUES &&') && web.includes('disabled={!ready}'), 'bulk_bar.tsx: Apply works for more than the cap');
expect(web.includes('onSelect(shownIds.slice(0, MAX_ISSUES))') && count(web, /onSelect\(shownIds/g) === 1, 'bulk_bar.tsx: "Select all shown" takes more than the cap');
done('H20 bulk cap 100');
