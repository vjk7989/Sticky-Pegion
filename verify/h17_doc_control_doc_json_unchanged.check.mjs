// H17: a doc looks the same as before.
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

const word = /release|effective|control|approv|confirm|signoff|sign_off|readers/i;
const go = code(nl('workbench/server/store/docs.go'));
for (const t of ['DocMeta', 'Doc', 'DocPatch']) {
    const b = body(go, `type ${t} struct {`);
    expect(b !== '' && !word.test(b.slice(b.indexOf('{'))), `store.${t} carries a control field`);
}
const ts = nl('webapp/workbench/src/types.ts');
const meta = ts.match(/export type DocMeta = \{[\s\S]*?\n\};/);
expect(meta !== null && !word.test(meta[0]), 'types.ts: DocMeta carries a control field');
expect(ts.includes('export type Doc = DocMeta & {content: unknown};'), 'types.ts: Doc changed');
const sql = nl('workbench/server/store/migrations/000015_doc_control.up.sql');
expect(!(/(ALTER TABLE|UPDATE|INSERT INTO)\s+wb_docs\b/i).test(sql), 'the migration changes wb_docs');
done('H17 doc json unchanged');
