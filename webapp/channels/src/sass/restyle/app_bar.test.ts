// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Container, Rule} from 'postcss';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

// 3b.4.2 app bar / product rail at 68px (docs/plans/phase-3b-restyle.md §2 row 3b.4.2, §1, §8.2; ADR-056).
// Part 1 reads the compiled rules of product_rail.scss. Part 2 resolves the APPLIED value on a DOM built from the
// real product_rail*.tsx class names, with state pseudo-classes (:hover, :focus, :focus-visible) simulated by
// data attributes of the same specificity. Part 3 checks the geometry, part 4 the badge rings, part 5 the token rule.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const railPath = path.join(srcDir, 'components', 'product_rail', 'product_rail.scss');

const railCss = compileScss(railPath);
const railSource = fs.readFileSync(railPath, 'utf8');
const tokensScss = fs.readFileSync(path.join(sassDir, 'base', '_sp_tokens.scss'), 'utf8');

const TEAM_SIDEBAR_MEDIA = 'screen and (min-width: 769px)';
const TEAM_SIDEBAR_RAIL = 'body.app__body #root:has(.team-sidebar):has(.ProductRail) .ProductRail';

const top = (selector: string) => Object.fromEntries(declsFor(railCss, selector).map((d) => [d.prop, d.value]));

function inMedia(selector: string, media: string): Record<string, string> {
    const out: Record<string, string> = {};
    postcss.parse(railCss).walkRules((rule) => {
        const parent = rule.parent as AtRule | undefined;
        if (parent?.type !== 'atrule' || parent.params.replace(/\s+/g, ' ') !== media || !rule.selectors.map((s) => s.replace(/\s+/g, ' ')).includes(selector)) {
            return;
        }
        rule.each((d) => {
            if (d.type === 'decl') {
                out[d.prop] = d.value;
            }
        });
    });
    return out;
}

// The value of a token in the light (:root) block of _sp_tokens.scss.
function token(name: string): string {
    const m = new RegExp(`${name}:\\s*([^;]+);`).exec(tokensScss);
    if (!m) {
        throw new Error(`token ${name} not found`);
    }
    return m[1].trim();
}

// ---- part 1: exact tokens per AC selector -----------------------------------------------------------------

describe('3b.4.2 app bar: exact tokens per AC selector', () => {
    test('the rail width is var(--sp-appbar-width), and that token is 68px (not 56)', () => {
        expect(top('.ProductRail').width).toBe('var(--sp-appbar-width)');
        expect(token('--sp-appbar-width')).toBe('68px');
        expect(railCss).not.toMatch(/\bwidth:\s*56px/);
    });

    test('--product-rail-bg points at --sp-appbar-bg, which aliases the team bar slot', () => {
        expect(top('.ProductRail')['--product-rail-bg']).toBe('var(--sp-appbar-bg)');
        expect(token('--sp-appbar-bg')).toBe('var(--sidebar-teambar-bg)');
    });

    test('the item tile is 40 square (--sp-control-height-40 = 40px) with radius --sp-radius-8 (= 8px)', () => {
        const icon = top('.ProductRail__icon');
        expect(icon.width).toBe('var(--sp-control-height-40)');
        expect(icon.height).toBe('var(--sp-control-height-40)');
        expect(icon['border-radius']).toBe('var(--sp-radius-8)');
        expect(token('--sp-control-height-40')).toBe('40px');
        expect(token('--sp-radius-8')).toBe('8px');
    });

    test('the glyph stays 20px (svg and img)', () => {
        expect(top('.ProductRail__icon svg')).toMatchObject({width: '20px', height: '20px'});
        expect(top('.ProductRail__icon img')).toMatchObject({width: '20px', height: '20px'});
    });

    test('hover tints the tile with --sp-nav-hover', () => {
        expect(top('.ProductRail__item:hover .ProductRail__icon').background).toBe('var(--sp-nav-hover)');
    });

    test.each([
        '.ProductRail__item--active .ProductRail__icon',
        '.ProductRail__item--active:hover .ProductRail__icon',
    ])('%s is --sp-nav-selected', (selector) => {
        expect(top(selector).background).toBe('var(--sp-nav-selected)');
    });

    test.each([
        '.app__body .ProductRail__item--active',
        '.app__body .ProductRail__item--active:hover',
        '.app__body .ProductRail__item--active:focus',
    ])('%s ends with color --sp-primary (the later of its two color rules)', (selector) => {
        const colors = declsFor(railCss, selector).filter((d) => d.prop === 'color').map((d) => d.value);
        expect(colors[colors.length - 1]).toBe('var(--sp-primary)');
    });

    test('the tile transitions its background with the §1 motion tokens', () => {
        expect(top('.ProductRail__icon').transition).toBe('background-color var(--sp-duration) var(--sp-ease)');
    });

    test('the unread dot is --sp-inbox-dot', () => {
        expect(top('.ProductRail__dot').background).toBe('var(--sp-inbox-dot)');
    });

    test('the divider before the channel list (team sidebar shown) is 1px solid --sp-divider', () => {
        expect(inMedia(TEAM_SIDEBAR_RAIL, TEAM_SIDEBAR_MEDIA)['border-right']).toBe('1px solid var(--sp-divider)');
    });

    test('ADR-054: the icon fill stays guarded by svg:not([fill=\'none\']), with no unguarded svg fill', () => {
        expect(top('.ProductRail__icon svg:not([fill=none])').fill ?? top('.ProductRail__icon svg:not([fill=\'none\'])').fill).toBe('currentColor');
        expect(top('.ProductRail__icon svg').fill).toBeUndefined();
    });
});

// ---- part 2: applied values on the real class names --------------------------------------------------------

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

// State pseudo-classes become attributes (same specificity), so jsdom can match a hovered or focused element.
const toMatchable = (sel: string) => sel.
    replace(/:hover\b/g, '[data-hover]').
    replace(/:focus-visible\b/g, '[data-focus-visible]').
    replace(/:focus(?![-\w])/g, '[data-focus]');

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

type Entry = {selectors: Array<{text: string; match: string; spec: Spec}>; media: string[]; decls: Array<{prop: string; value: string; important: boolean; order: number}>};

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
                decls.push({prop: d.prop.startsWith('--') ? d.prop : d.prop.toLowerCase(), value: d.value.replace(/\s+/g, ' ').trim(), important: Boolean(d.important), order: ++order});
            }
        });
        if (decls.length) {
            out.push({
                selectors: rule.selectors.map((s) => s.replace(/\s+/g, ' ').trim()).map((text) => ({text, match: toMatchable(text), spec: specificity(text)})),
                media,
                decls,
            });
        }
    });
    return out;
}

const SIDES = ['top', 'right', 'bottom', 'left'];

function four(value: string): string[] {
    const v = splitTop(value, ' ');
    return [v[0], v[1] ?? v[0], v[2] ?? v[0], v[3] ?? v[1] ?? v[0]];
}

function longhands(prop: string, value: string): Array<[string, string]> {
    if (prop === 'margin' || prop === 'padding') {
        return four(value).map((v, i) => [`${prop}-${SIDES[i]}`, v]);
    }
    if (prop === 'margin-inline-start') {
        return [['margin-left', value]];
    }
    if (prop === 'margin-inline-end') {
        return [['margin-right', value]];
    }
    if (prop === 'background') {
        const color = splitTop(value, ' ').find((t) => (/^(var\(|rgba?\(|hsla?\(|#|color-mix\()/).test(t) || ['transparent', 'inherit', 'none'].includes(t.toLowerCase()));
        return [['background-color', color === 'none' || !color ? 'transparent' : color]];
    }
    if (prop === 'border') {
        return SIDES.map((s) => [`border-${s}`, value]);
    }
    return [[prop, value]];
}

// The applied stylesheet: the rail block of _structure.scss (#root backdrop), the avatar and the user menu
// (bottom button), then product_rail.scss, which component imports load after the app sheet.
const sheet = parseSheet([
    compileScss(path.join(sassDir, 'base', '_structure.scss')),
    compileScss(path.join(srcDir, 'components', 'widgets', 'users', 'avatar', 'avatar.scss')),
    compileScss(path.join(srcDir, 'components', 'user_account_menu', 'user_account_menu.scss')),
    railCss,
].join('\n'));

const WIDTH = 1280;

function applied(el: Element, width = WIDTH): Record<string, string> {
    const won: Record<string, {value: string; spec: Spec; order: number; important: boolean}> = {};
    for (const entry of sheet) {
        if (!entry.media.every((m) => mediaMatches(m, width))) {
            continue;
        }
        let best: Spec | undefined;
        for (const sel of entry.selectors) {
            let ok = false;
            try {
                ok = el.matches(sel.match);
            } catch {
                ok = false;
            }
            if (ok && (!best || cmpSpec(sel.spec, best) > 0)) {
                best = sel.spec;
            }
        }
        if (!best) {
            continue;
        }
        for (const d of entry.decls) {
            for (const [prop, value] of longhands(d.prop, d.value)) {
                const cur = won[prop];
                const beats = !cur || (d.important && !cur.important) ||
                    (d.important === cur.important && (cmpSpec(best, cur.spec) > 0 || (cmpSpec(best, cur.spec) === 0 && d.order >= cur.order)));
                if (beats) {
                    won[prop] = {value, spec: best, order: d.order, important: d.important};
                }
            }
        }
    }
    return Object.fromEntries(Object.entries(won).map(([k, v]) => [k, v.value]));
}

// A custom property inherits: the nearest element (self first) that sets it wins.
function customProp(el: Element | null, name: string): string | undefined {
    for (let n = el; n; n = n.parentElement) {
        const v = applied(n)[name];
        if (v !== undefined) {
            return v;
        }
    }
    return undefined;
}

// Resolves var(--x) through the rail's own custom properties, stopping at --sp-* tokens and theme slots.
function resolveVars(el: Element, value: string, depth = 0): string {
    if (depth > 8) {
        return value;
    }
    return value.replace(/var\((--[\w-]+)\)/g, (whole, name: string) => {
        if (name.startsWith('--sp-')) {
            return whole;
        }
        const v = customProp(el, name);
        return v === undefined ? whole : resolveVars(el, v, depth + 1);
    });
}

type Mount = {teamSidebar?: boolean; active?: boolean; unread?: boolean};

function mountRail({teamSidebar = false, active = false, unread = false}: Mount = {}) {
    document.body.className = 'app__body';
    document.body.innerHTML =
        '<div id="root" class="channel-view">' +
            '<header id="global-header"></header>' +
            (teamSidebar ? '<div class="team-sidebar"></div>' : '') +
            '<nav class="ProductRail" data-k="rail">' +
                '<div class="ProductRail__scroll" data-k="scroll">' +
                    '<div class="ProductRail__items" data-k="items">' +
                        '<div class="ProductRail__itemWrapper" data-k="wrapper">' +
                            `<a class="ProductRail__item${active ? ' ProductRail__item--active' : ''}${unread ? ' ProductRail__item--unread' : ''}" data-k="item">` +
                                '<span class="ProductRail__icon" data-k="icon">' +
                                    '<svg data-k="svg"></svg>' +
                                    (unread ? '<span class="ProductRail__dot" data-k="dot"></span>' : '') +
                                    '<span class="ProductRail__badge" data-k="badge">3</span>' +
                                '</span>' +
                            '</a>' +
                        '</div>' +
                    '</div>' +
                '</div>' +
                '<div class="ProductRail__bottom" data-k="bottom">' +
                    '<button class="userAccountMenu_menuButton" data-k="account">' +
                        '<img class="Avatar Avatar-sm" data-k="avatar">' +
                        '<div class="userStatusIconWrapper"></div>' +
                    '</button>' +
                '</div>' +
            '</nav>' +
            '<div class="main-wrapper"></div>' +
        '</div>';
    const get = (k: string) => document.querySelector(`[data-k="${k}"]`) as HTMLElement;
    return {get};
}

type State = 'rest' | 'hover' | 'focus-visible';

function setState(el: HTMLElement, state: State) {
    if (state === 'hover') {
        el.setAttribute('data-hover', '');
    }
    if (state === 'focus-visible') {
        // A keyboard-focused element matches :focus as well as :focus-visible.
        el.setAttribute('data-focus', '');
        el.setAttribute('data-focus-visible', '');
    }
}

describe('3b.4.2 app bar: cascade on the real product_rail classes', () => {
    afterEach(() => {
        document.body.innerHTML = '';
        document.body.className = '';
    });

    test.each<[string, boolean, State, string, string]>([
        ['rest', false, 'rest', 'transparent', 'rgba(var(--sidebar-text-rgb), 0.75)'],
        ['hover', false, 'hover', 'var(--sp-nav-hover)', 'var(--sidebar-text)'],
        ['focus-visible', false, 'focus-visible', 'transparent', 'rgba(var(--sidebar-text-rgb), 0.75)'],
        ['active', true, 'rest', 'var(--sp-nav-selected)', 'var(--sp-primary)'],
        ['active + hover (selected wins)', true, 'hover', 'var(--sp-nav-selected)', 'var(--sp-primary)'],
        ['active + focus-visible (selected wins)', true, 'focus-visible', 'var(--sp-nav-selected)', 'var(--sp-primary)'],
    ])('%s: tile %s, icon color %s', (_name, active, state, tileBg, color) => {
        const {get} = mountRail({active});
        setState(get('item'), state);

        expect(applied(get('icon'))['background-color'] ?? 'transparent').toBe(tileBg);
        expect(applied(get('item')).color).toBe(color);
    });

    test('active: the guarded svg rule paints the glyph currentColor, so it takes --sp-primary', () => {
        const {get} = mountRail({active: true});

        expect(applied(get('svg')).fill).toBe('currentColor');
        expect(applied(get('item')).color).toBe('var(--sp-primary)');
    });

    test('an svg with fill="none" keeps its own fill (ADR-054 guard)', () => {
        const {get} = mountRail({active: true});
        get('svg').setAttribute('fill', 'none');

        expect(applied(get('svg')).fill).toBeUndefined();
    });

    test('focus-visible keeps its inset 2px ring on rest and active items', () => {
        for (const active of [false, true]) {
            const {get} = mountRail({active});
            setState(get('item'), 'focus-visible');

            expect(applied(get('item'))['box-shadow']).toBe('inset 0 0 0 2px var(--sidebar-text-active-border)');
        }
    });

    test('the tile transition applies in every state', () => {
        for (const active of [false, true]) {
            for (const state of ['rest', 'hover', 'focus-visible'] as State[]) {
                const {get} = mountRail({active});
                setState(get('item'), state);
                expect(applied(get('icon')).transition).toBe('background-color var(--sp-duration) var(--sp-ease)');
            }
        }
    });

    test('the unread dot resolves to --sp-inbox-dot, also with the team sidebar shown', () => {
        for (const teamSidebar of [false, true]) {
            const {get} = mountRail({unread: true, teamSidebar});
            expect(applied(get('dot'))['background-color']).toBe('var(--sp-inbox-dot)');
        }
    });

    test('the rail is var(--sp-appbar-width) wide with and without the team sidebar', () => {
        for (const teamSidebar of [false, true]) {
            const {get} = mountRail({teamSidebar});
            expect(applied(get('rail')).width).toBe('var(--sp-appbar-width)');
        }
    });

    test('team sidebar shown: the divider applies as 1px solid --sp-divider on the rail', () => {
        const {get} = mountRail({teamSidebar: true});
        expect(applied(get('rail'))['border-right']).toBe('1px solid var(--sp-divider)');
    });

    test('at mobile width the team-sidebar divider block does not apply', () => {
        const {get} = mountRail({teamSidebar: true});
        expect(applied(get('rail'), 768)['border-right']).toBeUndefined();
    });
});

// ---- part 3: geometry ---------------------------------------------------------------------------------------

function px(value: string | undefined): number {
    if (value === undefined) {
        return 0;
    }
    const v = (/^var\((--sp-[\w-]+)\)$/).exec(value);
    const raw = v ? token(v[1]) : value;
    const m = (/^(-?\d+(?:\.\d+)?)(px)?$/).exec(raw.trim());
    if (!m) {
        throw new Error(`not a px length: ${value}`);
    }
    return Number(m[1]);
}

describe('3b.4.2 app bar: geometry', () => {
    afterEach(() => {
        document.body.innerHTML = '';
        document.body.className = '';
    });

    test('a 40px tile in the 68px rail leaves equal 14px side gutters, centred by every flex parent', () => {
        const {get} = mountRail();
        const rail = applied(get('rail'));
        const railWidth = px(rail.width);
        const contentWidth = railWidth - px(rail['padding-left']) - px(rail['padding-right']);

        expect(railWidth).toBe(68);
        expect(contentWidth).toBe(68);

        // Rail, scroll area and items list are full-width columns that centre their children.
        for (const k of ['rail', 'scroll', 'items']) {
            const d = applied(get(k));
            expect(d.display).toBe('flex');
            expect(d['flex-direction']).toBe('column');
            expect(d['align-items']).toBe('center');
            expect(px(d['padding-left'])).toBe(px(d['padding-right']));
        }
        expect(applied(get('scroll')).width).toBe('100%');
        expect(applied(get('items')).width).toBe('100%');

        // The wrapper shrinks to the item; the item and its tile are both 40.
        expect(applied(get('wrapper')).width).toBeUndefined();
        const itemWidth = px(applied(get('item')).width);
        const tileWidth = px(applied(get('icon')).width);
        expect(itemWidth).toBe(40);
        expect(tileWidth).toBe(40);
        expect(tileWidth).toBeLessThanOrEqual(itemWidth);
        expect(px(applied(get('icon')).height)).toBe(px(applied(get('item')).height));

        const gutter = (contentWidth - itemWidth) / 2;
        expect(gutter).toBe(14);
    });

    test('team sidebar shown: 1px borders each side keep the tile centred and inside the rail', () => {
        const {get} = mountRail({teamSidebar: true});
        const rail = applied(get('rail'));

        expect(rail['border-left']).toBe('var(--border-light)');
        expect(rail['border-right']).toBe('1px solid var(--sp-divider)');

        // --border-light is 1px; the content box is 66, so 13 inside each border, 14 from each outer edge.
        const content = px(rail.width) - 1 - 1 - px(rail['padding-left']) - px(rail['padding-right']);
        expect(content).toBe(66);
        expect((content - px(applied(get('item')).width)) / 2).toBe(13);
    });

    test('the bottom user-account button is a 40x40 target with no side margin or padding, centred in the rail', () => {
        const {get} = mountRail();
        const button = applied(get('account'));

        expect(button.width).toBe('40px');
        expect(button.height).toBe('40px');
        expect(px(button['padding-left'])).toBe(0);
        expect(px(button['padding-right'])).toBe(0);

        // user_account_menu.scss adds margin-inline-start: 8px in the header; the rail rule must clear it.
        expect(px(button['margin-left'])).toBe(0);
        expect(px(button['margin-right'])).toBe(0);
        expect(applied(get('bottom'))['align-items']).toBe('center');
        expect((68 - 40) / 2).toBe(14);
    });

    test('the avatar fits inside the 40x40 account button', () => {
        const {get} = mountRail();
        const avatar = applied(get('avatar'));

        expect(px(avatar.width)).toBeLessThanOrEqual(40);
        expect(px(avatar.height)).toBeLessThanOrEqual(40);
    });

    test('the account avatar is 32px (plan row 3b.4.2 "avatar 32")', () => {
        const {get} = mountRail();
        const avatar = applied(get('avatar'));

        expect(px(avatar.width)).toBe(32);
        expect(px(avatar.height)).toBe(32);
    });

    test('the rail sets no min-width or flex-basis that would widen the min-content grid column past 68', () => {
        const rail = top('.ProductRail');

        expect(rail['min-width']).toBeUndefined();
        expect(rail['flex-basis']).toBeUndefined();
        expect(rail.flex).toBeUndefined();
        expect(rail['grid-area']).toBe('product-rail');
    });
});

// ---- part 4: badge and status rings ------------------------------------------------------------------------

describe('3b.4.2 app bar: badge, dot and status rings follow --sp-appbar-bg', () => {
    afterEach(() => {
        document.body.innerHTML = '';
        document.body.className = '';
    });

    test('mention badge and unread dot rings resolve to --sp-appbar-bg (team sidebar hidden)', () => {
        const {get} = mountRail({unread: true});

        expect(resolveVars(get('badge'), applied(get('badge'))['box-shadow'])).toBe('0 0 0 2px var(--sp-appbar-bg)');
        expect(resolveVars(get('dot'), applied(get('dot'))['box-shadow'])).toBe('0 0 0 2px var(--sp-appbar-bg)');
    });

    test('the account status badge ring resolves to --sp-appbar-bg, and its hover mix is based on it', () => {
        const {get} = mountRail();
        const account = get('account');

        expect(resolveVars(account, customProp(account, '--status-badge-bg')!)).toBe('var(--sp-appbar-bg)');

        setState(account, 'hover');
        expect(resolveVars(account, customProp(account, '--status-badge-bg')!)).toMatch(/var\(--sp-appbar-bg\)\)$/);
    });

    test('no ring falls back to the header background any more', () => {
        expect(top('.ProductRail')['--product-rail-bg']).not.toContain('--sidebar-header-bg');
    });

    test('the rings match the surface the rail actually paints (team sidebar hidden)', () => {
        const {get} = mountRail();

        // The painted surface is the rail's own background, else the #root backdrop behind it.
        const own = applied(get('rail'))['background-color'];
        const surface = own ?? applied(document.getElementById('root')!)['background-color'];
        const ring = resolveVars(get('rail'), 'var(--product-rail-bg)');

        expect(surface).toBe(ring);
    });

    test('team sidebar shown: rings and the rail background agree', () => {
        const {get} = mountRail({teamSidebar: true});
        const rail = applied(get('rail'));

        expect(rail['--product-rail-bg']).toBe(rail['background-color']);
    });
});

// ---- part 5: token rule on the added lines -----------------------------------------------------------------

describe('3b.4.2 app bar: token rule (ADR-053) on the changed declarations', () => {
    const markedLines = railSource.split(/\r?\n/).filter((l) => l.includes('// ADR-053'));

    test('the ADR-053 lines are the ones this sub-task changed (at least the 11 AC declarations)', () => {
        expect(markedLines.length).toBeGreaterThanOrEqual(11);
    });

    test('every ADR-053-marked declaration passes tokenViolations', () => {
        const decls: Decl[] = markedLines.map((l) => {
            const m = (/^\s*([-\w]+)\s*:\s*(.+?);\s*\/\/ ADR-053/).exec(l);
            if (!m) {
                throw new Error(`unparsable ADR-053 line: ${l}`);
            }
            return {prop: m[1], value: m[2]};
        });

        expect(tokenViolations(decls)).toEqual([]);
    });

    test('every ADR-053-marked declaration uses only --sp-* tokens or the §1 allowed slots', () => {
        const allowed = /^--(sp-[\w-]+|sidebar-text-active-border|sidebar-text-active-color|sidebar-unread-text|sidebar-header-bg|sidebar-header-text-color|mention-bg|mention-color)(-rgb)?$/;
        for (const l of markedLines) {
            for (const m of l.matchAll(/var\(\s*(--[\w-]+)/g)) {
                expect([l.trim(), allowed.test(m[1])]).toEqual([l.trim(), true]);
            }
        }
    });

    test('an ADR-053-marked transition uses the §1 motion tokens, not a literal duration', () => {
        for (const l of markedLines.filter((x) => (/^\s*transition\s*:/).test(x))) {
            expect(l).toMatch(/transition:\s*background-color var\(--sp-duration\) var\(--sp-ease\);/);
        }
    });

    test.each([
        ['.ProductRail', ['--product-rail-bg', 'width']],
        ['.ProductRail__item:hover .ProductRail__icon', ['background']],
        ['.ProductRail__item--active .ProductRail__icon', ['background']],
        ['.ProductRail__icon', ['width', 'height', 'border-radius', 'transition']],
        ['.ProductRail__dot', ['background']],
    ])('%s: the AC declarations have no violations', (selector, props) => {
        const decls = declsFor(railCss, selector).filter((d) => props.includes(d.prop));
        expect(decls.length).toBeGreaterThanOrEqual(props.length);
        expect(tokenViolations(decls)).toEqual([]);
    });

    test('the AC color rules on the active item have no violations', () => {
        const decls = declsFor(railCss, '.app__body .ProductRail__item--active').filter((d) => d.prop === 'color');
        expect(tokenViolations([decls[decls.length - 1]])).toEqual([]);
    });

    test('the team-sidebar divider has no violations', () => {
        expect(tokenViolations([{prop: 'border-right', value: inMedia(TEAM_SIDEBAR_RAIL, TEAM_SIDEBAR_MEDIA)['border-right']}])).toEqual([]);
    });
});
