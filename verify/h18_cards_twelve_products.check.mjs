// H18: Cards is the twelfth product and is registered last.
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

const idx = code(nl('webapp/workbench/src/index.tsx'));
const calls = idx.split(/registry\.registerProduct\?\.\(/).slice(1);
expect(calls.length === 12, `index.tsx: ${calls.length} products registered, not 12`);
const last = (calls[calls.length - 1] || '').split(');')[0];
expect(last.includes("'/cards', ") && last.includes("'Cards', ") && last.includes('CardsMain, '), 'index.tsx: the last product is not Cards');
expect((/true, \s*\n\s*$/).test(last), 'index.tsx: Cards is not team scoped');
expect(count(idx, /CardsMain, /g) === 1, 'index.tsx: CardsMain is registered more than once');
done('H18 twelve products');
