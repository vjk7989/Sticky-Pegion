// H18: Cards is the twelfth product; only Surveys (H19) comes after it.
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
expect(calls.length === 13, `index.tsx: ${calls.length} products registered, not 13`);
const twelfth = (calls[11] || '').split(');')[0];
expect((/^\s*'\/cards', /).test(twelfth) && twelfth.includes("'Cards', ") && twelfth.includes('CardsMain, '), 'index.tsx: the twelfth product is not Cards');
expect((/true, \s*\n\s*$/).test(twelfth), 'index.tsx: Cards is not team scoped');
expect(count(idx, /CardsMain, /g) === 1, 'index.tsx: CardsMain is registered more than once');
expect((/^\s*'\/surveys', /).test(calls[12] || ''), 'index.tsx: the product after Cards is not Surveys');
done('H18 twelve products');
