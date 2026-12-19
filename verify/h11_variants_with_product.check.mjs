// H11: variants live and die with their product: DeleteProduct deletes the product's variants on
// the transaction before the product, and PutProduct rejects a variant id that is not a current
// variant of this product before any write (ADR-130, ADR-133).
import {expect, done, read} from './lib.mjs';

const src = read('workbench/server/store/products.go');
const body = (name) => {
    const fn = new RegExp(`func \\(s \\*Store\\) ${name}\\([\\s\\S]*?\\n\\}`).exec(src);
    expect(fn, `products.go: ${name} not found`);
    return fn ? fn[0] : '';
};
const d = body('DeleteProduct');
const lock = d.indexOf('tx.QueryRowContext(ctx, `SELECT 1 FROM wb_products WHERE id = $1 FOR UPDATE`, id)');
const vars = d.indexOf('tx.ExecContext(ctx, `DELETE FROM wb_product_variants WHERE product_id = $1`, id)');
const prod = d.indexOf('tx.ExecContext(ctx, `DELETE FROM wb_products WHERE id = $1`, id)');
const commit = d.indexOf('return tx.Commit()');
expect(lock >= 0, 'DeleteProduct does not lock the product FOR UPDATE');
expect(vars > lock, 'DeleteProduct does not delete the product\'s variants on the transaction');
expect(prod > vars, 'DeleteProduct does not delete the product after its variants');
expect(commit > prod, 'DeleteProduct does not commit after the deletes');

const p = body('PutProduct');
const load = p.indexOf('loadProductVariants(ctx, tx, []*Product{p})');
const cur = p.search(/for _, v := range p\.Variants \{\s*current\[v\.ID\] = true/);
const reject = p.search(/if !current\[v\.ID\] \|\| kept\[v\.ID\] \{\s*return nil, invalid\("variants"/);
const firstWrite = p.search(/tx\.ExecContext\(ctx, `(DELETE FROM|UPDATE|INSERT INTO) wb_product/);
expect(p.includes('`SELECT `+productCols+` FROM wb_products WHERE id = $1 FOR UPDATE`, id)'), 'PutProduct does not load the product by id FOR UPDATE');
expect(load >= 0, 'PutProduct does not load the product\'s current variants on the transaction');
expect(cur > load, 'PutProduct does not build the current-variant set from the loaded product');
expect(reject > cur, 'PutProduct does not reject a variant id that is not a current variant of the product');
expect(firstWrite > reject, 'PutProduct writes before rejecting foreign variant ids');
done('H11 variants with product');
