// H18: hiding a field keeps the values cards hold in it.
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
const patch = body(cards, 'func (s *Store) PatchCard(');
expect(order(patch, 'scanCard(', 'setCardValues(t, c.Values, patch.Values)', 'json.Marshal(c.Values)', 'UPDATE wb_cards SET', 'tx.Commit()', 'hideCardValues(t, c)'), 'PatchCard: hidden values are dropped before the write');
expect(!(/c\.Values\s*=[^=]/).test(patch), 'PatchCard: replaces the stored values');
const set = body(cards, 'func setCardValues(');
expect(count(set, /delete\(stored,/g) === 1 && set.includes('if v == "" {\n\t\t\tdelete(stored, id)') && !(/stored\s*=[^=]|clear\(stored\)/).test(set), 'setCardValues: drops keys that were not sent');
const put = body(types, 'func (s *Store) PutCardType(');
expect(put.includes('if len(fields) > 0 {\n\t\treturn nil, invalid("fields", "must hold every current field'), 'PutCardType: a field can be removed instead of hidden');
expect(!(/field_values\s*=/).test(types), 'card_types.go: a type change rewrites card values');
expect(count(cards, /field_values=\$/g) === 1, 'cards.go: another statement rewrites card values');
done('H18 hidden values kept');
