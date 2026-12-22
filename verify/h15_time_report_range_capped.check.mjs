// H15: the report range is validated before any query: from <= to and at most 366 days.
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

const st = nl('workbench/server/store/time.go');
expect((/maxProjectTimeSpan = 366\n/).test(st), 'store/time.go: maxProjectTimeSpan is not 366');
const l = body(st, 'func (s *Store) ListProjectTime');
const q = l.indexOf('QueryContext');
const a = l.indexOf('parseISODate("from", from)');
const b = l.indexOf('parseISODate("to", to)');
const c = l.indexOf('if e.Before(f) {\n\t\treturn nil, false, invalid(');
const d = l.indexOf('if int(e.Sub(f).Hours()/24) > maxProjectTimeSpan {\n\t\treturn nil, false, invalid(');
expect(a >= 0 && b > a && c > b && d > c && q > d, 'store/time.go: ListProjectTime date checks are missing or after the query');
const h = body(nl('workbench/server/api_time.go'), 'func (p *Plugin) handleProjectTime');
expect(h.includes('if from == "" || to == "" {\n\t\twriteError(w, http.StatusBadRequest'), 'api_time.go: missing from/to is not a 400');
expect(h.indexOf('from == ""') < h.indexOf('ListProjectTime'), 'api_time.go: from/to are not checked before the store call');
done('H15 the report range is at most 366 days');
