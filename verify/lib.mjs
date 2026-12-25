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

// Helpers for the H20 checks. SV is the plugin server, W the plugin web app.
export const SV = 'workbench/server';
export const W = 'webapp/workbench/src';
export const nl = (p) => read(p).replace(/\r\n/g, '\n');
export const code = (s) => s.replace(/\/\/.*$/gm, '');
// goFn: the body of one Go function, without comments; a missing one is a failure.
export function goFn(file, name) {
    const m = new RegExp(`\\nfunc (?:\\([a-z] \\*?\\w+\\) )?${name}\\([\\s\\S]*?\\n\\}\\n`).exec(code(nl(`${SV}/${file}`)) + '\n');
    expect(m, `${file}: ${name} is not found`);
    return m ? m[0] : '';
}
// goFiles: [path under workbench/server, source without comments] of every non-test Go file.
export const goFiles = () => walk(SV, (p) => p.endsWith('.go') && !isTest(p)).
    map((p) => [p.replace(/\\/g, '/').slice(SV.length + 1), code(nl(p))]);
// order: every part is present and each comes after the one before it.
export const order = (s, ...parts) => {
    let at = -1;
    return parts.every((p) => {
        at = s.indexOf(p, at + 1);
        return at >= 0;
    });
};
export const count = (s, re) => (s.match(re) || []).length;
// uses: the files where re matches, once per match, e.g. "api_a.go,store/b.go,store/b.go".
export const uses = (files, re) => files.flatMap(([f, s]) => Array(count(s, re)).fill(f)).sort().join(',');
export const FORBID = 'writeError(w, http.StatusForbidden, "forbidden")\n\t\treturn\n';
