// H18: notices are sent after the store commit, only log failures and never change the response.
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

const src = code(nl(`${S}/card_notify.go`));
const n = body(src, 'func (p *Plugin) notifyCardStage(');
expect(src.includes('func (p *Plugin) notifyCardStage(r *http.Request, c *store.Card, entry *store.StageEntry) {\n\tdefer p.recoverHook("notifyCardStage")'), 'no recovery, or it can answer the request');
expect(!(/writeError|writeJSON|writeStoreError|panic\(|ResponseWriter/).test(src), 'card_notify.go writes a response or panics');
const logs = n.match(/p\.API\.LogError\([^\n]*\)/g) || [];
expect(logs.length === 2 && !logs.some((l) => (/Title|StageName|text|Snippet/).test(l)), 'a log line carries a title or a stage name');
const cards = code(nl(`${S}/store/cards.go`));
expect(order(body(cards, 'func (s *Store) CreateCard('), 'tx.Commit()', 'return stageEntry(t, c, true), nil'), 'CreateCard: the entry is returned before the commit');
expect(order(body(cards, 'func (s *Store) PatchCard('), 'tx.Commit()', 'entry = stageEntry(t, c, false)'), 'PatchCard: the entry is built before the commit');
const api = code(nl(`${S}/api_cards.go`));
for (const [h, write, status] of [['handleCreateCard', 'p.cards.CreateCard(', 'http.StatusCreated'], ['handlePatchCard', 'p.cards.PatchCard(', 'http.StatusOK']]) {
    expect(order(body(api, `func (p *Plugin) ${h}(`), write, 'p.writeStoreError(w, err)\n\t\treturn', 'p.notifyCardStage(r, c, entry)', `writeJSON(w, ${status}, c)`), `${h}: the notice does not come between the stored write and the response`);
}
done('H18 notice best effort after commit');
