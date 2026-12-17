// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';

import Preferences from 'mattermost-redux/constants/preferences';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

// 3b.4.18: buttons (docs/plans/phase-3b-restyle.md §2 row 3b.4.18, §1, §8.9, §8.11).
// Section 1 reads the compiled _buttons.scss and threading button.scss. The cascade sections compile the whole app
// stylesheet (styles.scss without its two `~` vendor imports), put Bootstrap 3 in front, render a real button in
// jsdom, match every rule with element.matches and rank by !important, specificity and load order. jsdom has no
// real :hover/:focus/:active/:focus-visible, so those pseudo-classes become classes of the same specificity;
// :disabled is native.

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');

const BUTTONS_FILE = path.join(sassDir, 'components', '_buttons.scss');
const THREADING_FILE = path.join(srcDir, 'components', 'threading', 'common', 'button', 'button.scss');
const TOKENS_FILE = path.join(sassDir, 'base', '_sp_tokens.scss');
const STYLES_FILE = path.join(sassDir, 'styles.scss');

function vendorFile(rel: string): string {
    const file = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', rel)).find((f) => fs.existsSync(f));
    if (!file) {
        throw new Error(`${rel} not found`);
    }
    return file;
}

function loadSass() {
    return require(vendorFile(path.join('sass', 'sass.node.js')));
}

// styles.scss without the two `~` vendor imports sass cannot resolve (Bootstrap is added back as vendorCss).
function compileBundle(): string {
    const sass = loadSass();
    const source = fs.readFileSync(STYLES_FILE, 'utf8').replace(/@import '~[^']+';/g, '');
    return sass.compileString(source, {
        loadPaths: [sassDir, srcDir],
        url: new URL(`file:///${STYLES_FILE.replace(/\\/g, '/')}`),
        quietDeps: true,
        logger: sass.Logger.silent,
    }).css;
}

const buttonsCss = compileScss(BUTTONS_FILE);
const threadingCss = compileScss(THREADING_FILE);
const tokensCss = compileScss(TOKENS_FILE);
const bundleCss = compileBundle();
const vendorCss = fs.readFileSync(vendorFile(path.join('bootstrap', 'dist', 'css', 'bootstrap.css')), 'utf8');

function resolved(css: string, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(css, selector)) {
        out[d.prop] = d.value;
    }
    return out;
}

// declsFor drops the !important flag; this reads it back for the last `prop` declaration of `selector`.
function isImportant(css: string, selector: string, prop: string): boolean {
    let out = false;
    postcss.parse(css).walkRules((rule) => {
        if (rule.selectors.includes(selector)) {
            rule.each((n) => {
                if (n.type === 'decl' && n.prop === prop) {
                    out = Boolean(n.important);
                }
            });
        }
    });
    return out;
}

// ---- 1. exact compiled tokens per AC selector -------------------------------------------------

describe('3b.4.18 compiled values: sizes and type', () => {
    test('.btn (large, default): height 32 token, radius 4, 14/500, token transition, outline none !important', () => {
        const r = resolved(buttonsCss, '.btn');
        expect(r.height).toBe('var(--sp-control-height-32)');
        expect(r['border-radius']).toBe('var(--sp-radius-4)');
        expect(r['font-size']).toBe('14px');
        expect(r['font-weight']).toBe('500');
        expect(r.transition).toBe('background-color var(--sp-duration) var(--sp-ease)');
        expect(r.outline).toBe('none');
        expect(isImportant(buttonsCss, '.btn', 'outline')).toBe(true);
    });

    test('.btn.btn-xs (small): height 24 token, text 12', () => {
        const r = resolved(buttonsCss, '.btn.btn-xs');
        expect(r.height).toBe('var(--sp-control-height-24)');
        expect(r['font-size']).toBe('12px');
    });

    // Deliberate change in 3b.4.18: medium text goes from 12 to 14 (AC "text 14/500; small is 12").
    test('.btn.btn-sm (medium): height 32 token, text now 14 (was 12)', () => {
        const r = resolved(buttonsCss, '.btn.btn-sm');
        expect(r.height).toBe('var(--sp-control-height-32)');
        expect(r['font-size']).toBe('14px');
    });

    test('.btn.btn-lg stays 48px / 16px (untouched)', () => {
        const r = resolved(buttonsCss, '.btn.btn-lg');
        expect(r.height).toBe('48px');
        expect(r['font-size']).toBe('16px');
    });

    test('no old values are left on .btn (600 weight, transition all, --radius-s)', () => {
        const r = resolved(buttonsCss, '.btn');
        expect(r['font-weight']).not.toBe('600');
        expect(r.transition).not.toMatch(/\ball\b/);
        expect(buttonsCss).not.toMatch(/var\(--radius-s\)/);
    });

    test('every token the diff uses is defined in _sp_tokens.scss', () => {
        for (const t of [
            '--sp-control-height-24', '--sp-control-height-32', '--sp-control-height-40', '--sp-radius-4',
            '--sp-duration', '--sp-ease', '--sp-primary', '--sp-primary-text', '--sp-button-hover', '--sp-button-pressed',
            '--sp-border', '--sp-ghost-hover', '--sp-text-disabled', '--sp-focus',
        ]) {
            expect(tokensCss).toMatch(new RegExp(`${t}\\s*:`));
        }
    });
});

describe('3b.4.18 compiled values: variants', () => {
    test('.btn.btn-primary: --sp-primary / --sp-primary-text !important', () => {
        const r = resolved(buttonsCss, '.btn.btn-primary');
        expect(r['background-color']).toBe('var(--sp-primary)');
        expect(r.color).toBe('var(--sp-primary-text)');
        expect(isImportant(buttonsCss, '.btn.btn-primary', 'color')).toBe(true);
    });

    test.each([
        ['.btn.btn-primary:hover', 'var(--sp-button-hover)'],
        ['.btn.btn-primary.btn-force-hover', 'var(--sp-button-hover)'],
        ['.btn.btn-primary:active', 'var(--sp-button-pressed)'],
        ['.btn.btn-primary:focus', 'var(--sp-button-pressed)'],
        ['.btn.btn-primary.btn-force-active', 'var(--sp-button-pressed)'],
        ['.btn.btn-primary.btn-force-focus', 'var(--sp-button-pressed)'],
    ])('%s background-color %s', (sel, value) => {
        expect(resolved(buttonsCss, sel)['background-color']).toBe(value);
    });

    test.each(['.btn.btn-primary:disabled', '.btn.btn-primary:disabled:hover', '.btn.btn-primary:disabled:active', '.btn.btn-primary.btn-force-disabled'])(
        '%s: --sp-text-disabled !important, opacity 1',
        (sel) => {
            const r = resolved(buttonsCss, sel);
            expect(r.color).toBe('var(--sp-text-disabled)');
            expect(isImportant(buttonsCss, sel, 'color')).toBe(true);
            expect(r.opacity).toBe('1');
        },
    );

    test('.btn.btn-secondary: transparent, 1px --sp-border, text --sp-primary', () => {
        const r = resolved(buttonsCss, '.btn.btn-secondary');
        expect(r.background).toBe('transparent');
        expect(r.border).toBe('1px solid var(--sp-border)');
        expect(r.color).toBe('var(--sp-link)');
    });

    test.each(['.btn.btn-secondary:hover', '.btn.btn-secondary.btn-force-hover', '.btn.btn-secondary:active'])('%s: --sp-ghost-hover', (sel) => {
        expect(resolved(buttonsCss, sel)['background-color']).toBe('var(--sp-ghost-hover)');
    });

    test('.btn.btn-secondary:disabled: --sp-text-disabled !important, border --sp-border', () => {
        const r = resolved(buttonsCss, '.btn.btn-secondary:disabled');
        expect(r.color).toBe('var(--sp-text-disabled)');
        expect(isImportant(buttonsCss, '.btn.btn-secondary:disabled', 'color')).toBe(true);
        expect(r['border-color']).toBe('var(--sp-border)');
        expect(r.background).toBe('transparent');
    });

    test('.btn.btn-tertiary: rgba(var(--button-bg-rgb), 0.08) / --sp-primary', () => {
        const r = resolved(buttonsCss, '.btn.btn-tertiary');
        expect(r.background).toBe('rgba(var(--button-bg-rgb), 0.08)');
        expect(r.color).toBe('var(--sp-link)');
    });

    test('.btn.btn-tertiary:disabled: --sp-text-disabled, opacity 1', () => {
        const r = resolved(buttonsCss, '.btn.btn-tertiary:disabled');
        expect(r.color).toBe('var(--sp-text-disabled)');
        expect(r.opacity).toBe('1');
    });

    test('.btn:focus-visible: 2px --sp-focus ring', () => {
        expect(resolved(buttonsCss, '.btn:focus-visible')['box-shadow']).toBe('0 0 0 2px var(--sp-focus)');
    });

    test('.btn.btn-link:disabled colour is --sp-text-disabled', () => {
        expect(resolved(buttonsCss, '.btn.btn-link:disabled').color).toBe('var(--sp-text-disabled)');
    });
});

describe('3b.4.18 danger is unchanged (§8.9: no --sp-negative)', () => {
    test('no --sp-negative anywhere in the compiled buttons', () => {
        expect(buttonsCss).not.toMatch(/--sp-negative/);
    });

    test('solid .btn.btn-danger: --error-text, color-mix hover 90% and pressed 80%', () => {
        expect(resolved(buttonsCss, '.btn.btn-danger').background).toBe('var(--error-text)');
        expect(resolved(buttonsCss, '.btn.btn-danger:hover').background).toBe('color-mix(in srgb, var(--error-text) 90%, #000)');
        expect(resolved(buttonsCss, '.btn.btn-danger:focus').background).toBe('color-mix(in srgb, var(--error-text) 80%, #000)');
        expect(resolved(buttonsCss, '.btn.btn-danger:active').background).toBe('color-mix(in srgb, var(--error-text) 80%, #000)');
    });

    test('outlined .btn.btn-secondary.btn-danger: currentColor border, --error-text text, error tints', () => {
        const r = resolved(buttonsCss, '.btn.btn-secondary.btn-danger');
        expect(r['border-color']).toBe('currentColor');
        expect(r.background).toBe('transparent');
        expect(r.color).toBe('var(--error-text)');
        expect(resolved(buttonsCss, '.btn.btn-secondary.btn-danger:hover')['background-color']).toBe('rgba(var(--error-text-color-rgb), 0.08)');
        expect(resolved(buttonsCss, '.btn.btn-secondary.btn-danger:active')['background-color']).toBe('rgba(var(--error-text-color-rgb), 0.16)');
    });

    test('.btn.btn-tertiary.btn-danger: error tints 0.08 / 0.12 / 0.16 and --error-text', () => {
        expect(resolved(buttonsCss, '.btn.btn-tertiary.btn-danger')['background-color']).toBe('rgba(var(--error-text-color-rgb), 0.08)');
        expect(resolved(buttonsCss, '.btn.btn-tertiary.btn-danger').color).toBe('var(--error-text)');
        expect(resolved(buttonsCss, '.btn.btn-tertiary.btn-danger:hover')['background-color']).toBe('rgba(var(--error-text-color-rgb), 0.12)');
        expect(resolved(buttonsCss, '.btn.btn-tertiary.btn-danger:focus')['background-color']).toBe('rgba(var(--error-text-color-rgb), 0.16)');
    });
});

describe('3b.4.18 out-of-scope classes keep their values', () => {
    test('.btn.btn-icon', () => {
        const r = resolved(buttonsCss, '.btn.btn-icon');
        expect(r.width).toBe('var(--sp-control-height-32)');
        expect(r['background-color']).toBe('transparent');
        expect(r.color).toBe('rgba(var(--center-channel-color-rgb), var(--icon-opacity))');
        expect(resolved(buttonsCss, '.btn.btn-icon:hover')['background-color']).toBe('rgba(var(--center-channel-color-rgb), 0.08)');
        expect(resolved(buttonsCss, '.btn.btn-icon.btn-xs').height).toBe('24px');
        expect(resolved(buttonsCss, '.btn.btn-icon.btn-sm').height).toBe('32px');
    });

    test('.btn.btn-link (only :disabled colour changed)', () => {
        const r = resolved(buttonsCss, '.btn.btn-link');
        expect(r.height).toBe('auto');
        expect(r.background).toBe('transparent');
        expect(r.color).toBe('var(--sp-link)');
        expect(resolved(buttonsCss, '.btn.btn-link:hover').color).toBe('var(--sp-link)');
        expect(resolved(buttonsCss, '.btn.btn-link.btn-sm').height).toBe('32px');
    });

    test('.btn.btn-quaternary', () => {
        const r = resolved(buttonsCss, '.btn.btn-quaternary');
        expect(r.background).toBe('transparent');
        expect(r.color).toBe('var(--sp-link)');
        expect(resolved(buttonsCss, '.btn.btn-quaternary:hover').background).toBe('rgba(var(--button-bg-rgb), 0.08)');
    });

    test('.btn.btn-transparent', () => {
        const r = resolved(buttonsCss, '.btn.btn-transparent');
        expect(r.padding).toBe('0 var(--sp-space-12)');
        expect(r.border).toBe('none');
        expect(resolved(buttonsCss, '.btn.btn-transparent:hover').background).toBe('var(--button-bg)');
        expect(resolved(buttonsCss, '.btn.btn-transparent:hover').color).toBe('var(--button-color)');
    });

    test('.btn.btn-inactive', () => {
        const r = resolved(buttonsCss, '.btn.btn-inactive');
        expect(r['border-color']).toBe('transparent');
        expect(r.background).toBe('rgba(63, 67, 80, 0.12)');
        expect(r.color).toBe('rgb(255, 255, 255)');
    });
});

describe('3b.4.18 threading buttons', () => {
    test('.Button: radius 4, weight 500, token transition', () => {
        const r = resolved(threadingCss, '.Button');
        expect(r['border-radius']).toBe('var(--sp-radius-4)');
        expect(r['font-weight']).toBe('500');
        expect(r.transition).toBe('background-color var(--sp-duration) var(--sp-ease)');
    });

    test.each(['.Button.ReplyButton', '.Button.FollowButton'])('%s: height 24 token', (sel) => {
        expect(resolved(threadingCss, sel).height).toBe('var(--sp-control-height-24)');
    });

    test('.Button.Button___large.Button___icon: 32 token both ways, font sizes kept', () => {
        const r = resolved(threadingCss, '.Button.Button___large.Button___icon');
        expect(r.width).toBe('var(--sp-control-height-32)');
        expect(r.height).toBe('var(--sp-control-height-32)');
        expect(r['font-size']).toBe('18px');
    });

    test('.Button:disabled: --sp-text-disabled colour, opacity 1 (no 32% fade)', () => {
        const r = resolved(threadingCss, '.Button:disabled');
        expect(r.color).toBe('var(--sp-text-disabled)');
        expect(r.opacity).toBe('1');
        expect(threadingCss).not.toMatch(/opacity:\s*32%/);
    });
});

// ---- cascade in jsdom ---------------------------------------------------------------------------

type Spec = [number, number, number];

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

const cmpSpec = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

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

// :hover -> .is-hover, :focus-visible -> .is-focus-visible, :focus-within -> .is-focus-within, :focus -> .is-focus,
// :active -> .is-active. Same specificity (one pseudo-class = one class). :disabled stays native.
const toStateClasses = (sel: string) => sel.
    replace(/:hover(?![\w-])/g, '.is-hover').
    replace(/:focus-within(?![\w-])/g, '.is-focus-within').
    replace(/:focus-visible(?![\w-])/g, '.is-focus-visible').
    replace(/:focus(?![\w-])/g, '.is-focus').
    replace(/:active(?![\w-])/g, '.is-active');

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

// A 1440px-wide desktop screen: @media blocks apply when they only test min-width <= 1440 or max-width >= 1440.
function desktopMedia(params: string): boolean {
    const p = params.replace(/^(only\s+)?screen\s+and\s+/i, '').trim();
    const parts = p.split(/\s+and\s+/i);
    return parts.every((part) => {
        const m = (/^\(\s*(min|max)-width:\s*(\d+)px\s*\)$/).exec(part.trim());
        if (!m) {
            return false;
        }
        const n = Number(m[2]);
        return m[1] === 'min' ? n <= 1440 : n >= 1440;
    });
}

function applies(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        const at = p as AtRule;
        if (at.type === 'atrule' && !(at.name === 'media' && desktopMedia(at.params))) {
            return false;
        }
    }
    return true;
}

type FlatDecl = {prop: string; value: string; important: boolean};
type FlatRule = {sheet: string; selector: string; selectors: string[]; decls: FlatDecl[]};

function flatten(sheet: string, css: string): FlatRule[] {
    const out: FlatRule[] = [];
    postcss.parse(css).walkRules((rule) => {
        if (!applies(rule)) {
            return;
        }
        const decls: FlatDecl[] = [];
        rule.walkDecls((d) => {
            if (d.parent === rule) {
                decls.push({prop: d.prop, value: d.value, important: Boolean(d.important)});
            }
        });
        if (decls.length) {
            out.push({sheet, selector: rule.selector, selectors: rule.selectors.map(toStateClasses), decls});
        }
    });
    return out;
}

// Load order: Bootstrap (styles.scss imports it first), then the app bundle.
const VENDOR = flatten('bootstrap', vendorCss);
const BUNDLE = flatten('styles.scss', bundleCss);
const ALL = [...VENDOR, ...BUNDLE];

type Hit = {sheet: string; selector: string; prop: string; value: string; important: boolean; spec: Spec; order: number};

// Every declaration of `props` from rules matching `el`, in rank order (winner last).
function cascade(rules: FlatRule[], el: Element, props: string[]): Hit[] {
    const hits: Hit[] = [];
    let order = 0;
    for (const rule of rules) {
        const matching = rule.selectors.filter((s) => safeMatches(el, s));
        if (!matching.length) {
            order += rule.decls.length;
            continue;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop() as Spec;
        for (const d of rule.decls) {
            if (props.includes(d.prop)) {
                hits.push({sheet: rule.sheet, selector: rule.selector, prop: d.prop, value: d.value, important: d.important, spec, order});
            }
            order++;
        }
    }
    return hits.sort((x, y) => (Number(x.important) - Number(y.important)) || cmpSpec(x.spec, y.spec) || (x.order - y.order));
}

const top = (el: Element, props: string[]) => cascade(ALL, el, props).pop();
const winner = (el: Element, props: string[]) => top(el, props)?.value;
const background = (el: Element) => winner(el, ['background', 'background-color']);
const color = (el: Element) => winner(el, ['color']);

// Top-level whitespace split, keeping var()/calc() groups whole.
const tokens = (v: string) => v.trim().split(/\s+(?![^(]*\))/);

function borderColor(el: Element): string | undefined {
    const h = top(el, ['border', 'border-color']);
    if (!h) {
        return undefined;
    }
    return h.prop === 'border' ? tokens(h.value).pop() : h.value;
}

function mount(html: string, pick: string): HTMLElement {
    document.body.innerHTML = html;
    const el = document.querySelector<HTMLElement>(pick);
    if (!el) {
        throw new Error(`no element for ${pick}`);
    }
    return el;
}

// One rendered button. `state` is a space-separated list of state classes (is-hover, is-focus, is-active,
// is-focus-visible) and/or real classes (active, disabled). `attr` adds attributes (e.g. disabled).
// `fieldset` wraps the button in <fieldset disabled>. The button sits in .app__body like the real app.
function btn(cls: string, state = '', opts: {attr?: string; fieldset?: boolean; appBody?: boolean} = {}): HTMLElement {
    const b = `<button id="b" class="btn ${cls} ${state}" ${opts.attr ?? ''}>x</button>`;
    const inner = opts.fieldset ? `<fieldset disabled>${b}</fieldset>` : b;
    const wrapped = opts.appBody === false ? inner : `<div class="app__body">${inner}</div>`;
    return mount(wrapped, '#b');
}

// ---- 2. cascade: sizes and type ---------------------------------------------------------------

describe('3b.4.18 cascade: sizes and type win over Bootstrap 3', () => {
    test.each([
        ['', 'var(--sp-control-height-32)', '14px'],
        ['btn-xs', 'var(--sp-control-height-24)', '12px'],
        ['btn-sm', 'var(--sp-control-height-32)', '14px'],
        ['btn-lg', '48px', '16px'],
    ])('.btn %s: height %s, font-size %s, weight 500, radius 4', (size, height, fontSize) => {
        const el = btn(`btn-primary ${size}`);
        expect(winner(el, ['height'])).toBe(height);
        expect(winner(el, ['font-size'])).toBe(fontSize);
        expect(winner(el, ['font-weight'])).toBe('500');
        expect(winner(el, ['border-radius'])).toBe('var(--sp-radius-4)');
        expect(winner(el, ['transition'])).toBe('background-color var(--sp-duration) var(--sp-ease)');
    });

    test('non-vacuous: Bootstrap .btn-sm font-size 12px matches and loses', () => {
        const hits = cascade(ALL, btn('btn-primary btn-sm'), ['font-size']);
        expect(hits.some((h) => h.sheet === 'bootstrap' && h.value === '12px')).toBe(true);
        expect(hits[hits.length - 1].value).toBe('14px');
    });
});

// ---- 3. cascade: every state per variant --------------------------------------------------------

describe('3b.4.18 cascade: primary in every state', () => {
    test('non-vacuous: Bootstrap .btn-primary rules match the rendered button', () => {
        const hits = cascade(ALL, btn('btn-primary', 'is-active is-focus'), ['background-color']);
        expect(hits.some((h) => h.sheet === 'bootstrap' && (/btn-primary/).test(h.selector))).toBe(true);
    });

    test.each([
        ['rest', '', 'var(--sp-primary)'],
        ['hover', 'is-hover', 'var(--sp-button-hover)'],
        ['focus', 'is-focus', 'var(--sp-button-pressed)'],
        ['active', 'is-active', 'var(--sp-button-pressed)'],
        [':active:focus', 'is-active is-focus', 'var(--sp-button-pressed)'],
        [':active:hover', 'is-active is-hover', 'var(--sp-button-pressed)'],
        ['.active', 'active', 'var(--sp-primary)'],
        ['.active:hover', 'active is-hover', 'var(--sp-button-hover)'],
        ['.active:focus', 'active is-focus', 'var(--sp-button-pressed)'],
        ['.disabled class', 'disabled', 'var(--sp-primary)'],
        ['.disabled:hover', 'disabled is-hover', 'var(--sp-button-hover)'],
        ['.disabled:focus', 'disabled is-focus', 'var(--sp-button-pressed)'],
    ])('%s: background %s, text --sp-primary-text', (_name, state, bg) => {
        const el = btn('btn-primary', state);
        expect(top(el, ['background', 'background-color'])?.sheet).toBe('styles.scss');
        expect(background(el)).toBe(bg);
        expect(color(el)).toBe('var(--sp-primary-text)');
    });

    test.each([
        ['[disabled]', '', {attr: 'disabled'}],
        ['[disabled]:hover', 'is-hover', {attr: 'disabled'}],
        ['[disabled]:focus', 'is-focus', {attr: 'disabled'}],
        ['[disabled]:active', 'is-active', {attr: 'disabled'}],
        ['fieldset[disabled]', '', {fieldset: true}],
        ['fieldset[disabled] :hover', 'is-hover', {fieldset: true}],
    ])('%s: disabled tint, --sp-text-disabled, opacity 1', (_name, state, opts) => {
        const el = btn('btn-primary', state, opts);
        expect(el.matches(':disabled')).toBe(true);
        expect(top(el, ['background', 'background-color'])?.sheet).toBe('styles.scss');
        expect(background(el)).toBe('rgba(var(--center-channel-color-rgb), 0.08)');
        expect(color(el)).toBe('var(--sp-text-disabled)');
        expect(winner(el, ['opacity'])).toBe('1');
    });
});

// Bootstrap's `fieldset[disabled] .btn-primary:focus` (0,3,1) outranks our `.btn.btn-primary:disabled` (0,3,0), so a
// focused button in a disabled fieldset would get Bootstrap #337ab7. It is unreachable: disabled controls cannot
// take focus. This pins that premise (and documents the specificity gap).
describe('3b.4.18 cascade: disabled-fieldset :focus is unreachable', () => {
    test('a button in <fieldset disabled> cannot be focused', () => {
        const el = btn('btn-primary', '', {fieldset: true});
        el.focus();
        expect(document.activeElement).not.toBe(el);
    });

    test('a [disabled] button cannot be focused', () => {
        const el = btn('btn-primary', '', {attr: 'disabled'});
        el.focus();
        expect(document.activeElement).not.toBe(el);
    });

    test('specificity gap: Bootstrap would win only on the unreachable fieldset[disabled] :focus state', () => {
        expect(top(btn('btn-primary', 'is-focus', {fieldset: true}), ['background', 'background-color'])?.sheet).toBe('bootstrap');
    });
});

describe('3b.4.18 cascade: secondary in every state', () => {
    test.each([
        ['rest', '', 'transparent'],
        ['hover', 'is-hover', 'var(--sp-ghost-hover)'],
        ['active', 'is-active', 'var(--sp-ghost-hover)'],
        [':active:focus', 'is-active is-focus', 'var(--sp-ghost-hover)'],
        ['.active', 'active', 'transparent'],
        ['.disabled class', 'disabled', 'transparent'],
    ])('%s: background %s, border --sp-border, text --sp-primary', (_name, state, bg) => {
        const el = btn('btn-secondary', state);
        expect(background(el)).toBe(bg);
        expect(borderColor(el)).toBe('var(--sp-border)');
        expect(color(el)).toBe('var(--sp-link)');
    });

    test('focus: text stays --sp-primary (Bootstrap .btn:focus #333 loses)', () => {
        const el = btn('btn-secondary', 'is-focus');
        const hits = cascade(ALL, el, ['color']);
        expect(hits.some((h) => h.sheet === 'bootstrap')).toBe(true);
        expect(color(el)).toBe('var(--sp-link)');
    });

    test.each([
        ['[disabled]', '', {attr: 'disabled'}],
        ['[disabled]:hover', 'is-hover', {attr: 'disabled'}],
        ['[disabled]:active', 'is-active', {attr: 'disabled'}],
        ['fieldset[disabled]', '', {fieldset: true}],
    ])('%s: transparent, --sp-border, --sp-text-disabled', (_name, state, opts) => {
        const el = btn('btn-secondary', state, opts);
        expect(background(el)).toBe('transparent');
        expect(borderColor(el)).toBe('var(--sp-border)');
        expect(color(el)).toBe('var(--sp-text-disabled)');
    });
});

describe('3b.4.18 cascade: tertiary in every state', () => {
    test.each([
        ['rest', '', 'rgba(var(--button-bg-rgb), 0.08)'],
        ['hover', 'is-hover', 'rgb(var(--button-bg-rgb), 0.12)'],
        ['active', 'is-active', 'rgb(var(--button-bg-rgb), 0.16)'],
        ['focus', 'is-focus', 'rgba(var(--button-bg-rgb), 0.08)'],
        ['.active', 'active', 'rgba(var(--button-bg-rgb), 0.08)'],
    ])('%s: background %s, text --sp-primary', (_name, state, bg) => {
        const el = btn('btn-tertiary', state);
        expect(background(el)).toBe(bg);
        expect(color(el)).toBe('var(--sp-link)');
    });

    test.each([
        ['[disabled]', '', {attr: 'disabled'}],
        ['[disabled]:hover', 'is-hover', {attr: 'disabled'}],
        ['fieldset[disabled]', '', {fieldset: true}],
    ])('%s: disabled tint, --sp-text-disabled', (_name, state, opts) => {
        const el = btn('btn-tertiary', state, opts);
        expect(background(el)).toBe('rgba(var(--center-channel-color-rgb), 0.08)');
        expect(color(el)).toBe('var(--sp-text-disabled)');
    });
});

// ---- 4. focus ring --------------------------------------------------------------------------------

describe('3b.4.18 focus ring is visible', () => {
    // A keyboard-focused element matches both :focus and :focus-visible.
    test.each(['btn-primary', 'btn-secondary', 'btn-tertiary', 'btn-danger', 'btn-secondary btn-danger', 'btn-tertiary btn-danger', 'btn-quaternary', 'btn-link', 'btn-icon'])(
        '.btn.%s :focus-visible: box-shadow 0 0 0 2px var(--sp-focus), nothing later cancels it',
        (cls) => {
            const el = btn(cls, 'is-focus is-focus-visible');
            const hits = cascade(ALL, el, ['box-shadow']);
            const w = hits[hits.length - 1];
            expect(w.value).toBe('0 0 0 2px var(--sp-focus)');
            expect(w.important).toBe(false);
            expect(hits.some((h) => h.important)).toBe(false);
        },
    );

    test('ring survives a held key (:focus-visible + :active)', () => {
        expect(winner(btn('btn-primary', 'is-focus is-focus-visible is-active'), ['box-shadow'])).toBe('0 0 0 2px var(--sp-focus)');
    });

    test('ring survives .a11y--active (keyboard navigation class)', () => {
        expect(winner(btn('btn-primary a11y--active', 'is-focus is-focus-visible'), ['box-shadow'])).toBe('0 0 0 2px var(--sp-focus)');
    });

    test('mouse focus (no :focus-visible) draws no ring', () => {
        expect(winner(btn('btn-primary', 'is-focus'), ['box-shadow'])).toBe('none');
    });

    test('outline: none !important on .btn does not hide the ring (ring is box-shadow, not outline)', () => {
        const el = btn('btn-primary', 'is-focus is-focus-visible');
        const o = top(el, ['outline']);
        expect(o?.value).toBe('none');
        expect(o?.important).toBe(true);
        expect(winner(el, ['box-shadow'])).toContain('var(--sp-focus)');
    });
});

// ---- 5. danger in the cascade -----------------------------------------------------------------

// Every danger variant is rendered inside .app__body (as in the app) and outside it.
const WHERE: Array<[string, boolean]> = [['inside .app__body', true], ['outside .app__body', false]];
const STATES: Array<[string, string]> = [['rest', ''], ['hover', 'is-hover'], ['focus', 'is-focus'], ['active', 'is-active']];
const cases = <T>(bg: Record<string, T>) => WHERE.flatMap(([where, appBody]) => STATES.map(([name, state]) => [where, name, state, appBody, bg[name]] as const));

describe('3b.4.18 cascade: danger keeps its colours', () => {
    test('the .app__body white-text rule skips outlined and tertiary danger (compiled selectors)', () => {
        const white = 'rgb(255, 255, 255)';
        expect(resolved(buttonsCss, '.app__body .btn.btn-danger:not(.btn-secondary):not(.btn-tertiary)').color).toBe(white);
        for (const st of [':hover', '.btn-force-hover', ':focus', '.btn-force-focus', ':active', '.btn-force-active']) {
            expect(resolved(buttonsCss, `.app__body .btn.btn-danger:not(.btn-secondary):not(.btn-tertiary)${st}`).color).toBe(white);
        }
        expect(declsFor(buttonsCss, '.app__body .btn.btn-danger')).toEqual([]);
    });

    test.each(cases({
        rest: 'var(--error-text)',
        hover: 'color-mix(in srgb, var(--error-text) 90%, #000)',
        focus: 'color-mix(in srgb, var(--error-text) 80%, #000)',
        active: 'color-mix(in srgb, var(--error-text) 80%, #000)',
    }))('solid .btn-danger %s, %s: own background and white text', (_where, _name, state, appBody, bg) => {
        const el = btn('btn-danger', state, {appBody});
        expect(background(el)).toBe(bg);
        expect(color(el)).toBe('rgb(255, 255, 255)');
    });

    test.each(cases({
        rest: 'transparent',
        hover: 'rgba(var(--error-text-color-rgb), 0.08)',
        focus: 'rgba(var(--error-text-color-rgb), 0.16)',
        active: 'rgba(var(--error-text-color-rgb), 0.16)',
    }))('outlined .btn-secondary.btn-danger %s, %s: own background, border currentColor, text --error-text', (_where, _name, state, appBody, bg) => {
        const el = btn('btn-secondary btn-danger', state, {appBody});
        expect(background(el)).toBe(bg);
        expect(borderColor(el)).toBe('currentColor');
        expect(color(el)).toBe('var(--error-text)');
    });

    test.each(cases({
        rest: 'rgba(var(--error-text-color-rgb), 0.08)',
        hover: 'rgba(var(--error-text-color-rgb), 0.12)',
        focus: 'rgba(var(--error-text-color-rgb), 0.16)',
        active: 'rgba(var(--error-text-color-rgb), 0.16)',
    }))('.btn-tertiary.btn-danger %s, %s: own tint, text --error-text (not white, not --sp-primary)', (_where, _name, state, appBody, bg) => {
        const el = btn('btn-tertiary btn-danger', state, {appBody});
        expect(background(el)).toBe(bg);
        expect(color(el)).toBe('var(--error-text)');
    });
});

// ---- 6. out-of-scope classes in the cascade ---------------------------------------------------

describe('3b.4.18 cascade: out-of-scope classes', () => {
    test('.btn-link keeps its auto height and link colour; :disabled turns --sp-text-disabled', () => {
        const el = btn('btn-link');
        expect(winner(el, ['height'])).toBe('auto');
        expect(color(el)).toBe('var(--sp-link)');
        expect(color(btn('btn-link', '', {attr: 'disabled'}))).toBe('var(--sp-text-disabled)');
    });

    test('.btn-icon is a square of the 32px control height and its icon colour', () => {
        const el = btn('btn-icon');
        expect(winner(el, ['width'])).toBe('var(--sp-control-height-32)');
        expect(color(el)).toBe('rgba(var(--center-channel-color-rgb), var(--icon-opacity))');
    });

    test('.btn-quaternary and .btn-transparent keep their backgrounds', () => {
        expect(background(btn('btn-quaternary'))).toBe('transparent');
        expect(background(btn('btn-transparent', 'is-hover'))).toBe('var(--button-bg)');
    });
});

// ---- 7. token rule on added lines (ADR-053) -----------------------------------------------------

describe('3b.4.18 added declarations follow the token rule', () => {
    const ADDED: Array<[string, string, string]> = [
        ['buttons', '.btn', 'height'],
        ['buttons', '.btn', 'border-radius'],
        ['buttons', '.btn', 'transition'],
        ['buttons', '.btn:focus-visible', 'box-shadow'],
        ['buttons', '.btn.btn-xs', 'height'],
        ['buttons', '.btn.btn-sm', 'height'],
        ['buttons', '.btn.btn-link:disabled', 'color'],
        ['buttons', '.btn.btn-primary', 'background-color'],
        ['buttons', '.btn.btn-primary', 'color'],
        ['buttons', '.btn.btn-primary:hover', 'background-color'],
        ['buttons', '.btn.btn-primary:active', 'background-color'],
        ['buttons', '.btn.btn-primary:disabled', 'color'],
        ['buttons', '.btn.btn-secondary', 'border'],
        ['buttons', '.btn.btn-secondary', 'color'],
        ['buttons', '.btn.btn-secondary:disabled', 'border-color'],
        ['buttons', '.btn.btn-secondary:disabled', 'color'],
        ['buttons', '.btn.btn-secondary:hover', 'background-color'],
        ['buttons', '.btn.btn-secondary:active', 'background-color'],
        ['buttons', '.btn.btn-tertiary', 'color'],
        ['buttons', '.btn.btn-tertiary:disabled', 'color'],
        ['threading', '.Button', 'border-radius'],
        ['threading', '.Button', 'transition'],
        ['threading', '.Button.ReplyButton', 'height'],
        ['threading', '.Button.FollowButton', 'height'],
        ['threading', '.Button:disabled', 'color'],
        ['threading', '.Button.Button___large.Button___icon', 'width'],
        ['threading', '.Button.Button___large.Button___icon', 'height'],
    ];
    const CSS_BY_FILE: Record<string, string> = {buttons: buttonsCss, threading: threadingCss};

    test.each(ADDED)('%s %s { %s } exists and has no violations', (file, sel, prop) => {
        const decls: Decl[] = declsFor(CSS_BY_FILE[file], sel).filter((d) => d.prop === prop);
        expect(decls.length).toBeGreaterThan(0);
        expect(tokenViolations(decls)).toEqual([]);
    });
});

describe('3b.8.6 compass destructive danger text (ADR-068)', () => {
    const compiled = compileScss(BUTTONS_FILE);
    const BASE = '[class*=_button--destructive_]:not([class*=_button--emphasis-primary_]):not([class*=_button--appearance-inverted_]):not(:disabled):not([class*=_button--disabled_])';
    const DIM = `${BASE}[class*=_button--emphasis-dim_]:is(:hover, :focus-visible, :active)`;

    test('base rule excludes primary emphasis (filled keeps white), inverted appearance and disabled', () => {
        expect(compiled).toContain(`${BASE} {`);
    });

    test('base rule sets only --button-fg to --sp-danger-text, not color', () => {
        const decls = declsFor(compiled, BASE);
        expect(decls).toEqual([{prop: '--button-fg', value: 'var(--sp-danger-text)'}]);
    });

    test('dim destructive hover/focus-visible/active also sets --button-fg only', () => {
        expect(compiled).toContain(`${DIM} {`);
        expect(declsFor(compiled, DIM)).toEqual([{prop: '--button-fg', value: 'var(--sp-danger-text)'}]);
    });

    test('rules are at the end of the file so earlier line pins hold', () => {
        const scss = fs.readFileSync(BUTTONS_FILE, 'utf8');
        expect(scss.lastIndexOf('_button--destructive_')).toBeGreaterThan(scss.indexOf('.fa {'));
    });

    const lin = (c: number) => {
        const v = c / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    const lum = (h: string) => {
        const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
        return (0.2126 * lin(r)) + (0.7152 * lin(g)) + (0.0722 * lin(b));
    };
    const ratio = (a: string, b: string) => {
        const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
    };
    const tokens = fs.readFileSync(TOKENS_FILE, 'utf8');
    const THEMES = Preferences.THEMES as Record<string, Record<string, string>>;

    test.each(['sticky_pigeon_light', 'sticky_pigeon_dark'])('--sp-danger-text on --sp-panel-bg in %s is at least 4.5:1', (name) => {
        const dark = name.endsWith('dark');
        const block = dark ? tokens.slice(tokens.indexOf('html[data-sp-theme="dark"]'), tokens.indexOf('html[data-sp-theme="custom-light"]')) : tokens.slice(0, tokens.indexOf('html[data-sp-theme="dark"]'));
        const danger = (/--sp-danger-text:\s*(#[0-9A-Fa-f]{6})/).exec(block);
        expect(danger).not.toBeNull();
        expect(ratio(danger![1], THEMES[name].centerChannelBg)).toBeGreaterThanOrEqual(4.5);
    });
});
