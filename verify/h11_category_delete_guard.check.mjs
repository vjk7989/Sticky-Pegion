// H11: deleting a category locks it FOR UPDATE on the transaction and returns ErrConflict,
// before the delete, when a product still references it (ADR-133).
import {expect, done, read} from './lib.mjs';

const src = read('workbench/server/store/product_categories.go');
const fn = (/func \(s \*Store\) DeleteCategory\([\s\S]*?\n\}/).exec(src);
expect(fn, 'product_categories.go: DeleteCategory not found');
const body = fn ? fn[0] : '';
const lock = body.indexOf('tx.QueryRowContext(ctx, `SELECT team_id FROM wb_product_categories WHERE id = $1 FOR UPDATE`, id)');
const ref = body.indexOf('tx.QueryRowContext(ctx, `SELECT 1 FROM wb_products WHERE category_id = $1 LIMIT 1`, id)');
const conflict = body.search(/if err == nil \{\s*return fmt\.Errorf\("%w[^"]*", ErrConflict\)/);
const del = body.indexOf('tx.ExecContext(ctx, `DELETE FROM wb_product_categories WHERE id = $1`, id)');
const commit = body.indexOf('return tx.Commit()');
expect(lock >= 0, 'DeleteCategory does not lock the category FOR UPDATE on the transaction');
expect(ref > lock, 'DeleteCategory does not look up a product of the category after the lock');
expect(conflict > ref, 'DeleteCategory does not return ErrConflict when a product references the category');
expect(del > conflict, 'DeleteCategory deletes before the product check');
expect(commit > del, 'DeleteCategory does not commit after the delete');
done('H11 category delete guard');
