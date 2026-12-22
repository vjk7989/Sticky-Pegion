// H17: nobody signs for someone else.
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

const h = body(code(nl('workbench/server/api_doc_control.go')), 'func (p *Plugin) handleSignDocRelease(');
expect(h.includes('p.docControl.SignDocRelease(r.Context(), d.Release.ID, requestUser(r), body.Decision, body.Note)'), 'the signer is not the caller');
expect(!(/json:"\w*(user|reader|approver)\w*/i).test(h), 'the sign body names a user');
const sign = body(code(nl('workbench/server/store/doc_control.go')), 'func (s *Store) SignDocRelease(');
const mine = "WHERE release_id = $1 AND user_id = $2 AND role = 'approver'";
expect(sign.includes(`SELECT state FROM wb_doc_signoffs ${mine}\`, id, userID)`), 'the pending approver row is not looked up by the signer');
expect((/UPDATE wb_doc_signoffs SET state = \$3, note = \$4, signed_at = \$5 WHERE release_id = \$1 AND user_id = \$2 AND role = 'approver'`,\s*id, userID,/).test(sign), 'the sign-off update is not limited to the signer');
expect((/'reader',\$3,\$4,\$5\) ON CONFLICT DO NOTHING`,\s*id, userID,/).test(sign), 'a reading confirmation is not stored for the signer');
expect(nl('webapp/workbench/src/client.ts').includes('`/doc-releases/${pathSeg(id)}/sign`, {decision, note});'), 'the client sends more than decision and note');
done('H17 sign as self only');
