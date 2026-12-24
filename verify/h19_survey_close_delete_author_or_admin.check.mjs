// H19: Only the author or a team admin, both members of the team, closes or deletes a survey.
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

const api = code(nl(`${S}/api_surveys.go`));
expect(order(body(api, 'func (p *Plugin) surveyManage('),
    'v := p.surveyAccess(w, r)\n\tif v == nil {\n\t\treturn nil',
    'if user := requestUser(r); v.CreatedBy != user && !p.isTeamAdmin(user, v.TeamID) {\n\t\twriteError(w, http.StatusForbidden, "forbidden")\n\t\treturn nil',
    'return v'), 'surveyManage: lets in someone who is not the author or a team admin');
for (const name of ['Close', 'Delete']) {
    expect(order(body(api, `func (p *Plugin) handle${name}Survey(`), 'v := p.surveyManage(w, r)\n\tif v == nil {\n\t\treturn\n', `p.surveys.${name}Survey(r.Context(), v.ID)`), `handle${name}Survey: the store is reached without surveyManage`);
}
const all = walk(S, (p) => p.endsWith('.go') && !isTest(p)).map((p) => code(nl(p))).join('\n');
expect(count(all, /\.(Close|Delete)Survey\(/g) === 2, 'a survey is closed or deleted outside the two handlers');
done('H19 survey close and delete author or admin');
