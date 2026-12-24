// H19: Every survey route answers only members of the team that owns the survey, and the store is reached only after that check.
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
const gates = {
    handleListSurveys: 'if !p.teamAccess(w, r, teamID) {\n\t\treturn\n',
    handleCreateSurvey: 'if !p.teamAccess(w, r, teamID) {\n\t\treturn\n',
    handleGetSurvey: 'if v := p.surveyAccess(w, r); v != nil {',
    handleAnswerSurvey: 'v := p.surveyAccess(w, r)\n\tif v == nil {\n\t\treturn\n',
    handleSurveyResults: 'v := p.surveyAccess(w, r)\n\tif v == nil {\n\t\treturn\n',
    handleCloseSurvey: 'v := p.surveyManage(w, r)\n\tif v == nil {\n\t\treturn\n',
    handleDeleteSurvey: 'v := p.surveyManage(w, r)\n\tif v == nil {\n\t\treturn\n',
};
expect(count(api, /func \(p \*Plugin\) handle\w+\(/g) === Object.keys(gates).length, 'api_surveys.go: a handler this check does not know');
for (const [h, gate] of Object.entries(gates)) {
    const b = body(api, `func (p *Plugin) ${h}(`);
    const at = b.indexOf(gate);
    expect(at >= 0 && !b.slice(0, at).includes('p.surveys.'), `${h}: the store is reached without the team gate`);
}
expect(order(body(api, 'func (p *Plugin) surveyAccess('), 'if !validPathID(w, id, "survey") {\n\t\treturn nil', 'v, err := p.surveys.GetSurvey(r.Context(), id, requestUser(r))', 'if !p.teamAccess(w, r, v.TeamID) {\n\t\treturn nil', 'return v'), 'surveyAccess: no check of the id, then of the team of the survey');
expect(order(body(api, 'func (p *Plugin) surveyManage('), 'v := p.surveyAccess(w, r)\n\tif v == nil {\n\t\treturn nil', 'return v'), 'surveyManage: does not start with surveyAccess');
const others = walk(S, (p) => p.endsWith('.go') && !isTest(p) && !p.endsWith('api_surveys.go')).filter((p) => code(nl(p)).includes('p.surveys.'));
expect(others.length === 0, `${others.join(', ')}: uses the survey store outside the gated handlers`);
const routes = code(nl(`${S}/api.go`));
const registered = [...routes.matchAll(/(\w*)\(?p\.(handle\w*Survey\w*)\b/g)];
expect(registered.length === 7 && registered.every((m) => m[1] === 'sv'), 'api.go: a survey route is not wrapped in withSurveys');
expect(routes.includes('sv := p.withSurveys'), 'api.go: sv is not withSurveys');
done('H19 survey team member only');
