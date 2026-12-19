// H10: one application per candidate per vacancy: a unique (vacancy_id, candidate_id) index,
// and CreateApplication maps the unique violation 23505 to ErrConflict (ADR-125).
import {expect, done, read} from './lib.mjs';

const sql = read('workbench/server/store/migrations/000009_recruiting.up.sql');
expect((/CREATE UNIQUE INDEX \w+ ON wb_applications \(vacancy_id, candidate_id\);/).test(sql), '000009: no unique (vacancy_id, candidate_id) index on wb_applications');
expect(!(/DROP INDEX/i).test(sql), '000009 drops an index');
const src = read('workbench/server/store/applications.go');
const fn = (/func \(s \*Store\) CreateApplication\([\s\S]*?\n\}/).exec(src);
expect(fn, 'applications.go: CreateApplication not found');
expect(fn && (/errors\.As\(err, &pqErr\) && pqErr\.Code == "23505" \{\s*return fmt\.Errorf\("%w[^"]*", ErrConflict\)/).test(fn[0]),
    'CreateApplication does not map a 23505 unique violation to ErrConflict');
done('H10 one application per candidate');
