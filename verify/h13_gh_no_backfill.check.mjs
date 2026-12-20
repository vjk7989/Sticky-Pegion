// H13b: connecting a project backfills nothing. ghClient has exactly getRepo, createHook, deleteHook,
// createIssue and updateIssue over one do(); its only GET reads the repo itself, so no call lists
// issues. handleGithubConnect calls only getRepo, createHook and deleteHook (undo), and makes no issue
// call, push or link. No GitHub file reads Tracker issue lists.
import {expect, done, read} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const fn = (src, name) => {
    const m = new RegExp(`\\nfunc (?:\\([a-z] \\*?[A-Za-z]+\\) )?${name}\\([\\s\\S]*?\\n\\}`).exec(src);
    return m ? m[0] : '';
};
const dir = 'workbench/server/';
const gh = nl(`${dir}github.go`);
const methods = [...gh.matchAll(/\nfunc \(c \*ghClient\) (\w+)\(/g)].map((x) => x[1]);
expect(methods.join(',') === 'do,getRepo,createHook,deleteHook,createIssue,updateIssue',
    `github.go: ghClient methods are ${methods.join(',')}, want do,getRepo,createHook,deleteHook,createIssue,updateIssue`);
const calls = [...gh.matchAll(/c\.do\(ctx, "(\w+)", http\.Method(\w+), (.+?), (?:nil|in), /g)].map((x) => `${x[1]} ${x[2]} ${x[3]}`);
expect(calls.join('|') === [
    'getRepo Get repoPath(owner, repo)',
    'createHook Post repoPath(owner, repo)+"/hooks"',
    'deleteHook Delete repoPath(owner, repo)+"/hooks/"+strconv.FormatInt(id, 10)',
    'createIssue Post repoPath(owner, repo)+"/issues"',
    'updateIssue Patch repoPath(owner, repo)+"/issues/"+strconv.FormatInt(number, 10)',
].join('|'), `github.go: the GitHub calls are ${calls.join(' | ')}`);
expect(gh.split('c.do(').length === 6 && gh.split('.do(').length === 6, 'github.go: a GitHub request is sent outside the five client methods');
expect(gh.split('http.NewRequestWithContext(').length === 2 && !(/hc\.(Get|Post|Head)\(|http\.(Get|Post|Head)\(/).test(gh), 'github.go: a request is built outside do');
expect(!(/per_page|[?&]state=|\/search\/|graphql|Link"\)|rel="next"/i).test(gh), 'github.go: a list or search query is built');
// Same for every other GitHub file: no request built by hand.
for (const f of ['api_github.go', 'github_sync.go', 'github_webhook.go']) {
    const s = nl(dir + f);
    expect(!(/http\.(NewRequest|Get|Post|DefaultClient)|\.do\(|\/issues|per_page|ListIssues\(|ListProjectIssues|SearchIssues/).test(s), `${f}: builds a GitHub request or lists issues`);
}
const conn = fn(nl(`${dir}api_github.go`), 'handleGithubConnect');
const used = [...conn.matchAll(/\bc\.(\w+)\(/g)].map((x) => x[1]);
expect(used.join(',') === 'getRepo,createHook,deleteHook', `connect calls the client ${used.join(',')}, want getRepo,createHook,deleteHook`);
expect(!(/ghPush|createIssue|updateIssue|CreateGithubLink|SetGithubLinkUpdatedAt|p\.issues\.|p\.store\.|\bgo /).test(conn), 'connect pushes, links or reads issues');
done('H13b GitHub connect backfills nothing');
