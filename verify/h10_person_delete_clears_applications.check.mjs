// H10: deleting a person deletes its wb_applications rows in the same transaction, before the
// contact delete and the commit; the organization branch is unchanged (ADR-123).
import {expect, done, read} from './lib.mjs';

const src = read('workbench/server/store/contacts.go');
const fn = (/func \(s \*Store\) DeleteContact\([\s\S]*?\n\}/).exec(src);
expect(fn, 'contacts.go: DeleteContact not found');
const body = fn ? fn[0] : '';
const org = body.indexOf('if kind == ContactOrganization {');
const other = body.indexOf('} else {', org);
const apps = body.indexOf('tx.ExecContext(ctx, `DELETE FROM wb_applications WHERE candidate_id = $1`, id)');
const del = body.indexOf('tx.ExecContext(ctx, `DELETE FROM wb_contacts WHERE id = $1`');
const commit = body.indexOf('return tx.Commit()');
expect(body.includes('tx, err := s.db.BeginTx('), 'DeleteContact does not open a transaction');
expect(org >= 0 && other > org, 'DeleteContact has no non-organization branch');
expect(apps > other, 'DeleteContact does not delete the person\'s applications on the transaction in the non-organization branch');
expect(apps < 0 || (apps < del && apps < commit), 'DeleteContact deletes applications after the contact delete or the commit');
expect(!(/s\.db\.\w+\([^)]*wb_applications/).test(body), 'DeleteContact touches wb_applications outside the transaction');
const orgBranch = org >= 0 && other > org ? body.slice(org, other) : '';
expect(!orgBranch.includes('wb_applications'), 'DeleteContact touches wb_applications in the organization branch');
expect(orgBranch.includes('`UPDATE wb_contacts SET organization_id = \'\', update_at = $2 WHERE organization_id = $1`'), 'the organization branch no longer clears its people');
expect(orgBranch.includes('`UPDATE wb_leads SET customer_id = \'\', update_at = $2 WHERE customer_id = $1`'), 'the organization branch no longer clears its leads');
done('H10 person delete clears applications');
