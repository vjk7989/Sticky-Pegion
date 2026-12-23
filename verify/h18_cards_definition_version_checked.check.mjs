// H18: a type is saved only from its current version.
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
expect(order(put, 'WHERE id = $1 FOR UPDATE', 'if version != t.Version {\n\t\treturn nil, fmt.Errorf("%w: card type changed", ErrConflict)', 't.Version++', 'version=$5', 'tx.Commit()'), 'PutCardType: the version is not checked under the row lock and raised');
expect(code(nl(`${S}/api_cards.go`)).includes('p.cards.PutCardType(r.Context(), id, body.Version,'), 'the handler does not pass the sent version');
done('H18 definition version checked');
