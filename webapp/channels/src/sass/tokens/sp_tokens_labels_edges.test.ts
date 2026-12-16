// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {aliasTokens, rampTokens, renderSpTokensScss, sharedTokens} from './sp_tokens';

// Edge cases for the label palette tokens (sub-task 3b.5.1, ADR-056). The rendered SCSS and the
// committed file are both parsed as text, so the data arrays cannot hide a renderer bug.

const sourcePath = path.join(__dirname, 'sp_tokens.ts');
const generatedPath = path.resolve(__dirname, '../base/_sp_tokens.scss');

const EXPECTED: Array<[string, string]> = [
    ['red', '#D15045'],
    ['coral', '#DB877D'],
    ['blush', '#EF86AA'],
    ['rose', '#EB5181'],
    ['lilac', '#DC85F5'],
    ['plum', '#925CB1'],
    ['periwinkle', '#7B86C6'],
    ['violet', '#8458E3'],
    ['indigo', '#6260C2'],
    ['frost', '#8BB0F9'],
    ['azure', '#4CA6EE'],
    ['cobalt', '#5195D7'],
    ['navy', '#1467B3'],
    ['teal', '#167B82'],
    ['mint', '#58B99D'],
    ['green', '#46A44F'],
    ['olive', '#709A3F'],
    ['lime', '#83AF12'],
    ['amber', '#D29840'],
    ['tangerine', '#D27540'],
    ['rust', '#BF5C24'],
    ['grey', '#A1A1A1'],
    ['pewter', '#939395'],
    ['slate', '#758595'],
];

const HULY_NAMES = [
    'Firework', 'Watermelon', 'Pink', 'Fuchsia', 'Lavander', 'Mauve', 'Heather', 'Orchid',
    'Blueberry', 'Arctic', 'Sky', 'Cerulean', 'Waterway', 'Ocean', 'Turquoise', 'Houseplant',
    'Crocodile', 'Grass', 'Sunshine', 'Orange', 'Pumpkin', 'Cloud', 'Coin', 'Porpoise',
];

// `--` followed by ident characters; CSS custom property names.
const CSS_IDENT = /^--[a-z][a-z0-9-]*[a-z0-9]$/;

const THEMES = ['light', 'dark', 'custom-light', 'custom-dark'];

type Block = {selectors: string[]; decls: Array<[string, string]>};

function parseBlocks(css: string): Block[] {
    const noComments = css.replace(/^\s*\/\/.*$/gm, '');
    return [...noComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
        selectors: m[1].split(',').map((s) => s.trim()).filter(Boolean),
        decls: [...m[2].matchAll(/(--[\w-]+)\s*:\s*([^;]*);/g)].map((d): [string, string] => [d[1], d[2].trim()]),
    }));
}

const css = renderSpTokensScss();
const blocks = parseBlocks(css);
const isLabel = (name: string) => name.startsWith('--sp-label-');

// The theme-independent block is the one whose only selector is `:root`.
const rootBlocks = blocks.filter((b) => b.selectors.length === 1 && b.selectors[0] === ':root');
const rootLabels = rootBlocks.flatMap((b) => b.decls).filter(([n]) => isLabel(n));

// Every `--sp-label-` occurrence anywhere in the text, not just well-formed declarations.
const rawLabelMentions = [...css.matchAll(/--sp-label-[^\s:;]*/g)].map((m) => m[0]);

const dataLabels = [...aliasTokens, ...rampTokens, ...sharedTokens].filter(([n]) => isLabel(n));

function luminance(hex: string): number {
    const ch = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).
        map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return (0.2126 * ch[0]) + (0.7152 * ch[1]) + (0.0722 * ch[2]);
}
const contrastOnWhiteText = (hex: string) => 1.05 / (luminance(hex) + 0.05);

describe('sp_tokens label palette: names and values', () => {
    test('there is exactly one plain :root block', () => {
        expect(rootBlocks).toHaveLength(1);
    });

    test('the :root block pins all 24 names and values in the exact order', () => {
        expect(rootLabels).toEqual(EXPECTED.map(([n, v]) => [`--sp-label-${n}`, v]));
    });

    test('the label tokens are a contiguous run in :root', () => {
        const names = rootBlocks[0].decls.map(([n]) => n);
        const first = names.indexOf('--sp-label-red');
        expect(names.slice(first, first + 24).every(isLabel)).toBe(true);
        expect(names.filter(isLabel)).toHaveLength(24);
    });

    test('each label token is declared exactly once in the whole file', () => {
        expect(rawLabelMentions).toHaveLength(24);
        expect(new Set(rawLabelMentions).size).toBe(24);
    });

    test('each value is a literal uppercase #RRGGBB', () => {
        rootLabels.forEach(([, v]) => expect(v).toMatch(/^#[0-9A-F]{6}$/));
    });

    test('no value uses var(), rgb/rgba, hsl, color-mix or a short or alpha hex', () => {
        rootLabels.forEach(([, v]) => {
            expect(v).not.toMatch(/var\(|rgba?\(|hsla?\(|color-mix|!important/i);
            expect(v).toHaveLength(7);
        });
    });

    test('names are lowercase, single-word and kebab-safe', () => {
        rootLabels.forEach(([n]) => {
            const suffix = n.slice('--sp-label-'.length);
            expect(suffix).toMatch(/^[a-z]+$/);
            expect(CSS_IDENT.test(n)).toBe(true);
        });
    });

    test("none of Huly's own colour names is used, in any case", () => {
        const suffixes = rootLabels.map(([n]) => n.slice('--sp-label-'.length));
        HULY_NAMES.forEach((h) => expect(suffixes).not.toContain(h.toLowerCase()));
        const lowerCss = css.toLowerCase();
        HULY_NAMES.forEach((h) => expect(lowerCss).not.toContain(`--sp-label-${h.toLowerCase()}`));
    });

    test('values are distinct from each other, case-insensitively', () => {
        expect(new Set(rootLabels.map(([, v]) => v.toLowerCase())).size).toBe(24);
    });

    test('values are distinct from the primary colour and its default sources', () => {
        const primaries = new Set(['#205DC2', '#166DE0', '#1C58D9']);
        const declaredPrimary = rootBlocks[0].decls.find(([n]) => n === '--sp-primary-base');
        expect(declaredPrimary?.[1]).toBe('#205DC2');
        rootLabels.forEach(([, v]) => expect(primaries.has(v.toUpperCase())).toBe(false));
    });

    test('names are distinct from every other --sp- token name', () => {
        const others = blocks.flatMap((b) => b.decls).map(([n]) => n).filter((n) => !isLabel(n));
        rootLabels.forEach(([n]) => expect(others).not.toContain(n));
    });
});

describe('sp_tokens label palette: theme independence', () => {
    test('all four theme blocks exist', () => {
        const themed = blocks.flatMap((b) => b.selectors).filter((s) => s.startsWith('html[data-sp-theme='));
        expect(themed.sort()).toEqual(THEMES.map((t) => `html[data-sp-theme="${t}"]`).sort());
    });

    test.each(THEMES)('no label token appears in the %s theme block', (theme) => {
        const sel = `html[data-sp-theme="${theme}"]`;
        const themeBlocks = blocks.filter((b) => b.selectors.includes(sel));
        expect(themeBlocks).toHaveLength(1);
        expect(themeBlocks[0].decls.filter(([n]) => isLabel(n))).toEqual([]);
        expect(themeBlocks[0].decls.length).toBeGreaterThan(0);
    });

    test('theme blocks keep identical key sets after the :root additions', () => {
        const keySets = THEMES.map((t) => blocks.find((b) => b.selectors.includes(`html[data-sp-theme="${t}"]`))!.
            decls.map(([n]) => n));
        keySets.forEach((k) => expect(k).toEqual(keySets[0]));
    });

    test('the combined ":root, light" block carries no labels (labels live only in plain :root)', () => {
        const combined = blocks.find((b) => b.selectors.includes(':root') && b.selectors.length > 1);
        expect(combined).toBeDefined();
        expect(combined!.decls.some(([n]) => isLabel(n))).toBe(false);
    });
});

describe('sp_tokens label palette: generator and committed file', () => {
    test('the exported data has the same 24 entries, in order, as the rendered SCSS', () => {
        expect(dataLabels).toEqual(rootLabels);
    });

    test('the label entries live in sharedTokens only', () => {
        expect(aliasTokens.some(([n]) => isLabel(n))).toBe(false);
        expect(rampTokens.some(([n]) => isLabel(n))).toBe(false);
        expect(sharedTokens.filter(([n]) => isLabel(n))).toHaveLength(24);
    });

    test('the committed _sp_tokens.scss equals the render output and is LF-only', () => {
        const committed = fs.readFileSync(generatedPath, 'utf8');
        expect(committed).not.toContain('\r');
        expect(committed).toBe(css);
    });

    test('the committed file carries the same 24 label declarations', () => {
        const committed = fs.readFileSync(generatedPath, 'utf8');
        const found = [...committed.matchAll(/^ {4}(--sp-label-[a-z]+): (#[0-9A-F]{6});$/gm)].map((m) => [m[1], m[2]]);
        expect(found).toEqual(EXPECTED.map(([n, v]) => [`--sp-label-${n}`, v]));
    });

    test('grey is documented in the source as the neutral default', () => {
        const source = fs.readFileSync(sourcePath, 'utf8');
        expect(source).toMatch(/\/\/.*[Ll]abel palette.*grey is the neutral default/);
        expect(rootLabels.find(([n]) => n === '--sp-label-grey')?.[1]).toBe('#A1A1A1');
    });

    test('grey is achromatic (R = G = B), as a neutral default should be', () => {
        const grey = rootLabels.find(([n]) => n === '--sp-label-grey')![1];
        expect(grey.slice(1, 3)).toBe(grey.slice(3, 5));
        expect(grey.slice(3, 5)).toBe(grey.slice(5, 7));
    });
});

describe('sp_tokens label palette: browser acceptance and contrast (report only)', () => {
    test.each(EXPECTED)('the browser accepts %s (%s) as a colour', (name, value) => {
        const el = document.createElement('div');
        el.style.setProperty('color', value);
        expect(el.style.getPropertyValue('color')).not.toBe('');
        const r = parseInt(value.slice(1, 3), 16);
        const g = parseInt(value.slice(3, 5), 16);
        const b = parseInt(value.slice(5, 7), 16);
        expect(el.style.getPropertyValue('color')).toBe(`rgb(${r}, ${g}, ${b})`);

        el.style.setProperty(`--sp-label-${name}`, value);
        expect(el.style.getPropertyValue(`--sp-label-${name}`).trim()).toBe(value);
    });

    test('white-text contrast on each label colour is computed (not enforced)', () => {
        const rows = rootLabels.map(([n, v]) => {
            const ratio = contrastOnWhiteText(v);
            return `${n.padEnd(24)} ${v}  ${ratio.toFixed(2)}:1  ${ratio >= 4.5 ? 'AA' : 'below 4.5'}`;
        });
        console.log(`label palette, white text contrast:\n${rows.join('\n')}`);
        rootLabels.forEach(([, v]) => {
            const ratio = contrastOnWhiteText(v);
            expect(ratio).toBeGreaterThanOrEqual(1);
            expect(ratio).toBeLessThanOrEqual(21);
        });
    });
});
