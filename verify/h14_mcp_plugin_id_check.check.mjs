// H14: /mcp answers only the Agents plugin. The core sets Mattermost-Plugin-ID on inter-plugin requests and strips
// a client-sent value, so ServeHTTP must return 403 unless it equals mattermost-ai, before it reads the user header
// or serves anything.
import {expect, done, read} from './lib.mjs';

const src = read('workbench/server/agents_mcp.go').replace(/\r\n/g, '\n');
expect((/\n\tagentsPluginID = "mattermost-ai"\n/).test(src), 'agents_mcp.go: agentsPluginID is not "mattermost-ai"');
const m = (/\nfunc \(s \*agentsMCP\) ServeHTTP\(w http\.ResponseWriter, r \*http\.Request\) \{\n([\s\S]*?)\n\}\n/).exec(src);
expect(m, 'agents_mcp.go: ServeHTTP not found');
const body = m ? m[1] : '';
const guard = '\tif r.Header.Get("Mattermost-Plugin-ID") != agentsPluginID {\n\t\thttp.Error(w, "forbidden", http.StatusForbidden)\n\t\treturn\n\t}\n';
expect(body.startsWith(guard), 'agents_mcp.go: ServeHTTP does not start with the 403 plugin-id guard');
expect(body.split('Mattermost-Plugin-ID').length === 2, 'agents_mcp.go: Mattermost-Plugin-ID is read more than once');
const u = body.indexOf('X-Mattermost-UserID');
expect(u > guard.length, 'agents_mcp.go: the user header is read before the plugin-id guard');
expect(body.indexOf('s.handler.ServeHTTP') > guard.length, 'agents_mcp.go: the MCP handler runs before the guard');
expect(src.split('"X-Mattermost-UserID"').length === 2, 'agents_mcp.go: X-Mattermost-UserID is read in more than one place');
done('H14 /mcp rejects every caller except plugin mattermost-ai');
