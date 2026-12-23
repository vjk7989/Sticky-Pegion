// H18: every value is checked by the kind of its field.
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
expect(types.includes('var cardFieldKinds = []string{"text", "number", "date", "choice", "yesno", "person", "link"}'), 'the field kinds changed');
expect(cards.includes('regexp.MustCompile(`^-?[0-9]{1,15}(\\.[0-9]{1,6})?$`)'), 'the number pattern changed');
const v = body(cards, 'func cardValue(');
expect(v.includes('ok := false'), 'cardValue: does not refuse by default');
for (const part of ['case "number":\n\t\tok = cardNumber.MatchString(v)', 'case "date":\n\t\t_, err := time.Parse("2006-01-02", v)\n\t\tok = err == nil', 'ok = slices.ContainsFunc(f.Options, func(o CardOption) bool { return o.ID == v })', 'case "yesno":\n\t\tok = v == "yes" || v == "no"', 'case "person":\n\t\tok = model.IsValidId(v)', 'case "link":']) {
    expect(v.includes(part), `cardValue: lost ${part.split('\n')[0]}`);
}
expect(v.includes('if !ok {\n\t\treturn invalid("values"'), 'cardValue: a failed check is not refused');
const set = body(cards, 'func setCardValues(');
expect(order(set, 'if f.Kind == "text" {\n\t\t\tv, err = contactText("values", v, 1, 1000)', 'err = cardValue(f, v)', 'if err != nil {\n\t\t\treturn err', 'stored[id] = v'), 'setCardValues: a value is stored unchecked');
for (const f of ['CreateCard', 'PatchCard']) {
    expect(order(body(cards, `func (s *Store) ${f}(`), 'if err = setCardValues(', 'return nil', 'tx.ExecContext('), `${f}: values are not checked before the write`);
}
done('H18 values validated by kind');
