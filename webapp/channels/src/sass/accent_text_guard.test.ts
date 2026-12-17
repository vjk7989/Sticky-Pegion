// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Text must use --sp-link (text-safe accent), never the fill colours
// --button-bg / --sp-primary (about 2.9:1 on dark). Fills and borders may.
import fs from 'fs';
import path from 'path';

const SRC = path.resolve(__dirname, '..');
const PLATFORM = path.resolve(__dirname, '../../../platform/components/src');
const FILL_AS_TEXT = /^\s*color\s*:\s*(?:var\(\s*--(?:button-bg|sp-primary)\s*[,)]|(?:functions\.)?v\(\s*(?:button-bg|sp-primary)\s*\)|rgba?\(\s*var\(\s*--button-bg-rgb\s*\)\s*(?:,\s*(?:1(?:\.0+)?|100%)\s*)?\))/i;

function scssFiles(dir: string): string[] {
    return fs.readdirSync(dir, {withFileTypes: true}).flatMap((e) => {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            return e.name === 'node_modules' ? [] : scssFiles(p);
        }
        return e.name.endsWith('.scss') ? [p] : [];
    });
}

describe('accent text guard', () => {
    test.each([
        'color: var(--button-bg);',
        '    color: var(--sp-primary) !important;',
        '        color: functions.v(button-bg);',
        '        color: functions.v(sp-primary);',
        'COLOR: var(--button-bg);',
        'Color: var(--sp-primary);',
        'color: var( --button-bg );',
        'color: var(--sp-primary );',
        'color: var(--button-bg, #1c58d9);',
        'color: var(--sp-primary, rgba(28, 88, 217, 1));',
        'color: functions.v( button-bg );',
        'color: rgb(var(--button-bg-rgb));',
        'color: rgba(var(--button-bg-rgb), 1);',
        'color: rgba(var(--button-bg-rgb), 100%);',
        'COLOR: RGBA( var( --button-bg-rgb ) , 100% );',
        '    COLOR:  RGBA( var( --button-bg-rgb ) , 1 ) !important;',
    ])('the pattern catches %s', (line) => {
        expect(FILL_AS_TEXT.test(line)).toBe(true);
    });

    test.each([
        'border-color: var(--button-bg);',
        'color: var(--sp-link);',
        'fill: functions.v(button-bg);',
        'background-color: var(--button-bg);',
        '--custom-color: var(--button-bg);',
        'outline-color: var(--sp-primary);',
        '// color: var(--button-bg);',
        'color: var(--button-bg-rgb);',
        'color: rgba(var(--button-bg-rgb), 0.08);',
        'background-color: rgb(var(--button-bg-rgb));',
        'color: rgba(var(--button-bg-rgb), 0.99);',
        'color: rgba(var(--button-bg-rgb), 50%);',
    ])('the pattern ignores %s', (line) => {
        expect(FILL_AS_TEXT.test(line)).toBe(false);
    });

    test('no scss sets color: to --button-bg or --sp-primary', () => {
        const offenders: string[] = [];
        for (const file of [...scssFiles(SRC), ...scssFiles(PLATFORM)]) {
            fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
                if (FILL_AS_TEXT.test(line)) {
                    offenders.push(`${path.relative(SRC, file)}:${i + 1}: ${line.trim()}`);
                }
            });
        }
        expect(offenders).toEqual([]);
    });
});
