// H19: A page of notices locks its survey row in its own transaction and writes nothing once the survey is gone, so a delete leaves none behind.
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

const add = body(code(nl(`${S}/store/inbox.go`)), 'func (s *Store) AddSurveyItems(');
expect(order(add,
    'case it.SurveyID != items[0].SurveyID:\n\t\t\treturn nil, invalid(',
    'tx, err := s.db.BeginTx(ctx, nil)',
    'tx.QueryRowContext(ctx, `SELECT 1 FROM wb_surveys WHERE id = $1 FOR KEY SHARE`, items[0].SurveyID).Scan(&one); err != nil {\n\t\treturn nil, notFoundIf(err)',
    'tx.ExecContext(ctx, `INSERT INTO wb_inbox ',
    'tx.Commit()'), 'AddSurveyItems: the survey is not locked, in the same transaction, before the insert');
expect(count(add, /s\.db\./g) === 1 && count(add, /tx\.Commit\(\)/g) === 1 && count(add, /INSERT INTO/g) === 1, 'AddSurveyItems: writes outside the locked transaction');
expect(order(body(code(nl(`${S}/store/surveys.go`)), 'func (s *Store) DeleteSurvey('), 'DELETE FROM wb_surveys WHERE id = $1', 'DELETE FROM wb_inbox WHERE survey_id = $1'), 'DeleteSurvey: the survey row does not go first, so it does not wait for the lock');
expect(order(body(code(nl(`${S}/survey_notify.go`)), 'func (p *Plugin) notifySurvey('), 'if deleted {\n\t\t\treturn\n', 'p.surveyInbox.AddSurveyItems(', 'if errors.Is(err, store.ErrNotFound) {\n\t\t\tdeleted = true\n\t\t\treturn\n', 'p.publishToUser('), 'notifySurvey: goes on after the survey was deleted');
done('H19 survey notice locks survey');
