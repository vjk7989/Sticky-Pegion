// H8: time off is date-only: DATE columns, strict YYYY-MM-DD parsing, span capped at 366 days.
import {expect, done, read} from './lib.mjs';

const sql = read('workbench/server/store/migrations/000007_contacts_hr.up.sql');
const m = (/CREATE TABLE wb_time_off \(([^;]*)\);/).exec(sql);
expect(m, 'wb_time_off table not found');
const body = m ? m[1] : '';
expect((/\bstart_date DATE NOT NULL\b/).test(body), 'wb_time_off.start_date is not DATE NOT NULL');
expect((/\bend_date DATE NOT NULL\b/).test(body), 'wb_time_off.end_date is not DATE NOT NULL');
expect(!(/timestamp/i).test(body), 'wb_time_off has a timestamp column');

const go = read('workbench/server/store/time_off.go');
expect((/\bmaxTimeOffDays\s*=\s*366\b/).test(go), 'maxTimeOffDays is not 366');
expect((/timeOffDateLayout\s*=\s*"2006-01-02"/).test(go), 'time off date layout is not YYYY-MM-DD');
expect((/time\.Parse\(timeOffDateLayout, v\)\s*if err != nil \|\| t\.Format\(timeOffDateLayout\) != v/).test(go), 'parseISODate is not strict');
const v = (/func validTimeOff\([\s\S]*?\n\}/).exec(go);
const vb = v ? v[0] : '';
expect((/parseISODate\("start_date", t\.StartDate\)/).test(vb) && (/parseISODate\("end_date", t\.EndDate\)/).test(vb), 'validTimeOff does not parse both dates with parseISODate');
expect((/if int\(end\.Sub\(start\)\.Hours\(\)\/24\)\+1 > maxTimeOffDays \{/).test(vb), 'validTimeOff does not cap the span at maxTimeOffDays');
done('H8 date-only time off');
