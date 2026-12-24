// H19: Survey limits hold before anything is stored: title 1-128, 1-20 questions of 1-255, 2-20 distinct options of 1-128 and none for text, 100 surveys per team counted under a team lock, 1,000 answers per survey, 1,000 characters per text and 16 KB per answer.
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

const st = code(nl(`${S}/store/surveys.go`));
const an = code(nl(`${S}/store/survey_answers.go`));
for (const [src, name, value] of [[st, 'maxSurveys', '100'], [st, 'maxSurveyQuestions', '20'], [st, 'maxSurveyOptions', '20'], [an, 'maxSurveyAnswers', '1000'], [an, 'maxSurveyAnswerBytes', '16 << 10'], [an, 'maxSurveyText', '1000']]) {
    expect(new RegExp(`\\n\\t${name} += ${value}\\n`).test(src), `${name} is not ${value}`);
}
const norm = body(st, 'func normalizeSurvey(');
expect(order(norm,
    'contactText("title", v.Title, 1, 128); err != nil {\n\t\treturn err',
    'if len(v.Questions) < 1 || len(v.Questions) > maxSurveyQuestions {\n\t\treturn invalid(',
    'contactText("questions", q.Text, 1, 255); err != nil {\n\t\t\treturn err',
    'if !slices.Contains(surveyKinds, q.Kind) {\n\t\t\treturn invalid(',
    'if q.Kind == "text" && len(q.Options) > 0 {\n\t\t\treturn invalid(',
    'if q.Kind != "text" && (len(q.Options) < 2 || len(q.Options) > maxSurveyOptions) {\n\t\t\treturn invalid(',
    'contactText("options", o.Label, 1, 128); err != nil {\n\t\t\t\treturn err',
    'if labels[strings.ToLower(o.Label)] {\n\t\t\t\treturn invalid(',
    'labels[strings.ToLower(o.Label)] = true'), 'normalizeSurvey: a limit is missing');
expect(st.includes('var surveyKinds = []string{"one", "many", "text"}\n'), 'surveyKinds is not one, many, text');
expect(order(body(st, 'func (s *Store) CreateSurvey('),
    'if err = normalizeSurvey(v); err != nil {\n\t\treturn err',
    'pg_advisory_xact_lock(hashtext(\'wb_surveys:\' || $1))`, v.TeamID)',
    'SELECT count(*) FROM wb_surveys WHERE team_id = $1`, v.TeamID).Scan(&n)',
    'if n >= maxSurveys {\n\t\treturn fmt.Errorf("%w:',
    'INSERT INTO wb_surveys '), 'CreateSurvey: the limits are not checked, under the team lock, before the insert');
expect(order(body(an, 'func surveyAnswers('),
    'if !ok {\n\t\t\treturn nil, invalid(',
    'if q.Kind != "many" && len(values) > 1 {\n\t\t\treturn nil, invalid(',
    'contactText("answers", values[0], 0, maxSurveyText)\n\t\t\tif err != nil {\n\t\t\t\treturn nil, err',
    'if seen[v] || !slices.ContainsFunc(q.Options, func(o SurveyOption) bool { return o.ID == v }) {\n\t\t\t\t\treturn nil, invalid(',
    'total += len(v)',
    'if len(out) == 0 {\n\t\treturn nil, invalid(',
    'if total > maxSurveyAnswerBytes {\n\t\treturn nil, invalid('), 'surveyAnswers: a limit is missing');
expect(order(body(an, 'func (s *Store) AnswerSurvey('),
    'FOR UPDATE`, surveyID)',
    'stored, err := surveyAnswers(questions, answers)\n\tif err != nil {\n\t\treturn err',
    'SELECT count(*) FROM wb_survey_voters WHERE survey_id = $1`, surveyID).Scan(&n)',
    'if n >= maxSurveyAnswers {\n\t\treturn fmt.Errorf("%w:',
    'INSERT INTO '), 'AnswerSurvey: the limits are not checked, under the survey lock, before the insert');
expect(body(code(nl(`${S}/store/contacts.go`)), 'func contactText(').includes('if n := utf8.RuneCountInString(v); n < min || n > max {\n\t\treturn "", invalid('), 'contactText: the length is not checked');
done('H19 survey limits');
