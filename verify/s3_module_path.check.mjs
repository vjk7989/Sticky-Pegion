// S3: the Go module is github.com/stickypigeon/sticky-pigeon/server and the old server/v8 path is gone from build-relevant code.
import {existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {read, expect, walk, done} from './lib.mjs';

const NEW = 'github.com/stickypigeon/sticky-pigeon/server';
const OLD = 'github.com/mattermost/mattermost/server/v8';
const norm = (p) => p.replace(/\\/g, '/');

expect(read('server/go.mod').split('\n')[0].trim() === `module ${NEW}`, `server/go.mod line 1 is not "module ${NEW}"`);

const skipped = (p) => (/^server\/(public|bin|data)\//).test(norm(p));
// Read only tracked files: a gitignored local file (go.work.sum) is not committed code. The mutation copy holds tracked files only and has no .git of its own, so there the list is empty and every file counts.
let tracked = new Set();
try {
    const top = execFileSync('git', ['rev-parse', '--show-toplevel'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim();
    if (resolve(top) !== resolve(process.cwd())) {
        throw new Error('not the repo root');
    }
    tracked = new Set(execFileSync('git', ['ls-files'], {encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore']}).split('\n').map(norm));
} catch {
    // no git repository of its own
}
let goFiles = 0;
for (const root of ['server', 'tools/mattermost-govet', '.github/workflows', '.cursor/scripts']) {
    for (const f of walk(root, (p) => !skipped(p) && (tracked.size === 0 || tracked.has(norm(p))))) {
        if ((/\.go$/).test(f)) {
            goFiles++;
        }
        if (read(f).includes(OLD)) {
            expect(false, `${norm(f)} contains ${OLD}`);
        }
        if (norm(f).includes(`/testdata/src/${OLD.replace('/v8', '')}/v8/`)) {
            expect(false, `${norm(f)} sits under the old testdata path`);
        }
    }
}
expect(goFiles > 1000, `only ${goFiles} Go files scanned`);
expect(!existsSync(`tools/mattermost-govet/rawSql/testdata/src/${OLD}`), 'rawSql testdata still has the old module directory');

const m = read('tools/mattermost-govet/util/util.go').match(/ServerModulePath\s*=\s*"([^"]+)"/);
expect(m && m[1] === NEW, `govet ServerModulePath is ${m ? m[1] : 'missing'}, not ${NEW}`);

expect(read('server/Makefile').includes("grep -E 'sticky-pigeon/server/cmd/mmctl'"), 'Makefile MMCTL_PACKAGES does not name sticky-pigeon/server/cmd/mmctl');
done('S3 module path');
