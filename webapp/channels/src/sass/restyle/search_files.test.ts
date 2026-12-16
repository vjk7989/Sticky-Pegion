// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';
import React from 'react';

import {Preferences} from 'mattermost-redux/constants';
import {setThemeDefaults} from 'mattermost-redux/utils/theme_utils';

import FileAttachment from 'components/file_attachment/file_attachment';
import FilePreview from 'components/file_preview/file_preview';
import FileSearchResultItem from 'components/file_search_results/file_search_result_item';
import NewSearch from 'components/new_search/new_search';
import SearchBar from 'components/search_bar/search_bar';
import MessagesOrFilesSelector from 'components/search_results/messages_or_files_selector';

import {renderWithContext} from 'tests/react_testing_utils';
import {TestHelper} from 'utils/test_helper';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';

// 3b.4.27: search and files (docs/plans/phase-3b-restyle.md §2 row 3b.4.27, §1, §8). The five scss files are
// compiled and checked as compiled CSS. The desktop header box is the NewSearchContainer styled-component
// (components/new_search/new_search.tsx); it is checked from its source and from the CSS styled-components injects
// when NewSearch renders. The legacy `.search__form` box renders only in the RHS on the centre panel (mobile) and uses
// centre tokens. The cascade tests render the real components, pick every rule whose selector matches the rendered
// element (element.matches, :hover rewritten to an `.is-hover` class and :focus-within to an `.is-focus-within`
// class, both of the same specificity) and resolve the winner by specificity and source order, walking up the tree
// for inherited properties. The contrast tests composite the tints over the surface each built-in theme paints.
//
// Accepted findings (fix round 2, not asserted against):
// - nothing sets `.active` on `.search__form`, so that rule is unreachable (`:active` is not styled);
// - the box border is below the WCAG 1.4.11 3:1 non-text ratio on both built-in themes;
// - structural literals on added lines: tab `padding: 0 12px`, `2px solid transparent`, the `- 2px` calc,
//   `border-radius: 0`, `opacity: 1`, the 1px/2px border widths;
// - `--global-header-text-rgb` is not named in the §1 allowed list; it aliases the allowed
//   `--sidebar-header-text-color-rgb`;
// - the legacy box keeps the literal `$transition-quick, 0.3s` border/width transition, and the file card keeps
//   `box-shadow 0.15s ease` (§1.5);
// - `.post-image__details.compact .post-image__name` (0,3,0) loses to the 14px name rule (0,4,0) inside a detail
//   wrapper; real compact markup never has that wrapper or adds `.post-image__detail.compact` (0,5,0);
// - fix round 3, B: the legacy box rest fill (--sp-hover) is only ~1.07:1 on the centre panel and its 1px --sp-border
//   ~1.2:1; the tests only assert that the fill differs and hover differs more;
// - fix round 3, C: the legacy magnifier / clear icons keep header-text 0.64 (ADR-054) inside a centre-token box, so
//   a custom theme with a dark header and a light centre would put light icons on a light box.

jest.mock('utils/utils', () => {
    const original = jest.requireActual('utils/utils');
    return {
        ...original,
        loadImage: jest.fn((id: string, callback: () => void) => callback()),
    };
});

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const compDir = path.join(srcDir, 'components');
const sassDir = path.join(srcDir, 'sass');

const FILES = {
    files: path.join(sassDir, 'components', '_files.scss'),
    search: path.join(sassDir, 'components', '_search.scss'),
    selector: path.join(compDir, 'search_results', 'messages_or_files_selector.scss'),
    results: path.join(compDir, 'search_results', 'search_results.scss'),
    card: path.join(compDir, 'file_search_results', 'file_search_result_item.scss'),
};
type FileKey = keyof typeof FILES;
const KEYS = Object.keys(FILES) as FileKey[];

const css = Object.fromEntries(KEYS.map((k) => [k, compileScss(FILES[k])])) as Record<FileKey, string>;
const tokensCss = compileScss(path.join(sassDir, 'base', '_sp_tokens.scss'));

function resolved(source: string, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(source, selector)) {
        out[d.prop] = d.value;
    }
    return out;
}

const hdr = (a: string) => `rgba(var(--global-header-text-rgb), ${a})`;
const CARD = {
    border: '1px solid var(--sp-card-border)',
    'border-radius': 'var(--sp-radius-8)',
    background: 'var(--sp-card-bg)',
};

// ---- 1. exact tokens per AC selector ------------------------------------------------------------

const NEW_SEARCH_FILE = path.join(compDir, 'new_search', 'new_search.tsx');

// The declarations of the NewSearchContainer template literal, split into the base block and the &:hover block.
function newSearchSource(): {base: Record<string, string>; hover: Record<string, string>; marked: string[]} {
    const src = fs.readFileSync(NEW_SEARCH_FILE, 'utf8');
    const m = (/const NewSearchContainer = styled\.div`([\s\S]*?)`;/).exec(src);
    if (!m) {
        throw new Error('NewSearchContainer not found');
    }
    const [baseText, hoverText = ''] = m[1].split(/&:hover\s*\{/);
    const parse = (text: string) => {
        const out: Record<string, string> = {};
        for (const d of text.matchAll(/^\s*([\w-]+)\s*:\s*([^;]+);/gm)) {
            out[d[1]] = d[2].trim();
        }
        return out;
    };
    const marked = m[1].split('\n').filter((l) => l.includes('/* ADR-053 */')).map((l) => l.trim());
    return {base: parse(baseText), hover: parse(hoverText.replace(/\}\s*$/, '')), marked};
}

const NS = newSearchSource();

describe('3b.4.27 desktop header box (NewSearchContainer): exact tokens', () => {
    test('32 high, radius 4, 14px', () => {
        expect(NS.base).toMatchObject({
            height: 'var(--sp-control-height-32)',
            'border-radius': 'var(--sp-radius-4)',
            'font-size': 'var(--sp-font-size-14)',
        });
    });

    test('rest: header-text 0.08 fill, 1px header-text 0.16 border, text 0.64', () => {
        expect(NS.base).toMatchObject({
            'background-color': hdr('0.08'),
            border: `1px solid ${hdr('0.16')}`,
            color: hdr('0.64'),
        });
    });

    test('hover: fill 0.16, border-color 0.32, text 0.88 (and nothing else)', () => {
        expect(NS.hover).toEqual({
            'background-color': hdr('0.16'),
            'border-color': hdr('0.32'),
            color: hdr('0.88'),
        });
    });

    test('transition: background-color with the motion tokens', () => {
        expect(NS.base.transition).toBe('background-color var(--sp-duration) var(--sp-ease)');
    });

    test('no --sidebar-text-rgb, --radius-s or border: none is left on the box', () => {
        const all = JSON.stringify({...NS.base, ...NS.hover});
        expect(all).not.toMatch(/--sidebar-text-rgb|--radius-s|"none"/);
    });

    test('every ADR-053 line passes the token rule and uses a token or a --global-header-text-rgb tint', () => {
        expect(NS.marked.length).toBe(10);
        const decls = NS.marked.map((l) => {
            const d = (/^([\w-]+)\s*:\s*([^;]+);/).exec(l)!;
            return {prop: d[1], value: d[2].trim()};
        });
        expect(tokenViolations(decls)).toEqual([]);
        for (const d of decls) {
            expect([d.prop, d.value]).toEqual([d.prop, expect.stringMatching(/^(var\(--sp-[\w-]+\)|(1px solid )?rgba\(var\(--global-header-text-rgb\), 0\.\d+\)|background-color var\(--sp-duration\) var\(--sp-ease\))$/)]);
        }
    });
});

describe('3b.4.27 desktop header box: state order', () => {
    const alpha = (v: string | undefined) => Number((/,\s*([\d.]+)\)$/).exec(v ?? '')?.[1]);

    test('fill rest 0.08 < hover 0.16; border rest 0.16 < hover 0.32; text rest 0.64 < hover 0.88', () => {
        expect([alpha(NS.base['background-color']), alpha(NS.hover['background-color'])]).toEqual([0.08, 0.16]);
        expect([alpha(NS.base.border), alpha(NS.hover['border-color'])]).toEqual([0.16, 0.32]);
        expect([alpha(NS.base.color), alpha(NS.hover.color)]).toEqual([0.64, 0.88]);
    });

    test('the border is stronger than the fill in each state', () => {
        expect(alpha(NS.base.border)).toBeGreaterThan(alpha(NS.base['background-color']));
        expect(alpha(NS.hover['border-color'])).toBeGreaterThan(alpha(NS.hover['background-color']));
    });
});

describe('3b.4.27 legacy RHS box (.search__form): centre tokens', () => {
    test('.search-bar__container .search__form: 32 high, radius 4, 1px --sp-border', () => {
        expect(resolved(css.search, '.search-bar__container .search__form')).toMatchObject({
            height: 'var(--sp-control-height-32)',
            border: '1px solid var(--sp-border)',
            'border-radius': 'var(--sp-radius-4)',
        });
    });

    test('.search__form rest: radius 4, --sp-hover background', () => {
        expect(resolved(css.search, '.search__form')).toMatchObject({
            'border-radius': 'var(--sp-radius-4)',
            background: 'var(--sp-hover)',
        });
    });

    test('.search-bar text and placeholder: --sp-text-caption, 14px', () => {
        expect(resolved(css.search, '.search__form .search-bar')).toMatchObject({
            'font-size': 'var(--sp-font-size-14)',
            color: 'var(--sp-text-caption)',
        });
        expect(resolved(css.search, '.search__form .search-bar::placeholder')).toEqual({color: 'var(--sp-text-caption)', opacity: '1'});
    });

    test('hover: --sp-selected background, --sp-text-placeholder border', () => {
        expect(resolved(css.search, '.search__form:hover')).toEqual({background: 'var(--sp-selected)'});
        expect(resolved(css.search, '.search-bar__container .search__form:hover')).toEqual({border: '1px solid var(--sp-text-placeholder)'});
    });

    test('active: --sp-selected background', () => {
        expect(resolved(css.search, '.search__form.active')).toEqual({background: 'var(--sp-selected)'});
    });

    test.each([
        '.search-bar__container .search__form--focused',
        '.search-bar__container .search__form--focused:hover',
    ])('focused %s: 2px --sp-focus border, padding 0 (unchanged)', (sel) => {
        expect(resolved(css.search, sel)).toEqual({padding: '0', border: '2px solid var(--sp-focus)'});
    });

    test('focused: the centre background and text are unchanged', () => {
        expect(resolved(css.search, '.search__form:focus-within')).toEqual({background: 'var(--center-channel-bg)'});
        expect(resolved(css.search, '.search__form:focus-within .search-bar').color).toBe('rgb(var(--center-channel-color-rgb))');
    });

    test('the legacy box no longer uses the header-text family or --sidebar-text-rgb for fill, border or text', () => {
        const sels = ['.search__form', '.search__form:hover', '.search__form.active', '.search-bar__container .search__form',
            '.search-bar__container .search__form:hover', '.search__form .search-bar', '.search__form .search-bar::placeholder'];
        for (const sel of sels) {
            for (const d of declsFor(css.search, sel)) {
                if ((/^(background|border|color)$/).test(d.prop)) {
                    expect([sel, d.value]).not.toEqual([sel, expect.stringMatching(/--(global-header-text|sidebar-text|center-channel-color)-rgb/)]);
                }
            }
        }
    });

    test('state order: rest --sp-hover (0.04) <= hover/active --sp-selected (0.08); border --sp-border (0.09) < --sp-text-placeholder (0.67)', () => {
        const root = resolved(tokensCss, ':root');
        const a = (name: string) => Number((/,\s*([\d.]+)\)$/).exec(root[name])?.[1]);
        expect(a('--sp-hover')).toBeLessThan(a('--sp-selected'));
        expect(a('--sp-border')).toBeLessThan(a('--sp-text-placeholder'));
        expect(root['--sp-text-placeholder']).toBe('rgba(var(--sp-text-base-rgb), 0.67)');
    });
});

describe('3b.4.27 ADR-054: icon and clear colour rules unchanged', () => {
    test.each([
        ['.search__font-icon', 'color', 'rgba(var(--center-channel-color-rgb), 0.64)'],
        ['.search__icon', 'fill', 'rgba(var(--center-channel-color-rgb), 0.64)'],
        ['.input-clear', 'color', 'rgba(var(--center-channel-color-rgb), 0.64)'],
        ['.input-clear:hover', 'color', 'rgba(var(--center-channel-color-rgb), 0.8)'],
        ['.input-clear:active', 'color', 'var(--center-channel-color)'],
        ['.search__form .search__font-icon', 'color', 'rgba(var(--global-header-text-rgb), 0.64)'],
        ['.search__form .input-clear-x', 'color', 'rgba(var(--global-header-text-rgb), 0.64)'],
        ['.search__form:focus-within .search__font-icon', 'color', 'rgba(var(--center-channel-color-rgb), 0.64)'],
        ['.search__form:focus-within .input-clear-x', 'color', 'rgba(var(--center-channel-color-rgb), 0.64)'],
    ])('%s keeps %s: %s', (sel, prop, value) => {
        expect(resolved(css.search, sel)[prop]).toBe(value);
    });

    test('the only ADR-053 colour lines in _search.scss are the .search-bar text and placeholder and two --sp-link text lines (searchTypeBadge and L478), no icon line', () => {
        const src = fs.readFileSync(FILES.search, 'utf8').split('\n');
        const marked = src.filter((l) => l.includes('// ADR-053') && (/^\s*(fill|color):/).test(l)).map((l) => l.trim());
        expect(marked).toEqual(['color: var(--sp-text-caption); // ADR-053', 'color: var(--sp-text-caption); // ADR-053', 'color: var(--sp-link); // ADR-053', 'color: var(--sp-link); // ADR-053']);
    });
});

describe('3b.4.27 tabs: exact tokens', () => {
    const TAB = '.MessagesOrFilesSelector .tab';

    test('the container bottom border is 1px --sp-border', () => {
        expect(resolved(css.selector, '.MessagesOrFilesSelector')['border-bottom']).toBe('1px solid var(--sp-border)');
    });

    test('.tab is 32 high, transparent, secondary text, square, 2px transparent underline slot', () => {
        expect(resolved(css.selector, TAB)).toMatchObject({
            height: 'var(--sp-control-height-32)',
            'background-color': 'transparent',
            color: 'var(--sp-text-secondary)',
            'border-radius': '0',
            'border-bottom': '2px solid transparent',
        });
    });

    test('.tab declares border-bottom after border: 0, so the underline slot survives the shorthand', () => {
        const props = declsFor(css.selector, TAB).map((d) => d.prop);
        expect(props.indexOf('border')).toBeGreaterThanOrEqual(0);
        expect(props.indexOf('border-bottom')).toBeGreaterThan(props.indexOf('border'));
    });

    test('.tab line-height keeps the label centred above the 2px underline', () => {
        expect(resolved(css.selector, TAB)['line-height']).toBe('calc(var(--sp-control-height-32) - 2px)');
    });

    test('.tab transitions colour and underline with the motion tokens, no literal duration or easing', () => {
        const t = resolved(css.selector, TAB).transition;
        expect(t).toBe('color var(--sp-duration) var(--sp-ease), border-color var(--sp-duration) var(--sp-ease)');
        expect(t.replace(/var\([^)]*\)/g, '')).not.toMatch(/\d+m?s\b|\bease(-in|-out|-in-out)?\b|cubic-bezier/);
    });

    test('.tab.active: 2px --sp-primary underline colour, caption text, transparent, square', () => {
        expect(resolved(css.selector, `${TAB}.active`)).toEqual({
            'border-radius': '0',
            'border-bottom-color': 'var(--sp-primary)',
            'background-color': 'transparent',
            color: 'var(--sp-text-caption)',
        });
    });

    test('.tab.active no longer uses --button-bg or its -rgb tint', () => {
        expect(css.selector).not.toMatch(/var\(--button-bg(-rgb)?\)/);
    });

    test('active counter uses --sp-selected', () => {
        expect(resolved(css.selector, `${TAB}.active .counter`)['background-color']).toBe('var(--sp-selected)');
    });
});

describe('3b.4.27 result rows', () => {
    test('.search-item__container .post transitions background-color with the motion tokens', () => {
        expect(resolved(css.search, '.search-item__container .post').transition).toBe('background-color var(--sp-duration) var(--sp-ease)');
    });

    test('.search-item__container .post:hover is --sp-hover', () => {
        expect(resolved(css.search, '.search-item__container .post:hover').background).toBe('var(--sp-hover)');
    });

    test('the row padding and margin are unchanged', () => {
        expect(resolved(css.search, '.search-item__container .post')).toMatchObject({padding: '1em 16px', margin: '0'});
    });
});

describe('3b.4.27 file card (.FileSearchResultItem)', () => {
    test('card bg, 1px card border, radius 8', () => {
        expect(resolved(css.card, '.FileSearchResultItem')).toMatchObject(CARD);
    });

    test('name is 14/500 (on .fileData)', () => {
        expect(resolved(css.card, '.FileSearchResultItem .fileData')).toMatchObject({
            'font-size': 'var(--sp-font-size-14)',
            'font-weight': 'var(--sp-font-weight-500)',
        });
    });

    test('meta is 12, tertiary text, its children at opacity 1', () => {
        expect(resolved(css.card, '.FileSearchResultItem .fileData .fileMetadata')).toMatchObject({
            color: 'var(--sp-text-tertiary)',
            'font-size': 'var(--sp-font-size-12)',
            'font-weight': '400',
        });
        expect(resolved(css.card, '.FileSearchResultItem .fileData .fileMetadata > :not(.Tag)').opacity).toBe('1');
    });

    test('no 0.73 opacity is left in the card or on the chip meta (the .image-preload spinner is out of scope)', () => {
        expect(css.card).not.toMatch(/opacity:\s*0\.73/);
        const chipMeta: string[] = [];
        postcss.parse(css.files).walkDecls('opacity', (d) => {
            const sel = (d.parent as Rule).selector ?? '';
            if ((/post-image__(type|size|name|details)/).test(sel) && d.value === '0.73') {
                chipMeta.push(sel);
            }
        });
        expect(chipMeta).toEqual([]);
    });
});

describe('3b.4.27 attachment chip and composer preview', () => {
    test.each(['.post-image__column', '.file-preview'])('%s uses the card tokens', (sel) => {
        expect(resolved(css.files, sel)).toMatchObject(CARD);
    });

    test('.post-image__details base text is 12', () => {
        expect(resolved(css.files, '.post-image__details')['font-size']).toBe('var(--sp-font-size-12)');
    });

    test('name is 14/500', () => {
        expect(resolved(css.files, '.post-image__details .post-image__detail_wrapper .post-image__detail .post-image__name')).toMatchObject({
            'font-size': 'var(--sp-font-size-14)',
            'font-weight': 'var(--sp-font-weight-500)',
        });
    });

    test.each(['.post-image__type', '.post-image__size'])('%s is tertiary at opacity 1', (leaf) => {
        expect(resolved(css.files, `.post-image__details .post-image__detail_wrapper .post-image__detail ${leaf}`)).toMatchObject({
            color: 'var(--sp-text-tertiary)',
            opacity: '1',
        });
    });

    test.each([
        '.post-image__details.compact .post-image__name',
        '.post-image__details .post-image__detail_wrapper .post-image__detail.compact .post-image__name',
    ])('the compact rule %s still sets 12px', (sel) => {
        expect(resolved(css.files, sel)['font-size']).toBe('12px');
    });
});

describe('3b.4.27 dead rule removed', () => {
    test('.SearchResults .messages-or-files .active is gone (and its --buton-bg-rgb typo)', () => {
        expect(declsFor(css.results, '.SearchResults .messages-or-files .active')).toEqual([]);
        expect(css.results).not.toContain('--buton-bg-rgb');
        expect(fs.readFileSync(FILES.results, 'utf8')).not.toContain('buton');
    });

    test('the sibling .messages-or-files a rule is kept', () => {
        expect(resolved(css.results, '.SearchResults .messages-or-files a').padding).toBe('4px 12px');
    });
});

describe('3b.4.27 every AC token is defined with the expected value', () => {
    const root = resolved(tokensCss, ':root');
    test.each([
        ['--sp-control-height-32', '32px'],
        ['--sp-radius-4', '4px'],
        ['--sp-radius-8', '8px'],
        ['--sp-font-size-12', '12px'],
        ['--sp-font-size-14', '14px'],
        ['--sp-font-weight-500', '500'],
        ['--sp-hover', 'rgba(var(--sp-text-base-rgb), 0.04)'],
        ['--sp-selected', 'rgba(var(--sp-text-base-rgb), 0.08)'],
        ['--sp-border', 'rgba(var(--sp-text-base-rgb), 0.09)'],
        ['--sp-text-secondary', 'rgba(var(--sp-text-base-rgb), 0.72)'],
        ['--sp-text-tertiary', 'rgba(var(--sp-text-base-rgb), 0.5)'],
        ['--sp-text-caption', 'rgb(var(--sp-text-base-rgb))'],
        ['--sp-primary', 'var(--button-bg)'],
    ])('%s = %s', (name, value) => {
        expect(root[name]).toBe(value);
    });

    test('--sp-duration and --sp-ease are defined', () => {
        expect(root['--sp-duration']).toBeTruthy();
        expect(root['--sp-ease']).toBeTruthy();
    });

    test.each(['light', 'dark', 'custom-light', 'custom-dark'])('%s theme defines --sp-focus, --sp-card-bg, --sp-card-border', (mode) => {
        const block = resolved(tokensCss, `html[data-sp-theme=${mode}]`);
        expect(block['--sp-focus']).toBeTruthy();
        expect(block['--sp-card-bg']).toBeTruthy();
        expect(block['--sp-card-border']).toBeTruthy();
    });
});

// ---- 2. token rule on the added lines (ADR-053 markers) -----------------------------------------

type Marked = {file: FileKey; line: number; prop: string; value: string};

// Added lines carry `// ADR-053`; read them from source (no git at test time).
function markedLines(): Marked[] {
    const out: Marked[] = [];
    for (const k of KEYS) {
        fs.readFileSync(FILES[k], 'utf8').split('\n').forEach((l, i) => {
            const m = (/^\s*([\w-]+)\s*:\s*(.+?);\s*\/\/\s*ADR-053\b/).exec(l);
            if (m) {
                out.push({file: k, line: i + 1, prop: m[1], value: m[2]});
            }
        });
    }
    return out;
}

const MARKED = markedLines();

describe('3b.4.27 token rule (ADR-053) on the added lines', () => {
    test('there are added lines in every changed file except search_results.scss (a pure removal)', () => {
        const files = new Set(MARKED.map((m) => m.file));
        expect(files).toEqual(new Set(['files', 'search', 'selector', 'card']));
    });

    test('every ADR-053 line parses as a single declaration (no marker on a selector or a blank)', () => {
        let count = 0;
        for (const k of KEYS) {
            count += fs.readFileSync(FILES[k], 'utf8').split('\n').filter((l) => l.includes('ADR-053')).length;
        }
        expect(MARKED).toHaveLength(count);
    });

    test('no hex, rgb literal, banned var, $var or v() on any added line', () => {
        const bad = MARKED.flatMap((m) => tokenViolations([m]).map((v) => `${m.file}:${m.line} ${v}`));
        expect(bad).toEqual([]);
    });

    test('every colour on an added scss line is an --sp-* token or transparent (no header-text tint left in scss)', () => {
        const colourProps = /^(color|background|background-color|border|border-bottom|border-bottom-color)$/;
        const bad = MARKED.filter((m) => colourProps.test(m.prop)).filter((m) => {
            const v = m.value.replace(/\b\d+px solid\s+/, '');
            return !(/^(var\(--sp-[\w-]+\)|transparent)$/).test(v);
        });
        expect(bad).toEqual([]);
    });

    test('every font-size, font-weight, height and border-radius on an added line is a token (0 radius aside)', () => {
        const bad = MARKED.filter((m) => (/^(font-size|font-weight|height|border-radius)$/).test(m.prop)).
            filter((m) => !(/^var\(--sp-[\w-]+\)$/).test(m.value) && m.value !== '0');
        expect(bad).toEqual([]);
    });

    test('the only px literals on added lines are border widths, the tab padding and the underline offset', () => {
        const px = MARKED.filter((m) => (/\d+px/).test(m.value)).map((m) => `${m.prop}: ${m.value}`);
        for (const p of px) {
            expect(p).toMatch(/^(border(-bottom)?: [12]px solid |padding: 0 12px$|line-height: calc\(var\(--sp-control-height-32\) - 2px\)$)/);
        }
    });

    test('the --global-header-text-rgb alias resolves to an allowed theme slot (--sidebar-header-text-color-rgb)', () => {
        const vars = fs.readFileSync(path.join(sassDir, 'base', '_css_variables.scss'), 'utf8');
        expect(vars).toContain('--global-header-text-rgb: var(--sidebar-header-text-color-rgb);');
    });
});

// ---- 3. cascade on the rendered components ------------------------------------------------------

type Spec = [number, number, number];

function specificity(sel: string): Spec {
    const s = sel.replace(/::[\w-]+/g, ' x');
    const ids = (s.match(/#[\w-]+/g) ?? []).length;
    const classes = (s.match(/\.[\w-]+|\[[^\]]+\]|:(?!not\b|is\b|where\b)[\w-]+/g) ?? []).length;
    const types = (s.replace(/\[[^\]]+\]|\([^)]*\)/g, '').match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) ?? []).length;
    return [ids, classes, types];
}

const cmpSpec = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

function inAtRule(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if ((p as AtRule).type === 'atrule') {
            return true;
        }
    }
    return false;
}

type Hit = {spec: Spec; order: number; value: string};
type CssRule = {selectors: string[]; decls: Array<{prop: string; value: string}>; order: number};

function rulesOf(sources: string[]): CssRule[] {
    const out: CssRule[] = [];
    for (const source of sources) {
        postcss.parse(source).walkRules((rule) => {
            if (inAtRule(rule)) {
                return;
            }
            const decls: Array<{prop: string; value: string}> = [];
            rule.walkDecls((d) => {
                if (d.parent === rule) {
                    decls.push({prop: d.prop, value: d.value});
                }
            });
            out.push({selectors: rule.selectors, decls, order: out.length});
        });
    }
    return out;
}

const ALL_RULES = rulesOf(KEYS.map((k) => css[k]));

const toState = (sel: string) => sel.replace(/:hover(?![\w-])/g, '.is-hover').replace(/:focus-within(?![\w-])/g, '.is-focus-within');

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

function own(el: Element, prop: string, rules: CssRule[] = ALL_RULES): string | undefined {
    let best: Hit | undefined;
    for (const r of rules) {
        const matching = r.selectors.filter((s) => safeMatches(el, toState(s)));
        if (!matching.length) {
            continue;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop()!;
        for (const d of r.decls) {
            if (d.prop !== prop) {
                continue;
            }
            if (!best || cmpSpec(spec, best.spec) > 0 || (cmpSpec(spec, best.spec) === 0 && r.order >= best.order)) {
                best = {spec, order: r.order, value: d.value};
            }
        }
    }
    return best?.value;
}

const INHERITED = new Set(['color', 'font-size', 'font-weight']);

function computed(el: Element, prop: string): string | undefined {
    for (let e: Element | null = el; e; e = e.parentElement) {
        const v = own(e, prop);
        if (v !== undefined && v !== 'inherit') {
            return v;
        }
        if (v === undefined && !INHERITED.has(prop)) {
            return undefined;
        }
    }
    return undefined;
}

function q(root: ParentNode, sel: string): Element {
    const el = root.querySelector(sel);
    if (!el) {
        throw new Error(`no element for ${sel}`);
    }
    return el;
}

describe('3b.4.27 cascade on the rendered components', () => {
    describe('NewSearch (desktop header box, styled-components CSS)', () => {
        // styled-components injects plain text CSS into <style> tags outside production; parse what NewSearch adds.
        const renderNew = () => {
            const {container} = renderWithContext(React.createElement(NewSearch));
            const text = Array.from(document.querySelectorAll('style')).map((s) => s.textContent ?? '').join('\n');
            return {box: q(container, '#searchFormContainer'), rules: rulesOf([text])};
        };

        // styled-components minifies the whitespace after commas; normalise before comparing.
        const sc = (el: Element, prop: string, rules: CssRule[]) => own(el, prop, rules)?.replace(/,\s*/g, ', ');

        test('the rendered #searchFormContainer gets its styled-components class rules', () => {
            const {box, rules} = renderNew();
            expect(rules.some((r) => r.selectors.some((s) => safeMatches(box, toState(s))))).toBe(true);
        });

        test('rest: 32 high, radius 4, 14px, header-text 0.08 fill, 0.16 border, 0.64 text, tokenised transition', () => {
            const {box, rules} = renderNew();
            expect(sc(box, 'height', rules)).toBe('var(--sp-control-height-32)');
            expect(sc(box, 'border-radius', rules)).toBe('var(--sp-radius-4)');
            expect(sc(box, 'font-size', rules)).toBe('var(--sp-font-size-14)');
            expect(sc(box, 'background-color', rules)).toBe(hdr('0.08'));
            expect(sc(box, 'border', rules)).toBe(`1px solid ${hdr('0.16')}`);
            expect(sc(box, 'color', rules)).toBe(hdr('0.64'));
            expect(sc(box, 'transition', rules)).toBe('background-color var(--sp-duration) var(--sp-ease)');
        });

        test('hover: fill 0.16, border-color 0.32, text 0.88; the 1px border width stays', () => {
            const {box, rules} = renderNew();
            box.classList.add('is-hover');
            expect(sc(box, 'background-color', rules)).toBe(hdr('0.16'));
            expect(sc(box, 'border-color', rules)).toBe(hdr('0.32'));
            expect(sc(box, 'color', rules)).toBe(hdr('0.88'));
            expect(sc(box, 'border', rules)).toBe(`1px solid ${hdr('0.16')}`);
        });
    });

    describe('SearchBar inside .search-bar__container (legacy RHS box)', () => {
        const renderBar = (isFocused = false) => renderWithContext(
            React.createElement('div', {className: 'search-bar__container channel-header alt'},
                React.createElement(SearchBar, {
                    searchTerms: '',
                    updateHighlightedSearchHint: jest.fn(),
                    handleChange: jest.fn(),
                    handleSubmit: jest.fn(),
                    handleEnterKey: jest.fn(),
                    handleClear: jest.fn(),
                    handleFocus: jest.fn(),
                    handleBlur: jest.fn(),
                    keepFocused: false,
                    setKeepFocused: jest.fn(),
                    isFocused,
                    suggestionProviders: [],
                    isSearchingTerm: false,
                    isSideBarRight: true,
                    searchType: '',
                }),
            ),
        ).container;

        test('rest: 32 high, radius 4, --sp-hover fill, 1px --sp-border', () => {
            const form = q(renderBar(), 'form.search__form');
            expect(form.classList.contains('search__form--focused')).toBe(false);
            expect(own(form, 'height')).toBe('var(--sp-control-height-32)');
            expect(own(form, 'border-radius')).toBe('var(--sp-radius-4)');
            expect(own(form, 'background')).toBe('var(--sp-hover)');
            expect(own(form, 'border')).toBe('1px solid var(--sp-border)');
        });

        test('the input renders .search-bar at 14px in --sp-text-caption', () => {
            const input = q(renderBar(), '.search__form .search-bar');
            expect(computed(input, 'font-size')).toBe('var(--sp-font-size-14)');
            expect(own(input, 'color')).toBe('var(--sp-text-caption)');
        });

        test('hover: --sp-selected fill and --sp-text-placeholder border', () => {
            const form = q(renderBar(), 'form.search__form');
            form.classList.add('is-hover');
            expect(own(form, 'background')).toBe('var(--sp-selected)');
            expect(own(form, 'border')).toBe('1px solid var(--sp-text-placeholder)');
        });

        test('active: --sp-selected fill', () => {
            const form = q(renderBar(), 'form.search__form');
            form.classList.add('active');
            expect(own(form, 'background')).toBe('var(--sp-selected)');
        });

        test('focused: 2px --sp-focus border and the centre background beat rest; text goes to the centre colour', () => {
            const root = renderBar(true);
            const form = q(root, 'form.search__form');
            expect(form.classList.contains('search__form--focused')).toBe(true);
            form.classList.add('is-focus-within');
            expect(own(form, 'border')).toBe('2px solid var(--sp-focus)');
            expect(own(form, 'background')).toBe('var(--center-channel-bg)');
            expect(own(q(root, '.search-bar'), 'color')).toBe('rgb(var(--center-channel-color-rgb))');
        });

        test('focused + hover: the focus border wins over the placeholder border, the centre fill over --sp-selected', () => {
            const form = q(renderBar(true), 'form.search__form');
            form.classList.add('is-focus-within', 'is-hover');
            expect(own(form, 'border')).toBe('2px solid var(--sp-focus)');
            expect(own(form, 'background')).toBe('var(--center-channel-bg)');
        });

        test('ADR-054: the magnifier icon keeps its header-text 0.64 colour', () => {
            const icon = q(renderBar(), '.search__form .search__font-icon');
            expect(own(icon, 'color')).toBe(hdr('0.64'));
        });

        test('outside .search-bar__container the box gets no 32 height and no border (scoped rule)', () => {
            const {container} = renderWithContext(
                React.createElement('div', {className: 'search-bar-container--global'},
                    React.createElement('form', {className: 'search__form'}),
                ),
            );
            const form = q(container, 'form.search__form');
            expect(own(form, 'height')).toBeUndefined();
            expect(own(form, 'border')).toBeUndefined();
            expect(own(form, 'background')).toBe('var(--sp-hover)');
        });
    });

    describe('MessagesOrFilesSelector', () => {
        const renderSel = (selected: 'messages' | 'files') => renderWithContext(
            React.createElement(MessagesOrFilesSelector, {
                selected,
                selectedFilter: 'all',
                messagesCounter: '5',
                filesCounter: '2',
                isFilesTabEnabled: true,
                crossTeamSearchEnabled: false,
                onChange: jest.fn(),
                onFilter: jest.fn(),
                onTeamChange: jest.fn(),
            }),
        ).container;

        test('container: 1px --sp-border bottom border', () => {
            expect(own(q(renderSel('messages'), '.MessagesOrFilesSelector'), 'border-bottom')).toBe('1px solid var(--sp-border)');
        });

        test('inactive tab: 32 high, transparent, secondary text, transparent underline', () => {
            const tab = q(renderSel('messages'), 'button.files-tab');
            expect(tab.classList.contains('active')).toBe(false);
            expect(own(tab, 'height')).toBe('var(--sp-control-height-32)');
            expect(own(tab, 'background-color')).toBe('transparent');
            expect(computed(tab, 'color')).toBe('var(--sp-text-secondary)');
            expect(own(tab, 'border-bottom')).toBe('2px solid transparent');
            expect(own(tab, 'border-bottom-color')).toBeUndefined();
        });

        test('active tab: --sp-primary underline colour and caption text', () => {
            const tab = q(renderSel('messages'), 'button.messages-tab');
            expect(tab.classList.contains('active')).toBe(true);
            expect(own(tab, 'border-bottom-color')).toBe('var(--sp-primary)');
            expect(computed(tab, 'color')).toBe('var(--sp-text-caption)');
            expect(own(tab, 'background-color')).toBe('transparent');
            expect(own(tab, 'border-radius')).toBe('0');
        });

        test('switching to files moves the underline to the files tab', () => {
            const root = renderSel('files');
            expect(own(q(root, 'button.files-tab'), 'border-bottom-color')).toBe('var(--sp-primary)');
            expect(own(q(root, 'button.messages-tab'), 'border-bottom-color')).toBeUndefined();
        });

        test('counters: --sp-selected on the active tab, legacy tint on the inactive one', () => {
            const root = renderSel('messages');
            expect(own(q(root, 'button.messages-tab .counter'), 'background-color')).toBe('var(--sp-selected)');
            expect(own(q(root, 'button.files-tab .counter'), 'background-color')).toBe('rgba(var(--center-channel-color-rgb), 0.08)');
        });

        test('the tab transition uses the motion tokens', () => {
            expect(own(q(renderSel('messages'), 'button.messages-tab'), 'transition')).toBe('color var(--sp-duration) var(--sp-ease), border-color var(--sp-duration) var(--sp-ease)');
        });
    });

    describe('result row (.search-item__container .post)', () => {
        const mountRow = () => {
            const {container} = renderWithContext(
                React.createElement('div', {className: 'search-item__container'},
                    React.createElement('div', {className: 'post'}),
                ),
            );
            return q(container, '.post');
        };

        test('rest: no background, the tokenised transition', () => {
            const post = mountRow();
            expect(own(post, 'background')).toBeUndefined();
            expect(own(post, 'transition')).toBe('background-color var(--sp-duration) var(--sp-ease)');
        });

        test('hover: --sp-hover', () => {
            const post = mountRow();
            post.classList.add('is-hover');
            expect(own(post, 'background')).toBe('var(--sp-hover)');
        });

        test('with _post.scss loaded first, the hover still resolves to --sp-hover through either property', () => {
            const rules = rulesOf([compileScss(path.join(sassDir, 'components', '_post.scss')), css.search]);
            const post = mountRow();
            post.classList.add('is-hover');
            const bg = own(post, 'background', rules);
            const bgc = own(post, 'background-color', rules);
            expect(bg).toBe('var(--sp-hover)');
            expect(bgc === undefined || bgc === 'var(--sp-hover)').toBe(true);
            expect(own(post, 'transition', rules)).toBe('background-color var(--sp-duration) var(--sp-ease)');
        });
    });

    describe('FileSearchResultItem', () => {
        const renderCard = () => renderWithContext(
            React.createElement(FileSearchResultItem, {
                channelId: 'channel_id',
                fileInfo: TestHelper.getFileInfoMock({name: 'report.pdf', extension: 'pdf', size: 2048, post_id: 'post_id', delete_at: 0}),
                teamName: 'team',
                channelDisplayName: '',
                channelType: 'O',
                actions: {openModal: jest.fn()},
            } as unknown as React.ComponentProps<typeof FileSearchResultItem>),
        ).container;

        test('card: card bg, card border, radius 8', () => {
            const card = q(renderCard(), 'button.FileSearchResultItem');
            expect(own(card, 'background')).toBe('var(--sp-card-bg)');
            expect(own(card, 'border')).toBe('1px solid var(--sp-card-border)');
            expect(own(card, 'border-radius')).toBe('var(--sp-radius-8)');
        });

        test('name: 14/500 inherited from .fileData', () => {
            const name = q(renderCard(), '.fileDataName');
            expect(computed(name, 'font-size')).toBe('var(--sp-font-size-14)');
            expect(computed(name, 'font-weight')).toBe('var(--sp-font-weight-500)');
        });

        test('meta: 12, weight 400, tertiary; each non-tag child at opacity 1', () => {
            const root = renderCard();
            const meta = q(root, '.fileMetadata');
            expect(computed(meta, 'font-size')).toBe('var(--sp-font-size-12)');
            expect(computed(meta, 'font-weight')).toBe('400');
            expect(computed(meta, 'color')).toBe('var(--sp-text-tertiary)');
            const kids = Array.from(meta.children).filter((c) => !c.classList.contains('Tag'));
            expect(kids.length).toBeGreaterThan(0);
            for (const kid of kids) {
                expect(own(kid, 'opacity')).toBe('1');
                expect(computed(kid, 'color')).toBe('var(--sp-text-tertiary)');
            }
        });
    });

    describe('FilePreview (composer)', () => {
        const fileInfo = TestHelper.getFileInfoMock({id: 'f1', name: 'notes.txt', extension: 'txt', size: 100, delete_at: 0});
        const renderPreview = (compactMode: boolean) => renderWithContext(
            React.createElement(FilePreview, {
                enableSVGs: false,
                fileInfos: [fileInfo],
                uploadsInProgress: [],
                uploadsProgressPercent: {},
                onRemove: jest.fn(),
                compactMode,
                actions: {openModal: jest.fn()},
            } as unknown as React.ComponentProps<typeof FilePreview>),
        ).container;

        test('item: .file-preview.post-image__column with the card tokens', () => {
            const item = q(renderPreview(false), '[data-testid="file-preview-item"]');
            expect(item.classList.contains('file-preview')).toBe(true);
            expect(item.classList.contains('post-image__column')).toBe(true);
            expect(own(item, 'background')).toBe('var(--sp-card-bg)');
            expect(own(item, 'border')).toBe('1px solid var(--sp-card-border)');
            expect(own(item, 'border-radius')).toBe('var(--sp-radius-8)');
        });

        test('name 14/500; type and size tertiary at opacity 1', () => {
            const root = renderPreview(false);
            const name = q(root, '.post-image__detail .post-image__name');
            expect(computed(name, 'font-size')).toBe('var(--sp-font-size-14)');
            expect(computed(name, 'font-weight')).toBe('var(--sp-font-weight-500)');
            for (const sel of ['.post-image__type', '.post-image__size']) {
                const el = q(root, sel);
                expect(own(el, 'color')).toBe('var(--sp-text-tertiary)');
                expect(own(el, 'opacity')).toBe('1');
            }
        });

        test('compact: the .post-image__detail.compact rule still forces the name to 12px', () => {
            const root = renderPreview(true);
            expect(q(root, '.post-image__detail').classList.contains('compact')).toBe(true);
            const name = q(root, '.post-image__name');
            expect(computed(name, 'font-size')).toBe('12px');
        });
    });

    describe('FileAttachment (post chip)', () => {
        const renderChip = (compactDisplay: boolean) => renderWithContext(
            React.createElement(FileAttachment, {
                fileInfo: TestHelper.getFileInfoMock({id: 'thumb', name: 'spec.pdf', extension: 'pdf', size: 100, delete_at: 0}),
                handleImageClick: jest.fn(),
                index: 0,
                canDownloadFiles: true,
                enableSVGs: false,
                enablePublicLink: false,
                pluginMenuItems: [],
                currentChannel: TestHelper.getChannelMock(),
                isFileRejected: false,
                handleFileDropdownOpened: jest.fn(),
                compactDisplay,
                actions: {openModal: jest.fn()},
            } as unknown as React.ComponentProps<typeof FileAttachment>),
        ).container;

        test('chip: .post-image__column with the card tokens', () => {
            const col = q(renderChip(false), '.post-image__column');
            expect(own(col, 'background')).toBe('var(--sp-card-bg)');
            expect(own(col, 'border')).toBe('1px solid var(--sp-card-border)');
            expect(own(col, 'border-radius')).toBe('var(--sp-radius-8)');
        });

        test('full: name 14/500, type and size tertiary at opacity 1', () => {
            const root = renderChip(false);
            const name = q(root, '.post-image__detail .post-image__name');
            expect(computed(name, 'font-size')).toBe('var(--sp-font-size-14)');
            expect(computed(name, 'font-weight')).toBe('var(--sp-font-weight-500)');
            expect(own(q(root, '.post-image__type'), 'color')).toBe('var(--sp-text-tertiary)');
            expect(own(q(root, '.post-image__size'), 'opacity')).toBe('1');
        });

        test('compact: .post-image__details.compact keeps the overlay name at 12px', () => {
            const root = renderChip(true);
            expect(q(root, '.post-image__details').classList.contains('compact')).toBe(true);
            const name = q(root, '.post-image__details .post-image__name');
            expect(computed(name, 'font-size')).toBe('12px');
        });
    });
});

// ---- 4. contrast on the built-in themes ---------------------------------------------------------

type RGB = [number, number, number];

function hexRgb(hex: string): RGB {
    const h = hex.replace('#', '');
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
}

function over(fg: RGB, alpha: number, bg: RGB): RGB {
    return fg.map((c, i) => (c * alpha) + (bg[i] * (1 - alpha))) as RGB;
}

function luminance(rgb: RGB): number {
    const [r, g, b] = rgb.map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
}

function contrast(a: RGB, b: RGB): number {
    const [x, y] = [luminance(a), luminance(b)].sort((p, q2) => q2 - p);
    return (x + 0.05) / (y + 0.05);
}

const themeBlock = (mode: string) => resolved(tokensCss, `html[data-sp-theme=${mode}]`);

// The global header paints no background of its own (global_header.scss): it sits on the #root backdrop
// (--sp-app-bg, when the app bar is shown) or on the body (--sidebar-header-bg, otherwise). NewSearchContainer is
// checked on both. The legacy `.search__form` box renders in the RHS on the centre panel and is checked there.
type ThemeT = typeof Preferences.THEMES.sticky_pigeon_light;
const SURFACES: Array<[string, (mode: string, t: ThemeT) => RGB]> = [
    ['app-bg backdrop', (mode) => hexRgb(themeBlock(mode)['--sp-app-bg'])],
    ['sidebar-header-bg (no rail)', (_mode, t) => hexRgb(t.sidebarHeaderBg)],
];

const BUILT_IN = [
    ['sticky_pigeon_light', 'light'],
    ['sticky_pigeon_dark', 'dark'],
] as const;

const CASES = BUILT_IN.flatMap(([name, mode]) => SURFACES.map(([surfaceName, surface]) => {
    const t = Preferences.THEMES[name];
    return {name, mode, surfaceName, theme: t, surface: surface(mode, t), text: hexRgb(t.sidebarHeaderTextColor)};
}));

describe('3b.4.27 header surface and --global-header-text-rgb', () => {
    test('the global header paints no background, so the box sits on the backdrop behind it', () => {
        const header = compileScss(path.join(compDir, 'global_header', 'global_header.scss'));
        const decls = resolved(header, '.globalHeader');
        expect(decls.background).toBeUndefined();
        expect(decls['background-color']).toBeUndefined();
    });

    test('the rail #root backdrop is --sp-app-bg, defined as a hex in the light and dark blocks', () => {
        expect(fs.readFileSync(path.join(sassDir, 'base', '_structure.scss'), 'utf8')).toContain('background-color: var(--sp-app-bg);');
        expect(themeBlock('light')['--sp-app-bg']).toMatch(/^#[0-9a-f]{6}$/i);
        expect(themeBlock('dark')['--sp-app-bg']).toMatch(/^#[0-9a-f]{6}$/i);
    });

    test('--global-header-text-rgb is declared at :root from --sidebar-header-text-color-rgb', () => {
        const vars = compileScss(path.join(sassDir, 'base', '_css_variables.scss'));
        expect(resolved(vars, ':root')['--global-header-text-rgb']).toBe('var(--sidebar-header-text-color-rgb)');
    });

    test('applyThemeStyles writes --sidebar-header-text-color-rgb from theme.sidebarHeaderTextColor', () => {
        const utils = fs.readFileSync(path.join(srcDir, 'utils', 'utils.tsx'), 'utf8');
        expect(utils).toContain("'sidebar-header-text-color-rgb': toRgbValues(theme.sidebarHeaderTextColor)");
    });

    test.each(Object.entries(Preferences.THEMES))('%s defines sidebarHeaderTextColor as a 6-digit hex', (_name, t) => {
        expect(t.sidebarHeaderTextColor).toMatch(/^#[0-9a-f]{6}$/i);
    });

    test('a custom theme that omits sidebarHeaderTextColor gets a default from setThemeDefaults', () => {
        const t = setThemeDefaults({type: 'custom', centerChannelBg: '#ffffff'});
        expect(t.sidebarHeaderTextColor).toMatch(/^#[0-9a-f]{6}$/i);
    });
});

describe('3b.4.27 desktop header box (NewSearchContainer) contrast on the built-in themes', () => {
    test.each(CASES)('$name on $surfaceName: the composited rest fill differs visibly from the surface (>= 1.1:1)', ({surface, text}) => {
        expect(contrast(over(text, 0.08, surface), surface)).toBeGreaterThanOrEqual(1.1);
    });

    test.each(CASES)('$name on $surfaceName: hover (0.16) moves further from the surface than rest (0.08)', ({surface, text}) => {
        expect(contrast(over(text, 0.16, surface), surface)).toBeGreaterThan(contrast(over(text, 0.08, surface), surface));
    });

    test.each(CASES)('$name on $surfaceName: the border is more visible than the fill, at rest and on hover', ({surface, text}) => {
        expect(contrast(over(text, 0.16, surface), surface)).toBeGreaterThan(contrast(over(text, 0.08, surface), surface));
        expect(contrast(over(text, 0.32, surface), surface)).toBeGreaterThan(contrast(over(text, 0.16, surface), surface));
    });

    test.each(CASES)('$name on $surfaceName: rest text (0.64) is >= 4.5:1 on the rest box (0.08)', ({surface, text}) => {
        const box = over(text, 0.08, surface);
        expect(contrast(over(text, 0.64, box), box)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(CASES)('$name on $surfaceName: hover text (0.88) is >= 4.5:1 on the hover box (0.16)', ({surface, text}) => {
        const box = over(text, 0.16, surface);
        expect(contrast(over(text, 0.88, box), box)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(CASES)('$name on $surfaceName: hover text is not weaker than rest text', ({surface, text}) => {
        const rest = over(text, 0.08, surface);
        const hov = over(text, 0.16, surface);
        expect(contrast(over(text, 0.88, hov), hov)).toBeGreaterThanOrEqual(contrast(over(text, 0.64, rest), rest));
    });

    test.each(CASES)('$name on $surfaceName: header text polarity is opposite to the surface', ({surface, text}) => {
        expect(luminance(text) > 0.5).toBe(luminance(surface) < 0.5);
    });
});

// Centre-token alphas from :root (rgba(var(--sp-text-base-rgb), a), base = --center-channel-color-rgb).
const rootTok = resolved(tokensCss, ':root');
const tokAlpha = (name: string) => Number((/^rgba\(var\(--sp-text-base-rgb\), ([\d.]+)\)$/).exec(rootTok[name])?.[1]);

describe('3b.4.27 legacy RHS box (.search__form) contrast on the centre panel', () => {
    test('the legacy tokens are --sp-text-base-rgb tints and base maps to --center-channel-color-rgb', () => {
        expect(rootTok['--sp-text-base-rgb']).toBe('var(--center-channel-color-rgb)');
        for (const n of ['--sp-hover', '--sp-selected', '--sp-border', '--sp-text-placeholder']) {
            expect([n, tokAlpha(n)]).toEqual([n, expect.any(Number)]);
            expect(Number.isNaN(tokAlpha(n))).toBe(false);
        }
        expect(rootTok['--sp-text-caption']).toBe('rgb(var(--sp-text-base-rgb))');
    });

    test.each(BUILT_IN)('%s: the rest fill (--sp-hover) differs from the panel, hover (--sp-selected) differs more', (name) => {
        const t = Preferences.THEMES[name];
        const [panel, base] = [hexRgb(t.centerChannelBg), hexRgb(t.centerChannelColor)];
        const rest = contrast(over(base, tokAlpha('--sp-hover'), panel), panel);
        const hov = contrast(over(base, tokAlpha('--sp-selected'), panel), panel);
        expect(rest).toBeGreaterThan(1);
        expect(hov).toBeGreaterThan(rest);
    });

    test.each(BUILT_IN)('%s: the hover border (--sp-text-placeholder) is stronger than the rest border (--sp-border)', (name) => {
        const t = Preferences.THEMES[name];
        const [panel, base] = [hexRgb(t.centerChannelBg), hexRgb(t.centerChannelColor)];
        expect(contrast(over(base, tokAlpha('--sp-text-placeholder'), panel), panel)).
            toBeGreaterThan(contrast(over(base, tokAlpha('--sp-border'), panel), panel));
    });

    test.each(BUILT_IN.flatMap(([name]) => [[name, 'rest', '--sp-hover'], [name, 'hover', '--sp-selected']] as const))(
        '%s %s: .search-bar text (--sp-text-caption, opaque base) is >= 4.5:1 on the composited box (%s)',
        (name, _state, fill) => {
            const t = Preferences.THEMES[name];
            const [panel, base] = [hexRgb(t.centerChannelBg), hexRgb(t.centerChannelColor)];
            const box = over(base, tokAlpha(fill), panel);
            expect(contrast(base, box)).toBeGreaterThanOrEqual(4.5);
        },
    );

    test.each(BUILT_IN)('%s: focused text (centre colour) is >= 4.5:1 on the centre background', (name) => {
        const t = Preferences.THEMES[name];
        expect(contrast(hexRgb(t.centerChannelColor), hexRgb(t.centerChannelBg))).toBeGreaterThanOrEqual(4.5);
    });
});
