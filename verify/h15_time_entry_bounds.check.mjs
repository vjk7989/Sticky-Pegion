// H15: bounds. Entry minutes 1..1440, estimate 0..59940, work_date years 2000..2099: in the store and in the table checks.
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
expect(st.includes('maxEstimateMinutes = 59940'), 'store/time.go: maxEstimateMinutes is not 59940');
expect(st.includes('maxReportMinutes   = 1440'), 'store/time.go: maxReportMinutes is not 1440');
expect(body(st, 'func validReportMinutes').includes('m < 1 || m > maxReportMinutes'), 'store/time.go: validReportMinutes is not 1..max');
expect(body(st, 'func (s *Store) SetIssueEstimate').includes('minutes < 0 || minutes > maxEstimateMinutes'), 'store/time.go: SetIssueEstimate is not 0..max');
const wd = body(st, 'func validWorkDate');
expect(wd.includes('t.Year() < 2000 || t.Year() > 2099'), 'store/time.go: validWorkDate is not years 2000..2099');
const c = body(st, 'func (s *Store) CreateTimeReport');
expect(c.includes('validReportMinutes(r.Minutes)') && c.includes('validWorkDate(r.WorkDate)'), 'store/time.go: Create does not validate');
const p = body(st, 'func (s *Store) PatchTimeReport');
expect(p.includes('validReportMinutes(*p.Minutes)') && p.includes('validWorkDate(*p.WorkDate)'), 'store/time.go: Patch does not validate');
const sql = nl('workbench/server/store/migrations/000013_time.up.sql');
expect(sql.includes('CHECK (estimate_minutes BETWEEN 0 AND 59940)'), '000013: estimate check is not 0..59940');
expect(sql.includes('CHECK (minutes BETWEEN 1 AND 1440)'), '000013: minutes check is not 1..1440');
expect(sql.includes("CHECK (work_date BETWEEN '2000-01-01' AND '2099-12-31')"), '000013: work_date check is not 2000..2099');
done('H15 entry minutes 1-1440, estimate 0-59940');
