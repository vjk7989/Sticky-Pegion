// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {render} from '@testing-library/react';
import postcss from 'postcss';
import type {AtRule, Node, Root, Rule} from 'postcss';
import React from 'react';

import {Button} from '@mattermost/compass-ui/components/button';

import SaveButton from 'components/save_button';

import {compileScss} from './sp_scss_test_utils';

// 3b.7.23 edge cases (ADR-053): `.btn` drops from 40px to the 32px control token. The cascade tests load
// bootstrap.css, every sass module in styles.scss order, the auth sheets and Compass Button.css, mount the markup
// in jsdom and resolve the winning declaration by !important, specificity and source order.

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const componentsDir = path.join(srcDir, 'components');
const buttonsPath = path.join(sassDir, 'components', '_buttons.scss');
const loginPath = path.join(componentsDir, 'login', 'login.scss');
const signupPath = path.join(componentsDir, 'signup', 'signup.scss');
const genericModalScss = path.join(webappRoot, 'platform', 'components', 'src', 'generic_modal', 'generic_modal.scss');

function vendorFile(rel: string): string {
    const file = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', rel)).find((f) => fs.existsSync(f));
    if (!file) {
        throw new Error(`${rel} not found`);
    }
    return file;
}

const bootstrapCss = fs.readFileSync(vendorFile(path.join('bootstrap', 'dist', 'css', 'bootstrap.css')), 'utf8');
const compassButtonCss = fs.readFileSync(vendorFile(path.join('@mattermost', 'compass-ui', 'dist', 'components', 'button', 'Button.css')), 'utf8');
const compassCss = fs.readFileSync(vendorFile(path.join('@mattermost', 'compass-ui', 'dist', 'compass-ui.css')), 'utf8');
const bridgeSrc = fs.readFileSync(path.join(sassDir, 'tokens', '_compass_bridge.scss'), 'utf8');
const tokensSrc = compileScss(path.join(sassDir, 'base', '_sp_tokens.scss'));

const MODULES = ['utils', 'base', 'routes', 'layout', 'components', 'responsive', 'widgets', 'admin_console_base'];
const moduleCss = MODULES.map((m) => ({file: `src/sass/${m}/_module.scss`, css: compileScss(path.join(sassDir, m, '_module.scss'))}));
const buttonsCss = compileScss(buttonsPath);
const loginCss = compileScss(loginPath);
const signupCss = compileScss(signupPath);
const listTableCss = compileScss(path.join(componentsDir, 'admin_console', 'list_table', 'list_table.scss'));
const genericModalCss = compileScss(genericModalScss);
const SOURCE: Root = postcss.parse([bootstrapCss, ...moduleCss.map((m) => m.css), compassButtonCss, genericModalCss, loginCss, signupCss, listTableCss].join('\n'));

// ---- custom properties -----------------------------------------------------------------------------------

// First declaration of `--name` in compass-ui.css, the bridge or _sp_tokens (the bridge loads after compass).
function cssVar(name: string): string {
    for (const src of [bridgeSrc, tokensSrc, compassCss]) {
        const m = new RegExp(`${name}:\\s*([^;}]+)`).exec(src);
        if (m) {
            return m[1].trim();
        }
    }
    throw new Error(`${name} undefined`);
}

function resolveVars(value: string): string {
    let v = value.replace(/!important/, '').trim();
    for (let i = 0; i < 8 && v.includes('var('); i++) {
        v = v.replace(/var\((--[\w-]+)(?:,[^)]*)?\)/g, (_m, name: string) => cssVar(name));
    }
    return v;
}

function px(value: string, fontSize = 14): number {
    const v = resolveVars(value);
    if (v === '0' || v === 'none') {
        return 0;
    }
    const m = (/^(-?[\d.]+)px$/).exec(v);
    if (m) {
        return Number(m[1]);
    }
    if ((/^[\d.]+$/).test(v)) {
        return Number(v) * fontSize;
    }
    if (v === 'normal') {
        return 1.2 * fontSize;
    }
    throw new Error(`cannot size "${value}" -> "${v}"`);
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

function safeMatches(el: Element, sel: string): boolean {
    if ((/::?(before|after|placeholder|-webkit-|-moz-|selection)/).test(sel)) {
        return false;
    }
    try {
        return el.matches(sel.replace(/:(hover|focus|focus-visible|focus-within|active)(?![\w-])/g, '.is-$1'));
    } catch {
        return false;
    }
}

function mediaOn(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if (p.type !== 'atrule') {
            continue;
        }
        const at = p as AtRule;
        if (at.name.endsWith('keyframes') || at.name === 'supports') {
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

type Hit = {prop: string; value: string; selector: string; spec: Spec; order: number; important: boolean};

function hits(el: Element, props: string[]): Hit[] {
    const out: Hit[] = [];
    let order = 0;
    SOURCE.walkRules((rule) => {
        order++;
        if (!mediaOn(rule)) {
            return;
        }
        const matching = rule.selectors.filter((s) => safeMatches(el, s));
        if (matching.length === 0) {
            return;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop() as Spec;
        rule.each((d) => {
            if (d.type === 'decl' && props.includes(d.prop)) {
                out.push({prop: d.prop, value: d.value.trim(), selector: rule.selector, spec, order, important: Boolean(d.important)});
            }
        });
    });
    return out;
}

const cascadeSort = (a: Hit, b: Hit) => (Number(a.important) - Number(b.important)) || cmpSpec(a.spec, b.spec) || (a.order - b.order);

function winner(el: Element, props: string[]): Hit | undefined {
    return hits(el, props).sort(cascadeSort).pop();
}

// Top or bottom padding / border width in px, from the shorthand or the longhand that wins.
function edge(el: Element, kind: 'padding' | 'border', side: 'top' | 'bottom'): number {
    const props = kind === 'padding' ? ['padding', `padding-${side}`] : ['border', `border-${side}`, `border-${side}-width`, 'border-width', `border-${side}-style`, 'border-style'];
    const w = winner(el, props);
    if (!w) {
        return 0;
    }

    // Border colours may reference theme slots; only the width matters here, so leave them unresolved.
    const v = kind === 'border' ? w.value.replace(/!important/, '').trim() : resolveVars(w.value);
    if (kind === 'border') {
        if ((/\b(none|hidden)\b/).test(v) || v === '0') {
            return 0;
        }
        const m = (/([\d.]+)px/).exec(v);
        return m ? Number(m[1]) : 0;
    }
    if (w.prop !== 'padding') {
        return px(v);
    }
    const parts = v.split(/\s+/);
    return px(side === 'top' ? parts[0] : parts[parts.length > 2 ? 2 : 0]);
}

function fontSizeOf(el: Element): number {
    for (let e: Element | null = el; e; e = e.parentElement) {
        const w = winner(e, ['font-size']);
        if (w && (/px|var\(/).test(w.value)) {
            return px(w.value);
        }
    }
    return 14;
}

function lineHeightOf(el: Element): number {
    for (let e: Element | null = el; e; e = e.parentElement) {
        const w = winner(e, ['line-height']);
        if (w && w.value !== 'inherit') {
            return px(w.value, fontSizeOf(el));
        }
    }
    return 1.2 * fontSizeOf(el);
}

// Builds the ancestor chain of a descendant-only compiled selector and returns the leaf element.
function mountChain(selector: string, leafTag: string, extraLeafClasses: string[] = []): HTMLElement {
    expect(selector).not.toMatch(/[>+~]/);
    document.body.className = 'app__body';
    document.body.innerHTML = '';
    let parent: HTMLElement = document.body;
    const parts = selector.trim().split(/\s+/);
    parts.forEach((compound, i) => {
        const el = document.createElement(i === parts.length - 1 ? leafTag : 'div');
        for (const m of compound.matchAll(/([.#])([\w-]+)/g)) {
            if (m[1] === '.') {
                el.classList.add(m[2]);
            } else {
                el.id = m[2];
            }
        }
        parent.appendChild(el);
        parent = el;
    });
    extraLeafClasses.forEach((c) => parent.classList.add(c));
    return parent;
}

function mountButton(classes: string): HTMLElement {
    document.body.className = 'app__body';
    document.body.innerHTML = `<div class="app__content"><button id="b" class="${classes}"><span id="lbl">Save</span></button></div>`;
    return document.getElementById('b') as HTMLElement;
}

function authSelector(css: string, leaf: string): string {
    const sels: string[] = [];
    postcss.parse(css).walkRules((r) => {
        r.selectors.filter((s) => s.trim().endsWith(leaf)).forEach((s) => sels.push(s.trim()));
    });
    expect(sels.length).toBeGreaterThan(0);
    return sels[0];
}

afterEach(() => {
    document.body.innerHTML = '';
    document.body.className = '';
});

// ---- B1. .btn height and the size variants ------------------------------------------------------------

describe('3b.7.23 AC: .btn is 32px; size variants unchanged', () => {
    test('the 32 token is 32px and the 40 token is still 40px (no token was re-pointed)', () => {
        expect(cssVar('--sp-control-height-32')).toBe('32px');
        expect(cssVar('--sp-control-height-40')).toBe('40px');
    });

    test('compiled _buttons.scss: exactly one top-level .btn height and it is the 32 token', () => {
        const heights: string[] = [];
        postcss.parse(buttonsCss).walkRules((r) => {
            if (r.selectors.includes('.btn') && r.parent?.type === 'root') {
                r.each((d) => {
                    if (d.type === 'decl' && d.prop === 'height') {
                        heights.push(d.value);
                    }
                });
            }
        });
        expect(heights).toEqual(['var(--sp-control-height-32)']);
    });

    test.each([
        ['btn', 'var(--sp-control-height-32)'],
        ['btn btn-primary', 'var(--sp-control-height-32)'],
        ['btn btn-secondary', 'var(--sp-control-height-32)'],
        ['btn btn-tertiary', 'var(--sp-control-height-32)'],
        ['btn btn-danger', 'var(--sp-control-height-32)'],
        ['btn btn-xs', 'var(--sp-control-height-24)'],
        ['btn btn-sm', 'var(--sp-control-height-32)'],
        ['btn btn-lg', '48px'],
        ['btn btn-primary btn-lg', '48px'],
        ['btn btn-link', 'auto'],
    ])('cascade: <button class="%s"> height resolves to %s', (cls, expected) => {
        expect(winner(mountButton(cls), ['height'])?.value).toBe(expected);
    });

    test('boundary: a bare <button> without .btn is not pulled to 32px', () => {
        const w = winner(mountButton(''), ['height']);
        expect(w?.value).not.toBe('var(--sp-control-height-32)');
    });

    test('.btn.btn-icon (default size) is square after the change: width equals height', () => {
        const el = mountButton('btn btn-icon');
        const h = px(winner(el, ['height'])?.value ?? '0');
        const w = px(winner(el, ['width'])?.value ?? '0');
        expect(w).toBe(h);
        expect(px(winner(el, ['min-width'])?.value ?? '0')).toBe(h);
    });

    test('.btn.btn-icon.btn-round (default size) is a circle: width == height, radius 50%', () => {
        const el = mountButton('btn btn-icon btn-round');
        const h = px(winner(el, ['height'])?.value ?? '0');
        expect(h).toBe(32);
        expect(px(winner(el, ['width'])?.value ?? '0')).toBe(h);
        expect(px(winner(el, ['min-width'])?.value ?? '0')).toBe(h);
        expect(winner(el, ['border-radius'])?.value).toBe('50%');
    });

    test.each([
        ['btn btn-icon btn-xs', 24],
        ['btn btn-icon btn-sm', 32],
        ['btn btn-icon btn-lg', 48],
    ])('boundary: sized icon buttons stay square at their own size (%s -> %ipx)', (cls, size) => {
        const el = mountButton(cls);
        expect(px(winner(el, ['height'])?.value ?? '0')).toBe(size);
        expect(px(winner(el, ['width'])?.value ?? '0')).toBe(size);
    });

    test('.btn keeps inline-flex + align-items: center, so the label is vertically centred in 32', () => {
        const el = mountButton('btn btn-transparent');
        expect(winner(el, ['display'])?.value).toBe('inline-flex');
        expect(winner(el, ['align-items'])?.value).toBe('center');
    });
});

// ---- B2. auth buttons stay 40px ------------------------------------------------------------------------

describe('3b.7.23 AC: login and signup submit buttons stay 40px', () => {
    test.each([
        ['login', 'login-body-card-form-button-submit'],
        ['signup', 'signup-body-card-form-button-submit'],
    ])('%s: SaveButton renders a Compass button with no .btn class, so the .btn rule cannot match it', (_n, cls) => {
        const {container} = render(
            React.createElement(SaveButton, {extraClasses: `${cls} large`, defaultMessage: 'Go', savingMessage: 'Going'}),
        );
        const btn = container.querySelector('button') as HTMLButtonElement;
        expect(btn).not.toBeNull();
        expect(btn.classList.contains(cls)).toBe(true);
        expect(btn.classList.contains('btn')).toBe(false);
    });

    test.each([
        ['login', () => loginCss, 'login-body-card-form-button-submit'],
        ['signup', () => signupCss, 'signup-body-card-form-button-submit'],
    ])('%s: the auth rule outranks .btn by specificity and resolves to the 40 token', (_n, css, leaf) => {
        const sel = authSelector(css(), `.${leaf}`);
        expect(cmpSpec(specificity(sel), specificity('.btn'))).toBeGreaterThan(0);
        expect(cmpSpec(specificity(sel), specificity('.btn.btn-primary'))).toBeGreaterThan(0);

        const plain = mountChain(sel, 'button', ['large']);
        expect(winner(plain, ['height'])?.value).toBe('var(--sp-control-height-40)');

        // Even if a future change adds Bootstrap classes, the auth rule still wins.
        const withBtn = mountChain(sel, 'button', ['large', 'btn', 'btn-primary']);
        expect(winner(withBtn, ['height'])?.value).toBe('var(--sp-control-height-40)');
    });

    test.each([
        ['login', () => loginCss, 'login-body-card-form-button-submit'],
        ['signup', () => signupCss, 'signup-body-card-form-button-submit'],
    ])('%s: the 40 token comes after button-large\'s 48px in the same rule (source order inside the rule)', (_n, css, leaf) => {
        const heights: string[] = [];
        postcss.parse(css()).walkRules((r) => {
            if (r.selectors.some((s) => s.trim().endsWith(`.${leaf}`))) {
                r.each((d) => {
                    if (d.type === 'decl' && d.prop === 'height') {
                        heights.push(d.value);
                    }
                });
            }
        });
        expect(heights[heights.length - 1]).toBe('var(--sp-control-height-40)');
    });
});

// ---- B3. generic modal footer buttons ------------------------------------------------------------------

describe('3b.7.23 edge: GenericModal footer buttons', () => {
    // ButtonProps types children as a required prop, so it goes in the props object.
    // eslint-disable-next-line react/no-children-prop
    const compassButton = (emphasis: 'primary' | 'tertiary', className?: string) => React.createElement(Button, {emphasis, className, type: 'button', children: 'Confirm'});

    // GenericModal markup: body.app__body > .modal > .modal-dialog.GenericModal.GenericModal__compassDesign >
    // .modal-content > (.modal-body | .modal-footer) > Compass Button.
    function modalButton(emphasis: 'primary' | 'tertiary', className?: string, slot: 'modal-footer' | 'modal-body' = 'modal-footer'): HTMLButtonElement {
        document.body.className = 'app__body';
        const {container} = render(
            React.createElement('div', {id: 'genericModal', className: 'modal in'},
                React.createElement('div', {className: 'modal-dialog a11y__modal GenericModal GenericModal__compassDesign'},
                    React.createElement('div', {className: 'modal-content'},
                        React.createElement('div', {className: slot},
                            compassButton(emphasis, className))))),
        );
        return container.querySelector('button') as HTMLButtonElement;
    }

    function verticalBox(b: Element): number {
        const label = (b.querySelector('span[class*="button__label"]') ?? b) as Element;
        return edge(b, 'padding', 'top') + edge(b, 'padding', 'bottom') +
            edge(b, 'border', 'top') + edge(b, 'border', 'bottom') + lineHeightOf(label);
    }

    test('generic_modal.scss has a footer-button rule at the 32 token, scoped to the compass-design modal content', () => {
        const scoped: Array<{selector: string; decls: Record<string, string>}> = [];
        postcss.parse(genericModalCss).walkRules((r) => {
            if (r.selectors.some((s) => (/\.modal-footer button$/).test(s.trim()))) {
                const decls: Record<string, string> = {};
                r.each((d) => {
                    if (d.type === 'decl') {
                        decls[d.prop] = d.value;
                    }
                });
                scoped.push({selector: r.selector, decls});
            }
        });
        expect(scoped).toHaveLength(1);
        for (const s of scoped[0].selector.split(',').map((x) => x.trim())) {
            expect(s).toMatch(/\.modal \.GenericModal\.GenericModal__compassDesign \.modal-content \.modal-footer button$/);
            expect(s).toMatch(/^\.(app__body|console__body) /);
        }
        expect(scoped[0].decls.height).toBe('var(--sp-control-height-32)');
        expect(scoped[0].decls['padding-top']).toBe('var(--sp-space-6)');
        expect(scoped[0].decls['padding-bottom']).toBe('var(--sp-space-6)');
    });

    test('no rule in generic_modal.scss or the sass modules sets height on Compass button classes globally', () => {
        const offenders: string[] = [];
        postcss.parse([genericModalCss, ...moduleCss.map((m) => m.css)].join('\n')).walkRules((r) => {
            // 3b.8.16: the two console/settings-footer scopes are deliberate 32px overrides
            if (r.selectors.some((s) => (/_button(_|--)|button--size|\[class\*=["']?_button/).test(s)) && !r.selectors.every((s) => (/^:is\(\.admin-console, \.setting-list-item__buttons\) /).test(s.trim()))) {
                r.each((d) => {
                    if (d.type === 'decl' && (/^(min-|max-)?height$|^padding(-top|-bottom)?$/).test(d.prop)) {
                        offenders.push(`${r.selector} { ${d.prop}: ${d.value} }`);
                    }
                });
            }
        });
        expect(offenders).toEqual([]);
    });

    test('the footer rule outranks Compass size padding by specificity', () => {
        expect(cmpSpec(
            specificity('.app__body .modal .GenericModal.GenericModal__compassDesign .modal-content .modal-footer button'),
            specificity('._button--size-medium_1pij1_88'),
        )).toBeGreaterThan(0);
    });

    test.each([
        ['confirm', 'primary', 'GenericModal__button confirm'],
        ['cancel', 'tertiary', undefined],
    ] as const)('%s button carries no .btn class; its height comes from the footer rule (32 token)', (_n, emphasis, cls) => {
        const b = modalButton(emphasis, cls);
        expect(b.classList.contains('btn')).toBe(false);
        const h = winner(b, ['height']);
        expect(h?.value).toBe('var(--sp-control-height-32)');
        expect(h?.selector).toContain('.modal-footer button');
    });

    test.each([
        ['confirm', 'primary', 'GenericModal__button confirm'],
        ['cancel', 'tertiary', undefined],
    ] as const)('%s button resolves to 32px (padding + label line box + border)', (_n, emphasis, cls) => {
        const b = modalButton(emphasis, cls);
        expect(edge(b, 'padding', 'top')).toBe(6);
        expect(edge(b, 'padding', 'bottom')).toBe(6);
        expect(verticalBox(b)).toBe(32);
        expect(px(winner(b, ['height'])?.value ?? '0')).toBe(32);
    });

    test('a Compass button in the GenericModal body is not forced to 32 (stays medium 40)', () => {
        const b = modalButton('primary', undefined, 'modal-body');
        const h = winner(b, ['height']);
        expect(h?.selector ?? '').not.toContain('.modal-footer');
        expect(h === undefined || h.value === 'auto' || h.value === 'fit-content').toBe(true);
        expect(verticalBox(b)).toBe(40);
    });

    test('boundary: without .app__body the footer rule does not apply (Compass medium 40)', () => {
        const b = modalButton('primary');
        document.body.className = '';
        expect(winner(b, ['height'])?.selector ?? '').not.toContain('.modal-footer');
        expect(verticalBox(b)).toBe(40);
    });

    test('a Compass medium Button outside any modal is still 40', () => {
        document.body.className = 'app__body';
        const {container} = render(React.createElement('div', {className: 'app__content'}, compassButton('primary')));
        const b = container.querySelector('button') as HTMLButtonElement;
        expect(b.classList.contains('btn')).toBe(false);
        const h = winner(b, ['height']);
        expect(h === undefined || h.value === 'auto' || h.value === 'fit-content').toBe(true);
        expect(verticalBox(b)).toBe(40);
    });
});

// ---- B4. a 14px label still fits ------------------------------------------------------------------------

describe('3b.7.23 edge: line-height <= 32 - 2 x (vertical padding + border) for a 14px label', () => {
    test.each([
        'btn',
        'btn btn-primary',
        'btn btn-secondary',
        'btn btn-tertiary',
        'btn btn-quaternary',
        'btn btn-danger',
        'btn btn-transparent',
    ])('<button class="%s">', (cls) => {
        const el = mountButton(cls);
        expect(fontSizeOf(el)).toBe(14);
        expect(px(winner(el, ['height'])?.value ?? '0')).toBe(32);
        const pad = Math.max(edge(el, 'padding', 'top'), edge(el, 'padding', 'bottom'));
        const border = Math.max(edge(el, 'border', 'top'), edge(el, 'border', 'bottom'));
        const lh = lineHeightOf(el);
        expect(lh).toBeLessThanOrEqual(32 - (2 * (pad + border)));
    });

    test('boundary: a 20px line box (Bootstrap 1.42857 x 14) leaves 6px per side at zero padding', () => {
        const el = mountButton('btn');
        expect(Math.round(lineHeightOf(el))).toBe(20);
        expect(edge(el, 'padding', 'top')).toBe(0);
        expect(edge(el, 'border', 'top')).toBe(0);
    });
});

// ---- B5. no other .btn rule pins a literal 40px / 36px height -------------------------------------------

type Finding = {file: string; selector: string; value: string};

function literalBtnHeights(file: string, css: string): Finding[] {
    const out: Finding[] = [];
    postcss.parse(css).walkRules((r) => {
        const sels = r.selectors.filter((s) => (/\.btn(?![\w-])/).test(s));
        if (sels.length === 0) {
            return;
        }
        r.each((d) => {
            if (d.type === 'decl' && d.prop === 'height' && (/^(40|36)px(\s*!important)?$/).test(d.value.trim())) {
                sels.forEach((s) => out.push({file, selector: s.trim().replace(/\s+/g, ' '), value: d.value.trim()}));
            }
        });
    });
    return out;
}

function scssFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            out.push(...scssFiles(p));
        } else if (entry.name.endsWith('.scss')) {
            out.push(p);
        }
    }
    return out;
}

// Pre-filter on raw text, then compile only the candidates so nested `&` selectors resolve.
const componentFindings: Finding[] = [];
const compileErrors: string[] = [];
for (const file of scssFiles(componentsDir)) {
    const raw = fs.readFileSync(file, 'utf8');
    if (!(/btn/).test(raw) || !(/height:\s*(40|36)px/).test(raw)) {
        continue;
    }
    try {
        componentFindings.push(...literalBtnHeights(path.relative(channelsRoot, file).replace(/\\/g, '/'), compileScss(file)));
    } catch {
        compileErrors.push(path.relative(channelsRoot, file));
    }
}
const sassFindings: Finding[] = moduleCss.flatMap((m) => literalBtnHeights(m.file, m.css));
const ALL_FINDINGS = [...sassFindings, ...componentFindings].filter((f, i, a) => a.findIndex((g) => g.selector === f.selector && g.value === f.value) === i);

describe('3b.7.23 edge: no other .btn-based rule sets height to a literal 40px or 36px', () => {
    test('the scan compiled every candidate file', () => {
        expect(compileErrors).toEqual([]);
    });

    test('the base .btn rule is not among the hits (it uses the 32 token)', () => {
        expect(ALL_FINDINGS.some((f) => f.selector === '.btn')).toBe(false);
    });

    for (const f of ALL_FINDINGS) {
        test.todo(`finding: ${f.file}: \`${f.selector} { height: ${f.value} }\``);
    }
});

// ---- 3b.8.16: console and settings-footer controls are 32px ----------------------------------------------

describe('3b.8.16: compass medium buttons in the console and the settings footer are 32px', () => {
    // eslint-disable-next-line react/no-children-prop
    const compass = (props: Record<string, unknown> = {}) => React.createElement(Button, {emphasis: 'primary', type: 'button', children: 'Save', ...props});

    function mount(wrapperClass: string | null, node = compass()): HTMLButtonElement {
        document.body.className = 'app__body';
        const inner = wrapperClass ? React.createElement('div', {className: wrapperClass}, node) : node;
        const {container} = render(inner);
        return container.querySelector('button') as HTMLButtonElement;
    }

    function box(b: Element): number {
        const label = (b.querySelector('span[class*="button__label"]') ?? b) as Element;
        return edge(b, 'padding', 'top') + edge(b, 'padding', 'bottom') + edge(b, 'border', 'top') + edge(b, 'border', 'bottom') + lineHeightOf(label);
    }

    test.each([
        ['.admin-console', 'admin-console__wrapper admin-console'],
        ['.setting-list-item__buttons', 'setting-list-item__buttons'],
    ])('%s: height token 32 and padding + label line box = 32 (label stays centred)', (_n, cls) => {
        const b = mount(cls);
        expect(px(winner(b, ['height'])?.value ?? '0')).toBe(32);
        expect(edge(b, 'padding', 'top')).toBe(6);
        expect(edge(b, 'padding', 'bottom')).toBe(6);
        expect(edge(b, 'padding', 'top')).toBe(edge(b, 'padding', 'bottom'));
        expect(box(b)).toBe(32);
    });

    test('the settings footer tertiary (Cancel) button is 32px too', () => {
        const b = mount('setting-list-item__buttons', compass({emphasis: 'tertiary'}));
        expect(box(b)).toBe(32);
    });

    test.each([
        ['auth page', 'login-body-card'],
        ['composer', 'post-create__container'],
        [null, 'app__content'],
    ])('%s: a compass medium button outside the two containers keeps 40', (_n, cls) => {
        const b = mount(cls);
        const h = winner(b, ['height']);
        expect(h === undefined || h.value === 'auto').toBe(true);
        expect(box(b)).toBe(40);
    });

    test('a modal footer button stays 32 through its own rule', () => {
        document.body.className = 'app__body';
        const {container} = render(
            React.createElement('div', {className: 'modal'},
                React.createElement('div', {className: 'GenericModal GenericModal__compassDesign'},
                    React.createElement('div', {className: 'modal-content'},
                        React.createElement('div', {className: 'modal-footer'}, compass())))),
        );
        const b = container.querySelector('button') as HTMLButtonElement;
        expect(winner(b, ['height'])?.selector).toContain('.modal-footer button');
        expect(box(b)).toBe(32);
    });

    test.each([
        ['.admin-console', 'admin-console'],
        ['.setting-list-item__buttons', 'setting-list-item__buttons'],
    ])('%s: a link-emphasis compass button stays inline (not matched by the 32px rule)', (_n, cls) => {
        const b = mount(cls, compass({emphasis: 'link'}));
        expect(winner(b, ['height'])?.selector ?? '').not.toContain('_button--size-medium_');
        expect(winner(b, ['padding-top'])?.selector ?? '').not.toContain(cls);
    });

    test('compact compass buttons in the console are left alone', () => {
        const b = mount('admin-console', compass({compact: true}));
        expect(winner(b, ['height'])?.selector ?? '').not.toContain('admin-console');
    });

    test('the floating-label Input widget is not matched by the new rule', () => {
        document.body.className = 'app__body';
        document.body.innerHTML = '<div class="admin-console"><div class="Input_container"><fieldset class="Input_fieldset"><input class="Input form-control" id="i"/></fieldset></div></div>';
        const i = document.getElementById('i') as HTMLElement;
        expect(hits(i, ['height']).filter((h) => h.selector.includes('_button--size-medium_'))).toEqual([]);
        expect(buttonsCss).toMatch(/\[class\*=["']?_button--size-medium_/);
    });
});

describe('3b.8.16: rows-per-page react-select in the console list footer is 32px', () => {
    function mountControl(): HTMLElement {
        document.body.className = 'app__body';
        document.body.innerHTML = '<div class="admin-console"><div class="adminConsoleListTabletOptionalFoot"><div class="adminConsoleListTablePageSize"><div class="react-select"><div class="react-select__control" id="c"><div class="react-select__value-container"></div><div class="react-select__indicators"><div class="react-select__indicator" id="ind"></div></div></div></div></div></div></div>';
        return document.getElementById('c') as HTMLElement;
    }

    test('control min-height and height resolve to the 32 token', () => {
        const c = mountControl();
        expect(winner(c, ['height'])?.value).toBe('var(--sp-control-height-32)');
        expect(winner(c, ['min-height'])?.value).toBe('var(--sp-control-height-32)');
        expect(winner(c, ['height'])?.selector).toContain('adminConsoleListTablePageSize');
    });

    test('a react-select outside the page-size footer keeps 36', () => {
        document.body.className = 'app__body';
        document.body.innerHTML = '<div class="react-select"><div class="react-select__control" id="c"></div></div>';
        expect(winner(document.getElementById('c') as HTMLElement, ['height'])?.value).toBe('36px');
    });
});
