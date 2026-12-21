// H14: tool output is bounded: at most 20 issues per search, description cut to 4,000 runes (not bytes), and the
// tool text and schema tell the model the same numbers.
import {expect, done, read} from './lib.mjs';

const src = read('workbench/server/ai_tools.go').replace(/\r\n/g, '\n');
expect((/\n\taiSearchLimit +\= 20\n/).test(src), 'ai_tools.go: aiSearchLimit is not 20');
expect((/\n\taiDescriptionRune +\= 4000\n/).test(src), 'ai_tools.go: aiDescriptionRune is not 4000');
expect(src.includes('if len(out.Issues) >= aiSearchLimit {\n\t\t\tbreak\n\t\t}\n\t\tfound, err := p.search.SearchIssues(ctx, t.id, query, 0, aiSearchLimit-len(out.Issues))'),
    'ai_tools.go: the team loop does not stop at the limit or asks the store for more than what is left');
expect(src.includes('\t\t\tif len(out.Issues) >= aiSearchLimit {\n\t\t\t\tbreak\n\t\t\t}\n\t\t\tai, err := r.issue'), 'ai_tools.go: the issue loop does not stop at the limit');
expect(src.includes('if d := []rune(i.Description); len(d) > aiDescriptionRune {\n\t\t\tai.Description = string(d[:aiDescriptionRune])'),
    'ai_tools.go: the description is not cut to aiDescriptionRune runes');
expect(src.split('aiSearchLimit').length === 5, `ai_tools.go: aiSearchLimit is used ${src.split('aiSearchLimit').length - 1} times, want 4`);
expect(src.includes('Returns up to 20 issues.'), 'ai_tools.go: the search tool text does not say 20');
expect(src.includes('matching issues, at most 20'), 'ai_tools.go: the search schema does not say 20');
expect(src.includes('issue description, cut to 4000 characters'), 'ai_tools.go: the description schema does not say 4000');
done('H14 AI tool results are capped at 20 issues and 4,000 characters of description');
