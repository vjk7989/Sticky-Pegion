// H16: Tests is a Tracker view, not a new product: 13 registerProduct calls and the view is wired in tracker_main.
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
expect(n === 13, `index.tsx: ${n} products registered, not 13`);
expect(!(/qa_|QaView|test[_ -]?(case|run|management)|['"]\/tests['"]/i).test(idx), 'index.tsx: registers a test product');
const tm = nl('webapp/workbench/src/components/tracker_main.tsx');
expect(tm.includes("type View = 'list' | 'board' | 'table' | 'time' | 'tests';"), "tracker_main.tsx: View lacks 'tests'");
expect(tm.includes("tests: 'Tests'}"), 'tracker_main.tsx: VIEW_NAMES.tests is not Tests');
expect(tm.includes("stored === 'tests'"), "tracker_main.tsx: readView does not accept 'tests'");
expect(tm.includes("(['list', 'board', 'table', 'time', 'tests'] as const)"), 'tracker_main.tsx: no Tests tab');
expect(tm.includes("{view === 'tests' && (\n                            <QaView"), 'tracker_main.tsx: the tests view is not rendered');
for (const f of ['qa_view.tsx', 'qa_cases.tsx', 'qa_runs.tsx']) {
    expect(!(/registerProduct/).test(nl(`webapp/workbench/src/components/${f}`)), `${f}: registers a product`);
}
done('H16 Tests is a Tracker view, not a product');
