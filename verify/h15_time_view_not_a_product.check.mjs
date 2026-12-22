// H15: Time is a Tracker view, not a twelfth product: 11 registerProduct calls, no time product, the view is wired in tracker_main.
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

const idx = nl('webapp/workbench/src/index.tsx');
const n = (idx.match(/registry\.registerProduct\?\.\(/g) || []).length;
expect(n === 11, `index.tsx: ${n} products registered, not 11`);
expect(!(/time[_ -]?(report|track)|['"]\/time['"]/i).test(idx), 'index.tsx: registers a time product');
const tm = nl('webapp/workbench/src/components/tracker_main.tsx');
expect(tm.includes("type View = 'list' | 'board' | 'table' | 'time' | 'tests';"), "tracker_main.tsx: View lacks 'time'");
expect(tm.includes("time: 'Time', tests: 'Tests'}"), 'tracker_main.tsx: VIEW_NAMES.time is not Time');
expect(tm.includes("stored === 'time'"), "tracker_main.tsx: readView does not accept 'time'");
expect(tm.includes("(['list', 'board', 'table', 'time', 'tests'] as const)"), 'tracker_main.tsx: no Time tab');
expect(tm.includes("{view === 'time' && ("), 'tracker_main.tsx: the time view is not rendered');
for (const f of ['time_report.tsx', 'issue_time.tsx']) {
    expect(!(/registerProduct/).test(nl(`webapp/workbench/src/components/${f}`)), `${f}: registers a product`);
}
done('H15 Time is a Tracker view, not a product');
