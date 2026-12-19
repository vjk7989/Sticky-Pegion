// H10: candidates are person contacts: no wb_candidates table, no candidate endpoint, and the
// candidates tab reads persons from the contacts store (ADR-123).
import {expect, done, read, walk} from './lib.mjs';

for (const f of walk('workbench/server/store/migrations', (p) => p.endsWith('.sql'))) {
    expect(!(/\bwb_candidates?\b/i).test(read(f)), `${f}: creates a candidates table`);
}
expect(!(/\/candidates?\b/).test(read('webapp/workbench/src/client.ts')), 'client.ts: calls a candidate endpoint');
expect(!(/\/candidates?\b/).test(read('workbench/server/api.go')), 'api.go: registers a candidate route');
const tab = read('webapp/workbench/src/components/candidates_tab.tsx');
expect((/import \{[^}]*\buseContacts\b[^}]*\} from '\.\.\/contacts_store';/).test(tab), 'candidates_tab.tsx: does not import useContacts from the contacts store');
expect((/const \{contacts\} = useContacts\(\);/).test(tab), 'candidates_tab.tsx: does not read contacts from useContacts');
expect(tab.includes("contacts.filter((c) => c.kind === 'person')"), 'candidates_tab.tsx: candidates are not the person contacts');
done('H10 candidates reuse contacts');
