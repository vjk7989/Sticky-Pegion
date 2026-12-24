// H19: A recording stops by itself at 95% of the smaller of the server's MaxFileSize and 100 MB, measured every second.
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
expect(src.includes('const MAX_BYTES = 100 * 1024 * 1024;\n'), 'MAX_BYTES is not 100 MB');
expect(body(src, 'export function openRecorder(').includes('limit = 0.95 * Math.min(maxFileSize || MAX_BYTES, MAX_BYTES);\n'), 'openRecorder: the limit is not 95% of the smaller size');
expect(count(src, /\blimit = /g) === 2, 'recorder.ts: the limit is set somewhere else');
const start = body(src, 'export async function startRecording(');
expect(order(start,
    'let size = 0;',
    'next.ondataavailable = (e) => {',
    'chunks.push(e.data);\n            size += e.data.size;\n',
    "if (size >= limit && next.state === 'recording') {\n                stopBecause(",
    'next.start(1000);'), 'startRecording: does not stop at the limit, checked every second');
expect(count(start, /\bsize \+?= /g) === 2 && count(src, /\.start\(/g) === 1, 'startRecording: the size is changed, or a recorder started, somewhere else');
expect(nl(`${W}/index.tsx`).includes("Number(config?.MaxFileSize));"), 'index.tsx: the server\'s limit is not passed');
done('H19 recorder size capped');
