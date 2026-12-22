// H17: only the version the author saw is submitted.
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

const submit = body(code(nl('workbench/server/store/doc_control.go')), 'func (s *Store) SubmitDocRelease(');
expect(order(submit, 'd, err := getDoc(ctx, tx, in.DocID, true)', 'if in.Version != d.Version {\n\t\treturn nil, fmt.Errorf(', 'ErrConflict', 'INSERT INTO wb_doc_releases', 'tx.Commit()'), 'SubmitDocRelease does not lock the doc and compare the version before it copies');
expect(body(code(nl('workbench/server/api_doc_control.go')), 'func (p *Plugin) handleSubmitDocRelease(').includes('Version:     body.Version,') || (/Version:\s*body\.Version,/).test(nl('workbench/server/api_doc_control.go')), 'the handler does not pass the sent version');
expect(nl('webapp/workbench/src/components/doc_release_form.tsx').includes('submitDocRelease(docId, {version: getDocs().docs[docId]?.version ?? 0,'), 'the form does not send the current doc version');
done('H17 submit version checked');
