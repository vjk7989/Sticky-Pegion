// H17: one release in review and one effective per doc.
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

const sql = nl('workbench/server/store/migrations/000015_doc_control.up.sql');
for (const s of ['review', 'effective']) {
    expect(new RegExp(`CREATE UNIQUE INDEX \\w+ ON wb_doc_releases \\(doc_id\\) WHERE status = '${s}';`).test(sql), `no unique index for one ${s} release per doc`);
}
const st = code(nl('workbench/server/store/doc_control.go'));
expect(order(body(st, 'func (s *Store) SignDocRelease('), "SET status = 'superseded' WHERE doc_id = $1 AND status = 'effective'", "SET status = 'effective'", 'tx.Commit()'), 'the old effective release is not superseded before the new one');
expect(order(body(st, 'func (s *Store) SubmitDocRelease('), "WHERE doc_id = $1 AND status = 'review'", 'if pending {\n\t\treturn nil, fmt.Errorf(', 'INSERT INTO wb_doc_releases'), 'submit does not refuse a second release in review');
expect(order(body(st, 'func lockDocRelease('), 'getDoc(ctx, tx, docID, true)', 'getDocRelease(ctx, tx, id, userID)'), 'lockDocRelease does not lock the doc and then read the release');
for (const f of ['SignDocRelease', 'CloseDocRelease']) {
    const b = body(st, `func (s *Store) ${f}(`);
    expect(order(b, 'r, err := lockDocRelease(ctx, tx, id, userID)', 'ExecContext(', 'tx.Commit()'), `${f} writes without lockDocRelease first`);
}
done('H17 one review one effective');
