// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Container, Rule} from 'postcss';
import React from 'react';

import {Preferences} from 'mattermost-redux/constants';

import ActionBar from 'components/channel_members_rhs/action_bar';
import type {Props as ActionBarProps} from 'components/channel_members_rhs/action_bar';
import SearchBoxTypeSelector from 'components/new_search/search_box_type_selector';
import FollowButton from 'components/threading/common/follow_button';

import {compileScss, declsFor} from 'sass/restyle/sp_scss_test_utils';
import {renderWithContext, screen} from 'tests/react_testing_utils';
import Constants from 'utils/constants';

// 3b.8.4 edge cases (ADR-067): the "Following" button, the members RHS "Manage" button and the selected search-type
// tab carry --sp-link text; hover text, tints and the other buttons are unchanged. The cascade part reuses the
// resolver of src/sass/restyle/bare_routes_dark_edge.test.ts (Bootstrap 3, the app stylesheet, then button.scss,
// ranked by !important, specificity and source order), with :hover/:active/:focus turned into marker classes.

const channelsRoot = path.resolve(__dirname, '../../../../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const BUTTON_SCSS = path.join(__dirname, 'button.scss');

const LINK = 'var(--sp-link)';

// ---- bundle and resolver (from bare_routes_dark_edge.test.ts) -------------------------------------------

function nodeModule(...parts: string[]): string {
    const found = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', ...parts)).find((p) => fs.existsSync(p));
    if (!found) {
        throw new Error(`${parts.join('/')} not found in node_modules`);
    }
    return found;
}

function loadSass() {
    return require(nodeModule('sass', 'sass.node.js'));
}

function compileBundle(): string {
    const sass = loadSass();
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
        compileScss(BUTTON_SCSS),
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

// :hover/:active/:focus cannot be forced in jsdom: they become marker classes (same specificity, a class).
const markPseudo = (sel: string) => sel.replace(/(?<!:):(hover|active|focus)(?![-\w(])/g, '.pc-$1');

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
            out.push({selectors: rule.selectors.map((s) => markPseudo(s.replace(/\s+/g, ' ').trim())).map((text) => ({text, spec: specificity(text)})), media, decls});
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

// ---- colour maths ---------------------------------------------------------------------------------------

type RGB = [number, number, number];
type Mode = 'light' | 'dark';
type ThemeColors = {centerChannelBg: string; centerChannelColor: string; linkColor: string; buttonBg: string};

const tokensCss = compileScss(path.join(sassDir, 'base', '_sp_tokens.scss'));

function hexRgb(hex: string): RGB {
    let h = hex.replace('#', '');
    if (h.length === 3) {
        h = h.split('').map((c) => c + c).join('');
    }
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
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

function rootToken(token: string): string {
    const v = declsFor(tokensCss, ':root').find((d) => d.prop === token);
    if (!v) {
        throw new Error(`${token} missing from :root`);
    }
    return v.value;
}

function modeToken(token: string, mode: Mode): string | undefined {
    for (const s of [`html[data-sp-theme="${mode}"]`, `html[data-sp-theme=${mode}]`]) {
        const d = declsFor(tokensCss, s).find((x) => x.prop === token);
        if (d) {
            return d.value;
        }
    }
    return undefined;
}

const RGB_VARS: Record<string, keyof ThemeColors> = {
    '--button-bg-rgb': 'buttonBg',
    '--center-channel-color-rgb': 'centerChannelColor',
    '--sp-text-base-rgb': 'centerChannelColor',
};

// A colour value as {rgb, alpha} in one built-in theme. Throws on anything it cannot resolve, so an unexpected
// value fails loudly instead of passing.
function resolve(value: string, t: ThemeColors, mode: Mode): {rgb: RGB; alpha: number} {
    const v = value.trim().toLowerCase();
    if (v === 'var(--sp-panel-bg)' || v === 'var(--center-channel-bg)') {
        return {rgb: hexRgb(t.centerChannelBg), alpha: 1};
    }
    if (v === LINK) {
        const override = modeToken('--sp-link', mode);
        if (override) {
            return resolve(override, t, mode);
        }
        expect(rootToken('--sp-link')).toBe('var(--link-color)');
        return {rgb: hexRgb(t.linkColor), alpha: 1};
    }
    if (v === 'var(--link-color)') {
        return {rgb: hexRgb(t.linkColor), alpha: 1};
    }
    if ((/^#[0-9a-f]{6}$/).test(v)) {
        return {rgb: hexRgb(v), alpha: 1};
    }
    const text = (/^var\((--sp-text-[a-z]+)\)$/).exec(v);
    if (text) {
        return resolve(rootToken(text[1]), t, mode);
    }
    const rgbVar = (/^rgba?\(var\((--[a-z-]+-rgb)\)(?:,\s*([\d.]+))?\)$/).exec(v);
    if (rgbVar && RGB_VARS[rgbVar[1]]) {
        return {rgb: hexRgb(t[RGB_VARS[rgbVar[1]]]), alpha: rgbVar[2] === undefined ? 1 : Number(rgbVar[2])};
    }
    if (v === 'transparent') {
        return {rgb: [0, 0, 0], alpha: 0};
    }
    throw new Error(`cannot resolve colour "${value}"`);
}

const THEMES = (['sticky_pigeon_light', 'sticky_pigeon_dark'] as const).map((k) => {
    const t = (Preferences.THEMES as unknown as Record<string, ThemeColors>)[k];
    return [k, t, (luminance(hexRgb(t.centerChannelBg)) < 0.5 ? 'dark' : 'light') as Mode] as const;
});

// Text over its own (possibly translucent) tint, painted on --sp-panel-bg.
function ratioOnTint(fgValue: string, tintValue: string, t: ThemeColors, mode: Mode): number {
    const panel = resolve('var(--sp-panel-bg)', t, mode).rgb;
    const tint = resolve(tintValue, t, mode);
    const back = over(tint.rgb, tint.alpha, panel);
    const fg = resolve(fgValue, t, mode);
    return contrast(over(fg.rgb, fg.alpha, back), back);
}

// ---- 1. cascade, both themes ----------------------------------------------------------------------------

function renderedFollowClass(isFollowing: boolean): string {
    const {unmount} = renderWithContext(<FollowButton isFollowing={isFollowing}/>);
    const cls = screen.getByRole('button').className;
    unmount();
    return cls;
}

function mountFollow(extra: string, disabled = false): Element {
    document.body.className = 'app__body';
    document.body.innerHTML =
        '<div id="root"><div class="ThreadFooter">' +
            `<button class="Button Button___transparent FollowButton ${extra}"${disabled ? ' disabled' : ''} data-k="btn">` +
                '<span class="Button_label">Following</span></button></div></div>';
    return document.querySelector('[data-k="btn"]')!;
}

type State = {name: string; classes: string; disabled?: boolean; color: string; bg: string};

const STATES: State[] = [
    {name: '.is-active', classes: 'is-active', color: LINK, bg: 'rgba(var(--button-bg-rgb), 0.08)'},
    {name: ':active', classes: 'pc-active', color: LINK, bg: 'rgba(var(--button-bg-rgb), 0.08)'},
    {name: '.is-active:hover', classes: 'is-active pc-hover', color: LINK, bg: 'rgba(var(--button-bg-rgb), 0.16)'},
    {name: '.is-active:active', classes: 'is-active pc-active', color: LINK, bg: 'rgba(var(--button-bg-rgb), 0.16)'},
    {name: '.is-active:hover:active', classes: 'is-active pc-hover pc-active', color: LINK, bg: 'rgba(var(--button-bg-rgb), 0.24)'},
    {name: 'plain hover', classes: 'pc-hover', color: 'rgba(var(--center-channel-color-rgb), 0.75)', bg: 'rgba(var(--center-channel-color-rgb), 0.08)'},
    {name: 'rest', classes: '', color: 'rgba(var(--center-channel-color-rgb), 0.75)', bg: 'transparent'},
];

describe('3b.8.4 edge: threading Button cascade (Bootstrap + styles.scss + button.scss)', () => {
    afterEach(() => {
        document.body.className = '';
        document.body.innerHTML = '';
    });

    test('the real FollowButton gets is-active only when following', () => {
        const following = renderedFollowClass(true).split(/\s+/);
        expect(following).toEqual(expect.arrayContaining(['Button', 'Button___transparent', 'FollowButton', 'is-active']));
        expect(renderedFollowClass(false).split(/\s+/)).not.toContain('is-active');
    });

    test('FollowButton with isFollowing null/undefined is not active', () => {
        for (const v of [null, undefined]) {
            const {unmount} = renderWithContext(<FollowButton isFollowing={v}/>);
            expect(screen.getByRole('button')).not.toHaveClass('is-active');
            expect(screen.getByRole('button')).toHaveTextContent('Follow');
            unmount();
        }
    });

    test.each(STATES.map((s) => [s.name, s] as const))('%s: winning text and background', (_name, s) => {
        const won = applied(mountFollow(s.classes, s.disabled));
        expect(won.color.value).toBe(s.color);
        expect(won['background-color'].value).toBe(s.bg);
    });

    test('.is-active:hover keeps --sp-link: the active rule beats the hover grey on source order', () => {
        const won = applied(mountFollow('is-active pc-hover'));
        expect(won.color.value).toBe(LINK);
        expect(won.color.value).not.toBe('rgba(var(--center-channel-color-rgb), 0.75)');
    });

    test('.is-active:disabled falls back to the disabled text and no tint, never --sp-link', () => {
        for (const extra of ['is-active', 'is-active pc-hover', 'is-active pc-active']) {
            const won = applied(mountFollow(extra, true));
            expect(won.color.value).toBe('var(--sp-text-disabled)');
            expect(won.color.value).not.toBe(LINK);
            expect(won['background-color'].value).toBe('transparent');
        }
    });

    test('plain :disabled hover is the disabled text, not the hover grey', () => {
        const won = applied(mountFollow('pc-hover', true));
        expect(won.color.value).toBe('var(--sp-text-disabled)');
    });

    // The pressed-while-hovered tint (0.24) is a transient state from leveled-bg, unchanged by 3b.8.4; light is below 4.5:1.
    const PRESSED_LIGHT = (name: string, s: State) => name === 'sticky_pigeon_light' && s.name === '.is-active:hover:active';
    const contrastCases = THEMES.flatMap(([name, t, mode]) => STATES.filter((s) => !PRESSED_LIGHT(name, s)).map((s) => [name, s.name, s, t, mode] as const));
    test.each(contrastCases)('%s %s: text on the painted tint over --sp-panel-bg is at least 4.5:1', (_n, _s, s, t, mode) => {
        const won = applied(mountFollow(s.classes, s.disabled));
        expect(ratioOnTint(won.color.value, won['background-color'].value, t, mode)).toBeGreaterThanOrEqual(4.5);
    });

    test.todo('FINDING: sticky_pigeon_light .is-active:hover:active: --sp-link #205dc2 on rgba(button-bg, 0.24) over #ffffff is 4.28:1, below 4.5:1 (button.scss leveled-bg 0.24 tint; same before 3b.8.4 since light link == button-bg)');

    test.each(THEMES)('%s: --sp-link resolves to the theme link colour', (_n, t, mode) => {
        expect(resolve(LINK, t, mode).rgb).toEqual(hexRgb(t.linkColor));
    });

    test('dark theme: the link colour is not the button colour (the point of the change)', () => {
        const dark = THEMES.find(([n]) => n === 'sticky_pigeon_dark')![1];
        expect(dark.linkColor.toLowerCase()).not.toBe(dark.buttonBg.toLowerCase());
    });
});

// ---- 2. other declarations of button.scss are untouched -------------------------------------------------

const OLD_MIXIN = `@mixin leveled-color($hover, $active) {
    &:hover {
        &:not(:disabled) {
            color: rgba($hover, 0.75);
        }
    }

    &:active,
    &.is-active {
        &:not(:disabled) {
            color: rgba($active, 1);
        }
    }
}

`;

const OLD_INCLUDE = `        @include leveled-color(
            $hover: var(--center-channel-color-rgb),
            $active: var(--button-bg-rgb),
        );
`;

const NEW_BLOCK = `
        &:hover:not(:disabled) {
            color: rgba(var(--center-channel-color-rgb), 0.75);
        }

        &:active:not(:disabled),
        &.is-active:not(:disabled) {
            color: var(--sp-link); // ADR-067
        }
`;

function triples(css: string): string[] {
    const out: string[] = [];
    postcss.parse(css).walkRules((rule) => {
        const media = rule.parent && rule.parent.type === 'atrule' ? `@${(rule.parent as AtRule).params} ` : '';
        rule.each((d) => {
            if (d.type === 'decl') {
                for (const sel of rule.selectors) {
                    out.push(`${media}${sel.replace(/\s+/g, ' ').trim()} { ${d.prop}: ${d.value.replace(/\s+/g, ' ').trim()}${d.important ? ' !important' : ''} }`);
                }
            }
        });
    });
    return out;
}

describe('3b.8.4 edge: button.scss differs from the previous version only in the active text', () => {
    const current = fs.readFileSync(BUTTON_SCSS, 'utf8').replace(/\r\n/g, '\n');

    test('the new block is present verbatim and the mixin is gone', () => {
        expect(current).toContain(NEW_BLOCK);
        expect(current).not.toMatch(/leveled-color/);
        expect(current).toMatch(/@mixin leveled-bg\(/);
        expect(current).toMatch(/@include leveled-bg\(/);
    });

    test('compiled output: only the two active colour declarations change, to var(--sp-link)', () => {
        const previous = current.replace(NEW_BLOCK, OLD_INCLUDE).replace('.Button {', `${OLD_MIXIN}.Button {`);
        expect(previous).not.toBe(current);
        const sass = loadSass();
        const opts = {loadPaths: [sassDir, srcDir], quietDeps: true, logger: sass.Logger.silent};
        const oldT = triples(sass.compileString(previous, opts).css);
        const newT = triples(compileScss(BUTTON_SCSS));

        const removed = oldT.filter((x) => !newT.includes(x)).sort();
        const added = newT.filter((x) => !oldT.includes(x)).sort();
        expect(removed).toEqual([
            '.Button.Button___transparent.is-active:not(:disabled) { color: rgba(var(--button-bg-rgb), 1) }',
            '.Button.Button___transparent:active:not(:disabled) { color: rgba(var(--button-bg-rgb), 1) }',
        ]);
        expect(added).toEqual([
            '.Button.Button___transparent.is-active:not(:disabled) { color: var(--sp-link) }',
            '.Button.Button___transparent:active:not(:disabled) { color: var(--sp-link) }',
        ]);

        // Order of everything else (hover colour after the tints, large/icon, label, dot, separators) is unchanged.
        const strip = (l: string[]) => l.filter((x) => !(/color: (rgba\(var\(--button-bg-rgb\), 1\)|var\(--sp-link\))/).test(x));
        expect(strip(newT)).toEqual(strip(oldT));
    });

    test('the non-transparent selectors (base, large, icon, label, dot, separated) keep every declaration', () => {
        const newT = triples(compileScss(BUTTON_SCSS));
        expect(newT).toContain('.Button { color: rgba(var(--center-channel-color-rgb), 0.75) }');
        expect(newT).toContain('.Button:disabled { color: var(--sp-text-disabled) }');
        expect(newT).toContain('.Button.Button___large { font-size: 14px }');
        expect(newT).toContain('.Button .dot { background: rgba(var(--sidebar-text-active-border-rgb), 1) }');
        expect(newT.filter((x) => x.includes('--sp-link'))).toHaveLength(2);
    });
});

// ---- 3. styled-components consumers ---------------------------------------------------------------------

function declsOf(el: Element): Array<[string, string]> {
    const out: Array<[string, string]> = [];
    for (const sheet of Array.from(document.styleSheets)) {
        for (const rule of Array.from(sheet.cssRules) as CSSStyleRule[]) {
            let matches = false;
            try {
                matches = Boolean(rule.selectorText) && el.matches(rule.selectorText);
            } catch {
                matches = false;
            }
            if (matches) {
                for (let i = 0; i < rule.style.length; i++) {
                    out.push([rule.style[i], rule.style.getPropertyValue(rule.style[i]).trim()]);
                }
            }
        }
    }
    return out;
}

const colorOf = (el: Element) => declsOf(el).filter(([p]) => p === 'color').map(([, v]) => v);
const bgOf = (el: Element) => declsOf(el).filter(([p]) => p === 'background-color' || p === 'background').map(([, v]) => v);

// Declarations of every rule (any pseudo-state) whose selector targets this element's styled class plus `cls`.
function stateDecls(el: Element, cls: string, prop: string): string[] {
    const scClasses = Array.from(el.classList).filter((c) => c !== cls);
    const out: string[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
        for (const rule of Array.from(sheet.cssRules) as CSSStyleRule[]) {
            const sel = rule.selectorText || '';
            if (new RegExp(`\\.${cls}(?![-\\w])`).test(sel) && scClasses.some((c) => sel.includes(`.${c}`))) {
                const v = rule.style?.getPropertyValue(prop);
                if (v) {
                    out.push(v.trim());
                }
            }
        }
    }
    return out;
}

const searchState = {entities: {general: {config: {EnableFileAttachments: 'true', EnableFileSearch: 'true'}}}};

describe('3b.8.4 edge: search type selector', () => {
    const selector = (searchType: string) => <SearchBoxTypeSelector {...{searchType, setSearchType: jest.fn()}}/>;

    test('switching from Messages to Files moves --sp-link to the selected tab', () => {
        const {rerender} = renderWithContext(selector('messages'), searchState);
        expect(colorOf(screen.getByText('Messages'))).toContain(LINK);
        expect(colorOf(screen.getByText('Files'))).not.toContain(LINK);

        rerender(selector('files'));
        expect(colorOf(screen.getByText('Files'))).toContain(LINK);
        expect(colorOf(screen.getByText('Messages'))).not.toContain(LINK);
        expect(colorOf(screen.getByText('Messages')).map((v) => v.replace(/\s+/g, ''))).toContain('rgba(var(--center-channel-color-rgb),0.75)');
    });

    test('selected tab keeps the button-colour tint, unselected stays transparent', () => {
        renderWithContext(selector('files'), searchState);
        expect(bgOf(screen.getByText('Files'))).toContain('rgba(var(--button-bg-rgb),0.08)');
        expect(bgOf(screen.getByText('Messages'))).toContain('transparent');
        expect(colorOf(screen.getByText('Files'))).not.toContain('var(--button-bg)');
    });

    test('an unknown search type selects nothing: no tab is --sp-link', () => {
        renderWithContext(selector(''), searchState);
        expect(colorOf(screen.getByText('Messages'))).not.toContain(LINK);
        expect(colorOf(screen.getByText('Files'))).not.toContain(LINK);
    });

    test.each(THEMES)('%s: selected tab --sp-link on its tint over --sp-panel-bg is at least 4.5:1', (_n, t, mode) => {
        expect(ratioOnTint(LINK, 'rgba(var(--button-bg-rgb), 0.08)', t, mode)).toBeGreaterThanOrEqual(4.5);
    });
});

describe('3b.8.4 edge: members RHS action bar', () => {
    const base: ActionBarProps = {
        channelType: Constants.OPEN_CHANNEL,
        membersCount: 12,
        canManageMembers: true,
        editing: false,
        actions: {startEditing: jest.fn(), stopEditing: jest.fn(), inviteMembers: jest.fn()},
    };

    test('normal mode: Manage is --sp-link in every state, its hover/focus/active only retint', () => {
        renderWithContext(<ActionBar {...base}/>);
        const manage = screen.getByText('Manage').closest('button')!;
        expect(colorOf(manage)).toEqual([LINK]);
        expect(stateDecls(manage, 'manage-members', 'color')).toEqual([LINK]);
        expect(stateDecls(manage, 'manage-members', 'background')).toEqual(expect.arrayContaining([
            'rgba(var(--button-bg-rgb),0.08)',
            'rgba(var(--button-bg-rgb),0.12)',
            'rgba(var(--button-bg-rgb),0.16)',
        ]));
    });

    test('normal mode: Add keeps background-color var(--button-bg) and var(--button-color) text', () => {
        renderWithContext(<ActionBar {...base}/>);
        const add = screen.getByText('Add').closest('button')!;
        expect(declsOf(add)).toContainEqual(['background-color', 'var(--button-bg)']);
        expect(colorOf(add)).toEqual(['var(--button-color)']);
        expect(stateDecls(add, 'add-members', 'color').every((v) => v === 'var(--button-color)')).toBe(true);
    });

    test('edit mode: Manage is gone, Done keeps the button colours and nothing is --sp-link', () => {
        const {container} = renderWithContext(<ActionBar {...{...base, editing: true}}/>);
        expect(screen.queryByText('Manage')).not.toBeInTheDocument();
        const done = screen.getByText('Done').closest('button')!;
        expect(declsOf(done)).toContainEqual(['background-color', 'var(--button-bg)']);
        expect(colorOf(done)).toEqual(['var(--button-color)']);
        for (const b of Array.from(container.querySelectorAll('button'))) {
            expect(colorOf(b)).not.toContain(LINK);
        }
    });

    test.each([
        ['GM channel', {channelType: Constants.GM_CHANNEL}],
        ['one member (boundary 1)', {membersCount: 1}],
        ['cannot manage', {canManageMembers: false}],
    ] as const)('%s: no Manage button, so no --sp-link text', (_n, over2) => {
        const {container} = renderWithContext(<ActionBar {...{...base, ...over2}}/>);
        expect(screen.queryByText('Manage')).not.toBeInTheDocument();
        for (const b of Array.from(container.querySelectorAll('button'))) {
            expect(colorOf(b)).not.toContain(LINK);
        }
    });

    test('two members (boundary 2): Manage shows with --sp-link', () => {
        renderWithContext(<ActionBar {...{...base, membersCount: 2}}/>);
        expect(colorOf(screen.getByText('Manage').closest('button')!)).toEqual([LINK]);
    });

    const tints = ['rgba(var(--button-bg-rgb), 0.08)', 'rgba(var(--button-bg-rgb), 0.12)', 'rgba(var(--button-bg-rgb), 0.16)'];
    test.each(THEMES.flatMap(([n, t, mode]) => tints.map((tint) => [n, tint, t, mode] as const)))(
        '%s: Manage --sp-link on %s over --sp-panel-bg is at least 4.5:1', (_n, tint, t, mode) => {
            expect(ratioOnTint(LINK, tint, t, mode)).toBeGreaterThanOrEqual(4.5);
        },
    );
});

// ---- 4. no leftovers ------------------------------------------------------------------------------------

describe('3b.8.4 edge: no button-colour text left', () => {
    const TOUCHED = [
        BUTTON_SCSS,
        path.join(srcDir, 'components', 'new_search', 'search_box_type_selector.tsx'),
        path.join(srcDir, 'components', 'channel_members_rhs', 'action_bar.tsx'),
    ];

    test.each(TOUCHED.map((f) => [path.relative(srcDir, f), f]))('%s: no `color:` line uses var(--button-bg) or rgba(button-bg, 1)', (_rel, file) => {
        const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => (/(^|[^-\w])color\s*:/).test(l));
        expect(lines.length).toBeGreaterThan(0);
        for (const l of lines) {
            expect(l).not.toMatch(/var\(--button-bg\)/);
            expect(l).not.toMatch(/--button-bg-rgb\),\s*1\)/);
            expect(l).not.toMatch(/\$active/);
        }
    });

    test('action_bar keeps its L35 background-color: var(--button-bg)', () => {
        const src = fs.readFileSync(TOUCHED[2], 'utf8');
        expect(src).toMatch(/&\.add-members, &\.manage-members-done \{\s*background-color: var\(--button-bg\);\s*color: var\(--button-color\);/);
    });

    test('no file under src mentions the deleted mixin', () => {
        const needle = ['leveled', 'color'].join('-');
        const hits: string[] = [];
        const walk = (dir: string) => {
            for (const ent of fs.readdirSync(dir, {withFileTypes: true})) {
                const p = path.join(dir, ent.name);
                if (ent.isDirectory()) {
                    if (ent.name !== 'node_modules') {
                        walk(p);
                    }
                } else if ((/\.(s?css|tsx?|jsx?)$/).test(ent.name) && p !== __filename && fs.readFileSync(p, 'utf8').includes(needle)) {
                    hits.push(path.relative(srcDir, p));
                }
            }
        };
        walk(srcDir);
        expect(hits).toEqual([]);
    });
});
