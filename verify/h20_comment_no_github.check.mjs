// H20: Issue comments are never copied to or from GitHub: comment code reaches no push, link or issue write, GitHub
// code names no comment, and the webhook acts only on "issues" events.
import {expect, done, goFiles, goFn, order} from './lib.mjs';

const files = goFiles();
const talk = files.filter(([f]) => (/issue_comment/).test(f));
expect(talk.length === 3, `found ${talk.length} issue comment files, not 3`);
for (const [f, s] of talk) {
    const hit = (/\bgh[A-Z]\w*|github\.\w+\(|p\.github|wb_github\w*|GithubLink|UPDATE wb_issues|\.(PatchIssue|BulkPatchIssues)\(/).exec(s);
    expect(!hit, `${f}: reaches GitHub or writes the issue: ${hit && hit[0]}`);
}
const gh = files.filter(([f]) => (/github/).test(f));
expect(gh.length >= 6, `found ${gh.length} GitHub files, expected at least 6`);
for (const [f, s] of gh) {
    const hit = (/issue_?comments?|\/comments/i).exec(s);
    expect(!hit, `${f}: handles comments: ${hit && hit[0]}`);
}
expect(order(goFn('github_webhook.go', 'handleGithubWebhook'), 'if r.Header.Get("X-GitHub-Event") == "issues" {\n\t\tp.ghInbound(r.Context(), repo, body)\n\t}'), 'the webhook acts on more than issues events');
expect((goFn('github_webhook.go', 'handleGithubWebhook').match(/X-GitHub-Event/g) || []).length === 1, 'the webhook looks at another event');
done('H20 comment no GitHub');
