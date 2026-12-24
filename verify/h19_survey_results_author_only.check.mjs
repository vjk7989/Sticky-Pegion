// H19: Only a survey's author, still a member of its team, reads its results; a team admin is refused.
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

const b = body(code(nl(`${S}/api_surveys.go`)), 'func (p *Plugin) handleSurveyResults(');
expect(order(b,
    'v := p.surveyAccess(w, r)\n\tif v == nil {\n\t\treturn\n',
    'if v.CreatedBy != requestUser(r) {\n\t\twriteError(w, http.StatusForbidden, "forbidden")\n\t\treturn\n',
    'p.surveys.SurveyResults(r.Context(), v.ID)'), 'handleSurveyResults: the store is reached before the author check');
expect(!(/isTeamAdmin|surveyManage/).test(b), 'handleSurveyResults: an admin is let in');
const all = walk(S, (p) => p.endsWith('.go') && !isTest(p)).map((p) => code(nl(p))).join('\n');
expect(count(all, /\.SurveyResults\(/g) === 1, 'the results are read outside handleSurveyResults');
expect(count(all, /FROM wb_survey_answers/g) === 1 && body(code(nl(`${S}/store/survey_answers.go`)), 'func (s *Store) SurveyResults(').includes('FROM wb_survey_answers'), 'the answers are read outside SurveyResults');
const main = nl('webapp/workbench/src/components/surveys_main.tsx');
expect(count(main, /getSurveyResults\(/g) === 1 && order(main, 'if (isAuthor) {', 'getSurveyResults(survey.id)') && main.includes('isAuthor={shown.created_by === userId}'), 'surveys_main.tsx: the results are asked for by someone else than the author');
done('H19 survey results author only');
