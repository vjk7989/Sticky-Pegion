// H19: Anonymous results are only a count until the survey is closed and has at least 3 answers, and their texts are then sorted.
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

const src = code(nl(`${S}/store/survey_answers.go`));
expect((/\n\tminAnonymousAnswers += 3\n/).test(src), 'minAnonymousAnswers is not 3');
const b = body(src, 'func (s *Store) SurveyResults(');
expect(order(b,
    'v, err := s.GetSurvey(ctx, id, "")',
    'out := &SurveyResults{Questions: []SurveyResultQuestion{}}',
    'switch {\n\tcase v.Anonymous && v.ClosedAt == 0:\n\t\tout.Hidden = "open"\n\tcase v.Anonymous && out.AnswerCount < minAnonymousAnswers:\n\t\tout.Hidden = "few"\n\tdefault:\n',
    'if v.Anonymous {\n\t\t\tfor _, q := range questions {\n\t\t\t\tslices.SortFunc(q.Texts, func(a, b SurveyResultText) int { return cmp.Compare(a.Text, b.Text) })',
    'out.Questions = questions\n\t}\n\treturn out, nil'), 'SurveyResults: anonymous results are not hidden while open or below the minimum, or the texts are not sorted');
expect(count(b, /out\.Questions\b/g) === 1 && count(b, /return out/g) === 1, 'SurveyResults: the questions are returned on another path');
expect(count(b, /out\.AnswerCount\+\+/g) === 1 && !(/v\.(Anonymous|ClosedAt) = /).test(b), 'SurveyResults: what hides the results is changed');
done('H19 survey anonymous hidden until closed and three');
