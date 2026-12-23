// H18: a patch changes only what it sends.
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
expect((/Title\s+\*string\n\tStageID\s+\*string/).test(body(cards, 'type CardPatch struct {')), 'CardPatch: title and stage are not optional');
const patch = body(cards, 'func (s *Store) PatchCard(');
expect(order(patch, 'WHERE id = $1 FOR UPDATE', 'if patch.Title != nil {', 'if patch.StageID != nil {', 'setCardValues(t, c.Values, patch.Values)', 'id, c.Title, c.StageID, values,'), 'PatchCard: does not start from the locked row');
const set = body(cards, 'func setCardValues(');
expect(set.includes('for id, v := range sent {') && !(/range stored \{[^}]*delete/).test(set), 'setCardValues: touches keys that were not sent');
expect((/Title\s+\*string\s+`json:"title"`\n\tStageID\s+\*string\s+`json:"stage_id"`/).test(body(code(nl(`${S}/api_cards.go`)), 'type cardPatchBody struct {')), 'cardPatchBody: title and stage are not optional');
done('H18 patch keeps other fields');
