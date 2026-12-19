// H8: department and contact listings sort names byte-wise with COLLATE "C".
import {expect, done, read} from './lib.mjs';

for (const [f, table] of [['workbench/server/store/departments.go', 'wb_departments'], ['workbench/server/store/contacts.go', 'wb_contacts']]) {
    const src = read(f);
    const lists = src.split('\n').filter((l) => l.includes(`FROM ${table} WHERE team_id = $1 ORDER BY`));
    expect(lists.length >= 1, `${f}: no team listing query found`);
    for (const l of lists) {
        expect(l.includes('ORDER BY lower(name) COLLATE "C", id'), `${f}: listing does not sort lower(name) COLLATE "C"`);
    }
}
done('H8 name COLLATE C');
