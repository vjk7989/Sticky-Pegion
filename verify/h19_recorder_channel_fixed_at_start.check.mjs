// H19: A recording goes to the channel it was opened for: a later click changes nothing, and that channel is named and sent to.
import {expect, done, read} from './lib.mjs';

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
// order: every part is present and each comes after the one before it.
const order = (s, ...parts) => {
    let at = -1;
    return parts.every((p) => {
        at = s.indexOf(p, at + 1);
        return at >= 0;
    });
};
const count = (s, re) => (s.match(re) || []).length;
const W = 'webapp/workbench/src';

const src = code(nl(`${W}/recorder.ts`));
expect(order(body(src, 'export function openRecorder('), "if (state.phase === 'idle') {\n", "set({phase: 'ready', channel});\n    }\n    return state;"), 'openRecorder: an open flow is changed');
const sets = [...src.matchAll(/\bset\(([^;]*)\);/g)].map((m) => m[1]).filter((a) => (/\bchannel\b/).test(a));
expect(sets.length === 1, `recorder.ts: the channel is set in ${sets.length} places`);
expect(count(src, /\bstate = /g) === 2 && !(/state\.channel|channel\.id = /).test(src), 'recorder.ts: the state is changed other than by set');
expect(order(body(src, 'export async function sendRecording('), 'const {phase, channel, file} = state;', 'uploadChannelFile(channel.id, file)', "createPost(channel.id, '', [uploadedId])"), 'sendRecording: does not send to the channel it was opened for');
const panel = nl(`${W}/components/recorder_panel.tsx`);
expect(!(/openRecorder|useHostSelector|currentChannel/i).test(panel) && panel.includes('useRecorder()'), 'recorder_panel.tsx: takes the channel from somewhere else');
expect(panel.includes('`Send to ${channel.name}`') && count(panel, /`For \$\{channel\.name\}`/g) === 2 && panel.includes('channelName={channel.name}'), 'recorder_panel.tsx: does not name the channel in every step');
expect(nl(`${W}/index.tsx`).includes('openRecorder({id: channel.id, teamId: channel.team_id, name: channel.display_name '), 'index.tsx: the button does not open its own channel');
done('H19 recorder channel fixed at start');
