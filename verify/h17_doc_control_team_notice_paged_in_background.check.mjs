// H17: a large team does not delay the approval.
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
const bg = body(not, 'func (p *Plugin) notifyTeamToReadAsync(');
expect(order(bg, 'go func() {', 'defer p.recoverHook(', 'context.WithTimeout(context.Background(), 5*time.Minute)', 'defer cancel()', 'p.notifyTeamToRead(ctx, release, actorID)', '}()'), 'the team notice does not run in its own goroutine and context');
expect((/p\.eachTeamMemberPage\(release\.TeamID, func\(users \[\]\*model\.User\) \{[\s\S]*?\n\t\tp\.notifyDocUsers\(ctx, [^\n]*ids\)\n\t\}\)/).test(body(not, 'func (p *Plugin) notifyTeamToRead(')), 'the notice is not one insert per member page');
const sign = body(code(nl('workbench/server/api_doc_control.go')), 'func (p *Plugin) handleSignDocRelease(');
expect(sign.includes('case release.Status == "effective" && body.Decision == "approve":\n\t\tp.notifyTeamToReadAsync(release, requestUser(r))'), 'the team notice is not limited to the final approval');
expect(!(/notifyTeamToRead\(/).test(sign), 'the handler sends the team notice itself');
done('H17 team notice paged in background');
