// H17: the two release bodies are decoded strictly with a size cap and name no reader list.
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

const api = code(nl('workbench/server/api_doc_control.go'));
expect((/maxDocControlBodyBytes\s*=\s*32 << 10\b/).test(api), 'the body cap is not 32 KiB');
const fields = {handleSubmitDocRelease: 'approver_ids,change_note,version', handleSignDocRelease: 'decision,note'};
for (const [h, want] of Object.entries(fields)) {
    const b = body(api, `func (p *Plugin) ${h}(`);
    expect(b.includes('if !decodeBodyLimit(w, r, &body, true, maxDocControlBodyBytes) {\n\t\treturn\n\t}'), `${h}: body is not decoded strictly with the cap`);
    const tags = [...b.matchAll(/json:"(\w+)/g)].map((m) => m[1]).sort().join(',');
    expect(tags === want, `${h}: body fields are ${tags}, not ${want}`);
}
expect((api.match(/decodeBodyLimit\(/g) || []).length === 2 && !(/decodeBody\(|json\.NewDecoder|json\.Unmarshal|io\.ReadAll|r\.Body/).test(api), 'another body read in api_doc_control.go');
const dec = body(code(nl('workbench/server/api_issues.go')), 'func decodeBodyLimit(');
expect(order(dec, 'http.MaxBytesReader(w, r.Body, limit)', 'if strict {\n\t\tdec.DisallowUnknownFields()', 'dec.Decode(v)'), 'decodeBodyLimit no longer caps the body and refuses unknown fields');
done('H17 strict bodies');
