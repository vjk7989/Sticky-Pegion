// H13: each OnConfigurationChange takes a new generation from the atomic counter; its background
// setup stores the bot (or nil) only if that generation is still the newest, so an older, slower
// setup can never replace a newer configuration.
import {expect, done, read} from './lib.mjs';

const nl = (p) => read(p).replace(/\r\n/g, '\n');
const pl = nl('workbench/server/plugin.go');
expect((/\n\tcfgGen atomic\.Uint64\n/).test(pl), 'plugin.go: cfgGen is not an atomic.Uint64');
const src = nl('workbench/server/configuration.go');
const m = (/\nfunc \(p \*Plugin\) OnConfigurationChange\(\) error \{\n([\s\S]*?)\n\}/).exec(src);
expect(m, 'OnConfigurationChange not found');
const b = m ? m[1] : '';
expect(b.startsWith('\tgen := p.cfgGen.Add(1)\n'), 'OnConfigurationChange does not take a new generation first');
expect(src.split('cfgGen.Add(').length === 2, 'the generation is advanced more than once');
const go = (/\n\tgo func\(\) \{\n([\s\S]*?)\n\t\}\(\)\n/).exec(b);
expect(go, 'the setup goroutine not found');
const g = go ? go[1] : '';
const chk = g.search(/\t\tif p\.cfgGen\.Load\(\) != gen \{\n\t\t\treturn[^\n]*\n\t\t\}/);
expect(chk >= 0, 'the setup goroutine does not return when its generation is no longer current');
const last = Math.max(g.lastIndexOf('c.getMe('), g.lastIndexOf('c.setWebhook('));
expect(chk > last && last >= 0, 'the generation is checked before the slow Telegram calls finish');
const stores = [...g.matchAll(/p\.tg\.Store\(/g)].map((x) => x.index);
expect(stores.length === 2, `the setup goroutine stores state ${stores.length} times, want 2`);
for (const i of stores) {
    expect(chk >= 0 && i > chk, 'the setup goroutine stores state before the generation check');
}
expect(!(/\bgen\s*=[^=]|cfgGen\.(Store|Swap|CompareAndSwap)/).test(src.replace('gen := p.cfgGen.Add(1)', '')), 'the generation is reassigned');
done('H13 Telegram newest setup wins');
