// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

// 3b.7.2: System Console form fields and data grid follow the dark tokens (ADR-053).
const srcDir = path.resolve(__dirname, '../..');
const consoleScss = fs.readFileSync(path.join(srcDir, 'sass', 'routes', '_admin-console.scss'), 'utf8');
const gridScss = fs.readFileSync(path.join(srcDir, 'components', 'admin_console', 'data_grid', 'data_grid.scss'), 'utf8');

const start = consoleScss.indexOf('    .form-control {');
const block = consoleScss.slice(start, consoleScss.indexOf('.placeholder-text', start));

describe('console form-control', () => {
    test.each([
        ['height: var(--sp-control-height-32);'],
        ['border: 1px solid var(--sp-border);'],
        ['background-color: transparent;'],
        ['color: var(--sp-text-caption);'],
        ['border-color: var(--sp-focus);'],
        ['box-shadow: none;'],
        ['background-color: var(--sp-hover);'],
    ])('has %s', (decl) => {
        expect(block).toContain(decl);
    });

    test('no literal glow, hex or Sass colour variable', () => {
        expect(block).not.toMatch(/#[0-9a-f]{3,6}\b|rgba?\(|variables\.\$/i);
    });

    test('disabled and readonly selectors share the hover background', () => {
        expect(block).toMatch(/&\.disabled,\s*&\[disabled\],\s*&\[readonly\] \{\s*background-color: var\(--sp-hover\)/);
    });
});

describe('data grid', () => {
    test('no #fff backgrounds', () => {
        expect(gridScss).not.toMatch(/#fff\b/i);
    });

    test('customTable and odd rows use the panel token', () => {
        expect(gridScss).toMatch(/&\.customTable \{\s*padding: 0;\s*background: var\(--sp-panel-bg\);/);
        expect(gridScss).toMatch(/nth-child\(odd\) \{\s*background: var\(--sp-panel-bg\);/);
    });
});

describe('data grid literals', () => {
    test('no $white, #fff or black rgba', () => {
        expect(gridScss).not.toMatch(/\$white/);
        expect(gridScss).not.toMatch(/#fff\b/i);
        expect(gridScss).not.toMatch(/rgba\(0,\s*0,\s*0/);
    });
});

describe('console placeholder', () => {
    test('placeholder-text uses the placeholder token', () => {
        const i = consoleScss.indexOf('.placeholder-text', start);
        expect(consoleScss.slice(i, i + 80)).toContain('color: var(--sp-text-placeholder);');
    });
});
