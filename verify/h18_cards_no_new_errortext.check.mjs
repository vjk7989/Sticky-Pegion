// H18: the Cards screen uses no sp.errorText and no locale date calls and shows errors through ErrorBanner.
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
// order: every part is present and each comes after the one before it.
const order = (s, ...parts) => {
    let at = -1;
    return parts.every((p) => {
        at = s.indexOf(p, at + 1);
        return at >= 0;
    });
};
const count = (s, re) => (s.match(re) || []).length;
const S = 'workbench/server';

const C = 'webapp/workbench/src/components';
for (const f of ['cards_main.tsx', 'card_type_form.tsx', 'card_table.tsx', 'card_board.tsx', 'card_fields.ts', 'card_link.ts']) {
    const src = nl(`${C}/${f}`);
    expect(!(/sp\.errorText|danger-text/).test(src), `${f}: uses errorText`);
    expect(!(/toLocale\w*String|toISOString/).test(src), `${f}: uses a locale or ISO date call`);
}
for (const f of ['cards_main.tsx', 'card_type_form.tsx']) {
    expect(nl(`${C}/${f}`).includes('<ErrorBanner message={error}/>'), `${f}: errors are not shown by ErrorBanner`);
}
const uses = walk('webapp/workbench/src', (p) => (/\.tsx?$/).test(p) && !isTest(p)).reduce((n, p) => n + count(read(p), /\bsp\.errorText\b/g), 0);
expect(uses === 26, `${uses} sp.errorText uses, not 26`);
done('H18 no new errortext');
