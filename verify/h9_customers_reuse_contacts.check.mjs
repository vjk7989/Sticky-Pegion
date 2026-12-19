// H9: customers are organization contacts: no wb_customers table, no customer endpoint,
// and the customers tab reads organizations from the contacts store.
import {expect, done, read, walk} from './lib.mjs';

for (const f of walk('workbench/server/store/migrations', (p) => p.endsWith('.sql'))) {
    expect(!(/\bwb_customers?\b/i).test(read(f)), `${f}: creates a customers table`);
}
expect(!(/\/customers?\b/).test(read('webapp/workbench/src/client.ts')), 'client.ts: calls a customer endpoint');
expect(!(/\/customers?\b/).test(read('workbench/server/api.go')), 'api.go: registers a customer route');
const tab = read('webapp/workbench/src/components/customers_tab.tsx');
expect((/import \{[^}]*\buseContacts\b[^}]*\} from '\.\.\/contacts_store';/).test(tab), 'customers_tab.tsx: does not import useContacts from the contacts store');
expect((/const \{contacts\} = useContacts\(\);/).test(tab), 'customers_tab.tsx: does not read contacts from useContacts');
expect(tab.includes("contacts.filter((c) => c.kind === 'organization')"), 'customers_tab.tsx: customers are not the organization contacts');
done('H9 customers reuse contacts');
