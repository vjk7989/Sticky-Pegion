// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import {sp} from './style_tokens';

const scss = fs.readFileSync(path.resolve(__dirname, '../../channels/src/sass/base/_sp_tokens.scss'), 'utf8');

describe('style_tokens', () => {
    const entries = Object.entries(sp);

    it('every value is a bare --sp-* var reference', () => {
        for (const [key, value] of entries) {
            expect({key, ok: (/^var\(--sp-[a-z0-9-]+\)$/).test(value)}).toEqual({key, ok: true});
        }
    });

    it('every token name is defined in _sp_tokens.scss', () => {
        for (const [key, value] of entries) {
            const name = value.slice(4, -1);
            expect({key, defined: scss.includes(`${name}:`)}).toEqual({key, defined: true});
        }
    });
});
