// H14: the Agents fork is a sibling repo (G:/saas-run/agents), which this repo cannot check. What this repo
// can check is that the workbench docs and the smoke workflow reference only our fork vjk7989/Sticky-Pegion-Agents,
// never the upstream plugin release or a Source Available build.
import {expect, done, read} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const wf = nl('.github/workflows/agents-smoke.yml');
const readme = nl('workbench/README.md');
const url = (/^  AGENTS_URL: (\S+)$/m).exec(wf);
expect(url, 'agents-smoke.yml: AGENTS_URL is not set');
expect(url && (/^https:\/\/github\.com\/vjk7989\/Sticky-Pegion-Agents\/releases\/download\/[^/]+\/[^/]+\.tar\.gz$/).test(url[1]),
    `agents-smoke.yml: AGENTS_URL is not a release of vjk7989/Sticky-Pegion-Agents: ${url ? url[1] : ''}`);
expect(wf.split('AGENTS_URL').length === 3, 'agents-smoke.yml: AGENTS_URL must be defined once and used once');
expect(!(/mattermost\/mattermost-plugin-agents|mattermost-plugin-agents\/releases/).test(wf), 'agents-smoke.yml: references the upstream Agents plugin');
expect(!(/source[ -]available/i).test(wf + readme), 'workflow or workbench README mentions a Source Available build');
expect(readme.includes('`vjk7989/Sticky-Pegion-Agents`'), 'workbench/README.md: the fork vjk7989/Sticky-Pegion-Agents is not named');
expect(!(/github\.com\/mattermost\/mattermost-plugin-agents/).test(readme), 'workbench/README.md: links to the upstream Agents plugin');
done('H14 Agents fork is the only source named in workbench docs and the smoke workflow');
