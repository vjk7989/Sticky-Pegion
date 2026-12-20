// H12: joining a room's call posts connectCall to window.origin, never '*'. OfficeMain joins only
// through joinRoomCall, and no workbench source posts a message to '*'.
import {expect, done, read, walk, isTest} from './lib.mjs';

const cp = read('webapp/workbench/src/calls_presence.ts');
const fn = (/export function joinRoomCall\(channelId: string\) \{([\s\S]*?)\n\}/).exec(cp);
expect(fn, 'calls_presence.ts: joinRoomCall not found');
if (fn) {
    expect((/^\s*window\.postMessage\(\{type: 'connectCall', channelID: channelId\}, window\.origin\);\s*$/).test(fn[1]),
        'joinRoomCall does not post {type: connectCall, channelID} to window.origin');
}
const om = read('webapp/workbench/src/components/office_main.tsx');
expect((/\bjoinRoomCall\(room\.channel_id\)/).test(om), 'office_main.tsx does not join through joinRoomCall(room.channel_id)');
expect(!(/postMessage\(/).test(om), 'office_main.tsx posts a message itself instead of through joinRoomCall');

const files = walk('webapp/workbench/src', (p) => (/\.(tsx?|jsx?)$/).test(p) && !isTest(p));
expect(files.length > 20, `only ${files.length} workbench files scanned`);
for (const f of files) {
    const s = read(f);
    for (const call of s.matchAll(/postMessage\(([\s\S]*?)\);/g)) {
        expect(!(/,\s*['"`]\*['"`]\s*$/).test(call[1]), `${f.replace(/\\/g, '/')}: postMessage to '*'`);
    }
}
done('H12 join posts to window.origin');
