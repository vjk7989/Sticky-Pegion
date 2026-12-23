// H18: card bodies are decoded strictly with a size cap.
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

const api = code(nl(`${S}/api_cards.go`));
expect((/maxCardTypeBody\s*=\s*256 << 10\b/).test(api) && (/maxCardBody\s*=\s*64 << 10\b/).test(api), 'the body caps changed');
const caps = {handleCreateCardType: 'maxCardTypeBody', handlePutCardType: 'maxCardTypeBody', handleCreateCard: 'maxCardBody', handlePatchCard: 'maxCardBody'};
for (const [h, cap] of Object.entries(caps)) {
    expect(body(api, `func (p *Plugin) ${h}(`).includes(`if !decodeBodyLimit(w, r, &body, true, ${cap}) {\n\t\treturn\n\t}`), `${h}: body is not decoded strictly with ${cap}`);
}
expect(count(api, /decodeBodyLimit\(/g) === 4 && !(/decodeBody\(|json\.NewDecoder|json\.Unmarshal|io\.ReadAll|r\.Body/).test(api), 'another body read in api_cards.go');
const dec = body(code(nl(`${S}/api_issues.go`)), 'func decodeBodyLimit(');
expect(order(dec, 'http.MaxBytesReader(w, r.Body, limit)', 'if strict {\n\t\tdec.DisallowUnknownFields()', 'dec.Decode(v)'), 'decodeBodyLimit no longer caps the body and refuses unknown fields');
done('H18 strict bodies');
