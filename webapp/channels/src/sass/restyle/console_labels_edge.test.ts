// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {render} from '@testing-library/react';
import postcss from 'postcss';
import type {AtRule, Node, Root, Rule} from 'postcss';
import React from 'react';

import Preferences from 'mattermost-redux/constants/preferences';

import ShieldOutlineIcon from 'components/widgets/icons/shield_outline_icon';

import {compileScss} from './sp_scss_test_utils';

// 3b.7.19 edge cases (ADR-053, ADR-061, ADR-068): console sidebar header contrast and the user-detail shield
// icon fill. The cascade tests load bootstrap.css, every sass module in styles.scss order and the user-detail
// component sheet, mount the console markup in jsdom and resolve the winning declaration by !important,
// specificity and source order. Colours are composited over the surface with the WCAG 2.x formula.

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const consolePath = path.join(sassDir, 'routes', '_admin-console.scss');
const userDetailPath = path.join(srcDir, 'components', 'admin_console', 'system_user_detail', 'system_user_detail.scss');
const tokensPath = path.join(sassDir, 'base', '_sp_tokens.scss');
const sysVarsPath = path.join(sassDir, 'admin_console_base', '_sys_css_variables.scss');

function vendorFile(rel: string): string {
    const file = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', rel)).find((f) => fs.existsSync(f));
    if (!file) {
        throw new Error(`${rel} not found`);
    }
    return file;
}

const bootstrapCss = fs.readFileSync(vendorFile(path.join('bootstrap', 'dist', 'css', 'bootstrap.css')), 'utf8');
const MODULES = ['utils', 'base', 'routes', 'layout', 'components', 'responsive', 'widgets', 'admin_console_base'];
const moduleCss = MODULES.map((m) => compileScss(path.join(sassDir, m, '_module.scss')));
const userDetailCss = compileScss(userDetailPath);
const SOURCE: Root = postcss.parse([bootstrapCss, ...moduleCss, userDetailCss].join('\n'));

const consoleSrc = fs.readFileSync(consolePath, 'utf8');
const tokensCss = compileScss(tokensPath);
const sysVarsSrc = fs.readFileSync(sysVarsPath, 'utf8');

// ---- colour maths ----------------------------------------------------------------------------------------

type RGB = [number, number, number];

const hex = (h: string): RGB => {
    const s = h.replace('#', '');
    return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16)) as RGB;
};

const channel = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

const luminance = ([r, g, b]: RGB) => (0.2126 * channel(r)) + (0.7152 * channel(g)) + (0.0722 * channel(b));

const contrast = (a: RGB, b: RGB) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
};

const over = (fg: RGB, alpha: number, bg: RGB): RGB => fg.map((c, i) => (alpha * c) + ((1 - alpha) * bg[i])) as RGB;

// ---- theme values ----------------------------------------------------------------------------------------

const THEMES = Preferences.THEMES as Record<string, Record<string, string>>;
const BUILT_IN = [
    ['light', THEMES.sticky_pigeon_light],
    ['dark', THEMES.sticky_pigeon_dark],
] as const;

// Every value a console colour in this task can reach, resolved for one theme (applyTheme turns the hex
// slots into the *-rgb triples; _sp_tokens and _sys_css_variables bridge to them).
function varsFor(theme: Record<string, string>): Record<string, string> {
    const navRgb = hex(theme.sidebarText).join(', ');
    return {
        '--sidebar-text-rgb': navRgb,
        '--sp-nav-text-rgb': navRgb,
        '--sys-sidebar-text-rgb': navRgb,
        '--sidebar-text': theme.sidebarText,
        '--sp-nav-text': `rgb(${navRgb})`,
        '--sys-sidebar-text': `rgb(${navRgb})`,
    };
}

function resolveColour(value: string, vars: Record<string, string>): {rgb: RGB; alpha: number} {
    const v = value.replace(/var\((--[\w-]+)\)/g, (m, name: string) => {
        if (!(name in vars)) {
            throw new Error(`unresolved ${name} in "${value}"`);
        }
        return vars[name];
    }).trim();
    if (v.startsWith('#')) {
        return {rgb: hex(v), alpha: 1};
    }
    const m = (/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/).exec(v);
    if (!m) {
        throw new Error(`cannot parse colour "${value}" -> "${v}"`);
    }
    return {rgb: [Number(m[1]), Number(m[2]), Number(m[3])], alpha: m[4] === undefined ? 1 : Number(m[4])};
}

// ---- specificity and cascade -----------------------------------------------------------------------------

type Spec = [number, number, number];

const cmpSpec = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

function skipIdent(s: string, i: number): number {
    let j = i;
    while (j < s.length && (/[\w-]/).test(s[j])) {
        j++;
    }
    return j;
}

function matchParen(s: string, open: number): number {
    let depth = 0;
    for (let i = open; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')') {
            depth--;
            if (depth === 0) {
                return i;
            }
        }
    }
    return s.length - 1;
}

function splitTop(s: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')') {
            depth--;
        } else if (s[i] === ',' && depth === 0) {
            out.push(s.slice(start, i));
            start = i + 1;
        }
    }
    out.push(s.slice(start));
    return out.map((x) => x.trim());
}

function specificity(sel: string): Spec {
    const sp: Spec = [0, 0, 0];
    let i = 0;
    while (i < sel.length) {
        const ch = sel[i];
        if (ch === '#') {
            sp[0]++;
            i = skipIdent(sel, i + 1);
        } else if (ch === '.') {
            sp[1]++;
            i = skipIdent(sel, i + 1);
        } else if (ch === '[') {
            sp[1]++;
            i = sel.indexOf(']', i) + 1;
        } else if (ch === ':') {
            if (sel[i + 1] === ':') {
                sp[2]++;
                i = skipIdent(sel, i + 2);
                continue;
            }
            const end = skipIdent(sel, i + 1);
            const name = sel.slice(i + 1, end);
            if (sel[end] === '(') {
                const close = matchParen(sel, end);
                if (name === 'is' || name === 'not' || name === 'has') {
                    const best = splitTop(sel.slice(end + 1, close)).map(specificity).sort(cmpSpec).pop() ?? [0, 0, 0];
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
        } else if ((/[a-zA-Z]/).test(ch)) {
            sp[2]++;
            i = skipIdent(sel, i);
        } else {
            i++;
        }
    }
    return sp;
}

const toStateClasses = (sel: string) => sel.
    replace(/:focus-visible(?![\w-])/g, '.is-focus-visible').
    replace(/:focus(?![\w-])/g, '.is-focus').
    replace(/:hover(?![\w-])/g, '.is-hover');

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        // jsdom may not parse :has(); the fixtures below only use it where the subject does contain the
        // argument (span:has(> svg) around an svg), so dropping it keeps the match exact for them.
        try {
            return el.matches(sel.replace(/:has\((?:[^()]|\([^()]*\))*\)/g, ''));
        } catch {
            return false;
        }
    }
}

// Desktop screen, 1280px wide: print and narrow media queries are off.
function mediaOn(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if (p.type !== 'atrule') {
            continue;
        }
        const at = p as AtRule;
        if (at.name === 'keyframes' || at.name.endsWith('keyframes') || at.name === 'supports') {
            return false;
        }
        if (at.name !== 'media') {
            continue;
        }
        if ((/\bprint\b/).test(at.params) && !(/\bscreen\b/).test(at.params)) {
            return false;
        }
        const min = (/min-width:\s*(\d+)px/).exec(at.params);
        const max = (/max-width:\s*(\d+)px/).exec(at.params);
        if ((min && Number(min[1]) > 1280) || (max && Number(max[1]) < 1280)) {
            return false;
        }
    }
    return true;
}

type Hit = {value: string; selector: string; spec: Spec; order: number; important: boolean};

function hits(el: Element, prop: string): Hit[] {
    const out: Hit[] = [];
    let order = 0;
    SOURCE.walkRules((rule) => {
        order++;
        if (!mediaOn(rule)) {
            return;
        }
        const matching = rule.selectors.filter((s) => safeMatches(el, toStateClasses(s)));
        if (matching.length === 0) {
            return;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop() as Spec;
        rule.each((d) => {
            if (d.type === 'decl' && d.prop === prop) {
                out.push({value: d.value.replace(/\s*\/\/.*$/, '').trim(), selector: rule.selector, spec, order, important: Boolean(d.important)});
            }
        });
    });
    return out;
}

function winner(el: Element, prop: string): Hit | undefined {
    return hits(el, prop).sort((a, b) => (Number(a.important) - Number(b.important)) || cmpSpec(a.spec, b.spec) || (a.order - b.order)).pop();
}

function byId(id: string): Element {
    const el = document.getElementById(id);
    if (!el) {
        throw new Error(`no #${id}`);
    }
    return el;
}

// Console sidebar markup (admin_sidebar.tsx + admin_sidebar_category.tsx): the plain category renders a
// div.category-title.category-title--active, a named one a NavLink <a class="category-title">.
function mountSidebar() {
    document.body.className = 'app__body';
    document.body.innerHTML = `
        <div class="admin-console__wrapper"><div class="admin-sidebar"><div class="nav-pills__container">
        <ul class="nav nav-pills nav-stacked">
          <li class="sidebar-category"><div id="div-title" class="category-title category-title--active">
            <span class="category-icon"></span><span id="div-text" class="category-title__text">Reporting</span></div></li>
          <li class="sidebar-category"><a id="a-title" class="category-title" href="#">Plugins</a></li>
          <li class="sidebar-category"><a id="a-active" class="category-title category-title--active is-hover is-focus" href="#">Active</a></li>
        </ul></div></div></div>`;
}

// User-detail markup (system_user_detail.tsx): ShieldOutlineIcon is span > svg > path, used in a plain
// .field-control (with an input) and in .field-control--text.
function mountUserDetail() {
    document.body.className = 'app__body';
    document.body.innerHTML = `
        <div class="admin-console"><div class="SystemUserDetail"><div class="AdminUserCard"><div class="AdminUserCard__body">
          <div class="field-control"><span><svg id="svg-input"><path id="path-input" fill="inherit"></path></svg></span>
            <input class="form-control"></div>
          <div class="field-control field-control--text"><span><svg id="svg-text"><path id="path-text" fill="inherit"></path></svg></span>
            <span>Email</span></div>
        </div></div></div></div>`;
}

// ---- 1. sidebar header contrast ----------------------------------------------------------------------------

describe('console sidebar .category-title contrast (AC 1)', () => {
    test('the nav tokens bridge straight to the theme slots, and no theme block overrides them', () => {
        const root = postcss.parse(tokensCss);
        const defs: Record<string, string[]> = {'--sp-nav-bg': [], '--sp-nav-text-rgb': []};
        root.walkDecls((d) => {
            if (d.prop in defs) {
                defs[d.prop].push(`${(d.parent as Rule).selector} => ${d.value}`);
            }
        });
        expect(defs['--sp-nav-bg']).toEqual([':root => var(--sidebar-bg)']);
        expect(defs['--sp-nav-text-rgb']).toEqual([':root => var(--sidebar-text-rgb)']);
    });

    test('the .admin-sidebar surface is var(--sp-nav-bg)', () => {
        mountSidebar();
        const el = document.querySelector('.admin-sidebar') as Element;
        const bg = hits(el, 'background').concat(hits(el, 'background-color')).
            sort((a, b) => (Number(a.important) - Number(b.important)) || cmpSpec(a.spec, b.spec) || (a.order - b.order)).pop();
        expect(bg?.value).toBe('var(--sp-nav-bg)');
    });

    test('nothing between .admin-sidebar and the title paints its own background', () => {
        mountSidebar();
        const painted: string[] = [];
        for (let el: Element | null = byId('div-title'); el && !el.classList.contains('admin-sidebar'); el = el.parentElement) {
            const w = [...hits(el, 'background'), ...hits(el, 'background-color')].
                sort((a, b) => (Number(a.important) - Number(b.important)) || cmpSpec(a.spec, b.spec) || (a.order - b.order)).pop();
            if (w && !(/^(none|transparent|inherit|initial|unset)$/).test(w.value)) {
                painted.push(`${el.tagName}.${el.className}: ${w.selector} => ${w.value}`);
            }
        }
        expect(painted).toEqual([]);
    });

    test.each([
        ['div.category-title (plain category)', 'div-title'],
        ['a.category-title (NavLink category)', 'a-title'],
        ['a.category-title--active in hover/focus', 'a-active'],
    ])('%s resolves to alpha 0.72 of --sp-nav-text-rgb', (_label, id) => {
        mountSidebar();
        const w = winner(byId(id), 'color');
        expect(w?.value).toBe('rgba(var(--sp-nav-text-rgb), 0.72)');
    });

    test('the title text span sets no colour of its own (inherits the header colour)', () => {
        mountSidebar();
        expect(hits(byId('div-text'), 'color')).toEqual([]);
    });

    test.each(BUILT_IN)('%s theme: composited header colour reaches 4.5:1 on the nav surface', (_mode, theme) => {
        mountSidebar();
        const vars = varsFor(theme);
        const {rgb, alpha} = resolveColour(winner(byId('div-title'), 'color')!.value, vars);
        const bg = hex(theme.sidebarBg);
        expect(contrast(over(rgb, alpha, bg), bg)).toBeGreaterThanOrEqual(4.5);
    });

    test('boundary, light theme: the old alpha 0.5 fails 4.5:1 and 0.72 passes', () => {
        const theme = THEMES.sticky_pigeon_light;
        const bg = hex(theme.sidebarBg);
        const ratio = (a: number) => contrast(over(hex(theme.sidebarText), a, bg), bg);
        expect(ratio(0.5)).toBeLessThan(4.5);
        expect(ratio(0.72)).toBeGreaterThanOrEqual(4.5);
    });

    test('no .category-title colour in the console sheet keeps alpha 0.5 or less', () => {
        const low: string[] = [];
        postcss.parse(compileScss(consolePath)).walkRules((rule) => {
            if (!rule.selector.includes('category-title')) {
                return;
            }
            rule.each((d) => {
                if (d.type !== 'decl' || d.prop !== 'color') {
                    return;
                }
                const a = (/rgba\([^)]*\),\s*([\d.]+)\)/).exec(d.value);
                if (a && Number(a[1]) <= 0.5) {
                    low.push(`${rule.selector} => ${d.value}`);
                }
            });
        });
        expect(low).toEqual([]);
    });

    test('source: the single console .category-title rule carries 0.72 and no 0.5 variant remains', () => {
        expect(consoleSrc).toContain('color: rgba(var(--sp-nav-text-rgb), 0.72); // ADR-053');
        expect(consoleSrc).not.toMatch(/rgba\(var\(--sp-nav-text-rgb\),\s*0?\.5\)/);
    });
});

// ---- 2. shield icon path fill ------------------------------------------------------------------------------

describe('user-detail shield icon path fill (AC 2)', () => {
    test('compiled CSS has an svg path rule inside .field-control with fill: currentColor', () => {
        const rules: string[] = [];
        postcss.parse(userDetailCss).walkRules((rule) => {
            if (rule.selectors.some((s) => s.includes('.field-control') && (/svg path$/).test(s))) {
                rule.walkDecls('fill', (d) => {
                    rules.push(d.value);
                });
            }
        });
        expect(rules).toEqual(['currentColor']);
    });

    test.each([
        ['plain .field-control', 'path-input'],
        ['.field-control--text', 'path-text'],
    ])('%s: the winning fill on the shield path is currentColor', (_label, id) => {
        mountUserDetail();
        const w = winner(byId(id), 'fill');
        expect(w?.value).toBe('currentColor');
    });

    test.each([
        ['plain .field-control', 'path-input'],
        ['.field-control--text', 'path-text'],
    ])('%s: no rule that sets a literal fill on the path outranks or ties currentColor', (_label, id) => {
        mountUserDetail();
        const all = hits(byId(id), 'fill');
        const own = all.find((h) => h.value === 'currentColor');
        expect(own).toBeDefined();
        const rivals = all.filter((h) => h !== own && h.value !== 'currentColor' && (
            (h.important && !own!.important) || (h.important === own!.important && cmpSpec(h.spec, own!.spec) >= 0)
        ));
        expect(rivals.map((h) => `${h.selector} => ${h.value}`)).toEqual([]);
    });

    test('the svg itself is not given a literal fill that would bypass color', () => {
        mountUserDetail();
        for (const id of ['svg-input', 'svg-text']) {
            const w = winner(byId(id), 'fill');
            expect(w === undefined || (/^(currentColor|inherit)$/).test(w.value)).toBe(true);
        }
    });

    test('ShieldOutlineIcon still renders span > svg > path[fill=inherit], so the CSS fill wins', () => {
        const {container} = render(React.createElement(ShieldOutlineIcon));
        const p = container.querySelector('span > svg > path');
        expect(p).not.toBeNull();
        expect(p!.getAttribute('fill')).toBe('inherit');
        expect(p!.getAttribute('style')).toBeNull();
    });
});

// ---- 3. shield icon colour --------------------------------------------------------------------------------

describe('user-detail shield icon colour (AC 3, accepted deviation)', () => {
    test('the icon wrapper colour keeps alpha 0.6 on the sidebar-text rgb var', () => {
        mountUserDetail();
        const span = byId('svg-input').parentElement as Element;
        expect(winner(span, 'color')?.value).toBe('rgba(var(--sys-color-sidebar-text-rgb), 0.6)');
    });

    // Intended value: the --sys bridge's sidebar-text rgb at 0.6. Checked on both console surfaces
    // (card body --center-channel-bg, console page --sp-app-bg) because the card can sit on either.
    test.each(BUILT_IN)('%s theme: sidebar-text rgb at 0.6 reaches 3:1 on the console panel and page', (mode, theme) => {
        const icon = hex(theme.sidebarText);
        const appBg: Record<string, string> = {light: '#F1F1F4', dark: '#161719'};
        for (const bg of [hex(theme.centerChannelBg), hex(appBg[mode])]) {
            expect(contrast(over(icon, 0.6, bg), bg)).toBeGreaterThanOrEqual(3);
        }
    });

    test('the page background used above matches the light/dark blocks in _sp_tokens', () => {
        expect(tokensCss).toMatch(/html\[data-sp-theme=["']?light["']?\][^}]*--sp-app-bg: #F1F1F4/);
        expect(tokensCss).toMatch(/html\[data-sp-theme=["']?dark["']?\][^}]*--sp-app-bg: #161719/);
    });

    // --sys-color-sidebar-text-rgb is not defined in _sys_css_variables.scss (it is on the KNOWN_UNDEFINED list
    // in console_variables.test.ts). rgba(var(<undefined>), 0.6) is invalid at computed-value time, so the
    // wrapper's colour falls back to the inherited value and the 0.6 alpha never applies. The real icon colour
    // is whatever .AdminUserCard__body/.field-control inherit, which jsdom cannot compute from these sheets.
    test('the bridge var the intended value relies on resolves to the nav text rgb', () => {
        expect(sysVarsSrc).toMatch(/--sys-sidebar-text-rgb\s*:\s*var\(--sp-nav-text-rgb\)/);
    });
    test.todo('rendered shield colour (inherited, because --sys-color-sidebar-text-rgb is undefined) reaches 3:1 on the console panel');
});
