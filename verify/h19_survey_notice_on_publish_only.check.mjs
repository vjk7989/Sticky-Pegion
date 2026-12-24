// H19: The team is notified only by publishing: once, after CreateSurvey succeeded, and by no other route.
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
expect(order(body(api, 'func (p *Plugin) handleCreateSurvey('),
    'if err := p.surveys.CreateSurvey(r.Context(), v); err != nil {\n\t\tp.writeStoreError(w, err)\n\t\treturn\n',
    'p.notifySurveyAsync(v, v.CreatedBy)'), 'handleCreateSurvey: the notice is not sent after the survey is stored');
const all = walk(S, (p) => p.endsWith('.go') && !isTest(p)).map((p) => code(nl(p))).join('\n');
expect(count(all, /p\.notifySurveyAsync\(/g) === 1, 'the notice is sent from somewhere else too');
expect(count(all, /p\.notifySurvey\(/g) === 1 && body(all, 'func (p *Plugin) notifySurveyAsync(').includes('p.notifySurvey(ctx, id, teamID, title, actorID)'), 'notifySurvey has another caller');
expect(count(all, /\.AddSurveyItems\(/g) === 1 && body(all, 'func (p *Plugin) notifySurvey(').includes('p.surveyInbox.AddSurveyItems('), 'survey notices are added somewhere else');
expect(count(all, /'survey', \$/g) === 1, 'a survey notice is inserted somewhere else');
done('H19 survey notice on publish only');
