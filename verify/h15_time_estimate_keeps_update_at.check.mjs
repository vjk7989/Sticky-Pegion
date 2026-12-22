// H15: setting the estimate does not touch the issue's update_at.
import {expect, done, read} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const body = (src, head) => {
    const i = src.indexOf(head);
    if (i < 0) {
        return '';
    }
    const j = src.indexOf('\n}\n', i);
    return src.slice(i, j < 0 ? src.length : j);
};
const code = (s) => s.replace(/\/\/.*$/gm, '');

const st = nl('workbench/server/store/time.go');
const b = body(st, 'func (s *Store) SetIssueEstimate');
expect(b.includes('UPDATE wb_issues SET estimate_minutes = $2 WHERE id = $1 AND delete_at = 0'), 'store/time.go: SetIssueEstimate is not a single estimate_minutes update');
expect(!(/update_at|GetMillis/).test(b), 'store/time.go: SetIssueEstimate touches update_at');
expect((b.match(/UPDATE wb_issues/g) || []).length === 1, 'store/time.go: SetIssueEstimate runs more than one issue update');
const sql = nl('workbench/server/store/migrations/000013_time.up.sql');
expect(!(/TRIGGER|update_at/.test(sql.split('CREATE TABLE')[0])), '000013: the estimate column change touches update_at or adds a trigger');
done('H15 the estimate keeps update_at');
