// H17: nobody approves their own submission.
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
expect(order(submit, 'for _, id := range approvers {', 'id == in.UserID {\n\t\t\treturn nil, invalid("approver_ids",', 'BeginTx('), 'the store does not refuse the submitter as approver');
expect((/\|\| id == in\.UserID \{/).test(submit), 'the submitter check is weakened');
expect((/UserID:\s*requestUser\(r\),/).test(body(code(nl('workbench/server/api_doc_control.go')), 'func (p *Plugin) handleSubmitDocRelease(')), 'the submitter is not the caller');
expect(nl('webapp/workbench/src/components/doc_release_form.tsx').includes('users.filter((u) => u.id !== userId && ('), 'the form offers the current user');
done('H17 no self approval');
