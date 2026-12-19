// H9: deleting an organization clears wb_leads.customer_id in the same transaction, before commit.
import {expect, done, read} from './lib.mjs';

const src = read('workbench/server/store/contacts.go');
const fn = (/func \(s \*Store\) DeleteContact\([\s\S]*?\n\}/).exec(src);
expect(fn, 'contacts.go: DeleteContact not found');
const body = fn ? fn[0] : '';
const org = body.indexOf('if kind == ContactOrganization {');
const clear = body.indexOf('tx.ExecContext(ctx, `UPDATE wb_leads SET customer_id = \'\', update_at = $2 WHERE customer_id = $1`, id,');
const del = body.indexOf('tx.ExecContext(ctx, `DELETE FROM wb_contacts WHERE id = $1`');
const commit = body.indexOf('return tx.Commit()');
expect(body.includes('tx, err := s.db.BeginTx('), 'DeleteContact does not open a transaction');
expect(org >= 0, 'DeleteContact has no organization branch');
expect(clear > org, 'DeleteContact does not clear wb_leads.customer_id on the transaction inside the organization branch');
expect(clear < 0 || (clear < del && clear < commit), 'DeleteContact clears leads after the delete or the commit');
expect(!(/s\.db\.\w+\([^)]*wb_leads/).test(body), 'DeleteContact touches wb_leads outside the transaction');
done('H9 org delete clears leads');
