// H19: A closed survey takes no answers: AnswerSurvey reads closed_at under a row lock and refuses before any insert, and nothing reopens a survey.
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

const b = body(code(nl(`${S}/store/survey_answers.go`)), 'func (s *Store) AnswerSurvey(');
const refuse = 'if closedAt != 0 {\n\t\treturn fmt.Errorf("%w: survey is closed", ErrConflict)';
expect(order(b, 'tx.QueryRowContext(ctx, `SELECT questions, anonymous, closed_at FROM wb_surveys WHERE id = $1 FOR UPDATE`, surveyID).Scan(&raw, &anonymous, &closedAt)', refuse, 'INSERT INTO '), 'AnswerSurvey: a closed survey is not refused, under the row lock, before the insert');
expect(!(/closedAt = |closedAt\+\+/).test(b), 'AnswerSurvey: closedAt is not the stored one');
const all = walk(S, (p) => p.endsWith('.go') && !isTest(p)).map((p) => code(nl(p))).join('\n');
expect(count(all, /UPDATE wb_surveys/g) === 1, 'a survey is updated somewhere other than CloseSurvey');
expect(body(code(nl(`${S}/store/surveys.go`)), 'func (s *Store) CloseSurvey(').includes('`UPDATE wb_surveys SET closed_at = CASE WHEN closed_at = 0 THEN $2 ELSE closed_at END WHERE id = $1 RETURNING 1`,\n\t\tid, model.GetMillis())'), 'CloseSurvey: does not set the time once, or sets something else');
done('H19 survey closed refuses answers');
