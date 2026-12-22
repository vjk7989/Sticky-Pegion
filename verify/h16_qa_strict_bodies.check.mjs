// H16: every test-management request body is read with strict decodeBody, which refuses unknown fields and trailing data.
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

for (const [f, n] of [['api_qa_cases.go', 4], ['api_qa_runs.go', 2]]) {
    const src = code(nl(`workbench/server/${f}`));
    const strict = (src.match(/if !decodeBody\(w, r, &body, true\) \{\n\t\treturn\n\t\}/g) || []).length;
    expect(strict === n, `${f}: ${strict} strict decodes that return on failure, not ${n}`);
    expect((src.match(/decodeBody/g) || []).length === n, `${f}: another decodeBody call`);
    expect(!(/json\.|r\.Body|decodeBodyLimit/).test(src), `${f}: reads the body another way`);
}
const d = body(nl('workbench/server/api_issues.go'), 'func decodeBodyLimit(');
expect(d.includes('if strict {\n\t\tdec.DisallowUnknownFields()\n\t}'), 'decodeBodyLimit: strict does not refuse unknown fields');
expect(d.includes('errors.New("trailing data")'), 'decodeBodyLimit: trailing data is accepted');
done('H16 test request bodies are strict');
