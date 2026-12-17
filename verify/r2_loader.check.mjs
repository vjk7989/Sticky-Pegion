// R2: pigeon loader on first load and on loading screens >= 24px; theme, reduced motion, watchdog.
import {read, expect, done} from './lib.mjs';

const dir = 'webapp/channels/src/components/';
const css = read(dir + 'initial_loading_screen/initial_loading_screen.css');
expect(css.includes('@media (prefers-color-scheme: dark)'), 'first-load css has no dark scheme block');
expect(css.includes('@media (prefers-reduced-motion: reduce)'), 'first-load css has no reduced-motion block');
const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
expect((/animation(-name)?:\s*none/).test(reduced), 'reduced-motion block does not stop animation');

const tpl = read(dir + 'initial_loading_screen/initial_loading_screen_template.html');
expect(tpl.includes('class="sp-pigeon"'), 'first-load template has no pigeon svg');

const cls = read(dir + 'initial_loading_screen/initial_loading_screen_class.ts');
const wd = (/DESTROY_WATCHDOG_DELAY\s*=\s*(\d+)/).exec(cls);
expect(wd && Number(wd[1]) > 0 && Number(wd[1]) <= 3000, 'watchdog delay missing or not a short finite value');
expect(cls.includes('this.watchdogTimer = setTimeout('), 'watchdog timer is never armed');
expect(cls.includes('clearTimeout(this.watchdogTimer)'), 'watchdog timer is never cleared');

const spin = read(dir + 'widgets/loading/loading_spinner.tsx');
expect((/px >= 24/).test(spin), 'LoadingSpinner threshold is not >= 24');
expect(spin.includes('<PigeonLoader'), 'LoadingSpinner does not render PigeonLoader');
expect(spin.includes('<Spinner'), 'LoadingSpinner lost the ring for small sizes');

const scss = read(dir + 'pigeon_loader/pigeon_loader.scss');
expect(scss.includes('@media (prefers-reduced-motion: reduce)'), 'PigeonLoader has no reduced-motion block');
done('R2 loader');
