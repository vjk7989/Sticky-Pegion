// H18: card writes lock the type before the card and report a deadlock as retry.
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
const types = code(nl(`${S}/store/card_types.go`));
expect(order(body(cards, 'func (s *Store) PatchCard('), 'SELECT type_id FROM wb_cards WHERE id = $1`', 'lockCardType(ctx, tx, typeID, "FOR SHARE")', 'FROM wb_cards WHERE id = $1 FOR UPDATE', 'UPDATE wb_cards SET'), 'PatchCard: the card is locked before its type');
expect(count(cards, /FROM wb_cards WHERE id = \$1 FOR UPDATE/g) === 1 && !(/SELECT type_id FROM wb_cards WHERE id = \$1 FOR/).test(cards), 'cards.go: another card row lock');
expect(order(body(cards, 'func (s *Store) CreateCard('), 'lockCardType(ctx, tx, c.TypeID, "FOR UPDATE")', 'INSERT INTO wb_cards'), 'CreateCard: no type lock before the insert');
expect(order(body(types, 'func (s *Store) PutCardType('), 'WHERE id = $1 FOR UPDATE', 'UPDATE wb_cards'), 'PutCardType: cards are written before the type lock');
for (const [src, f] of [[types, 'CreateCardType'], [types, 'PutCardType'], [types, 'DeleteCardType'], [cards, 'CreateCard'], [cards, 'PatchCard'], [cards, 'DeleteCard']]) {
    expect(body(src, `func (s *Store) ${f}(`).includes('defer func() { err = retryable(err) }()'), `${f}: a deadlock is not reported as retry`);
}
done('H18 lock order');
