// H7: validDriveName rejects empty, over-long, "." ".." and "/" "\" names; folder depth is capped at 10.
import {expect, done, read} from './lib.mjs';

const src = read('workbench/server/store/drive.go');
const m = (/^func validDriveName\([\s\S]*?^}/m).exec(src);
expect(Boolean(m), 'validDriveName not found');
const body = m ? m[0] : '';
expect((/strings\.TrimSpace\(v\)/).test(body), 'name is not trimmed');
expect((/n == ""/).test(body), 'empty name is not rejected');
expect((/utf8\.RuneCountInString\(n\) > maxDriveName/).test(body), 'over-long name is not rejected');
expect((/n == "\." \|\| n == "\.\."/).test(body), '"." and ".." are not both rejected');
expect((/r == '\/'/).test(body), '"/" is not rejected');
expect((/r == '\\\\'/).test(body), '"\\" is not rejected');
expect((/r < 0x20 \|\| r == 0x7f/).test(body), 'control characters are not rejected');
expect((/^\s*maxDriveName\s*=\s*255$/m).test(src), 'maxDriveName is not 255');
expect((/^\s*maxDriveDepth\s*=\s*10$/m).test(src), 'maxDriveDepth is not 10');
expect((/depth\+height > maxDriveDepth/).test(src), 'the depth cap is not enforced in checkDriveParent');
done('H7 Drive name rule');
