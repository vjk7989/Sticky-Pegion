// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';
import React from 'react';

import {Preferences} from 'mattermost-redux/constants';

import FeatureToast from 'components/feature_toast/feature_toast';
import {HintToast} from 'components/hint-toast/hint_toast';
import InfoToast from 'components/info_toast/info_toast';
import ScrollToBottomToast from 'components/scroll_to_bottom_toast/scroll_to_bottom_toast';
import Toast from 'components/toast/toast';

import {renderWithContext} from 'tests/react_testing_utils';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';

// 3b.4.28: toasts (docs/plans/phase-3b-restyle.md §2 row 3b.4.28, §1, §8). The five scss files are compiled and
// checked as compiled CSS. The cascade tests render the real components, pick every compiled rule whose selector
// matches the rendered element (element.matches, :hover rewritten to an `.is-hover` class of the same specificity)
// and resolve the winner by specificity and source order, walking up the tree for inherited properties.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const compDir = path.join(srcDir, 'components');

const FILES = {
    toast: path.join(compDir, 'toast', 'toast.scss'),
    info: path.join(compDir, 'info_toast', 'info_toast.scss'),
    hint: path.join(compDir, 'hint-toast', 'hint_toast.scss'),
    scroll: path.join(compDir, 'scroll_to_bottom_toast', 'scroll_to_bottom_toast.scss'),
    feature: path.join(compDir, 'feature_toast', 'feature_toast.scss'),
};
type FileKey = keyof typeof FILES;
const KEYS = Object.keys(FILES) as FileKey[];

const css = Object.fromEntries(KEYS.map((k) => [k, compileScss(FILES[k])])) as Record<FileKey, string>;
const tokensCss = compileScss(path.join(srcDir, 'sass', 'base', '_sp_tokens.scss'));

function resolved(source: string, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(source, selector)) {
        out[d.prop] = d.value;
    }
    return out;
}

const POPUP = {
    'background-color': 'var(--sp-popup)',
    border: '1px solid var(--sp-border)',
    'border-radius': 'var(--sp-radius-8)',
    'box-shadow': 'var(--sp-shadow-popover)',
    color: 'var(--sp-text-caption)',
};

// ---- 1. exact tokens per AC selector ------------------------------------------------------------

describe('3b.4.28 exact tokens per AC selector', () => {
    test('.hint-toast is a popup toast with 14px caption text', () => {
        expect(resolved(css.hint, '.hint-toast')).toMatchObject({...POPUP, 'font-size': 'var(--sp-font-size-14)'});
    });

    test('.feature_toast is a popup toast; its title is 14px', () => {
        expect(resolved(css.feature, '.feature_toast')).toMatchObject(POPUP);
        expect(resolved(css.feature, '.feature_toast__header_content h3')['font-size']).toBe('var(--sp-font-size-14)');
    });

    test('.toast__history sets the popup fill, border and caption text', () => {
        expect(resolved(css.toast, '.toast__history')).toMatchObject({
            'background-color': 'var(--sp-popup)',
            border: '1px solid var(--sp-border)',
            color: 'var(--sp-text-caption)',
        });
        expect(resolved(css.toast, '.toast__history svg').fill).toBe('var(--sp-text-secondary)');
    });

    test('.toast (new messages) is a primary fill with primary text, radius 8, popover shadow, 14px', () => {
        expect(resolved(css.toast, '.toast')).toMatchObject({
            'background-color': 'var(--sp-primary)',
            color: 'var(--sp-primary-text)',
            'border-radius': 'var(--sp-radius-8)',
            'box-shadow': 'var(--sp-shadow-popover)',
            'font-size': 'var(--sp-font-size-14)',
        });
        expect(resolved(css.toast, '.toast svg').fill).toBe('var(--sp-primary-text)');
    });

    test('.scroll-to-bottom-toast is a primary fill with primary text, radius 8, popover shadow, 14px', () => {
        expect(resolved(css.scroll, '.scroll-to-bottom-toast')).toMatchObject({
            'background-color': 'var(--sp-primary)',
            color: 'var(--sp-primary-text)',
            'border-radius': 'var(--sp-radius-8)',
            'box-shadow': 'var(--sp-shadow-popover)',
            'font-size': 'var(--sp-font-size-14)',
        });
        expect(resolved(css.scroll, '.scroll-to-bottom-toast svg').fill).toBe('var(--sp-primary-text)');
    });

    test('.toast__red is the theme error fill (§8.9)', () => {
        expect(resolved(css.toast, '.toast__red')['background-color']).toBe('var(--sp-error-text)');
    });

    test('.info-toast is the inverse chip: text-base fill, panel-bg text, radius 8, popover shadow', () => {
        expect(resolved(css.info, '.info-toast')).toMatchObject({
            background: 'rgb(var(--sp-text-base-rgb))',
            color: 'var(--sp-panel-bg)',
            'border-radius': 'var(--sp-radius-8)',
            'box-shadow': 'var(--sp-shadow-popover)',
            'font-size': 'var(--sp-font-size-14)',
        });
    });

    test('.info-toast__undo is 24 high, primary fill, primary text, radius 4', () => {
        expect(resolved(css.info, '.info-toast__undo')).toMatchObject({
            height: 'var(--sp-control-height-24)',
            background: 'var(--sp-primary)',
            color: 'var(--sp-primary-text)',
            'border-radius': 'var(--sp-radius-4)',
        });
    });

    test('every AC token is defined in _sp_tokens.scss', () => {
        const defined = new Set<string>();
        postcss.parse(tokensCss).walkDecls((d) => {
            if (d.prop.startsWith('--')) {
                defined.add(d.prop);
            }
        });
        const used = new Set<string>();
        for (const k of KEYS) {
            for (const m of css[k].matchAll(/var\(\s*(--sp-[\w-]+)/g)) {
                used.add(m[1]);
            }
        }
        expect(used.size).toBeGreaterThan(0);
        expect([...used].filter((t) => !defined.has(t))).toEqual([]);
    });
});

// ---- enter motion -------------------------------------------------------------------------------

describe('3b.4.28 enter motion uses --sp-duration-transform with --sp-ease', () => {
    const transitions = KEYS.flatMap((k) => {
        const out: Array<{file: FileKey; selector: string; prop: string; value: string}> = [];
        postcss.parse(css[k]).walkDecls(/^transition/, (d) => {
            out.push({file: k, selector: (d.parent as Rule).selector, prop: d.prop, value: d.value});
        });
        return out;
    });

    test('the files with motion (toast, info, scroll) each have at least one transition', () => {
        const files = new Set(transitions.map((t) => t.file));
        expect(files).toEqual(new Set(['toast', 'info', 'scroll']));
    });

    test.each(transitions.map((t) => [`${t.file} ${t.selector} ${t.prop}`, t] as const))('%s', (_name, t) => {
        if (t.prop === 'transition-duration') {
            expect(t.value).toBe('var(--sp-duration-transform)');
        } else if (t.prop === 'transition-timing-function') {
            expect(t.value).toBe('var(--sp-ease)');
        } else if (t.prop === 'transition') {
            expect(t.value).toContain('var(--sp-duration-transform)');
            expect(t.value).toContain('var(--sp-ease)');
        } else {
            expect(t.prop).toBe('transition-property');
        }
    });

    test('no literal duration (0s, 500ms) or keyword easing is left in any transition', () => {
        const literal = transitions.filter((t) => t.prop !== 'transition-property' && (/\b\d*\.?\d+m?s\b|(^|\s)ease(-in|-out|-in-out)?\b/).test(t.value.replace(/var\([^)]*\)/g, '')));
        expect(literal).toEqual([]);
    });

    test('info toast appear: starts at opacity 0 and the active class carries the transition', () => {
        expect(resolved(css.info, '.toast-appear').opacity).toBe('0');
        expect(resolved(css.info, '.toast-appear-active')).toMatchObject({
            opacity: '1',
            transition: 'all var(--sp-duration-transform) var(--sp-ease)',
        });
    });
});

// ---- 4. removed @use 'utils/variables' in toast.scss --------------------------------------------

describe('3b.4.28 toast.scss without utils/variables', () => {
    const source = fs.readFileSync(FILES.toast, 'utf8');

    test('the source neither loads utils/variables nor references the namespace', () => {
        expect(source).not.toMatch(/@use\s+['"]utils\/variables['"]/);
        expect(source).not.toMatch(/\bvariables\./);
    });

    test('compiles and keeps the .toast__red rule with a resolved value', () => {
        expect(() => compileScss(FILES.toast)).not.toThrow();
        expect(css.toast).not.toMatch(/\$red|variables\./);
        expect(css.toast).toMatch(/\.toast__red\s*\{[^}]*var\(--sp-error-text\)/);
        expect(css.toast).not.toMatch(/--sp-negative/);
    });
});

// ---- 5. token rule (ADR-053) --------------------------------------------------------------------

// Unchanged upstream lines that predate 3b.4.28 and are outside its AC (dismiss/pointer hover darkening).
const PRE_EXISTING = new Set([
    'toast|.toast .toast__dismiss:hover|background-color: rgba(0, 0, 0, 0.2)',
    'toast|.toast .toast__message.toast__pointer:hover|background-color: rgba(0, 0, 0, 0.2)',
]);

describe('3b.4.28 token rule (ADR-053)', () => {
    test.each(KEYS)('%s: no hex, rgb literal, banned var, $var or v() outside the known pre-existing lines', (k) => {
        const bad: string[] = [];
        postcss.parse(css[k]).walkDecls((d) => {
            const sel = (d.parent as Rule).selector ?? '';
            for (const v of tokenViolations([{prop: d.prop, value: d.value}])) {
                if (!PRE_EXISTING.has(`${k}|${sel}|${d.prop}: ${d.value}`)) {
                    bad.push(`${sel} -> ${v}`);
                }
            }
        });
        expect(bad).toEqual([]);
    });

    test('the pre-existing allowance list is not stale: each entry still exists', () => {
        const seen = new Set<string>();
        postcss.parse(css.toast).walkDecls((d) => {
            seen.add(`toast|${(d.parent as Rule).selector}|${d.prop}: ${d.value}`);
        });
        expect([...PRE_EXISTING].filter((e) => !seen.has(e))).toEqual([]);
    });

    test('the replaced theme vars are gone from every file', () => {
        for (const k of KEYS) {
            expect(css[k].replace(/var\(--button-bg-rgb\)/g, '')).not.toMatch(/var\(--(button-bg|button-color|center-channel-bg|center-channel-color|sidebar-text)(-rgb)?\)/);
            expect(css[k]).not.toMatch(/var\(--(radius|elevation)-/);
            expect(css[k]).not.toMatch(/var\(--border-default\)/);
        }
    });

    test('the only allowed theme -rgb in the files is --button-bg-rgb (scroll toast hover tint)', () => {
        const rgbVars = KEYS.flatMap((k) => [...css[k].matchAll(/var\(\s*(--(?!sp-)[\w-]+-rgb)\b/g)].map((m) => m[1]));
        expect(new Set(rgbVars)).toEqual(new Set(['--button-bg-rgb']));
    });
});

// ---- 2. cascade on the rendered components ------------------------------------------------------

type Spec = [number, number, number];

function specificity(sel: string): Spec {
    const s = sel.replace(/::[\w-]+/g, ' x');
    const ids = (s.match(/#[\w-]+/g) ?? []).length;
    const classes = (s.match(/\.[\w-]+|\[[^\]]+\]|:(?!not\b|is\b|where\b)[\w-]+/g) ?? []).length;
    const types = (s.replace(/\[[^\]]+\]|\([^)]*\)/g, '').match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) ?? []).length;
    return [ids, classes, types];
}

const cmpSpec = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

function inAtRule(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if ((p as AtRule).type === 'atrule') {
            return true;
        }
    }
    return false;
}

type Hit = {spec: Spec; order: number; value: string};

const ALL_RULES: Array<{selectors: string[]; decls: Array<{prop: string; value: string}>; order: number}> = [];
for (const k of KEYS) {
    postcss.parse(css[k]).walkRules((rule) => {
        if (inAtRule(rule)) {
            return;
        }
        const decls: Array<{prop: string; value: string}> = [];
        rule.walkDecls((d) => {
            if (d.parent === rule) {
                decls.push({prop: d.prop, value: d.value});
            }
        });
        ALL_RULES.push({selectors: rule.selectors, decls, order: ALL_RULES.length});
    });
}

const toState = (sel: string) => sel.replace(/:hover(?![\w-])/g, '.is-hover');

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

function own(el: Element, prop: string): string | undefined {
    let best: Hit | undefined;
    for (const r of ALL_RULES) {
        const matching = r.selectors.filter((s) => safeMatches(el, toState(s)));
        if (!matching.length) {
            continue;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop()!;
        for (const d of r.decls) {
            if (d.prop !== prop) {
                continue;
            }
            if (!best || cmpSpec(spec, best.spec) > 0 || (cmpSpec(spec, best.spec) === 0 && r.order >= best.order)) {
                best = {spec, order: r.order, value: d.value};
            }
        }
    }
    return best?.value;
}

const INHERITED = new Set(['color', 'font-size', 'fill']);

function computed(el: Element, prop: string): string | undefined {
    for (let e: Element | null = el; e; e = e.parentElement) {
        const v = own(e, prop);
        if (v !== undefined && v !== 'inherit') {
            return v;
        }
        if (v === undefined && !INHERITED.has(prop)) {
            return undefined;
        }
    }
    return undefined;
}

function background(el: Element): string | undefined {
    return own(el, 'background-color') ?? own(el, 'background');
}

function hover(el: Element) {
    el.classList.add('is-hover');
}

function q(root: ParentNode, sel: string): Element {
    const el = root.querySelector(sel);
    if (!el) {
        throw new Error(`no element for ${sel}`);
    }
    return el;
}

describe('3b.4.28 cascade on the rendered toasts', () => {
    beforeEach(() => {
        document.body.classList.add('enable-animations');
    });
    afterEach(() => {
        document.body.classList.remove('enable-animations');
    });

    describe('Toast (new messages, history, red)', () => {
        const renderToast = (extraClasses?: string) => renderWithContext(
            React.createElement(Toast, {show: true, showActions: true, width: 1000, extraClasses, onClickMessage: 'Jump'}, 'New messages'),
        ).container;

        test('rest: renders .toast.toast__visible with primary fill, primary text, radius 8, popover shadow', () => {
            const el = q(renderToast(), '.toast');
            expect(el.classList.contains('toast__visible')).toBe(true);
            expect(background(el)).toBe('var(--sp-primary)');
            expect(computed(el, 'color')).toBe('var(--sp-primary-text)');
            expect(own(el, 'border-radius')).toBe('var(--sp-radius-8)');
            expect(own(el, 'box-shadow')).toBe('var(--sp-shadow-popover)');
            expect(computed(q(el, '.toast__message'), 'font-size')).toBe('var(--sp-font-size-14)');
        });

        test('visible state: opacity 1 with the tokenised transition', () => {
            const el = q(renderToast(), '.toast');
            expect(own(el, 'opacity')).toBe('1');
            expect(own(el, 'transition-duration')).toBe('var(--sp-duration-transform)');
            expect(own(el, 'transition-timing-function')).toBe('var(--sp-ease)');
        });

        test('dismiss button: renders .toast__dismiss .close-btn svg with primary-text fill', () => {
            const root = renderToast();
            const dismiss = q(root, '.toast .toast__dismiss');
            expect(computed(q(dismiss, 'svg'), 'fill')).toBe('var(--sp-primary-text)');
            hover(dismiss);
            expect(background(dismiss)).toBe('rgba(0, 0, 0, 0.2)');
        });

        test('history: .toast.toast__history overrides the fill and text, inherits radius 8 and popover shadow', () => {
            const el = q(renderToast('toast__history'), '.toast');
            expect(el.classList.contains('toast__history')).toBe(true);
            expect(background(el)).toBe('var(--sp-popup)');
            expect(own(el, 'border')).toBe('1px solid var(--sp-border)');
            expect(computed(el, 'color')).toBe('var(--sp-text-caption)');
            expect(own(el, 'border-radius')).toBe('var(--sp-radius-8)');
            expect(own(el, 'box-shadow')).toBe('var(--sp-shadow-popover)');
            expect(computed(el, 'font-size')).toBe('var(--sp-font-size-14)');
        });

        test('history: icons use the secondary text fill, not primary-text (would vanish on the popup)', () => {
            const el = q(renderToast('toast__history'), '.toast');
            for (const svg of el.querySelectorAll('svg')) {
                expect(computed(svg, 'fill')).toBe('var(--sp-text-secondary)');
            }
        });

        test('red: .toast.toast__red keeps the error fill with primary text and radius 8', () => {
            const el = q(renderToast('toast__red'), '.toast');
            expect(background(el)).toBe('var(--sp-error-text)');
            expect(computed(el, 'color')).toBe('var(--sp-primary-text)');
            expect(own(el, 'border-radius')).toBe('var(--sp-radius-8)');
        });

        test('hidden: show=false leaves opacity 0', () => {
            const root = renderWithContext(React.createElement(Toast, {show: false, width: 1000}, 'x')).container;
            const el = q(root, '.toast');
            expect(el.classList.contains('toast__visible')).toBe(false);
            expect(own(el, 'opacity')).toBe('0');
        });
    });

    describe('InfoToast', () => {
        const renderInfo = (undo?: () => void) => renderWithContext(
            React.createElement(InfoToast, {content: {message: 'Saved', undo}, onExited: jest.fn()}),
        ).container;

        test('rest: renders .info-toast with a position class and the inverse chip tokens', () => {
            const el = q(renderInfo(jest.fn()), '.info-toast');
            expect(el.className).toMatch(/info-toast--[a-z-]+/);
            expect(background(el)).toBe('rgb(var(--sp-text-base-rgb))');
            expect(computed(el, 'color')).toBe('var(--sp-panel-bg)');
            expect(own(el, 'border-radius')).toBe('var(--sp-radius-8)');
            expect(own(el, 'box-shadow')).toBe('var(--sp-shadow-popover)');
        });

        test('enter: the CSSTransition appear classes are the ones the scss targets', () => {
            const el = q(renderInfo(), '.info-toast');
            expect([...el.classList].some((c) => c === 'toast-appear' || c === 'toast-appear-active' || c === 'toast-appear-done')).toBe(true);
        });

        test('undo action: renders .info-toast__undo, 24 high, primary fill, primary text, radius 4', () => {
            const btn = q(renderInfo(jest.fn()), '.info-toast__undo');
            expect(own(btn, 'height')).toBe('var(--sp-control-height-24)');
            expect(background(btn)).toBe('var(--sp-primary)');
            expect(computed(btn, 'color')).toBe('var(--sp-primary-text)');
            expect(own(btn, 'border-radius')).toBe('var(--sp-radius-4)');
        });

        test('no undo: the undo button is not rendered', () => {
            expect(renderInfo().querySelector('.info-toast__undo')).toBeNull();
        });

        test('dismiss button: .info-toast__icon_button inherits the chip text (panel-bg), no own fill', () => {
            const btn = q(renderInfo(), '.info-toast__icon_button');
            expect(own(btn, 'color')).toBe('inherit');
            expect(computed(btn, 'color')).toBe('var(--sp-panel-bg)');
            expect(background(btn)).toBe('none');
        });
    });

    describe('HintToast', () => {
        const renderHint = () => renderWithContext(React.createElement(HintToast as React.FC<React.PropsWithChildren<{onDismiss: () => void}>>, {onDismiss: jest.fn()}, 'Tip')).container;

        test('rest: renders .hint-toast with the popup tokens', () => {
            const el = q(renderHint(), '.hint-toast');
            expect(background(el)).toBe('var(--sp-popup)');
            expect(own(el, 'border')).toBe('1px solid var(--sp-border)');
            expect(own(el, 'border-radius')).toBe('var(--sp-radius-8)');
            expect(own(el, 'box-shadow')).toBe('var(--sp-shadow-popover)');
            expect(computed(q(el, '.hint-toast__message'), 'color')).toBe('var(--sp-text-caption)');
            expect(computed(q(el, '.hint-toast__message'), 'font-size')).toBe('var(--sp-font-size-14)');
        });

        test('dismiss button: rest and hover use the secondary fill on the popup bg', () => {
            const dismiss = q(renderHint(), '.hint-toast__dismiss');
            expect(computed(q(dismiss, 'svg'), 'fill')).toBe('var(--sp-text-secondary)');
            hover(dismiss);
            expect(background(dismiss)).toBe('var(--sp-popup)');
            expect(computed(q(dismiss, 'svg'), 'fill')).toBe('var(--sp-text-secondary)');
        });
    });

    describe('ScrollToBottomToast', () => {
        const renderScroll = () => renderWithContext(React.createElement(ScrollToBottomToast, {onDismiss: jest.fn(), onClick: jest.fn()})).container;

        test('rest: renders .scroll-to-bottom-toast with primary fill and primary text', () => {
            const el = q(renderScroll(), '.scroll-to-bottom-toast');
            expect(background(el)).toBe('var(--sp-primary)');
            expect(computed(el, 'color')).toBe('var(--sp-primary-text)');
            expect(own(el, 'border-radius')).toBe('var(--sp-radius-8)');
            expect(own(el, 'box-shadow')).toBe('var(--sp-shadow-popover)');
            expect(own(el, 'transition-duration')).toBe('var(--sp-duration-transform)');
            expect(own(el, 'transition-timing-function')).toBe('var(--sp-ease)');
        });

        test('hover: the fill stays in the primary family (button-bg-rgb tint)', () => {
            const el = q(renderScroll(), '.scroll-to-bottom-toast');
            hover(el);
            expect(background(el)).toBe('rgba(var(--button-bg-rgb), 0.88)');
        });

        test('dismiss button: primary-text fill at 0.64 opacity, radius 4, primary on hover', () => {
            const dismiss = q(renderScroll(), '.scroll-to-bottom-toast__dismiss');
            const svg = q(dismiss, 'svg');
            expect(computed(svg, 'fill')).toBe('var(--sp-primary-text)');
            expect(own(svg, 'opacity')).toBe('0.64');
            expect(own(dismiss, 'border-radius')).toBe('var(--sp-radius-4)');
            hover(dismiss);
            expect(background(dismiss)).toBe('var(--sp-primary)');
        });
    });

    describe('FeatureToast', () => {
        const renderFeature = () => {
            renderWithContext(React.createElement(FeatureToast, {show: true, title: 'New', message: 'Body', onDismiss: jest.fn()}));
            return document.body;
        };

        test('rest: renders .feature_toast (portal) with popup tokens and caption text', () => {
            const el = q(renderFeature(), '.feature_toast');
            expect(background(el)).toBe('var(--sp-popup)');
            expect(own(el, 'border')).toBe('1px solid var(--sp-border)');
            expect(own(el, 'border-radius')).toBe('var(--sp-radius-8)');
            expect(own(el, 'box-shadow')).toBe('var(--sp-shadow-popover)');
            expect(computed(el, 'color')).toBe('var(--sp-text-caption)');
        });

        test('title h3 is 14px inside .feature_toast__header_content', () => {
            const h3 = q(renderFeature(), '.feature_toast__header_content h3');
            expect(computed(h3, 'font-size')).toBe('var(--sp-font-size-14)');
        });

        test('show=false renders nothing', () => {
            renderWithContext(React.createElement(FeatureToast, {show: false, title: 'New', message: 'Body', onDismiss: jest.fn()}));
            expect(document.body.querySelector('.feature_toast')).toBeNull();
        });
    });
});

// ---- 3. contrast intent on the built-in themes --------------------------------------------------

function hexRgb(hex: string): [number, number, number] {
    const h = hex.replace('#', '');
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance(hex: string): number {
    const [r, g, b] = hexRgb(hex).map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
}

function contrast(a: string, b: string): number {
    const [x, y] = [luminance(a), luminance(b)].sort((p, q2) => q2 - p);
    return (x + 0.05) / (y + 0.05);
}

const rootTokens = resolved(tokensCss, ':root');
const THEMES = Object.entries(Preferences.THEMES);

describe('3b.4.28 contrast intent', () => {
    test('there is a light and a dark built-in theme to check', () => {
        const dark = THEMES.filter(([, t]) => luminance(t.centerChannelBg) < 0.5);
        expect(dark.length).toBeGreaterThan(0);
        expect(dark.length).toBeLessThan(THEMES.length);
    });

    test('--sp-primary and --sp-primary-text map to the theme button pair', () => {
        expect(rootTokens['--sp-primary']).toBe('var(--button-bg)');
        expect(rootTokens['--sp-primary-text']).toBe('var(--button-color)');
        expect(rootTokens['--sp-panel-bg']).toBe('var(--center-channel-bg)');
        expect(rootTokens['--sp-text-base-rgb']).toBe('var(--center-channel-color-rgb)');
    });

    test.each(THEMES)('%s: primary text on primary fill is at least 4.5:1', (_name, t) => {
        expect(contrast(t.buttonColor, t.buttonBg)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(THEMES)('%s: inverse chip (panel-bg text on text-base fill) is at least 4.5:1', (_name, t) => {
        expect(contrast(t.centerChannelBg, t.centerChannelColor)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(THEMES)('%s: the inverse chip fill inverts the panel (light chip on dark, dark chip on light)', (_name, t) => {
        const panelDark = luminance(t.centerChannelBg) < 0.5;
        const chipDark = luminance(t.centerChannelColor) < 0.5;
        expect(chipDark).toBe(!panelDark);
    });

    test.each(THEMES)('%s: primary text on the red toast (theme errorTextColor) is at least 4.5:1', (_name, t) => {
        expect(t.errorTextColor).toMatch(/^#[0-9a-f]{6}$/i);
        expect(contrast(t.buttonColor, t.errorTextColor)).toBeGreaterThanOrEqual(4.5);
    });

    test('.toast__red follows custom themes: --sp-error-text maps to the --error-text theme slot', () => {
        expect(rootTokens['--sp-error-text']).toBe('var(--error-text)');
        const blocks: string[] = [];
        postcss.parse(tokensCss).walkDecls('--sp-error-text', (d) => {
            blocks.push(`${(d.parent as Rule).selector}=${d.value}`);
        });
        expect(blocks.every((b) => b.endsWith('=var(--error-text)'))).toBe(true);
    });
});
