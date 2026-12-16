// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {render} from '@testing-library/react';
import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';
import React from 'react';
import {IntlProvider} from 'react-intl';

import {GenericModal} from '@mattermost/components';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

// 3b.4.16: base modals (docs/plans/phase-3b-restyle.md §2 row 3b.4.16, §1, §8).
// _modal.scss is checked as compiled CSS. The cascade tests run the compiled rules, with Bootstrap 3's
// vendor CSS in front (styles.scss imports it first), against a DOM built in jsdom or rendered by
// GenericModal, and resolve !important, specificity and source order. jsdom has no real :hover, so
// :hover is rewritten to a .is-hover class (same specificity).

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');

const MODAL_FILE = path.join(srcDir, 'sass', 'components', '_modal.scss');
const TOKENS_FILE = path.join(srcDir, 'sass', 'base', '_sp_tokens.scss');
const GENERIC_MODAL_FILE = path.join(webappRoot, 'platform', 'components', 'src', 'generic_modal', 'generic_modal.scss');

function bootstrapCss(): string {
    const candidates = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', 'bootstrap', 'dist', 'css', 'bootstrap.css'));
    const file = candidates.find((c) => fs.existsSync(c));
    if (!file) {
        throw new Error('bootstrap.css not found');
    }
    return fs.readFileSync(file, 'utf8');
}

const modalCss = compileScss(MODAL_FILE);
const genericCss = compileScss(GENERIC_MODAL_FILE);
const tokensCss = compileScss(TOKENS_FILE);
const vendorCss = bootstrapCss();

// Last value per property across every rule whose selector list contains `selector` (outside at-rules).
function resolved(css: string, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(css, selector)) {
        out[d.prop] = d.value;
    }
    return out;
}

const DIALOG = {
    border: '1px solid var(--sp-divider)',
    'border-radius': 'var(--sp-radius-8)',
    background: 'var(--sp-popup)',
    'box-shadow': 'var(--sp-shadow-modal)',
};
const DIALOG_SELECTORS = ['.app__body .modal .modal-content', '.modal .modal-content'];

const HEADER = '.modal .modal-header';
const HEADER_PAD = 'var(--sp-space-20) var(--sp-space-24)';
const HEADER_PAD_RIGHT = 'calc(var(--sp-space-24) + var(--sp-control-height-32) + var(--sp-space-8))';
const TITLE = '.modal .modal-header .modal-title';
const CLOSE = '.modal .modal-header .close';
const GM_CLOSE = '.modal .modal-header .GenericModal__close';
const CLOSE_BOX = {
    width: 'var(--sp-control-height-32)',
    height: 'var(--sp-control-height-32)',
    'border-radius': 'var(--sp-radius-4)',
    transition: 'background-color var(--sp-duration) var(--sp-ease)',
};
const OVERLAY = 'var(--sp-modal-overlay)';

// Declarations the diff adds to _modal.scss, by compiled selector. Used for the token rule and to
// check that each one is really in the compiled output (so this list cannot go stale silently).
const ADDED: Array<[string, Decl]> = [
    ['.modal-backdrop', {prop: 'background', value: OVERLAY}],
    ['.modal-backdrop.in', {prop: 'opacity', value: '1'}],
    ['.modal-body', {prop: 'color', value: 'var(--sp-text-content)'}],
    ['.modal-body', {prop: 'font-size', value: 'var(--sp-font-size-14)'}],
    ...DIALOG_SELECTORS.flatMap((s) => Object.entries(DIALOG).map(([prop, value]): [string, Decl] => [s, {prop, value}])),
    ['.modal .modal-footer', {prop: 'gap', value: 'var(--sp-space-8)'}],
    [HEADER, {prop: 'padding', value: HEADER_PAD}],
    [HEADER, {prop: 'padding-right', value: HEADER_PAD_RIGHT}],
    ...[CLOSE, GM_CLOSE].flatMap((s) => Object.entries(CLOSE_BOX).map(([prop, value]): [string, Decl] => [s, {prop, value}])),
    [`${GM_CLOSE}:hover`, {prop: 'background', value: 'var(--sp-ghost-hover)'}],
    [CLOSE, {prop: 'color', value: 'var(--sp-text-secondary)'}],
    [`${CLOSE}:hover`, {prop: 'background', value: 'var(--sp-ghost-hover)'}],
    [`${CLOSE}:hover`, {prop: 'color', value: 'var(--sp-text-caption)'}],
    [TITLE, {prop: 'color', value: 'var(--sp-text-caption)'}],
    [TITLE, {prop: 'font-size', value: 'var(--sp-font-size-18)'}],
    [TITLE, {prop: 'font-weight', value: 'var(--sp-font-weight-600)'}],
];

// ---- token values ---------------------------------------------------------------------------------

// Every custom property declared anywhere in the compiled token file (theme blocks included).
const declaredTokens = new Set<string>();
postcss.parse(tokensCss).walkDecls((d) => {
    if (d.prop.startsWith('--')) {
        declaredTokens.add(d.prop);
    }
});

// px value of a size token, read from the first `:root` rule of the compiled token file.
function tokenPx(name: string): number {
    let value: string | undefined;
    postcss.parse(tokensCss).walkRules((rule) => {
        if (value === undefined && rule.selectors.includes(':root')) {
            rule.walkDecls(name, (d) => {
                value = d.value;
            });
        }
    });
    const m = (/^(\d+(?:\.\d+)?)px$/).exec(value ?? '');
    if (!m) {
        throw new Error(`${name} is not a px token: ${value}`);
    }
    return Number(m[1]);
}

// px value of `18px`, `var(--x)` or `calc(a + b + ...)` made of those; anything else throws.
function toPx(value: string): number {
    const v = value.trim();
    const calc = (/^calc\((.*)\)$/).exec(v);
    if (calc) {
        return calc[1].split('+').reduce((sum, term) => sum + toPx(term), 0);
    }
    const varMatch = (/^var\((--[\w-]+)\)$/).exec(v);
    if (varMatch) {
        return tokenPx(varMatch[1]);
    }
    const px = (/^(\d+(?:\.\d+)?)px$/).exec(v);
    if (px) {
        return Number(px[1]);
    }
    throw new Error(`cannot resolve ${value}`);
}

// ---- cascade in jsdom -----------------------------------------------------------------------------

type Spec = [number, number, number];
const cmpSpec = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

// Enough for the selectors in these files: ids, classes, attributes, pseudo-classes (with :not/:is
// taking their argument's specificity), pseudo-elements and type selectors.
function specificity(sel: string): Spec {
    const sp: Spec = [0, 0, 0];
    const s = sel.replace(/:(not|is|has)\(([^()]*)\)/g, ' $2 ').replace(/:where\([^()]*\)/g, '');
    for (const m of s.matchAll(/#[\w-]+|\.[\w-]+|\[[^\]]*\]|::[\w-]+|:[\w-]+(?:\([^()]*\))?|(?:^|[\s>+~])([a-zA-Z][\w-]*)/g)) {
        const t = m[0];
        if (t.startsWith('#')) {
            sp[0]++;
        } else if (t.startsWith('::')) {
            sp[2]++;
        } else if (t.startsWith('.') || t.startsWith('[') || t.startsWith(':')) {
            sp[1]++;
        } else {
            sp[2]++;
        }
    }
    return sp;
}

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

function insideAtRule(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if ((p as AtRule).type === 'atrule') {
            return true;
        }
    }
    return false;
}

type Hit = {selector: string; prop: string; value: string; important: boolean; spec: Spec; order: number};

// Every declaration of `props` from rules of `sources` (in that order) that match `el`, winner last.
// With allMedia, rules inside screen @media count as active too (the worst case for the tokens);
// Bootstrap's @media print reset is left out.
function cascade(sources: string[], el: Element, props: string[], allMedia = false): Hit[] {
    const hits: Hit[] = [];
    let order = 0;

    // One parse of the sources joined in order, so source order is document order.
    postcss.parse(sources.join('\n')).walkRules((rule) => {
        const parent = rule.parent as AtRule;
        if (insideAtRule(rule) && (!allMedia || parent.name !== 'media' || (/\bprint\b/).test(parent.params))) {
            return;
        }
        const matching = rule.selectors.map((s) => s.replace(/:hover(?![\w-])/g, '.is-hover')).filter((s) => safeMatches(el, s));
        if (!matching.length) {
            return;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop() as Spec;
        rule.walkDecls((d) => {
            if (d.parent === rule && props.includes(d.prop)) {
                hits.push({selector: rule.selector, prop: d.prop, value: d.value, important: Boolean(d.important), spec, order: order++});
            }
        });
    });
    return hits.sort((x, y) => (Number(x.important) - Number(y.important)) || cmpSpec(x.spec, y.spec) || (x.order - y.order));
}

function winner(sources: string[], el: Element, props: string[], allMedia = false): Hit | undefined {
    return cascade(sources, el, props, allMedia).pop();
}

function build(html: string): HTMLElement {
    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.appendChild(host);
    return host;
}

afterEach(() => {
    document.body.innerHTML = '';
    document.body.className = '';
});

const APP = [vendorCss, modalCss];

// ---- 1. exact compiled tokens ---------------------------------------------------------------------

describe('3b.4.16 compiled values per AC selector', () => {
    test('backdrop: .modal-backdrop has --sp-modal-overlay, .modal-backdrop.in has opacity 1', () => {
        expect(resolved(modalCss, '.modal-backdrop')).toEqual({background: OVERLAY});
        expect(resolved(modalCss, '.modal-backdrop.in')).toEqual({opacity: '1'});
    });

    test.each(DIALOG_SELECTORS)('dialog %s: popup bg, radius 8, modal shadow, 1px divider border', (sel) => {
        expect(resolved(modalCss, sel)).toMatchObject(DIALOG);
    });

    test.each(DIALOG_SELECTORS)('dialog %s: no border/background longhand left to override the shorthands', (sel) => {
        const props = declsFor(modalCss, sel).map((d) => d.prop);
        expect(props.filter((p) => (/^(border-(top|right|bottom|left|color|style|width)|background-color)$/).test(p))).toEqual([]);
    });

    test('header: padding 20 24 with the close-button reserve on the right, shorthand first', () => {
        const decls = declsFor(modalCss, HEADER).filter((d) => d.prop.startsWith('padding'));
        expect(decls).toEqual([{prop: 'padding', value: HEADER_PAD}, {prop: 'padding-right', value: HEADER_PAD_RIGHT}]);
    });

    test('title: 18/600 in --sp-text-caption', () => {
        expect(resolved(modalCss, TITLE)).toMatchObject({
            color: 'var(--sp-text-caption)',
            'font-size': 'var(--sp-font-size-18)',
            'font-weight': 'var(--sp-font-weight-600)',
        });
    });

    test('body: 14px in --sp-text-content', () => {
        expect(resolved(modalCss, '.modal-body')).toMatchObject({color: 'var(--sp-text-content)', 'font-size': 'var(--sp-font-size-14)'});
    });

    test('footer: gap --sp-space-8', () => {
        expect(resolved(modalCss, '.modal .modal-footer').gap).toBe('var(--sp-space-8)');
    });

    test.each([CLOSE, GM_CLOSE])('close %s: 32 box, radius 4, background transition', (sel) => {
        expect(resolved(modalCss, sel)).toMatchObject(CLOSE_BOX);
    });

    test.each([CLOSE, GM_CLOSE])('close %s:hover uses --sp-ghost-hover', (sel) => {
        expect(resolved(modalCss, `${sel}:hover`).background).toBe('var(--sp-ghost-hover)');
    });

    test('.close keeps its icon colour pair: secondary at rest, caption on hover', () => {
        expect(resolved(modalCss, CLOSE).color).toBe('var(--sp-text-secondary)');
        expect(resolved(modalCss, `${CLOSE}:hover`).color).toBe('var(--sp-text-caption)');
    });

    test('every added declaration is in the compiled CSS', () => {
        const missing = ADDED.filter(([sel, d]) => !declsFor(modalCss, sel).some((x) => x.prop === d.prop && x.value === d.value));
        expect(missing).toEqual([]);
    });

    test('every --sp-* token the added lines use is declared in _sp_tokens.scss', () => {
        const used = new Set(ADDED.flatMap(([, d]) => [...d.value.matchAll(/var\((--sp-[\w-]+)/g)].map((m) => m[1])));
        expect([...used].filter((t) => !declaredTokens.has(t))).toEqual([]);
    });
});

// ---- 2. overlay alpha -----------------------------------------------------------------------------

// react-bootstrap 0.32 classes for the backdrop: `fade in` while entering/entered, `fade` while exiting
// (Fade drops `in`), plain `in` when animation={false}. Bootstrap 3.4.1's own rules are in the vendor CSS
// (.modal-backdrop #000, .modal-backdrop.fade 0, .modal-backdrop.in 0.5, .fade.in 1); the repo sass has
// only .modal-backdrop (colour) and .modal-backdrop.in (opacity).
describe('3b.4.16 backdrop has no stacked alpha', () => {
    const backdrop = (cls: string) => build(`<div class="${cls}"></div>`).firstElementChild as HTMLElement;

    test('the repo sass has only the base and .in backdrop rules; Bootstrap supplies the rest', () => {
        const ours: string[] = [];
        postcss.parse(modalCss).walkRules((r) => {
            if (r.selector.includes('modal-backdrop')) {
                ours.push(r.selector);
            }
        });
        expect(ours).toEqual(['.modal-backdrop', '.modal-backdrop.in']);
        expect(vendorCss).toMatch(/\.modal-backdrop\.in\s*\{[^}]*opacity:\s*0\.5/);
    });

    test.each(['modal-backdrop fade in', 'modal-backdrop in'])('shown backdrop "%s": token colour at opacity 1', (cls) => {
        const el = backdrop(cls);
        expect(winner(APP, el, ['background', 'background-color'])).toMatchObject({prop: 'background', value: OVERLAY});
        expect(winner(APP, el, ['opacity'])?.value).toBe('1');
    });

    // Shown states only: in `fade` alone the token at opacity 0 is the intended fade-out end state.
    test.each(['modal-backdrop fade in', 'modal-backdrop in'])('shown "%s": no opacity below 1 is in effect together with the token', (cls) => {
        const el = backdrop(cls);
        expect(winner(APP, el, ['background', 'background-color'])?.value).toBe(OVERLAY);
        expect(Number(winner(APP, el, ['opacity'])?.value ?? '1')).toBe(1);
    });

    // Fade-out: react-bootstrap removes `in` and opacity animates 1 -> 0 over .15s; the colour must stay the
    // token, or it snaps back to Bootstrap's opaque #000 on the first exit frame.
    test.each(['modal-backdrop fade', 'modal-backdrop fade in', 'modal-backdrop in'])('"%s": backdrop colour is the overlay token in every transition state', (cls) => {
        const bg = winner(APP, backdrop(cls), ['background', 'background-color']);
        expect([cls, bg?.value]).toEqual([cls, OVERLAY]);
    });
});

// ---- 3. close button clearance --------------------------------------------------------------------

describe('3b.4.16 close button clears the title', () => {
    const headerPadRight = () => toPx(resolved(modalCss, HEADER)['padding-right']);

    test('header padding-right resolves to 24 + 32 + 8 = 64px from the token file', () => {
        expect(tokenPx('--sp-space-24')).toBe(24);
        expect(tokenPx('--sp-control-height-32')).toBe(32);
        expect(tokenPx('--sp-space-8')).toBe(8);
        expect(headerPadRight()).toBe(64);
    });

    test.each([CLOSE, GM_CLOSE])('%s: absolute right + width <= header padding-right', (sel) => {
        const pos = resolved(modalCss, '.modal .modal-header .close');
        expect(pos.position).toBe('absolute');
        const right = toPx(resolved(modalCss, sel).right ?? pos.right);
        const width = toPx(resolved(modalCss, sel).width);
        expect(right).toBe(18);
        expect(width).toBe(32);
        expect(right + width).toBeLessThanOrEqual(headerPadRight());
    });

    test.each([CLOSE, GM_CLOSE])('%s: top + height fits inside the header min-height', (sel) => {
        const top = toPx(resolved(modalCss, '.modal .modal-header .close').top);
        const height = toPx(resolved(modalCss, sel).height);
        expect(top + height).toBeLessThanOrEqual(toPx(resolved(modalCss, HEADER)['min-height']));
    });

    test('in the cascade no later padding shorthand on the header undoes the right reserve', () => {
        const host = build('<div class="modal"><div class="modal-header"><h4 class="modal-title">T</h4><button class="close">x</button></div></div>');
        const header = host.querySelector('.modal-header') as Element;
        expect(winner([...APP, genericCss], header, ['padding', 'padding-right'])).toMatchObject({prop: 'padding-right', value: HEADER_PAD_RIGHT});
    });
});

// ---- 4. both dialog rules ---------------------------------------------------------------------------

describe('3b.4.16 both dialog rules carry the same tokens', () => {
    const PROPS = ['border', 'border-radius', 'background', 'box-shadow'];
    const dialog = (wrapper: string) => build(`${wrapper}<div class="modal"><div class="modal-dialog"><div class="modal-content"></div></div></div>`).querySelector('.modal-content') as Element;

    test('.app__body .modal .modal-content and .modal .modal-content are identical for the AC props', () => {
        const [a, b] = DIALOG_SELECTORS.map((s) => resolved(modalCss, s));
        for (const p of PROPS) {
            expect([p, a[p]]).toEqual([p, b[p]]);
        }
    });

    test.each([true, false])('inside .app__body, the .app__body rule wins and has the tokens (all @media active: %s)', (allMedia) => {
        document.body.className = 'app__body';
        const el = dialog('');
        for (const p of PROPS) {
            expect(winner(APP, el, [p], allMedia)).toMatchObject({selector: '.app__body .modal .modal-content', value: DIALOG[p as keyof typeof DIALOG]});
        }

        // Bootstrap's background-color #fff loses to the background shorthand.
        expect(winner(APP, el, ['background', 'background-color'], allMedia)?.value).toBe('var(--sp-popup)');
    });

    test('outside .app__body (e.g. the system console), the .modal rule wins and has the same tokens', () => {
        const el = dialog('');
        for (const p of PROPS) {
            expect(winner(APP, el, [p], true)).toMatchObject({selector: '.modal .modal-content', value: DIALOG[p as keyof typeof DIALOG]});
        }
    });
});

// ---- 5. GenericModal --------------------------------------------------------------------------------

describe('3b.4.16 GenericModal picks up the global modal rules', () => {
    function renderGeneric() {
        document.body.className = 'app__body';
        const props = {
            show: true,
            compassDesign: true,
            modalHeaderText: 'A long title that should never run under the close button',
            handleConfirm: jest.fn(),
            handleCancel: jest.fn(),
            onExited: jest.fn(),
            children: React.createElement('p', null, 'Body'),
        };
        render(React.createElement(IntlProvider, {locale: 'en'}, React.createElement(GenericModal, props)));
        const q = (sel: string) => {
            const el = document.querySelector(sel);
            if (!el) {
                throw new Error(`${sel} not rendered`);
            }
            return el;
        };
        return {
            content: q('.GenericModal .modal-content'),
            header: q('.GenericModal .modal-header'),
            title: q('.GenericModal .modal-header .modal-title'),
            body: q('.GenericModal .modal-body'),
            footer: q('.GenericModal .modal-footer'),
            close: q('.GenericModal .modal-header .GenericModal__close'),
        };
    }

    // generic_modal.scss is bundled with the component, so its order against styles.scss is not fixed.
    const ORDERS: Array<[string, string[]]> = [
        ['generic_modal.scss last', [vendorCss, modalCss, genericCss]],
        ['generic_modal.scss first', [vendorCss, genericCss, modalCss]],
    ];

    test.each(ORDERS)('dialog tokens win on the rendered .modal-content (%s)', (_, sources) => {
        const {content} = renderGeneric();
        for (const [p, v] of Object.entries(DIALOG)) {
            expect([p, winner(sources, content, [p])?.value]).toEqual([p, v]);
        }
    });

    test.each(ORDERS)('header padding, title 18/600, body 14 and footer gap win on the rendered modal (%s)', (_, sources) => {
        const {header, title, body, footer} = renderGeneric();
        expect(winner(sources, header, ['padding', 'padding-right'])?.value).toBe(HEADER_PAD_RIGHT);
        expect(winner(sources, title, ['font-size'])?.value).toBe('var(--sp-font-size-18)');
        expect(winner(sources, title, ['font-weight'])?.value).toBe('var(--sp-font-weight-600)');
        expect(winner(sources, title, ['color'])?.value).toBe('var(--sp-text-caption)');
        expect(winner(sources, body, ['font-size'])?.value).toBe('var(--sp-font-size-14)');
        expect(winner(sources, body, ['color'])?.value).toBe('var(--sp-text-content)');
        expect(winner(sources, footer, ['gap'])?.value).toBe('var(--sp-space-8)');
    });

    test.each(ORDERS)('.GenericModal__close: 32 box, radius 4, transition, ghost hover, absolute 18/18 (%s)', (_, sources) => {
        const {close} = renderGeneric();
        for (const [p, v] of Object.entries(CLOSE_BOX)) {
            expect([p, winner(sources, close, [p])?.value]).toEqual([p, v]);
        }
        expect(winner(sources, close, ['position'])?.value).toBe('absolute');
        expect(winner(sources, close, ['right'])?.value).toBe('18px');
        close.classList.add('is-hover');
        expect(winner(sources, close, ['background', 'background-color'])?.value).toBe('var(--sp-ghost-hover)');
    });

    test('the compass IconButton sets no inline width/height/radius that would beat the stylesheet', () => {
        const {close} = renderGeneric();
        const style = (close as HTMLElement).style;
        expect([style.width, style.height, style.borderRadius]).toEqual(['', '', '']);
    });
});

// ---- 6. generic_modal.scss is reorder-only ---------------------------------------------------------

// Compiled declarations of generic_modal.scss at HEAD (03025e7a), one per line as
// `<@media >selector { prop: value }`, with the `.console__body .modal .GenericModal` /
// `.app__body .modal .GenericModal` pair written as `&`. Sorted with the default string sort.
const GENERIC_MODAL_HEAD = [
    '& .modal-body .MaxLengthInput.form-control.has-error { padding-right: 66px }',
    '& .modal-body .MaxLengthInput__validation { color: var(--error-text) }',
    '& .modal-body .MaxLengthInput__validation { font-size: 14px }',
    '& .modal-body .MaxLengthInput__validation { font-style: normal }',
    '& .modal-body .MaxLengthInput__validation { font-weight: normal }',
    '& .modal-body .MaxLengthInput__validation { line-height: 16px }',
    '& .modal-body .MaxLengthInput__validation { position: absolute }',
    '& .modal-body .MaxLengthInput__validation { right: 56px }',
    '& .modal-body .MaxLengthInput__validation { top: 12px }',
    '& .modal-body .form-control { border-radius: 4px }',
    '& .modal-body .form-control { border: var(--border-default) }',
    '& .modal-body .form-control { box-sizing: border-box }',
    '& .modal-body .form-control { height: 40px }',
    '& .modal-body .form-control.form-control--lg + .input-clear { right: 16px }',
    '& .modal-body .form-control.form-control--lg + .input-clear { top: 17px }',
    '& .modal-body .form-control.form-control--lg { font-size: 16px }',
    '& .modal-body .form-control.form-control--lg { height: 48px }',
    '& .modal-body .form-control.form-control--lg { padding-left: 16px }',
    '& .modal-body .form-control.form-control--lg { padding-right: 16px }',
    '& .modal-body .form-control.has-error { border-color: var(--error-text) }',
    '& .modal-body .form-control:focus { border-color: var(--button-bg) }',
    '& .modal-body .form-control:focus { box-shadow: 0 0 0 1px var(--button-bg) }',
    '& .modal-body .input-clear { color: var(--center-channel-color) }',
    '& .modal-body .input-clear { font-size: 18px }',
    '& .modal-body .input-clear { font-style: normal }',
    '& .modal-body .input-clear { font-weight: normal }',
    '& .modal-body .input-clear { height: 16px }',
    '& .modal-body .input-clear { line-height: 16px }',
    '& .modal-body .input-clear { opacity: 0.48 }',
    '& .modal-body .input-clear { right: 12px }',
    '& .modal-body .input-clear { top: 12px }',
    '& .modal-body .input-clear { width: 16px }',
    '& .modal-body .input-wrapper { position: relative }',
    '& .modal-body { padding: 0 }',
    '& .modal-body.divider { border-top: var(--border-light) }',
    '& .modal-header .GenericModal__header__text_container .modal-subheading-container { color: rgba(var(--center-channel-color-rgb), 0.75) }',
    '& .modal-header .GenericModal__header__text_container { margin-top: 8px }',
    '& .modal-header .GenericModal__header__text_container { width: 100% }',
    '& .modal-header div#genericModalSubheading { font-size: 12px }',
    '& .modal-header div#genericModalSubheading { margin-block: 10px }',
    '& .no-header__img { margin-top: -40px }',
    '&.GenericModal__compassDesign .modal-content .genericModalError i { color: var(--error-text) }',
    '&.GenericModal__compassDesign .modal-content .genericModalError i { font-size: 24px }',
    '&.GenericModal__compassDesign .modal-content .genericModalError i { line-height: 24px }',
    '&.GenericModal__compassDesign .modal-content .genericModalError i { margin-right: 8px }',
    '&.GenericModal__compassDesign .modal-content .genericModalError i::before { margin: 0 }',
    '&.GenericModal__compassDesign .modal-content .genericModalError span { color: var(--center-channel-color) }',
    '&.GenericModal__compassDesign .modal-content .genericModalError span { font-size: 14px }',
    '&.GenericModal__compassDesign .modal-content .genericModalError span { font-weight: 600 }',
    '&.GenericModal__compassDesign .modal-content .genericModalError span { line-height: 24px }',
    '&.GenericModal__compassDesign .modal-content .genericModalError { background: rgba(var(--dnd-indicator-rgb), 0.08) }',
    '&.GenericModal__compassDesign .modal-content .genericModalError { border-radius: var(--radius-s) }',
    '&.GenericModal__compassDesign .modal-content .genericModalError { border: 1px solid rgba(var(--dnd-indicator-rgb), 0.16) }',
    '&.GenericModal__compassDesign .modal-content .genericModalError { box-sizing: border-box }',
    '&.GenericModal__compassDesign .modal-content .genericModalError { display: flex }',
    '&.GenericModal__compassDesign .modal-content .genericModalError { flex: 1 }',
    '&.GenericModal__compassDesign .modal-content .genericModalError { margin-bottom: 24px }',
    '&.GenericModal__compassDesign .modal-content .genericModalError { margin: 0 32px }',
    '&.GenericModal__compassDesign .modal-content .genericModalError { padding: 14px 16px }',
    '&.GenericModal__compassDesign .modal-content .modal-body .GenericModal__body { padding: 0 }',
    '&.GenericModal__compassDesign .modal-content .modal-body .GenericModal__body.padding { padding: 8px 32px 0 }',
    '&.GenericModal__compassDesign .modal-content .modal-footer button { height: var(--sp-control-height-32) }',
    '&.GenericModal__compassDesign .modal-content .modal-footer button { padding-bottom: var(--sp-space-6) }',
    '&.GenericModal__compassDesign .modal-content .modal-footer button { padding-top: var(--sp-space-6) }',
    '&.GenericModal__compassDesign .modal-content { max-height: 90vh }',
    '&.modal-overflow .modal-body { overflow: visible }',
    '&__location--bottom { margin-top: calc(50vh + 240px) }',
    '&__location--center .modal-content { flex: 1 1 auto }',
    '&__location--center { align-items: center }',
    '&__location--center { display: flex }',
    '&__location--center { height: 100% }',
    '&__location--center { justify-content: center }',
    '&__location--center { margin-top: 0 }',
    '&__location--center { padding-bottom: 24px }',
    '&__location--top { margin-top: 5vh }',
    '&__wrapper-enter-key-press-catcher { height: 100% }',
    '&__wrapper-enter-key-press-catcher { width: 100% }',
    '@media screen and (max-width: 640px) & .modal-header { box-shadow: var(--elevation-2) }',
    '@media screen and (max-width: 640px) & { margin: 0 !important }',
];

describe('3b.4.16 generic_modal.scss is a reorder only', () => {
    function compiledSet(): string[] {
        const out: string[] = [];
        postcss.parse(genericCss).walkDecls((d) => {
            const rule = d.parent as Rule;
            let media = '';
            for (let p: Node | undefined = rule.parent; p; p = p.parent) {
                if ((p as AtRule).type === 'atrule') {
                    media = `@${(p as AtRule).name} ${(p as AtRule).params} `;
                }
            }
            const [first, second] = rule.selectors;
            const key = first.replace('.console__body .modal .GenericModal', '&');
            expect([rule.selectors.length, second?.replace('.app__body .modal .GenericModal', '&')]).toEqual([2, key]);
            out.push(`${media}${key} { ${d.prop}: ${d.value}${d.important ? ' !important' : ''} }`);
        });
        return out.sort();
    }

    test('compiled declarations, as a set, equal HEAD', () => {
        expect(compiledSet()).toEqual(GENERIC_MODAL_HEAD);
    });

    test('no declaration is duplicated (a set compare would hide one)', () => {
        const list = compiledSet();
        expect(list.length).toBe(new Set(list).size);
    });

    test('the one shorthand/longhand pair keeps its order: margin before margin-bottom on .genericModalError', () => {
        const props = declsFor(genericCss, '.app__body .modal .GenericModal.GenericModal__compassDesign .modal-content .genericModalError').map((d) => d.prop);
        expect(props.indexOf('margin')).toBeGreaterThanOrEqual(0);
        expect(props.indexOf('margin')).toBeLessThan(props.indexOf('margin-bottom'));
    });
});

// ---- 7. token rule on the added lines ----------------------------------------------------------------

describe('3b.4.16 token rule (ADR-053)', () => {
    test('no added declaration uses a hex, rgb literal, banned theme var, $ variable or v()', () => {
        expect(tokenViolations(ADDED.map(([, d]) => d))).toEqual([]);
    });

    test('every value an AC selector resolves to for the AC props passes the rule', () => {
        const picks: Array<[string, string[]]> = [
            ['.modal-backdrop', ['background']],
            ['.modal-backdrop.in', ['opacity']],
            ['.modal-body', ['color', 'font-size']],
            ...DIALOG_SELECTORS.map((s): [string, string[]] => [s, Object.keys(DIALOG)]),
            [HEADER, ['padding', 'padding-right']],
            [TITLE, ['color', 'font-size', 'font-weight']],
            ['.modal .modal-footer', ['gap']],
            [CLOSE, [...Object.keys(CLOSE_BOX), 'color']],
            [GM_CLOSE, Object.keys(CLOSE_BOX)],
            [`${CLOSE}:hover`, ['background', 'color']],
            [`${GM_CLOSE}:hover`, ['background']],
        ];
        const decls = picks.flatMap(([sel, props]) => props.map((prop) => ({prop: `${sel} ${prop}`, value: resolved(modalCss, sel)[prop] ?? ''})));
        expect(decls.filter((d) => !d.value)).toEqual([]);
        expect(tokenViolations(decls)).toEqual([]);
    });

    test('the AC values are tokens, not px literals (opacity 1 and the 1px border width excepted)', () => {
        const literals = ADDED.filter(([, d]) => (/\b\d+px\b/).test(d.value.replace(/^1px solid /, '')));
        expect(literals).toEqual([]);
    });
});
