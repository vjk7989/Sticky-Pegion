// H19: The screen and the microphone are always given back: on stop, discard, failure, the browser ending it, and when a prompt is answered after a discard.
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
expect(src.includes('const stopTracks = (s: MediaStream) => s.getTracks().forEach((t) => t.stop());'), 'stopTracks: does not stop every track');
expect(order(body(src, 'function release('), 'if (stream) {\n        stopTracks(stream);\n    }\n    stream = null;'), 'release: does not stop the stream');
const start = body(src, 'export async function startRecording(');
expect(order(start,
    'const screen = await navigator.mediaDevices.getDisplayMedia(',
    'if (mine !== run) {\n            stopTracks(screen);\n            return;\n        }\n        stream = screen;\n',
    'const voice = await navigator.mediaDevices.getUserMedia({audio: true});\n            if (mine !== run) {\n                stopTracks(voice);\n                return;\n            }\n            voice.getAudioTracks().forEach((t) => screen.addTrack(t));',
    '} catch {\n        if (mine === run) {\n            release();'), 'startRecording: a stream can be left on');
expect(count(src, /getDisplayMedia\(/g) === 1 && count(src, /getUserMedia\(/g) === 1 && count(src, /\bstream = /g) === 2, 'recorder.ts: a stream is taken or replaced somewhere else');
const stops = {
    'function finish(': '\n    release();\n',
    'export function stopRecording(': "recorder.stop();\n    }\n    release();",
    'function stopBecause(': '\n    stopRecording();',
    'export function discardRecording(': '\n    run += 1;\n',
};
for (const [head, part] of Object.entries(stops)) {
    expect(body(src, head).includes(part), `${head}): does not give the tracks back`);
}
expect(order(body(src, 'export function discardRecording('), 'run += 1;', 'recorder.stop();\n    }\n    recorder = null;\n    release();\n', 'set(IDLE);'), 'discardRecording: does not give the tracks back');
expect(order(start, "video.addEventListener('ended', () => {\n            if (mine === run) {\n                stopBecause(", 'next.start(1000);') && (/next\.onerror = \(\) => \{\s+if \(mine === run\) \{\s+stopBecause\(/).test(start), 'startRecording: a stop by the browser or an error does not end the recording');
const others = walk(W, (p) => (/\.tsx?$/).test(p) && !isTest(p) && !(/[\\/]recorder\.ts$/).test(p)).filter((p) => (/getDisplayMedia|getUserMedia|new MediaRecorder/).test(code(nl(p))));
expect(others.length === 0, `${others.join(', ')}: takes the screen or microphone outside recorder.ts`);
done('H19 recorder releases tracks');
