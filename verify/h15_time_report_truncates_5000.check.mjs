// H15: the report returns at most 5000 rows: it asks for 5001, returns 5000 and sets truncated; the view says so.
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
expect(st.includes('projectTimeLimit   = 5000'), 'store/time.go: projectTimeLimit is not 5000');
const l = body(st, 'func (s *Store) ListProjectTime');
expect(l.includes('ORDER BY r.work_date, r.create_at, r.id LIMIT $4'), 'store/time.go: the report is not ordered then limited');
expect(l.includes('projectID, from, to, projectTimeLimit+1)'), 'store/time.go: the report does not ask for limit+1 rows');
expect(l.includes('if len(out) > projectTimeLimit {\n\t\treturn out[:projectTimeLimit], true, nil\n\t}\n\treturn out, false, nil'), 'store/time.go: more than the limit is not cut to the limit with truncated=true');
expect(body(nl('workbench/server/api_time.go'), 'func (p *Plugin) handleProjectTime').includes('"truncated": truncated'), 'api_time.go: truncated is not returned');
const tr = nl('webapp/workbench/src/components/time_report.tsx');
expect((/data\.truncated && <p style=\{styles\.muted\}>\{'Showing the first 5000 entries'\}<\/p>/).test(tr), 'time_report.tsx: the 5000 notice is not shown when truncated');
done('H15 the report is cut at 5000 entries and says so');
