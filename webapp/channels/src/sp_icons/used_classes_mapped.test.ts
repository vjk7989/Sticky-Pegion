// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * @jest-environment node
 */

// 3b.7.13 (V1-1, ADR-070): an icon-* class that is not a key in the icon maps gets the
// base currentColor box with no mask, which renders as a solid square.

import fs from 'fs';
import path from 'path';

const MAP_DIR = __dirname;
const SRC_ROOTS = [path.join(__dirname, '..'), path.join(__dirname, '../../../workbench/src')];

const mapped = new Set<string>();
for (const f of ['map_a_l.json', 'map_m_z.json']) {
    for (const k of Object.keys(JSON.parse(fs.readFileSync(path.join(MAP_DIR, f), 'utf8')))) {
        mapped.add(k);
    }
}

// Classes that start with icon- but are not glyph classes: size and rotation modifiers,
// modifiers next to a real glyph class, layout wrappers, and prose in comments.
const NOT_GLYPHS = new Set([
    '12', '16', '20', // size modifiers (icon-12 ...)
    'bar', // bootstrap navbar hamburger bar
    'draft-indicator', 'send-post', // modifiers on a mapped glyph (icon-clock-outline, icon-send)
    'font', // comment text: "icon-font DOM family"
    'less', 'only', // comment and aria text: "icon-less", "icon-only"
    'over-input', // layout wrapper div
    'rotate-minus-90', // rotation modifier
    'state', // comment text: "icon-state mapping"
]);

// icon-button, icon-container (components), icon--x and icon__x (BEM) are never glyphs.
const NOT_GLYPH_PREFIXES = ['button', 'container'];

// Used in source but not mapped yet; the test fails only on classes not listed here.
const KNOWN_UNMAPPED = new Set<string>([]);

function walk(dir: string, out: string[]) {
    for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            if (e.name !== 'node_modules' && e.name !== 'sp_icons') {
                walk(p, out);
            }
        } else if ((/\.tsx?$/).test(e.name) && !(/\.(test|spec)\.tsx?$/).test(e.name) && !e.name.endsWith('.d.ts')) {
            out.push(p);
        }
    }
}

describe('icon classes used in source are mapped', () => {
    test('every icon-* class literal is a key in map_a_l or map_m_z', () => {
        const files: string[] = [];
        SRC_ROOTS.forEach((r) => walk(r, files));
        const unmapped = new Set<string>();
        for (const f of files) {
            const text = fs.readFileSync(f, 'utf8');
            for (const m of text.matchAll(/(?<![A-Za-z0-9_.$-])icon-([a-z0-9]+(?:-[a-z0-9]+)*)(?![A-Za-z0-9_-]*\$\{)(?!-?\$\{)/g)) {
                if (NOT_GLYPHS.has(m[1]) || NOT_GLYPH_PREFIXES.some((p) => m[1].startsWith(p)) || mapped.has(m[1])) {
                    continue;
                }
                if (!KNOWN_UNMAPPED.has(m[1])) {
                    unmapped.add(`${m[1]}  (${path.relative(path.join(__dirname, '../../..'), f)})`);
                }
            }
        }
        expect([...unmapped].sort()).toEqual([]);
    });
});
