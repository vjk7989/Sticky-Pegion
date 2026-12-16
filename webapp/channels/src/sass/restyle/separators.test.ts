// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';
import React from 'react';

import DateSeparator from 'components/post_view/date_separator/date_separator';
import BasicSeparator from 'components/widgets/separator/basic-separator';
import NotificationSeparator from 'components/widgets/separator/notification-separator';

import {renderWithContext} from 'tests/react_testing_utils';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

// 3b.4.9b: date separator (docs/plans/phase-3b-restyle.md §2, §1, §8). separator.scss is checked as compiled CSS.
// The cascade tests render the real BasicSeparator / DateSeparator / NotificationSeparator, pick every compiled
// rule (separator.scss, then notification-separator.scss, the import order of notification-separator.tsx) whose
// selector matches the element and resolve !important, specificity and source order.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const sepDir = path.join(srcDir, 'components', 'widgets', 'separator');

const SEPARATOR_FILE = path.join(sepDir, 'separator.scss');
const NOTIFICATION_FILE = path.join(sepDir, 'notification-separator.scss');

const sepCss = compileScss(SEPARATOR_FILE);
const notifCss = compileScss(NOTIFICATION_FILE);
const tokensCss = compileScss(path.join(srcDir, 'sass', 'base', '_sp_tokens.scss'));
const contentCss = compileScss(path.join(srcDir, 'sass', 'layout', '_content.scss'));
const rhsCss = compileScss(path.join(srcDir, 'sass', 'layout', '_sidebar-right.scss'));

const HR = '.Separator .separator__hr';
const TEXT = '.Separator .separator__text';

const TEXT_TOKENS = {
    background: 'var(--sp-panel-bg)',
    color: 'var(--sp-text-secondary)',
    'font-size': 'var(--sp-font-size-12)',
    'font-weight': 'var(--sp-font-weight-500)',
};
const HR_BORDER = '1px solid var(--sp-divider)';

// The declarations the diff adds to separator.scss.
const ADDED: Array<[string, Decl]> = [
    [HR, {prop: 'border-top', value: HR_BORDER}],
    ...Object.entries(TEXT_TOKENS).map(([prop, value]): [string, Decl] => [TEXT, {prop, value}]),
];

function resolved(css: string, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(css, selector)) {
        out[d.prop] = d.value;
    }
    return out;
}

function rootToken(name: string): string | undefined {
    return resolved(tokensCss, ':root')[name];
}

// ---- 1. exact compiled tokens -----------------------------------------------------------------

describe('3b.4.9b compiled values', () => {
    test('separator line: 1px --sp-divider, position and margin kept', () => {
        expect(resolved(sepCss, HR)).toEqual({
            position: 'relative',
            'z-index': '5',
            top: '1em',
            'border-top': HR_BORDER,
            margin: '0',
        });
    });

    test('separator label: panel-bg fill, 12 / 500 secondary text, the old 13 / 600 is gone', () => {
        const r = resolved(sepCss, TEXT);
        expect(r).toMatchObject(TEXT_TOKENS);
        expect(r['line-height']).toBe('2em');
        expect(r['border-radius']).toBe('50px');
        expect(sepCss).not.toMatch(/font-size:\s*13px/);
        expect(sepCss).not.toMatch(/font-weight:\s*600/);
    });

    test('each property is declared once (no stale longhand left behind)', () => {
        const props = declsFor(sepCss, TEXT).map((d) => d.prop);
        expect(props.length).toBe(new Set(props).size);
        expect(props).not.toContain('background-color');
        expect(declsFor(sepCss, HR).map((d) => d.prop).filter((p) => p.startsWith('border'))).toEqual(['border-top']);
    });

    test('the old center-channel colour values are gone from the compiled file', () => {
        expect(sepCss).not.toMatch(/center-channel/);
    });

    test('print media keeps the 1.7em line offset', () => {
        const print: string[] = [];
        postcss.parse(sepCss).walkAtRules('media', (at) => {
            if (at.params === 'print') {
                at.walkRules(HR, (r) => {
                    r.walkDecls((d) => {
                        print.push(`${d.prop}: ${d.value}`);
                    });
                });
            }
        });
        expect(print).toEqual(['top: 1.7em']);
    });

    test('the size tokens are 12px and 500 in :root', () => {
        expect(rootToken('--sp-font-size-12')).toBe('12px');
        expect(rootToken('--sp-font-weight-500')).toBe('500');
    });

    test('every --sp-* token used is declared in _sp_tokens.scss', () => {
        const declared = new Set<string>();
        postcss.parse(tokensCss).walkDecls((d) => {
            if (d.prop.startsWith('--')) {
                declared.add(d.prop);
            }
        });
        const used = [...sepCss.matchAll(/var\((--sp-[\w-]+)\)/g)].map((m) => m[1]);
        expect(used.length).toBeGreaterThan(0);
        expect(used.filter((t) => !declared.has(t))).toEqual([]);
    });
});

// ---- 2. the removed @use 'utils/functions' --------------------------------------------------------

describe('3b.4.9b removed utils/functions', () => {
    const source = fs.readFileSync(SEPARATOR_FILE, 'utf8');

    test('the source no longer loads utils/functions and calls no functions.*', () => {
        expect(source).not.toMatch(/@use\s+['"]utils\/functions['"]/);
        expect(source).not.toMatch(/\bfunctions\./);
    });

    test('the file still compiles to a non-empty sheet with no unresolved v() call', () => {
        expect(sepCss.length).toBeGreaterThan(0);
        expect(sepCss).not.toMatch(/\bv\(/);
        expect(sepCss).not.toMatch(/functions\./);
    });
});

// ---- 3. the label masks the line --------------------------------------------------------------------

describe('3b.4.9b label masks the line', () => {
    test('the label fill is the panel the centre post list sits on (.app__content)', () => {
        expect(resolved(contentCss, '.app__content').background).toBe(TEXT_TOKENS.background);
    });

    test('the label fill is the panel the RHS thread sits on (.sidebar-right__body)', () => {
        expect(resolved(rhsCss, '.sidebar--right .sidebar-right__body').background).toBe(TEXT_TOKENS.background);
    });

    test('the label fill is opaque: --sp-panel-bg is the theme panel colour, not a tint', () => {
        expect(rootToken('--sp-panel-bg')).toBe('var(--center-channel-bg)');
    });

    test('the label sits on the same z-index as the line and after it in the DOM, so it paints on top', () => {
        expect(resolved(sepCss, TEXT)['z-index']).toBe(resolved(sepCss, HR)['z-index']);
        expect(resolved(sepCss, TEXT).position).toBe('relative');
        const root = renderWithContext(React.createElement(BasicSeparator, null, 'Today')).container;
        const kids = [...q(root, '.Separator').children].map((e) => e.className);
        expect(kids).toEqual(['separator__hr', 'separator__text']);
    });
});

// ---- 4. cascade on the rendered components ------------------------------------------------------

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

type CRule = {selectors: string[]; decls: Array<{prop: string; value: string; important: boolean}>; order: number};

function buildRules(sources: string[]): CRule[] {
    const out: CRule[] = [];
    for (const css of sources) {
        postcss.parse(css).walkRules((rule) => {
            if (inAtRule(rule)) {
                return;
            }
            const decls: CRule['decls'] = [];
            rule.walkDecls((d) => {
                if (d.parent === rule) {
                    decls.push({prop: d.prop, value: d.value, important: Boolean(d.important)});
                }
            });
            out.push({selectors: rule.selectors, decls, order: out.length});
        });
    }
    return out;
}

const RULES = buildRules([sepCss, notifCss]);

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

type Hit = {imp: boolean; spec: Spec; order: number; value: string};

function beats(a: Hit, b: Hit): boolean {
    if (a.imp !== b.imp) {
        return a.imp;
    }
    const c = cmpSpec(a.spec, b.spec);
    return c > 0 || (c === 0 && a.order >= b.order);
}

function own(el: Element, prop: string): string | undefined {
    let best: Hit | undefined;
    for (const r of RULES) {
        const matching = r.selectors.filter((s) => safeMatches(el, s));
        if (!matching.length) {
            continue;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop()!;
        for (const d of r.decls) {
            if (d.prop !== prop) {
                continue;
            }
            const hit = {imp: d.important, spec, order: r.order, value: d.value};
            if (!best || beats(hit, best)) {
                best = hit;
            }
        }
    }
    return best?.value;
}

const INHERITED = new Set(['color', 'font-size', 'font-weight']);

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

function q(root: ParentNode, sel: string): Element {
    const el = root.querySelector(sel);
    if (!el) {
        throw new Error(`no element for ${sel}`);
    }
    return el;
}

describe('3b.4.9b cascade on the rendered separators', () => {
    const DATE = new Date(2024, 0, 15, 12, 0, 0);

    test('DateSeparator renders a BasicSeparator with the date inside .separator__text', () => {
        const root = renderWithContext(React.createElement(DateSeparator, {date: DATE})).container;
        const sep = q(root, '.Separator');
        expect(sep.classList.contains('BasicSeparator')).toBe(true);
        expect(q(sep, '.separator__text').textContent).not.toBe('');
    });

    test('DateSeparator label: panel-bg fill, 12 / 500 secondary text', () => {
        const root = renderWithContext(React.createElement(DateSeparator, {date: DATE})).container;
        const text = q(root, '.separator__text');
        expect(own(text, 'background')).toBe(TEXT_TOKENS.background);
        expect(computed(text, 'color')).toBe(TEXT_TOKENS.color);
        expect(computed(text, 'font-size')).toBe(TEXT_TOKENS['font-size']);
        expect(computed(text, 'font-weight')).toBe(TEXT_TOKENS['font-weight']);
    });

    test('DateSeparator: the date element inside the label inherits the label tokens', () => {
        const root = renderWithContext(React.createElement(DateSeparator, {date: DATE})).container;
        const inner = q(root, '.separator__text').firstElementChild ?? q(root, '.separator__text');
        expect(computed(inner, 'color')).toBe(TEXT_TOKENS.color);
        expect(computed(inner, 'font-size')).toBe(TEXT_TOKENS['font-size']);
    });

    test('DateSeparator line: 1px --sp-divider', () => {
        const root = renderWithContext(React.createElement(DateSeparator, {date: DATE})).container;
        expect(own(q(root, '.separator__hr'), 'border-top')).toBe(HR_BORDER);
        expect(own(q(root, '.separator__hr'), 'border-color')).toBeUndefined();
    });

    test('BasicSeparator with no children renders only the line, no label', () => {
        const root = renderWithContext(React.createElement(BasicSeparator, null)).container;
        expect(root.querySelector('.separator__hr')).not.toBeNull();
        expect(root.querySelector('.separator__text')).toBeNull();
    });

    test('NotificationSeparator keeps the new-message colour, normal weight, inline-flex', () => {
        const root = renderWithContext(React.createElement(NotificationSeparator, null, 'New Messages')).container;
        const text = q(root, '.separator__text');
        expect(computed(text, 'color')).toBe('var(--new-message-separator)');
        expect(computed(text, 'font-weight')).toBe('normal');
        expect(own(text, 'display')).toBe('inline-flex');
    });

    test('NotificationSeparator line: the new-message border colour wins over the divider colour', () => {
        const root = renderWithContext(React.createElement(NotificationSeparator, null, 'New Messages')).container;
        const hr = q(root, '.separator__hr');
        expect(own(hr, 'border-top')).toBe(HR_BORDER);
        expect(own(hr, 'border-color')).toBe('rgba(var(--new-message-separator-rgb), 0.5)');

        // border-color is in a later rule of equal specificity, so it overrides the border-top colour.
        const top = RULES.find((r) => r.decls.some((d) => d.prop === 'border-top'))!;
        const col = RULES.find((r) => r.decls.some((d) => d.prop === 'border-color'))!;
        expect(col.order).toBeGreaterThan(top.order);
        expect(cmpSpec(specificity(col.selectors[0]), specificity(top.selectors[0]))).toBe(0);
    });

    test('NotificationSeparator label still masks the line with the panel fill', () => {
        const root = renderWithContext(React.createElement(NotificationSeparator, null, 'New Messages')).container;
        expect(own(q(root, '.separator__text'), 'background')).toBe(TEXT_TOKENS.background);
    });
});

// ---- 5. notification separator unchanged ---------------------------------------------------------

describe('3b.4.9b notification separator unchanged', () => {
    test('compiled notification-separator.scss is exactly the pre-change rules', () => {
        const rules: string[] = [];
        postcss.parse(notifCss).walkRules((r) => {
            const decls: string[] = [];
            r.walkDecls((d) => {
                decls.push(`${d.prop}: ${d.value}`);
            });
            rules.push(`${r.selector} { ${decls.join('; ')} }`);
        });
        expect(rules).toEqual([
            '.NotificationSeparator .separator__hr { border-color: rgba(var(--new-message-separator-rgb), 0.5) }',
            '.NotificationSeparator .separator__text { display: inline-flex; color: var(--new-message-separator); font-weight: normal }',
        ]);
    });

    test('the source still uses --new-message-separator and no --sp-* token', () => {
        const src = fs.readFileSync(NOTIFICATION_FILE, 'utf8');
        expect(src).toMatch(/--new-message-separator\b/);
        expect(src).toMatch(/--new-message-separator-rgb\b/);
        expect(src).not.toMatch(/--sp-/);
    });
});

// ---- 6. token rule (ADR-053) ----------------------------------------------------------------------

describe('3b.4.9b token rule (ADR-053)', () => {
    test('the added declarations pass the token rule', () => {
        expect(tokenViolations(ADDED.map(([, d]) => d))).toEqual([]);
    });

    test('each added declaration is really in the compiled output (the list is not stale)', () => {
        for (const [sel, d] of ADDED) {
            expect(declsFor(sepCss, sel)).toContainEqual(d);
        }
    });

    test('the whole compiled separator.scss passes the token rule', () => {
        const all: Decl[] = [];
        postcss.parse(sepCss).walkDecls((d) => {
            all.push({prop: d.prop, value: d.value});
        });
        expect(tokenViolations(all)).toEqual([]);
    });

    test('added colours use --sp-* tokens, sizes and weights are --sp-font-* tokens', () => {
        for (const [, d] of ADDED) {
            if (d.prop.startsWith('font-')) {
                expect(d.value).toMatch(/^var\(--sp-font-(size|weight)-\d+\)$/);
            } else {
                expect(d.value).toMatch(/var\(--sp-[\w-]+\)/);
            }
        }
    });
});
