// H18: the server, not the request, sets team, type, creator and editor.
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
const tags = (name) => [...body(api, `type ${name} struct {`).matchAll(/json:"(\w+)/g)].map((m) => m[1]).join(',');
for (const [name, want] of Object.entries({cardTypeBody: 'name,fields,stages', cardTypePutBody: 'version', cardBody: 'title,stage_id,values', cardPatchBody: 'title,stage_id,values'})) {
    expect(tags(name) === want, `${name}: fields are ${tags(name)}, not ${want}`);
}
expect(api.includes('t := &store.CardType{TeamID: teamID, CreatedBy: requestUser(r), Name: body.Name'), 'create type: team or creator not from the request identity');
expect(api.includes('&store.CardType{UpdatedBy: requestUser(r), Name: body.Name'), 'put type: editor is not the requester');
expect(api.includes('c := &store.Card{TypeID: t.ID, CreatedBy: requestUser(r), Title: body.Title'), 'create card: type or creator not from the server');
expect(api.includes('Values: body.Values, UpdatedBy: requestUser(r)})'), 'patch card: editor is not the requester');
const cards = code(nl(`${S}/store/cards.go`));
expect(cards.includes('c.ID, c.TeamID, c.Values, c.UpdatedBy = model.NewId(), t.TeamID, stored, c.CreatedBy'), 'CreateCard: the team is not the type\'s team');
const types = code(nl(`${S}/store/card_types.go`));
expect(types.includes('t.ID, t.Version, t.UpdatedBy = model.NewId(), 1, t.CreatedBy'), 'CreateCardType: id, version or editor is not set by the store');
expect(body(types, 'func (s *Store) CreateCardType(').includes('if t.ID != "" {\n\t\treturn invalid("id", "must be empty")'), 'CreateCardType: accepts a sent id');
done('H18 server sets owner fields');
