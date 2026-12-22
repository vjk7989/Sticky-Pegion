// H15: minutes are whole integers end to end: INT columns, int Go fields, and hoursToMinutes rounds to whole minutes.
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

const sql = nl('workbench/server/store/migrations/000013_time.up.sql');
expect((/estimate_minutes INT NOT NULL/).test(sql), '000013: estimate_minutes is not INT NOT NULL');
expect((/ minutes INT NOT NULL/).test(sql), '000013: minutes is not INT NOT NULL');
expect(!(/DECIMAL|NUMERIC|FLOAT|REAL|DOUBLE/i).test(sql), '000013: a non-integer column type');
const st = nl('workbench/server/store/time.go');
expect((/\n\tMinutes\s+int\s+`json:"minutes"`/).test(st), 'store/time.go: TimeReport.Minutes is not int');
expect((/\n\tEstimateMinutes\s+int /).test(st) && (/\n\tReportedMinutes\s+int /).test(st), 'store/time.go: IssueTime minutes are not int');
expect((/\n\tMinutes\s+\*int\n/).test(st), 'store/time.go: TimeReportPatch.Minutes is not *int');
expect(!(/float(32|64)/).test(code(st)), 'store/time.go: a float in the time store');
const api = nl('workbench/server/api_time.go');
expect((/Minutes \*int `json:"minutes"`/).test(api) && (/Minutes {2}int {4}`json:"minutes"`/).test(api), 'api_time.go: request minutes are not int');
expect(!(/float(32|64)/).test(code(api)), 'api_time.go: a float in the time handlers');
const tu = nl('webapp/workbench/src/time_units.ts');
expect(body(tu, 'export function hoursToMinutes').includes('Math.round(Number(t) * 60)'), 'time_units.ts: hoursToMinutes does not round to whole minutes');
done('H15 time is whole integer minutes');
