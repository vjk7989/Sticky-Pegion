// H19: The recorder has no server part: no workbench route, table or setting, and it sends only through the host's own file and post routes.
import {expect, done, read, walk, isTest} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const body = (src, head) => {
    const i = src.indexOf(head);
    if (i < 0) {
        return '';
    }
    const j = src.indexOf('\n}\n', i);
    return src.slice(i, j < 0 ? src.length : j);
};
const code = (s) => s.replace(/\/\/.*$/gm, '');
const S = 'workbench/server';
const W = 'webapp/workbench/src';

const server = [...walk(S, (p) => (/\.(go|sql)$/).test(p) && !isTest(p)), 'workbench/plugin.json'].filter((p) => (/recorder|recording|MediaRecorder/i).test(nl(p)));
expect(server.length === 0, `${server.join(', ')}: holds recorder code`);
const src = code(nl(`${W}/recorder.ts`));
expect([...src.matchAll(/from '(\.[^']*)'/g)].map((m) => m[1]).join() === './client' && src.includes("import {createPost, uploadChannelFile} from './client';"), 'recorder.ts: uses more than the two host calls');
for (const f of ['recorder.ts', 'components/recorder_panel.tsx']) {
    expect(!(/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|RTCPeer|\bimport\(/).test(code(nl(`${W}/${f}`))), `${f}: sends data itself`);
}
const panel = nl(`${W}/components/recorder_panel.tsx`);
expect(!(/from '\.\.\/client'/).test(panel), 'recorder_panel.tsx: calls the server itself');
const client = nl(`${W}/client.ts`);
expect(body(client, 'export async function uploadChannelFile(').includes('fetch(`${hostBase()}/api/v4/files${query({channel_id: channelId, filename: file.name})}`'), 'uploadChannelFile: does not use the host\'s file route');
expect(body(client, 'export async function createPost(').includes("send('POST', `${hostBase()}/api/v4/posts`, "), 'createPost: does not use the host\'s post route');
done('H19 recorder no server code');
