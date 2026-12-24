// H19: Survey inbox items are stored with a team and listed only for members of it.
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
const S = 'workbench/server';

const api = code(nl(`${S}/api_inbox.go`));
expect((/var teamScopedKinds = map\[string\]bool\{[^}]*"survey": true/).test(api), 'survey is not a team-scoped kind');
expect(order(body(api, 'func (p *Plugin) handleListInbox('), 'if teamScopedKinds[it.Kind] {', 'if it.TeamID == "" || !perms.team(it.TeamID) {\n\t\t\t\tcontinue', 'items = append(items, it)'), 'team-scoped items are not filtered by team');
expect((/CHECK \(kind IN \([^)]*'survey'\)\)/).test(nl(`${S}/store/migrations/000017_surveys.up.sql`)), '000017: the kind survey is not allowed');
const add = body(code(nl(`${S}/store/inbox.go`)), 'func (s *Store) AddSurveyItems(');
expect(order(add, 'case !model.IsValidId(it.TeamID):\n\t\t\treturn nil, invalid("team_id"', "VALUES ($1, $2, 'survey', $3, $4, $5, $6)`, id, it.UserID, it.TeamID, it.SurveyID, it.ActorID, now)"), 'AddSurveyItems: an item without a team is stored');
done('H19 survey inbox kind team scoped');
