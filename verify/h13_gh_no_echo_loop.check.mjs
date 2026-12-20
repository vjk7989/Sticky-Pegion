// H13b: a GitHub event never bounces back to GitHub. The inbound path (github_webhook.go) calls no
// ghPush/ghPushAsync and no GitHub client, and writes issues through the store, not the HTTP handlers
// that push. ghPushAsync is called only by the issue create/patch handlers. Both directions keep a
// watermark: the push stores GitHub's updated_at on the link, and ghApplyIssue drops an event whose
// updated_at is <= that watermark before it reads or patches the issue, then advances it.
import {expect, done, read, walk, isTest} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const fn = (src, name) => {
    const m = new RegExp(`\\nfunc (?:\\([a-z] \\*?[A-Za-z]+\\) )?${name}\\([\\s\\S]*?\\n\\}`).exec(src);
    return m ? m[0] : '';
};
const wh = nl('workbench/server/github_webhook.go');
const banned = /ghPushAsync|ghPush\b|newGHClient|ghClient|\.(createIssue|updateIssue|createHook|deleteHook|getRepo|do)\(|p\.handle(?!GithubWebhook)[A-Z]\w*\(|http\.(Post|Get|NewRequest|DefaultClient)/;
const hit = banned.exec(wh);
expect(!hit, `github_webhook.go: the inbound path reaches GitHub or a pushing handler: ${hit && hit[0]}`);

// Who pushes: only the issue create and patch handlers.
const pushers = [];
for (const f of walk('workbench/server', (p) => p.endsWith('.go') && !isTest(p))) {
    const s = nl(f);
    const name = f.replace(/\\/g, '/').split('/').pop();
    for (const fm of s.matchAll(/\nfunc (?:\([a-z] \*?[A-Za-z]+\) )?(\w+)\([\s\S]*?\n\}/g)) {
        const n = (fm[0].match(/\bp\.ghPushAsync\(/g) || []).length;
        if (n) {
            pushers.push(`${name}:${fm[1]}x${n}`);
        }
        if ((/\bp\.ghPush\(/).test(fm[0]) && fm[1] !== 'ghPushAsync') {
            pushers.push(`${name}:${fm[1]}:ghPush`);
        }
    }
}
expect(pushers.sort().join(',') === 'api_issues.go:handleCreateIssuex1,api_issues.go:handlePatchIssuex1',
    `ghPushAsync/ghPush callers are ${pushers.join(', ')}, want only handleCreateIssue and handlePatchIssue`);

// Inbound watermark.
const ap = fn(wh, 'ghApplyIssue');
const ms = ap.indexOf('ms := ts.UnixMilli()');
const look = ap.indexOf('link, err := p.github.GetGithubLinkByNumber(ctx, repo.ProjectID, is.Number)');
const guard = ap.search(/\tif ms <= link\.GHUpdatedAt \{\n\t\treturn nil[^\n]*\n\t\}/);
const get = ap.indexOf('p.issues.GetIssue(');
const patch = ap.indexOf('p.issues.PatchIssue(');
const adv = ap.indexOf('\treturn p.github.SetGithubLinkUpdatedAt(ctx, issue.ID, ms)\n}');
expect(ms >= 0 && look > ms, 'ghApplyIssue does not take updated_at in ms before the link lookup');
expect(guard >= 0, 'ghApplyIssue has no `ms <= link.GHUpdatedAt` drop');
expect(guard > look && get > guard && patch > guard, 'the watermark drop is not before the issue read and patch');
expect(adv > patch, 'ghApplyIssue does not end by advancing the watermark to ms');
expect(ap.split('GHUpdatedAt').length === 2, 'ghApplyIssue reads the watermark another way');
const cf = fn(wh, 'ghCreateFromGithub');
expect(cf.includes('Number: is.Number, GHUpdatedAt: ms}'), 'ghCreateFromGithub does not store the event updated_at on the new link');

// Outbound watermark: the push records GitHub's updated_at for the issue it wrote.
const sy = nl('workbench/server/github_sync.go');
const ps = fn(sy, 'ghPush');
expect(ps.includes('link = &store.GithubLink{IssueID: issueID, ProjectID: projectID, Number: resp.Number, GHUpdatedAt: ghMillis(resp.UpdatedAt)}'), 'ghPush does not store the created issue updated_at on the link');
expect(ps.includes('if ts := ghMillis(resp.UpdatedAt); ts > 0 {\n\t\tif err := p.github.SetGithubLinkUpdatedAt(ctx, issueID, ts); err != nil {'), 'ghPush does not advance the watermark to the response updated_at');
expect(fn(sy, 'ghMillis').includes('return t.UnixMilli()'), 'ghMillis is not milliseconds, so it does not match ghApplyIssue');
done('H13b GitHub sync has no echo loop');
