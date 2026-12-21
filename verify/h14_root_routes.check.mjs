// H14: /mcp is on the root router, registered once, outside /api/v1 and route() (Agents calls it with no
// Mattermost session; the plugin-id check in ServeHTTP is its gate). Its handler only forwards to
// p.agentsMCP.ServeHTTP (503 when MCP is off).
import {expect, done, read} from './lib.mjs';

const api = read('workbench/server/api.go').replace(/\r\n/g, '\n');
const m = (/\nfunc newRouter\(p \*Plugin\) \*mux\.Router \{([\s\S]*?)\n\}/).exec(api);
expect(m, 'api.go: newRouter not found');
const body = m ? m[1] : '';
const route = '\trouter.HandleFunc("/mcp", func(w http.ResponseWriter, r *http.Request) {\n\t\tif p.agentsMCP == nil {\n\t\t\twriteError(w, http.StatusServiceUnavailable, "mcp unavailable")\n\t\t\treturn\n\t\t}\n\t\tp.agentsMCP.ServeHTTP(w, r)\n\t})\n';
expect(body.split('"/mcp"').length === 2, 'api.go: /mcp is registered other than once');
expect(body.includes(route), 'api.go: /mcp is not a bare root route that forwards to p.agentsMCP.ServeHTTP');
expect(body.indexOf(route) < body.indexOf('\tapi := router.PathPrefix("/api/v1").Subrouter()'), 'api.go: /mcp is registered after the /api/v1 subrouter');
expect(api.split('agentsMCP.ServeHTTP').length === 2, 'api.go: agentsMCP.ServeHTTP is called more than once');
expect(!(/\bapi\.\w+\("\/mcp/).test(body) && !(/route\([^)]*agentsMCP/).test(body), 'api.go: /mcp is under /api/v1 or wrapped in route()');
done('H14 /mcp is a root-router route outside /api/v1');
