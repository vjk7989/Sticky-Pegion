// H17: one reading confirmation per person and release.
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
const gosrc = () => walk('workbench/server', (p) => p.endsWith('.go') && !isTest(p)).map((p) => code(nl(p))).join('\n');

const sql = nl('workbench/server/store/migrations/000015_doc_control.up.sql');
expect(sql.includes('PRIMARY KEY (release_id, user_id, role)'), 'wb_doc_signoffs has no one-row-per-person key');
expect(sql.includes("(role = 'reader' AND state = 'read')"), 'a reader row can hold another state');
const sign = body(code(nl('workbench/server/store/doc_control.go')), 'func (s *Store) SignDocRelease(');
expect(order(sign, "VALUES ($1,$2,'reader',$3,$4,$5) ON CONFLICT DO NOTHING", 'n, err := res.RowsAffected()', 'if n == 0 {\n\t\t\treturn nil, fmt.Errorf(', 'ErrConflict', 'tx.Commit()'), 'a second confirmation is not a conflict');
expect((gosrc().match(/'reader',\$/g) || []).length === 1, 'another statement writes reader rows');
done('H17 one confirmation per person');
