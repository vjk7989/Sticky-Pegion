// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';

const decl = (value: string, prop = 'color') => [{prop, value}];

describe('compileScss', () => {
    test('compiles a file that imports from src/sass', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-scss-'));
        const file = path.join(dir, 'a.scss');
        fs.writeFileSync(file, '@use "sass:math";\n.a { width: math.div(10px, 2); .b { color: red; } }\n');
        expect(compileScss(file)).toContain('.a .b');
        fs.rmSync(dir, {recursive: true, force: true});
    });
});

describe('declsFor', () => {
    const css = '.a { color: red; .x { top: 0; } }\n.a, .b { margin: 0; }\n.a-b { left: 1px; }\n@media (min-width: 1px) { .a { color: blue; } }';

    test('matches the exact selector, including inside a selector list', () => {
        expect(declsFor(css, '.a')).toEqual([{prop: 'color', value: 'red'}, {prop: 'margin', value: '0'}]);
        expect(declsFor(css, '.b')).toEqual([{prop: 'margin', value: '0'}]);
    });

    test('skips at-rule children unless asked', () => {
        expect(declsFor(css, '.a', true).map((d) => d.value)).toEqual(['red', '0', 'blue']);
    });

    test('returns nothing for an unknown selector', () => {
        expect(declsFor(css, '.nope')).toEqual([]);
    });
});

describe('tokenViolations: flagged', () => {
    test('hex', () => {
        expect(tokenViolations(decl('#fff'))).toHaveLength(1);
        expect(tokenViolations(decl('1px solid #1C58D9'))).toHaveLength(1);
    });

    test('rgb() and rgba() with literal numbers', () => {
        expect(tokenViolations(decl('rgb(0, 0, 0)'))).toHaveLength(1);
        expect(tokenViolations(decl('rgba(255, 255, 255, .1)'))).toHaveLength(1);
    });

    test.each([
        '--center-channel-bg', '--sidebar-bg', '--sidebar-teambar-bg', '--button-bg', '--button-color', '--link-color',
        '--online-indicator', '--away-indicator', '--dnd-indicator', '--center-channel-color', '--center-channel-color-rgb',
        '--center-channel-color-08', '--sidebar-text', '--sidebar-text-rgb', '--radius-s', '--elevation-3',
    ])('banned var %s', (name) => {
        expect(tokenViolations(decl(`var(${name})`))).toHaveLength(1);
    });

    test('banned -rgb var inside rgba()', () => {
        expect(tokenViolations(decl('rgba(var(--center-channel-color-rgb), 0.5)'))).toHaveLength(1);
        expect(tokenViolations(decl('rgba(var(--sidebar-text-rgb), 0.5)'))).toHaveLength(1);
    });

    test('unresolved v() and functions.v()', () => {
        expect(tokenViolations(decl('v(button-bg)'))).toHaveLength(1);
        expect(tokenViolations(decl('functions.v(button-bg)'))).toHaveLength(1);
    });

    test('sass variable', () => {
        expect(tokenViolations(decl('$blue'))).toHaveLength(1);
    });
});

describe('tokenViolations: allowed', () => {
    test.each([
        '--sidebar-text-active-border', '--sidebar-text-active-color', '--sidebar-unread-text', '--sidebar-header-bg',
        '--sidebar-header-text-color', '--mention-bg', '--mention-color', '--mention-highlight-bg', '--mention-highlight-link',
        '--new-message-separator', '--error-text', '--sidebar-text-hover-bg', '--button-bg-rgb', '--mention-bg-rgb',
        '--error-text-rgb', '--sp-primary', '--sp-panel-bg', '--sp-radius-4', '--sp-shadow-popup',
    ])('var %s', (name) => {
        expect(tokenViolations(decl(`var(${name})`))).toEqual([]);
    });

    test('rgba(var(--x-rgb), a) when --x-rgb is allowed or a --sp token', () => {
        expect(tokenViolations(decl('rgba(var(--button-bg-rgb), 0.08)'))).toEqual([]);
        expect(tokenViolations(decl('rgba(var(--error-text-rgb), 0.1)'))).toEqual([]);
        expect(tokenViolations(decl('rgba(var(--sp-text-base-rgb), 0.08)'))).toEqual([]);
        expect(tokenViolations(decl('rgba(var(--sp-nav-text-rgb), 0.04)'))).toEqual([]);
    });

    test('var( is not mistaken for v(', () => {
        expect(tokenViolations(decl('rgba(var(--sp-text-base-rgb), .5)'))).toEqual([]);
    });

    test('plain values', () => {
        expect(tokenViolations([{prop: 'padding', value: '4px 8px'}, {prop: 'color', value: 'transparent'}, {prop: 'top', value: 'calc(100% - 4px)'}])).toEqual([]);
    });
});
