// H10: interviews are out of scope: no wb_interview* table, no /interviews route or client
// call, and no interview type or field in types.ts (ADR-125 scope).
import {expect, done, read, walk} from './lib.mjs';

for (const f of walk('workbench/server/store/migrations', (p) => p.endsWith('.sql'))) {
    expect(!(/\bwb_interview\w*/i).test(read(f)), `${f}: creates an interview table`);
}
expect(!(/\/interviews?\b/i).test(read('workbench/server/api.go')), 'api.go: registers an interview route');
expect(!(/\/interviews?\b/i).test(read('webapp/workbench/src/client.ts')), 'client.ts: calls an interview endpoint');
const ts = read('webapp/workbench/src/types.ts');
expect(!(/export (type|interface) \w*Interview/i).test(ts), 'types.ts: declares an interview type');
expect(!(/^\s*\w*interview\w*\??:/im).test(ts), 'types.ts: has an interview field');
done('H10 no interviews');
