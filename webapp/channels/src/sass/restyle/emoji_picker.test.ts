// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';
import React from 'react';

import type {Emoji} from '@mattermost/types/emojis';

import EmojiPickerCategoryRow from 'components/emoji_picker/components/emoji_picker_category_row';
import EmojiPickerItem from 'components/emoji_picker/components/emoji_picker_item';
import EmojiPickerSearch from 'components/emoji_picker/components/emoji_picker_search';
import {EMOJI_PER_ROW, ITEM_HEIGHT} from 'components/emoji_picker/constants';
import EmojiPickerTabs from 'components/emoji_picker/emoji_picker_tabs';
import useEmojiPicker from 'components/emoji_picker/use_emoji_picker';

import {renderWithContext} from 'tests/react_testing_utils';
import {WindowSizes} from 'utils/constants';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

// 3b.4.26: emoji picker (docs/plans/phase-3b-restyle.md §2 row 3b.4.26, §1, §8). The two scss files are compiled
// and read as CSS. The cascade tests render the real picker components, match every compiled rule with
// element.matches (:hover/:focus/:focus-within rewritten to classes of the same specificity) and pick the winner by
// specificity and source order. The diff carries no `// ADR-053` markers, so the added declarations are listed here.

jest.mock('components/emoji_picker', () => ({__esModule: true, default: () => null}));

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');

const emoticonsCss = compileScss(path.join(sassDir, 'components', '_emoticons.scss'));
const tabsCss = compileScss(path.join(sassDir, 'components', '_emoji-picker-tabs.scss'));
const tokensCss = compileScss(path.join(sassDir, 'base', '_sp_tokens.scss'));

function vendorFile(rel: string): string {
    const file = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', rel)).find((f) => fs.existsSync(f));
    if (!file) {
        throw new Error(`${rel} not found`);
    }
    return file;
}
const POPOVER_DIR = path.join('@mattermost', 'compass-ui', 'dist', 'components', 'popover-menu');
const compassCss = fs.readFileSync(vendorFile(path.join(POPOVER_DIR, 'PopoverMenu.css')), 'utf8');
const compassClassMap: Record<string, string> = Object.fromEntries(
    [...fs.readFileSync(vendorFile(path.join(POPOVER_DIR, 'PopoverMenu.module.scss.js')), 'utf8').
        matchAll(/"([\w-]+)":\s*"([\w-]+)"/g)].map((m) => [m[1], m[2]]),
);
const POPOVER = '.emoji-picker-popover.emoji-picker-popover:not(#_)';

const SEARCH = '.emoji-picker__search-container';
const TEXT = `${SEARCH} .emoji-picker__text-container`;
const INPUT = `${SEARCH} .emoji-picker__search`;
const ICON = `${SEARCH} .emoji-picker__search-icon`;
const ITEM = '.emoji-picker__item';
const HEADER = '.emoji-picker__items .emoji-picker__category-header';
const TAB_ACTIVE = '.emoji-picker li.custom-emoji-tab.active a';

function resolved(source: string, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(source, selector)) {
        out[d.prop] = d.value;
    }
    return out;
}

function rootTokens(): Record<string, string> {
    const out: Record<string, string> = {};
    postcss.parse(tokensCss).walkRules((r) => {
        if (r.selector === ':root') {
            r.walkDecls((d) => {
                out[d.prop] = d.value;
            });
        }
    });
    return out;
}

// ---- 1. exact tokens per AC selector ------------------------------------------------------------

describe('3b.4.26 exact tokens per AC selector', () => {
    test('.emoji-picker container: popup fill, radius 8, popup shadow, 1px divider border', () => {
        expect(resolved(emoticonsCss, '.emoji-picker')).toMatchObject({
            background: 'var(--sp-popup)',
            'border-radius': 'var(--sp-radius-8)',
            'box-shadow': 'var(--sp-shadow-popup)',
            border: '1px solid var(--sp-divider)',
        });
    });

    test('search container: 32 tall, transparent, 1px --sp-border, radius 4', () => {
        expect(resolved(emoticonsCss, TEXT)).toMatchObject({
            height: '32px',
            background: 'transparent',
            border: '1px solid var(--sp-border)',
            'border-radius': 'var(--sp-radius-4)',
        });
    });

    test('search focus-within changes only the border colour to --sp-focus (border stays 1px)', () => {
        expect(declsFor(emoticonsCss, `${TEXT}:focus-within`)).toEqual([{prop: 'border-color', value: 'var(--sp-focus)'}]);
    });

    test('search input: 30 tall, 14px, transparent', () => {
        expect(resolved(emoticonsCss, INPUT)).toMatchObject({
            height: '30px',
            'font-size': 'var(--sp-font-size-14)',
            background: 'transparent',
        });
    });

    test('search input fills the container: 30 + 2 x 1px border = 32', () => {
        const input = parseInt(resolved(emoticonsCss, INPUT).height, 10);
        const box = parseInt(resolved(emoticonsCss, TEXT).height, 10);
        const border = parseInt(resolved(emoticonsCss, TEXT).border, 10);
        expect(input + (2 * border)).toBe(box);
    });

    test('cell: 32 (control-height-32) square, radius 4', () => {
        expect(resolved(emoticonsCss, ITEM)).toMatchObject({
            width: 'var(--sp-control-height-32)',
            height: 'var(--sp-control-height-32)',
            'border-radius': 'var(--sp-radius-4)',
        });
    });

    test('cell hover and .selected share one rule with --sp-popup-hover', () => {
        for (const s of [`${ITEM}.selected`, `${ITEM}:hover`]) {
            expect(resolved(emoticonsCss, s)['background-color']).toBe('var(--sp-popup-hover)');
        }
    });

    test('cell transition uses the motion tokens on background-color only', () => {
        expect(resolved(emoticonsCss, ITEM).transition).toBe('background-color var(--sp-duration) var(--sp-ease)');
    });

    test('category header: 12/600 --sp-text-secondary', () => {
        expect(resolved(emoticonsCss, HEADER)).toMatchObject({
            color: 'var(--sp-text-secondary)',
            'font-size': 'var(--sp-font-size-12)',
            'font-weight': 'var(--sp-font-weight-600)',
        });
    });

    test('custom-emoji tab: active underline is --sp-primary and keeps !important', () => {
        expect(resolved(tabsCss, TAB_ACTIVE)['border-bottom-color']).toBe('var(--sp-primary)');
        expect(tabsCss).toMatch(/border-bottom-color:\s*var\(--sp-primary\)\s*!important/);
        expect(tabsCss).not.toMatch(/border-bottom-color:\s*var\(--button-bg\)/);
    });

    test('every AC token is defined in _sp_tokens.scss', () => {
        const defined = new Set<string>();
        postcss.parse(tokensCss).walkDecls((d) => {
            defined.add(d.prop);
        });
        const used = [
            '--sp-popup', '--sp-radius-8', '--sp-shadow-popup', '--sp-divider', '--sp-border', '--sp-radius-4', '--sp-focus',
            '--sp-font-size-14', '--sp-control-height-32', '--sp-popup-hover', '--sp-duration', '--sp-ease',
            '--sp-text-tertiary', '--sp-font-size-12', '--sp-font-weight-600', '--sp-primary',
        ];
        expect(used.filter((t) => !defined.has(t))).toEqual([]);
    });

    test('--sp-control-height-32 is 32px, so the cell renders 32 tall', () => {
        expect(rootTokens()['--sp-control-height-32']).toBe('32px');
    });
});

// ---- 2. ADR-054: tab icon colours are pinned -----------------------------------------------------

describe('3b.4.26 ADR-054 tab icon-colour rules are unchanged', () => {
    const PINNED: Array<[string, string]> = [
        ['.emoji-picker li.custom-emoji-tab:not(.active) a svg', 'rgba(var(--center-channel-color-rgb), 0.64)'],
        ['.emoji-picker li.custom-emoji-tab:not(.active) a div', 'rgba(var(--center-channel-color-rgb), 0.64)'],
        ['.emoji-picker li.custom-emoji-tab:not(.active) a:hover svg', 'rgba(var(--center-channel-color-rgb), 0.8)'],
        ['.emoji-picker li.custom-emoji-tab:not(.active) a:hover div', 'rgba(var(--center-channel-color-rgb), 0.8)'],
        ['.emoji-picker li.custom-emoji-tab.active a svg', 'var(--button-bg)'],
        ['.emoji-picker li.custom-emoji-tab.active a div', 'var(--button-bg)'],
        ['.emoji-picker li.custom-emoji-tab.active a:hover svg', 'var(--button-bg)'],
        ['.emoji-picker li.custom-emoji-tab.active a:hover div', 'var(--button-bg)'],
    ];

    test.each(PINNED)('%s keeps color and fill %s', (sel, value) => {
        expect(declsFor(tabsCss, sel)).toEqual([{prop: 'color', value: sel.includes(':not(.active)') ? value : 'var(--sp-link)'}, {prop: 'fill', value}]); // 3b.7.29: active text is --sp-link, the fill stays --button-bg
    });

    test('the active-tab anchor changed only its underline colour', () => {
        expect(declsFor(tabsCss, TAB_ACTIVE)).toEqual([
            {prop: 'width', value: 'max-content'},
            {prop: 'padding-top', value: '7px'},
            {prop: 'border-bottom-color', value: 'var(--sp-primary)'},
        ]);
    });
});

// ---- 3. row pitch and layout --------------------------------------------------------------------

describe('3b.4.26 row pitch matches the virtualised ITEM_HEIGHT', () => {
    const item = resolved(emoticonsCss, ITEM);

    const margin = parseInt(rootTokens()['--sp-space-2'], 10);

    test('margin is one uniform token (same top and bottom): --sp-space-2 = 2px', () => {
        expect(item.margin).toBe('var(--sp-space-2)');
        expect(rootTokens()['--sp-space-2']).toBe('2px');
    });

    test('32 + 2 x margin equals ITEM_HEIGHT, so virtualised rows neither overlap nor leave gaps', () => {
        const cell = parseInt(rootTokens()['--sp-control-height-32'], 10);
        expect(cell + (2 * margin)).toBe(ITEM_HEIGHT);
        expect(ITEM_HEIGHT).toBe(36);
    });

    test('no other row-context rule on the cell changes its height or vertical margin', () => {
        const offenders: string[] = [];
        postcss.parse(emoticonsCss).walkRules((rule) => {
            for (const sel of rule.selectors) {
                // skin-tone and colour-selector cells live in the search bar, not in the virtualised list
                if (!(/\.emoji-picker__item(:nth-of-type\(\w+\)|:last-child|:first-child)?$/).test(sel) || (/skin-tones|color-selector/).test(sel) || sel === ITEM) {
                    continue;
                }
                rule.walkDecls((d) => {
                    if ((/^(height|min-height|max-height|margin|margin-top|margin-bottom|margin-block.*)$/).test(d.prop)) {
                        offenders.push(`${sel} { ${d.prop}: ${d.value} }`);
                    }
                });
            }
        });
        expect(offenders).toEqual([]);
    });

    test('a full row of EMOJI_PER_ROW cells fits the 350px picker (inside its 1px borders)', () => {
        const pitch = parseInt(rootTokens()['--sp-control-height-32'], 10) + (2 * margin);
        const row = resolved(emoticonsCss, '.emoji-picker__row');
        const pad = parseInt(row['padding-inline-start'], 10) + parseInt(row['padding-inline-end'], 10);

        // :nth-of-type(9n) drops the last cell's right margin
        expect(resolved(emoticonsCss, `${ITEM}:nth-of-type(9n)`)['margin-right']).toBe('0');
        const width = (pad + (EMOJI_PER_ROW * pitch)) - margin;
        expect(width).toBeLessThanOrEqual(350 - 2);
    });
});

describe('3b.4.26 focus does not shift the search layout', () => {
    test('no :focus or :focus-within rule moves the search icon', () => {
        const hits: string[] = [];
        postcss.parse(emoticonsCss).walkRules((rule) => {
            for (const sel of rule.selectors) {
                if ((/:focus/).test(sel) && (/emoji-picker__search-icon/).test(sel)) {
                    hits.push(sel);
                }
            }
        });
        expect(hits).toEqual([]);
    });

    test('focus rules set no border width, border shorthand or padding', () => {
        const bad: string[] = [];
        for (const sel of [`${TEXT}:focus-within`, `${INPUT}:focus`]) {
            for (const d of declsFor(emoticonsCss, sel)) {
                if ((/^(border|border-width|border-(top|right|bottom|left)(-width)?|padding.*)$/).test(d.prop)) {
                    bad.push(`${sel} { ${d.prop}: ${d.value} }`);
                }
            }
        }
        expect(bad).toEqual([]);
    });

    test('input :focus only removes the outline', () => {
        expect(declsFor(emoticonsCss, `${INPUT}:focus`)).toEqual([{prop: 'outline', value: 'none'}]);
    });

    test('the icon offset and the input padding are the rest values', () => {
        expect(resolved(emoticonsCss, ICON)).toMatchObject({'padding-top': '8px', 'padding-left': '9px'});
        expect(resolved(emoticonsCss, INPUT).padding).toBe('0 0 0 31px');
    });
});

// ---- 4. cascade on the rendered components ------------------------------------------------------

type Spec = [number, number, number];
const cmpSpec = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

function identEnd(s: string, i: number): number {
    let j = i;
    while (j < s.length && (/[\w-]/).test(s[j])) {
        j++;
    }
    return j;
}

function closeParen(s: string, open: number): number {
    let depth = 0;
    for (let j = open; j < s.length; j++) {
        if (s[j] === '(') {
            depth++;
        } else if (s[j] === ')') {
            depth--;
            if (depth === 0) {
                return j;
            }
        }
    }
    return s.length - 1;
}

function splitTop(s: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let start = 0;
    for (let j = 0; j < s.length; j++) {
        if (s[j] === '(') {
            depth++;
        } else if (s[j] === ')') {
            depth--;
        } else if (s[j] === ',' && depth === 0) {
            out.push(s.slice(start, j));
            start = j + 1;
        }
    }
    out.push(s.slice(start));
    return out.map((x) => x.trim());
}

// Selectors Level 4: :not/:is/:has take their most specific argument, :where counts zero.
function specificity(sel: string): Spec {
    const sp: Spec = [0, 0, 0];
    let i = 0;
    while (i < sel.length) {
        const ch = sel[i];
        if (ch === '#') {
            sp[0]++;
            i = identEnd(sel, i + 1);
        } else if (ch === '.') {
            sp[1]++;
            i = identEnd(sel, i + 1);
        } else if (ch === '[') {
            sp[1]++;
            i = sel.indexOf(']', i) + 1;
        } else if (ch === ':') {
            const pseudoEl = sel[i + 1] === ':';
            const end = identEnd(sel, i + (pseudoEl ? 2 : 1));
            const name = sel.slice(i + (pseudoEl ? 2 : 1), end);
            const close = sel[end] === '(' ? closeParen(sel, end) : -1;
            if (pseudoEl) {
                sp[2]++;
            } else if (close > 0 && ['not', 'is', 'has'].includes(name)) {
                const best = splitTop(sel.slice(end + 1, close)).map(specificity).sort(cmpSpec).pop()!;
                sp[0] += best[0];
                sp[1] += best[1];
                sp[2] += best[2];
            } else if (name !== 'where') {
                sp[1]++;
            }
            i = close > 0 ? close + 1 : end;
        } else if ((/[a-zA-Z]/).test(ch) && (i === 0 || (/[\s>+~(,]/).test(sel[i - 1]))) {
            sp[2]++;
            i = identEnd(sel, i);
        } else {
            i++;
        }
    }
    return sp;
}

function inAtRule(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if ((p as AtRule).type === 'atrule') {
            return true;
        }
    }
    return false;
}

type CssRule = {selectors: string[]; decls: Decl[]; order: number};
const ALL_RULES: CssRule[] = [];
for (const source of [compassCss, emoticonsCss, tabsCss]) {
    postcss.parse(source).walkRules((rule) => {
        if (inAtRule(rule)) {
            return;
        }
        const decls: Decl[] = [];
        rule.walkDecls((d) => {
            if (d.parent === rule) {
                decls.push({prop: d.prop, value: d.value});
            }
        });
        ALL_RULES.push({selectors: rule.selectors, decls, order: ALL_RULES.length});
    });
}

const toState = (sel: string) => sel.
    replace(/:hover(?![\w-])/g, '.is-hover').
    replace(/:focus-within(?![\w-])/g, '.is-focus-within').
    replace(/:focus(?![\w-])/g, '.is-focus').
    replace(/:active(?![\w-])/g, '.is-active');

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

// `prop` may list a shorthand with its longhand (background / background-color): the most specific of them wins.
function own(el: Element, prop: string | string[]): string | undefined {
    const props = Array.isArray(prop) ? prop : [prop];
    let best: {spec: Spec; order: number; value: string} | undefined;
    for (const r of ALL_RULES) {
        const matching = r.selectors.filter((s) => safeMatches(el, toState(s)));
        if (!matching.length) {
            continue;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop()!;
        for (const d of r.decls) {
            if (props.includes(d.prop) && (!best || cmpSpec(spec, best.spec) > 0 || (cmpSpec(spec, best.spec) === 0 && r.order >= best.order))) {
                best = {spec, order: r.order, value: d.value};
            }
        }
    }
    return best?.value;
}

function computed(el: Element, prop: string): string | undefined {
    for (let e: Element | null = el; e; e = e.parentElement) {
        const v = own(e, prop);
        if (v !== undefined && v !== 'inherit') {
            return v;
        }
    }
    return undefined;
}

function background(el: Element): string | undefined {
    return own(el, ['background-color', 'background']);
}

function q(root: ParentNode, sel: string): Element {
    const el = root.querySelector(sel);
    if (!el) {
        throw new Error(`no element for ${sel}`);
    }
    return el;
}

const smile = {
    name: 'smile',
    category: 'smileys-emotion',
    short_name: 'smile',
    short_names: ['smile'],
    unified: '1F604',
} as Emoji;

function inPicker(child: React.ReactElement, inner = 'emoji-picker__items') {
    return renderWithContext(
        React.createElement('div', {className: 'emoji-picker'}, React.createElement('div', {className: inner}, child)),
    ).container;
}

function renderItem(isSelected = false) {
    const row = React.createElement('div', {className: 'emoji-picker__row'},
        React.createElement(EmojiPickerItem, {emoji: smile, rowIndex: 0, isSelected, onClick: jest.fn(), onMouseOver: jest.fn()}));
    return q(inPicker(row), '.emoji-picker__item');
}

function renderSearch() {
    const search = React.createElement(EmojiPickerSearch, {
        value: '',
        cursorCategoryIndex: -1,
        cursorEmojiIndex: -1,
        focus: jest.fn(),
        onEnter: jest.fn(),
        onChange: jest.fn(),
        onKeyDown: jest.fn(),
        resetCursorPosition: jest.fn(),
    });
    return inPicker(search, 'emoji-picker__search-container');
}

describe('3b.4.26 cascade on the rendered emoji picker', () => {
    describe('EmojiPickerItem', () => {
        test('rest: 32x32, radius 4, margin 2, transparent, motion-token transition', () => {
            const el = renderItem();
            expect(el.tagName).toBe('BUTTON');
            expect(own(el, 'width')).toBe('var(--sp-control-height-32)');
            expect(own(el, 'height')).toBe('var(--sp-control-height-32)');
            expect(own(el, 'border-radius')).toBe('var(--sp-radius-4)');
            expect(own(el, 'margin')).toBe('var(--sp-space-2)');
            expect(background(el)).toBe('transparent');
            expect(own(el, 'transition')).toBe('background-color var(--sp-duration) var(--sp-ease)');
        });

        test('hover: --sp-popup-hover', () => {
            const el = renderItem();
            el.classList.add('is-hover');
            expect(background(el)).toBe('var(--sp-popup-hover)');
        });

        test('selected (keyboard cursor): renders .selected with --sp-popup-hover', () => {
            const el = renderItem(true);
            expect(el.classList.contains('selected')).toBe(true);
            expect(background(el)).toBe('var(--sp-popup-hover)');
        });

        test('selected + hover stays --sp-popup-hover', () => {
            const el = renderItem(true);
            el.classList.add('is-hover');
            expect(background(el)).toBe('var(--sp-popup-hover)');
        });

        test('not selected: no .selected class and no hover fill at rest', () => {
            const el = renderItem(false);
            expect(el.classList.contains('selected')).toBe(false);
            expect(background(el)).not.toBe('var(--sp-popup-hover)');
        });

        test('9th cell in a row drops only its right margin', () => {
            const cells = Array.from({length: EMOJI_PER_ROW}, (_, i) => React.createElement(EmojiPickerItem, {
                key: i,
                emoji: {...smile, name: `smile${i}`} as Emoji,
                rowIndex: 0,
                onClick: jest.fn(),
                onMouseOver: jest.fn(),
            }));
            const root = inPicker(React.createElement('div', {className: 'emoji-picker__row'}, cells));
            const all = root.querySelectorAll('.emoji-picker__item');
            expect(all).toHaveLength(EMOJI_PER_ROW);
            expect(own(all[EMOJI_PER_ROW - 1], 'margin-right')).toBe('0');
            expect(own(all[0], 'margin-right')).toBeUndefined();
            expect(own(all[EMOJI_PER_ROW - 1], 'height')).toBe('var(--sp-control-height-32)');
        });
    });

    describe('EmojiPickerSearch', () => {
        test('rest: container transparent, 1px --sp-border, radius 4; input 30/14 transparent', () => {
            const root = renderSearch();
            const box = q(root, '.emoji-picker__text-container');
            const input = q(box, 'input.emoji-picker__search');
            expect(own(box, 'border')).toBe('1px solid var(--sp-border)');
            expect(own(box, 'border-color')).toBeUndefined();
            expect(own(box, 'border-radius')).toBe('var(--sp-radius-4)');
            expect(background(box)).toBe('transparent');
            expect(own(input, 'height')).toBe('30px');
            expect(own(input, 'font-size')).toBe('var(--sp-font-size-14)');
            expect(background(input)).toBe('transparent');
        });

        test('focus-within: border colour --sp-focus, width still 1px, icon and input padding unchanged', () => {
            const root = renderSearch();
            const box = q(root, '.emoji-picker__text-container');
            const icon = q(box, '.emoji-picker__search-icon');
            const input = q(box, 'input');
            const before = ['padding-top', 'padding-left'].map((p) => own(icon, p));
            const inputPad = own(input, 'padding');

            box.classList.add('is-focus-within');
            input.classList.add('is-focus');

            expect(own(box, 'border-color')).toBe('var(--sp-focus)');
            expect(own(box, 'border')).toBe('1px solid var(--sp-border)');
            for (const p of ['border-width', 'border-top-width', 'border-left-width']) {
                expect(own(box, p)).toBeUndefined();
            }
            expect(['padding-top', 'padding-left'].map((p) => own(icon, p))).toEqual(before);
            expect(before).toEqual(['8px', '9px']);
            expect(own(input, 'padding')).toBe(inputPad);
            expect(own(input, 'outline')).toBe('none');
        });
    });

    describe('EmojiPickerCategoryRow', () => {
        test('header renders 12/600 --sp-text-secondary', () => {
            const root = inPicker(React.createElement(EmojiPickerCategoryRow, {categoryName: 'smileys-emotion', style: {}}));
            const h = q(root, '.emoji-picker__category-header');
            expect(computed(h, 'color')).toBe('var(--sp-text-secondary)');
            expect(computed(h, 'font-size')).toBe('var(--sp-font-size-12)');
            expect(own(h, 'font-weight')).toBe('var(--sp-font-weight-600)');
        });

        test('outside .emoji-picker__items the header rule does not apply', () => {
            const root = inPicker(React.createElement(EmojiPickerCategoryRow, {categoryName: 'smileys-emotion', style: {}}), 'other');
            expect(own(q(root, '.emoji-picker__category-header'), 'color')).toBeUndefined();
        });
    });

    describe('EmojiPickerTabs (emoji + GIF tabs)', () => {
        const renderTabs = (popover: boolean) => {
            const tabs = React.createElement(EmojiPickerTabs, {
                onEmojiClose: jest.fn(),
                onEmojiClick: jest.fn(),
                onGifClick: jest.fn(),
                enableGifPicker: true,
            });
            return renderWithContext(popover ? React.createElement('div', {className: 'emoji-picker-popover'}, tabs) : tabs).container;
        };

        test('active tab anchor: --sp-primary underline; icon keeps the pinned --button-bg colour', () => {
            const root = renderTabs(false);
            const active = q(root, 'li.custom-emoji-tab.active');
            const a = q(active, 'a');
            expect(own(a, 'border-bottom-color')).toBe('var(--sp-primary)');
            expect(own(q(a, 'svg'), 'fill')).toBe('var(--button-bg)');
        });

        test('inactive tab: no --sp-primary underline colour; transparent 2px underline from the base rule', () => {
            const root = renderTabs(false);
            const tabs = root.querySelectorAll('li.custom-emoji-tab');
            expect(tabs).toHaveLength(2);
            const inactive = q(root, 'li.custom-emoji-tab:not(.active) a');
            expect(own(inactive, 'border-bottom-color')).toBeUndefined();
            expect(own(inactive, 'border-bottom')).toBe('2px solid transparent');
        });

        test('mobile (no popover wrapper): the container shows every AC token', () => {
            const el = q(renderTabs(false), '.emoji-picker');
            expect(background(el)).toBe('var(--sp-popup)');
            expect(own(el, 'border')).toBe('1px solid var(--sp-divider)');
            expect(own(el, 'border-radius')).toBe('var(--sp-radius-8)');
            expect(own(el, 'box-shadow')).toBe('var(--sp-shadow-popup)');
        });

        test('inside .emoji-picker-popover the inner picker drops its own frame (0 / 0 / none), so no double frame', () => {
            const el = q(renderTabs(true), '.emoji-picker');
            expect(own(el, 'border')).toBe('0');
            expect(own(el, 'border-radius')).toBe('0');
            expect(own(el, 'box-shadow')).toBe('none');
        });
    });

    describe('desktop popover chrome (real useEmojiPicker + compass PopoverMenu)', () => {
        function Harness() {
            const {emojiPicker} = useEmojiPicker({showEmojiPicker: true, setShowEmojiPicker: jest.fn(), onEmojiClick: jest.fn()});
            return React.createElement(React.Fragment, null, emojiPicker);
        }

        function renderDesktop(): Element {
            renderWithContext(React.createElement(Harness), {views: {browser: {windowSize: WindowSizes.DESKTOP_VIEW}}});
            return q(document, '.emoji-picker-popover');
        }

        afterEach(() => {
            document.body.innerHTML = '';
        });

        test('the class lands on the compass surface element that compass paints', () => {
            const surface = renderDesktop();
            expect(surface.classList.contains(compassClassMap['popover-menu'])).toBe(true);
            expect(surface.classList.contains(compassClassMap['popover-menu--parent'])).toBe(true);
            expect(document.querySelectorAll('.emoji-picker-popover')).toHaveLength(1);
            expect(document.querySelectorAll(`.${compassClassMap['popover-menu']}`)).toHaveLength(1);
            expect(q(surface, '.emoji-picker').closest(`.${compassClassMap['popover-menu']}`)).toBe(surface);
            expect(surface.matches(POPOVER)).toBe(true);
        });

        test('the surface paints the AC tokens: --sp-popup, 1px --sp-divider, radius 8, --sp-shadow-popup, padding 0', () => {
            const surface = renderDesktop();
            expect(background(surface)).toBe('var(--sp-popup)');
            expect(own(surface, 'border')).toBe('1px solid var(--sp-divider)');
            expect(own(surface, 'border-radius')).toBe('var(--sp-radius-8)');
            expect(own(surface, 'box-shadow')).toBe('var(--sp-shadow-popup)');
            expect(own(surface, 'padding')).toBe('0');
        });

        test('without our class compass would paint --radius-m / --elevation-4 / --center-channel-bg (the rule is live)', () => {
            const surface = renderDesktop();
            surface.classList.remove('emoji-picker-popover');
            expect(own(surface, 'border-radius')).toBe('var(--radius-m)');
            expect(own(surface, 'box-shadow')).toBe('var(--elevation-4)');
            expect(background(surface)).toBe('var(--center-channel-bg)');
        });

        test('exactly one frame: the surface has the border and shadow, the inner .emoji-picker none', () => {
            const surface = renderDesktop();
            const picker = q(surface, '.emoji-picker');
            expect(own(picker, 'border')).toBe('0');
            expect(own(picker, 'box-shadow')).toBe('none');
            expect(own(surface, 'border')).not.toBe('0');
        });
    });
});

describe('3b.4.26 desktop surface rule outranks compass', () => {
    const SURFACE_PROPS = /^(padding|border|border-radius|background|background-color|box-shadow)$/;

    test('the surface selector is (1,2,0)', () => {
        expect(specificity(POPOVER)).toEqual([1, 2, 0]);
    });

    test('every compass PopoverMenu.css rule setting surface chrome is lower, including --radius-m and --elevation-4', () => {
        const rules: Array<{sel: string; spec: Spec; values: string[]}> = [];
        postcss.parse(compassCss).walkRules((rule) => {
            const values = rule.nodes.flatMap((n) => (n.type === 'decl' && SURFACE_PROPS.test(n.prop) ? [n.value] : []));
            if (values.length) {
                rule.selectors.forEach((sel) => rules.push({sel, spec: specificity(sel), values}));
            }
        });
        const all = rules.flatMap((r) => r.values).join(' ');
        expect(all).toContain('var(--radius-m)');
        expect(all).toContain('var(--elevation-4)');
        expect(rules.filter((r) => cmpSpec(r.spec, specificity(POPOVER)) >= 0)).toEqual([]);
    });

    test('use_emoji_picker.tsx passes className="emoji-picker-popover" to PopoverMenu', () => {
        const src = fs.readFileSync(path.join(srcDir, 'components', 'emoji_picker', 'use_emoji_picker.tsx'), 'utf8');
        expect(src).toMatch(/<PopoverMenu\s+className='emoji-picker-popover'/);
    });
});

describe('3b.4.26 cell :active', () => {
    test('pressed cell uses --sp-selected', () => {
        const el = renderItem();
        el.classList.add('is-active');
        expect(background(el)).toBe('var(--sp-selected)');
        expect(declsFor(emoticonsCss, `${ITEM}:active`)).toEqual([{prop: 'background-color', value: 'var(--sp-selected)'}]);
    });
});

// ---- 5. token rule (ADR-053) on the added declarations ------------------------------------------

const ADDED: Array<[string, string, Decl]> = [
    ['emoticons', '.emoji-picker', {prop: 'border', value: '1px solid var(--sp-divider)'}],
    ['emoticons', '.emoji-picker', {prop: 'border-radius', value: 'var(--sp-radius-8)'}],
    ['emoticons', '.emoji-picker', {prop: 'background', value: 'var(--sp-popup)'}],
    ['emoticons', '.emoji-picker', {prop: 'box-shadow', value: 'var(--sp-shadow-popup)'}],
    ['emoticons', TEXT, {prop: 'border', value: '1px solid var(--sp-border)'}],
    ['emoticons', TEXT, {prop: 'border-radius', value: 'var(--sp-radius-4)'}],
    ['emoticons', TEXT, {prop: 'background', value: 'transparent'}],
    ['emoticons', `${TEXT}:focus-within`, {prop: 'border-color', value: 'var(--sp-focus)'}],
    ['emoticons', INPUT, {prop: 'height', value: '30px'}],
    ['emoticons', INPUT, {prop: 'padding', value: '0 0 0 31px'}],
    ['emoticons', INPUT, {prop: 'background', value: 'transparent'}],
    ['emoticons', INPUT, {prop: 'font-size', value: 'var(--sp-font-size-14)'}],
    ['emoticons', HEADER, {prop: 'color', value: 'var(--sp-text-secondary)'}],
    ['emoticons', HEADER, {prop: 'font-size', value: 'var(--sp-font-size-12)'}],
    ['emoticons', HEADER, {prop: 'font-weight', value: 'var(--sp-font-weight-600)'}],
    ['emoticons', ITEM, {prop: 'width', value: 'var(--sp-control-height-32)'}],
    ['emoticons', ITEM, {prop: 'height', value: 'var(--sp-control-height-32)'}],
    ['emoticons', ITEM, {prop: 'border-radius', value: 'var(--sp-radius-4)'}],
    ['emoticons', ITEM, {prop: 'margin', value: 'var(--sp-space-2)'}],
    ['emoticons', ITEM, {prop: 'transition', value: 'background-color var(--sp-duration) var(--sp-ease)'}],
    ['emoticons', `${ITEM}:hover`, {prop: 'background-color', value: 'var(--sp-popup-hover)'}],
    ['emoticons', `${ITEM}:active`, {prop: 'background-color', value: 'var(--sp-selected)'}],
    ['tabs', POPOVER, {prop: 'border', value: '1px solid var(--sp-divider)'}],
    ['tabs', POPOVER, {prop: 'border-radius', value: 'var(--sp-radius-8)'}],
    ['tabs', POPOVER, {prop: 'background', value: 'var(--sp-popup)'}],
    ['tabs', POPOVER, {prop: 'box-shadow', value: 'var(--sp-shadow-popup)'}],
    ['tabs', TAB_ACTIVE, {prop: 'border-bottom-color', value: 'var(--sp-primary)'}],
];
const CSS_BY_FILE: Record<string, string> = {emoticons: emoticonsCss, tabs: tabsCss};

describe('3b.4.26 token rule (ADR-053) on the declarations the diff adds', () => {
    test.each(ADDED)('%s %s { %p } is in the compiled output', (file, sel, decl) => {
        expect(declsFor(CSS_BY_FILE[file], sel)).toContainEqual(decl);
    });

    test('no added declaration breaks the token rule', () => {
        expect(tokenViolations(ADDED.map(([, , d]) => d))).toEqual([]);
    });

    test('the token check is live: the replaced old values would have failed it', () => {
        const old: Decl[] = [
            {prop: 'border-radius', value: 'var(--radius-s)'},
            {prop: 'background', value: 'var(--center-channel-bg)'},
            {prop: 'box-shadow', value: '0 8px 24px rgba(0, 0, 0, 0.12)'},
            {prop: 'border', value: '1px solid rgba(var(--center-channel-color-rgb), 0.24)'},
            {prop: 'border', value: '2px solid v(button-bg)'},
            {prop: 'color', value: 'rgba(var(--center-channel-color-rgb), 0.48)'},
            {prop: 'background-color', value: 'rgba(var(--center-channel-color-rgb), 0.16)'},
            {prop: 'border-bottom-color', value: 'var(--button-bg)'},
            {prop: 'background-color', value: 'rgba(var(--center-channel-color-rgb), 0.32)'},
        ];
        expect(old.filter((d) => tokenViolations([d]).length === 0)).toEqual([]);
    });

    test('the old 2px focus border and its icon/input padding nudges are gone', () => {
        expect(emoticonsCss).not.toMatch(/border:\s*2px solid/);
        expect(declsFor(emoticonsCss, `${TEXT}:focus-within .emoji-picker__search-icon`)).toEqual([]);
        expect(emoticonsCss).not.toMatch(/padding:\s*2px 0 0 30px/);
    });

    // Rule 1 of §1 asks for a --sp-* token wherever one exists. No token exists for 30 or 31, so these two px
    // literals stay. Pinned so any further literal fails here.
    test('px literals on the added lines are exactly the known ones', () => {
        const literals = ADDED.map(([, , d]) => d).filter((d) => (/\b\d+px\b/).test(d.value) && !(/^1px solid var\(--sp-/).test(d.value)).
            map((d) => `${d.prop}: ${d.value}`);
        expect(literals).toEqual(['height: 30px', 'padding: 0 0 0 31px']);
    });
});
