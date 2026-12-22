// H17: a controlled document cannot be deleted.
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

const del = body(code(nl('workbench/server/store/docs.go')), 'func (s *Store) DeleteDoc(');
expect(order(del, 'docSubtree(ctx, tx, id)', 'UPDATE wb_docs SET delete_at', "SELECT EXISTS (SELECT 1 FROM wb_doc_releases WHERE doc_id = ANY($1) AND status IN ('review','effective'))", 'if controlled {\n\t\treturn nil, fmt.Errorf(', 'ErrConflict', 'return ids, tx.Commit()'), 'DeleteDoc does not refuse a controlled subtree after the soft delete');
expect(del.includes('arr := pq.Array(ids)') && del.includes('arr).Scan(&controlled)'), 'the check does not cover the whole subtree');
expect(del.includes('defer func() { _ = tx.Rollback() }()') && (del.match(/tx\.Commit\(\)/g) || []).length === 1, 'the conflict does not roll back');
expect((gosrc().match(/UPDATE wb_docs SET delete_at|DELETE FROM wb_docs\b/g) || []).length === 1, 'docs are deleted elsewhere without this guard');
done('H17 delete blocked');
