// H14: both tools read only the caller's teams. Teams come from aiMemberTeams(userID), which keeps those that pass
// requireTeamMember; search and get run per such team; a key in no such team is "issue not found", the same text
// as a missing key, so existence does not leak.
import {expect, done, read} from './lib.mjs';

const src = read('workbench/server/ai_tools.go').replace(/\r\n/g, '\n');
const fn = (name) => {
    const m = new RegExp(`\\nfunc \\(p \\*Plugin\\) ${name}\\([\\s\\S]*?\\n\\}\\n`).exec(src);
    expect(m, `ai_tools.go: ${name} not found`);
    return m ? m[0] : '';
};
const mt = fn('aiMemberTeams');
expect(mt.includes('p.API.GetTeamsForUser(userID)'), 'ai_tools.go: aiMemberTeams does not list the caller\'s teams');
expect(mt.includes('p.requireTeamMember(userID, t.Id) == nil'), 'ai_tools.go: aiMemberTeams does not check team membership');
const s = fn('aiSearchIssues');
expect(s.includes('teams, err := p.aiMemberTeams(userID)'), 'ai_tools.go: search does not take the caller\'s teams');
expect(s.includes('for _, t := range teams {'), 'ai_tools.go: search does not loop over the caller\'s teams');
expect(s.includes('p.search.SearchIssues(ctx, t.id, query,'), 'ai_tools.go: search is not scoped to the team id');
const g = fn('aiGetIssue');
expect(g.includes('teams, err := p.aiMemberTeams(userID)'), 'ai_tools.go: get does not take the caller\'s teams');
expect(g.includes('for _, t := range teams {'), 'ai_tools.go: get does not loop over the caller\'s teams');
expect(g.includes('p.issues.GetIssueByKey(ctx, t.id, key)'), 'ai_tools.go: get is not scoped to the team id');
expect(g.includes('if errors.Is(err, store.ErrNotFound) || (err == nil && i == nil) {\n\t\t\tcontinue\n\t\t}'), 'ai_tools.go: a key not in a team does not continue to the next team');
expect(g.trimEnd().endsWith('return aiIssue{}, errAIIssueNotFound\n}'.trimEnd()), 'ai_tools.go: get does not end with errAIIssueNotFound');
expect(src.includes('var errAIIssueNotFound = errors.New("issue not found")'), 'ai_tools.go: errAIIssueNotFound is not "issue not found"');
expect(src.split('errAIIssueNotFound').length === 3, 'ai_tools.go: errAIIssueNotFound is used other than as the get fallthrough');
expect(src.split('.GetIssueByKey(').length === 2 && src.split('.SearchIssues(').length === 2, 'ai_tools.go: issues are read through another call');
done('H14 the AI tools are scoped to the caller\'s teams and a foreign key reads as not found');
