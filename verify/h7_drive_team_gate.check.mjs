// H7: every Drive handler checks team membership (teamAccess, directly or through driveFolderAccess/driveFileAccess).
import {expect, done, read} from './lib.mjs';

let n = 0;
for (const f of ['workbench/server/api_drive.go', 'workbench/server/api_drive_files.go']) {
    const src = read(f);
    const parts = src.split(/^func /m).slice(1);
    for (const part of parts) {
        const m = (/^\(p \*Plugin\) (handle\w*Drive\w*)\(/).exec(part);
        if (!m) {
            continue;
        }
        n++;
        expect((/\bp\.(teamAccess|driveFolderAccess|driveFileAccess)\(/).test(part), `${f}: ${m[1]} has no team-membership check`);
    }
    if (f.endsWith('api_drive.go')) {
        const helper = parts.find((x) => x.startsWith('(p *Plugin) driveFolderAccess('));
        expect(helper && (/\bp\.teamAccess\(w, r, f\.TeamID\)/).test(helper), 'driveFolderAccess does not call teamAccess on the folder team');
    } else {
        const helper = parts.find((x) => x.startsWith('(p *Plugin) driveFileAccess('));
        expect(helper && (/\bp\.teamAccess\(w, r, f\.TeamID\)/).test(helper), 'driveFileAccess does not call teamAccess on the file team');
    }
}
expect(n >= 7, `found ${n} Drive handlers, expected at least 7`);
done('H7 Drive team gate');
