// H17: between 1 and 20 approvers.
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

const dedupe = 'approvers := slices.Compact(slices.Sorted(slices.Values(';
const cap = 'if len(approvers) < 1 || len(approvers) > maxDocApprovers {';
const st = code(nl('workbench/server/store/doc_control.go'));
const api = code(nl('workbench/server/api_doc_control.go'));
expect((/maxDocApprovers\s*=\s*20\n/).test(st) && (/maxDocApprovers\s*=\s*20\n/).test(api), 'maxDocApprovers is not 20');
expect(order(body(st, 'func (s *Store) SubmitDocRelease('), dedupe, cap, 'return nil, invalid("approver_ids"', 'BeginTx('), 'the store does not cap the approvers before writing');
expect(order(body(api, 'func (p *Plugin) handleSubmitDocRelease('), dedupe, cap, 'http.StatusBadRequest', 'return\n', 'p.API.GetUsersByIds(approvers)'), 'the handler does not cap the approvers before the lookup');
const form = nl('webapp/workbench/src/components/doc_release_form.tsx');
expect(form.includes('const MAX_APPROVERS = 20;') && form.includes('disabled={approvers.length >= MAX_APPROVERS && !approvers.includes(u.id)}'), 'the form does not stop at 20');
done('H17 approver cap');
