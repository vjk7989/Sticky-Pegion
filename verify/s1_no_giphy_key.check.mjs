// S1: no baked-in Giphy SDK key and the GIF picker is off by default.
import {read, expect, walk, isTest, done} from './lib.mjs';

const files = [...walk('server', (p) => (/\.go$/).test(p) && !isTest(p)), 'server/Makefile', ...walk('server/build', (p) => (/\.mk$|Dockerfile/).test(p))];
for (const f of files) {
    read(f).split('\n').forEach((line, i) => {
        if ((/MM_GIPHY_SDK_KEY/).test(line)) {
            expect(false, `${f.replace(/\\/g, '/')}:${i + 1} MM_GIPHY_SDK_KEY`);
        }
        if ((/GiphySdkKey\b[^\n]*(=|:=)\s*(new\()?"[^"]+"/).test(line) && !(/FakeSetting/).test(line)) {
            expect(false, `${f.replace(/\\/g, '/')}:${i + 1} Giphy key literal`);
        }
    });
}
const cfg = read('server/public/model/config.go');
expect((/if s\.EnableGifPicker == nil \{\s*s\.EnableGifPicker = new\(false\)/).test(cfg), 'EnableGifPicker does not default to false');
expect((/if s\.GiphySdkKey == nil \|\| \*s\.GiphySdkKey == "" \{\s*s\.GiphySdkKey = new\(""\)/).test(cfg), 'GiphySdkKey default is not empty');
done('S1 no giphy key');
