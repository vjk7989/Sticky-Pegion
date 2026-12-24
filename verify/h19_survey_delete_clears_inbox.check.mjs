// H19: Deleting a survey removes its answers, voters and Inbox notices in one transaction.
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

const src = code(nl(`${S}/store/surveys.go`));
const b = body(src, 'func (s *Store) DeleteSurvey(');
expect(order(b,
    'tx, err := s.db.BeginTx(ctx, nil)',
    'tx.QueryRowContext(ctx, `DELETE FROM wb_surveys WHERE id = $1 RETURNING 1`, id)',
    'tx.ExecContext(ctx, `DELETE FROM wb_inbox WHERE survey_id = $1`, id); err != nil {\n\t\treturn err',
    'return tx.Commit()'), 'DeleteSurvey: the notices are not removed with the survey');
expect(count(b, /tx\.Commit\(\)/g) === 1, 'DeleteSurvey: commits more than once');
const sql = nl(`${S}/store/migrations/000017_surveys.up.sql`);
for (const t of ['wb_survey_voters', 'wb_survey_answers']) {
    expect(new RegExp(`CREATE TABLE ${t} \\([^;]*survey_id VARCHAR\\(26\\) NOT NULL REFERENCES wb_surveys\\(id\\) ON DELETE CASCADE`).test(sql), `${t}: does not go with its survey`);
}
expect(sql.includes("ALTER TABLE wb_inbox ADD COLUMN survey_id VARCHAR(26) NOT NULL DEFAULT ''"), '000017: a notice does not know its survey');
const all = walk(S, (p) => p.endsWith('.go') && !isTest(p)).map((p) => code(nl(p))).join('\n');
expect(count(all, /DELETE FROM wb_surveys/g) === 1, 'a survey is deleted somewhere else');
done('H19 survey delete clears inbox');
