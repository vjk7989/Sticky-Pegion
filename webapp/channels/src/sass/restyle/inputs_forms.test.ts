// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';
import React from 'react';

import Input, {SIZE} from 'components/widgets/inputs/input/input';

import {fireEvent, renderWithContext} from 'tests/react_testing_utils';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';

// 3b.4.19: inputs and forms (docs/plans/phase-3b-restyle.md §2 row 3b.4.19, §1, §8.9).
// Section 1 reads the compiled partials. The cascade sections compile the whole app stylesheet (styles.scss without
// its two `~` vendor imports), put Bootstrap 3 in front and the widget input.scss behind, mount real markup in jsdom,
// match every rule with element.matches and rank by !important, specificity and load order. jsdom has no real
// :hover/:focus/:focus-visible/:focus-within, so those pseudo-classes become classes of the same specificity.

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const widgets = path.join(srcDir, 'components', 'widgets', 'inputs');
const STYLES_FILE = path.join(sassDir, 'styles.scss');

function vendorFile(rel: string): string {
    const file = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', rel)).find((f) => fs.existsSync(f));
    if (!file) {
        throw new Error(`${rel} not found`);
    }
    return file;
}

// styles.scss without the two `~` vendor imports sass cannot resolve (Bootstrap is added back as vendorCss).
function compileBundle(): string {
    const sass = require(vendorFile(path.join('sass', 'sass.node.js')));
    const source = fs.readFileSync(STYLES_FILE, 'utf8').replace(/@import '~[^']+';/g, '');
    return sass.compileString(source, {
        loadPaths: [sassDir, srcDir],
        url: new URL(`file:///${STYLES_FILE.replace(/\\/g, '/')}`),
        quietDeps: true,
        logger: sass.Logger.silent,
    }).css;
}

const inputsCss = compileScss(path.join(sassDir, 'components', '_inputs.scss'));
const formsCss = compileScss(path.join(sassDir, 'components', '_forms.scss'));
const inputCss = compileScss(path.join(widgets, 'input', 'input.scss'));
const urlCss = compileScss(path.join(widgets, 'url_input', 'url_input.scss'));
const passwordCss = compileScss(path.join(widgets, 'password_input', 'password_input.scss'));
const tokensCss = compileScss(path.join(sassDir, 'base', '_sp_tokens.scss'));
const bundleCss = compileBundle();
const vendorCss = fs.readFileSync(vendorFile(path.join('bootstrap', 'dist', 'css', 'bootstrap.css')), 'utf8');

function get(css: string, selector: string, prop: string): string | undefined {
    return declsFor(css, selector).filter((d) => d.prop === prop).pop()?.value;
}

// ---- 1. exact compiled tokens per AC selector -------------------------------------------------

describe('3b.4.19 inputs and forms', () => {
    test('.form-control: height 32 (40 large), radius 4', () => {
        expect(get(inputsCss, '.form-control', 'height')).toBe('var(--sp-control-height-32)');
        expect(get(inputsCss, '.form-control.form-control--lg', 'height')).toBe('var(--sp-control-height-40)');
        expect(get(inputsCss, '.form-control', 'border-radius')).toBe('var(--sp-radius-4)');
    });

    test('.app__body .form-control: transparent, border, hover, focus, text, transition', () => {
        const s = '.app__body .form-control';
        expect(get(formsCss, s, 'background')).toBe('transparent');
        expect(get(formsCss, s, 'border-color')).toBe('var(--sp-border)');
        expect(get(formsCss, s, 'border-radius')).toBe('var(--sp-radius-4)');
        expect(get(formsCss, s, 'box-shadow')).toBe('none');
        expect(get(formsCss, s, 'color')).toBe('var(--sp-text-caption)');
        expect(get(formsCss, s, 'font-size')).toBe('var(--sp-font-size-14)');
        expect(get(formsCss, s, 'transition')).toBe('border-color var(--sp-duration) var(--sp-ease)');
        expect(get(formsCss, `${s}:hover`, 'border-color')).toBe('rgba(var(--sp-text-base-rgb), 0.16)');
        expect(get(formsCss, `${s}:focus`, 'border-color')).toBe('var(--sp-focus)');
        expect(get(formsCss, `${s}:focus`, 'box-shadow')).toBe('none');
        expect(get(formsCss, `${s}[disabled]`, 'color')).toBe('var(--sp-text-disabled)');
        expect(get(formsCss, `${s}[readonly]`, 'color')).toBe('var(--sp-text-caption)');
    });

    test('placeholder, label, checked controls, keyboard focus', () => {
        expect(get(formsCss, '.form-control::placeholder', 'color')).toBe('var(--sp-text-placeholder)');
        expect(get(formsCss, '.form-group .control-label', 'font-size')).toBe('var(--sp-font-size-12)');
        expect(get(formsCss, '.form-group .control-label', 'font-weight')).toBe('500');
        expect(get(formsCss, '.form-group .control-label', 'color')).toBe('var(--sp-text-secondary)');
        for (const t of ['checkbox', 'radio']) {
            expect(get(formsCss, `input[type=${t}]`, 'accent-color')).toBe('var(--sp-primary)');
            expect(get(formsCss, `input[type=${t}]:focus-visible`, 'outline')).toBe('2px solid var(--sp-focus)');
            expect(get(formsCss, `input[type=${t}]:focus-visible`, 'outline-offset')).toBe('2px');
        }
        expect(get(formsCss, '.has-error .control-label', 'color')).toBe('var(--error-text)');
    });

    test('.app__body .has-error .form-control: rest and hover --error-text, focus --sp-focus', () => {
        const s = '.app__body .has-error .form-control';
        expect(get(formsCss, s, 'border-color')).toBe('var(--error-text)');
        expect(get(formsCss, `${s}:hover`, 'border-color')).toBe('var(--error-text)');
        expect(get(formsCss, `${s}:focus`, 'border-color')).toBe('var(--sp-focus)');
        expect(tokenViolations([...declsFor(formsCss, s), ...declsFor(formsCss, `${s}:hover`), ...declsFor(formsCss, `${s}:focus`)])).toEqual([]);
    });

    test('.form-control[readonly] is a compound selector (not the old descendant `.form-control [readonly]`)', () => {
        expect(get(inputsCss, '.form-control[readonly]', 'background')).toBe('transparent');
        expect(get(inputsCss, '.form-control[readonly]', 'cursor')).toBe('auto');
        expect(declsFor(inputsCss, '.form-control [readonly]')).toEqual([]);
    });

    test.each([
        ['::-webkit-input-placeholder'],
        ['::-moz-placeholder'],
        [':-ms-input-placeholder'],
        [':-moz-placeholder'],
    ])('vendor placeholder %s: --sp-text-placeholder at opacity 1', (sel) => {
        expect(get(inputsCss, sel, 'color')).toBe('var(--sp-text-placeholder)');
        expect(get(inputsCss, sel, 'opacity')).toBe('1');
    });

    test.each([
        ['.app__body .form-control::-moz-placeholder'],
        ['.app__body .form-control:-moz-placeholder'],
    ])('%s: --sp-text-placeholder at opacity 1, no !important inherit', (sel) => {
        expect(get(formsCss, sel, 'color')).toBe('var(--sp-text-placeholder)');
        expect(get(formsCss, sel, 'opacity')).toBe('1');
    });

    test('placeholder selector targets the input itself (&::placeholder), not a descendant', () => {
        expect(declsFor(formsCss, '.form-control::placeholder').length).toBeGreaterThan(0);
        expect(formsCss).not.toMatch(/\.form-control\s+::placeholder/);
        expect(get(inputCss, '.Input_container .Input::placeholder', 'color')).toBe('var(--sp-text-placeholder)');
        expect(inputCss).not.toMatch(/\.Input\s+::placeholder/);
    });

    test('disabled: --sp-text-disabled, transparent background (no #f9f9f9 / white alpha)', () => {
        expect(get(inputsCss, '.form-control[disabled]', 'color')).toBe('var(--sp-text-disabled)');
        expect(get(inputsCss, 'fieldset[disabled] .form-control', 'color')).toBe('var(--sp-text-disabled)');
        expect(get(inputsCss, 'fieldset[disabled] .form-control', 'background')).toBe('transparent');
        expect(get(formsCss, 'fieldset[disabled] .form-control', 'background-color')).toBe('transparent');
        expect(get(formsCss, '.form-control[readonly]', 'background-color')).toBe('transparent');
        expect(get(formsCss, '.backstage-form .form-control[disabled]', 'color')).toBe('var(--sp-text-disabled)');
        expect(get(formsCss, '.backstage-form .form-control[disabled]', 'background-color')).toBe('transparent');
        expect(formsCss).not.toMatch(/#f9f9f9/i);
    });

    test('widget Input: fieldset border states, legend label, text, error, disabled', () => {
        const f = '.Input_container .Input_fieldset';
        expect(get(inputCss, f, 'border')).toBe('1px solid var(--sp-border)');
        expect(get(inputCss, f, 'border-radius')).toBe('var(--sp-radius-4)');
        expect(get(inputCss, f, 'background')).toBe('transparent');
        expect(get(inputCss, f, 'transition')).toBe('border-color var(--sp-duration) var(--sp-ease)');
        expect(get(inputCss, `${f}:hover`, 'border-color')).toBe('rgba(var(--sp-text-base-rgb), 0.16)');
        expect(get(inputCss, `${f}:focus-within`, 'border-color')).toBe('var(--sp-focus)');
        expect(get(inputCss, `${f}:focus-within`, 'box-shadow')).toBeUndefined();
        expect(get(inputCss, `${f}:focus-within .Input_legend`, 'color')).toBe('var(--sp-link)');
        expect(get(inputCss, '.Input_container .Input:not(textarea)', 'height')).toBe('calc(var(--sp-control-height-32) - 2px)');
        expect(get(inputCss, '.Input_container .Input.large:not(textarea)', 'height')).toBe('calc(var(--sp-control-height-40) - 2px)');
        expect(get(inputCss, '.Input_container .Input', 'color')).toBe('var(--sp-text-caption)');
        expect(get(inputCss, '.Input_container .Input', 'font-size')).toBe('var(--sp-font-size-14)');
        expect(get(inputCss, '.Input_container .Input.large', 'font-size')).toBeUndefined();
        expect(get(inputCss, '.Input_container .Input_legend', 'font-size')).toBe('var(--sp-font-size-12)');
        expect(get(inputCss, '.Input_container .Input_legend', 'font-weight')).toBe('500');
        expect(get(inputCss, '.Input_container .Input_legend', 'color')).toBe('var(--sp-text-secondary)');
        expect(get(inputCss, '.Input_container .Input_legend', 'background-color')).toBe('var(--sp-panel-bg)');
        expect(get(inputCss, '.Input_container .Input_fieldset___error', 'border-color')).toBe('var(--error-text)');
        expect(get(inputCss, '.Input_container .Input_fieldset___error', 'color')).toBe('var(--sp-danger-text)');
        expect(get(inputCss, '.Input_container .Input_wrapper .form-control[disabled]', 'color')).toBe('var(--sp-text-disabled)');
        expect(get(inputCss, '.Input_container .Input_wrapper .form-control[disabled]', 'opacity')).toBeUndefined();
        expect(get(inputCss, '.Input_container.disabled .Input_fieldset', 'border-color')).toBe('var(--sp-border)');
        expect(get(inputCss, '.Input_container.disabled .Input_fieldset', 'background-color')).toBe('transparent');
    });

    test('url and password inputs', () => {
        const label = '.url-input-main .url-input-container .url-input-label';
        expect(get(urlCss, label, 'font-size')).toBe('var(--sp-font-size-12)');
        expect(get(urlCss, label, 'font-weight')).toBe('500');
        expect(get(urlCss, label, 'color')).toBe('var(--sp-text-secondary)');
        expect(get(urlCss, '.url-input-main .url-input-container', 'min-height')).toBe('var(--sp-control-height-32)');
        expect(get(urlCss, '.url-input-main .url-input-error', 'color')).toBe('var(--error-text)');
        expect(get(passwordCss, '.password-input .password-input-toggle', 'color')).toBe('var(--sp-text-secondary)');
        expect(get(passwordCss, '.password-input .password-input-toggle', 'background-color')).toBe('transparent');
        expect(get(passwordCss, '.password-input .password-input-toggle:disabled', 'color')).toBe('var(--sp-text-disabled)');
    });

    test('tokens used by the restyle exist with the expected values', () => {
        expect(tokenValue('--sp-control-height-32')).toBe('32px');
        expect(tokenValue('--sp-control-height-40')).toBe('40px');
        expect(tokenValue('--sp-radius-4')).toBe('4px');
        for (const t of ['--sp-border', '--sp-focus', '--sp-text-caption', '--sp-text-placeholder', '--sp-text-secondary',
            '--sp-text-disabled', '--sp-panel-bg', '--sp-primary', '--sp-text-base-rgb', '--sp-font-size-12',
            '--sp-font-size-14', '--sp-duration', '--sp-ease']) {
            expect(tokenValue(t)).toBeDefined();
        }
    });
});

// ---- token rule (ADR-053) on every selector the diff touched ----------------------------------

describe('3b.4.19 token rule (ADR-053)', () => {
    test.each([
        ['forms', formsCss, [
            '.form-group .control-label', '.form-control::placeholder', '.app__body .form-control',
            '.app__body .form-control:hover', '.app__body .form-control:focus', '.app__body .form-control[disabled]',
            '.app__body .form-control[readonly]', '.app__body .form-control::-moz-placeholder',
            '.app__body .form-control:-moz-placeholder', '.form-control[disabled]', 'fieldset[disabled] .form-control',
            '.backstage-form .form-control[disabled]', 'input[type=radio]', 'input[type=checkbox]',
            'input[type=radio]:focus-visible', 'input[type=checkbox]:focus-visible',
        ]],
        ['inputs', inputsCss, [
            '.form-control', '.form-control.form-control--lg', '.form-control[disabled]', 'fieldset[disabled] .form-control',
            '::-webkit-input-placeholder', '::-moz-placeholder', ':-ms-input-placeholder', ':-moz-placeholder',
        ]],
        ['input', inputCss, [
            '.Input_container .Input', '.Input_container .Input::placeholder', '.Input_container .Input:not(textarea)',
            '.Input_container .Input.large:not(textarea)', '.Input_container .Input_wrapper',
            '.Input_container .Input_wrapper .form-control[disabled]', '.Input_container .Input_fieldset',
            '.Input_container .Input_fieldset:hover', '.Input_container .Input_fieldset:focus-within',
            '.Input_container .Input_fieldset:focus-within .Input_legend', '.Input_container .Input_legend',
            '.Input_container.disabled .Input_fieldset',
        ]],
        ['password', passwordCss, ['.password-input .password-input-toggle', '.password-input .password-input-toggle:disabled']],
        ['url', urlCss, [
            '.url-input-main .url-input-container', '.url-input-main .url-input-container .url-input-label',
            '.url-input-main .url-input-container .url-input-editable-container .url-input-editable-wrapper .url-input-editable-path',
        ]],
    ])('%s: no banned variable, hex, literal colour or $var on the restyled selectors', (_n, css, selectors) => {
        for (const s of selectors as string[]) {
            expect(declsFor(css as string, s).length).toBeGreaterThan(0);
            expect(tokenViolations(declsFor(css as string, s))).toEqual([]);
        }
    });

    test('removed sass helpers leave no unresolved calls behind', () => {
        for (const css of [formsCss, inputsCss]) {
            expect(css).not.toMatch(/functions\.v\(|alpha-property|\bv\(/);
        }
    });

    test('font sizes on the restyled text use the --sp-font-size tokens', () => {
        expect(get(formsCss, '.app__body .form-control', 'font-size')).toMatch(/^var\(--sp-font-size-14\)$/);
        expect(get(inputCss, '.Input_container .Input_wrapper', 'font-size')).toBe('var(--sp-font-size-14)');
        expect(get(urlCss, '.url-input-main .url-input-container .url-input-editable-container .url-input-editable-wrapper .url-input-editable-path', 'font-size')).toBe('var(--sp-font-size-14)');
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

// :hover -> .is-hover, :focus-within -> .is-focus-within, :focus-visible -> .is-focus-visible, :focus -> .is-focus.
// Same specificity (one pseudo-class = one class). :disabled stays native.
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
    return p.split(/\s+and\s+/i).every((part) => {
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

// Load order: Bootstrap (styles.scss imports it first), the app bundle, then the widget's own input.scss.
const ALL = [...flatten('bootstrap', vendorCss), ...flatten('styles.scss', bundleCss), ...flatten('input.scss', inputCss)];

type Hit = {sheet: string; selector: string; prop: string; value: string; important: boolean; spec: Spec; order: number};

// Every declaration of `props` from rules matching `el`, in rank order (winner last). `pick` maps a rule selector
// to the selector matched against `el` (null = rule does not apply), so pseudo-element rules can be ranked too.
function cascade(el: Element, props: string[], pick: (sel: string) => string | null = (s) => s): Hit[] {
    const hits: Hit[] = [];
    let order = 0;
    for (const rule of ALL) {
        const matching = rule.selectors.filter((s) => {
            const m = pick(s);
            return m !== null && safeMatches(el, m);
        });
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

const top = (el: Element, props: string[]) => cascade(el, props).pop();
const winner = (el: Element, prop: string) => top(el, [prop])?.value;

// Top-level whitespace split, keeping var()/calc() groups whole.
const parts = (v: string) => v.trim().split(/\s+(?![^(]*\))/);

function borderColor(el: Element): string | undefined {
    const h = top(el, ['border', 'border-color']);
    if (!h) {
        return undefined;
    }
    return h.prop === 'border' ? parts(h.value).pop() : h.value;
}

function borderWidth(el: Element): string | undefined {
    const h = top(el, ['border', 'border-width']);
    if (!h) {
        return undefined;
    }
    return h.prop === 'border' ? parts(h.value)[0] : h.value;
}

function boxShadow(el: Element): string | undefined {
    return winner(el, 'box-shadow');
}

// Placeholder rules: every vendor form is the same pseudo-element on the input; strip it and match the host.
const PLACEHOLDER = /::?(?:-webkit-input-|-moz-|-ms-input-)?placeholder$/;
function placeholderHits(el: Element, prop: string): Hit[] {
    return cascade(el, [prop], (s) => {
        if (!PLACEHOLDER.test(s)) {
            return null;
        }
        return s.replace(PLACEHOLDER, '') || '*';
    });
}

function tokenValue(name: string): string | undefined {
    return declsFor(tokensCss, ':root').filter((d) => d.prop === name).pop()?.value;
}

// '32px' | 'var(--x)' | 'calc(var(--x) - 2px)' -> px number.
function px(v: string | undefined): number {
    if (!v) {
        return NaN;
    }
    const resolved = v.replace(/var\((--[\w-]+)\)/g, (_m, n) => tokenValue(n) ?? 'NaN');
    const calc = (/^calc\(\s*([\d.]+)px\s*([+-])\s*([\d.]+)px\s*\)$/).exec(resolved);
    if (calc) {
        return calc[2] === '-' ? Number(calc[1]) - Number(calc[3]) : Number(calc[1]) + Number(calc[3]);
    }
    const m = (/^([\d.]+)(px)?$/).exec(resolved.trim());
    return m ? Number(m[1]) : NaN;
}

// Vertical edges of a `padding`/`margin` shorthand (top, bottom).
function vertical(v: string | undefined): [number, number] {
    const p = parts(v ?? '0');
    const topV = px(p[0]);
    const bottomV = px(p[p.length >= 3 ? 2 : 0]);
    return [topV, bottomV];
}

function mount(html: string, pick: string): HTMLElement {
    document.body.innerHTML = html;
    const el = document.querySelector<HTMLElement>(pick);
    if (!el) {
        throw new Error(`no element for ${pick}`);
    }
    return el;
}

// A bootstrap-style .form-control in .app__body. `state`: is-hover / is-focus classes. `attr`: e.g. disabled.
function control(opts: {state?: string; attr?: string; tag?: string; group?: string; fieldset?: boolean; appBody?: boolean} = {}): HTMLElement {
    const tag = opts.tag ?? 'input';
    const el = tag === 'input' ? `<input id="c" class="form-control ${opts.state ?? ''}" ${opts.attr ?? ''}>` : `<${tag} id="c" class="form-control ${opts.state ?? ''}" ${opts.attr ?? ''}></${tag}>`;
    let html = opts.group === undefined ? el : `<div class="form-group ${opts.group}"><label class="control-label" id="l">L</label>${el}</div>`;
    html = opts.fieldset ? `<fieldset disabled>${html}</fieldset>` : html;
    html = opts.appBody === false ? html : `<div class="app__body">${html}</div>`;
    return mount(html, '#c');
}

afterEach(() => {
    document.body.innerHTML = '';
    document.body.className = '';
});

// ---- 2. cascade: .form-control against Bootstrap 3 ---------------------------------------------

describe('3b.4.19 cascade: .form-control states win over Bootstrap 3', () => {
    test('rest: height 32, 1px --sp-border, radius 4, transparent, no shadow, 14px caption, border transition', () => {
        const el = control();
        expect(winner(el, 'height')).toBe('var(--sp-control-height-32)');
        expect(borderColor(el)).toBe('var(--sp-border)');
        expect(borderWidth(el)).toBe('1px');
        expect(winner(el, 'border-radius')).toBe('var(--sp-radius-4)');
        expect(top(el, ['background', 'background-color'])?.value).toBe('transparent');
        expect(boxShadow(el)).toBe('none');
        expect(winner(el, 'font-size')).toBe('var(--sp-font-size-14)');
        expect(winner(el, 'color')).toBe('var(--sp-text-caption)');
        expect(winner(el, 'transition')).toContain('border-color');
        expect(winner(el, 'transition')).not.toMatch(/box-shadow/);
    });

    test('large (.form-control--lg): height 40; a sibling without the modifier stays 32', () => {
        expect(winner(control({state: 'form-control--lg'}), 'height')).toBe('var(--sp-control-height-40)');
        expect(winner(control({state: 'form-control-lg'}), 'height')).toBe('var(--sp-control-height-32)');
    });

    test('hover: border rgba(--sp-text-base-rgb, .16)', () => {
        expect(borderColor(control({state: 'is-hover'}))).toBe('rgba(var(--sp-text-base-rgb), 0.16)');
    });

    test('focus: border --sp-focus, Bootstrap box-shadow ring does not come back', () => {
        const el = control({state: 'is-focus'});
        expect(borderColor(el)).toBe('var(--sp-focus)');
        expect(boxShadow(el)).toBe('none');
        const shadows = cascade(el, ['box-shadow']);
        expect(shadows.some((h) => h.sheet === 'bootstrap' && (/rgba\(102, 175, 233/).test(h.value))).toBe(true);
        expect(shadows.pop()?.sheet).not.toBe('bootstrap');
    });

    test('hover + focus together: focus wins (--sp-focus)', () => {
        expect(borderColor(control({state: 'is-hover is-focus'}))).toBe('var(--sp-focus)');
    });

    test('keyboard focus stays visible: outline 0 is replaced by a 1px --sp-focus border', () => {
        const el = control({state: 'is-focus is-focus-visible'});
        expect(['0', 'none']).toContain(winner(el, 'outline'));
        expect(borderWidth(el)).toBe('1px');
        expect(borderColor(el)).toBe('var(--sp-focus)');
    });

    test('focus outside .app__body: Bootstrap box-shadow ring is still removed', () => {
        expect(boxShadow(control({state: 'is-focus', appBody: false}))).toBe('none');
    });

    test('disabled: --sp-text-disabled, transparent (Bootstrap #eee loses)', () => {
        const el = control({attr: 'disabled'});
        expect(winner(el, 'color')).toBe('var(--sp-text-disabled)');
        expect(top(el, ['background', 'background-color'])?.value).toBe('transparent');
        expect(winner(el, 'opacity') ?? '1').toBe('1');
    });

    test('readonly: caption colour, transparent; the _inputs.scss .form-control[readonly] rule now matches', () => {
        const el = control({attr: 'readonly'});
        expect(winner(el, 'color')).toBe('var(--sp-text-caption)');
        expect(top(el, ['background', 'background-color'])?.value).toBe('transparent');
        expect(winner(el, 'cursor')).toBe('auto');
        const hits = cascade(el, ['background', 'cursor']);
        expect(hits.some((h) => h.sheet === 'styles.scss' && h.selector.split(/,\s*/).includes('.form-control[readonly]') && h.prop === 'cursor')).toBe(true);
    });

    test('readonly on a child of .form-control (old descendant form) is not styled by that rule', () => {
        const el = mount('<div class="app__body"><div class="form-control"><input id="c" readonly></div></div>', '#c');
        expect(cascade(el, ['cursor']).some((h) => (/\.form-control \[readonly\]/).test(h.selector))).toBe(false);
    });

    test('fieldset[disabled]: --sp-text-disabled, transparent', () => {
        const el = control({fieldset: true});
        expect(winner(el, 'color')).toBe('var(--sp-text-disabled)');
        expect(top(el, ['background', 'background-color'])?.value).toBe('transparent');
    });

    test('.has-error rest: border --error-text beats Bootstrap #a94442; inset shadow gone; label --error-text', () => {
        const el = control({group: 'has-error'});
        const hits = cascade(el, ['border', 'border-color']);
        expect(hits.some((h) => h.sheet === 'bootstrap' && h.value === '#a94442')).toBe(true);
        expect(borderColor(el)).toBe('var(--error-text)');
        expect(borderWidth(el)).toBe('1px');
        expect(boxShadow(el)).toBe('none');
        const label = document.getElementById('l') as HTMLElement;
        expect(winner(label, 'color')).toBe('var(--error-text)');
    });

    test('.has-error hover: stays --error-text (beats the generic hover tint)', () => {
        const el = control({group: 'has-error', state: 'is-hover'});
        const hits = cascade(el, ['border', 'border-color']);
        expect(hits.some((h) => h.value === 'rgba(var(--sp-text-base-rgb), 0.16)')).toBe(true);
        expect(borderColor(el)).toBe('var(--error-text)');
        expect(boxShadow(el)).toBe('none');
    });

    test('.has-error focus: --sp-focus, no box-shadow (Bootstrap #843534 / #ce8483 ring does not come back)', () => {
        const el = control({group: 'has-error', state: 'is-focus'});
        const hits = cascade(el, ['border', 'border-color']);
        expect(hits.some((h) => h.sheet === 'bootstrap' && h.value === '#843534')).toBe(true);
        expect(borderColor(el)).toBe('var(--sp-focus)');
        expect(boxShadow(el)).toBe('none');
    });

    test('.has-error hover + focus: focus wins (--sp-focus)', () => {
        const el = control({group: 'has-error', state: 'is-hover is-focus'});
        expect(borderColor(el)).toBe('var(--sp-focus)');
        expect(boxShadow(el)).toBe('none');
    });

    test('.has-error disabled: border stays --error-text, text --sp-text-disabled', () => {
        const el = control({group: 'has-error', attr: 'disabled'});
        expect(borderColor(el)).toBe('var(--error-text)');
        expect(winner(el, 'color')).toBe('var(--sp-text-disabled)');
    });

    test('a .form-control outside .has-error keeps --sp-border (error rule does not leak)', () => {
        expect(borderColor(control({group: 'has-success'}))).toBe('var(--sp-border)');
    });

    test('.form-group .control-label: 12/500 --sp-text-secondary over Bootstrap label bold', () => {
        control({group: ''});
        const label = document.getElementById('l') as HTMLElement;
        expect(winner(label, 'font-size')).toBe('var(--sp-font-size-12)');
        expect(winner(label, 'font-weight')).toBe('500');
        expect(winner(label, 'color')).toBe('var(--sp-text-secondary)');
    });

    test('textarea.form-control is not clamped to 32 (Bootstrap height:auto wins)', () => {
        expect(winner(control({tag: 'textarea'}), 'height')).toBe('auto');
    });

    test('select[multiple].form-control is not clamped to 32', () => {
        expect(winner(control({tag: 'select', attr: 'multiple'}), 'height')).toBe('auto');
    });

    test('placeholder: --sp-text-placeholder at opacity 1 wins over Bootstrap #999 in every vendor form', () => {
        const el = control();
        const color = placeholderHits(el, 'color');
        expect(color.some((h) => h.sheet === 'bootstrap' && h.value === '#999')).toBe(true);
        expect(color.pop()?.value).toBe('var(--sp-text-placeholder)');
        expect(placeholderHits(el, 'opacity').pop()?.value).toBe('1');
    });
});

describe('3b.4.19 cascade: checkbox and radio', () => {
    test.each(['checkbox', 'radio'])('%s: accent --sp-primary; :focus-visible draws a 2px --sp-focus outline over outline:none', (type) => {
        const el = mount(`<div class="app__body"><input id="x" type="${type}" class="is-focus is-focus-visible"></div>`, '#x');
        expect(winner(el, 'accent-color')).toBe('var(--sp-primary)');
        expect(winner(el, 'outline')).toBe('2px solid var(--sp-focus)');
        expect(winner(el, 'outline-offset')).toBe('2px');
    });

    test.each(['checkbox', 'radio'])('%s: mouse focus (no :focus-visible) keeps outline none', (type) => {
        const el = mount(`<div class="app__body"><input id="x" type="${type}" class="is-focus"></div>`, '#x');
        expect(winner(el, 'outline')).toBe('none');
    });
});

// ---- 3. real widget Input ---------------------------------------------------------------------

function renderInput(props: React.ComponentProps<typeof Input>) {
    document.body.classList.add('app__body');
    const {container} = renderWithContext(React.createElement(Input, {name: 'n', label: 'Name', onChange: jest.fn(), ...props}));
    const q = (sel: string) => {
        const el = container.querySelector<HTMLElement>(sel);
        if (!el) {
            throw new Error(`no element for ${sel}`);
        }
        return el;
    };
    return {container, q, input: q('.Input'), fieldset: q('.Input_fieldset')};
}

function totalHeight(fieldset: HTMLElement, input: HTMLElement): number {
    const wrapper = fieldset.querySelector('.Input_wrapper') as HTMLElement;
    const [ft, fb] = vertical(winner(fieldset, 'padding'));
    const [wpt, wpb] = vertical(winner(wrapper, 'padding'));
    const [wmt, wmb] = vertical(winner(wrapper, 'margin'));
    return (2 * px(borderWidth(fieldset))) + ft + fb + wpt + wpb + wmt + wmb + px(winner(input, 'height'));
}

describe('3b.4.19 widget Input rendered', () => {
    test('medium: input calc(32 - 2px) inside a 1px fieldset = 32 total; input has no own border', () => {
        const {input, fieldset} = renderInput({});
        expect(input.classList.contains('form-control')).toBe(true);
        expect(winner(input, 'height')).toBe('calc(var(--sp-control-height-32) - 2px)');
        expect(borderWidth(input)).toBe('0');
        expect(borderWidth(fieldset)).toBe('1px');
        expect(totalHeight(fieldset, input)).toBe(32);
    });

    test('large: input calc(40 - 2px) = 40 total', () => {
        const {input, fieldset} = renderInput({inputSize: SIZE.LARGE});
        expect(input.classList.contains('large')).toBe(true);
        expect(winner(input, 'height')).toBe('calc(var(--sp-control-height-40) - 2px)');
        expect(totalHeight(fieldset, input)).toBe(40);
    });

    test('textarea widget is not clamped to the 30px input height', () => {
        const {input} = renderInput({type: 'textarea'});
        expect(input.tagName).toBe('TEXTAREA');
        expect(winner(input, 'height')).not.toMatch(/control-height/);
    });

    test('rest: fieldset 1px --sp-border, radius 4, transparent; text 14px caption; placeholder token', () => {
        const {input, fieldset} = renderInput({});
        expect(borderColor(fieldset)).toBe('var(--sp-border)');
        expect(winner(fieldset, 'border-radius')).toBe('var(--sp-radius-4)');
        expect(top(fieldset, ['background', 'background-color'])?.value).toBe('transparent');
        expect(winner(input, 'font-size')).toBe('var(--sp-font-size-14)');
        expect(winner(input, 'color')).toBe('var(--sp-text-caption)');
        expect(placeholderHits(input, 'color').pop()?.value).toBe('var(--sp-text-placeholder)');
    });

    test('hover and keyboard focus: fieldset border hover tint, then --sp-focus; no inset ring', () => {
        const {input, fieldset} = renderInput({});
        fieldset.classList.add('is-hover');
        expect(borderColor(fieldset)).toBe('rgba(var(--sp-text-base-rgb), 0.16)');
        fieldset.classList.add('is-focus-within');
        input.classList.add('is-focus', 'is-focus-visible');
        expect(borderColor(fieldset)).toBe('var(--sp-focus)');
        expect(boxShadow(fieldset)).toBeUndefined();
        expect(boxShadow(input)).toBe('none');
    });

    test('label: legend hidden at rest, floats (opacity 1, translateY(0)) once focused, 12/500 on --sp-panel-bg', () => {
        const {input, q} = renderInput({});
        let legend = q('.Input_legend');
        expect(winner(legend, 'opacity')).toBe('0');
        fireEvent.focus(input);
        legend = q('.Input_legend');
        expect(legend.classList.contains('Input_legend___focus')).toBe(true);
        expect(legend.textContent).toContain('Name');
        expect(winner(legend, 'opacity')).toBe('1');
        expect(winner(legend, 'transform')).toBe('translateY(0)');
        expect(winner(legend, 'position')).toBe('absolute');
        expect(winner(legend, 'top')).toBe('-8px');
        expect(winner(legend, 'font-size')).toBe('var(--sp-font-size-12)');
        expect(winner(legend, 'font-weight')).toBe('500');
        expect(top(legend, ['background', 'background-color'])?.value).toBe('var(--sp-panel-bg)');
    });

    test('label with a value: legend floats without focus, colour --sp-text-secondary', () => {
        const {q} = renderInput({value: 'x'});
        const legend = q('.Input_legend');
        expect(legend.classList.contains('Input_legend___focus')).toBe(true);
        expect(winner(legend, 'color')).toBe('var(--sp-text-secondary)');
    });

    test('error (customMessage type error): fieldset and message --sp-danger-text, hover keeps error', () => {
        const {fieldset, q} = renderInput({customMessage: {type: 'error', value: 'Bad'}});
        expect(fieldset.classList.contains('Input_fieldset___error')).toBe(true);
        expect(borderColor(fieldset)).toBe('var(--error-text)');
        expect(winner(q('.Input___customMessage'), 'color')).toBe('var(--sp-danger-text)');
        expect(q('.Input___customMessage').textContent).toContain('Bad');
        fieldset.classList.add('is-hover');
        expect(borderColor(fieldset)).toBe('var(--error-text)');
    });

    test('hasError prop: fieldset --error-text and legend --sp-danger-text', () => {
        const {fieldset, q} = renderInput({hasError: true, value: 'x'});
        expect(borderColor(fieldset)).toBe('var(--error-text)');
        expect(winner(q('.Input_legend'), 'color')).toBe('var(--sp-danger-text)');
    });

    test('non-error message (info) does not paint the fieldset red', () => {
        const {fieldset} = renderInput({customMessage: {type: 'info', value: 'Hint'}});
        expect(fieldset.classList.contains('Input_fieldset___error')).toBe(false);
        expect(borderColor(fieldset)).toBe('var(--sp-border)');
    });

    test('disabled: input --sp-text-disabled at full opacity, fieldset --sp-border, transparent', () => {
        const {q, input, fieldset} = renderInput({disabled: true});
        expect((input as HTMLInputElement).disabled).toBe(true);
        expect(q('.Input_container').classList.contains('disabled')).toBe(true);
        expect(winner(input, 'color')).toBe('var(--sp-text-disabled)');
        expect(winner(input, 'opacity') ?? '1').toBe('1');
        expect(borderColor(fieldset)).toBe('var(--sp-border)');
        expect(top(fieldset, ['background', 'background-color'])?.value).toBe('transparent');
    });
});
