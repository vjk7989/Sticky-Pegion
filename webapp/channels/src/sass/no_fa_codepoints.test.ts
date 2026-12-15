// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.3.8b: no Font Awesome private-use codepoints (U+F000-U+F2FF) or FontAwesome
// font-family are left in src/sass, and the changed rules compile with a mask.

import fs from 'fs';
import path from 'path';

import postcss from 'postcss';
import * as sass from 'sass';

const SASS_ROOT = __dirname;
const FA_RANGE = /[-]/;
const FA_ESCAPE = /\\0*f(?:[0-1][0-9a-f]{2}|2[0-9a-f]{2})(?![0-9a-f])/i;

function scssFiles(dir: string): string[] {
    return fs.readdirSync(dir, {withFileTypes: true}).flatMap((e) => {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            return scssFiles(p);
        }
        return p.endsWith('.scss') ? [p] : [];
    });
}

const files = scssFiles(SASS_ROOT);

describe('no Font Awesome glyphs in src/sass (3b.3.8b)', () => {
    test('scans some files', () => {
        expect(files.length).toBeGreaterThan(10);
    });

    test('no FA codepoint escapes, literal glyphs, or FontAwesome font-family', () => {
        const hits: string[] = [];
        for (const f of files) {
            fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
                if (FA_RANGE.test(line) || FA_ESCAPE.test(line) || (/font[^;]*FontAwesome/i).test(line) || line.includes('%font-awesome')) {
                    hits.push(`${path.relative(SASS_ROOT, f)}:${i + 1}`);
                }
            });
        }
        expect(hits).toEqual([]);
    });

    const changed = ['routes/_settings.scss', 'components/_post.scss', 'routes/_signup.scss', 'components/_select.scss'];
    test.each(changed)('%s compiles and its ::before/::after glyphs are masks', (rel) => {
        const src = fs.readFileSync(path.join(SASS_ROOT, rel), 'utf8');
        const css = sass.compileString(src, {
            style: 'expanded',
            loadPaths: [SASS_ROOT, path.join(SASS_ROOT, '../../node_modules')],
            importers: [{findFileUrl: (url) => (url.startsWith('~') ? new URL(path.join(SASS_ROOT, '../../node_modules', url.slice(1)), 'file://') : null)}],
            logger: sass.Logger.silent,
        }).css;
        let masked = 0;
        postcss.parse(css).walkRules(/::(before|after)$/, (rule) => {
            let mask = false;
            rule.walkDecls('mask-image', () => {
                mask = true;
            });
            if (mask) {
                masked++;
                rule.walkDecls('content', (d) => {
                    expect(['""', "''"]).toContain(d.value);
                });
            }
        });
        expect(masked).toBeGreaterThan(0);
    });
});
