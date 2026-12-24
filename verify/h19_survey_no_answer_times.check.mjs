// H19: Neither the voters nor the answers of a survey keep a time or an order of arrival, because either would link a person to an anonymous answer.
import {expect, done, read, walk} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\/.*$/gm, '');
const S = 'workbench/server';

const sql = walk(`${S}/store/migrations`, (p) => p.endsWith('.sql')).map(nl).join('\n').replace(/--.*$/gm, '');
// columns lists the column names of a CREATE TABLE, without its table constraints.
const columns = (t) => ((new RegExp(`CREATE TABLE ${t} \\((.*)\\);`).exec(sql) || [])[1] || '').replace(/\([^)]*\)/g, '').split(',').map((c) => c.trim().split(' ')[0]).filter((c) => c !== 'PRIMARY').join(',');
expect(columns('wb_survey_voters') === 'survey_id,user_id', `wb_survey_voters has the columns ${columns('wb_survey_voters')}`);
expect(columns('wb_survey_answers') === 'id,survey_id,user_id,answers', `wb_survey_answers has the columns ${columns('wb_survey_answers')}`);
expect(!(/ALTER TABLE (ONLY |IF EXISTS )*wb_survey_(voters|answers)/i).test(sql), 'a migration alters the voters or the answers');
const src = code(nl(`${S}/store/survey_answers.go`));
expect(!(/GetMillis|time\.|create_at|CreateAt/).test(src), 'survey_answers.go: uses a time');
expect(src.includes('model.NewId(), surveyID, author, body)'), 'AnswerSurvey: the answer id is not a random one');
expect(src.includes('FROM wb_survey_answers WHERE survey_id = $1 ORDER BY user_id COLLATE "C", id COLLATE "C"`'), 'SurveyResults: the answers are not ordered by their random ids');
done('H19 survey no answer times');
