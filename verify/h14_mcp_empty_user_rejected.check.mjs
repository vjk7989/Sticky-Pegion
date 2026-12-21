// H14: a blank X-Mattermost-UserID gives a tool error and no store call. mcpUserID trims the id and errors on
// empty; each tool function calls it first and returns its error before any store, search, issues or API use.
import {expect, done, read} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const mcp = nl('workbench/server/agents_mcp.go');
const u = (/\nfunc mcpUserID\(ctx context\.Context\) \(string, error\) \{\n([\s\S]*?)\n\}\n/).exec(mcp);
expect(u, 'agents_mcp.go: mcpUserID not found');
const ub = u ? u[1] : '';
expect(ub.includes('strings.TrimSpace(id)'), 'agents_mcp.go: mcpUserID does not trim the id');
expect((/if id == "" \{\n\t\treturn "", errors\.New\(/).test(ub), 'agents_mcp.go: mcpUserID does not return an error for an empty id');
expect(mcp.includes('context.WithValue(r.Context(), agentsMCPUserKey{}, r.Header.Get("X-Mattermost-UserID"))'),
    'agents_mcp.go: the user id is not taken from the X-Mattermost-UserID header');
const ai = nl('workbench/server/ai_tools.go');
for (const [fn, zero] of [['aiSearchIssues', 'searchIssuesOut{}'], ['aiGetIssue', 'aiIssue{}']]) {
    const m = new RegExp(`\\nfunc \\(p \\*Plugin\\) ${fn}\\(ctx context\\.Context, \\w+ string\\) \\(\\w+, error\\) \\{\\n([\\s\\S]*?)\\n\\}\\n`).exec(ai);
    expect(m, `ai_tools.go: ${fn} not found`);
    const b = m ? m[1] : '';
    const first = `\tuserID, err := mcpUserID(ctx)\n\tif err != nil {\n\t\treturn ${zero}, err\n\t}\n`;
    expect(b.startsWith(first), `ai_tools.go: ${fn} does not start with mcpUserID and return its error`);
    const touch = b.search(/p\.(store|search|issues|API|aiMemberTeams)/);
    expect(touch > first.length, `ai_tools.go: ${fn} touches data before the user check`);
}
done('H14 a blank MCP user is rejected before any data call');
