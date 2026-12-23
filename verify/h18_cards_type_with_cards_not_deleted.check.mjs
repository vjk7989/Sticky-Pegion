// H18: a type with cards cannot be deleted.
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

const del = body(code(nl(`${S}/store/card_types.go`)), 'func (s *Store) DeleteCardType(');
expect(order(del, 'WHERE id = $1 FOR UPDATE', 'cardsExist(ctx, tx, `type_id = $1`, id)', 'if used {\n\t\treturn fmt.Errorf("%w: card type has cards", ErrConflict)', 'DELETE FROM wb_card_types', 'tx.Commit()'), 'DeleteCardType: cards do not block the delete');
const sql = nl(`${S}/store/migrations/000016_cards.up.sql`);
expect((/type_id VARCHAR\(26\) NOT NULL REFERENCES wb_card_types\(id\),/).test(sql) && !(/CASCADE/i).test(sql), '000016: the foreign key is gone or cascades');
done('H18 type with cards not deleted');
