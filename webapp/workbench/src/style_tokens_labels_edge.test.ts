// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.5.8: the 24-colour label palette (plan notes 13 and 14, ADR-056).

import fs from 'fs';
import path from 'path';

import {labels, sp} from './style_tokens';

const SCSS = fs.readFileSync(path.resolve(__dirname, '../../channels/src/sass/base/_sp_tokens.scss'), 'utf8');
const ORDER = ['red', 'coral', 'blush', 'rose', 'lilac', 'plum', 'periwinkle', 'violet', 'indigo', 'frost', 'azure', 'cobalt', 'navy', 'teal', 'mint', 'green', 'olive', 'lime', 'amber', 'tangerine', 'rust', 'grey', 'pewter', 'slate'];

describe('labels palette', () => {
    test('has exactly 24 entries in the plan order', () => {
        expect(labels).toHaveLength(24);
        expect(labels.map((l) => l.name)).toEqual(ORDER);
    });

    test('every entry is exactly {name, token} with token var(--sp-label-<name>)', () => {
        for (const l of labels) {
            expect(Object.keys(l).sort()).toEqual(['name', 'token']);
            expect(l.token).toBe(`var(--sp-label-${l.name})`);
        }
    });

    test('names and tokens are unique', () => {
        expect(new Set(labels.map((l) => l.name)).size).toBe(24);
        expect(new Set(labels.map((l) => l.token)).size).toBe(24);
    });

    test('every token is declared exactly once in _sp_tokens.scss with a 6-digit hex', () => {
        for (const {name} of labels) {
            const decls = [...SCSS.matchAll(new RegExp(`--sp-label-${name}\\s*:\\s*([^;]+);`, 'g'))].map((m) => m[1].trim());
            expect({name, decls: decls.length, hex: (/^#[0-9a-fA-F]{6}$/).test(decls[0] ?? '')}).toEqual({name, decls: 1, hex: true});
        }
    });

    test('scss declares no --sp-label-* token outside the palette', () => {
        const declared = [...SCSS.matchAll(/--sp-label-([a-z0-9-]+)\s*:/g)].map((m) => m[1]);
        expect(declared.sort()).toEqual([...ORDER].sort());
    });

    test('sp.labelDefault is the grey palette token', () => {
        expect(sp.labelDefault).toBe('var(--sp-label-grey)');
        expect(labels.find((l) => l.name === 'grey')?.token).toBe(sp.labelDefault);
    });

    test('grey resolves to #A1A1A1, matching the meta_manager literal fallback', () => {
        expect((/--sp-label-grey\s*:\s*([^;]+);/).exec(SCSS)?.[1].trim().toLowerCase()).toBe('#a1a1a1');
    });
});
