// H18: every card route answers only members of the team that owns the type or card.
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

const api = code(nl(`${S}/api_cards.go`));
const gates = {
    handleListCardTypes: 'if !p.teamAccess(w, r, teamID) {\n\t\treturn',
    handleCreateCardType: 'if !p.teamAccess(w, r, teamID) {\n\t\treturn',
    handlePutCardType: 'if p.cardTypeAccess(w, r, id) == nil {\n\t\treturn',
    handleDeleteCardType: 'if p.cardTypeAccess(w, r, id) == nil {\n\t\treturn',
    handleListCards: 'if p.cardTypeAccess(w, r, id) == nil {\n\t\treturn',
    handleCreateCard: 'if t == nil {\n\t\treturn',
    handleGetCard: 'if c := p.cardAccess(w, r, mux.Vars(r)["card_id"]); c != nil {',
    handlePatchCard: 'if old == nil {\n\t\treturn',
    handleDeleteCard: 'if p.cardAccess(w, r, id) == nil {\n\t\treturn',
};
expect(count(api, /func \(p \*Plugin\) handle\w+\(/g) === Object.keys(gates).length, 'api_cards.go: a handler this check does not know');
for (const [h, gate] of Object.entries(gates)) {
    const b = body(api, `func (p *Plugin) ${h}(`);
    const at = b.indexOf(gate);
    expect(at >= 0 && !b.slice(0, at).replace('p.cardTypeAccess(w, r, mux.Vars(r)["type_id"])', '').includes('p.cards.'), `${h}: the store is reached without the team gate`);
}
expect(body(api, 'func (p *Plugin) handleCreateCard(').includes('t := p.cardTypeAccess(w, r, mux.Vars(r)["type_id"])'), 'handleCreateCard: t is not the gated type');
expect(body(api, 'func (p *Plugin) handlePatchCard(').includes('old := p.cardAccess(w, r, id)'), 'handlePatchCard: old is not the gated card');
expect(body(api, 'func (p *Plugin) cardTypeAccess(').includes('if !p.teamAccess(w, r, t.TeamID) {\n\t\treturn nil'), 'cardTypeAccess: no team check');
expect(body(api, 'func (p *Plugin) cardAccess(').includes('if !p.teamAccess(w, r, c.TeamID) {\n\t\treturn nil'), 'cardAccess: no team check');
const routes = code(nl(`${S}/api.go`));
const registered = [...routes.matchAll(/(\w*)\(?p\.(handle\w*Card\w*)\b/g)];
expect(registered.length === 9 && registered.every((m) => m[1] === 'cd'), 'api.go: a card route is not wrapped in withCards');
expect(routes.includes('cd := p.withCards'), 'api.go: cd is not withCards');
done('H18 team member only');
