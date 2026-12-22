// H17: a failed notice does not fail the action.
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

const not = code(nl('workbench/server/docs_notify.go'));
const one = body(not, 'func (p *Plugin) notifyDocUsers(');
expect((/^func \(p \*Plugin\) notifyDocUsers\([^)]*\) \{\n/).test(one), 'notifyDocUsers returns a value');
expect(order(one, 'defer p.recoverHook(', 'if p.docInbox == nil {\n\t\treturn', 'if id != actorID {', 'p.docInbox.AddDocItems(ctx, items)', 'if err != nil {', 'p.API.LogError(', 'return\n', 'p.publishToUser('), 'notifyDocUsers does not recover, skip the actor and only log a failure');
expect(!(/writeError|writeStoreError|panic\(/).test(not), 'docs_notify.go can change a response');
const api = code(nl('workbench/server/api_doc_control.go'));
expect(order(body(api, 'func (p *Plugin) handleSubmitDocRelease('), 'p.docControl.SubmitDocRelease(', 'p.writeStoreError(w, err)\n\t\treturn', '"Approval requested", approvers)', 'writeJSON(w, http.StatusCreated, release)'), 'submit: notice and response order');
expect(order(body(api, 'func (p *Plugin) handleSignDocRelease('), 'p.docControl.SignDocRelease(', 'p.writeStoreError(w, err)\n\t\treturn', 'case release.Status == "rejected":', '"Release rejected", []string{release.SubmittedBy})', 'writeJSON(w, http.StatusOK, release)'), 'sign: notice and response order');
expect((api.match(/p\.notify\w+\(/g) || []).length === 3, 'not exactly three release notices');
expect(body(not, 'func (p *Plugin) notifyTeamToRead(').includes('"Version %d is official. Please read and confirm it"'), 'the team notice text changed');
done('H17 notices best effort');
