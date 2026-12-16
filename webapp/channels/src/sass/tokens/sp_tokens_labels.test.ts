// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {renderSpTokensScss} from './sp_tokens';

const css = renderSpTokensScss();
const labels = [...css.matchAll(/(--sp-label-[a-z]+):\s*([^;]+);/g)].map((m) => ({name: m[1], value: m[2]}));

describe('sp_tokens label palette', () => {
    test('has exactly 24 label tokens', () => {
        expect(labels).toHaveLength(24);
    });

    test('each value is an uppercase #RRGGBB literal', () => {
        labels.forEach((l) => expect(l.value).toMatch(/^#[0-9A-F]{6}$/));
    });

    test('all values are unique', () => {
        expect(new Set(labels.map((l) => l.value)).size).toBe(24);
    });

    test('none appear inside the theme blocks', () => {
        const blocks = [...css.matchAll(/html\[data-sp-theme="[^"]+"\]\s*\{[^}]*\}/g)].map((m) => m[0]);
        expect(blocks.length).toBeGreaterThan(0);
        blocks.forEach((b) => expect(b).not.toContain('--sp-label-'));
    });
});
