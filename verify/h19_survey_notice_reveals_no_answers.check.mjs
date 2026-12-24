// H19: A survey notice carries the title, the author and the time; never whether the survey is anonymous, how many answered or who did.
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
const S = 'workbench/server';

const src = code(nl(`${S}/survey_notify.go`));
expect(!(/Anonymous|Answer|Questions|Closed|Voter/i).test(src), 'survey_notify.go: touches more than the id, team and title of the survey');
expect(src.includes('&store.InboxItem{UserID: u.Id, Kind: "survey", TeamID: teamID, SurveyID: surveyID, ActorID: actorID}'), 'notifySurvey: the notice holds other fields');
expect([...src.matchAll(/\bit\.\w+ = .*/g)].map((m) => m[0]).join() === 'it.SurveyTitle = title', 'notifySurvey: something other than the title is added to the notice');
expect(src.includes('p.publishToUser("inbox_item", it.UserID, map[string]any{"item": it})'), 'notifySurvey: the event carries more than the item');
const inbox = code(nl(`${S}/store/inbox.go`));
expect(body(inbox, 'func (s *Store) AddSurveyItems(').includes('INSERT INTO wb_inbox (id, user_id, kind, team_id, survey_id, actor_id, create_at)'), 'AddSurveyItems: stores other columns');
const list = body(inbox, 'func (s *Store) ListInbox(');
expect([...new Set([...list.matchAll(/\bsv\.(\w+)/g)].map((m) => m[1]))].sort().join() === 'id,title' && !(/wb_survey_/).test(inbox), 'ListInbox: reads more of a survey than its title');
const item = (/type InboxItem struct \{([\s\S]*?)\n\}/).exec(inbox)?.[1] || '';
expect((item.match(/json:"[^",]*(survey|answer|anonymous)[^",]*/g) || []).join() === 'json:"survey_id,json:"survey_title', 'InboxItem: holds more of a survey than its id and title');
done('H19 survey notice reveals no answers');
