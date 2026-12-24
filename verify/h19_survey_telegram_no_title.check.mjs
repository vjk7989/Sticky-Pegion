// H19: A survey notice forwarded to Telegram says only "New survey" with the Inbox link: the title stays out of the snippet and of forwardTelegram.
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
const count = (s, re) => (s.match(re) || []).length;
const S = 'workbench/server';

const tg = code(nl(`${S}/telegram_notify.go`));
expect(tg.includes('case "survey":\n\t\treturn "survey"\n'), 'tgKindLabel: survey has no fixed label');
const used = [...new Set([...body(tg, 'func (p *Plugin) forwardTelegram(').matchAll(/\bit\.(\w+)/g)].map((m) => m[1]))].sort().join();
expect(used === 'Kind,Snippet,TeamID', `forwardTelegram reads ${used}`);
expect(!(/Snippet/).test(code(nl(`${S}/survey_notify.go`))), 'survey_notify.go: fills the snippet, which goes to Telegram');
const add = body(code(nl(`${S}/store/inbox.go`)), 'func (s *Store) AddSurveyItems(');
expect(add.includes('it.ID, it.CreateAt, it.Snippet = id, now, ""\n') && count(add, /Snippet/g) === 1 && !(/snippet/).test(add), 'AddSurveyItems: the snippet is not emptied');
const users = walk(S, (p) => p.endsWith('.go') && !isTest(p)).filter((p) => (/SurveyTitle/).test(code(nl(p)))).map((p) => p.replace(/\\/g, '/').slice(S.length + 1)).sort().join();
expect(users === 'store/inbox.go,survey_notify.go', `the title of a survey is used in ${users}`);
done('H19 survey Telegram no title');
