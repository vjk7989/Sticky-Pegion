// H11: the category and product listings sort names byte-wise with COLLATE "C", then id (ADR-135).
import {expect, done, read} from './lib.mjs';

const files = {
    'workbench/server/store/product_categories.go': 'FROM wb_product_categories WHERE team_id = $1 ORDER BY',
    'workbench/server/store/products.go': 'FROM wb_products WHERE team_id = $1 ORDER BY',
};
for (const [f, marker] of Object.entries(files)) {
    const lists = read(f).split('\n').filter((l) => l.includes(marker));
    expect(lists.length >= 1, `${f}: no team listing query found`);
    for (const l of lists) {
        expect(l.includes('ORDER BY lower(name) COLLATE "C", id'), `${f}: listing does not sort lower(name) COLLATE "C", id`);
    }
}
done('H11 name COLLATE C');
