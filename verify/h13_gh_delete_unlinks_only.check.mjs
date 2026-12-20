// H13b: a delete on one side only drops the link. No code deletes, closes or transfers a GitHub
// issue: the only DELETE the client sends is deleteHook, and there is no GraphQL call. Deleting a
// Tracker issue calls only DeleteGithubLink on the GitHub store (no push, no client). A GitHub
// "deleted"/"transferred" event calls only DeleteGithubLinkByNumber and deletes no Tracker issue.
import {expect, done, read, walk, isTest} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const fn = (src, name) => {
    const m = new RegExp(`\\nfunc (?:\\([a-z] \\*?[A-Za-z]+\\) )?${name}\\([\\s\\S]*?\\n\\}`).exec(src);
    return m ? m[0] : '';
};
const dir = 'workbench/server/';
const gh = nl(`${dir}github.go`);
const dels = gh.match(/[^\n]*http\.MethodDelete[^\n]*/g) || [];
expect(dels.length === 1 && dels[0].includes('c.do(ctx, "deleteHook", http.MethodDelete, repoPath(owner, repo)+"/hooks/"+strconv.FormatInt(id, 10), nil, nil)'),
    `github.go: the client sends a DELETE other than deleteHook: ${dels.map((l) => l.trim()).join(' | ')}`);
expect(!(/"DELETE"/).test(gh), 'github.go: a DELETE is sent by string method');
for (const f of walk(dir, (p) => p.endsWith('.go') && !isTest(p))) {
    const s = nl(f);
    expect(!(/graphql/i).test(s) && !(/\b(deleteIssue|transferIssue|closeIssue)\b|\/transfer"/).test(s),`${f}: deletes or transfers a GitHub issue`);
}

// Tracker delete: one GitHub store call, DeleteGithubLink, and nothing that reaches GitHub.
const del = fn(nl(`${dir}api_issues.go`), 'handleDeleteIssue');
expect(del, 'api_issues.go: handleDeleteIssue not found');
const gcalls = del.match(/p\.github\.\w+\(/g) || [];
expect(gcalls.join(',') === 'p.github.DeleteGithubLink(', `handleDeleteIssue calls ${gcalls.join(',')} on the GitHub store, want only DeleteGithubLink`);
expect(del.includes('if err := p.github.DeleteGithubLink(r.Context(), issue.ID); err != nil {'), 'handleDeleteIssue does not unlink by the deleted issue id');
expect(del.indexOf('p.github.DeleteGithubLink(') > del.indexOf('p.issues.DeleteIssue(r.Context(), issue.ID)'), 'handleDeleteIssue unlinks before the delete succeeded');
expect(!(/ghPush|newGHClient|ghOpen|updateIssue|createIssue|"closed"/).test(del), 'handleDeleteIssue reaches GitHub');

// GitHub delete: drop the link only.
const wh = nl(`${dir}github_webhook.go`);
const inb = fn(wh, 'ghInbound');
const cs = (/\tcase "deleted", "transferred":\n([\s\S]*?)\n\tcase "opened"/).exec(inb);
expect(cs, 'ghInbound has no deleted/transferred case before opened');
const arm = cs ? cs[1] : '';
expect(arm === '\t\tif err := p.github.DeleteGithubLinkByNumber(ctx, repo.ProjectID, ev.Issue.Number); err != nil {\n\t\t\tp.API.LogError("github: drop link failed", "project_id", repo.ProjectID, "err", err.Error())\n\t\t}',
    'the deleted/transferred case does more than DeleteGithubLinkByNumber and a log');
expect(wh.split('p.issues.DeleteIssue(').length === 2 && fn(wh, 'ghCreateFromGithub').includes('p.issues.DeleteIssue(ctx, issue.ID)'),
    'github_webhook.go: DeleteIssue is called outside the new-issue rollback');
expect(nl(`${dir}github_sync.go`).split('DeleteIssue(').length === 1, 'github_sync.go: the push deletes a Tracker issue');
done('H13b GitHub delete only unlinks');
