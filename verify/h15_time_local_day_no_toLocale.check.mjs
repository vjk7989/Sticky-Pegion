// H15: the work day is the local calendar day built by hand: no toLocale*, no toISOString, no Intl in the time code.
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

const files = ['webapp/workbench/src/time_units.ts', 'webapp/workbench/src/components/issue_time.tsx', 'webapp/workbench/src/components/time_report.tsx'];
for (const f of files) {
    const s = code(nl(f));
    expect(!(/toLocale\w*|toISOString|toUTCString|toDateString|Intl\./).test(s), `${f}: uses a locale or UTC date formatter`);
}
const tu = nl('webapp/workbench/src/time_units.ts');
const t = body(tu, 'export function todayLocal');
expect(t.includes('return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;'), 'time_units.ts: todayLocal is not built from local getters and pad');
expect(!(/getUTC/).test(t), 'time_units.ts: todayLocal uses UTC getters');
expect(nl('webapp/workbench/src/components/issue_time.tsx').includes('useState(todayLocal)'), 'issue_time.tsx: the date does not default to todayLocal');
const tr = nl('webapp/workbench/src/components/time_report.tsx');
expect(tr.includes('monthRange(d.getFullYear(), d.getMonth() + 1)'), 'time_report.tsx: the default range is not the local month');
done('H15 the work day is the local day, without toLocale');
