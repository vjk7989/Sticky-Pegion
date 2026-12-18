// H7: Drive downloads are attachment-only, octet-stream, nosniff, never inline.
import {expect, done, read} from './lib.mjs';

const src = read('workbench/server/api_drive_files.go');
const m = (/^func \(p \*Plugin\) handleDownloadDriveFile\([\s\S]*?^}/m).exec(src);
expect(Boolean(m), 'handleDownloadDriveFile not found');
const body = m ? m[0] : '';
expect((/mime\.FormatMediaType\("attachment"/).test(body), 'Content-Disposition is not built with "attachment"');
expect((/disp = "attachment"/).test(body), 'the empty-disposition fallback is not "attachment"');
expect((/h\.Set\("Content-Disposition", disp\)/).test(body), 'Content-Disposition is not set from disp');
expect((/h\.Set\("Content-Type", "application\/octet-stream"\)/).test(body), 'Content-Type is not application/octet-stream');
expect((/h\.Set\("X-Content-Type-Options", "nosniff"\)/).test(body), 'X-Content-Type-Options: nosniff is not set');
expect(!(/inline/i).test(body), 'the download handler mentions inline');
done('H7 Drive attachment only');
