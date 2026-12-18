// S1: packages are named sticky-pigeon, the image runs the renamed binary, LICENSE.txt and NOTICE.txt ship, no MIT-COMPILED.
import {read, expect, done} from './lib.mjs';

const docker = read('server/build/Dockerfile');
const rel = read('server/build/release.mk');
const mk = read('server/Makefile');
expect((/^CMD \["\/sticky-pigeon\/bin\/sticky-pigeon"\]/m).test(docker), 'Dockerfile CMD is not /sticky-pigeon/bin/sticky-pigeon');
expect((/^DIST_PATH=\$\(DIST_ROOT\)\/sticky-pigeon$/m).test(mk), 'Makefile DIST_PATH is not .../sticky-pigeon');
expect((/^DIST_PATH_LIN_AMD64=.*\/sticky-pigeon$/m).test(mk), 'Makefile DIST_PATH_LIN_AMD64 is not .../sticky-pigeon');
expect((/cp \.\.\/LICENSE\.txt \$\(DIST_PATH\)/).test(rel), 'release.mk does not copy LICENSE.txt');
expect((/cp \.\.\/NOTICE\.txt \$\(DIST_PATH\)/).test(rel), 'release.mk does not copy NOTICE.txt');
expect((/bin\/sticky-pigeon\$\(suffix/).test(rel), 'release.mk does not rename the server binary to sticky-pigeon');
expect((/-czf \$\(DIST_PATH\)-\$\(BUILD_TYPE_NAME\)-linux-amd64\.tar\.gz sticky-pigeon/).test(rel), 'linux-amd64 tarball is not built from sticky-pigeon');
for (const [n, t] of [['Dockerfile', docker], ['release.mk', rel], ['Makefile', mk]]) {
    expect(!(/MIT-COMPILED/i).test(t), `${n} mentions MIT-COMPILED`);
}
done('S1 packaging');
