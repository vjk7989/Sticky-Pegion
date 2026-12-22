// H17: no new errorText use.
import {expect, done, read, walk, isTest} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');

for (const f of ['doc_control.tsx', 'doc_release_form.tsx']) {
    const src = nl(`webapp/workbench/src/components/${f}`);
    expect(!(/errorText|danger-text/).test(src), `${f}: uses errorText`);
    expect(src.includes('<ErrorBanner message={error}/>'), `${f}: errors are not shown by ErrorBanner`);
    expect(!(/toLocale\w*String|toISOString/).test(src), `${f}: uses a locale or ISO date call`);
}
const uses = walk('webapp/workbench/src', (p) => (/\.tsx?$/).test(p) && !isTest(p)).reduce((n, p) => n + (read(p).match(/\bsp\.errorText\b/g) || []).length, 0);
expect(uses === 26, `${uses} sp.errorText uses, not 26`);
done('H17 no new errortext');
