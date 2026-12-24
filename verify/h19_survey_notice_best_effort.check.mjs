// H19: A failing notice never changes the answer of publishing: it is only logged, a failed page does not stop the next, and a panic is recovered.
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

expect(body(code(nl(`${S}/api_surveys.go`)), 'func (p *Plugin) handleCreateSurvey(').endsWith('\n\tp.notifySurveyAsync(v, v.CreatedBy)\n\twriteJSON(w, http.StatusCreated, v)'), 'handleCreateSurvey: the answer depends on the notice');
const src = code(nl(`${S}/survey_notify.go`));
const start = body(src, 'func (p *Plugin) notifySurveyAsync(');
expect(start.startsWith('func (p *Plugin) notifySurveyAsync(survey *store.Survey, actorID string) {\n\tif p.surveyInbox == nil {\n\t\treturn\n'), 'notifySurveyAsync: returns something, or fails without an inbox store');
expect(start.includes('go func() {\n\t\tdefer p.recoverHook("notifySurvey")\n'), 'notifySurveyAsync: a panic is not recovered');
expect(body(code(nl(`${S}/hooks.go`)), 'func (p *Plugin) recoverHook(').includes('if r := recover(); r != nil {'), 'recoverHook: does not recover');
const b = body(src, 'func (p *Plugin) notifySurvey(');
expect(b.startsWith('func (p *Plugin) notifySurvey(ctx context.Context, surveyID, teamID, title, actorID string) {\n'), 'notifySurvey: returns something');
expect(order(b, 'if err != nil {\n\t\t\tp.API.LogError(', 'return\n\t\t}\n\t\tfor _, it := range added {'), 'notifySurvey: a page that failed is not logged and skipped');
expect(count(b, /deleted = true/g) === 1 && b.includes('if errors.Is(err, store.ErrNotFound) {\n\t\t\tdeleted = true\n'), 'notifySurvey: something other than a deleted survey stops the next pages');
done('H19 survey notice best effort');
