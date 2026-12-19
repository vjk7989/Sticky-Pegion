// H11: a SKU is optional and unique per team ignoring case: a partial unique (team_id, lower(sku))
// index WHERE sku <> '', variant writes map 23505 to ErrConflict, and PutProduct clears the
// product's SKUs before writing the new ones (ADR-131).
import {expect, done, read} from './lib.mjs';

const sql = read('workbench/server/store/migrations/000010_inventory.up.sql');
expect((/CREATE UNIQUE INDEX \w+ ON wb_product_variants \(team_id, lower\(sku\)\) WHERE sku <> '';/).test(sql),
    '000010: no partial unique (team_id, lower(sku)) WHERE sku <> \'\' index on wb_product_variants');
expect(!(/DROP INDEX/i).test(sql), '000010 drops an index');
const src = read('workbench/server/store/products.go');
const sc = (/func skuConflict\([\s\S]*?\n\}/).exec(src);
expect(sc && (/errors\.As\(err, &pqErr\) && pqErr\.Code == "23505" \{\s*return fmt\.Errorf\("%w[^"]*", ErrConflict\)/).test(sc[0]),
    'skuConflict does not map a 23505 unique violation to ErrConflict');
const body = (name) => {
    const fn = new RegExp(`func \\(s \\*Store\\) ${name}\\([\\s\\S]*?\\n\\}`).exec(src);
    expect(fn, `products.go: ${name} not found`);
    return fn ? fn[0] : '';
};
const c = body('CreateProduct');
expect((/INSERT INTO wb_product_variants [\s\S]*?\{\s*return skuConflict\(err\)/).test(c), 'CreateProduct does not map a variant insert error through skuConflict');
const p = body('PutProduct');
const clear = p.indexOf('tx.ExecContext(ctx, `UPDATE wb_product_variants SET sku = \'\' WHERE product_id = $1`, id)');
const write = p.search(/INSERT INTO wb_product_variants|UPDATE wb_product_variants SET name=/);
expect(clear >= 0, 'PutProduct does not clear the product\'s SKUs');
expect(write > clear, 'PutProduct writes variants before clearing the product\'s SKUs');
expect((/if err != nil \{\s*return nil, skuConflict\(err\)/).test(p.slice(Math.max(write, 0))), 'PutProduct does not map a variant write error through skuConflict');
done('H11 sku unique');
