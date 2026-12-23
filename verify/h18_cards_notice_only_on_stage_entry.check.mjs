// H18: a notice is sent only when a card is created in or moved to a stage.
import {expect, done, read, walk, isTest} from './lib.mjs';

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
const entry = body(cards, 'func stageEntry(');
expect(order(entry, 'return s.ID == c.StageID', 'if i < 0 {\n\t\treturn nil'), 'stageEntry: a card without a stage gets an entry');
expect(body(cards, 'func (s *Store) CreateCard(').includes('return stageEntry(t, c, true), nil'), 'CreateCard: no entry');
const patch = body(cards, 'func (s *Store) PatchCard(');
expect(order(patch, 'moved := false', 'moved = *patch.StageID != c.StageID\n\t\tc.StageID = *patch.StageID', 'if moved {\n\t\tentry = stageEntry(t, c, false)'), 'PatchCard: an entry without a move');
const api = code(nl(`${S}/api_cards.go`));
expect(count(api, /if entry != nil {\n\t\tp\.notifyCardStage\(r, c, entry\)\n\t}/g) === 2 && count(api, /notifyCardStage\(/g) === 2, 'api_cards.go: the notice is not tied to the entry');
const all = walk(S, (p) => p.endsWith('.go') && !isTest(p)).map((p) => code(nl(p))).join('\n');
expect(count(all, /\.notifyCardStage\(/g) === 2 && count(all, /\.AddCardItems\(/g) === 1, 'another place sends card notices');
done('H18 notice only on stage entry');
