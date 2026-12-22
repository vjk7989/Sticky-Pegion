// H17: required readers are the current team, never a stored list.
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
const gosrc = () => walk('workbench/server', (p) => p.endsWith('.go') && !isTest(p)).map((p) => code(nl(p))).join('\n');

const api = code(nl('workbench/server/api_doc_control.go'));
const page = body(api, 'func (p *Plugin) eachTeamMemberPage(');
expect(order(page, 'p.API.GetUsersInTeam(teamID, page, teamMemberPageSize)', 'return appErr', 'raw := len(users)', 'fn(slices.DeleteFunc(users,', 'if raw < teamMemberPageSize {\n\t\t\treturn nil'), 'member paging does not end on the raw page size');
expect(page.includes('return u.DeleteAt != 0 || u.IsBot }'), 'deactivated users or bots are not left out');
const h = body(api, 'func (p *Plugin) handleListDocReaders(');
expect(order(h, 'if d.Release.Status == "effective" {', 'p.eachTeamMemberPage(d.Release.TeamID,', 'missing = append(missing, u.Id)', 'p.writeMemberError(w, err)\n\t\t\treturn', 'total = len(names)\n\t}', 'p.addUsernames(names, ids)', 'writeJSON('), 'total and missing are not built from current members before the confirmed names are added');
expect(body(api, 'func (p *Plugin) writeMemberError(').includes('http.StatusInternalServerError'), 'a lookup failure is not a 500');
expect(!(/InTeamId/).test(gosrc()), 'GetUsers with InTeamId is used');
expect(!(/required|reader_ids/i).test(nl('workbench/server/store/migrations/000015_doc_control.up.sql')), 'a reader list is stored');
done('H17 readers live members');
