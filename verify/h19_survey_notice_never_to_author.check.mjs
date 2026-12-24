// H19: The author of a survey gets no notice of it.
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
const count = (s, re) => (s.match(re) || []).length;
const S = 'workbench/server';

const src = code(nl(`${S}/survey_notify.go`));
const b = body(src, 'func (p *Plugin) notifySurvey(');
expect(b.includes('for _, u := range users {\n\t\t\tif u.Id != actorID {\n\t\t\t\titems = append(items, &store.InboxItem{UserID: u.Id, '), 'notifySurvey: the author is not skipped');
expect(count(src, /append\(/g) === 1 && count(src, /store\.InboxItem\{UserID/g) === 1, 'survey_notify.go: a notice is added without the author check');
expect(b.includes('p.publishToUser("inbox_item", it.UserID, ') && count(src, /publish\w*\(/gi) === 1, 'notifySurvey: an event goes to someone without a notice');
expect(!(/actorID = /).test(src) && body(src, 'func (p *Plugin) notifySurveyAsync(').includes('p.notifySurvey(ctx, id, teamID, title, actorID)'), 'notifySurveyAsync: the author is not passed on');
expect(body(code(nl(`${S}/api_surveys.go`)), 'func (p *Plugin) handleCreateSurvey(').includes('p.notifySurveyAsync(v, v.CreatedBy)'), 'handleCreateSurvey: the actor is not the author');
done('H19 survey notice never to author');
