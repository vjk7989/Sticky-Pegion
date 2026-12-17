// Shared helpers for the Phase 3b checks. Run from the repo root.
import {readFileSync, readdirSync, statSync} from 'node:fs';
import {join} from 'node:path';

export const read = (p) => readFileSync(p, 'utf8');
export const failures = [];
export const expect = (ok, msg) => {
    if (!ok) {
        failures.push(msg);
    }
};
export function walk(dir, accept, out = []) {
    for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === 'dist' || name === '__build__' || name === '.git') {
            continue;
        }
        const p = join(dir, name);
        if (statSync(p).isDirectory()) {
            walk(p, accept, out);
        } else if (accept(p)) {
            out.push(p);
        }
    }
    return out;
}
export const isTest = (p) => (/\.test\.|__fixtures__|_test\.go$/).test(p.replace(/\\/g, '/'));
export function done(name) {
    if (failures.length) {
        console.error(`FAIL ${name}`);
        failures.forEach((f) => console.error(`  - ${f}`));
        process.exit(1);
    }
    console.log(`PASS ${name}`);
}
