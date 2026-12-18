// S1: server/enterprise and LICENSE.enterprise are absent and no non-test Go file imports sticky-pigeon/server/enterprise.
import {existsSync} from 'node:fs';
import {read, expect, walk, isTest, done} from './lib.mjs';

expect(!existsSync('server/enterprise'), 'server/enterprise exists');
expect(!existsSync('LICENSE.enterprise'), 'LICENSE.enterprise exists');
const files = walk('server', (p) => (/\.go$/).test(p) && !isTest(p));
expect(files.length > 1000, `only ${files.length} Go files scanned`);
for (const f of files) {
    read(f).split('\n').forEach((line, i) => {
        if ((/^\s*(\w+\s+|_\s+|\.\s+)?"github\.com\/stickypigeon\/sticky-pigeon\/server\/enterprise(\/|")/).test(line)) {
            expect(false, `${f.replace(/\\/g, '/')}:${i + 1} imports sticky-pigeon/server/enterprise`);
        }
    });
}
done('S1 no enterprise');
