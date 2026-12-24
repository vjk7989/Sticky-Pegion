// H19: Survey create and answer bodies are decoded strictly (unknown fields and trailing data refused) and capped at 256 KB before the store is reached.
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
// fields lists the json names of a struct.
const fields = (src, name) => [...((new RegExp(`type ${name} struct \\{([^}]*)\\}`).exec(src) || [])[1] || '').matchAll(/json:"([^",]+)/g)].map((m) => m[1]).join(',');
const S = 'workbench/server';

const api = code(nl(`${S}/api_surveys.go`));
const decode = 'if !decodeBodyLimit(w, r, &body, true, maxSurveyBody) {\n\t\treturn\n';
expect(order(body(api, 'func (p *Plugin) handleCreateSurvey('), 'var body surveyBody\n', decode, 'p.surveys.CreateSurvey('), 'handleCreateSurvey: the body is not decoded strictly before the store');
expect(order(body(api, 'func (p *Plugin) handleAnswerSurvey('), 'var body surveyAnswerBody\n', decode, 'p.surveys.AnswerSurvey('), 'handleAnswerSurvey: the body is not decoded strictly before the store');
expect(count(api, /decodeBody\w*\(/g) === 2 && !(/r\.Body|json\.NewDecoder|json\.Unmarshal|io\.ReadAll|FormValue|URL\.Query/).test(api), 'api_surveys.go: input is read some other way');
expect(api.includes('const maxSurveyBody = 256 << 10\n'), 'maxSurveyBody is not 256 KB');
expect(fields(api, 'surveyBody') === 'title,anonymous,questions', 'surveyBody: takes other fields than title, anonymous and questions');
expect(fields(api, 'surveyAnswerBody') === 'answers', 'surveyAnswerBody: takes other fields than answers');
expect(order(body(code(nl(`${S}/api_issues.go`)), 'func decodeBodyLimit('), 'http.MaxBytesReader(w, r.Body, limit)', 'if strict {\n\t\tdec.DisallowUnknownFields()', 'dec.Decode(v)', 'if err = dec.Decode(&struct{}{}); err == io.EOF {\n\t\t\treturn true', 'return false'), 'decodeBodyLimit: no longer strict and capped');
done('H19 survey strict bodies');
