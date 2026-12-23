// H18: types, fields, options, stages, cards and value sizes are capped.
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

const types = code(nl(`${S}/store/card_types.go`));
const cards = code(nl(`${S}/store/cards.go`));
for (const [src, name, v] of [[types, 'maxCardTypes', '50'], [types, 'maxCardFields', '40'], [types, 'maxCardVisibleFields', '20'], [types, 'maxCardOptions', '30'], [types, 'maxCardStages', '20'], [types, 'maxCardLabel', '64'], [cards, 'maxCardsPerType', '2000'], [cards, 'maxCardValueBytes', '16 << 10']]) {
    expect(new RegExp(`\\b${name}\\s*=\\s*${v}\\n`).test(src), `${name} is not ${v}`);
}
for (const part of ['if n >= maxCardTypes {', 'if len(t.Fields) > maxCardFields {', 'if len(visible) > maxCardVisibleFields {', 'len(f.Options) > maxCardOptions) {', 'if len(t.Stages) > maxCardStages {', 'contactText(field, v, 1, maxCardLabel)']) {
    expect(types.includes(part), `card_types.go: lost ${part}`);
}
expect(order(body(types, 'func (s *Store) CreateCardType('), 'pg_advisory_xact_lock', 'SELECT count(*) FROM wb_card_types', 'n >= maxCardTypes', 'INSERT INTO wb_card_types'), 'the type cap is not counted under the team lock');
expect(order(body(cards, 'func (s *Store) CreateCard('), '"FOR UPDATE"', 'SELECT count(*) FROM wb_cards', 'if n >= maxCardsPerType {', 'INSERT INTO wb_cards'), 'the card cap is not counted under the type lock');
expect(order(body(cards, 'func setCardValues('), 'total += len(v)', 'if total > maxCardValueBytes {'), 'the stored values have no size cap');
expect(count(cards, /contactText\("title", [^)]*, 1, 255\)/g) === 2, 'a title is not capped at 255 on create and patch');
done('H18 limits');
