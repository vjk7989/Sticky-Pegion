// H17: all approvers must approve.
import {expect, done, read, walk, isTest} from './lib.mjs';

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
const gosrc = () => walk('workbench/server', (p) => p.endsWith('.go') && !isTest(p)).map((p) => code(nl(p))).join('\n');

const st = code(nl('workbench/server/store/doc_control.go'));
const sign = body(st, 'func (s *Store) SignDocRelease(');
expect(order(sign, 'lockDocRelease(', 'switch {', 'case decision == "reject":', "SET status = 'rejected'", 'case r.Approved+1 == r.Approvers:', "SET status = 'effective'"), 'sign does not reject on one rejection, else wait for the last approval');
expect((gosrc().match(/SET status = 'effective'/g) || []).length === 1, 'another statement makes a release effective');
expect(st.includes("s.role = 'approver'),\n"), 'Approvers does not count every approver row');
expect(st.includes("s.role = 'approver' AND s.state = 'approved'),"), 'Approved does not count only approved rows');
done('H17 all approvers required');
