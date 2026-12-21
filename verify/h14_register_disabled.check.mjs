// H14: the workbench registers with Agents disabled, so an admin opts in. Enabled is a plain bool with no omitempty
// (omitting it means enabled to Agents) and the payload sets it false.
import {expect, done, read} from './lib.mjs';

const src = read('workbench/server/agents_mcp.go').replace(/\r\n/g, '\n');
expect((/\n\tEnabled +bool +`json:"enabled"`\n/).test(src), 'agents_mcp.go: agentsRegistration.Enabled is not a plain bool with json:"enabled"');
const m = (/\nfunc \(s \*agentsMCP\) payload\(\) agentsRegistration \{\n([\s\S]*?)\n\}\n/).exec(src);
expect(m, 'agents_mcp.go: payload() not found');
const b = m ? m[1] : '';
expect((/\n\t\tEnabled: +false,\n/).test(b), 'agents_mcp.go: payload() does not set Enabled: false');
expect(!(/Enabled: +true/).test(src), 'agents_mcp.go: something sets Enabled: true');
expect(src.split('.payload()').length >= 2, 'agents_mcp.go: payload() is not used to build the register request');
done('H14 the workbench MCP server registers disabled');
