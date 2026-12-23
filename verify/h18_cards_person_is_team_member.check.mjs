// H18: a newly named person is a member of the card's team.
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
const need = body(api, 'func (p *Plugin) requireCardPeople(');
expect(need.includes('if f.Kind != "person" || v == stored[f.ID] || checked[v] {\n\t\t\tcontinue') && need.includes('if !p.requireTeamUser(w, t.TeamID, v, "person") {\n\t\t\treturn false'), 'requireCardPeople: a person is not checked');
expect(order(body(api, 'func (p *Plugin) handleCreateCard('), 'if !p.requireCardPeople(w, t, body.Values, nil) {\n\t\treturn', 'p.cards.CreateCard('), 'create: people are not checked before the write');
expect(order(body(api, 'func (p *Plugin) handlePatchCard('), 'if len(body.Values) > 0 {', 'if !p.requireCardPeople(w, t, body.Values, old.Values) {\n\t\t\treturn', 'p.cards.PatchCard('), 'patch: people are not checked before the write');
const user = body(code(nl(`${S}/api_departments.go`)), 'func (p *Plugin) requireTeamUser(');
expect(user.includes('!model.IsValidId(userID) || !p.API.HasPermissionToTeam(userID, teamID, model.PermissionViewTeam)'), 'requireTeamUser: membership is not checked');
done('H18 person is team member');
