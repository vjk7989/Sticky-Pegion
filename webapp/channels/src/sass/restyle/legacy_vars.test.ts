// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {compileScss, declsFor} from './sp_scss_test_utils';

// 3b.7.10 (ADR-053, ADR-067): flash-of-unstyled defaults match Sticky Pigeon light; raw anchors use --sp-link.

const baseDir = path.resolve(__dirname, '../base');
const vars = path.join(baseDir, '_css_variables.scss');
const typography = path.join(baseDir, '_typography.scss');

function resolved(css: string, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(css, selector)) {
        out[d.prop] = d.value;
    }
    return out;
}

describe('legacy CSS variable defaults', () => {
    const root = resolved(compileScss(vars), ':root');

    test.each([
        ['--button-bg', '#205dc2'],
        ['--link-color', '#205dc2'],
        ['--mention-highlight-link', '#000000'],
        ['--button-bg-rgb', '32, 93, 194'],
        ['--link-color-rgb', '32, 93, 194'],
        ['--mention-highlight-link-rgb', '0, 0, 0'],
        ['--denim-button-bg', 'var(--sp-link)'],
        ['--title-color-indigo-500', 'var(--sp-text-caption)'],
    ])('%s is %s', (prop, value) => {
        expect(root[prop]).toBe(value);
    });
});

describe('raw anchors', () => {
    const css = compileScss(typography);

    test('a uses --sp-link', () => {
        expect(resolved(css, 'a').color).toBe('var(--sp-link)');
    });

    test('a:hover and a:focus derive from --sp-link', () => {
        expect(resolved(css, 'a:hover').color).toContain('var(--sp-link)');
        expect(resolved(css, 'a:focus').color).toContain('var(--sp-link)');
    });
});

describe('old Mattermost blues are gone', () => {
    test.each([vars, typography])('%s', (file) => {
        const src = fs.readFileSync(file, 'utf8');
        expect(src).not.toMatch(/#166de0|#1c58d9|#1e325c|#2389d7/i);
        expect(compileScss(file)).not.toMatch(/#166de0|#1c58d9|#1e325c|#2389d7/i);
    });
});

describe('token lines carry the ADR marker', () => {
    test.each([
        [vars, /--denim-button-bg: var\(--sp-link\); \/\/ ADR-053/],
        [vars, /--title-color-indigo-500: var\(--sp-text-caption\); \/\/ ADR-053/],
        [typography, /color: var\(--sp-link\); \/\/ ADR-053/],
    ])('%s', (file, re) => {
        expect(fs.readFileSync(file, 'utf8')).toMatch(re);
    });
});
