// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

const read = (...p: string[]) => fs.readFileSync(path.resolve(__dirname, ...p), 'utf8');

const bridge = read('_compass_bridge.scss');
const spTokens = read('../base/_sp_tokens.scss');
const compassCss = read('../../../../node_modules/@mattermost/compass-ui/dist/compass-ui.css');

const decls = [...bridge.matchAll(/^\s*(--[a-z0-9-]+):\s*var\((--sp-[a-z0-9-]+)\);/gm)].map((m) => ({name: m[1], token: m[2]}));

describe('compass bridge', () => {
    test('declares at least one mapping', () => {
        expect(decls.length).toBeGreaterThan(0);
    });

    test('only references defined --sp tokens', () => {
        decls.forEach(({token}) => expect(spTokens).toContain(`${token}:`));
    });

    test('every bridged var exists in compass-ui styles', () => {
        decls.forEach(({name}) => expect(compassCss).toContain(`${name}:`));
    });

    test('entry.tsx imports the bridge after compass-ui styles', () => {
        const entry = read('../../entry.tsx');
        const a = entry.indexOf("'@mattermost/compass-ui/styles'");
        const b = entry.indexOf('_compass_bridge.scss');
        expect(a).toBeGreaterThan(-1);
        expect(b).toBeGreaterThan(a);
    });
});
