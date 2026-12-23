// H17: no new product.
import {expect, done, read} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
// order: every part is present and each comes after the one before it.
const order = (s, ...parts) => {
    let at = -1;
    return parts.every((p) => {
        at = s.indexOf(p, at + 1);
        return at >= 0;
    });
};

const idx = nl('webapp/workbench/src/index.tsx');
const n = (idx.match(/registry\.registerProduct\?\.\(/g) || []).length;
expect(n === 12, `index.tsx: ${n} products registered, not 12`);
expect(!(/doc_?control|DocControl|DocRelease|['"]\/(releases|quality|qms)['"]/i).test(idx), 'index.tsx: registers a document control product');
const main = nl('webapp/workbench/src/components/docs_main.tsx');
expect((/<DocControl\s+key=\{docId\}/).test(main) && order(main, '{docId && teamId && (', '<DocControl', '<DocEditor'), 'docs_main.tsx: the bar is not above the editor, keyed by doc');
expect(!(/DocControl|DocRelease/).test(nl('webapp/workbench/src/components/doc_aside.tsx')), 'doc_aside.tsx shows releases');
for (const f of ['doc_control.tsx', 'doc_release_form.tsx']) {
    expect(!(/registerProduct/).test(nl(`webapp/workbench/src/components/${f}`)), `${f}: registers a product`);
}
done('H17 not a product');
