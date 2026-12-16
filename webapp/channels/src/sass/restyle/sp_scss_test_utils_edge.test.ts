// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';

// Edge cases for the 3b.4.0 helper, from docs/plans/phase-3b-restyle.md §1/§8.9 and ADR-053.

const decl = (value: string, prop = 'color') => [{prop, value}];
const flagged = (value: string) => tokenViolations(decl(value)).length > 0;

describe('tokenViolations edge: false negatives (must be flagged)', () => {
    test('banned -rgb var inside rgba() with a literal alpha', () => {
        expect(flagged('rgba(var(--center-channel-color-rgb), .5)')).toBe(true);
    });

    test.each([
        ['3-digit hex', '#fff'],
        ['4-digit hex', '#fff8'],
        ['6-digit hex', '#1c58d9'],
        ['8-digit hex', '#FFFFFFFF'],
        ['hex inside a shorthand', '0 0 0 1px #000 inset'],
        ['hex inside a gradient', 'linear-gradient(#fff, transparent)'],
    ])('%s: %s', (_label, value) => {
        expect(flagged(value)).toBe(true);
    });

    test.each([
        'RGB(0, 0, 0)',
        'RGBA(0, 0, 0, .5)',
        'rgb( 0 0 0 / .5 )',
        'rgba(.5, 0, 0, 1)',
        '0 1px 2px rgba(0, 0, 0, .2)',
    ])('literal rgb in any case or syntax: %s', (value) => {
        expect(flagged(value)).toBe(true);
    });

    // Not in the 3b.4.0 AC list (ADR-053 says "no hex or rgb() literals"), but the brief lists hsl() as a
    // literal colour that must be flagged (fixed in 3b.4.0 fix round 2).
    test('literal hsl()', () => {
        expect(flagged('hsl(210, 50%, 40%)')).toBe(true);
    });

    test('banned var inside calc()', () => {
        expect(flagged('calc(var(--radius-s) * 2)')).toBe(true);
        expect(flagged('calc(100% - var(--sidebar-bg))')).toBe(true);
    });

    test('banned var as a nested var() fallback', () => {
        expect(tokenViolations(decl('var(--sp-panel-bg, var(--center-channel-bg))'))).toEqual([
            'banned var --center-channel-bg: color: var(--sp-panel-bg, var(--center-channel-bg))',
        ]);
        expect(flagged('var(--mention-bg, var(--sp-x, var(--button-bg)))')).toBe(true);
    });

    test('banned var with whitespace after var(', () => {
        expect(flagged('var( --button-bg )')).toBe(true);
    });

    // ADR-053: "No hex or rgb() literals", with no exception for fallbacks. A hex fallback is still a literal
    // colour in the stylesheet, so it is flagged. The helper agrees.
    test('hex fallback in var(--sp-x, #fff) is flagged (ADR-053 has no fallback exception)', () => {
        expect(tokenViolations(decl('var(--sp-x, #fff)'))).toEqual(['hex: color: var(--sp-x, #fff)']);
    });

    test('several violations in one value are all reported', () => {
        expect(tokenViolations(decl('1px solid #000, var(--button-bg), rgba(0, 0, 0, .1)'))).toHaveLength(3);
    });

    test('violations from several decls keep their prop in the message', () => {
        const out = tokenViolations([{prop: 'color', value: '#000'}, {prop: 'border-color', value: 'v(button-bg)'}]);
        expect(out).toEqual(['hex: color: #000', 'unresolved v(): border-color: v(button-bg)']);
    });

    test('unresolved v() inside other functions', () => {
        expect(flagged('rgba(v(button-bg-rgb), .5)')).toBe(true);
        expect(flagged('calc(functions.v(radius) * 2)')).toBe(true);
    });

    test('sass variables, including namespaced ones', () => {
        expect(flagged('$sp-blue')).toBe(true);
        expect(flagged('variables.$blue')).toBe(true);
        expect(flagged('1px solid $border_color')).toBe(true);
    });

    test('--sidebar-text-hover-bg allowed but --sidebar-text still banned', () => {
        expect(flagged('var(--sidebar-text-hover-bg)')).toBe(false);
        expect(flagged('var(--sidebar-text)')).toBe(true);
    });
});

describe('tokenViolations edge: false positives (must pass)', () => {
    test('rgba(var(--sp-text-base-rgb), .5)', () => {
        expect(tokenViolations(decl('rgba(var(--sp-text-base-rgb), .5)'))).toEqual([]);
    });

    test.each(['inherit', 'transparent', 'currentColor', 'currentcolor', 'none', 'initial', 'unset'])('keyword %s', (value) => {
        expect(tokenViolations(decl(value))).toEqual([]);
    });

    test('allowed theme var -rgb forms in rgba()', () => {
        expect(tokenViolations(decl('rgba(var(--mention-bg-rgb), .16)'))).toEqual([]);
        expect(tokenViolations(decl('rgba(var(--sidebar-text-active-border-rgb), .5)'))).toEqual([]);
    });

    test('--sp-* tokens in shorthands and transitions', () => {
        expect(tokenViolations([
            {prop: 'border', value: '1px solid var(--sp-border)'},
            {prop: 'transition', value: 'background-color var(--sp-duration) var(--sp-ease)'},
            {prop: 'box-shadow', value: 'var(--sp-shadow-popup)'},
            {prop: 'background', value: 'var(--sp-button-hover)'},
        ])).toEqual([]);
    });

    test('names that merely contain banned names are not banned', () => {
        expect(flagged('var(--sp-button-bg)')).toBe(false);
        expect(flagged('var(--sidebar-text-active-color)')).toBe(false);
        expect(flagged('var(--button-bg-rgb)')).toBe(false);
    });

    test('identifiers ending in v( are not mistaken for an unresolved v()', () => {
        expect(flagged('nav(1)')).toBe(false);
        expect(flagged('var(--sp-primary)')).toBe(false);
    });

    test('empty input', () => {
        expect(tokenViolations([])).toEqual([]);
        expect(tokenViolations(decl(''))).toEqual([]);
    });
});

describe('tokenViolations edge: fix round 2 (-rgb forms, alpha variants, hsl)', () => {
    test.each([
        '--center-channel-bg-rgb', '--link-color-rgb', '--sidebar-bg-rgb', '--center-channel-color-rgb', '--sidebar-text-rgb',
        '--sidebar-text-08', '--center-channel-color-16', '--sidebar-teambar-bg-rgb', '--online-indicator-rgb',
    ])('banned %s is flagged, bare and inside rgba()', (name) => {
        expect(tokenViolations(decl(`var(${name})`))).toEqual([`banned var ${name}: color: var(${name})`]);
        expect(flagged(`rgba(var(${name}), .5)`)).toBe(true);
    });

    test.each([
        '--button-bg-rgb', '--mention-bg-rgb', '--error-text-rgb', '--new-message-separator-rgb',
        '--sp-text-base-rgb', '--sp-nav-text-rgb',
        '--sidebar-text-hover-bg', '--sidebar-text-active-border', '--sidebar-text-active-color',
    ])('allowed %s passes, bare and inside rgba()', (name) => {
        expect(tokenViolations(decl(`var(${name})`))).toEqual([]);
        expect(tokenViolations(decl(`rgba(var(${name}), .5)`))).toEqual([]);
    });

    // --sidebar-text-hover-bg-rgb exists (src/sass/base/_css_variables.scss). ADR-053 allows
    // --sidebar-text-hover-bg "and their -rgb forms", so it passes.
    test('--sidebar-text-hover-bg-rgb passes (the -rgb form of an allowed var)', () => {
        expect(tokenViolations(decl('rgba(var(--sidebar-text-hover-bg-rgb), .5)'))).toEqual([]);
    });

    test('-rgb is stripped only as a suffix: alpha variants of banned bases stay banned with -rgb', () => {
        expect(flagged('var(--sidebar-text-08-rgb)')).toBe(true);
        expect(flagged('var(--rgb-sidebar-text)')).toBe(false);
    });

    test('the --button-bg-rgb exception does not extend to --button-bg or --button-color-rgb', () => {
        expect(flagged('var(--button-bg)')).toBe(true);
        expect(flagged('var(--button-color-rgb)')).toBe(true);
    });

    test('alpha pattern needs digits only after the base name', () => {
        expect(flagged('var(--sidebar-text-active-border)')).toBe(false);
        expect(flagged('var(--center-channel-color-8)')).toBe(true);
    });

    test('hsl()/hsla() with a var() argument is not a literal', () => {
        expect(tokenViolations(decl('hsl(var(--x))'))).toEqual([]);
        expect(tokenViolations(decl('hsla(var(--sp-x), .5)'))).toEqual([]);
    });

    test.each([
        'hsla(.5turn, 50%, 50%, .5)',
        'hsl( 210 50% 40% )',
        'HSL(210, 50%, 40%)',
        '0 1px 2px hsla(0, 0%, 0%, .2)',
    ])('literal hsl/hsla flagged: %s', (value) => {
        expect(flagged(value)).toBe(true);
    });
});

describe('declsFor edge: exact selector matching', () => {
    const css = [
        '.a { color: red; }',
        '.a .b { color: green; }',
        '.ab { color: blue; }',
        '.a.b { color: teal; }',
        '.a > .c { color: navy; }',
        '.x, .a { margin: 0; }',
        '.x,.a{ padding: 0; }',
        '@media (max-width: 10px) { .a { color: pink; } }',
        '@supports (display: grid) { .x, .a { gap: 1px; } }',
    ].join('\n');

    test('.a does not match .a .b, .ab, .a.b or .a > .c', () => {
        const values = declsFor(css, '.a').map((d) => d.value);
        expect(values).not.toContain('green');
        expect(values).not.toContain('blue');
        expect(values).not.toContain('teal');
        expect(values).not.toContain('navy');
    });

    test('.a matches inside .x, .a, with or without spaces', () => {
        expect(declsFor(css, '.a')).toEqual([
            {prop: 'color', value: 'red'},
            {prop: 'margin', value: '0'},
            {prop: 'padding', value: '0'},
        ]);
    });

    test('ignores @media and @supports copies by default and includes them when asked', () => {
        expect(declsFor(css, '.a').map((d) => d.value)).not.toContain('pink');
        expect(declsFor(css, '.a', true).map((d) => d.value)).toEqual(['red', '0', '0', 'pink', '1px']);
    });

    test('descendant selector matched only by its full text', () => {
        expect(declsFor(css, '.a .b')).toEqual([{prop: 'color', value: 'green'}]);
        expect(declsFor(css, '.b')).toEqual([]);
    });

    test('empty css and empty selector return nothing', () => {
        expect(declsFor('', '.a')).toEqual([]);
        expect(declsFor(css, '')).toEqual([]);
    });
});

describe('compileScss edge', () => {
    let dir: string;

    beforeAll(() => {
        dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-scss-edge-'));
    });

    afterAll(() => {
        fs.rmSync(dir, {recursive: true, force: true});
    });

    test('resolves @use "utils/functions" through the src/sass load path', () => {
        const file = path.join(dir, 'uses_functions.scss');
        fs.writeFileSync(file, '@use "utils/functions";\n.a { color: functions.v(button-bg); }\n');
        const css = compileScss(file);
        expect(declsFor(css, '.a')).toEqual([{prop: 'color', value: 'var(--button-bg)'}]);
    });

    test('compiles a real repo source file', () => {
        const real = path.resolve(__dirname, '../base/_sp_tokens.scss');
        expect(compileScss(real)).toContain('--sp-focus');
    });

    test('a missing @use target throws (no silent empty css)', () => {
        const file = path.join(dir, 'bad_use.scss');
        fs.writeFileSync(file, '@use "utils/does_not_exist";\n.a { color: red; }\n');
        expect(() => compileScss(file)).toThrow(/does_not_exist|find/i);
    });

    test('a missing file throws an error that names the file', () => {
        const missing = path.join(dir, 'nope_missing.scss');
        expect(() => compileScss(missing)).toThrow(/nope_missing/);
    });
});
