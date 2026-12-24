// H19: The survey notice runs after the response on its own 5-minute context and takes the team one page of members at a time.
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

const src = code(nl(`${S}/survey_notify.go`));
expect(order(body(src, 'func (p *Plugin) notifySurveyAsync('),
    'id, teamID, title := survey.ID, survey.TeamID, survey.Title',
    'go func() {\n\t\tdefer p.recoverHook("notifySurvey")\n',
    'ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)\n\t\tdefer cancel()\n',
    'p.notifySurvey(ctx, id, teamID, title, actorID)'), 'notifySurveyAsync: not in the background, on its own bounded context');
expect(!(/survey\./).test(body(src, 'func (p *Plugin) notifySurveyAsync(').split('go func() {')[1] || 'survey.'), 'notifySurveyAsync: the goroutine reads the survey the handler still uses');
expect(order(body(src, 'func (p *Plugin) notifySurvey('), 'p.eachTeamMemberPage(teamID, func(users []*model.User) {', 'items := []*store.InboxItem{}\n', 'p.surveyInbox.AddSurveyItems(ctx, items)', '\n\t})\n'), 'notifySurvey: the notices are not written page by page');
expect(!(/GetUsersInTeam|GetTeamMembers|GetUsers\(/).test(src), 'survey_notify.go: loads the team another way');
const dc = code(nl(`${S}/api_doc_control.go`));
expect((/\n\tteamMemberPageSize += 200\n/).test(dc) && order(body(dc, 'func (p *Plugin) eachTeamMemberPage('), 'for page := 0; ; page++ {', 'p.API.GetUsersInTeam(teamID, page, teamMemberPageSize)', 'if raw < teamMemberPageSize {\n\t\t\treturn nil'), 'eachTeamMemberPage: does not read pages of 200');
done('H19 survey notice paged in background');
