// H10: the vacancy listing sorts titles byte-wise with COLLATE "C" (ADR-129).
import {expect, done, read} from './lib.mjs';

const f = 'workbench/server/store/vacancies.go';
const lists = read(f).split('\n').filter((l) => l.includes('FROM wb_vacancies WHERE team_id = $1 ORDER BY'));
expect(lists.length >= 1, `${f}: no team listing query found`);
for (const l of lists) {
    expect(l.includes('ORDER BY lower(title) COLLATE "C", id'), `${f}: listing does not sort lower(title) COLLATE "C", id`);
}
done('H10 name COLLATE C');
