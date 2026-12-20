// H12: the independence checker's egress rule blocks calls.mattermost.com in shipped code (src and
// dist), including the office files, and no allowlist entry lets it through there.
import {spawnSync} from 'node:child_process';
import {expect, done} from './lib.mjs';

const py = `
import json, sys
sys.path.insert(0, 'branding')
import check_independence as ci
paths = ['webapp/workbench/src/calls_presence.ts', 'webapp/workbench/src/components/office_main.tsx',
         'workbench/server/api_rooms.go', '.github/workflows/calls-smoke.yml']
texts = ['fetch("https://calls.mattermost.com/api")', 'const h = "CALLS.MATTERMOST.COM";']
out = {'dist': sorted(ci._DIST_RULES), 'paths': {}, 'allowed': []}
for p in paths:
    rules = ci.rules_for(p)
    out['paths'][p] = [len(ci.scan_text(p, t, rules)) for t in texts]
for e in ci.load_allowlist('branding/independence_allowlist.tsv'):
    if e.rule == 'egress' and any(__import__('fnmatch').fnmatchcase(p, e.glob) for p in paths):
        out['allowed'].append(e.glob)
out['near'] = len(ci.scan_text(paths[0], 'calls.example.com mattermost.com/calls', {'egress'}))
print(json.dumps(out))
`;
const r = spawnSync('python', ['-c', py], {encoding: 'utf8'});
expect(r.status === 0, `python exited ${r.status}: ${(r.stderr || '').trim().split('\n').slice(-3).join(' | ')}`);
let out = null;
try {
    out = JSON.parse((r.stdout || '').trim().split('\n').pop());
} catch {
    expect(false, `unreadable output: ${(r.stdout || '').slice(0, 200)}`);
}
if (out) {
    expect(out.dist.includes('egress'), 'dist scans do not apply the egress rule');
    for (const [p, counts] of Object.entries(out.paths)) {
        counts.forEach((n, i) => expect(n >= 1, `${p}: egress does not flag calls.mattermost.com (sample ${i + 1})`));
    }
    expect(out.allowed.length === 0, `allowlist lets egress through on ${out.allowed.join(', ')}`);
    expect(out.near === 0, 'egress flags hosts that are not calls.mattermost.com (sample is a false positive)');
}
done('H12 calls egress blocked');
