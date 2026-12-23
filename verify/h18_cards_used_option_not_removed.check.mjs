// H18: a choice option that a card uses cannot be removed.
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

const put = body(code(nl(`${S}/store/card_types.go`)), 'func (s *Store) PutCardType(');
expect(order(put, 'FOR UPDATE', 'for _, o := range old.Options {\n\t\t\toptions[o.ID] = o', 'cardID("options", &f.Options[j].ID, options)', 'for _, o := range options {', 'cardsExist(ctx, tx, `type_id = $1 AND field_values ->> $2::text = $3`, id, f.ID, o.ID)', 'if used {\n\t\t\t\treturn nil, fmt.Errorf("%w: option %q is used by cards", ErrConflict, o.Label)', 'UPDATE wb_card_types'), 'PutCardType: a used option can be removed');
done('H18 used option not removed');
