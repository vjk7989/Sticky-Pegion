// H11: a product's category must be a category of the product's team: lockProductCategory
// matches id and team_id under FOR SHARE, and CreateProduct and PutProduct call it on the
// transaction before writing the product (ADR-130).
import {expect, done, read} from './lib.mjs';

const src = read('workbench/server/store/products.go');
const lock = (/func lockProductCategory\([\s\S]*?\n\}/).exec(src);
expect(lock, 'products.go: lockProductCategory not found');
expect(lock && lock[0].includes('`SELECT 1 FROM wb_product_categories WHERE id = $1 AND team_id = $2 FOR SHARE`, categoryID, teamID)'),
    'lockProductCategory does not match the category by id and team_id under FOR SHARE');
expect(lock && (/if notFoundIf\(err\) == ErrNotFound \{\s*return invalid\("category_id"/).test(lock[0]),
    'lockProductCategory does not reject a category outside the team');
const calls = {
    CreateProduct: ['lockProductCategory(ctx, tx, p.TeamID, p.CategoryID)', /INSERT INTO wb_products /],
    PutProduct: ['lockProductCategory(ctx, tx, p.TeamID, in.CategoryID)', /UPDATE wb_products SET/],
};
for (const [name, [call, write]] of Object.entries(calls)) {
    const fn = new RegExp(`func \\(s \\*Store\\) ${name}\\([\\s\\S]*?\\n\\}`).exec(src);
    const body = fn ? fn[0] : '';
    const c = body.indexOf(`if err = ${call}; err != nil {`);
    const w = body.search(write);
    expect(c >= 0, `products.go: ${name} does not call ${call}`);
    expect(w >= 0 && c < w, `products.go: ${name} writes the product before checking its category`);
}
done('H11 category in team');
