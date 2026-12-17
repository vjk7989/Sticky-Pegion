// R4: icons come from the Lucide-based sp_icons; forced-colors and print blocks exist.
import {read, expect, done} from './lib.mjs';

const wp = read('webapp/channels/webpack.config.js');
expect((/'@mattermost\/compass-icons\/components':\s*path\.resolve\(__dirname, 'src', 'sp_icons', 'components'\)/).test(wp), 'webpack alias for compass-icons/components does not point to sp_icons');
const jc = read('webapp/channels/jest.config.js');
expect(jc.includes("<rootDir>/src/sp_icons/components/$2"), 'jest alias for compass-icons/components does not point to sp_icons');
const css = read('webapp/channels/src/sp_icons/icons.css');
expect(css.includes('@media (forced-colors: active)'), 'icons.css has no forced-colors block');
expect(css.includes('@media print'), 'icons.css has no print block');
const forced = css.slice(css.indexOf('@media (forced-colors: active)'), css.indexOf('@media print') > css.indexOf('@media (forced-colors: active)') ? css.indexOf('@media print') : undefined);
expect((/forced-color-adjust|background-color:\s*(CanvasText|ButtonText|LinkText|currentColor)/i).test(forced), 'forced-colors block does not recolour icon masks');
for (const m of ['map_a_l.json', 'map_m_z.json', 'map_fa.json']) {
    const j = JSON.parse(read('webapp/channels/src/sp_icons/' + m));
    expect(Object.keys(j).length > 20, `${m} is nearly empty`);
}
done('R4 icons');
