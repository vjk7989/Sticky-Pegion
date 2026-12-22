// H15: soft-deleted issues drop out of the report and of every time statement; entries are not read for a deleted issue.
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
const l = body(st, 'func (s *Store) ListProjectTime');
expect(l.includes('JOIN wb_issues i ON i.id = r.issue_id') && l.includes('i.delete_at = 0'), 'store/time.go: ListProjectTime does not exclude deleted issues');
expect(st.includes("timeReportLive = ` AND EXISTS (SELECT 1 FROM wb_issues i WHERE i.id = wb_time_reports.issue_id AND i.delete_at = 0)`"), 'store/time.go: timeReportLive does not require a live issue');
for (const f of ['GetTimeReport', 'PatchTimeReport', 'DeleteTimeReport']) {
    expect(body(st, `func (s *Store) ${f}`).includes('timeReportLive'), `store/time.go: ${f} does not use timeReportLive`);
}
expect(body(st, 'func (s *Store) GetIssueTime').includes('i.delete_at = 0'), 'store/time.go: GetIssueTime reads a deleted issue');
expect(body(st, 'func (s *Store) CreateTimeReport').includes('i.delete_at = 0'), 'store/time.go: CreateTimeReport accepts a deleted issue');
done('H15 the report excludes deleted issues');
