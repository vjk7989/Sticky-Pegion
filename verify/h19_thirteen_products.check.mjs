// H19: The app registers exactly thirteen products in a fixed order; Surveys is the last, once and team scoped, and the recorder is not one.
import {expect, done, read} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\/.*$/gm, '');
const count = (s, re) => (s.match(re) || []).length;

const idx = code(nl('webapp/workbench/src/index.tsx'));
const calls = idx.split(/registry\.registerProduct\?\.\(/).slice(1).map((c) => c.split(');')[0]);
const bases = calls.map((c) => (/^\s*'([^']+)', /).exec(c)?.[1]).join(' ');
expect(calls.length === 13 && count(idx, /registerProduct\?\.\(/g) === 13, `index.tsx: ${calls.length} products registered, not 13`);
expect(bases === '/tracker /docs /drive /calendar /planner /inbox /contacts /crm /recruiting /inventory /office /cards /surveys', `index.tsx: the products are ${bases}`);
const last = calls[calls.length - 1] || '';
expect(count(last, /'\/surveys', /g) === 2 && last.includes("'Surveys', ") && last.includes('SurveysMain, '), 'index.tsx: the last product is not Surveys');
expect((/true, \s*\n\s*$/).test(last), 'index.tsx: Surveys is not team scoped');
expect(count(idx, /SurveysMain, /g) === 1, 'index.tsx: SurveysMain is registered more than once');
done('H19 thirteen products');
