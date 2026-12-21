// H14: the AI tools are read-only. ai_tools.go may call only these store reads, and no other store, search or
// issues method. Allowlist, so a new write method is flagged.
import {expect, done, read} from './lib.mjs';

const src = read('workbench/server/ai_tools.go').replace(/\r\n/g, '\n');
const allowed = {
    'p.store': ['GetProject', 'ListStatuses'],
    'r.p.store': ['GetProject', 'ListStatuses'],
    'p.search': ['SearchIssues'],
    'p.issues': ['GetIssueByKey'],
    'p.API': ['GetTeamsForUser', 'LogError', 'GetUser', 'GetConfig'],
};
const calls = [...src.matchAll(/\b((?:r\.)?p\.(?:store|search|issues|API))\.(\w+)\(/g)];
expect(calls.length >= 9, `ai_tools.go: found ${calls.length} data calls, want at least 9`);
for (const [, recv, name] of calls) {
    expect(allowed[recv].includes(name), `ai_tools.go: ${recv}.${name}() is not an allowed read`);
}
expect(!(/\bp\.(store|search|issues)\b(?!\.)/).test(src.replace(/p\.(search|store|issues) (==|!=) nil/g, '')), 'ai_tools.go: store, search or issues is used other than by a method call');
expect(!(/\.(Create|Update|Delete|Insert|Set|Add|Remove|Move|Save|Put|Upsert)\w*\(/).test(src.replace(/addAgentsMCPTool|mcp\.AddTool|append\(/g, '')) , 'ai_tools.go: a write-looking method is called');
done('H14 the AI tools call no store write method');
