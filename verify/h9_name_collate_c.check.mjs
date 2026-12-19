// H9: the funnel listing sorts names byte-wise with COLLATE "C".
import {expect, done, read} from './lib.mjs';

const f = 'workbench/server/store/funnels.go';
const lists = read(f).split('\n').filter((l) => l.includes('FROM wb_funnels WHERE team_id = $1 ORDER BY'));
expect(lists.length >= 1, `${f}: no team listing query found`);
for (const l of lists) {
    expect(l.includes('ORDER BY lower(name) COLLATE "C", id'), `${f}: listing does not sort lower(name) COLLATE "C"`);
}
done('H9 name COLLATE C');
