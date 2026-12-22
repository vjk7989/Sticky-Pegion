// H17: numbers 1, 2, 3 with no gap.
import {expect, done, read, walk, isTest} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\/.*$/gm, '');
const gosrc = () => walk('workbench/server', (p) => p.endsWith('.go') && !isTest(p)).map((p) => code(nl(p))).join('\n');

const sql = nl('workbench/server/store/migrations/000015_doc_control.up.sql');
expect(sql.includes('number INTEGER NOT NULL DEFAULT 0,'), 'a new release does not start at 0');
expect((/CREATE UNIQUE INDEX \w+ ON wb_doc_releases \(doc_id, number\) WHERE number > 0;/).test(sql), 'numbers are not unique per doc');
const all = gosrc();
expect((/SET status = 'effective', effective_at = \$3,\s+number = \(SELECT MAX\(number\) \+ 1 FROM wb_doc_releases WHERE doc_id = \$2\) WHERE id = \$1/).test(all), 'the number is not highest plus one at the effective update');
const sets = [...all.matchAll(/UPDATE wb_doc_releases\b[^`"]*/g)].filter((m) => (/\bnumber\s*=/).test(m[0]));
expect(sets.length === 1, 'another statement sets a release number');
expect((/INSERT INTO wb_doc_releases \((?![^)]*\bnumber\b)[^)]*\)/).test(all), 'submit sets a number');
done('H17 numbers without gaps');
