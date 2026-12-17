// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Container, Rule} from 'postcss';
import React from 'react';

import {AuthorType, ReleaseStage} from '@mattermost/types/marketplace';
import type {MarketplaceApp, MarketplacePlugin} from '@mattermost/types/marketplace';

import {Preferences} from 'mattermost-redux/constants';

import MarketplaceItem from 'components/plugin_marketplace/marketplace_item/marketplace_item';
import MarketplaceList from 'components/plugin_marketplace/marketplace_list/marketplace_list';

import {renderWithContext} from 'tests/react_testing_utils';

import {compileScss, declsFor} from '../../sass/restyle/sp_scss_test_utils';

// 3b.8.13 edge cases (ADR-061): the marketplace plugin description gets `opacity: 1` so the shared
// `.more-modal__list .more-modal__description { opacity: 0.6 }` (_modal.scss) no longer dims it. The colour stays
// --sp-text-secondary and reaches 4.5:1 on the card in both built-in themes. Every other .more-modal__description
// consumer keeps 0.6. Like bare_routes_dark_edge.test.ts, this resolves the APPLIED value on a rendered DOM: Bootstrap 3
// first, the whole app stylesheet (sass/styles.scss) and the component sheets after it, matched with jsdom and ranked
// by !important, specificity and source order. :hover / :focus / :focus-within / :active become classes of the same
// specificity, so a row state is a class on the row. Nothing here reads git.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const compDir = path.join(srcDir, 'components');

const MARKET_SCSS = path.join(compDir, 'plugin_marketplace', 'marketplace_modal.scss');
const MODAL_SCSS = path.join(sassDir, 'components', '_modal.scss');

const SECONDARY = 'var(--sp-text-secondary)';

// ---- bundle (resolver from bare_routes_dark_edge.test.ts) ----------------------------------------------

function nodeModule(...parts: string[]): string {
    const found = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', ...parts)).find((p) => fs.existsSync(p));
    if (!found) {
        throw new Error(`${parts.join('/')} not found in node_modules`);
    }
    return found;
}

function compileBundle(): string {
    // Load the Node build explicitly: the jsdom environment would otherwise resolve the browser build.
    const sass = require(nodeModule('sass', 'sass.node.js'));
    const stylesPath = path.join(sassDir, 'styles.scss');
    const app = sass.compileString(fs.readFileSync(stylesPath, 'utf8').replace(/@import '~[^']+';/g, ''), {
        loadPaths: [sassDir, srcDir],
        url: new URL(`file:///${stylesPath.replace(/\\/g, '/')}`),
        quietDeps: true,
        logger: sass.Logger.silent,
    }).css;
    return [
        fs.readFileSync(nodeModule('bootstrap', 'dist', 'css', 'bootstrap.css'), 'utf8'),
        app,
        compileScss(MARKET_SCSS),
        compileScss(path.join(compDir, 'browse_channels', 'browse_channels.scss')),
        compileScss(path.join(compDir, 'channel_settings_modal', 'channel_access_rules_confirm_modal.scss')),
    ].join('\n');
}

type Spec = [number, number, number];
const cmpSpec = (a: Spec, b: Spec) => (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]);

function splitTop(s: string, sep: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')') {
            depth--;
        } else if (s[i] === sep && depth === 0) {
            out.push(s.slice(start, i));
            start = i + 1;
        }
    }
    out.push(s.slice(start));
    return out.map((x) => x.trim()).filter(Boolean);
}

function closeParen(s: string, open: number): number {
    let depth = 0;
    for (let i = open; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')' && --depth === 0) {
            return i;
        }
    }
    return s.length - 1;
}

function specificity(sel: string): Spec {
    const sp: Spec = [0, 0, 0];
    const ident = /^-?[_a-zA-Z\\][-_a-zA-Z0-9\\]*/;
    let i = 0;
    while (i < sel.length) {
        const ch = sel[i];
        const rest = (from: number) => (ident.exec(sel.slice(from))?.[0].length ?? 0);
        if (ch === '#') {
            sp[0]++;
            i += 1 + rest(i + 1);
        } else if (ch === '.') {
            sp[1]++;
            i += 1 + rest(i + 1);
        } else if (ch === '[') {
            sp[1]++;
            i = sel.indexOf(']', i) + 1;
        } else if (ch === ':' && sel[i + 1] === ':') {
            sp[2]++;
            i += 2 + rest(i + 2);
        } else if (ch === ':') {
            const name = ident.exec(sel.slice(i + 1))?.[0] ?? '';
            const end = i + 1 + name.length;
            if (sel[end] === '(') {
                const close = closeParen(sel, end);
                if (['is', 'not', 'has'].includes(name)) {
                    const best = splitTop(sel.slice(end + 1, close), ',').map(specificity).sort(cmpSpec).pop() ?? [0, 0, 0];
                    sp[0] += best[0];
                    sp[1] += best[1];
                    sp[2] += best[2];
                } else if (name !== 'where') {
                    sp[1]++;
                }
                i = close + 1;
            } else {
                sp[1]++;
                i = end;
            }
        } else if ((/[a-zA-Z*]/).test(ch)) {
            if (ch !== '*') {
                sp[2]++;
            }
            i += Math.max(1, rest(i));
        } else {
            i++;
        }
    }
    return sp;
}

function mediaMatches(params: string, width: number): boolean {
    return params.split(',').some((query) => {
        const q = query.trim().toLowerCase();
        if ((/\bprint\b|\bnot\b/).test(q)) {
            return false;
        }
        return (q.match(/\([^)]*\)/g) || []).every((f) => {
            const m = (/^\((min|max)-width:\s*(\d+(?:\.\d+)?)px\)$/).exec(f);
            if (!m) {
                return false;
            }
            return m[1] === 'min' ? width >= Number(m[2]) : width <= Number(m[2]);
        });
    });
}

// Interaction pseudo-classes become state classes (same specificity: one class each).
const STATE = {hover: 'sp-st-hover', focus: 'sp-st-focus', focusWithin: 'sp-st-focus-within', active: 'sp-st-active'};
const stateful = (sel: string) => sel.
    replace(/:focus-within(?![-\w])/g, `.${STATE.focusWithin}`).
    replace(/:focus(?![-\w])/g, `.${STATE.focus}`).
    replace(/:hover(?![-\w])/g, `.${STATE.hover}`).
    replace(/:active(?![-\w])/g, `.${STATE.active}`);

type Entry = {selectors: Array<{text: string; spec: Spec}>; media: string[]; decls: Array<{prop: string; value: string; important: boolean; order: number}>};

function parseSheet(css: string): Entry[] {
    const out: Entry[] = [];
    let order = 0;
    postcss.parse(css).walkRules((rule: Rule) => {
        const media: string[] = [];
        for (let n = rule.parent as Container | undefined; n && n.type !== 'root'; n = n.parent as Container | undefined) {
            if (n.type === 'atrule') {
                const at = n as AtRule;
                if (at.name.endsWith('keyframes') || at.name === 'supports') {
                    return;
                }
                if (at.name === 'media') {
                    media.push(at.params);
                }
            }
        }
        const decls: Entry['decls'] = [];
        rule.each((d) => {
            if (d.type === 'decl') {
                decls.push({prop: d.prop.toLowerCase(), value: d.value.replace(/\s+/g, ' ').trim(), important: Boolean(d.important), order: ++order});
            }
        });
        if (decls.length) {
            out.push({selectors: rule.selectors.map((s) => s.replace(/\s+/g, ' ').trim()).map((text) => ({text: stateful(text), spec: specificity(text)})), media, decls});
        }
    });
    return out;
}

function longhands(prop: string, value: string): Array<[string, string]> {
    if (prop === 'background') {
        const color = splitTop(value, ' ').find((t) => (/^(var\(|rgba?\(|hsla?\(|#)/).test(t) || ['transparent', 'inherit', 'white', 'black', 'currentcolor', 'none'].includes(t.toLowerCase()));
        return [['background-color', color === 'none' || !color ? 'transparent' : color]];
    }
    return [[prop, value]];
}

type Winner = {value: string; selector: string; spec: Spec};

const bundle = parseSheet(compileBundle());

function applied(el: Element, width = 1440): Record<string, Winner> {
    const won: Record<string, Winner & {order: number; important: boolean}> = {};
    for (const entry of bundle) {
        if (!entry.media.every((m) => mediaMatches(m, width))) {
            continue;
        }
        let best: {text: string; spec: Spec} | undefined;
        for (const sel of entry.selectors) {
            let ok = false;
            try {
                ok = el.matches(sel.text);
            } catch {
                ok = false;
            }
            if (ok && (!best || cmpSpec(sel.spec, best.spec) > 0)) {
                best = sel;
            }
        }
        if (!best) {
            continue;
        }
        for (const d of entry.decls) {
            for (const [prop, value] of longhands(d.prop, d.value)) {
                const cur = won[prop];
                const beats = !cur || (d.important && !cur.important) ||
                    (d.important === cur.important && (cmpSpec(best.spec, cur.spec) > 0 || (cmpSpec(best.spec, cur.spec) === 0 && d.order >= cur.order)));
                if (beats) {
                    won[prop] = {value, selector: best.text, spec: best.spec, order: d.order, important: d.important};
                }
            }
        }
    }
    return won;
}

const val = (el: Element, prop: string, width = 1440) => applied(el, width)[prop]?.value;

// ---- colour ----------------------------------------------------------------------------------------------

type RGB = [number, number, number];
type Mode = 'light' | 'dark';

const tokensCss = compileScss(path.join(sassDir, 'base', '_sp_tokens.scss'));
const tokenIn = (sel: string, token: string) => declsFor(tokensCss, sel).find((d) => d.prop === token)?.value;

function hexRgb(hex: string): RGB {
    const h = hex.replace('#', '');
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as RGB;
}

function luminance(rgb: RGB): number {
    const [r, g, b] = rgb.map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
}

function contrast(a: RGB, b: RGB): number {
    const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
}

const over = (fg: RGB, alpha: number, back: RGB) => fg.map((c, i) => (alpha * c) + ((1 - alpha) * back[i])) as RGB;

const BUILT_IN: Array<[string, Mode]> = [
    ['sticky_pigeon_light', 'light'],
    ['sticky_pigeon_dark', 'dark'],
];

type Theme = {centerChannelColor: string; errorTextColor: string};
const themeOf = (name: string) => (Preferences.THEMES as unknown as Record<string, Theme>)[name];

// A colour value as {rgb, alpha} in one built-in theme. Throws on anything it cannot resolve, so an unexpected
// winning value fails loudly instead of passing.
function resolve(value: string, t: Theme, mode: Mode, depth = 0): {rgb: RGB; alpha: number} {
    if (depth > 4) {
        throw new Error(`token loop at ${value}`);
    }
    const v = value.trim();
    if (v.toLowerCase() === 'transparent') {
        return {rgb: [0, 0, 0], alpha: 0};
    }
    if ((/^#[0-9a-f]{3,6}$/i).test(v)) {
        return {rgb: hexRgb(v), alpha: 1};
    }
    let m = (/^rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\s*\)$/).exec(v);
    if (m) {
        return {rgb: [Number(m[1]), Number(m[2]), Number(m[3])], alpha: m[4] === undefined ? 1 : Number(m[4])};
    }
    m = (/^rgba?\(var\((--sp-text-base-rgb|--center-channel-color-rgb|--error-text-color-rgb)\)(?:,\s*([\d.]+))?\)$/).exec(v);
    if (m) {
        const base = m[1] === '--error-text-color-rgb' ? t.errorTextColor : t.centerChannelColor;
        return {rgb: hexRgb(base), alpha: m[2] === undefined ? 1 : Number(m[2])};
    }
    m = (/^var\((--[-\w]+)\)$/).exec(v);
    if (m) {
        const def = tokenIn(`html[data-sp-theme=${mode}]`, m[1]) ?? tokenIn(':root', m[1]);
        if (!def) {
            throw new Error(`${m[1]} is not defined for ${mode}`);
        }
        return resolve(def, t, mode, depth + 1);
    }
    throw new Error(`cannot resolve colour "${value}"`);
}

// The composited surface behind el: every painted ancestor background, outermost opaque first.
function surface(el: Element, t: Theme, mode: Mode): {rgb: RGB; layers: string[]} {
    const layers: Array<{value: string; c: {rgb: RGB; alpha: number}}> = [];
    for (let n: Element | null = el.parentElement; n; n = n.parentElement) {
        const w = val(n, 'background-color');
        if (!w) {
            continue;
        }
        const c = resolve(w, t, mode);
        if (c.alpha === 0) {
            continue;
        }
        layers.push({value: w, c});
        if (c.alpha === 1) {
            let rgb = c.rgb;
            for (const l of layers.slice(0, -1).reverse()) {
                rgb = over(l.c.rgb, l.c.alpha, rgb);
            }
            return {rgb, layers: layers.map((l) => l.value)};
        }
    }
    throw new Error('no opaque background up to <html>');
}

// Product of every ancestor-or-self opacity (opacity is not inherited but composes visually).
function effectiveOpacity(el: Element): number {
    let o = 1;
    for (let n: Element | null = el; n; n = n.parentElement) {
        const w = val(n, 'opacity');
        if (w !== undefined) {
            o *= Number(w);
        }
    }
    return o;
}

function descContrast(el: Element, name: string, mode: Mode): {ratio: number; layers: string[]} {
    const t = themeOf(name);
    const back = surface(el, t, mode);
    const fg = resolve(val(el, 'color') ?? '', t, mode);
    return {ratio: contrast(over(fg.rgb, fg.alpha * effectiveOpacity(el), back.rgb), back.rgb), layers: back.layers};
}

// ---- DOM -------------------------------------------------------------------------------------------------

const h = React.createElement;

function plugin(id: string, name: string, extra: Partial<MarketplacePlugin> = {}): MarketplacePlugin {
    return {
        homepage_url: `https://example.com/${id}`,
        download_url: `https://example.com/${id}.tar.gz`,
        author_type: AuthorType.Mattermost,
        release_stage: ReleaseStage.Production,
        enterprise: false,
        labels: [{name: 'Beta', description: 'Beta plugin', url: 'https://example.com/beta'}],
        manifest: {id, name, description: `${name} does a long thing that is described at some length here`, version: '1.0.3', min_server_version: '5.14.0'},
        installed_version: '',
        ...extra,
    };
}

const app: MarketplaceApp = {
    installed: false,
    labels: [],
    author_type: AuthorType.Mattermost,
    release_stage: ReleaseStage.Production,
    enterprise: false,
    manifest: {app_id: 'zz-app', display_name: 'Zz App', description: 'An app description', homepage_url: 'https://example.com/app'},
};

const LISTING = [
    plugin('a.normal', 'A normal plugin'),
    plugin('b.installed', 'B installed plugin', {installed_version: '1.0.3'}),
    plugin('c.nolink', 'C plugin without homepage', {homepage_url: undefined, labels: undefined}),
    app,
];

function shell(...children: React.ReactNode[]) {
    return h('div', {className: 'modal'},
        h('div', {className: 'modal-dialog GenericModal marketplace-modal streamlined-marketplace'},
            h('div', {className: 'modal-content'}, ...children)));
}

function renderMarket(): HTMLElement {
    const {container} = renderWithContext(shell(h(MarketplaceList, {listing: LISTING, page: 0, noResultsMessage: ''})));
    return container.querySelector('.marketplace-modal') as HTMLElement;
}

function renderErrorItem(): HTMLElement {
    const {container} = renderWithContext(shell(
        h('div', {className: 'more-modal__list'},
            h(MarketplaceItem, {
                id: 'e.err',
                name: 'Erroring plugin',
                description: 'should be replaced by the error',
                homepageUrl: 'https://example.com/err',
                error: 'Failed to install the plugin',
                button: h('button', null, 'Retry'),
                updateDetails: null,
                versionLabel: null,
            }))));
    return container.querySelector('.marketplace-modal') as HTMLElement;
}

const rowOf = (root: HTMLElement, id: string) => {
    const row = root.querySelector(`[id="marketplace-plugin-${id}"]`);
    if (!row) {
        throw new Error(`row ${id} not rendered`);
    }
    return row as HTMLElement;
};
const descOf = (row: Element) => {
    const d = row.querySelector('.more-modal__description');
    if (!d) {
        throw new Error('no description in row');
    }
    return d as HTMLElement;
};

function withClass(el: Element, cls: string, fn: () => void) {
    el.classList.add(cls);
    try {
        fn();
    } finally {
        el.classList.remove(cls);
    }
}

beforeAll(() => {
    document.body.classList.add('app__body');
});

afterAll(() => {
    document.body.classList.remove('app__body');
});

const ROW_IDS = ['a.normal', 'b.installed', 'c.nolink', 'zz-app'];
const ROW_STATES: Array<[string, string | null]> = [
    ['normal', null],
    ['hover', STATE.hover],
    ['focus', STATE.focus],
    ['focus-within', STATE.focusWithin],
];

// =========================================================================================================

describe('3b.8.13 edge: source line', () => {
    const lines = fs.readFileSync(MARKET_SCSS, 'utf8').split(/\r?\n/);
    const at = lines.findIndex((l) => l.trim() === 'opacity: 1; // ADR-061');

    test('exactly one `opacity: 1; // ADR-061` line, directly after line-height: 20px in the description block', () => {
        expect(lines.filter((l) => l.includes('opacity: 1; // ADR-061'))).toHaveLength(1);
        expect(lines[at - 1].trim()).toBe('line-height: 20px;');
        expect(lines[at + 1].trim()).toBe('}');
        expect(at + 1).toBeGreaterThanOrEqual(140);
        expect(at + 1).toBeLessThanOrEqual(143);
        const open = lines.slice(0, at).map((l, i) => [l, i] as const).filter(([l]) => l.trim().endsWith('{')).pop();
        expect(open?.[0].trim()).toBe('.more-modal__description {');
        expect((open?.[0] ?? '').search(/\S/)).toBe(lines[at].search(/\S/) - 4);
    });

    test('same indent as its siblings (20 spaces), no !important', () => {
        expect(lines[at]).toBe(`${' '.repeat(20)}opacity: 1; // ADR-061`);
        expect(lines[at]).not.toMatch(/!important/);
    });

    test('compiled: the description rule keeps colour, size, weight, line-height and adds opacity 1', () => {
        const css = compileScss(MARKET_SCSS);
        const sel = '.marketplace-modal .more-modal__list .more-modal__row .more-modal__details .more-modal__description';
        expect(declsFor(css, sel)).toEqual([
            {prop: 'margin', value: '2px 0 0'},
            {prop: 'color', value: SECONDARY},
            {prop: 'font-size', value: 'var(--sp-font-size-14)'},
            {prop: 'font-weight', value: 'var(--sp-font-weight-400)'},
            {prop: 'line-height', value: '20px'},
            {prop: 'opacity', value: '1'},
        ]);
    });

    test('the tooltip rule below is not a description rule and gains no opacity', () => {
        const css = compileScss(MARKET_SCSS);
        expect(declsFor(css, '.more-modal__description-tooltip .tooltip-inner')).toEqual([{prop: 'text-align', value: 'left'}]);
    });
});

describe('3b.8.13 edge: cascade on the rendered marketplace list', () => {
    test('the list renders all four rows with a description each (normal, installed, no-homepage plugin, app)', () => {
        const root = renderMarket();
        for (const id of ROW_IDS) {
            expect(descOf(rowOf(root, id)).textContent).not.toBe('');
        }
    });

    test.each(ROW_IDS.flatMap((id) => ROW_STATES.map(([state, cls]) => [id, state, cls] as const)))('%s / %s: opacity 1 and --sp-text-secondary win', (id, _state, cls) => {
        const root = renderMarket();
        const row = rowOf(root, id);
        const desc = descOf(row);
        const check = () => {
            const w = applied(desc);
            expect(w.opacity.value).toBe('1');
            expect(w.opacity.selector).toContain('.marketplace-modal');
            expect(w.color.value).toBe(SECONDARY);
            expect(effectiveOpacity(desc)).toBe(1);
        };
        if (cls) {
            withClass(row, cls, check);
        } else {
            check();
        }
    });

    test('the shared 0.6 rule does match the description: opacity 1 wins by specificity, not by absence', () => {
        const desc = descOf(rowOf(renderMarket(), 'a.normal'));
        const shared = bundle.filter((e) => e.decls.some((d) => d.prop === 'opacity' && d.value === '0.6') &&
            e.selectors.some((s) => desc.matches(s.text)));
        expect(shared.length).toBeGreaterThan(0);
        const win = applied(desc).opacity;
        for (const e of shared) {
            const best = e.selectors.filter((s) => desc.matches(s.text)).map((s) => s.spec).sort(cmpSpec).pop() as Spec;
            expect(cmpSpec(win.spec, best)).toBeGreaterThan(0);
        }
    });

    test('no ancestor up to <html> dims the description (effective opacity 1)', () => {
        const desc = descOf(rowOf(renderMarket(), 'a.normal'));
        for (let n = desc.parentElement; n; n = n.parentElement) {
            const o = val(n, 'opacity');
            expect({el: n.className || n.tagName, o: o ?? '1'}).toEqual({el: n.className || n.tagName, o: '1'});
        }
    });

    test.each([1440, 1020, 768, 600, 375])('width %ipx: opacity stays 1 and colour secondary (no media query flips it)', (width) => {
        const desc = descOf(rowOf(renderMarket(), 'a.normal'));
        expect(val(desc, 'opacity', width)).toBe('1');
        expect(val(desc, 'color', width)).toBe(SECONDARY);
    });

    test('row hover tint exists: the hovered row paints --sp-hover instead of --sp-card-bg', () => {
        const row = rowOf(renderMarket(), 'a.normal');
        expect(val(row, 'background-color')).toBe('var(--sp-card-bg)');
        withClass(row, STATE.hover, () => expect(val(row, 'background-color')).toBe('var(--sp-hover)'));
    });

    test('marketplace rows have no selected state class (the list of states above is complete)', () => {
        const src = fs.readFileSync(path.join(compDir, 'plugin_marketplace', 'marketplace_item', 'marketplace_item.tsx'), 'utf8');
        expect(src).not.toMatch(/more-modal__row--selected/);
        expect(fs.readFileSync(MARKET_SCSS, 'utf8')).not.toMatch(/--selected/);
    });

    test('error state: the error text in the description still resolves to opacity 1 and secondary', () => {
        const root = renderErrorItem();
        const row = rowOf(root, 'e.err');
        expect(row.classList.contains('item_error')).toBe(true);
        const desc = descOf(row);
        expect(desc.classList.contains('error_text')).toBe(true);
        expect(desc.textContent).toBe('Failed to install the plugin');
        expect(val(desc, 'opacity')).toBe('1');
        expect(val(desc, 'color')).toBe(SECONDARY);
    });
});

describe('3b.8.13 edge: contrast on the composited card', () => {
    test.each(BUILT_IN)('%s: card surface is --sp-card-bg over --sp-popup', (name, mode) => {
        const desc = descOf(rowOf(renderMarket(), 'a.normal'));
        expect(descContrast(desc, name, mode).layers).toEqual(['var(--sp-card-bg)', 'var(--sp-popup)']);
    });

    test.each(BUILT_IN.flatMap(([name, mode]) => ROW_IDS.flatMap((id) => ROW_STATES.map(([state, cls]) => [name, mode, id, state, cls] as const))))(
        '%s / %s / %s / %s: description at least 4.5:1', (name, mode, id, _state, cls) => {
            const row = rowOf(renderMarket(), id);
            const desc = descOf(row);
            const run = () => expect(descContrast(desc, name, mode).ratio).toBeGreaterThanOrEqual(4.5);
            if (cls) {
                withClass(row, cls, run);
            } else {
                run();
            }
        });

    test.each(BUILT_IN)('%s: error row description at least 4.5:1', (name, mode) => {
        const desc = descOf(rowOf(renderErrorItem(), 'e.err'));
        expect(descContrast(desc, name, mode).ratio).toBeGreaterThanOrEqual(4.5);
    });

    test.each(BUILT_IN)('%s: the old 0.6 dimming would fail 4.5:1 (the fix is load-bearing)', (name, mode) => {
        const t = themeOf(name);
        const desc = descOf(rowOf(renderMarket(), 'a.normal'));
        const back = surface(desc, t, mode).rgb;
        const fg = resolve(SECONDARY, t, mode);
        expect(contrast(over(fg.rgb, fg.alpha * 0.6, back), back)).toBeLessThan(4.5);
    });
});

describe('3b.8.13 edge: other .more-modal__description consumers keep 0.6', () => {
    const hosts: HTMLElement[] = [];
    function mount(html: string): HTMLElement {
        const host = document.createElement('div');
        hosts.push(host);
        host.innerHTML = html;
        document.body.appendChild(host);
        const el = host.querySelector('[data-k="desc"]');
        if (!el) {
            throw new Error('desc not mounted');
        }
        return el as HTMLElement;
    }
    afterEach(() => {
        hosts.splice(0).forEach((n) => n.remove());
    });

    const listRow = (inner: string) => `<div class="more-modal__list"><div class="more-modal__row">${inner}</div></div>`;

    test.each([
        ['direct messages (more_direct_channels user_details.tsx)',
            `<div class="modal"><div class="modal-content">${listRow('<div class="more-modal__details"><div class="more-modal__description" data-k="desc">u@x</div></div>')}</div></div>`],
        ['user list row email (user_list_row.tsx)',
            `<div class="modal"><div class="modal-content">${listRow('<div class="more-modal__details"><div class="more-modal__description" data-k="desc">u@x</div></div>')}</div></div>`],
        ['ABAC sync job channel list (searchable_sync_job_channel_list.tsx)',
            `<div class="modal"><div class="modal-content">${listRow('<div class="more-modal__details"><span class="more-modal__description" data-k="desc">Team</span></div>')}</div></div>`],
        ['channel access rules confirm modal (.more-modal__details .more-modal__description)',
            `<div class="modal ChannelAccessRulesConfirmModal"><div class="modal-content">${listRow('<div class="more-modal__details"><div class="more-modal__description" data-k="desc">x</div></div>')}</div></div>`],
        ['a marketplace-like row outside .marketplace-modal',
            `<div class="modal GenericModal"><div class="modal-content">${listRow('<div class="more-modal__details"><p class="more-modal__description" data-k="desc">x</p></div>')}</div></div>`],
    ])('%s: opacity 0.6', (_name, html) => {
        const desc = mount(html);
        expect(val(desc, 'opacity')).toBe('0.6');
    });

    // Browse channels is the one consumer that was already at opacity 1 before 3b.8.13: browse_channels.scss
    // `#channelPurposeContainer span { opacity: 1 }` (an id selector) beats the shared 0.6. The marketplace rule
    // plays no part in it.
    test('browse channels (searchable_channel_list.tsx): already opacity 1 from its own #channelPurposeContainer span rule, not from the marketplace rule', () => {
        const desc = mount('<div id="browseChannelsModal" class="modal"><div class="modal-content"><div class="modal-body">' +
            listRow('<div class="more-modal__details"><div id="channelPurposeContainer"><span class="more-modal__description" data-k="desc">p</span></div></div>') +
            '</div></div></div>');
        const w = applied(desc).opacity;
        expect(w.value).toBe('1');
        expect(w.selector).toContain('#channelPurposeContainer span');
        expect(w.selector).not.toContain('marketplace-modal');
        expect(val(desc, 'color')).toBe(SECONDARY);
    });

    test('inside .marketplace-modal but outside .more-modal__details: still 0.6', () => {
        const desc = mount(`<div class="modal"><div class="marketplace-modal"><div class="modal-content">${
            listRow('<div class="more-modal__actions"><p class="more-modal__description" data-k="desc">x</p></div>')}</div></div></div>`);
        expect(val(desc, 'opacity')).toBe('0.6');
    });

    test('the marketplace opacity rule is scoped under .marketplace-modal in every compiled selector', () => {
        const css = compileScss(MARKET_SCSS);
        const hits: string[] = [];
        postcss.parse(css).walkRules((r) => {
            if (r.nodes.some((n) => n.type === 'decl' && n.prop === 'opacity' && n.value === '1')) {
                hits.push(...r.selectors.filter((s) => s.includes('more-modal__description')));
            }
        });
        expect(hits).toEqual(['.marketplace-modal .more-modal__list .more-modal__row .more-modal__details .more-modal__description']);
    });
});

describe('3b.8.13 edge: _modal.scss shared rule is untouched', () => {
    const lines = fs.readFileSync(MODAL_SCSS, 'utf8').split(/\r?\n/);

    test('the shared .more-modal__description block still sets opacity 0.6 plus the truncation props (lines 924-933)', () => {
        expect(lines.slice(923, 933).map((l) => l.trim())).toEqual([
            '.more-modal__description {',
            'display: block;',
            'overflow: hidden;',
            'opacity: 0.6;',
            'text-overflow: ellipsis;',
            'white-space: nowrap;',
            '',
            '&:empty {',
            'display: none;',
            '}',
        ]);
    });

    test('the file has exactly one opacity: 0.6 on a description rule (nothing was added next to it)', () => {
        const css = compileScss(MODAL_SCSS);
        const hits: string[] = [];
        postcss.parse(css).walkRules((r) => {
            if (r.selectors.some((s) => (/more-modal__description$/).test(s)) && r.nodes.some((n) => n.type === 'decl' && n.prop === 'opacity')) {
                hits.push(`${r.selector} -> ${r.nodes.filter((n) => n.type === 'decl' && n.prop === 'opacity').map((n) => (n as {value: string}).value).join(',')}`);
            }
        });
        expect(hits).toEqual(['.more-modal__list .more-modal__description -> 0.6']);
    });
});

describe('3b.8.13 edge: truncation is unchanged by opacity 1', () => {
    test.each(ROW_IDS)('%s: display block, overflow hidden, text-overflow ellipsis, white-space nowrap still win', (id) => {
        const w = applied(descOf(rowOf(renderMarket(), id)));
        expect({
            display: w.display?.value,
            overflow: w.overflow?.value,
            'text-overflow': w['text-overflow']?.value,
            'white-space': w['white-space']?.value,
        }).toEqual({display: 'block', overflow: 'hidden', 'text-overflow': 'ellipsis', 'white-space': 'nowrap'});
    });

    test('no line-clamp or -webkit-box is applied to the description (single-line ellipsis, tooltip on overflow)', () => {
        const w = applied(descOf(rowOf(renderMarket(), 'a.normal')));
        expect(w['-webkit-line-clamp']).toBeUndefined();
        expect(w['line-clamp']).toBeUndefined();
        expect(w.display.value).not.toMatch(/box/);
    });

    test('the marketplace description rule sets no truncation property of its own', () => {
        const decls = declsFor(compileScss(MARKET_SCSS), '.marketplace-modal .more-modal__list .more-modal__row .more-modal__details .more-modal__description');
        const props = decls.map((d) => d.prop);
        for (const p of ['display', 'overflow', 'text-overflow', 'white-space', '-webkit-line-clamp', 'line-clamp', 'max-height']) {
            expect(props).not.toContain(p);
        }
    });

    test('empty description is still hidden by the shared :empty rule', () => {
        const desc = descOf(rowOf(renderMarket(), 'a.normal'));
        const text = desc.textContent;
        desc.textContent = '';
        try {
            expect(val(desc, 'display')).toBe('none');
            expect(val(desc, 'opacity')).toBe('1');
        } finally {
            desc.textContent = text;
        }
    });
});

describe('3b.8.13 edge: line-pinned fixtures for marketplace_modal.scss', () => {
    const lines = fs.readFileSync(MARKET_SCSS, 'utf8').split(/\r?\n/);
    const insertedAt = lines.findIndex((l) => l.includes('opacity: 1; // ADR-061')) + 1;

    test('accent_text_sweep_edge pin `marketplace_modal.scss|-80 +80|20|...|color: var(--sp-link); // ADR-053` still holds', () => {
        const fixture = fs.readFileSync(path.join(sassDir, 'restyle', 'accent_text_sweep_edge.test.ts'), 'utf8').
            split(/\r?\n/).filter((l) => l.trim().startsWith('components/plugin_marketplace/marketplace_modal.scss|'));
        expect(fixture).toHaveLength(1);
        const [, hunk, indent, , after] = fixture[0].trim().split('|');
        expect(hunk).toBe('-80 +80');
        const line = 80;
        expect(line).toBeLessThan(insertedAt);
        expect(lines[line - 1]).toBe(`${' '.repeat(Number(indent))}${after}`);
    });

    test('no other test fixture pins a marketplace_modal.scss line number', () => {
        const roots = [path.join(srcDir, 'sass'), path.join(srcDir, 'components')];
        const offenders: string[] = [];
        const walk = (dir: string) => {
            for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
                const p = path.join(dir, e.name);
                if (e.isDirectory()) {
                    walk(p);
                } else if ((/\.test\.tsx?$/).test(e.name) && p !== __filename) {
                    for (const l of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
                        if ((/marketplace_modal\.scss(?::\d+|\|-\d+)/).test(l) && !(/accent_text_sweep_edge/).test(p)) {
                            offenders.push(`${path.relative(srcDir, p)}: ${l.trim()}`);
                        }
                    }
                }
            }
        };
        roots.forEach(walk);
        expect(offenders).toEqual([]);
    });
});
