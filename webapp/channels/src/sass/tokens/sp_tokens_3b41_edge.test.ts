// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {compileScss} from '../restyle/sp_scss_test_utils';

// Edge cases for 3b.4.1 (token additions), from docs/plans/phase-3b-restyle.md §2, §8.9, §8.11 and
// ADR-053/ADR-056. Everything reads the generated _sp_tokens.scss as text; nothing calls the generator.

const generatedPath = path.resolve(__dirname, '../base/_sp_tokens.scss');
const generated = fs.readFileSync(generatedPath, 'utf8').replace(/\r\n/g, '\n');

type Block = {selector: string; decls: Map<string, string>; keys: string[]};

// Top-level `selector { decls }` blocks of the flat generated file (no nesting there).
function parseBlocks(text: string): Block[] {
    const body = text.replace(/^\s*\/\/.*$/gm, '');
    const out: Block[] = [];
    for (const m of body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = m[1].trim().replace(/\s+/g, ' ');
        const keys: string[] = [];
        const decls = new Map<string, string>();
        for (const d of m[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
            keys.push(d[1]);
            decls.set(d[1], d[2].trim());
        }
        out.push({selector, decls, keys});
    }
    return out;
}

const blocks = parseBlocks(generated);
const themeBlock = (theme: string) => {
    const b = blocks.find((x) => x.selector.split(',').map((s) => s.trim()).includes(`html[data-sp-theme="${theme}"]`));
    if (!b) {
        throw new Error(`no block for ${theme}`);
    }
    return b;
};
const THEMES = ['light', 'dark', 'custom-light', 'custom-dark'];
const BUILT_IN = ['light', 'dark'];
const CUSTOM = ['custom-light', 'custom-dark'];
const NEW_PER_THEME = ['--sp-modal-overlay', '--sp-button-hover', '--sp-button-pressed', '--sp-focus'];

// Independent recomputation of the 12% white/black mix (task brief: round(c + (255-c)*.12) and round(c*.88)).
const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (cs: number[]) => '#' + cs.map((c) => c.toString(16).padStart(2, '0')).join('').toUpperCase();
const towardWhite = (hex: string, pct: number) => toHex(channels(hex).map((c) => Math.round(c + ((255 - c) * pct))));
const towardBlack = (hex: string, pct: number) => toHex(channels(hex).map((c) => Math.round(c * (1 - pct))));

describe('3b.4.1 edge: block structure', () => {
    test('the file has exactly one :root-only block and four theme blocks', () => {
        expect(blocks.filter((b) => b.selector === ':root')).toHaveLength(1);
        for (const t of THEMES) {
            expect(themeBlock(t).keys.length).toBeGreaterThan(0);
        }
    });

    test('all four data-sp-theme blocks have exactly the same key set, in the same order', () => {
        const ref = themeBlock('light').keys;
        for (const t of THEMES) {
            expect(themeBlock(t).keys).toEqual(ref);
        }
    });

    test('no theme block declares a key twice', () => {
        for (const t of THEMES) {
            const keys = themeBlock(t).keys;
            expect(new Set(keys).size).toBe(keys.length);
        }
    });

    test.each(NEW_PER_THEME)('%s is declared in every theme block', (key) => {
        for (const t of THEMES) {
            expect(themeBlock(t).decls.get(key)).toBeTruthy();
        }
    });

    test.each(NEW_PER_THEME)('%s is not in any :root-only (shared) block', (key) => {
        for (const b of blocks.filter((x) => x.selector === ':root')) {
            expect(b.decls.has(key)).toBe(false);
        }
    });

    test('the light block is the :root default too, so a page without data-sp-theme gets --sp-focus', () => {
        expect(themeBlock('light').selector.split(',').map((s) => s.trim())).toContain(':root');
    });
});

describe('3b.4.1 edge: built-in themes hold literals only (§8.11, ADR-056)', () => {
    test.each(BUILT_IN)('%s: new tokens use no var() and no color-mix', (t) => {
        for (const key of NEW_PER_THEME) {
            const v = themeBlock(t).decls.get(key)!;
            expect(v).not.toMatch(/color-mix/i);
            expect(v).not.toMatch(/var\(/);
        }
    });

    test('no color-mix anywhere in the light or dark block (not only the new keys)', () => {
        for (const t of BUILT_IN) {
            for (const v of themeBlock(t).decls.values()) {
                expect(v).not.toMatch(/color-mix/i);
            }
        }
    });

    test('light hover/pressed reuse the primary ramp hexes #3575DE/#1C52AB', () => {
        const light = themeBlock('light').decls;
        expect(light.get('--sp-button-hover')).toBe('#3575DE');
        expect(light.get('--sp-button-pressed')).toBe('#1C52AB');
        const root = blocks.find((b) => b.selector === ':root')!.decls;
        expect(light.get('--sp-button-hover')).toBe(root.get('--sp-primary-hover'));
        expect(light.get('--sp-button-pressed')).toBe(root.get('--sp-primary-pressed'));
    });

    test('dark hover/pressed equal an independent 12% white/black mix of #5190EC', () => {
        const dark = themeBlock('dark').decls;
        expect(towardWhite('#5190EC', 0.12)).toBe('#669DEE');
        expect(towardBlack('#5190EC', 0.12)).toBe('#477FD0');
        expect(dark.get('--sp-button-hover')).toBe(towardWhite('#5190EC', 0.12));
        expect(dark.get('--sp-button-pressed')).toBe(towardBlack('#5190EC', 0.12));
    });

    test('dark hover is lighter and pressed darker than the base, channel by channel', () => {
        const dark = themeBlock('dark').decls;
        const base = channels('#5190EC');
        channels(dark.get('--sp-button-hover')!).forEach((c, i) => expect(c).toBeGreaterThanOrEqual(base[i]));
        channels(dark.get('--sp-button-pressed')!).forEach((c, i) => expect(c).toBeLessThanOrEqual(base[i]));
    });

    test('built-in hexes are 6-digit uppercase #RRGGBB', () => {
        for (const t of BUILT_IN) {
            for (const key of ['--sp-focus', '--sp-button-hover', '--sp-button-pressed']) {
                expect(themeBlock(t).decls.get(key)).toMatch(/^#[0-9A-F]{6}$/);
            }
        }
    });

    test('built-in --sp-focus is the #5190EC hex in both light and dark', () => {
        expect(themeBlock('light').decls.get('--sp-focus')).toBe('#5190EC');
        expect(themeBlock('dark').decls.get('--sp-focus')).toBe('#5190EC');
    });
});

describe('3b.4.1 edge: modal overlay alpha per theme', () => {
    const alpha = (v: string) => {
        const m = v.match(/^rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*([\d.]+)\s*\)$/);
        return m ? parseFloat(m[1]) : NaN;
    };

    test.each([['light', 0.4], ['custom-light', 0.4], ['dark', 0.6], ['custom-dark', 0.6]])('%s overlay is black at %s', (t, a) => {
        expect(alpha(themeBlock(t as string).decls.get('--sp-modal-overlay')!)).toBeCloseTo(a as number, 5);
    });
});

describe('3b.4.1 edge: custom themes derive from the theme slots (§8.9, §8.11)', () => {
    test.each(CUSTOM)('%s: hover/pressed use color-mix of --sp-primary with white/black 12%%', (t) => {
        const d = themeBlock(t).decls;
        expect(d.get('--sp-button-hover')).toBe('color-mix(in srgb, var(--sp-primary), white 12%)');
        expect(d.get('--sp-button-pressed')).toBe('color-mix(in srgb, var(--sp-primary), black 12%)');
    });

    test.each(CUSTOM)('%s: --sp-focus follows var(--button-bg)', (t) => {
        expect(themeBlock(t).decls.get('--sp-focus')).toBe('var(--button-bg)');
    });

    test.each(CUSTOM)('%s: derived tokens carry no hex', (t) => {
        const d = themeBlock(t).decls;
        for (const key of ['--sp-focus', '--sp-button-hover', '--sp-button-pressed']) {
            expect(d.get(key)).not.toMatch(/#[0-9a-f]{3,8}\b/i);
        }
    });
});

describe('3b.4.1 edge: shared tokens', () => {
    const root = () => blocks.find((b) => b.selector === ':root')!.decls;

    test.each([
        ['--sp-tooltip-text', '#FFFFFF'],
        ['--sp-error-text', 'var(--error-text)'],
        ['--sp-mention-bg', 'var(--mention-bg)'],
        ['--sp-nav-active', 'var(--sidebar-text-active-border)'],
    ])('%s is %s in the :root shared block', (k, v) => {
        expect(root().get(k)).toBe(v);
    });

    test('--sp-tooltip-chip is white at alpha .1', () => {
        expect(root().get('--sp-tooltip-chip')!.replace(/\s+/g, '')).toMatch(/^rgba\(255,255,255,0?\.1\)$/);
    });

    test.each(['--sp-tooltip-text', '--sp-tooltip-chip', '--sp-error-text', '--sp-mention-bg', '--sp-nav-active'])('%s is declared once in the whole file', (k) => {
        expect(generated.match(new RegExp(`^\\s*${k}\\s*:`, 'gm'))).toHaveLength(1);
    });
});

describe('3b.4.1 edge: custom theme in jsdom', () => {
    let style: HTMLStyleElement;
    const html = document.documentElement;

    beforeAll(() => {
        style = document.createElement('style');
        style.textContent = compileScss(generatedPath);
        document.head.appendChild(style);
    });

    afterAll(() => {
        style.remove();
        html.removeAttribute('data-sp-theme');
        html.style.removeProperty('--button-bg');
    });

    // jsdom does not resolve var(), so the computed value is the declared form, not #ff0000. A real browser
    // would resolve it to the inline --button-bg; here we can only prove the custom block wins the cascade.
    test('custom-dark: --sp-focus is the declared var(--button-bg) form and --button-bg is the inline value', () => {
        html.setAttribute('data-sp-theme', 'custom-dark');
        html.style.setProperty('--button-bg', '#ff0000');
        const cs = window.getComputedStyle(html);
        expect(cs.getPropertyValue('--sp-focus').trim()).toBe('var(--button-bg)');
        expect(cs.getPropertyValue('--button-bg').trim()).toBe('#ff0000');
        expect(cs.getPropertyValue('--sp-modal-overlay').replace(/\s+/g, '')).toMatch(/^rgba\(0,0,0,0?\.6\)$/);
    });

    test('dark: --sp-focus is the literal hex (built-in block wins over the :root light default)', () => {
        html.setAttribute('data-sp-theme', 'dark');
        const cs = window.getComputedStyle(html);
        expect(cs.getPropertyValue('--sp-focus').trim()).toBe('#5190EC');
        expect(cs.getPropertyValue('--sp-button-hover').trim()).toBe('#669DEE');
    });

    test('no data-sp-theme: the :root light default applies', () => {
        html.removeAttribute('data-sp-theme');
        const cs = window.getComputedStyle(html);
        expect(cs.getPropertyValue('--sp-button-hover').trim()).toBe('#3575DE');
        expect(cs.getPropertyValue('--sp-focus').trim()).toBe('#5190EC');
    });
});
