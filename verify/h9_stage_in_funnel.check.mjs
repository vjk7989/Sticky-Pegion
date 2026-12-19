// H9: a lead's stage must belong to the lead's funnel, and a lead's funnel never changes.
import {expect, done, read} from './lib.mjs';

const src = read('workbench/server/store/leads.go');
expect(src.includes('`SELECT 1 FROM wb_funnel_stages WHERE id = $1 AND funnel_id = $2 FOR SHARE`, l.StageID, l.FunnelID)'),
    'leads.go: the stage lookup does not filter by the lead\'s funnel_id');
const patch = (/type LeadPatch struct \{([^}]*)\}/).exec(src);
expect(patch, 'leads.go: LeadPatch not found');
expect(patch && !(/\bFunnelID\b/).test(patch[1]), 'leads.go: LeadPatch has a FunnelID field; the funnel must be immutable');
const upd = src.split('\n').filter((l) => l.includes('UPDATE wb_leads SET'));
expect(upd.length >= 1, 'leads.go: no lead UPDATE found');
for (const l of upd) {
    expect(!l.includes('funnel_id'), 'leads.go: a lead UPDATE writes funnel_id');
}
done('H9 stage in funnel');
