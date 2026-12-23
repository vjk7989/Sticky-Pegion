// H18: card inbox items are listed only for members of their team.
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

const api = code(nl(`${S}/api_inbox.go`));
expect((/var teamScopedKinds = map\[string\]bool\{[^}]*"card": true/).test(api), 'card is not a team-scoped kind');
expect(order(body(api, 'func (p *Plugin) handleListInbox('), 'if teamScopedKinds[it.Kind] {', 'if it.TeamID == "" || !perms.team(it.TeamID) {\n\t\t\t\tcontinue'), 'team-scoped items are not filtered by team');
expect((/CHECK \(kind IN \([^)]*'card'\)\)/).test(nl(`${S}/store/migrations/000016_cards.up.sql`)), '000016: the kind card is not allowed');
const add = body(code(nl(`${S}/store/inbox.go`)), 'func (s *Store) AddCardItems(');
expect(order(add, 'case !model.IsValidId(it.TeamID):', 'return nil, invalid("team_id"', "VALUES ($1, $2, 'card', $3,"), 'AddCardItems: an item without a team is stored');
done('H18 inbox kind team scoped');
