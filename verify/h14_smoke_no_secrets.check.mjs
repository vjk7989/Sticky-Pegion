// H14: the Agents smoke workflow runs on pull requests, including from forks, so it must use no secret: no
// secrets.* reference, no secrets: block, read-only permissions, and the plugin comes from a public release URL.
import {expect, done, read} from './lib.mjs';

const wf = read('.github/workflows/agents-smoke.yml').replace(/\r\n/g, '\n');
expect(!(/secrets\./).test(wf), 'agents-smoke.yml: references secrets.*');
expect(!(/^\s*secrets:/m).test(wf), 'agents-smoke.yml: has a secrets: block');
expect(!(/GITHUB_TOKEN|\bgh_token\b/i).test(wf), 'agents-smoke.yml: uses a token');
expect(!(/pull_request_target/).test(wf), 'agents-smoke.yml: runs on pull_request_target');
expect((/\npermissions:\n  contents: read\n/).test(wf), 'agents-smoke.yml: permissions are not contents: read');
expect(!(/^\s*(contents|packages|id-token|pull-requests|actions): write/m).test(wf), 'agents-smoke.yml: grants a write permission');
expect(wf.includes('persist-credentials: false'), 'agents-smoke.yml: checkout keeps credentials');
done('H14 the Agents smoke workflow uses no secrets');
