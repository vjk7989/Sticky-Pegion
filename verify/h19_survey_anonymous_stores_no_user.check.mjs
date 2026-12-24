// H19: An anonymous survey's answers are stored without a user id, decided by the stored survey, and no query reads out who voted.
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

const src = code(nl(`${S}/store/survey_answers.go`));
const b = body(src, 'func (s *Store) AnswerSurvey(');
expect(order(b,
    '.Scan(&raw, &anonymous, &closedAt)',
    'stored, err := surveyAnswers(questions, answers)',
    'body, err := json.Marshal(stored)',
    'author := userID\n\tif anonymous {\n\t\tauthor = ""\n\t}\n',
    '`INSERT INTO wb_survey_answers (id, survey_id, user_id, answers) VALUES ($1,$2,$3,$4)`,\n\t\tmodel.NewId(), surveyID, author, body)'), 'AnswerSurvey: an anonymous answer is stored with its user');
expect(count(b, /\bauthor :?= /g) === 2 && !(/\banonymous = /).test(b), 'AnswerSurvey: author or anonymous is set somewhere else');
expect(src.includes('func surveyAnswers(questions []SurveyQuestion, in map[string][]string) (map[string][]string, error) {'), 'surveyAnswers: is given more than the questions and the answers');
expect((/CREATE TABLE wb_survey_answers \([^;]*user_id VARCHAR\(26\) NOT NULL DEFAULT ''/).test(nl(`${S}/store/migrations/000017_surveys.up.sql`)), '000017: answers.user_id is not empty by default');
const all = walk(S, (p) => p.endsWith('.go') && !isTest(p)).map((p) => code(nl(p))).join('\n');
const known = [
    '(SELECT count(*) FROM wb_survey_voters v WHERE v.survey_id = s.id)',
    'EXISTS (SELECT 1 FROM wb_survey_voters v WHERE v.survey_id = s.id AND v.user_id = $1)',
    'SELECT count(*) FROM wb_survey_voters WHERE survey_id = $1',
    'INSERT INTO wb_survey_voters (survey_id, user_id)',
];
expect(known.every((q) => all.includes(q)) && count(all, /wb_survey_voters/g) === known.length, 'a query other than the count, the own answer and the insert uses wb_survey_voters');
done('H19 survey anonymous stores no user');
