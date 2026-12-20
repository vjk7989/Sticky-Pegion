// H13b: the GitHub API base is one seam. githubAPI = "https://api.github.com" is the only production
// mention of that host; newGHClient falls back to it only for an empty base and do() sends to
// c.base+path; every client is built with newGHClient(p.githubBase, ...); production never sets
// Plugin.githubBase (tests point it at an httptest server). No test reaches api.github.com: a test
// line may name that host only to assert the default (githubAPI on the same line).
import {expect, done, read, walk, isTest} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const fn = (src, name) => {
    const m = new RegExp(`\\nfunc (?:\\([a-z] \\*?[A-Za-z]+\\) )?${name}\\([\\s\\S]*?\\n\\}`).exec(src);
    return m ? m[0] : '';
};
const dir = 'workbench/server';
const gh = nl(`${dir}/github.go`);
expect(gh.includes('\nconst githubAPI = "https://api.github.com"\n'), 'github.go: githubAPI is not the https://api.github.com constant');
expect(fn(gh, 'newGHClient') === '\nfunc newGHClient(base, token string) *ghClient {\n\tif base == "" {\n\t\tbase = githubAPI\n\t}\n\treturn &ghClient{base: base, token: token, hc: &http.Client{Timeout: 10 * time.Second}}\n}',
    'github.go: newGHClient does not keep the given base, falling back to githubAPI only when empty');
const d = fn(gh, 'do');
expect(d.includes('http.NewRequestWithContext(ctx, method, c.base+path, rd)'), 'github.go: do does not send to c.base+path');
expect(!(/githubAPI|api\.github\.com/).test(d), 'github.go: do names the default host');
expect(gh.split('githubAPI').length === 3, 'github.go: githubAPI is used outside the constant and the empty-base fallback');

const plug = nl(`${dir}/plugin.go`);
expect((/\n\tgithubBase string\b/).test(plug), 'plugin.go: Plugin has no githubBase string field');
let clients = 0;
for (const f of walk(dir, (p) => p.endsWith('.go'))) {
    const s = nl(f);
    const name = f.replace(/\\/g, '/');
    if (isTest(f)) {
        for (const l of s.split('\n').filter((x) => x.includes('api.github.com'))) {
            expect(l.includes('githubAPI'), `${name}: a test names api.github.com other than to assert the default: ${l.trim()}`);
        }
        continue;
    }
    const hosts = (s.match(/api\.github\.com/g) || []).length;
    expect(hosts === (name.endsWith('server/github.go') ? 1 : 0), `${name}: names api.github.com outside the githubAPI constant`);
    expect(!(/githubBase\s*(=[^=]|:)/).test(s.replace(/\n\tgithubBase string[^\n]*/, '')), `${name}: production sets githubBase`);
    for (const c of s.match(/newGHClient\(([^,]*),/g) || []) {
        if (c.startsWith('newGHClient(base,')) {
            continue;
        }
        clients++;
        expect(c === 'newGHClient(p.githubBase,', `${name}: a client is built with another base: ${c}`);
    }
    expect(!(/&ghClient\{/).test(s) || name.endsWith('server/github.go'), `${name}: builds a ghClient without newGHClient`);
}
expect(clients === 3, `newGHClient is called ${clients} times in production, want 3 (connect, disconnect, push)`);
expect(gh.split('&ghClient{').length === 2, 'github.go: a ghClient is built outside newGHClient');
done('H13b GitHub API base is overridable');
