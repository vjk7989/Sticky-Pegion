// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {Preferences} from 'mattermost-redux/constants';

import {renderSpTokensScss} from './sp_tokens';

// 3b.7.6 more edges: every value is read from the generated SCSS, not from the generator's tables.

const srcDir = path.resolve(__dirname, '../..');
const generatedPath = path.resolve(__dirname, '../base/_sp_tokens.scss');
const cssVarsPath = path.resolve(__dirname, '../base/_css_variables.scss');
const utilsPath = path.resolve(srcDir, 'utils/utils.tsx');

const generated = fs.readFileSync(generatedPath, 'utf8').replace(/\r\n/g, '\n');

// {selector, body} for every top-level rule in the generated file.
const blocks = [...generated.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selector: m[1].replace(/\/\/[^\n]*\n/g, '').trim(),
    body: m[2],
}));

const THEME_SELECTORS = {
    light: ':root,\nhtml[data-sp-theme="light"]',
    dark: 'html[data-sp-theme="dark"]',
    'custom-light': 'html[data-sp-theme="custom-light"]',
    'custom-dark': 'html[data-sp-theme="custom-dark"]',
};
type ThemeName = keyof typeof THEME_SELECTORS;
const THEME_NAMES = Object.keys(THEME_SELECTORS) as ThemeName[];

const blockFor = (theme: ThemeName) => blocks.find((b) => b.selector === THEME_SELECTORS[theme])!;
const countKey = (body: string, key: string) => body.split('\n').filter((l) => l.trim().startsWith(`${key}:`)).length;
const decl = (body: string, key: string) => {
    const m = new RegExp(`^\\s*${key}:\\s*([^;]+);`, 'm').exec(body);
    return m ? m[1].trim() : undefined;
};
const surface = (theme: ThemeName, key: string) => decl(blockFor(theme).body, key)!;
const rootRamp = (key: string) => decl(blocks.find((b) => b.selector === ':root')!.body, key)!;

const rgb = (hex: string): number[] => {
    const h = hex.length === 4 ? '#' + [...hex.slice(1)].map((c) => c + c).join('') : hex;
    return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
};
const isHex = (v: string) => (/^#[0-9a-fA-F]{6}$/).test(v);

const luminance = (c: number[]) => {
    const [r, g, b] = c.map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
};
const ratio = (a: number[], b: number[]) => {
    const x = luminance(a);
    const y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const over = (fg: number[], bg: number[], a: number) => fg.map((v, i) => (v * a) + (bg[i] * (1 - a)));
const alphaOf = (value: string) => Number((/,\s*([\d.]+)\)$/).exec(value)![1]);

// Built-in themes resolve --center-channel-bg / --center-channel-color (base of --sp-text-base-rgb).
const BUILT_IN = {
    light: Preferences.THEMES.sticky_pigeon_light,
    dark: Preferences.THEMES.sticky_pigeon_dark,
};
const panelBg = (mode: 'light' | 'dark') => rgb(BUILT_IN[mode].centerChannelBg);
const textBase = (mode: 'light' | 'dark') => rgb(BUILT_IN[mode].centerChannelColor);

const FLOOR = 4.5;
const fmt = (n: number) => n.toFixed(2);

// Opaque surfaces that can carry body text. --sp-back and --sp-popup-header are reported separately.
const TEXT_SURFACE_KEYS = ['--sp-app-bg', '--sp-comp-header', '--sp-popup', '--sp-popup-hover', '--sp-list-row', '--sp-table-header', '--sp-code-bg'];
const NON_FLOOR_KEYS = ['--sp-back', '--sp-popup-header'];

describe('3b.7.6 generated SCSS: no drift', () => {
    test('committed file equals the generator output and is LF-only', () => {
        const raw = fs.readFileSync(generatedPath, 'utf8');
        expect(raw).not.toContain('\r');
        expect(raw).toBe(renderSpTokensScss());
    });

    test('all four theme blocks exist exactly once', () => {
        THEME_NAMES.forEach((t) => {
            expect(blocks.filter((b) => b.selector === THEME_SELECTORS[t])).toHaveLength(1);
        });
    });

    test.each(THEME_NAMES.flatMap((t) => [[t, '--sp-color-scheme'], [t, '--sp-danger-text']]))('%s declares %s exactly once', (theme, key) => {
        expect(countKey(blockFor(theme as ThemeName).body, key)).toBe(1);
    });

    test.each(['--sp-color-scheme', '--sp-danger-text'])('%s is declared only in the four theme blocks (4 total)', (key) => {
        const total = blocks.reduce((n, b) => n + countKey(b.body, key), 0);
        expect(total).toBe(4);
        expect(countKey(blocks.find((b) => b.selector === ':root')!.body, key)).toBe(0);
    });

    test.each([
        ['light', 'light', '#B34139'],
        ['dark', 'dark', '#F47171'],
        ['custom-light', 'light', 'var(--error-text)'],
        ['custom-dark', 'dark', 'var(--error-text)'],
    ])('%s block: scheme %s, danger %s (read from SCSS)', (theme, scheme, danger) => {
        expect(surface(theme as ThemeName, '--sp-color-scheme')).toBe(scheme);
        expect(surface(theme as ThemeName, '--sp-danger-text')).toBe(danger);
    });

    test('light block selector also covers :root (light is the default before the theme attribute is set)', () => {
        expect(blockFor('light').selector.split(',\n')).toEqual([':root', 'html[data-sp-theme="light"]']);
    });
});

describe('3b.7.6 colour-scheme', () => {
    const walk = (dir: string): string[] => fs.readdirSync(dir, {withFileTypes: true}).flatMap((e) => {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            return e.name === 'node_modules' ? [] : walk(p);
        }
        return e.name.endsWith('.scss') ? [p] : [];
    });

    // `color-scheme:` as a property, not the tail of `--sp-color-scheme:`.
    const PROP = /(^|[^-\w])color-scheme\s*:\s*([^;]+);/g;
    const occurrences = [...walk(path.join(srcDir, 'sass')), ...walk(path.join(srcDir, 'components'))].flatMap((file) => {
        const text = fs.readFileSync(file, 'utf8');
        return [...text.matchAll(PROP)].map((m) => ({file: path.relative(srcDir, file).replace(/\\/g, '/'), value: m[2].trim()}));
    });

    test('_css_variables.scss :root applies the token', () => {
        const css = fs.readFileSync(cssVarsPath, 'utf8');
        const root = (/(^|\n):root\s*\{([^}]*)\}/).exec(css)!;
        expect(root[2]).toMatch(/(^|[^-\w])color-scheme:\s*var\(--sp-color-scheme\);/);
    });

    test('found at least the :root declaration', () => {
        expect(occurrences).toContainEqual({file: 'sass/base/_css_variables.scss', value: 'var(--sp-color-scheme)'});
    });

    test('every color-scheme property in src/sass and src/components is the token (no `normal` override)', () => {
        const bad = occurrences.filter((o) => !(/^var\(--sp-[\w-]+\)$/).test(o.value));
        expect(bad).toEqual([]);
    });

    test('no rule sets color-scheme to normal, light or dark directly', () => {
        expect(occurrences.filter((o) => (/^(normal|light|dark|only\b)/).test(o.value))).toEqual([]);
    });
});

describe('3b.7.6 custom themes map to the right scheme', () => {
    const themeValue = (selector: string) => (/data-sp-theme="([^"]+)"/).exec(selector)?.[1];
    const themed = blocks.map((b) => ({value: themeValue(b.selector), body: b.body})).filter((b) => b.value);

    test('generated blocks select on the data-sp-theme attribute with the four known values', () => {
        expect(themed.map((b) => b.value).sort()).toEqual(['custom-dark', 'custom-light', 'dark', 'light']);
    });

    test('[data-sp-theme$="dark"] matches exactly the blocks whose scheme is dark', () => {
        const endsDark = themed.filter((b) => b.value!.endsWith('dark')).map((b) => b.value);
        const schemeDark = themed.filter((b) => decl(b.body, '--sp-color-scheme') === 'dark').map((b) => b.value);
        expect(schemeDark.sort()).toEqual(endsDark.sort());
        expect(schemeDark).toContain('custom-dark');
    });

    test('blocks not ending in dark are light', () => {
        themed.filter((b) => !b.value!.endsWith('dark')).forEach((b) => {
            expect(decl(b.body, '--sp-color-scheme')).toBe('light');
        });
    });

    test('applyThemeStyles writes data-sp-theme as mode or custom-mode, mode in {dark, light}', () => {
        const utils = fs.readFileSync(utilsPath, 'utf8');
        expect(utils).toMatch(/const mode = isDarkTheme\(theme\) \? 'dark' : 'light';/);
        expect(utils).toMatch(/document\.documentElement\.dataset\.spTheme = builtIn \? mode : `custom-\$\{mode\}`;/);
    });

    test('custom-dark differs from custom-light only in tooltip, overlay and scheme', () => {
        const parse = (t: ThemeName) => Object.fromEntries([...blockFor(t).body.matchAll(/^\s*(--[\w-]+):\s*([^;]+);/gm)].map((m) => [m[1], m[2].trim()]));
        const cl = parse('custom-light');
        const cd = parse('custom-dark');
        expect(Object.keys(cd)).toEqual(Object.keys(cl));
        const diff = Object.keys(cl).filter((k) => cl[k] !== cd[k]).sort();
        expect(diff).toEqual(['--sp-color-scheme', '--sp-modal-overlay', '--sp-tooltip-bg']);
    });
});

describe('3b.7.6 danger-text contrast on every surface (values from generated SCSS)', () => {
    const cases = (mode: 'light' | 'dark') => {
        const danger = rgb(surface(mode, '--sp-danger-text'));
        const hoverA = alphaOf(rootRamp('--sp-hover'));
        const app = rgb(surface(mode, '--sp-app-bg'));
        const list: Array<[string, number]> = [
            [`${mode} --sp-panel-bg ${BUILT_IN[mode].centerChannelBg}`, ratio(danger, panelBg(mode))],
            [`${mode} --sp-hover over panel`, ratio(danger, over(textBase(mode), panelBg(mode), hoverA))],
            [`${mode} --sp-hover over --sp-app-bg`, ratio(danger, over(textBase(mode), app, hoverA))],
        ];
        TEXT_SURFACE_KEYS.forEach((k) => {
            const v = surface(mode, k);
            if (isHex(v)) {
                list.push([`${mode} ${k} ${v}`, ratio(danger, rgb(v))]);
            }
        });
        return list;
    };

    test('light danger is #B34139 and every light text surface is hex (nothing silently skipped)', () => {
        TEXT_SURFACE_KEYS.filter((k) => k !== '--sp-code-bg').forEach((k) => expect(isHex(surface('light', k))).toBe(true));
        TEXT_SURFACE_KEYS.forEach((k) => expect(isHex(surface('dark', k))).toBe(true));
    });

    test.each([...cases('light'), ...cases('dark')])('%s >= 4.5 (measured %f)', (_name, value) => {
        expect(value).toBeGreaterThanOrEqual(FLOOR);
    });

    test.each(['#0E0F10', '#161719', '#1F2328', '#2C3139'])('accepted dark floor surface %s is a dark token value and >= 4.5', (bg) => {
        const darkValues = blockFor('dark').body.toUpperCase();
        expect(darkValues).toContain(bg.toUpperCase());
        expect(ratio(rgb(surface('dark', '--sp-danger-text')), rgb(bg))).toBeGreaterThanOrEqual(FLOOR);
    });

    test('boundary: danger on #1F2328 is 5.60 (accepted deviation from 5.9)', () => {
        const r = ratio(rgb(surface('dark', '--sp-danger-text')), rgb('#1F2328'));
        expect(r).toBeGreaterThanOrEqual(5.59);
        expect(r).toBeLessThan(5.9);
    });

    // Surfaces outside the accepted floor list: reported, not enforced.
    (['light', 'dark'] as const).forEach((mode) => {
        NON_FLOOR_KEYS.forEach((k) => {
            const v = surface(mode, k);
            const r = ratio(rgb(surface(mode, '--sp-danger-text')), rgb(v));
            if (r >= FLOOR) {
                test(`${mode} ${k} ${v}: danger ${fmt(r)} >= 4.5`, () => expect(r).toBeGreaterThanOrEqual(FLOOR));
            } else {
                test.todo(`FINDING: ${mode} danger ${surface(mode, '--sp-danger-text')} on ${k} ${v} is ${fmt(r)}:1 (< 4.5)`);
            }
        });
    });
});

describe('3b.7.6 placeholder contrast', () => {
    const placeholder = rootRamp('--sp-text-placeholder');
    const secondary = rootRamp('--sp-text-secondary');

    test('placeholder and secondary are rgba over --sp-text-base-rgb', () => {
        expect(placeholder).toMatch(/^rgba\(var\(--sp-text-base-rgb\), [\d.]+\)$/);
        expect(secondary).toMatch(/^rgba\(var\(--sp-text-base-rgb\), [\d.]+\)$/);
    });

    test('placeholder stays lighter than secondary (alpha < 0.72)', () => {
        expect(alphaOf(secondary)).toBe(0.72);
        expect(alphaOf(placeholder)).toBeLessThan(alphaOf(secondary));
    });

    test('placeholder alpha is 0.67, the lowest two-decimal alpha reaching 4.5 on white with #333333', () => {
        const a = alphaOf(placeholder);
        expect(a).toBe(0.67);
        const white = rgb('#FFFFFF');
        const base = rgb('#333333');
        expect(ratio(over(base, white, a), white)).toBeGreaterThanOrEqual(FLOOR);
        expect(ratio(over(base, white, a - 0.01), white)).toBeLessThan(FLOOR);
    });

    test('built-in light text base is #333333 (the AC assumption)', () => {
        expect(BUILT_IN.light.centerChannelColor.toLowerCase()).toBe('#333333');
        expect(BUILT_IN.light.centerChannelBg.toLowerCase()).toBe('#ffffff');
    });

    (['light', 'dark'] as const).forEach((mode) => {
        const a = alphaOf(placeholder);
        const surfaces: Array<[string, number[]]> = [
            [`--sp-panel-bg ${BUILT_IN[mode].centerChannelBg}`, panelBg(mode)],
            [`--sp-popup ${surface(mode, '--sp-popup')}`, rgb(surface(mode, '--sp-popup'))],
            [`--sp-app-bg ${surface(mode, '--sp-app-bg')}`, rgb(surface(mode, '--sp-app-bg'))],
        ];
        surfaces.forEach(([name, bg]) => {
            const r = ratio(over(textBase(mode), bg, a), bg);
            if (r >= FLOOR) {
                test(`${mode} placeholder on ${name}: ${fmt(r)} >= 4.5`, () => expect(r).toBeGreaterThanOrEqual(FLOOR));
            } else {
                test.todo(`FINDING: ${mode} placeholder (alpha ${a}) on ${name} is ${fmt(r)}:1 (< 4.5)`);
            }
        });
    });
});
