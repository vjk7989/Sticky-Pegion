// H18: a link value is an http or https address, and only such an address becomes a link.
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

const v = body(code(nl(`${S}/store/cards.go`)), 'func cardValue(');
expect(v.includes('u, err := url.Parse(v)\n\t\tok = err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Hostname() != ""'), 'the server accepts another address');
const C = 'webapp/workbench/src/components';
const table = nl(`${C}/card_table.tsx`);
expect(table.includes("const isWebAddress = (value: string) => (/^https?:\\/\\//i).test(value);"), 'card_table.tsx: isWebAddress changed');
expect(table.includes("if (f.kind !== 'link' || !isWebAddress(text)) {\n            return text;"), 'card_table.tsx: any value can become a link');
expect(table.includes("rel='noopener noreferrer'"), 'card_table.tsx: the link keeps an opener');
const hrefs = ['card_table.tsx', 'card_board.tsx', 'card_type_form.tsx', 'cards_main.tsx'].reduce((n, f) => n + count(nl(`${C}/${f}`), /href=|window\.open|location\.(assign|href)/g), 0);
expect(hrefs === 1, `${hrefs} places turn a value into an address, not 1`);
done('H18 link http only');
