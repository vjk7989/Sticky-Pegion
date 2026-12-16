// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {render} from '@testing-library/react';
import React from 'react';
import {IntlProvider} from 'react-intl';

import {ChevronDownIcon, DockLeftIcon, PhoneIcon, StarIcon, StarOutlineIcon} from '@mattermost/compass-icons/components';

import EmojiIcon from 'components/widgets/icons/emoji_icon';

import fixture from './__fixtures__/icon_fill_to_color_i_n.json';

// 3b.3.7 groups i-n: icon `fill:` rules become `color:` (or a `svg:not([fill='none'])` guard). The generated icons
// are stroke SVGs (fill="none", stroke="currentColor"); a CSS `fill` set directly on them floods the outline.
// Expectations come from a JSON fixture generated once from the sub-task diff and the base compiled CSS, so these
// tests need no git history (CI checks out with fetch-depth 1). They check the fixture against the working tree
// and the CSS compiled now.

type Decl = {selector: string; value: string};
type FixtureFile = {
    group: string;
    file: string;
    changed: boolean;
    removedFillLines: Array<{baseLine: number; text: string}>;
    addedLines: Array<{line: number; text: string}>;
    baseFills: Decl[];
    baseColors: Decl[];
};

const files = (fixture as {files: FixtureFile[]}).files;

const channelsRoot = path.resolve(__dirname, '../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');

const EXPECTED_FILES = [
    'components/widgets/menu/menu_items/menu_item.scss',
    'components/widgets/modals/full_screen_modal.scss',
    'components/widgets/public-private-selector/public-private-selector.scss',
    'plugins/call_button/call_button.scss',
    'sass/components/_channel-header__icon.scss',
    'sass/components/_emoji-picker-tabs.scss',
    'sass/components/_emoticons.scss',
    'sass/components/_permissions.scss',
    'sass/components/_post.scss',
    'sass/components/_react-select.scss',
    'sass/components/_search.scss',
    'sass/components/_sidebar-header-dropdown-button.scss',
    'sass/components/_suggestion-list.scss',
    'sass/components/_system-notice.scss',
    'sass/layout/_headers.scss',
    'sass/layout/_navigation.scss',
    'sass/layout/_team-sidebar.scss',
    'sass/routes/_admin-console.scss',
];

const EXPECTED_CHANGED = [
    'components/widgets/menu/menu_items/menu_item.scss',
    'plugins/call_button/call_button.scss',
    'sass/components/_post.scss',
    'sass/components/_system-notice.scss',
    'sass/layout/_headers.scss',
    'sass/layout/_team-sidebar.scss',
];

// Compiled `... svg { fill }` rules in changed files allowed to stay unguarded, by selector.
const UNGUARDED_SVG_FILL_EXCEPTIONS: Array<{file: string; selector: RegExp; reason: string}> = [
    {
        file: 'sass/components/_post.scss',
        selector: /\.post__header-set-custom-status(:hover|:active)?-icon > svg$/,
        reason: 'EmojiIcon (components/widgets/icons/emoji_icon): custom solid svg with no fill/stroke attributes',
    },
    {
        file: 'sass/components/_post.scss',
        selector: /^\.post \.post__reply svg$/,
        reason: 'untouched by the diff; no component in src renders .post__reply (only utils.tsx changeCss targets it)',
    },
];

const GUARD = ':not([fill=none])'; // sass prints [fill='none'] as [fill=none]

// ---------- helpers ----------

function loadSass() {
    const candidates = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', 'sass', 'sass.node.js'));
    const entry = candidates.find((c) => fs.existsSync(c));
    if (!entry) {
        throw new Error('sass package not found');
    }
    return require(entry);
}

type Rule = {selector: string; prop: string; value: string};

const norm = (v: string) => v.replace(/\s+/g, ' ').trim().replace(/^currentcolor$/i, 'currentColor');

function parseCompiled(css: string): Rule[] {
    const out: Rule[] = [];
    const re = /([^{}]+)\{([^{}]*)\}/g;
    const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
    let m;
    while ((m = re.exec(clean)) !== null) {
        const selectors = m[1].split(',').map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean);
        for (const d of m[2].split(';')) {
            const idx = d.indexOf(':');
            if (idx > 0) {
                for (const selector of selectors) {
                    out.push({selector, prop: d.slice(0, idx).trim(), value: norm(d.slice(idx + 1))});
                }
            }
        }
    }
    return out;
}

const cache = new Map<string, {css: string; rules: Rule[]}>();
function compile(rel: string) {
    if (!cache.has(rel)) {
        const sass = loadSass();
        const abs = path.join(srcDir, ...rel.split('/'));
        const css = sass.compile(abs, {loadPaths: [path.dirname(abs), sassDir, srcDir], quietDeps: true, logger: sass.Logger.silent}).css;
        cache.set(rel, {css, rules: parseCompiled(css)});
    }
    return cache.get(rel)!;
}

const fillsOf = (rules: Rule[]) => rules.filter((r) => r.prop === 'fill');
const has = (rules: Rule[], selector: string, prop: string, value: string) =>
    rules.some((r) => r.selector === selector && r.prop === prop && r.value === norm(value));

// Last compound of a selector targets an svg element.
const lastCompound = (sel: string) => sel.split(/\s*[\s>+~]\s*/).filter(Boolean).pop() || '';
const targetsSvg = (sel: string) => (/^svg\b/).test(lastCompound(sel));

function removedPairs(f: FixtureFile): Decl[] {
    const now = fillsOf(compile(f.file).rules);
    return f.baseFills.filter((b) => !has(now, b.selector, 'fill', b.value));
}

// How a base fill that is gone now is accounted for; undefined = not accounted for.
function resolve(f: FixtureFile, b: Decl): string | undefined {
    const rules = compile(f.file).rules;
    const val = norm(b.value);

    // ADR-071 (3b.7.29): a fill of var(--button-bg) lives on as text colour var(--sp-link).
    const textVal = val === 'var(--button-bg)' ? 'var(--sp-link)' : val;
    if (has(rules, b.selector, 'color', textVal) || has(rules, b.selector, 'color', val)) {
        return f.baseColors.some((c) => c.selector === b.selector && norm(c.value) === val) ? 'dropped (same color already set)' : 'converted to color';
    }
    if (has(rules, b.selector + GUARD, 'fill', val) || has(rules, b.selector + ' svg' + GUARD, 'fill', val)) {
        return 'guarded';
    }
    const parent = b.selector.replace(/\s*>?\s*svg$/, '');
    if (parent !== b.selector && (has(rules, parent, 'color', textVal) || has(rules, parent, 'color', val))) {
        return 'dropped (parent element sets the same color, svg inherits it)';
    }
    if ((/ img$/).test(b.selector) && has(rules, b.selector.replace(/ img$/, ' svg') + GUARD, 'fill', val)) {
        return 'img fill dropped, svg sibling guarded';
    }
    if (val === 'currentColor') {
        if (targetsSvg(b.selector)) {
            const other = fillsOf(rules).some((r) => r.selector === b.selector);
            return other ? undefined : 'currentColor dropped (stroke already uses currentColor)';
        }
        const guardedPrefix = fillsOf(rules).some((r) => r.value === 'currentColor' && r.selector.endsWith(' svg' + GUARD) &&
            b.selector.startsWith(r.selector.slice(0, -(' svg' + GUARD).length)));
        return guardedPrefix ? 'container currentColor moved to guarded descendant svg' : undefined;
    }
    return undefined;
}

const sourceLines = (rel: string) => new Set(fs.readFileSync(path.join(srcDir, ...rel.split('/')), 'utf8').split(/\r?\n/).map((l) => l.trim()));
const fillValueOf = (text: string) => norm(text.replace(/^fill\s*:/, '').replace(/;\s*$/, '').replace(/functions\.v\(([\w-]+)\)/g, 'var(--$1)'));

const changedFiles = files.filter((f) => f.changed);

// ---------- fixture integrity ----------

describe('3b.3.7 i-n fixture integrity', () => {
    test('fixture lists exactly the group i-n files', () => {
        expect(files.map((f) => f.file).sort()).toEqual([...EXPECTED_FILES].sort());
    });

    test.each(files.map((f) => f.file))('fixture file exists on disk: %s', (rel) => {
        const abs = path.join(srcDir, ...rel.split('/'));
        if (!fs.existsSync(abs)) {
            throw new Error(`File listed in __fixtures__/icon_fill_to_color_i_n.json is missing: ${abs}`);
        }
    });

    test('changed set is the six i-n files; groups e/k have no change (k files listed, unchanged)', () => {
        expect(changedFiles.map((f) => f.file).sort()).toEqual([...EXPECTED_CHANGED].sort());
        expect(files.filter((f) => f.group === 'k').every((f) => !f.changed)).toBe(true);
    });

    test('group j is call_button.scss and group l is _post.scss', () => {
        expect(files.filter((f) => f.group === 'j').map((f) => f.file)).toEqual(['plugins/call_button/call_button.scss']);
        expect(files.filter((f) => f.group === 'l').map((f) => f.file)).toEqual(['sass/components/_post.scss']);
    });
});

// ---------- compile ----------

describe('3b.3.7 i-n styles compile', () => {
    test.each(files.map((f) => f.file))('%s compiles with the webapp sass', (rel) => {
        const {css} = compile(rel);
        expect(css.length).toBeGreaterThan(0);
    });
});

// ---------- diff-driven ----------

describe('3b.3.7 i-n diff-driven fill checks', () => {
    test.each(changedFiles.map((f) => [f.file, f] as const))('%s: every "+" line from the diff is in the working tree', (_rel, f) => {
        const lines = sourceLines(f.file);
        const missing = f.addedLines.filter((a) => !lines.has(a.text));
        expect(missing).toEqual([]);
    });

    test.each(changedFiles.map((f) => [f.file, f] as const))('%s: every removed fill line maps to a compiled fill that is gone', (_rel, f) => {
        const gone = new Set(removedPairs(f).map((d) => norm(d.value)));
        const unmatched = f.removedFillLines.filter((r) => !gone.has(fillValueOf(r.text)));
        expect(unmatched).toEqual([]);
    });

    test.each(changedFiles.map((f) => [f.file, f] as const))('%s: every compiled fill that is gone becomes color with the same value or a guarded fill', (_rel, f) => {
        const pairs = removedPairs(f);
        const unresolved = pairs.filter((b) => !resolve(f, b));
        expect(unresolved).toEqual([]);
    });

    test('changed files with a removed fill line really lost at least one compiled fill', () => {
        for (const f of changedFiles.filter((c) => c.removedFillLines.length)) {
            expect({file: f.file, removed: removedPairs(f).length > 0}).toEqual({file: f.file, removed: true});
        }
    });

    test.each(changedFiles.map((f) => [f.file, f] as const))('%s: added fill declarations are all guarded with svg:not([fill=none])', (_rel, f) => {
        const added = f.addedLines.filter((a) => (/^fill\s*:/).test(a.text)).map((a) => fillValueOf(a.text));
        const guarded = fillsOf(compile(f.file).rules).filter((r) => r.selector.includes(GUARD));
        for (const v of added) {
            expect(guarded.map((g) => g.value)).toContain(v);
        }
    });

    test.each(changedFiles.map((f) => [f.file, f] as const))('%s: guard selectors in the source are spelled exactly svg:not([fill=\'none\'])', (_rel, f) => {
        const guards = f.addedLines.filter((a) => a.text.includes(':not('));
        for (const g of guards) {
            expect(g.text).toMatch(/svg:not\(\[fill='none'\]\)/);
        }
    });

    test.each(changedFiles.map((f) => [f.file, f] as const))('%s: no unguarded "... svg { fill }" left except documented solid-icon exceptions', (_rel, f) => {
        const offenders = fillsOf(compile(f.file).rules).
            filter((r) => targetsSvg(r.selector) && !lastCompound(r.selector).includes(GUARD)).
            filter((r) => !UNGUARDED_SVG_FILL_EXCEPTIONS.some((e) => e.file === f.file && e.selector.test(r.selector)));
        expect(offenders).toEqual([]);
    });

    test.each(UNGUARDED_SVG_FILL_EXCEPTIONS.map((e) => [e.selector.source, e] as const))('exception %s still matches a compiled rule (not stale)', (_s, e) => {
        expect(fillsOf(compile(e.file).rules).some((r) => e.selector.test(r.selector))).toBe(true);
    });

    test.each(changedFiles.map((f) => [f.file, f] as const))('%s: no new container (non-svg) fill rule was introduced; old ones may stay', (_rel, f) => {
        const introduced = fillsOf(compile(f.file).rules).
            filter((r) => !r.selector.includes(GUARD)).
            filter((r) => !f.baseFills.some((b) => b.selector === r.selector && norm(b.value) === r.value));
        expect(introduced).toEqual([]);
    });

    test.each(files.filter((f) => !f.changed).map((f) => [f.file, f] as const))('%s (unchanged): compiled fill rules equal the base', (_rel, f) => {
        const key = (d: Decl) => `${d.selector} || ${norm(d.value)}`;
        expect(fillsOf(compile(f.file).rules).map(key).sort()).toEqual(f.baseFills.map(key).sort());
    });

    test('_post.scss: converted rules keep their exact colour (svg-check, :active svg, card-icon svg)', () => {
        const rules = compile('sass/components/_post.scss').rules;
        expect(has(rules, '.post .image-preview-utility-buttons-container button.size-aware-image__copy_link .svg-check', 'color', 'var(--online-indicator)')).toBe(true);
        expect(has(rules, '.post .image-preview-utility-buttons-container a.size-aware-image__download:active svg', 'color', 'var(--sp-link)')).toBe(true);
        expect(has(rules, '.post .card-icon__container svg', 'color', 'var(--center-channel-color)')).toBe(true);
    });

    test('_headers.scss: archived icon uses color var(--center-channel-color) and no fill', () => {
        const rules = compile('sass/layout/_headers.scss').rules;
        expect(has(rules, '.channel-header-archived-icon', 'color', 'var(--center-channel-color)')).toBe(true);
        expect(rules.some((r) => r.selector === '.channel-header-archived-icon' && r.prop === 'fill')).toBe(false);
    });

    test('menu_item.scss: compass icon keeps its color and has no fill', () => {
        const rules = compile('components/widgets/menu/menu_items/menu_item.scss').rules;
        expect(has(rules, '.Menu .MenuItem .MenuItem__compass-icon', 'color', 'rgba(var(--center-channel-color-rgb), 0.64)')).toBe(true);
        expect(rules.some((r) => r.selector === '.Menu .MenuItem .MenuItem__compass-icon' && r.prop === 'fill')).toBe(false);
    });
});

// ---------- DOM guard ----------

const safeMatches = (el: Element, sel: string) => {
    try {
        return el.matches(sel);
    } catch {
        return false; // pseudo-classes jsdom cannot parse never match
    }
};
const matchingFills = (el: Element, rules: Rule[]) => fillsOf(rules).filter((r) => safeMatches(el, r.selector));
const computedFill = (el: Element) => window.getComputedStyle(el).getPropertyValue('fill').trim().toLowerCase();

function svgs(testIdPrefix: string) {
    return [
        React.createElement(ChevronDownIcon, {key: 's', 'data-testid': `${testIdPrefix}-stroke`} as any),
        React.createElement(PhoneIcon, {key: 'p', 'data-testid': `${testIdPrefix}-phone`} as any),
        React.createElement('svg', {key: 'b', 'data-testid': `${testIdPrefix}-bare`, fill: 'none', stroke: 'currentColor'}),
        React.createElement('svg', {key: 'o', 'data-testid': `${testIdPrefix}-solid`, viewBox: '0 0 24 24'}, React.createElement('path', {d: 'M0 0h24v24H0z'})),
        React.createElement('svg', {key: 'e', 'data-testid': `${testIdPrefix}-empty`, fill: ''}),
    ];
}

describe('3b.3.7 i-n guard in a real DOM', () => {
    let style: HTMLStyleElement;
    const sources = ['plugins/call_button/call_button.scss', 'sass/components/_system-notice.scss', 'sass/components/_post.scss'];

    beforeAll(() => {
        style = document.createElement('style');
        style.textContent = sources.map((s) => compile(s).css).join('\n') + '\n.FillControl svg { fill: currentColor; }';
        document.head.appendChild(style);
    });

    afterAll(() => {
        style.remove();
    });

    const allRules = () => sources.flatMap((s) => compile(s).rules);

    test('control: jsdom applies an unguarded svg fill, so the checks below can fail', () => {
        const {getByTestId} = render(React.createElement('div', {className: 'FillControl'}, svgs('c')));
        expect(computedFill(getByTestId('c-bare'))).toBe('currentcolor');
        expect(safeMatches(getByTestId('c-stroke'), '.FillControl svg')).toBe(true);
    });

    const wrappers: Array<[string, (kids: React.ReactNode) => React.ReactElement]> = [
        ['button.call-button', (k) => React.createElement('button', {className: 'call-button'}, k)],
        ['button.call-button.dropdown.disabled', (k) => React.createElement('button', {className: 'call-button dropdown disabled'}, k)],
        ['.Menu .MenuItem > button.call-button-dropdown', (k) => React.createElement('div', {className: 'Menu'}, React.createElement('div', {className: 'MenuItem'}, React.createElement('button', {className: 'call-button-dropdown'}, k)))],
        ['.Menu .MenuItem > button.call-button-dropdown.disabled', (k) => React.createElement('div', {className: 'Menu'}, React.createElement('div', {className: 'MenuItem'}, React.createElement('button', {className: 'call-button-dropdown disabled'}, k)))],
        ['.system-notice__logo', (k) => React.createElement('div', {className: 'system-notice__logo'}, k)],
        ['.post .post__img .icon', (k) => React.createElement('div', {className: 'post'}, React.createElement('div', {className: 'post__img'}, React.createElement('span', {className: 'icon'}, k)))],
    ];

    test.each(wrappers)('%s: generated stroke icon gets no stylesheet fill', (name, wrap) => {
        const id = name.replace(/\W+/g, '');
        const {getByTestId} = render(wrap(svgs(id)));
        const stroke = getByTestId(`${id}-stroke`);
        expect(stroke.getAttribute('fill')).toBe('none');
        expect(matchingFills(stroke, allRules())).toEqual([]);
        expect(computedFill(stroke)).not.toBe('currentcolor');
    });

    test.each(wrappers)('%s: bare fill="none" svg (no inline style) is not flooded', (name, wrap) => {
        const id = name.replace(/\W+/g, '');
        const {getByTestId} = render(wrap(svgs(id)));
        const bare = getByTestId(`${id}-bare`);
        expect(matchingFills(bare, allRules())).toEqual([]);
        expect(computedFill(bare)).toBe('');
    });

    test.each(wrappers)('%s: plain solid svg (no fill attribute) is still painted', (name, wrap) => {
        const id = name.replace(/\W+/g, '');
        const {getByTestId} = render(wrap(svgs(id)));
        const solid = getByTestId(`${id}-solid`);
        expect(matchingFills(solid, allRules()).length).toBeGreaterThan(0);
        expect(computedFill(solid)).not.toBe('');
    });

    test('button.call-button: solid svg fill is currentColor (same as the button color)', () => {
        const {getByTestId} = render(wrappers[0][1](svgs('cb')));
        expect(computedFill(getByTestId('cb-solid'))).toBe('currentcolor');
    });

    test('boundary: an svg with an empty fill attribute is treated as solid by the guard', () => {
        const {getByTestId} = render(wrappers[0][1](svgs('em')));
        expect(matchingFills(getByTestId('em-empty'), allRules()).length).toBeGreaterThan(0);
    });

    test('PhoneIcon (generated solid variant) carries its own currentColor fill, so the guard paints it consistently', () => {
        const {getByTestId} = render(wrappers[0][1](svgs('ph')));
        const phone = getByTestId('ph-phone');
        expect(phone.getAttribute('fill')).toBe('currentColor');
        expect(computedFill(phone)).toBe('currentcolor');
    });

    test('empty wrapper: no svg, nothing to colour, no crash', () => {
        const {container} = render(React.createElement('button', {className: 'call-button'}));
        expect(container.querySelector('svg')).toBeNull();
    });
});

// ---------- icons whose currentColor CSS fill was dropped ----------

describe('3b.3.7 i-n icons behind dropped currentColor svg fills carry their own fill', () => {
    test.each([
        ['StarIcon (favorites, active)', StarIcon, 'currentColor'],
        ['StarOutlineIcon (favorites, inactive)', StarOutlineIcon, 'none'],
        ['DockLeftIcon (team-sidebar__hide)', DockLeftIcon, 'none'],
    ] as const)('%s has fill="%s" and a currentColor stroke', (_n, Icon, fill) => {
        const {container} = render(React.createElement(Icon as React.ComponentType<any>, {size: 20}));
        const svg = container.querySelector('svg')!;
        expect(svg.getAttribute('fill')).toBe(fill);
        expect(svg.getAttribute('stroke')).toBe('currentColor');
    });

    test('EmojiIcon (documented exception) is a solid svg with no fill/stroke attributes, so it needs the CSS fill', () => {
        const {container} = render(React.createElement(IntlProvider, {locale: 'en'}, React.createElement(EmojiIcon)));
        const svg = container.querySelector('svg')!;
        expect(svg.hasAttribute('fill')).toBe(false);
        expect(svg.hasAttribute('stroke')).toBe(false);
    });
});
