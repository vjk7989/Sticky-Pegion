// H17: a rejection says why.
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

const st = code(nl('workbench/server/store/doc_control.go'));
expect(body(st, 'func docReleaseNote(').includes('n := strings.TrimSpace(v)'), 'the note is not trimmed');
expect(order(body(st, 'func (s *Store) SignDocRelease('), 'note, err := docReleaseNote("note", note)', 'if decision == "reject" && note == "" {\n\t\treturn nil, invalid("note",', 'BeginTx('), 'the store accepts a rejection without a note');
expect(nl('webapp/workbench/src/components/doc_control.tsx').includes("signDocRelease(shown.id, 'reject', note.trim())), !text || !note.trim())"), 'the rejection button does not need a note');
done('H17 reject needs note');
