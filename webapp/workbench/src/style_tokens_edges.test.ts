// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'fs';
import path from 'path';

import * as mod from './style_tokens';
import {sp} from './style_tokens';

const SRC_DIR = __dirname;
const TOKENS_SOURCE = fs.readFileSync(path.join(SRC_DIR, 'style_tokens.ts'), 'utf8');
const SCSS = fs.readFileSync(path.resolve(SRC_DIR, '../../channels/src/sass/base/_sp_tokens.scss'), 'utf8');

const VALUE_RE = /^var\(--sp-[a-z0-9-]+\)$/;
const THEMES = ['light', 'dark', 'custom-light', 'custom-dark'] as const;

type Decls = Map<string, string>;

// Split _sp_tokens.scss into the shared `:root {}` block and one block per theme.
function parseScss(text: string): {shared: Decls; themes: Record<string, Decls>} {
    const shared: Decls = new Map();
    const themes: Record<string, Decls> = {};
    const blockRe = /([^{}]+)\{([^{}]*)\}/g;
    let m: RegExpExecArray | null;
    while ((m = blockRe.exec(text)) !== null) {
        const selector = m[1].replace(/\/\/[^\n]*/g, '').trim();
        const decls: Decls = new Map();
        for (const d of m[2].matchAll(/(--sp-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
            decls.set(d[1], d[2].trim());
        }
        const theme = (/data-sp-theme="([a-z-]+)"/).exec(selector);
        if (theme) {
            themes[theme[1]] = decls;
        } else if (selector === ':root') {
            for (const [k, v] of decls) {
                shared.set(k, v);
            }
        }
    }
    return {shared, themes};
}

const parsed = parseScss(SCSS);

function tokenOf(value: string): string {
    return value.slice(4, -1);
}

function resolve(token: string, theme: string, depth = 0): string | undefined {
    const raw = parsed.themes[theme]?.get(token) ?? parsed.shared.get(token);
    if (raw === undefined || depth > 8) {
        return raw;
    }
    const ref = (/^var\((--sp-[a-z0-9-]+)\)$/).exec(raw);
    return ref ? resolve(ref[1], theme, depth + 1) : raw;
}

function hexToRgb(hex: string): [number, number, number] {
    const h = hex.replace('#', '');
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance(hex: string): number {
    const [r, g, b] = hexToRgb(hex).map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
}

function contrast(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

function listSources(dir: string): string[] {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            out.push(...listSources(full));
        } else if ((/\.tsx?$/).test(entry.name) && !(/\.test\.tsx?$/).test(entry.name) && full !== path.join(SRC_DIR, 'style_tokens.ts')) {
            out.push(full);
        }
    }
    return out;
}

const commentLines = TOKENS_SOURCE.split(/\r?\n/).filter((l) => l.includes('//')).map((l) => l.slice(l.indexOf('//')));
const commentText = commentLines.join('\n');

describe('style_tokens edges: the constant', () => {
    it('exports exactly two bindings, sp and labels, and no helper functions', () => {
        expect(Object.keys(mod).sort()).toEqual(['labels', 'sp']);
        expect(TOKENS_SOURCE).not.toMatch(/\bfunction\b|=>/);
    });

    it('sp is a non-empty plain object of strings only', () => {
        expect(Object.getPrototypeOf(sp)).toBe(Object.prototype);
        const values = Object.values(sp);
        expect(values.length).toBeGreaterThan(0);
        for (const [key, value] of Object.entries(sp)) {
            expect({key, type: typeof value}).toEqual({key, type: 'string'});
        }
    });

    it('is declared `as const`', () => {
        expect(TOKENS_SOURCE).toMatch(/export const sp = \{[\s\S]*\} as const;/);
    });

    it('no value carries a fallback, hex, rgb(a) or color-mix', () => {
        for (const [key, value] of Object.entries(sp)) {
            expect({key, ok: VALUE_RE.test(value)}).toEqual({key, ok: true});
            expect({key, bad: (/,|#|rgba?\(|color-mix|\s/).test(value)}).toEqual({key, bad: false});
        }
    });

    it('the value matcher rejects near-miss shapes (guards against a vacuous check)', () => {
        const rejects = [
            'var(--sp-text, #fff)',
            'var(--sp-Text)',
            'var(--error-text)',
            'var(--sp-)x',
            ' var(--sp-text)',
            'var(--sp-text) ',
            'var(-sp-text)',
            '#205DC2',
            'rgba(var(--sp-text-base-rgb), 0.16)',
            'color-mix(in srgb, var(--sp-primary), white 12%)',
            '',
        ];
        for (const r of rejects) {
            expect({r, ok: VALUE_RE.test(r)}).toEqual({r, ok: false});
        }
        expect(VALUE_RE.test('var(--sp-space-2)')).toBe(true);
    });
});

describe('style_tokens edges: token existence', () => {
    it('scss parser found the shared block and all four theme blocks', () => {
        expect(parsed.shared.size).toBeGreaterThan(0);
        for (const theme of THEMES) {
            expect({theme, found: Boolean(parsed.themes[theme]) && parsed.themes[theme].size > 0}).toEqual({theme, found: true});
        }
    });

    it('every token is declared exactly (not a prefix match) in shared :root or in all four themes', () => {
        for (const [key, value] of Object.entries(sp)) {
            const token = tokenOf(value);
            const inShared = parsed.shared.has(token);
            const inAllThemes = THEMES.every((t) => parsed.themes[t].has(token));
            expect({key, token, defined: inShared || inAllThemes}).toEqual({key, token, defined: true});
        }
    });

    it('every token resolves to a value in every built-in theme', () => {
        for (const [key, value] of Object.entries(sp)) {
            for (const theme of THEMES) {
                expect({key, theme, resolved: resolve(tokenOf(value), theme) !== undefined}).toEqual({key, theme, resolved: true});
            }
        }
    });
});

describe('style_tokens edges: required mappings', () => {
    it.each([
        ['away', '--sp-away', 'var(--away-indicator)'],
        ['mentionBg', '--sp-mention-bg', 'var(--mention-bg)'],
        ['navActive', '--sp-nav-active', 'var(--sidebar-text-active-border)'],
        ['panelBg', '--sp-panel-bg', 'var(--center-channel-bg)'],
        ['primary', '--sp-primary', 'var(--button-bg)'],
    ])('%s -> %s, which is backed by legacy %s', (key, token, legacy) => {
        expect((sp as Record<string, string>)[key]).toBe(`var(${token})`);
        expect(parsed.shared.get(token)).toBe(legacy);
    });

    it('errorText is --sp-danger-text, not --sp-error-text or --sp-error (3b.8.8)', () => {
        expect(sp.errorText).toBe('var(--sp-danger-text)');
        expect(sp.errorText).not.toBe('var(--sp-error-text)');
        expect(sp.errorText).not.toBe('var(--sp-error)');
    });

    it('chipText -> --sp-tooltip-text, a solid white (note 13)', () => {
        expect(sp.chipText).toBe('var(--sp-tooltip-text)');
        expect(parsed.shared.get('--sp-tooltip-text')?.toUpperCase()).toBe('#FFFFFF');
    });

    it('warning / onWarning -> --sp-warning / --sp-on-warning', () => {
        expect(sp.warning).toBe('var(--sp-warning)');
        expect(sp.onWarning).toBe('var(--sp-on-warning)');
    });

    it.each([
        ['text', '--sp-text-content'],
        ['textSecondary', '--sp-text-secondary'],
        ['textTertiary', '--sp-text-tertiary'],
        ['divider', '--sp-divider'],
        ['border', '--sp-border'],
        ['hover', '--sp-hover'],
        ['selected', '--sp-selected'],
    ])('%s -> %s', (key, token) => {
        expect((sp as Record<string, string>)[key]).toBe(`var(${token})`);
    });
});

describe('style_tokens edges: absent keys', () => {
    it.each(['primaryTint', 'awayTint', 'defaultLabel'])('%s is not a key', (key) => {
        expect(Object.prototype.hasOwnProperty.call(sp, key)).toBe(false);
    });

    it('no key or value hints at a tint or label token, except labelDefault', () => {
        for (const [key, value] of Object.entries(sp).filter(([k]) => k !== 'labelDefault')) {
            expect({key, hit: (/tint|label/i).test(key) || (/tint|label/).test(value)}).toEqual({key, hit: false});
        }
    });
});

describe('style_tokens edges: coverage of legacy vars in workbench src', () => {
    const files = listSources(SRC_DIR);
    const plain = new Set<string>();
    const tints = new Set<string>();
    for (const file of files) {
        const text = fs.readFileSync(file, 'utf8');
        for (const m of text.matchAll(/rgba\(\s*var\((--[a-z0-9-]+)-rgb\)\s*,\s*([0-9.]+)\s*\)/g)) {
            tints.add(`${m[1]}|${m[2]}`);
        }
        for (const m of text.matchAll(/var\((--[a-z0-9-]+)\)/g)) {
            if (!m[1].startsWith('--sp-') && !m[1].endsWith('-rgb')) {
                plain.add(m[1]);
            }
        }
    }
    const spKeys = new Set(Object.keys(sp));

    it('the scan found workbench sources and legacy vars to check', () => {
        expect(files.length).toBeGreaterThan(0);
        expect(plain.size + tints.size).toBe(0); // 3b.5.8 migrated the last legacy var()
    });

    it('every legacy -rgb var is used only inside rgba(var(--x-rgb), a)', () => {
        for (const file of files) {
            const text = fs.readFileSync(file, 'utf8');
            const bare = text.match(/var\(--[a-z0-9-]+-rgb\)/g)?.length ?? 0;
            const wrapped = text.match(/rgba\(\s*var\(--[a-z0-9-]+-rgb\)\s*,\s*[0-9.]+\s*\)/g)?.length ?? 0;
            expect({file: path.relative(SRC_DIR, file), bare}).toEqual({file: path.relative(SRC_DIR, file), bare: wrapped});
        }
    });

    it('every distinct legacy var(--x) is named in the mapping comment', () => {
        for (const name of plain) {
            const named = new RegExp(`${name}(?![a-z0-9-])`).test(commentText);
            expect({name, named}).toEqual({name, named: true});
        }
    });

    it('every distinct rgba(var(--x-rgb), a) is mapped by alpha or is a dropped tint naming its sp.* replacement', () => {
        for (const entry of tints) {
            const [name, alpha] = entry.split('|');
            const literal = `rgba(var(${name}-rgb), ${alpha})`;
            const droppedLine = commentLines.find((l) => l.includes(literal));
            let ok: boolean;
            if (droppedLine) {
                const replacements = [...droppedLine.matchAll(/\bsp\.([A-Za-z0-9]+)/g)].map((r) => r[1]);
                ok = replacements.length > 0 && replacements.every((r) => spKeys.has(r));
            } else {
                const generic = commentText.includes(`rgba(var(${name}-rgb), a)`);
                const alphaNamed = new RegExp(`(^|[^0-9.])${alpha.replace('.', '\\.')}(?![0-9])`).test(commentText);
                ok = generic && alphaNamed;
            }
            expect({entry, ok}).toEqual({entry, ok: true});
        }
    });

    it('the two dropped tints each name an existing sp.* replacement', () => {
        for (const literal of ['rgba(var(--button-bg-rgb), 0.16)', 'rgba(var(--away-indicator-rgb), 0.16)']) {
            const line = commentLines.find((l) => l.includes(literal));
            expect({literal, found: Boolean(line)}).toEqual({literal, found: true});
            const replacements = [...(line ?? '').matchAll(/\bsp\.([A-Za-z0-9]+)/g)].map((r) => r[1]);
            expect(replacements.length).toBeGreaterThan(0);
            for (const r of replacements) {
                expect({literal, r, exists: spKeys.has(r)}).toEqual({literal, r, exists: true});
            }
        }
    });
});

describe('style_tokens edges: numeric scale keys', () => {
    const scale: Record<string, string> = {
        space: 'space',
        radius: 'radius',
        fontSize: 'font-size',
        controlHeight: 'control-height',
    };

    it('every scale key suffix equals its token suffix', () => {
        let count = 0;
        for (const [key, value] of Object.entries(sp)) {
            const m = (/^(space|radius|fontSize|controlHeight)(\d+)$/).exec(key);
            if (m) {
                count++;
                expect({key, value}).toEqual({key, value: `var(--sp-${scale[m[1]]}-${m[2]})`});
            }
        }
        expect(count).toBeGreaterThan(0);
    });

    it('no scale-prefixed key lacks a numeric suffix, and no scale token hides behind a non-scale key', () => {
        for (const [key, value] of Object.entries(sp)) {
            if ((/^(space|radius|fontSize|controlHeight)/).test(key)) {
                expect({key, ok: (/^(space|radius|fontSize|controlHeight)\d+$/).test(key)}).toEqual({key, ok: true});
            }
            if ((/^var\(--sp-(space|radius|font-size|control-height)-\d+\)$/).test(value)) {
                expect({key, ok: (/^(space|radius|fontSize|controlHeight)\d+$/).test(key)}).toEqual({key, ok: true});
            }
        }
    });

    it('scale tokens resolve to the px value of their suffix', () => {
        for (const [key, value] of Object.entries(sp)) {
            const m = (/^(?:space|radius|fontSize|controlHeight)(\d+)$/).exec(key);
            if (m) {
                expect({key, px: parsed.shared.get(tokenOf(value))}).toEqual({key, px: `${m[1]}px`});
            }
        }
    });
});

describe('style_tokens edges: contrast', () => {
    it.each(THEMES)('warning behind onWarning is at least 4.5:1 in the %s theme', (theme) => {
        const bg = resolve(tokenOf(sp.warning), theme);
        const fg = resolve(tokenOf(sp.onWarning), theme);
        expect(bg).toMatch(/^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/);
        expect(fg).toMatch(/^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/);
        expect(contrast(bg as string, fg as string)).toBeGreaterThanOrEqual(4.5);
    });

    it('contrast helper matches known WCAG values (black/white 21:1, same colour 1:1)', () => {
        expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
        expect(contrast('#F2994A', '#F2994A')).toBeCloseTo(1, 5);
    });
});

describe('style_tokens edges: immutability and key hygiene', () => {
    it('is readonly at the type level', () => {
        const probe = () => {
            // @ts-expect-error sp is `as const`, so its properties are readonly
            sp.text = 'var(--sp-text-caption)';
        };
        expect(typeof probe).toBe('function');
    });

    it('has no duplicate keys in the source literal', () => {
        const body = (/export const sp = \{([\s\S]*?)\n\} as const;/).exec(TOKENS_SOURCE)?.[1] ?? '';
        const keys = [...body.matchAll(/^\s+([A-Za-z0-9_$]+)\s*:/gm)].map((k) => k[1]);
        expect(keys.length).toBe(Object.keys(sp).length);
        expect(new Set(keys).size).toBe(keys.length);
    });

    it('no two keys alias the same token', () => {
        const byToken = new Map<string, string[]>();
        for (const [key, value] of Object.entries(sp)) {
            byToken.set(value, [...(byToken.get(value) ?? []), key]);
        }
        const dupes = [...byToken.entries()].filter(([, keys]) => keys.length > 1).map(([token, keys]) => ({token, keys: keys.sort()}));
        expect(dupes).toEqual([]);
    });

    it('every key is camelCase', () => {
        for (const key of Object.keys(sp)) {
            expect({key, ok: (/^[a-z][a-zA-Z0-9]*$/).test(key)}).toEqual({key, ok: true});
        }
    });
});
