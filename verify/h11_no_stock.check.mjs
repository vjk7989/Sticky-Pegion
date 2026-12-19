// H11: inventory is a catalog only: no stock, warehouse or movement table and no quantity or price
// column in 000010, no /stock or /warehouses route, and no stock or price field in the inventory
// types in types.ts (ADR-135).
import {expect, done, read} from './lib.mjs';

const sql = read('workbench/server/store/migrations/000010_inventory.up.sql');
expect(!(/\bwb_(stock|warehouse)\w*/i).test(sql), '000010: creates a stock or warehouse table');
expect(!(/CREATE TABLE \w*movement\w*/i).test(sql), '000010: creates a movement table');
expect(!(/\b\w*(quantity|qty|price)\w*\b/i).test(sql), '000010: has a quantity or price column');
expect(!(/\/(stock|warehouses?)\b/i).test(read('workbench/server/api.go')), 'api.go: registers a /stock or /warehouses route');
const ts = read('webapp/workbench/src/types.ts');
expect(!(/export (type|interface) \w*(Stock|Warehouse)/).test(ts), 'types.ts: declares a stock or warehouse type');
const names = ['ProductCategory', 'ProductVariant', 'Product', 'ProductInput'];
for (const name of names) {
    const m = new RegExp(`export type ${name} = \\{([\\s\\S]*?)\\n\\};`).exec(ts);
    expect(m, `types.ts: ${name} not found`);
    expect(m && !(/\b\w*(stock|quantity|qty|price)\w*\??:/i).test(m[1]), `types.ts: ${name} has a stock, quantity or price field`);
}
done('H11 no stock');
