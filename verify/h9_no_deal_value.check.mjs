// H9: leads carry no deal value: no amount/value/currency column or field (ADR-118).
import {expect, done, read} from './lib.mjs';

const bad = /amount|value|currency|price|revenue/i;
const sql = read('workbench/server/store/migrations/000008_crm.up.sql');
const t = (/CREATE TABLE wb_leads \(([^;]*)\);/).exec(sql);
expect(t, 'wb_leads table not found');
const cols = t ? t[1].split(/,(?![^(]*\))/).map((c) => c.trim().split(/\s+/)[0]) : [];
expect(cols.includes('stage_id'), 'wb_leads columns not parsed');
for (const c of cols) {
    expect(!bad.test(c), `wb_leads has deal-value column ${c}`);
}
expect(!(/ALTER TABLE wb_leads/i).test(sql), '000008 alters wb_leads');

const go = read('workbench/server/store/leads.go');
for (const name of ['Lead', 'LeadPatch']) {
    const m = new RegExp(`type ${name} struct \\{([^}]*)\\}`).exec(go);
    expect(m, `leads.go: ${name} struct not found`);
    for (const line of m ? m[1].split('\n') : []) {
        const field = line.trim().split(/\s+/)[0];
        expect(!field || !bad.test(field), `leads.go: ${name} has deal-value field ${field}`);
    }
}
const ts = read('webapp/workbench/src/types.ts');
for (const name of ['Lead', 'LeadInput']) {
    const m = new RegExp(`export type ${name} = \\{([^}]*)\\}`).exec(ts);
    expect(m, `types.ts: ${name} type not found`);
    for (const line of m ? m[1].split('\n') : []) {
        const field = line.trim().split(/[?:\s]/)[0];
        expect(!field || !bad.test(field), `types.ts: ${name} has deal-value field ${field}`);
    }
}
done('H9 no deal value');
