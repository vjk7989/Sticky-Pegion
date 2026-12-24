// H19: The recorder button and panel are registered only in a browser that can record the screen.
import {expect, done, read, walk, isTest} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const code = (s) => s.replace(/\/\/.*$/gm, '');
const W = 'webapp/workbench/src';

expect(code(nl(`${W}/recorder.ts`)).includes("export const isSupported = () => typeof window.MediaRecorder === 'function' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';"), 'isSupported: does not ask for both MediaRecorder and getDisplayMedia');
const idx = code(nl(`${W}/index.tsx`));
const [before, rest = ''] = idx.split('        if (isSupported()) {\n');
const end = rest.indexOf('\n        }\n');
const guarded = rest.slice(0, end);
const outside = before + rest.slice(end);
expect(guarded.includes('registry.registerRootComponent?.(RecorderPanel);') && guarded.includes('registry.registerChannelHeaderButtonAction?.(\n                <RecorderIcon/>,') && guarded.includes('openRecorder('), 'index.tsx: the button or the panel is not registered behind isSupported');
expect(!(/openRecorder\(|<RecorderIcon\/>,|\(RecorderPanel\)|<RecorderPanel|registerChannelHeaderButtonAction\?\.\(/).test(outside), 'index.tsx: the recorder is registered without isSupported');
const others = walk(W, (p) => (/\.tsx?$/).test(p) && !isTest(p) && !(/[\\/](recorder\.ts|index\.tsx)$/).test(p)).filter((p) => (/openRecorder|<RecorderPanel/).test(nl(p)));
expect(others.length === 0, `${others.join(', ')}: opens the recorder another way`);
done('H19 recorder only when supported');
