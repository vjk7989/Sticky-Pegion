// H18: values of hidden fields are not returned or accepted.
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
expect(body(cards, 'func hideCardValues(').includes('if v, ok := c.Values[f.ID]; ok && !f.Hidden {\n\t\t\tvisible[f.ID] = v\n\t\t}\n\t}\n\tc.Values = visible'), 'hideCardValues keeps hidden values');
expect(order(body(cards, 'func (s *Store) ListCards('), 'scanCard(rows)', 'hideCardValues(t, c)', 'out = append(out, c)'), 'ListCards returns hidden values');
expect(order(body(cards, 'func (s *Store) GetCard('), 'scanCard(', 'hideCardValues(t, c)', 'return c, nil'), 'GetCard returns hidden values');
expect(order(body(cards, 'func (s *Store) PatchCard('), 'tx.Commit()', 'hideCardValues(t, c)', 'return c, entry, nil'), 'PatchCard returns hidden values');
const set = body(cards, 'func setCardValues(');
expect(set.includes('if !f.Hidden {\n\t\t\tfields[f.ID] = f') && set.includes('return invalid("values", "holds an unknown field")'), 'a hidden field accepts a new value');
expect(body(cards, 'func (s *Store) CreateCard(').includes('stored := map[string]string{}\n\tif err = setCardValues(t, stored, c.Values)'), 'CreateCard returns values that were not checked');
done('H18 hidden values not returned');
