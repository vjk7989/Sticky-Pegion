// H18: deleting a card removes its inbox items in the same transaction.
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

const cards = code(nl(`${S}/store/cards.go`));
const del = body(cards, 'func (s *Store) DeleteCard(');
expect(order(del, 's.db.BeginTx(', 'tx.ExecContext(ctx, `DELETE FROM wb_cards WHERE id = $1`, id)', 'tx.ExecContext(ctx, `DELETE FROM wb_inbox WHERE card_id = $1`, id)', 'return tx.Commit()'), 'DeleteCard: the notices stay');
expect(count(cards, /DELETE FROM wb_cards/g) === 1 && !(/DELETE FROM wb_cards/).test(code(nl(`${S}/store/card_types.go`))), 'another statement deletes cards');
done('H18 delete clears inbox');
