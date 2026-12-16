// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';

import {Preferences} from 'mattermost-redux/constants';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';

// 3b.7.3 edge cases: auth page text colours. The alternate-link message is --sp-text-secondary and the four auth
// headlines are --sp-text-caption. Edges: nothing in the auth scss overrides them (specificity is computed against
// a synthetic DOM that carries every auth wrapper class), no bare var(--*-rgb) colour remains in the auth
// components, and both tokens reach 4.5:1 on the auth backgrounds of the built-in themes.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const compDir = path.join(srcDir, 'components');
const hfDir = path.join(compDir, 'header_footer_route');
const layoutDir = path.join(hfDir, 'content_layouts');

const AUTH_FILES: Record<string, string> = {
    alternate_link: path.join(layoutDir, 'alternate_link.scss'),
    column: path.join(layoutDir, 'column.scss'),
    login: path.join(compDir, 'login', 'login.scss'),
    signup: path.join(compDir, 'signup', 'signup.scss'),
    route_signup: path.join(srcDir, 'sass', 'routes', '_signup.scss'),
    header_footer_route: path.join(hfDir, 'header_footer_route.scss'),
    header: path.join(hfDir, 'header.scss'),
    footer: path.join(hfDir, 'footer.scss'),
};
const compiled = Object.fromEntries(Object.entries(AUTH_FILES).map(([k, f]) => [k, compileScss(f)])) as Record<string, string>;
const tokensCss = compileScss(path.join(srcDir, 'sass', 'base', '_sp_tokens.scss'));

const SECONDARY = 'var(--sp-text-secondary)';
const CAPTION = 'var(--sp-text-caption)';

// ---- helpers -------------------------------------------------------------------------------------

// [ids, classes/attributes/pseudo-classes, types]. Enough for the plain selectors sass emits here.
function specificity(selector: string): [number, number, number] {
    let s = selector.replace(/::[\w-]+(\([^)]*\))?/g, ' ');
    s = s.replace(/:(not|is|has)\(([^)]*)\)/g, ' $2 ');
    s = s.replace(/:where\([^)]*\)/g, ' ');
    const ids = (s.match(/#[\w-]+/g) || []).length;
    const attrs = (s.match(/\[[^\]]*\]/g) || []).length;
    s = s.replace(/\[[^\]]*\]/g, ' ');
    const classes = (s.match(/\.[\w-]+/g) || []).length;
    const pseudos = (s.match(/:[\w-]+/g) || []).length;
    s = s.replace(/[#.:][\w-]+/g, ' ');
    const types = (s.match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) || []).length;
    return [ids, classes + attrs + pseudos, types];
}

function cmpSpec(a: number[], b: number[]): number {
    for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i]) {
            return a[i] - b[i];
        }
    }
    return 0;
}

function atRuleParams(rule: Rule): string[] {
    const out: string[] = [];
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if ((p as AtRule).type === 'atrule') {
            out.push(`${(p as AtRule).name} ${(p as AtRule).params}`);
        }
    }
    return out;
}

type Hit = {file: string; order: number; selector: string; spec: [number, number, number]; value: string; at: string[]};

// Every `color` declaration, in any auth file, whose selector matches `el`. State pseudo-classes are dropped so a
// :hover/:focus rule counts as matching (worst case). Every @media rule counts as applying (any viewport), except
// forced-colors and print which do not paint the themed colour.
function colorHits(el: Element): Hit[] {
    const hits: Hit[] = [];
    for (const [file, css] of Object.entries(compiled)) {
        let order = 0;
        postcss.parse(css).walkRules((rule) => {
            order++;
            const at = atRuleParams(rule);
            if (at.some((a) => (/keyframes|forced-colors|print/).test(a))) {
                return;
            }
            const colors: string[] = [];
            rule.each((n) => {
                if (n.type === 'decl' && n.prop === 'color') {
                    colors.push(n.value);
                }
            });
            if (!colors.length) {
                return;
            }
            for (const selector of rule.selectors) {
                if (selector.includes('::')) {
                    continue;
                }
                const testable = selector.replace(/:(hover|focus|focus-within|focus-visible|active|visited|link)\b/g, '');
                let ok = false;
                try {
                    ok = el.matches(testable);
                } catch {
                    ok = false;
                }
                if (ok) {
                    hits.push({file, order, selector, spec: specificity(selector), value: colors[colors.length - 1], at});
                }
            }
        });
    }
    return hits;
}

// The page shell every auth screen can sit in, with the legacy wrappers too, so any rule that could reach the
// element is tried.
function shell(inner: string): HTMLElement {
    document.body.innerHTML = `
        <div id="root" class="signup-page-container">
            <div class="header-footer-route">
                <div class="header-footer-route-container">
                    <div class="signup-team__container">${inner}</div>
                </div>
            </div>
        </div>`;
    return document.body;
}

const TARGETS: Array<[string, string, string, string]> = [
    [
        'alternate-link message',
        '<div class="hfroute-header has-custom-site-name"><div class="header-main"><div class="alternate-link"><span class="alternate-link__message" id="t">x</span></div></div></div>',
        SECONDARY,
        'alternate_link',
    ],
    [
        'login headline',
        '<div class="login-body"><div class="login-body-content"><div class="login-body-message"><h1 class="login-body-message-title" id="t">x</h1></div></div></div>',
        CAPTION,
        'login',
    ],
    [
        'signup headline',
        '<div class="signup-body"><div class="signup-body-content"><div class="signup-body-message"><h1 class="signup-body-message-title" id="t">x</h1></div></div></div>',
        CAPTION,
        'signup',
    ],
    [
        'signup no-login headline',
        '<div class="signup-body"><div class="signup-body-content"><div class="signup-body-no-login"><h1 class="signup-body-no-login-title" id="t">x</h1></div></div></div>',
        CAPTION,
        'signup',
    ],
    [
        'column layout title',
        '<div class="content-layout-column"><div class="content-layout-column-svg"></div><h1 class="content-layout-column-title" id="t">x</h1></div>',
        CAPTION,
        'column',
    ],
];

const BAD_COLOR = /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?)\(\s*[\d.]|--title-color-indigo|--center-channel-color\b|--center-channel-color-rgb|\b(black|white|gray|grey)\b/i;

// ---- AC: the declared values ---------------------------------------------------------------------

describe('3b.7.3 edge: declared colours, every variant including @media', () => {
    test('.alternate-link__message colour is --sp-text-secondary in every rule, never the bare --center-channel-color-rgb', () => {
        const decls = declsFor(compiled.alternate_link, '.alternate-link__message', true).filter((d) => d.prop === 'color');
        expect(decls.length).toBeGreaterThan(0);
        for (const d of decls) {
            expect(d.value).toBe(SECONDARY);
        }
        expect(compiled.alternate_link).not.toMatch(/color:\s*var\(--center-channel-color-rgb\)/);
    });

    test.each([
        ['login', '.login-body .login-body-content .login-body-message .login-body-message-title'],
        ['signup', '.signup-body .signup-body-content .signup-body-message .signup-body-message-title'],
        ['signup', '.signup-body .signup-body-content .signup-body-no-login .signup-body-no-login-title'],
        ['column', '.content-layout-column .content-layout-column-title'],
    ])('%s: %s has --sp-text-caption as its base colour', (file, selector) => {
        const decls = declsFor(compiled[file], selector).filter((d) => d.prop === 'color');
        expect(decls.map((d) => d.value)).toEqual([CAPTION]);
    });

    test.each([
        ['login', 'login-body-message-title'],
        ['signup', 'signup-body-message-title'],
        ['signup', 'signup-body-no-login-title'],
        ['column', 'content-layout-column-title'],
    ])('%s: no rule anywhere in the file (any selector, any @media) gives .%s a colour other than caption', (file, cls) => {
        const others: string[] = [];
        postcss.parse(compiled[file]).walkRules((rule) => {
            const last = rule.selectors.filter((s) => (new RegExp(`\\.${cls}(?![\\w-])[^\\s>+~]*$`)).test(s.trim()));
            if (!last.length) {
                return;
            }
            rule.each((n) => {
                if (n.type === 'decl' && n.prop === 'color' && n.value !== CAPTION) {
                    others.push(`${last.join(', ')} { color: ${n.value} }`);
                }
            });
        });
        expect(others).toEqual([]);
    });

    test.each([
        ['login', '.login-body .login-body-content .login-body-message .login-body-message-title'],
        ['signup', '.signup-body .signup-body-content .signup-body-message .signup-body-message-title'],
        ['signup', '.signup-body .signup-body-content .signup-body-no-login .signup-body-no-login-title'],
        ['column', '.content-layout-column .content-layout-column-title'],
        ['alternate_link', '.alternate-link__message'],
    ])('%s: %s has no literal colour, banned var, sass variable or unresolved v()', (file, selector) => {
        expect(tokenViolations(declsFor(compiled[file], selector, true))).toEqual([]);
    });

    test.each([
        ['login', '.login-body .login-body-content .login-body-message .login-body-message-title'],
        ['signup', '.signup-body .signup-body-content .signup-body-message .signup-body-message-title'],
        ['signup', '.signup-body .signup-body-content .signup-body-no-login .signup-body-no-login-title'],
        ['column', '.content-layout-column .content-layout-column-title'],
    ])('%s: %s uses font-family var(--sp-font-sans)', (file, selector) => {
        const fonts = declsFor(compiled[file], selector, true).filter((d) => d.prop === 'font-family').map((d) => d.value);
        expect(fonts).toEqual(['var(--sp-font-sans)']);
    });

    test('.alternate-link__message declares no font-family (font untouched)', () => {
        expect(declsFor(compiled.alternate_link, '.alternate-link__message', true).some((d) => d.prop === 'font-family')).toBe(false);
    });

    test.each(Object.entries(AUTH_FILES).filter(([k]) => ['alternate_link', 'column', 'login', 'signup'].includes(k)))(
        '%s source has no indigo title var, #1e325c or bare var(--center-channel-color-rgb) colour',
        (_k, file) => {
            const src = fs.readFileSync(file, 'utf8');
            expect(src).not.toMatch(/--title-color-indigo/);
            expect(src).not.toMatch(/#1e325c/i);
            expect(src).not.toMatch(/color:\s*var\(--center-channel-color-rgb\)/);
        },
    );
});

// ---- Edge: no later or more specific override --------------------------------------------------------

describe('3b.7.3 edge: cascade across the auth scss (computed specificity)', () => {
    test('the specificity helper ranks the shapes used here correctly', () => {
        expect(specificity('.a .b')).toEqual([0, 2, 0]);
        expect(specificity('html[data-sp-theme$=dark] .a .b')).toEqual([0, 3, 1]);
        expect(specificity('#x h1')).toEqual([1, 0, 1]);
        expect(specificity('.a:hover')).toEqual([0, 2, 0]);
        expect(cmpSpec([0, 3, 0], [0, 2, 5])).toBeGreaterThan(0);
    });

    test.each(TARGETS)('%s: the winning colour is the token', (_name, html, expected) => {
        const el = shell(html).querySelector('#t')!;
        const hits = colorHits(el);
        expect(hits.some((h) => h.value === expected)).toBe(true);

        // Winner: highest specificity; ties go to the later rule (files in a fixed order, then source order).
        const fileOrder = Object.keys(compiled);
        const winner = [...hits].sort((a, b) => cmpSpec(a.spec, b.spec) || (fileOrder.indexOf(a.file) - fileOrder.indexOf(b.file)) || (a.order - b.order)).pop()!;
        expect(winner.value).toBe(expected);
    });

    test.each(TARGETS)('%s: no competing colour at equal or higher specificity, whatever the bundle order', (_name, html, expected, ownFile) => {
        const el = shell(html).querySelector('#t')!;
        const hits = colorHits(el);
        const own = hits.filter((h) => h.value === expected && h.file === ownFile);
        expect(own.length).toBeGreaterThan(0);
        const ownTop = own.reduce((m, h) => (cmpSpec(h.spec, m.spec) > 0 || (cmpSpec(h.spec, m.spec) === 0 && h.order > m.order) ? h : m));

        const competitors = hits.filter((h) => {
            if (h.value === expected) {
                return false;
            }
            const c = cmpSpec(h.spec, ownTop.spec);
            if (c > 0) {
                return true;
            }

            // Same specificity: in the same file the later rule wins; across files the bundle order is not fixed,
            // so a tie counts as an override.
            return c === 0 && (h.file !== ownTop.file || h.order > ownTop.order);
        });
        expect(competitors.map((h) => `${h.file}: ${h.selector} { color: ${h.value} } ${h.at.join(' ')}`)).toEqual([]);
    });

    test.each(TARGETS)('%s: no matching rule of any specificity sets a literal, indigo or --center-channel-color colour', (_name, html) => {
        const el = shell(html).querySelector('#t')!;
        const bad = colorHits(el).filter((h) => BAD_COLOR.test(h.value));
        expect(bad.map((h) => `${h.file}: ${h.selector} { color: ${h.value} }`)).toEqual([]);
    });
});

// ---- Edge: bare var(--*-rgb) as a colour (invalid syntax, same bug class) ------------------------------------

function walkScss(dir: string): string[] {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            out.push(...walkScss(p));
        } else if (entry.name.endsWith('.scss')) {
            out.push(p);
        }
    }
    return out;
}

const AUTH_DIRS = ['login', 'signup', 'header_footer_route'].map((d) => path.join(compDir, d));
const AUTH_SCSS = AUTH_DIRS.flatMap(walkScss);

// A colour-valued property whose value is only var(--x-rgb) (no rgb()/rgba() wrapper). Comments are stripped first.
const BARE_RGB = /(^|[\s;{])((?:background-|border(?:-[a-z]+)?-|outline-|text-decoration-|caret-)?color|fill|stroke|background)\s*:\s*var\(\s*--[\w-]+-rgb\s*\)\s*(!important)?\s*(;|$)/gm;

function bareRgbHits(file: string): string[] {
    const src = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    const hits: string[] = [];
    src.split('\n').forEach((line, i) => {
        if (BARE_RGB.test(line)) {
            hits.push(`${path.relative(srcDir, file).replace(/\\/g, '/')}:${i + 1}: ${line.trim()}`);
        }
        BARE_RGB.lastIndex = 0;
    });
    return hits;
}

describe('3b.7.3 edge: no bare var(--*-rgb) colour in login, signup or header_footer_route', () => {
    test('the scan finds scss files in all three directories', () => {
        for (const dir of AUTH_DIRS) {
            expect(AUTH_SCSS.some((f) => f.startsWith(dir))).toBe(true);
        }
    });

    test('the scan detects the pattern it is meant to catch, and ignores rgba(var(--x-rgb), a)', () => {
        const probe = (line: string) => {
            BARE_RGB.lastIndex = 0;
            const r = BARE_RGB.test(line);
            BARE_RGB.lastIndex = 0;
            return r;
        };
        expect(probe('        color: var(--center-channel-color-rgb);')).toBe(true);
        expect(probe('    border-color: var(--button-bg-rgb) !important;')).toBe(true);
        expect(probe('    color: rgba(var(--center-channel-color-rgb), 0.75);')).toBe(false);
        expect(probe('    color: rgb(var(--sp-text-base-rgb));')).toBe(false);
        expect(probe('    --sp-text-base-rgb: var(--center-channel-color-rgb);')).toBe(false);
    });

    test.each(AUTH_SCSS.map((f) => [path.relative(srcDir, f).replace(/\\/g, '/'), f]))('%s has no bare var(--*-rgb) colour', (_rel, file) => {
        expect(bareRgbHits(file)).toEqual([]);
    });

    test('compiled auth CSS has no colour property that is a bare var(--*-rgb)', () => {
        const bad: string[] = [];
        for (const [k, css] of Object.entries(compiled)) {
            postcss.parse(css).walkDecls((d) => {
                if ((/(^|-)color$|^fill$|^stroke$|^background$/).test(d.prop) && (/^var\(\s*--[\w-]+-rgb\s*\)$/).test(d.value.trim())) {
                    bad.push(`${k}: ${d.prop}: ${d.value}`);
                }
            });
        }
        expect(bad).toEqual([]);
    });
});

// ---- Edge: contrast on the auth backgrounds -------------------------------------------------------------

function hexRgb(hex: string): [number, number, number] {
    const h = hex.replace('#', '');
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function luminanceRgb(rgb: number[]): number {
    const [r, g, b] = rgb.map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
}

function contrastRgb(a: number[], b: number[]): number {
    const [x, y] = [luminanceRgb(a), luminanceRgb(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
}

function over(fg: string, alpha: number, bg: string): number[] {
    const f = hexRgb(fg);
    const b = hexRgb(bg);
    return f.map((c, i) => (alpha * c) + ((1 - alpha) * b[i]));
}

function rootToken(token: string): string {
    const v = declsFor(tokensCss, ':root').find((d) => d.prop === token);
    if (!v) {
        throw new Error(`${token} missing from :root`);
    }
    return v.value;
}

// Alpha of a text token: rgb(var(--sp-text-base-rgb)) is 1, rgba(var(--sp-text-base-rgb), a) is a.
function textAlpha(token: string): number {
    const v = rootToken(token);
    if ((/^rgb\(var\(--sp-text-base-rgb\)\)$/).test(v)) {
        return 1;
    }
    const m = v.match(/^rgba\(var\(--sp-text-base-rgb\),\s*([\d.]+)\)$/);
    if (!m) {
        throw new Error(`${token} is not a text-base colour: ${v}`);
    }
    return Number(m[1]);
}

function appBg(mode: 'light' | 'dark'): string {
    const sel = [`html[data-sp-theme="${mode}"]`, `html[data-sp-theme=${mode}]`];
    for (const s of sel) {
        const d = declsFor(tokensCss, s).find((x) => x.prop === '--sp-app-bg');
        if (d) {
            return d.value;
        }
    }
    throw new Error(`--sp-app-bg missing for ${mode}`);
}

const THEMES = Object.entries(Preferences.THEMES);
const isDark = (hex: string) => luminanceRgb(hexRgb(hex)) < 0.5;

describe('3b.7.3 edge: contrast of caption and secondary on the auth backgrounds', () => {
    test('text tokens resolve from the theme text colour: caption is opaque, secondary is 0.72', () => {
        expect(rootToken('--sp-text-base-rgb')).toBe('var(--center-channel-color-rgb)');
        expect(textAlpha('--sp-text-caption')).toBe(1);
        expect(textAlpha('--sp-text-secondary')).toBe(0.72);
    });

    test('the auth page background is --sp-app-bg (route and header_footer_route)', () => {
        expect(compiled.header_footer_route).toMatch(/background:\s*var\(--sp-app-bg\)/);
        expect(compiled.route_signup).toMatch(/background-color:\s*var\(--sp-app-bg\)/);
    });

    test('both built-in modes have a hex --sp-app-bg', () => {
        expect(appBg('light')).toMatch(/^#[0-9a-f]{6}$/i);
        expect(appBg('dark')).toMatch(/^#[0-9a-f]{6}$/i);
    });

    test('there is a light and a dark built-in theme', () => {
        const dark = THEMES.filter(([, t]) => isDark(t.centerChannelBg));
        expect(dark.length).toBeGreaterThan(0);
        expect(dark.length).toBeLessThan(THEMES.length);
    });

    const CASES: Array<[string, string, string, string]> = [];
    for (const [name, t] of THEMES) {
        for (const token of ['--sp-text-caption', '--sp-text-secondary']) {
            CASES.push([name, token, '--sp-app-bg', appBg(isDark(t.centerChannelBg) ? 'dark' : 'light')]);
            CASES.push([name, token, '--sp-panel-bg', t.centerChannelBg]);
        }
    }

    test.each(CASES)('%s: %s on %s (%s) is at least 4.5:1', (name, token, _bgName, bg) => {
        const t = Preferences.THEMES[name as keyof typeof Preferences.THEMES];
        const fg = over(t.centerChannelColor, textAlpha(token), bg);
        expect(contrastRgb(fg, hexRgb(bg))).toBeGreaterThanOrEqual(4.5);
    });

    test('regression guard: the old bare var(--center-channel-color-rgb) fallback #333 on the dark app bg is below 4.5:1', () => {
        expect(contrastRgb(hexRgb('#333333'), hexRgb(appBg('dark')))).toBeLessThan(4.5);
    });

    test('regression guard: the old indigo #1E325C headline on the dark app bg is below 4.5:1', () => {
        expect(contrastRgb(hexRgb('#1e325c'), hexRgb(appBg('dark')))).toBeLessThan(4.5);
    });
});
