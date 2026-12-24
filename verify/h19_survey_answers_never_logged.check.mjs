// H19: Survey code never logs an answer or who gave it: the only log lines are the two notice failures with the survey id and the error, and no error text carries an answer.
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

const LOG = /\bLog(Debug|Info|Warn|Error)\(|\bslog\.|\blog\.\w+\(|\bfmt\.(Print|Fprint)|\bprintln\(/;
for (const f of ['api_surveys.go', 'store/surveys.go', 'store/survey_answers.go']) {
    expect(!LOG.test(code(nl(`${S}/${f}`))), `${f}: writes a log line`);
}
const lines = code(nl(`${S}/survey_notify.go`)).split('\n').filter((l) => LOG.test(l)).map((l) => l.trim());
const known = [
    'p.API.LogError("workbench: add survey inbox items failed", "survey_id", surveyID, "error", err.Error())',
    'p.API.LogError("workbench: get team members failed", "survey_id", surveyID, "error", err.Error())',
];
expect(lines.length === 2 && known.every((k) => lines.includes(k)), 'survey_notify.go: logs something other than the two failures with the survey id');
// writeStoreError logs the error of the store, so no error may be built from an answer or a user.
const src = code(nl(`${S}/store/survey_answers.go`));
const texts = [...src.matchAll(/\b(?:invalid|fmt\.Errorf|fmt\.Sprintf|errors\.New)\((.*)/g)];
expect(texts.length >= 9, `survey_answers.go: only ${texts.length} error texts found, so this check reads the wrong thing`);
for (const m of texts) {
    const args = m[1].replace(/"[^"]*"/g, '').replace(/\bfmt\.Sprintf\b|\bErrConflict\b|\bmaxSurveyAnswers\b|\bmaxSurveyAnswerBytes\b/g, '');
    expect(!(/\w/).test(args), `survey_answers.go: an error text is built from ${args.trim()}`);
}
expect(count(body(code(nl(`${S}/api_projects.go`)), 'func (p *Plugin) writeStoreError('), /Log\w+\(/g) === 1 && body(code(nl(`${S}/api_projects.go`)), 'func (p *Plugin) writeStoreError(').includes('p.API.LogError("workbench: store error", "error", err.Error())'), 'writeStoreError: logs more than the error');
done('H19 survey answers never logged');
