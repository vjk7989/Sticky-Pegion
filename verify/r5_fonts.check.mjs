// R5: IBM Plex only; no DM Sans / Space Mono / Open Sans / Metropolis literals in production source.
import {read, expect, done, walk, isTest} from './lib.mjs';

const bad = /DM Sans|Space Mono|Open Sans|Metropolis/;
const roots = ['webapp/channels/src', 'webapp/platform', 'webapp/workbench/src', 'server/platform/shared/healthcheck/report'];
const accept = (p) => (/\.(tsx?|jsx?|s?css|html|tmpl|mjs)$/).test(p) && !isTest(p);
for (const r of roots) {
    for (const f of walk(r, accept)) {
        read(f).split('\n').forEach((l, i) => {
            if (bad.test(l)) {
                expect(false, `${f}:${i + 1} ${l.trim().slice(0, 80)}`);
            }
        });
    }
}
const fonts = read('webapp/channels/src/sass/base/_typography.scss') ;
expect(fonts.includes('IBM Plex Sans'), '_typography.scss does not name IBM Plex Sans');
done('R5 fonts');
