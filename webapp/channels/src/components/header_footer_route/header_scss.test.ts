// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

const scss = fs.readFileSync(path.join(__dirname, 'header.scss'), 'utf8').replace(/\r\n/g, '\n');

// Returns the declarations of the first `<selector> {` block, without nested blocks.
function blockBody(source: string, selector: RegExp): string {
    const match = selector.exec(source);
    if (!match) {
        return '';
    }
    let depth = 0;
    let body = '';
    for (let i = match.index + match[0].length; i < source.length; i++) {
        const ch = source[i];
        if (ch === '{') {
            depth++;
        } else if (ch === '}') {
            if (depth === 0) {
                return body;
            }
            depth--;
        } else if (depth === 0) {
            body += ch;
        }
    }
    return body;
}

function declarations(body: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const decl of body.split(';')) {
        const idx = decl.indexOf(':');
        if (idx > 0) {
            out[decl.slice(0, idx).trim()] = decl.slice(idx + 1).trim();
        }
    }
    return out;
}

describe('header.scss logo sizing (AC3)', () => {
    test('the header-logo-link block has an img rule 170px wide with auto height', () => {
        const scoped = scss.slice(scss.indexOf('.header-logo-link'));
        const img = declarations(blockBody(scoped, /\n\s*img\s*\{/));

        expect(img.width).toBe('170px');
        expect(img.height).toBe('auto');
    });

    test('every non-paint property of the svg rule is also set for the img', () => {
        const scoped = scss.slice(scss.indexOf('.header-logo-link'));
        const svg = declarations(blockBody(scoped, /\n\s*svg\s*\{/));
        const img = declarations(blockBody(scoped, /\n\s*img\s*\{/));

        const paintOnly = new Set(['fill', 'stroke']);
        for (const [prop, value] of Object.entries(svg)) {
            if (!paintOnly.has(prop)) {
                expect([prop, img[prop]]).toEqual([prop, value]);
            }
        }
    });

    test('the narrow-screen rule shrinks the img like the svg', () => {
        const media = scss.slice(scss.indexOf('@media screen and (max-width: 699px)'));
        const rule = blockBody(media, /\.header-logo-link svg,\s*\.header-logo-link img\s*\{/);

        expect(declarations(rule).width).toBe('145px');
    });

    test('no selector targets the logo svg without also targeting the img', () => {
        const selectors = scss.match(/[^{};]*\bsvg\b[^{};]*\{/g) || [];
        for (const sel of selectors) {
            const isNestedSvgRule = (/^\s*svg\s*\{$/).test(sel);
            if (!isNestedSvgRule) {
                expect(sel).toMatch(/\bimg\b/);
            }
        }
    });
});
