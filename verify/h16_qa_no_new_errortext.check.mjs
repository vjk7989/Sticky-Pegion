// H16: test management adds no errorText use: the qa components report errors through ErrorBanner and the pinned total stays 26.
import {expect, done, read, walk, isTest} from './lib.mjs';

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

for (const f of ['qa_view.tsx', 'qa_cases.tsx', 'qa_runs.tsx']) {
    expect(!(/errorText|danger-text/).test(nl(`webapp/workbench/src/components/${f}`)), `${f}: uses errorText`);
}
for (const f of ['qa_cases.tsx', 'qa_runs.tsx']) {
    expect(nl(`webapp/workbench/src/components/${f}`).includes('<ErrorBanner message={error}/>'), `${f}: errors are not shown by ErrorBanner`);
}
const uses = walk('webapp/workbench/src', (p) => (/\.tsx?$/).test(p) && !isTest(p)).reduce((n, p) => n + (read(p).match(/\bsp\.errorText\b/g) || []).length, 0);
expect(uses === 26, `${uses} sp.errorText uses, not 26`);
done('H16 adds no errorText use');
