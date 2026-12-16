// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.7.22 edge cases: MenuItem rows are 32px (min, not fixed) and destructive
// text uses --sp-danger-text in every non-hover state, with hover unchanged.

import fs from 'fs';
import path from 'path';

import React from 'react';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import {WithTestMenuContext} from './menu_context_test';
import {MenuItem} from './menu_item';

const menuItemSource = fs.readFileSync(path.join(__dirname, 'menu_item.tsx'), 'utf8');
const tokensScss = fs.readFileSync(path.join(__dirname, '..', '..', 'sass', 'base', '_sp_tokens.scss'), 'utf8');

function renderMenuItem(props: React.ComponentProps<typeof MenuItem>) {
    return renderWithContext(
        <WithTestMenuContext>
            <MenuItem {...props}/>
        </WithTestMenuContext>,
    );
}

// All CSS emotion injected into the document, flattened to one string.
function injectedCss(): string {
    const fromTags = Array.from(document.querySelectorAll('style')).map((s) => s.textContent || '').join('\n');
    const fromSheets: string[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
        try {
            for (const rule of Array.from(sheet.cssRules)) {
                fromSheets.push(rule.cssText);
            }
        } catch {
            // ignore unreadable sheets
        }
    }
    return fromTags + '\n' + fromSheets.join('\n');
}

// The generated style class applied to the rendered row (the one paired with .MuiMenuItem-root in the CSS).
function emotionClass(el: HTMLElement): string {
    const css = injectedCss();
    const cls = Array.from(el.classList).find((c) => !c.startsWith('Mui') && css.includes(`.${c}.MuiMenuItem-root`));
    if (!cls) {
        throw new Error('row has no emotion class: ' + el.className);
    }
    return cls;
}

// Declarations of every rule whose selector list contains `.<cls>.MuiMenuItem-root<suffix>` exactly.
function declarationsFor(cls: string, suffix: string): string[] {
    const css = injectedCss();
    const wanted = `.${cls}.MuiMenuItem-root${suffix}`.replace(/\s+/g, ' ');
    const out: string[] = [];
    const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
    let m;
    while ((m = ruleRe.exec(css)) !== null) {
        const selectors = m[1].split(',').map((s) => s.trim().replace(/\s+/g, ' '));
        if (selectors.includes(wanted)) {
            out.push(m[2]);
        }
    }
    return out;
}

function prop(decls: string[], name: string): string | undefined {
    let value: string | undefined;
    for (const d of decls) {
        for (const part of d.split(';')) {
            const idx = part.indexOf(':');
            if (idx === -1) {
                continue;
            }
            if (part.slice(0, idx).trim() === name) {
                value = part.slice(idx + 1).replace(/\s+/g, '');
            }
        }
    }
    return value;
}

// Declaration values are compared with whitespace removed (the injected CSS drops it inside rgba()).
const v = (value: string) => value.replace(/\s+/g, '');

// --- contrast helpers (WCAG 2.x) ---
function tokenIn(block: string, name: string): string {
    const m = new RegExp(`--${name}:\\s*([^;]+);`).exec(block);
    if (!m) {
        throw new Error(`token --${name} not found`);
    }
    return m[1].trim();
}

function themeBlock(selector: RegExp): string {
    const m = selector.exec(tokensScss);
    if (!m) {
        throw new Error('theme block not found: ' + selector);
    }
    const start = m.index + m[0].length;
    return tokensScss.slice(start, tokensScss.indexOf('}', start));
}

function luminance(hex: string): number {
    const h = hex.replace('#', '');
    const channels = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
    return (0.2126 * channels[0]) + (0.7152 * channels[1]) + (0.0722 * channels[2]);
}

function contrast(a: string, b: string): number {
    const la = luminance(a);
    const lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const destructiveLabels = (
    <>
        <span>{'Delete channel'}</span>
        <span>{'This cannot be undone'}</span>
    </>
);

describe('MenuItem 3b.7.22 edge cases', () => {
    describe('row height (AC1)', () => {
        test('single-line row: minHeight is the 32 token and no fixed height is set', () => {
            renderMenuItem({labels: <span>{'Item'}</span>});
            const row = screen.getByRole('menuitem');
            const decls = declarationsFor(emotionClass(row), '');

            expect(prop(decls, 'min-height')).toBe(v('var(--sp-control-height-32)'));
            expect(prop(decls, 'height')).toBeUndefined();
            expect(prop(decls, 'max-height')).toBeUndefined();
            expect(window.getComputedStyle(row).height).toBe('');
        });

        test('two-line row (secondary label) is not clipped: min-height only, items align to the top', () => {
            renderMenuItem({labels: destructiveLabels});
            const row = screen.getByRole('menuitem');
            const decls = declarationsFor(emotionClass(row), '');

            expect(prop(decls, 'min-height')).toBe(v('var(--sp-control-height-32)'));
            expect(prop(decls, 'height')).toBeUndefined();
            expect(prop(decls, 'max-height')).toBeUndefined();
            expect(prop(decls, 'overflow')).toBeUndefined();
            expect(prop(decls, 'align-items')).toBe(v('flex-start'));

            // the label column has no fixed height either
            const labelDecls = declarationsFor(emotionClass(row), '>.label-elements');
            expect(prop(labelDecls, 'height')).toBeUndefined();
            expect(prop(labelDecls, 'max-height')).toBeUndefined();
        });

        test('the 32 token is defined as 32px in _sp_tokens.scss', () => {
            expect(tokenIn(tokensScss, 'sp-control-height-32')).toBe('32px');
        });

        test('source no longer carries the old 36px row height', () => {
            expect(menuItemSource).not.toMatch(/minHeight:\s*'36px'/);
        });
    });

    describe('destructive colour in non-hover states (AC2)', () => {
        test('exactly 5 places use --sp-danger-text and --error-text is left only on the hover/focus backgrounds', () => {
            expect(menuItemSource.match(/var\(--sp-danger-text\)/g)).toHaveLength(5);

            const errorTextLines = menuItemSource.split('\n').filter((l) => l.includes("'var(--error-text)'"));
            expect(errorTextLines).toHaveLength(2);
            for (const line of errorTextLines) {
                expect(line).toMatch(/backgroundColor:/);
            }
        });

        test('row, leading element, trailing elements, primary and secondary label all use --sp-danger-text', () => {
            renderMenuItem({
                labels: destructiveLabels,
                isDestructive: true,
                leadingElement: <i className='icon-trash-can-outline'/>,
                trailingElements: <span>{'Ctrl+D'}</span>,
            });
            const cls = emotionClass(screen.getByRole('menuitem'));

            expect(prop(declarationsFor(cls, ''), 'color')).toBe(v('var(--sp-danger-text)'));
            expect(prop(declarationsFor(cls, '>.leading-element'), 'color')).toBe(v('var(--sp-danger-text)'));
            expect(prop(declarationsFor(cls, '>.trailing-elements'), 'color')).toBe(v('var(--sp-danger-text)'));
            expect(prop(declarationsFor(cls, '>.label-elements>:last-child'), 'color')).toBe(v('var(--sp-danger-text)'));
            expect(prop(declarationsFor(cls, '>.label-elements>:first-child'), 'color')).toBe(v('var(--sp-danger-text)'));
            expect(prop(declarationsFor(cls, '>.label-elements>:only-child'), 'color')).toBe(v('var(--sp-danger-text)'));
        });

        test('destructive + selected keeps --sp-danger-text', () => {
            renderMenuItem({labels: <span>{'Delete'}</span>, isDestructive: true, selected: true});
            const row = screen.getByRole('menuitem');
            expect(row).toHaveClass('Mui-selected');
            expect(window.getComputedStyle(row).color).toBe('var(--sp-danger-text)');
        });

        test('destructive + disabled resolves to a token colour, not a literal', () => {
            renderMenuItem({labels: <span>{'Delete'}</span>, isDestructive: true, disabled: true});
            const row = screen.getByRole('menuitem');
            expect(row).toHaveClass('Mui-disabled');
            const decls = declarationsFor(emotionClass(row), '.Mui-disabled');
            expect(prop(decls, 'color')).toBe(v('rgba(var(--center-channel-color-rgb), 0.32)'));

            // the label keeps its own token colour
            expect(prop(declarationsFor(emotionClass(row), '>.label-elements>:only-child'), 'color')).toBe(v('var(--sp-danger-text)'));
        });

        test('destructive + focus-visible keeps the solid red background with white text', () => {
            renderMenuItem({labels: <span>{'Delete'}</span>, isDestructive: true});
            const cls = emotionClass(screen.getByRole('menuitem'));
            const decls = declarationsFor(cls, '.Mui-focusVisible');
            expect(prop(decls, 'background-color')).toBe(v('var(--error-text)'));
            expect(prop(decls, 'color')).toBe(v('var(--button-color)'));
            expect(prop(declarationsFor(cls, '.Mui-focusVisible .leading-element'), 'color')).toBe(v('var(--button-color)'));
            expect(prop(declarationsFor(cls, '.Mui-focusVisible .label-elements>:first-child'), 'color')).toBe(v('var(--button-color)'));
        });

        test('no literal colours (hex or numeric rgb) in the styled MenuItem block', () => {
            const start = menuItemSource.indexOf('export const MenuItemStyled');
            const end = menuItemSource.indexOf('function isCorrectKeyPressedOnMenuItem');
            const block = menuItemSource.slice(start, end);
            expect(block).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
            expect(block).not.toMatch(/rgba?\(\s*\d/);
        });
    });

    describe('--sp-danger-text contrast on --sp-popup (edge)', () => {
        const themes: Array<[string, RegExp]> = [
            ['light', /:root,\s*html\[data-sp-theme="light"\]\s*\{/],
            ['dark', /html\[data-sp-theme="dark"\]\s*\{/],
        ];

        test.each(themes)('%s theme reaches at least 4.5:1', (_name, selector) => {
            const block = themeBlock(selector);
            const danger = tokenIn(block, 'sp-danger-text');
            const popup = tokenIn(block, 'sp-popup');
            expect(danger).toMatch(/^#[0-9a-fA-F]{6}$/);
            expect(popup).toMatch(/^#[0-9a-fA-F]{6}$/);
            expect(contrast(danger, popup)).toBeGreaterThanOrEqual(4.5);
        });
    });

    describe('hover state unchanged (AC3)', () => {
        test('destructive hover: solid --error-text background, --button-color text on row, icons and labels', () => {
            renderMenuItem({labels: destructiveLabels, isDestructive: true, leadingElement: <i/>, trailingElements: <span>{'x'}</span>});
            const cls = emotionClass(screen.getByRole('menuitem'));
            const hover = declarationsFor(cls, ':hover');
            expect(prop(hover, 'background-color')).toBe(v('var(--error-text)'));
            expect(prop(hover, 'color')).toBe(v('var(--button-color)'));
            expect(prop(declarationsFor(cls, ':hover .leading-element'), 'color')).toBe(v('var(--button-color)'));
            expect(prop(declarationsFor(cls, ':hover .trailing-elements'), 'color')).toBe(v('var(--button-color)'));
            expect(prop(declarationsFor(cls, ':hover .label-elements>:last-child'), 'color')).toBe(v('var(--button-color)'));
            expect(prop(declarationsFor(cls, ':hover .label-elements>:first-child'), 'color')).toBe(v('var(--button-color)'));
        });
    });

    describe('non-destructive items unaffected (edge)', () => {
        test('colours match the pre-change values; only the row height moved to the 32 token', () => {
            renderMenuItem({labels: destructiveLabels, leadingElement: <i/>, trailingElements: <span>{'x'}</span>});
            const cls = emotionClass(screen.getByRole('menuitem'));
            const root = declarationsFor(cls, '');

            expect(prop(root, 'color')).toBe(v('var(--center-channel-color)'));
            expect(prop(root, 'min-height')).toBe(v('var(--sp-control-height-32)'));
            expect(prop(root, 'padding')).toBe(v('6px 20px'));
            expect(prop(declarationsFor(cls, '>.leading-element'), 'color')).toBe(v('rgba(var(--center-channel-color-rgb), 0.64)'));
            expect(prop(declarationsFor(cls, '>.trailing-elements'), 'color')).toBe(v('rgba(var(--center-channel-color-rgb), 0.75)'));
            expect(prop(declarationsFor(cls, '>.label-elements>:last-child'), 'color')).toBe(v('rgba(var(--center-channel-color-rgb), 0.75)'));
            expect(prop(declarationsFor(cls, '>.label-elements>:first-child'), 'color')).toBe(v('var(--center-channel-color)'));

            const hover = declarationsFor(cls, ':hover');
            expect(prop(hover, 'background-color')).toBe(v('rgba(var(--center-channel-color-rgb), 0.08)'));
        });

        test('non-destructive row never references --sp-danger-text', () => {
            renderMenuItem({labels: destructiveLabels, leadingElement: <i/>, trailingElements: <span>{'x'}</span>});
            const cls = emotionClass(screen.getByRole('menuitem'));
            const css = injectedCss().split('}').filter((r) => r.includes(`.${cls}`)).join('}');
            expect(css).not.toContain('--sp-danger-text');
        });
    });

    // menu_item.tsx:308 fix: the destructive active/expanded background used to emit
    // 'background-color: background-color: rgba(...)'.
    test('destructive active/expanded row has a valid background-color with no doubled property name', () => {
        renderMenuItem({labels: <span>{'Delete'}</span>, isDestructive: true});
        const cls = emotionClass(screen.getByRole('menuitem'));

        for (const suffix of ['.Mui-active', '[aria-expanded="true"]']) {
            const decls = declarationsFor(cls, suffix);
            expect(decls.length).toBeGreaterThan(0);
            expect(prop(decls, 'background-color')).toBe(v('rgba(var(--error-text-color-rgb), 0.16)'));
            for (const d of decls) {
                expect(d).not.toMatch(/background-color\s*:\s*background-color/);
            }
        }
    });

    test('non-destructive active/expanded background is unchanged', () => {
        renderMenuItem({labels: <span>{'Item'}</span>});
        const cls = emotionClass(screen.getByRole('menuitem'));
        expect(prop(declarationsFor(cls, '.Mui-active'), 'background-color')).toBe(v('rgba(var(--button-bg-rgb), 0.08)'));
    });
});
