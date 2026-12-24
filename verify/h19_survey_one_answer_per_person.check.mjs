// H19: A person answers a survey once: the voter row is keyed by survey and user, a second one is ErrConflict, and it is written before the answers in the same transaction.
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

const sql = walk(`${S}/store/migrations`, (p) => p.endsWith('.sql')).map(nl).join('\n');
expect((/CREATE TABLE wb_survey_voters \([^;]*PRIMARY KEY \(survey_id, user_id\)\);/).test(sql), 'wb_survey_voters: not keyed by survey and user');
expect(count(sql, /wb_survey_voters/g) === 1, 'a migration changes wb_survey_voters');
const b = body(code(nl(`${S}/store/survey_answers.go`)), 'func (s *Store) AnswerSurvey(');
expect(order(b,
    'tx, err := s.db.BeginTx(ctx, nil)',
    'res, err := tx.ExecContext(ctx, `INSERT INTO wb_survey_voters (survey_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, surveyID, userID)\n\tif err != nil {\n\t\treturn err',
    'added, err := res.RowsAffected()\n\tif err != nil {\n\t\treturn err',
    'if added == 0 {\n\t\treturn fmt.Errorf("%w: you have already answered", ErrConflict)',
    'tx.ExecContext(ctx, `INSERT INTO wb_survey_answers ',
    'return tx.Commit()'), 'AnswerSurvey: a second answer is not refused before the answers are written');
expect(count(b, /tx\.Commit\(\)/g) === 1, 'AnswerSurvey: commits more than once');
const all = walk(S, (p) => p.endsWith('.go') && !isTest(p)).map((p) => code(nl(p))).join('\n');
expect(count(all, /INSERT INTO wb_survey_voters/g) === 1 && count(all, /INSERT INTO wb_survey_answers/g) === 1, 'answers or voters are written somewhere else');
expect(!(/(UPDATE|DELETE FROM) wb_survey_(voters|answers)/).test(all), 'a voter or an answer can be changed or removed, which would allow a second one');
done('H19 survey one answer per person');
