// S3: the Go module is github.com/stickypigeon/sticky-pigeon/server and the old server/v8 path is gone from build-relevant code.
import {existsSync} from 'node:fs';
import {read, expect, walk, done} from './lib.mjs';

const NEW = 'github.com/stickypigeon/sticky-pigeon/server';
const OLD = 'github.com/mattermost/mattermost/server/v8';
const norm = (p) => p.replace(/\\/g, '/');

expect(read('server/go.mod').split('\n')[0].trim() === `module ${NEW}`, `server/go.mod line 1 is not "module ${NEW}"`);

const skipped = (p) => (/^server\/(public|bin|data)\//).test(norm(p));
let goFiles = 0;
for (const root of ['server', 'tools/mattermost-govet', '.github/workflows', '.cursor/scripts']) {
    for (const f of walk(root, (p) => !skipped(p))) {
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
