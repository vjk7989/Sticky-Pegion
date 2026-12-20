// H13b: the GitHub token never leaves the server. Every JSON body the GitHub routes write is a map
// with only connected/repo/can_manage/last_error, filled from no token or secret value; every error
// text is a fixed literal; ghClient errors carry only the op name and status; and every log call in
// the GitHub code passes only a fixed message, ids, a number and error text.
import {expect, done, read} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const dir = 'workbench/server/';
const api = nl(`${dir}api_github.go`);
const fn = (src, name) => {
    const m = new RegExp(`\\nfunc (?:\\([a-z] \\*?[A-Za-z]+\\) )?${name}\\([\\s\\S]*?\\n\\}`).exec(src);
    return m ? m[0] : '';
};
const allowed = new Set(['connected', 'repo', 'can_manage', 'last_error']);
const secretish = /[Tt]oken|[Ss]ecret|in\.|row\b|HookID|ConnectedBy|Enc\b/;
const mapKeys = (lit) => [...lit.matchAll(/"([a-z_]+)":\s*([^,}]+)/g)];

// writeJSON calls: each body is the status map `out` or a map literal with the allowed keys.
const writes = [...api.matchAll(/writeJSON\(w, [^,]+, ([^\n]*)\)\n/g)].map((m) => m[1]);
expect(writes.length === 2, `api_github.go: ${writes.length} writeJSON calls, want 2 (status, connect)`);
for (const arg of writes) {
    if (arg === 'out') {
        continue;
    }
    expect(arg.startsWith('map[string]any{') && arg.endsWith('}'), `api_github.go: writeJSON writes something other than a map literal: ${arg}`);
    const keys = mapKeys(arg);
    for (const [, k, v] of keys) {
        expect(allowed.has(k), `api_github.go: response key ${k} is not one of connected/repo/can_manage/last_error`);
        expect(!secretish.test(v), `api_github.go: response key ${k} is filled from ${v.trim()}`);
    }
    expect(keys.length === (arg.match(/:/g) || []).length, `api_github.go: response literal has a non-literal key: ${arg}`);
}
const status = fn(api, 'handleGithubStatus');
const outLit = (/\tout := (map\[string\]any\{[^\n]*\})\n/).exec(status);
expect(outLit, 'handleGithubStatus: out := map[string]any{...} not found');
for (const [, k, v] of outLit ? mapKeys(outLit[1]) : []) {
    expect(allowed.has(k), `handleGithubStatus: response key ${k} is not allowed`);
    expect(!secretish.test(v), `handleGithubStatus: key ${k} is filled from ${v.trim()}`);
}
const sets = [...status.matchAll(/out\[("[^"]*"|[^\]]*)\] = ([^\n]*)/g)];
expect(sets.length === 3, `handleGithubStatus: ${sets.length} out[...] assignments, want 3`);
for (const [, k, v] of sets) {
    expect(allowed.has(k.replace(/"/g, '')), `handleGithubStatus: out[${k}] is not an allowed key`);
    expect(!(/[Tt]oken|[Ss]ecret|Enc\b|HookID|ConnectedBy/).test(v), `handleGithubStatus: out[${k}] is filled from ${v}`);
}
expect(!(/delete\(out|for .* range .*repo|json\.Marshal|writeJSON\(w, [^,]+, repo/).test(status), 'handleGithubStatus: out is built another way');

const files = ['api_github.go', 'github.go', 'github_sync.go', 'github_webhook.go', 'github_crypto.go'];
for (const f of files) {
    const s = nl(dir + f);
    // writeError: the message is one string literal.
    for (const [, msg] of s.matchAll(/writeError\(w, [^,]+, ([^\n]*)\)\n/g)) {
        expect((/^"[^"]*"$/).test(msg), `${f}: writeError message is not a fixed literal: ${msg}`);
    }
    // Log calls: a literal message, then literal keys with ids, a number or error text.
    for (const [call, args] of s.matchAll(/p\.API\.Log(?:Error|Warn|Info|Debug)\(([^\n]*)\)\n/g)) {
        const parts = args.split(/,\s*/);
        expect((/^"[^"]*"$/).test(parts[0]), `${f}: log message is not a literal: ${call.trim()}`);
        for (let i = 1; i < parts.length; i += 2) {
            expect((/^"[a-z_]+"$/).test(parts[i]), `${f}: log key is not a literal: ${call.trim()}`);
            expect((/^(id|projectID|issueID|repo\.ProjectID|ev\.Issue\.Number|[a-zA-Z]*[eE]rr\.Error\(\))$/).test(parts[i + 1] || ''),
                `${f}: log passes ${parts[i + 1]}: ${call.trim()}`);
        }
    }
    const seen = (s.match(/p\.API\.Log(?:Error|Warn|Info|Debug)\([^\n]*\)\n/g) || []).length;
    expect(seen === (s.match(/\.Log(?:Error|Warn|Info|Debug)\(/g) || []).length, `${f}: a log call spans lines or is not p.API.Log*, so it is not read`);
    expect(!(/fmt\.Print|log\.Print|slog\./).test(s), `${f}: prints outside p.API.Log*`);
}
const issues = nl(`${dir}api_issues.go`);
for (const l of issues.split('\n').filter((x) => (/p\.API\.Log/).test(x) && (/github/).test(x))) {
    expect(l.trim() === 'p.API.LogError("github: link removal failed", "issue_id", issue.ID, "err", err.Error())', `api_issues.go: GitHub log passes more: ${l.trim()}`);
}

// ghClient errors: only op and status, never the URL, body, header or token.
const gh = nl(`${dir}github.go`);
const ge = (/\ntype ghError struct \{([\s\S]*?)\n\}/).exec(gh);
expect(ge && ge[1].split('\n').map((l) => l.trim()).filter(Boolean).join('|') === 'op          string|status      int|rateLimited bool',
    'github.go: ghError holds more than op, status and rateLimited');
expect(gh.includes('func (e *ghError) Error() string { return fmt.Sprintf("github %s: status %d", e.op, e.status) }'), 'github.go: ghError.Error prints more than op and status');
const errs = [...gh.matchAll(/fmt\.Errorf\(([^\n]*)\)\n/g)].map((m) => m[1]);
expect(errs.length === 4, `github.go: ${errs.length} fmt.Errorf calls, want 4`);
for (const e of errs) {
    expect((/^"github %s: [a-z ]+", op$/).test(e), `github.go: an error carries more than op: fmt.Errorf(${e})`);
}
expect(!(/errors\.New\(|%w|%v|err\.Error\(\)/).test(fn(gh, 'do')), 'github.go: do wraps or prints an underlying error');
done('H13b GitHub token never returned or logged');
