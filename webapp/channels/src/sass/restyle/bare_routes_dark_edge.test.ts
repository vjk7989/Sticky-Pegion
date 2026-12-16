// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Container, Rule} from 'postcss';

import {Preferences} from 'mattermost-redux/constants';

import {compileScss, declsFor} from './sp_scss_test_utils';

// 3b.7.4 edge cases: bare routes (no body.app__body) follow light and dark. The bare `body` background is
// --sp-app-bg, the footer and signup surfaces are --sp-panel-bg, the copyright is --sp-text-secondary, and logged-in
// pages are unchanged. Like shell_cards.test.ts, this resolves the APPLIED value on a realistic DOM: Bootstrap 3 (first,
// as webpack loads it), the whole app stylesheet (sass/styles.scss), product_rail.scss and the component sheets the
// bare pages load, matched with jsdom and ranked by !important, specificity and source order at a window width.
// Nothing here reads git: CI uses a shallow clone.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const compDir = path.join(srcDir, 'components');

const FILES = {
    structure: path.join(sassDir, 'base', '_structure.scss'),
    footer: path.join(sassDir, 'layout', '_footer.scss'),
    signup: path.join(sassDir, 'routes', '_signup.scss'),
};

const PANEL = 'var(--sp-panel-bg)';
const APP_BG = 'var(--sp-app-bg)';
const SECONDARY = 'var(--sp-text-secondary)';

// ---- bundle ----------------------------------------------------------------------------------------------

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
        compileScss(path.join(compDir, 'product_rail', 'product_rail.scss')),
        compileScss(path.join(compDir, 'widgets', 'inputs', 'input', 'input.scss')),
        compileScss(path.join(compDir, 'header_footer_route', 'header_footer_route.scss')),
        compileScss(path.join(compDir, 'signup', 'signup.scss')),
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
            out.push({selectors: rule.selectors.map((s) => s.replace(/\s+/g, ' ').trim()).map((text) => ({text, spec: specificity(text)})), media, decls});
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

const bg = (el: Element, width = 1440) => applied(el, width)['background-color'];

// The nearest ancestor-or-self whose winning background is not transparent.
function paintedBg(el: Element): Winner {
    for (let n: Element | null = el; n; n = n.parentElement) {
        const w = bg(n);
        if (w && !['transparent', 'none', 'inherit'].includes(w.value.toLowerCase())) {
            return w;
        }
    }
    throw new Error('no painted background up to <html>');
}

// The inherited `color`: the nearest ancestor-or-self with a winning, non-inherit value.
function textColor(el: Element): Winner {
    for (let n: Element | null = el; n; n = n.parentElement) {
        const c = applied(n).color;
        if (c && !['inherit', 'unset'].includes(c.value.toLowerCase())) {
            return c;
        }
    }
    throw new Error('no color rule up to <html>');
}

// ---- pages ----------------------------------------------------------------------------------------------

function mount(bodyClass: string, html: string) {
    document.body.className = bodyClass;
    document.body.innerHTML = html;
}

const el = (k: string) => {
    const found = document.querySelector(`[data-k="${k}"]`);
    if (!found) {
        throw new Error(`${k} not mounted`);
    }
    return found;
};

// header_footer_template (HFTRoute): body.sticky, #root.container-fluid. /reset_password renders
// PasswordResetSendLink in it; /reset_password_complete, /claim, /select_team, /create_team, /oauth/authorize too.
function mountResetPage({error = false}: {error?: boolean} = {}) {
    mount('sticky',
        '<div id="root" class="container-fluid" data-k="root">' +
            '<div class="inner-wrap" data-k="inner-wrap">' +
                '<div class="row content" data-k="row-content"><div><div class="col-sm-12">' +
                    '<div class="signup-team__container" data-k="container">' +
                        '<h1 data-k="title">Password Reset</h1>' +
                        '<form><p data-k="description">To reset your password</p>' +
                            `<div class="form-group${error ? ' has-error' : ''}"><div class="Input_container">` +
                                '<fieldset class="Input_fieldset"><legend class="Input_legend Input_legend___focus" data-k="legend">Email</legend>' +
                                    '<div class="Input_wrapper" data-k="input-wrapper"><input class="Input form-control" data-k="input"></div>' +
                                '</fieldset>' +
                            '</div></div>' +
                            (error ? '<div class="form-group has-error"><label class="control-label" data-k="error-label">Please enter a valid email address.</label></div>' : '') +
                        '</form>' +
                    '</div>' +
                '</div></div></div>' +
                '<div class="row footer"><div id="footer_section" class="footer-pane col-xs-12" data-k="footer">' +
                    '<div class="col-xs-12"><span id="company_name" class="pull-right footer-site-name">Sticky Pigeon</span></div>' +
                    '<div class="col-xs-12"><span id="copyright" class="pull-right footer-link copyright" data-k="copyright">© 2026 Sticky Pigeon</span></div>' +
                '</div></div>' +
            '</div>' +
        '</div>');
}

type Page = {name: string; mount: () => void; leaf: string; fullPage: string[]};

const BARE_PAGES: Page[] = [
    {
        name: 'reset_password (header_footer_template)',
        mount: () => mountResetPage(),
        leaf: 'description',
        fullPage: ['body', 'root', 'inner-wrap', 'row-content'],
    },
    {
        name: 'oauth/authorize (header_footer_template + .prompt)',
        mount: () => mount('sticky',
            '<div id="root" class="container-fluid" data-k="root"><div class="inner-wrap" data-k="inner-wrap"><div class="row content" data-k="row-content">' +
                '<div class="container-fluid" data-k="authorize-fluid"><div class="prompt" data-k="prompt"><div class="prompt__heading" data-k="leaf">Authorize</div></div></div>' +
            '</div></div></div>'),
        leaf: 'leaf',
        fullPage: ['body', 'root', 'inner-wrap', 'row-content', 'authorize-fluid'],
    },
    {
        name: 'error page (body.sticky.error)',
        mount: () => mount('sticky error',
            '<div id="root" class="container-fluid" data-k="root"><div class="container-fluid" data-k="error-fluid">' +
                '<div class="error__container" data-k="leaf"><h2>Error</h2></div></div></div>'),
        leaf: 'leaf',
        fullPage: ['body', 'root', 'error-fluid'],
    },
    {
        name: 'terms_of_service (bare body)',
        mount: () => mount('',
            '<div id="root" data-k="root"><div class="signup-page-container" data-k="page">' +
                '<div class="signup-header" data-k="header"></div>' +
                '<div class="signup-team__container terms-of-service__container" data-k="tos-container">' +
                    '<div class="terms-of-service__markdown terms-of-service__height--fill" data-k="tos-markdown"><div class="medium-center" data-k="leaf">Terms</div></div>' +
                '</div></div></div>'),
        leaf: 'leaf',
        fullPage: ['body', 'root', 'page', 'tos-container', 'tos-markdown'],
    },
    {
        name: 'signup_user_complete (header_footer_route)',
        mount: () => mount('',
            '<div id="root" data-k="root"><div class="header-footer-route" data-k="hfr"><div class="header-footer-route-container" data-k="hfr-container">' +
                '<div class="signup-body" data-k="signup-body"><div class="signup-body-content" data-k="leaf">Sign up</div></div>' +
            '</div></div></div>'),
        leaf: 'leaf',
        fullPage: ['body', 'root', 'hfr', 'hfr-container', 'signup-body'],
    },
    {
        name: 'mfa (body.sticky, inner-wrap)',
        mount: () => mount('sticky',
            '<div id="root" class="container-fluid" data-k="root"><div class="inner-wrap" data-k="inner-wrap"><div class="row content" data-k="row-content">' +
                '<div data-k="leaf">MFA</div></div></div></div>'),
        leaf: 'leaf',
        fullPage: ['body', 'root', 'inner-wrap', 'row-content'],
    },
];

afterEach(() => {
    document.body.innerHTML = '';
    document.body.className = '';
});

// ---- colour maths ----------------------------------------------------------------------------------------

type RGB = [number, number, number];
type Mode = 'light' | 'dark';
type ThemeColors = {centerChannelBg: string; centerChannelColor: string; sidebarHeaderBg: string};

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

function appBg(mode: Mode): string {
    for (const s of [`html[data-sp-theme="${mode}"]`, `html[data-sp-theme=${mode}]`]) {
        const d = declsFor(tokensCss, s).find((x) => x.prop === '--sp-app-bg');
        if (d) {
            return d.value;
        }
    }
    throw new Error(`--sp-app-bg missing for ${mode}`);
}

// A colour value as {rgb, alpha} in one built-in theme. Throws on anything it cannot resolve, so an unexpected
// value fails loudly instead of passing.
function resolve(value: string, t: ThemeColors, mode: Mode): {rgb: RGB; alpha: number} {
    const v = value.trim().toLowerCase();
    if (v === PANEL || v === 'var(--center-channel-bg)') {
        return {rgb: hexRgb(t.centerChannelBg), alpha: 1};
    }
    if (v === APP_BG) {
        return {rgb: hexRgb(appBg(mode)), alpha: 1};
    }
    const modeToken = (/^var\((--sp-[a-z-]+)\)$/).exec(v);
    if (modeToken) {
        for (const s of [`html[data-sp-theme="${mode}"]`, `html[data-sp-theme=${mode}]`]) {
            const d = declsFor(tokensCss, s).find((x) => x.prop === modeToken[1]);
            if (d && (/^#[0-9a-f]{6}$/i).test(d.value)) {
                return {rgb: hexRgb(d.value), alpha: 1};
            }
        }
    }
    if (v === 'var(--sidebar-header-bg)') {
        return {rgb: hexRgb(t.sidebarHeaderBg), alpha: 1};
    }
    const token = (/^var\((--sp-text-[a-z]+)\)$/).exec(v);
    if (token) {
        const def = rootToken(token[1]);
        const a = (/^rgba\(var\(--sp-text-base-rgb\),\s*([\d.]+)\)$/).exec(def);
        if (a || (/^rgb\(var\(--sp-text-base-rgb\)\)$/).test(def)) {
            return {rgb: hexRgb(t.centerChannelColor), alpha: a ? Number(a[1]) : 1};
        }
        throw new Error(`${token[1]} is not a text-base colour: ${def}`);
    }
    if ((/^#[0-9a-f]{3}([0-9a-f]{3})?$/).test(v)) {
        return {rgb: hexRgb(v), alpha: 1};
    }
    if (v === 'white') {
        return {rgb: [255, 255, 255], alpha: 1};
    }
    if (v === 'transparent') {
        return {rgb: [0, 0, 0], alpha: 0};
    }
    const fn = (/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)$/).exec(v);
    if (fn) {
        return {rgb: [Number(fn[1]), Number(fn[2]), Number(fn[3])], alpha: fn[4] === undefined ? 1 : Number(fn[4])};
    }
    throw new Error(`cannot resolve colour "${value}"`);
}

const BUILT_IN = Object.entries(Preferences.THEMES).filter(([k]) => k.startsWith('sticky_pigeon')) as Array<[string, ThemeColors]>;
const modeOf = (t: ThemeColors): Mode => (luminance(hexRgb(t.centerChannelBg)) < 0.5 ? 'dark' : 'light');

function ratio(fgValue: string, bgValue: string, t: ThemeColors): number {
    const mode = modeOf(t);
    const back = resolve(bgValue, t, mode);
    if (back.alpha !== 1) {
        throw new Error(`background ${bgValue} is not opaque`);
    }
    const fg = resolve(fgValue, t, mode);
    return contrast(over(fg.rgb, fg.alpha, back.rgb), back.rgb);
}

// =========================================================================================================

describe('3b.7.4 edge: winning body background, bare route vs app', () => {
    test.each([1440, 769, 768, 400])('bare route, plain <body> with no class at %ipx: --sp-app-bg from the bare `body` rule', (width) => {
        mount('', '<div id="root"></div>');

        const won = bg(document.body, width);
        expect(won.value).toBe(APP_BG);
        expect(won.selector).toBe('body');
    });

    test('Bootstrap\'s body { background-color: #fff } is in the bundle and loses to _structure.scss by source order', () => {
        const bootstrapBody = bundle.find((e) => e.selectors.some((s) => s.text === 'body') && e.decls.some((d) => d.prop === 'background-color' && d.value === '#fff'));
        expect(bootstrapBody).toBeDefined();

        mount('', '<div id="root"></div>');
        expect(bg(document.body).value).toBe(APP_BG);
    });

    test('reset_password: header_footer_template sets body.sticky; the body background is still --sp-app-bg', () => {
        mountResetPage();

        expect(document.body.className).toBe('sticky');
        const won = bg(document.body);
        expect(won.value).toBe(APP_BG);
        expect(['body', '.sticky']).toContain(won.selector);
    });

    test('reset_password: nothing between <body> and the form paints an opaque background over --sp-app-bg', () => {
        mountResetPage();

        const painters = ['root', 'inner-wrap', 'row-content', 'container'].flatMap((k) => {
            const w = bg(el(k));
            return w && w.value !== 'transparent' ? [`${k}: ${w.value} <- ${w.selector}`] : [];
        });
        expect(painters).toEqual([]);
    });

    test('logged-in body.app__body: --sidebar-header-bg wins from `body.app__body`, unchanged by the bare rule', () => {
        mount('app__body', '<div id="root" class="channel-view"></div>');

        const won = bg(document.body);
        expect(won.value).toBe('var(--sidebar-header-bg)');
        expect(won.selector).toBe('body.app__body');

        // The bare `body` rule is strictly less specific, so whatever value it carries cannot reach this body.
        expect(cmpSpec(won.spec, specificity('body'))).toBeGreaterThan(0);
    });

    test('logged-in body.app__body.sticky (LoggedInHFTRoute under the app theme): `body.app__body` still beats `.sticky`', () => {
        mount('app__body sticky', '<div id="root" class="container-fluid"></div>');

        expect(bg(document.body).selector).toBe('body.app__body');
        expect(bg(document.body).value).toBe('var(--sidebar-header-bg)');
    });

    test('logged-in with the product rail: #root paints the --sp-app-bg backdrop over body', () => {
        mount('app__body', '<div id="root" class="channel-view"><header id="global-header"></header><div class="ProductRail"></div><div class="main-wrapper"></div></div>');

        const root = bg(document.getElementById('root')!);
        expect(root.value).toBe(APP_BG);
        expect(root.selector).toContain(':has(> .ProductRail)');
        expect(bg(document.body).value).toBe('var(--sidebar-header-bg)');
    });

    test.each([1440, 768])('System Console at %ipx: body keeps --sidebar-header-bg and #root gets no backdrop', (width) => {
        mount('app__body', '<div id="root" class="channel-view console__root"><header id="global-header"></header><div class="ProductRail"></div>' +
            '<div class="main-wrapper"><div class="admin-sidebar"></div><div class="admin-console__wrapper"><div class="admin-console"></div></div></div></div>');

        expect(bg(document.body, width).value).toBe('var(--sidebar-header-bg)');
        expect(bg(document.body, width).selector).toBe('body.app__body');
        expect(bg(document.getElementById('root')!, width)?.value).not.toBe(APP_BG);
    });

    test('error page: body.error keeps its own --sp-panel-bg over the bare body and .sticky', () => {
        mount('sticky error', '<div id="root" class="container-fluid"></div>');

        expect(bg(document.body).value).toBe(PANEL);
    });
});

describe('3b.7.4 edge: footer and signup surfaces use the panel token', () => {
    test('the reset page footer paints --sp-panel-bg and the copyright is --sp-text-secondary', () => {
        mountResetPage();

        expect(bg(el('footer')).value).toBe(PANEL);
        expect(textColor(el('copyright')).value).toBe(SECONDARY);
    });

    test.each([1440, 768, 400])('copyright keeps --sp-text-secondary at %ipx (no responsive override)', (width) => {
        mountResetPage();

        expect(applied(el('copyright'), width).color.value).toBe(SECONDARY);
    });

    test('the three changed _signup.scss rules carry the panel token', () => {
        mount('', '<div class="signup-header" data-k="header"></div>' +
            '<div class="signup-team__container"><div class="terms-of-service__markdown" data-k="tos"></div>' +
            '<div class="or__container"><span data-k="or-span">or</span></div></div>');

        expect(bg(el('header')).value).toBe(PANEL);
        expect(bg(el('tos')).value).toBe(PANEL);
        expect(bg(el('or-span')).value).toBe(PANEL);
    });
});

describe('3b.7.4 edge: contrast in both built-in themes', () => {
    test('there is exactly one light and one dark built-in Sticky Pigeon theme', () => {
        expect(BUILT_IN.map(([, t]) => modeOf(t)).sort()).toEqual(['dark', 'light']);
    });

    test.each(BUILT_IN)('%s: copyright --sp-text-secondary on --sp-panel-bg is at least 4.5:1', (_name, t) => {
        expect(ratio(SECONDARY, PANEL, t)).toBeGreaterThanOrEqual(4.5);
    });

    const FORM_PARTS: Array<[string, string]> = [
        ['title', 'h1 "Password Reset"'],
        ['description', 'description <p>'],
        ['input', 'email input text'],
        ['legend', 'Input legend label'],
    ];
    const FORM_CASES: Array<[string, string, string, ThemeColors, string]> = [];
    for (const [name, t] of BUILT_IN) {
        for (const [k, label] of FORM_PARTS) {
            for (const surface of [PANEL, APP_BG]) {
                FORM_CASES.push([name, label, surface, t, k]);
            }
        }
    }

    test.each(FORM_CASES)('%s: reset form %s on %s is at least 4.5:1', (_name, _label, surface, t, k) => {
        mountResetPage();

        const fg = textColor(el(k)).value;
        expect({fg, ratio: ratio(fg, surface, t) >= 4.5}).toEqual({fg, ratio: true});
    });

    test.each(BUILT_IN)('%s: the email placeholder (--sp-text-placeholder) on the panel is at least 4.5:1', (_name, t) => {
        const css = compileScss(path.join(compDir, 'widgets', 'inputs', 'input', 'input.scss'));
        expect(declsFor(css, '.Input_container .Input::placeholder')).toContainEqual({prop: 'color', value: 'var(--sp-text-placeholder)'});
        expect(ratio('var(--sp-text-placeholder)', PANEL, t)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(BUILT_IN)('%s: the reset form error label on its own background is at least 4.5:1', (_name, t) => {
        mountResetPage({error: true});

        const fg = textColor(el('error-label')).value;
        expect(fg).toBe('var(--sp-danger-text)');
        expect(bg(el('error-label')).value).toBe('transparent');

        // Transparent: the label shows what is behind it, the nearest ancestor that paints.
        const painter = paintedBg(el('error-label'));
        expect([APP_BG, PANEL]).toContain(painter.value);
        expect({fg, back: painter.value, ok: ratio(fg, painter.value, t) >= 4.5}).toEqual({fg, back: painter.value, ok: true});
    });

    test.each(BUILT_IN)('%s: logged-in body.app__body text inherits --sp-text-caption, at least 4.5:1 on --sp-panel-bg', (_name, t) => {
        mount('app__body', '<div id="root" class="channel-view"><div data-k="leaf">text</div></div>');

        const fg = textColor(el('leaf'));
        expect(fg.value).toBe('var(--sp-text-caption)');
        expect(ratio(fg.value, PANEL, t)).toBeGreaterThanOrEqual(4.5);
    });

    test('bare <body> text is --sp-text-caption from the bare `body` rule (no Bootstrap #333 leak)', () => {
        mountResetPage();

        expect(textColor(el('title')).value).toBe('var(--sp-text-caption)');
        expect(applied(document.body).color.selector).toBe('body');
    });

    test('light: --sp-panel-bg is distinguishable from --sp-app-bg (at least 1.1:1)', () => {
        const t = BUILT_IN.find(([, x]) => modeOf(x) === 'light')![1];
        expect(contrast(hexRgb(t.centerChannelBg), hexRgb(appBg('light')))).toBeGreaterThanOrEqual(1.1);
    });

    test('dark: --sp-panel-bg (centerChannelBg) and --sp-app-bg resolve to the same colour today (see the todo below)', () => {
        const t = BUILT_IN.find(([, x]) => modeOf(x) === 'dark')![1];
        expect(contrast(hexRgb(t.centerChannelBg), hexRgb(appBg('dark')))).toBeLessThan(1.1);
    });

    test.todo('FINDING: dark theme --sp-panel-bg #161719 (preferences.ts sticky_pigeon_dark.centerChannelBg) equals --sp-app-bg #161719 (_sp_tokens.scss:159), 1:1, so the footer panel is not distinguishable from the bare page in dark');
});

describe('3b.7.4 edge: no literal white in the changed rules', () => {
    const WHITE = /#fff\b|#ffffff\b|\bwhite\b(?!-)|rgba?\(\s*255\s*,\s*255\s*,\s*255\s*(,\s*1\s*)?\)/i;

    const CHANGED: Array<[keyof typeof FILES, string, string, string]> = [
        ['structure', 'body', 'background', APP_BG],
        ['footer', '.footer-pane', 'background', PANEL],
        ['footer', '.footer-pane .footer-link.copyright', 'color', SECONDARY],
        ['signup', '.signup-header', 'background', PANEL],
        ['signup', '.signup-team__container .terms-of-service__markdown', 'background-color', PANEL],
        ['signup', '.signup-team__container .or__container span', 'background', PANEL],
    ];

    test.each(CHANGED)('%s: `%s` %s is exactly the token and has no literal white', (file, selector, prop, token) => {
        const decls = declsFor(compileScss(FILES[file]), selector);
        expect(decls.filter((d) => d.prop === prop).map((d) => d.value)).toEqual([token]);
        expect(decls.filter((d) => WHITE.test(d.value))).toEqual([]);
    });

    test('_footer.scss compiles with no literal colour at all', () => {
        const colours: string[] = [];
        postcss.parse(compileScss(FILES.footer)).walkDecls((d) => {
            if (WHITE.test(d.value) || (/#[0-9a-f]{3,8}\b|rgba?\(\s*\d/i).test(d.value)) {
                colours.push(`${d.prop}: ${d.value}`);
            }
        });
        expect(colours).toEqual([]);
    });

    test('_signup.scss: the only remaining literal white is the select-team row hover (listed as a todo)', () => {
        const lines = fs.readFileSync(FILES.signup, 'utf8').split(/\r?\n/);
        const hits = lines.map((l, i) => [i + 1, l.trim()] as const).filter(([, l]) => (/#fff\b|#ffffff\b|\bwhite\b(?!-)|\$white\b/i).test(l)).map(([, l]) => l);
        expect(hits).toEqual(['background: variables.$white;']);
    });

    test.todo('FINDING: _signup.scss:394 `.signup-team-all .signup-team-dir:hover { background: variables.$white }` is white on /select_team (bare route), over a #fafafa row (_signup.scss:389) inside a #ddd border (_signup.scss:377)');
});

describe('3b.7.4 edge: other bare-route pages set no opaque light literal on a full-page wrapper', () => {
    type Hit = {page: string; node: string; value: string; selector: string; fullPage: boolean};

    function lightLiteralHits(page: Page): Hit[] {
        page.mount();
        const hits: Hit[] = [];
        for (let n: Element | null = el(page.leaf); n && n !== document.documentElement; n = n.parentElement) {
            const w = bg(n);
            if (!w || w.value.startsWith('var(')) {
                continue;
            }
            let c: {rgb: RGB; alpha: number};
            try {
                c = resolve(w.value, {centerChannelBg: '#000000', centerChannelColor: '#000000', sidebarHeaderBg: '#000000'}, 'dark');
            } catch {
                continue;
            }
            if (c.alpha === 1 && luminance(c.rgb) > 0.5) {
                const key = n === document.body ? 'body' : (n.getAttribute('data-k') ?? n.className);
                hits.push({page: page.name, node: key, value: w.value, selector: w.selector, fullPage: page.fullPage.includes(key)});
            }
        }
        return hits;
    }

    test.each(BARE_PAGES.map((p) => [p.name, p] as const))('%s: no full-page wrapper paints an opaque light literal', (_name, page) => {
        const full = lightLiteralHits(page).filter((h) => h.fullPage).map((h) => `${h.node}: ${h.value} <- ${h.selector}`);
        expect(full).toEqual([]);
    });

    test.each(BARE_PAGES.filter((p) => !p.name.startsWith('error page')).map((p) => [p.name, p] as const))(
        '%s: the body background is --sp-app-bg (`.sticky` no longer paints white)', (_name, page) => {
            page.mount();
            expect(bg(document.body).value).toBe(APP_BG);
        },
    );

    test('`.sticky` alone resolves to --sp-app-bg, with no literal colour', () => {
        const decls = declsFor(compileScss(FILES.structure), '.sticky');
        expect(decls.filter((d) => d.prop.startsWith('background'))).toEqual([{prop: 'background', value: APP_BG}]);
    });

    test('the error page sets body.sticky too, but body.error overrides `.sticky` with the panel token', () => {
        BARE_PAGES.find((p) => p.name.startsWith('error page'))!.mount();
        expect(bg(document.body).value).toBe(PANEL);
    });

    test('no card-level light literal is left on the bare pages', () => {
        const cards = BARE_PAGES.flatMap((p) => lightLiteralHits(p).filter((h) => !h.fullPage).map((h) => `${h.page} ${h.node}: ${h.value} <- ${h.selector}`));
        expect(cards).toEqual([]);
    });

    test('/oauth/authorize .prompt card is the panel token with a --sp-border border', () => {
        BARE_PAGES.find((p) => p.name.startsWith('oauth'))!.mount();
        const won = applied(el('prompt'));
        expect(won['background-color'].value).toBe(PANEL);
        expect(won.border.value).toBe('1px solid var(--sp-border)');
    });
});
