// H16: case steps are at most 4000 characters, in the store on create and change and in a column check.
import {expect, done, read} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const body = (src, head) => {
    const i = src.indexOf(head);
    if (i < 0) {
        return '';
    }
    const j = src.indexOf('\n}\n', i);
    return src.slice(i, j < 0 ? src.length : j);
};
const code = (s) => s.replace(/\/\/.*$/gm, '');

const sc = nl('workbench/server/store/qa_cases.go');
expect((/maxTestCaseSteps = 4000\n/).test(sc), 'qa_cases.go: maxTestCaseSteps is not 4000');
expect(body(sc, 'func (s *Store) CreateTestCase(').includes('steps, err := contactText("steps", c.Steps, 0, maxTestCaseSteps)\n\tif err != nil {\n\t\treturn err'), 'CreateTestCase: steps not bounded');
expect(body(sc, 'func (s *Store) PatchTestCase(').includes('steps, err := contactText("steps", *p.Steps, 0, maxTestCaseSteps)\n\t\tif err != nil {\n\t\t\treturn nil, err'), 'PatchTestCase: steps not bounded');
expect(nl('workbench/server/store/migrations/000014_qa.up.sql').includes("steps TEXT NOT NULL DEFAULT '' CHECK (char_length(steps) <= 4000)"), 'migration: no 4000 CHECK on steps');
done('H16 case steps are capped at 4000');
