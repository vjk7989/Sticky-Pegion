// H7: Drive uploads call core UploadFile with an empty channel id, so bytes never attach to a channel.
import {expect, done, read} from './lib.mjs';

const src = read('workbench/server/api_drive_files.go');
const calls = [...src.matchAll(/\.UploadFile\(([^)]*)\)/g)];
expect(calls.length === 1, `expected one UploadFile call, found ${calls.length}`);
for (const c of calls) {
    expect((/^\s*data,\s*"",\s*name\s*$/).test(c[1]), `UploadFile is not called with an empty channel id: (${c[1]})`);
}
expect(!(/UploadFileTo|CreatePost|ChannelId/).test(src), 'api_drive_files.go mentions a channel or post');
done('H7 Drive no channel');
