// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import React from 'react';

import HeaderIconWrapper from 'components/channel_header/components/header_icon_wrapper';

import {renderWithContext, screen} from 'tests/react_testing_utils';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

// 3b.4.6 channel header restyle (docs/plans/phase-3b-restyle.md §2 row 3b.4.6, §1, §8). Compiles
// sass/layout/_headers.scss, sass/components/_channel-header__icon.scss and channel_header_text_popover.scss with
// the 3b.4.0 helper and checks the compiled declarations, the token rule (ADR-053) on the changed declarations,
// that the icon-button rules reach the buttons the channel header renders (and win the cascade against the
// compass IconButton stylesheet), and that nothing outside the edited ranges moved.

const channelsRoot = path.resolve(__dirname, '..', '..', '..');
const srcDir = path.join(channelsRoot, 'src');
const headersPath = path.join(srcDir, 'sass', 'layout', '_headers.scss');
const iconPath = path.join(srcDir, 'sass', 'components', '_channel-header__icon.scss');
const popoverPath = path.join(srcDir, 'components', 'channel_header', 'channel_header_text_popover.scss');

const headersCss = compileScss(headersPath);
const iconCss = compileScss(iconPath);
const popoverCss = compileScss(popoverPath);

const ICON = '.channel-header__icon';
const IN_HEADER = `.channel-header ${ICON}:not(.channel-header__icon--wide, .channel-header__icon--small)`;
const IN_ICONS = `.channel-header__info .channel-header__icons ${ICON}`;
const FAV = '.channel-header button.channel-header__favorites';
const SCOPED = '#channel-header .channel-header__icon';
const SCOPED_32 = `${SCOPED}:not(.channel-header__icon--wide, .channel-header__icon--small)`;

function value(css: string, selector: string, prop: string): string | undefined {
    const found = declsFor(css, selector).filter((d) => d.prop === prop);
    return found.length ? found[found.length - 1].value : undefined;
}

type FlatRule = {selector: string; decls: Decl[]; order: number};

// Every compiled rule outside at-rules, one entry per selector in its list, in source order.
function flatRules(css: string): FlatRule[] {
    const out: FlatRule[] = [];
    let order = 0;
    postcss.parse(css).walkRules((rule) => {
        if (rule.parent?.type === 'atrule') {
            return;
        }
        const decls: Decl[] = [];
        rule.each((n) => {
            if (n.type === 'decl') {
                decls.push({prop: n.prop, value: n.value});
            }
        });
        order++;
        for (const sel of rule.selectors) {
            out.push({selector: sel, decls, order});
        }
    });
    return out;
}

// ---- cascade helpers --------------------------------------------------------------------------------------

type Spec = [number, number, number];

function splitTopLevel(s: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')') {
            depth--;
        } else if (s[i] === ',' && depth === 0) {
            parts.push(s.slice(start, i));
            start = i + 1;
        }
    }
    parts.push(s.slice(start));
    return parts.map((p) => p.trim());
}

function closingParen(s: string, open: number): number {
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

const cmp = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);
const add = (x: Spec, y: Spec): Spec => [x[0] + y[0], x[1] + y[1], x[2] + y[2]];

// Selectors level 4: :is/:not/:has take their most specific argument, :where counts zero.
function specificity(sel: string): Spec {
    let spec: Spec = [0, 0, 0];
    let i = 0;
    const ident = /^-?[_a-zA-Z0-9\\-]+/;
    while (i < sel.length) {
        const rest = sel.slice(i);
        const fn = (/^:(is|not|has|where|matches)\(/).exec(rest);
        if (fn) {
            const end = closingParen(sel, (i + fn[0].length) - 1);
            if (fn[1] !== 'where') {
                const args = splitTopLevel(sel.slice(i + fn[0].length, end)).map(specificity);
                spec = add(spec, args.reduce((m, a) => (cmp(a, m) > 0 ? a : m), [0, 0, 0] as Spec));
            }
            i = end + 1;
        } else if (rest.startsWith('::')) {
            spec = add(spec, [0, 0, 1]);
            i += 2 + (ident.exec(sel.slice(i + 2))?.[0].length ?? 0);
        } else if (rest[0] === '#') {
            spec = add(spec, [1, 0, 0]);
            i += 1 + (ident.exec(sel.slice(i + 1))?.[0].length ?? 0);
        } else if (rest[0] === '.' || rest[0] === ':') {
            spec = add(spec, [0, 1, 0]);
            i += 1 + (ident.exec(sel.slice(i + 1))?.[0].length ?? 0);
            if (sel[i] === '(') {
                i = closingParen(sel, i) + 1;
            }
        } else if (rest[0] === '[') {
            spec = add(spec, [0, 1, 0]);
            i = sel.indexOf(']', i) + 1;
        } else if ((/^[a-zA-Z]/).test(rest)) {
            spec = add(spec, [0, 0, 1]);
            i += ident.exec(rest)?.[0].length ?? 1;
        } else {
            i++;
        }
    }
    return spec;
}

// Make interaction pseudo-classes testable in jsdom: :hover becomes a class the test can set, the rest never
// match. A pseudo-class and a class have the same specificity, so the swap keeps the cascade order.
function simulate(sel: string): string {
    return sel.
        replace(/:hover\b/g, '.__hover').
        replace(/:(focus-visible|focus-within|focus|active|visited|any-link)\b/g, '.__never');
}

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

const BG_PROPS = new Set(['background', 'background-color']);

// Winning declaration for `props` on `el`. Sheets are given in load order; later sheets win ties.
function winner(el: Element, sheets: Array<{name: string; rules: FlatRule[]}>, props: Set<string>) {
    const hits: Array<{sheet: number; name: string; order: number; spec: Spec; selector: string; value: string}> = [];
    sheets.forEach(({name, rules}, sheet) => {
        for (const r of rules) {
            const sim = simulate(r.selector);
            if (!safeMatches(el, sim)) {
                continue;
            }
            for (const d of r.decls) {
                if (props.has(d.prop)) {
                    hits.push({sheet, name, order: r.order, spec: specificity(sim), selector: r.selector, value: d.value});
                }
            }
        }
    });
    hits.sort((x, y) => cmp(x.spec, y.spec) || (x.sheet - y.sheet) || (x.order - y.order));
    return hits[hits.length - 1];
}

function compassIconButtonCss(): string {
    const rel = path.join('node_modules', '@mattermost', 'compass-ui', 'dist', 'components', 'icon-button', 'IconButton.css');
    const file = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, rel)).find((f) => fs.existsSync(f));
    if (!file) {
        throw new Error('compass IconButton.css not found');
    }
    return fs.readFileSync(file, 'utf8');
}

// Renders a header icon button the way pinned/files/members/channel info do (HeaderIconWrapper ->
// compass IconButton), inside the real header nesting from channel_header.tsx:369-394 (id='channel-header').
// With inHeader=false the same button sits in a mock RHS instead, outside #channel-header.
function renderHeaderButton(active: boolean, buttonClass = 'channel-header__icon channel-header__icon--wide', inHeader = true): HTMLElement {
    const button = React.createElement(
        HeaderIconWrapper,
        {
            active,
            buttonClass,
            buttonId: 'channelHeaderPinButton',
            onClick: jest.fn(),
            tooltip: 'Pinned messages',
        } as unknown as React.ComponentProps<typeof HeaderIconWrapper>,
        React.createElement('span', null, 'i'),
    );
    const tree = inHeader ? React.createElement(
        'div',
        {id: 'channel-header', className: 'channel-header'},
        React.createElement(
            'div',
            {className: 'channel-header__info'},
            React.createElement('div', {className: 'channel-header__icons'}, button),
        ),
    ) : React.createElement(
        'div',
        {className: 'sidebar--right'},
        React.createElement('div', {className: 'sidebar--right__header'}, button),
    );
    renderWithContext(tree);
    return screen.getByLabelText('Pinned messages');
}

const headerRules = [...flatRules(headersCss), ...flatRules(iconCss)];

// ---- tests ------------------------------------------------------------------------------------------------

describe('3b.4.6 compiled tokens', () => {
    test.each([
        [headersCss, '.channel-header', 'height', 'var(--sp-header-height)'],
        [headersCss, '.channel-header', 'background', 'var(--sp-panel-bg)'],
        [headersCss, '.channel-header', 'border-bottom', '1px solid var(--sp-divider)'],
        [headersCss, '.channel-header .heading', 'font-size', 'var(--sp-font-size-16)'],
        [headersCss, '.channel-header .heading', 'font-weight', 'var(--sp-font-weight-600)'],
        [headersCss, '.channel-header .heading', 'color', 'var(--sp-text-caption)'],
        [headersCss, '.channel-header__info .channel-header__description', 'font-size', 'var(--sp-font-size-12)'],
        [headersCss, '.channel-header__info .channel-header__description', 'color', 'var(--sp-text-secondary)'],
        [iconCss, ICON, 'min-width', 'var(--sp-control-height-32)'],
        [iconCss, ICON, 'height', 'var(--sp-control-height-32)'],
        [iconCss, ICON, 'border-radius', 'var(--sp-radius-4)'],
        [iconCss, ICON, 'color', 'var(--sp-text-secondary)'],
        [iconCss, ICON, 'transition', 'background-color var(--sp-duration) var(--sp-ease)'],
        [iconCss, `${ICON}:hover`, 'background', 'var(--sp-ghost-hover)'],
        [iconCss, `${ICON}:hover`, 'color', 'var(--sp-text-caption)'],
        [iconCss, `${ICON}--active`, 'background', 'var(--sp-selected)'],
        [iconCss, `${ICON}--active.btn.btn-icon`, 'background', 'var(--sp-selected)'],
        [iconCss, `${ICON}--active:hover`, 'background', 'var(--sp-selected)'],
        [iconCss, `${ICON}--active`, 'color', 'var(--sp-primary)'],
        [iconCss, `${ICON}--active .icon__text`, 'color', 'var(--sp-primary)'],
        [iconCss, `${ICON}--active .icon`, 'color', 'var(--sp-primary)'],
        [iconCss, `${ICON}[data-active=true]`, 'background', 'var(--sp-selected)'],
        [iconCss, `${ICON}[data-active=true]`, 'color', 'var(--sp-primary)'],
        [iconCss, `${ICON}[data-active=true]:hover`, 'background', 'var(--sp-selected)'],
        [iconCss, `${ICON}[data-active=true]:hover`, 'color', 'var(--sp-primary)'],
        [iconCss, IN_HEADER, 'width', 'var(--sp-control-height-32)'],
        [iconCss, IN_HEADER, 'min-width', 'var(--sp-control-height-32)'],
        [iconCss, IN_HEADER, 'height', 'var(--sp-control-height-32)'],
        [iconCss, IN_ICONS, 'min-width', 'var(--sp-control-height-32)'],
        [iconCss, IN_ICONS, 'height', 'var(--sp-control-height-32)'],
        [iconCss, SCOPED, 'border-radius', 'var(--sp-radius-4)'],
        [iconCss, SCOPED, 'color', 'var(--sp-text-secondary)'],
        [iconCss, SCOPED, 'transition', 'background-color var(--sp-duration) var(--sp-ease)'],
        [iconCss, SCOPED_32, 'width', 'var(--sp-control-height-32)'],
        [iconCss, SCOPED_32, 'min-width', 'var(--sp-control-height-32)'],
        [iconCss, SCOPED_32, 'height', 'var(--sp-control-height-32)'],
        [iconCss, `${SCOPED}:hover`, 'background', 'var(--sp-ghost-hover)'],
        [iconCss, `${SCOPED}:hover`, 'color', 'var(--sp-text-caption)'],
        [iconCss, `${SCOPED}--active`, 'background', 'var(--sp-selected)'],
        [iconCss, `${SCOPED}--active`, 'color', 'var(--sp-primary)'],
        [iconCss, `${SCOPED}--active:hover`, 'background', 'var(--sp-selected)'],
        [iconCss, `${SCOPED}--active:hover`, 'color', 'var(--sp-primary)'],
        [iconCss, `${SCOPED}[data-active=true]`, 'background', 'var(--sp-selected)'],
        [iconCss, `${SCOPED}[data-active=true]`, 'color', 'var(--sp-primary)'],
        [iconCss, `${SCOPED}[data-active=true]:hover`, 'background', 'var(--sp-selected)'],
        [iconCss, `${SCOPED}[data-active=true]:hover`, 'color', 'var(--sp-primary)'],
    ])('%#: %s { %s: %s }', (css, selector, prop, expected) => {
        expect(value(css, selector, prop)).toBe(expected);
    });

    test('the header has a fixed height, not the old max-height cap', () => {
        expect(value(headersCss, '.channel-header', 'max-height')).toBeUndefined();
    });

    test('the dead .btn-icon block is gone; only the original margin reset remains', () => {
        expect(declsFor(headersCss, '.channel-header__info .channel-header__icons .btn-icon')).toEqual([{prop: 'margin', value: '0'}]);
        expect(headersCss).not.toMatch(/\.btn-icon(\.active|\[aria-pressed)/);
    });

    test.each([
        ['border-radius', 'var(--sp-radius-8)'],
        ['background', 'var(--sp-popup)'],
        ['box-shadow', 'var(--sp-shadow-popover)'],
    ])('.channel-header-text-popover { %s: %s }', (prop, expected) => {
        expect(value(popoverCss, '.channel-header-text-popover', prop)).toBe(expected);
    });
});

// Toggled state on the real buttons: HeaderIconWrapper passes `active`, which compass IconButton writes as
// data-active="true" plus a hashed `_icon-button--active_*` class; never aria-pressed, never a plain `.active`.
describe('3b.4.6 icon-button rules match the rendered header buttons', () => {
    const matching = (el: Element, pred: (r: FlatRule) => boolean, sim = false) =>
        headerRules.filter(pred).filter((r) => safeMatches(el, sim ? simulate(r.selector) : r.selector)).map((r) => r.selector);
    const sets = (prop: string, v: string) => (r: FlatRule) => r.decls.some((d) => d.prop === prop && d.value === v);
    const setsValue = (v: string) => (r: FlatRule) => r.decls.some((d) => d.value === v);

    test('reality check: a toggled header button carries data-active and .channel-header__icon only', () => {
        const button = renderHeaderButton(true);
        expect(button.getAttribute('data-active')).toBe('true');
        expect(button.classList.contains('channel-header__icon')).toBe(true);
        expect(button.classList.contains('btn-icon')).toBe(false);
        expect(button.classList.contains('active')).toBe(false);
        expect(button.hasAttribute('aria-pressed')).toBe(false);
    });

    test('a toggled button matches a --sp-selected rule', () => {
        expect(matching(renderHeaderButton(true), setsValue('var(--sp-selected)'))).toContain(`${ICON}[data-active=true]`);
    });

    test('a toggled button matches a --sp-control-height-32 height rule', () => {
        expect(matching(renderHeaderButton(true), sets('height', 'var(--sp-control-height-32)'))).toContain(IN_ICONS);
    });

    test('an untoggled button matches a --sp-ghost-hover rule when hovered', () => {
        const button = renderHeaderButton(false);
        button.classList.add('__hover');
        expect(matching(button, sets('background', 'var(--sp-ghost-hover)'), true)).toContain(`${ICON}:hover`);
    });

    test('an untoggled button matches no --sp-selected rule, hovered or not', () => {
        const button = renderHeaderButton(false);
        expect(matching(button, setsValue('var(--sp-selected)'))).toEqual([]);
        button.classList.add('__hover');
        expect(matching(button, setsValue('var(--sp-selected)'), true)).toEqual([]);
    });

    test('a non-wide, non-small button gets the 32 width from the in-header rule', () => {
        const button = renderHeaderButton(false, 'channel-header__icon');
        expect(matching(button, sets('width', 'var(--sp-control-height-32)'))).toContain(IN_HEADER);
    });
});

// The compass IconButton stylesheet styles the same element. These pick the winning background/color by
// specificity, then load order. Compass is loaded last (worst case for our rules), so a pass means the
// #channel-header rules win on specificity alone, at any load order.
describe('3b.4.6 icon-button cascade against compass IconButton.css', () => {
    const compassRules = flatRules(compassIconButtonCss());
    const ours = flatRules(iconCss);
    const worstCase = [
        {name: '_channel-header__icon.scss', rules: ours},
        {name: 'compass IconButton.css', rules: compassRules},
    ];
    const COLOR = new Set(['color']);

    const setState = (button: HTMLElement, hovered: boolean) => {
        if (hovered) {
            button.classList.add('__hover');
        }
    };

    test('the rendered button carries the compass hashed classes the stylesheet targets', () => {
        const button = renderHeaderButton(true);
        expect(Array.from(button.classList).some((c) => (/^_icon-button--active_/).test(c))).toBe(true);
        expect(button.closest('#channel-header')).not.toBeNull();
    });

    test.each([
        ['toggled, at rest', true, false, 'var(--sp-selected)', 'var(--sp-primary)'],
        ['toggled, hovered', true, true, 'var(--sp-selected)', 'var(--sp-primary)'],
        ['untoggled, hovered', false, true, 'var(--sp-ghost-hover)', 'var(--sp-text-caption)'],
    ])('%s: background and color come from #channel-header rules with compass loaded last', (_label, active, hovered, bg, fg) => {
        const button = renderHeaderButton(active as boolean);
        setState(button, hovered as boolean);
        const b = winner(button, worstCase, BG_PROPS);
        const c = winner(button, worstCase, COLOR);
        expect({background: `${b?.value} <- ${b?.selector}`, color: `${c?.value} <- ${c?.selector}`}).toEqual({
            background: `${bg} <- ${b?.selector.startsWith('#channel-header ') ? b.selector : '(not a #channel-header rule)'}`,
            color: `${fg} <- ${c?.selector.startsWith('#channel-header ') ? c.selector : '(not a #channel-header rule)'}`,
        });
    });

    test('untoggled, at rest: color from #channel-header, background transparent, compass loaded last', () => {
        const button = renderHeaderButton(false);
        const c = winner(button, worstCase, COLOR);
        expect(c?.value).toBe('var(--sp-text-secondary)');
        expect(c?.selector.startsWith('#channel-header ')).toBe(true);
        expect(winner(button, worstCase, BG_PROPS)?.value).toBe('transparent');
    });

    // Explicit: the winning #channel-header rule's specificity is strictly above every compass selector that
    // matches the same element and sets the same property, so load order cannot flip it.
    test.each([
        ['toggled, at rest', true, false],
        ['toggled, hovered', true, true],
        ['untoggled, hovered', false, true],
        ['untoggled, at rest', false, false],
    ])('%s: #channel-header rule strictly outranks every matching compass selector', (_label, active, hovered) => {
        const button = renderHeaderButton(active as boolean);
        setState(button, hovered as boolean);
        const props = hovered || active ? [BG_PROPS, COLOR] : [COLOR];
        for (const p of props) {
            const scoped = winner(button, [{name: 'scoped', rules: ours.filter((r) => r.selector.startsWith('#channel-header '))}], p);
            const compass = winner(button, [{name: 'compass', rules: compassRules}], p);
            expect(scoped).toBeDefined();
            expect(compass).toBeDefined();
            expect({scoped: scoped?.selector, beats: compass?.selector, wins: cmp(scoped!.spec, compass!.spec) > 0}).
                toEqual({scoped: scoped?.selector, beats: compass?.selector, wins: true});
        }
    });

    test('specificity calculator sanity: the compass hover selector is 0,6,0 and the scoped hover rule 1,2,0', () => {
        const hover = compassRules.find((r) => r.selector.includes(':is(:hover') && r.selector.includes(':not(._icon-button--toggled'));
        expect(hover && specificity(hover.selector)).toEqual([0, 6, 0]);
        expect(specificity('#channel-header .channel-header__icon:hover')).toEqual([1, 2, 0]);
        expect(specificity('#channel-header .channel-header__icon[data-active=true]:hover')).toEqual([1, 3, 0]);
    });
});

// Other surfaces (RHS, global threads, drafts) also use .channel-header__icon; the scoped rules must not reach them.
describe('3b.4.6 .channel-header__icon outside #channel-header keeps the unscoped rules', () => {
    const ours = flatRules(iconCss);
    const COLOR = new Set(['color']);

    test.each([
        ['toggled, at rest', true, false, 'var(--sp-selected)', 'var(--sp-primary)', '.channel-header__icon[data-active=true]'],
        ['toggled, hovered', true, true, 'var(--sp-selected)', 'var(--sp-primary)', '.channel-header__icon[data-active=true]:hover'],
        ['untoggled, hovered', false, true, 'var(--sp-ghost-hover)', 'var(--sp-text-caption)', '.channel-header__icon:hover'],
        ['untoggled, at rest', false, false, 'transparent', 'var(--sp-text-secondary)', '.channel-header__icon'],
    ])('%s in a mock RHS', (_label, active, hovered, bg, fg, selector) => {
        const button = renderHeaderButton(active as boolean, 'channel-header__icon channel-header__icon--wide', false);
        expect(button.closest('#channel-header')).toBeNull();
        if (hovered) {
            button.classList.add('__hover');
        }
        const scopedHits = ours.filter((r) => r.selector.startsWith('#channel-header') && safeMatches(button, simulate(r.selector)));
        expect(scopedHits.map((r) => r.selector)).toEqual([]);
        const b = winner(button, [{name: 'ours', rules: ours}], BG_PROPS);
        const c = winner(button, [{name: 'ours', rules: ours}], COLOR);
        expect([b?.value, c?.value, c?.selector]).toEqual([bg, fg, selector]);
    });

    test('the 32 width rule for non-wide buttons does not apply outside #channel-header', () => {
        const button = renderHeaderButton(false, 'channel-header__icon', false);
        expect(safeMatches(button, `#channel-header ${ICON}:not(.channel-header__icon--wide, .channel-header__icon--small)`)).toBe(false);
    });
});

describe('3b.4.6 icon-button variants keep their sizes', () => {
    test('the in-header 32 rule still excludes --wide and --small', () => {
        expect(declsFor(iconCss, IN_HEADER).map((d) => d.prop)).toEqual(['width', 'min-width', 'height']);
    });

    test('--wide keeps width: auto and min-width: unset', () => {
        expect(declsFor(iconCss, '.channel-header__info .channel-header__icons .channel-header__icon--wide')).toEqual([
            {prop: 'width', value: 'auto'},
            {prop: 'min-width', value: 'unset'},
        ]);
    });

    test('the plugin dropdown --wide variant keeps its padding and gap', () => {
        expect(declsFor(iconCss, '#pluginChannelHeaderButtonDropdown.channel-header__icon--wide')).toEqual([
            {prop: 'padding', value: '0 4px'},
            {prop: 'gap', value: '4px'},
        ]);
    });

    test('--wide is not matched by the width rule; --small matches neither the width rule nor --wide', () => {
        const wide = renderHeaderButton(false, 'channel-header__icon channel-header__icon--wide');
        expect(safeMatches(wide, IN_HEADER)).toBe(false);
        expect(safeMatches(wide, '.channel-header__info .channel-header__icons .channel-header__icon--wide')).toBe(true);
    });

    test('--small is not matched by the in-header width rule', () => {
        const small = renderHeaderButton(false, 'channel-header__icon channel-header__icon--small');
        expect(safeMatches(small, IN_HEADER)).toBe(false);
    });
});

describe('3b.4.6 fill guard in _channel-header__icon.scss compiles as before', () => {
    // Values from HEAD a69b372a; the fill lines are pinned by __fixtures__/icon_fill_to_color_*.json (ADR-054).
    test.each([
        [ICON, 'rgba(var(--center-channel-color-rgb), 0.64)'],
        [`${ICON}:hover`, 'rgba(var(--center-channel-color-rgb), 0.8)'],
        [`${ICON}--active`, 'var(--button-bg)'],
        [`${ICON}--active.btn.btn-icon`, 'var(--button-bg)'],
        [`${ICON}--active:hover`, 'var(--button-bg)'],
    ])('%s { fill: %s }', (selector, expected) => {
        expect(declsFor(iconCss, selector).filter((d) => d.prop === 'fill')).toEqual([{prop: 'fill', value: expected}]);
    });

    test('no other rule in the file sets fill', () => {
        const withFill = flatRules(iconCss).filter((r) => r.decls.some((d) => d.prop === 'fill')).map((r) => r.selector);
        expect(withFill.sort()).toEqual([ICON, `${ICON}--active`, `${ICON}--active.btn.btn-icon`, `${ICON}--active:hover`, `${ICON}:hover`].sort());
    });
});

// ADR-053 on every declaration the diff added or changed (hardcoded pairs, compiled values).
const CHANGED: Array<[string, string, string]> = [
    [headersCss, '.channel-header', 'height'],
    [headersCss, '.channel-header', 'border-bottom'],
    [headersCss, '.channel-header', 'background'],
    [headersCss, '.channel-header .channel-header__trigger', 'border-radius'],
    [headersCss, '.channel-header .channel-header__trigger:hover', 'background'],
    [headersCss, '.channel-header .channel-header__trigger.active', 'background'],
    [headersCss, '.channel-header .channel-header__trigger.active .heading', 'color'],
    [headersCss, '.channel-header .channel-header__trigger.active .header-dropdown-chevron-icon', 'color'],
    [headersCss, FAV, 'color'],
    [headersCss, `${FAV}:hover:not(:disabled)`, 'color'],
    [headersCss, `${FAV}.active`, 'color'],
    [headersCss, `${FAV}.active:hover:not(:disabled)`, 'color'],
    [headersCss, '.channel-header:hover .channel-header__info .channel-header__description:has(.header-placeholder) .header-status__text::after', 'border-left'],
    [headersCss, '.channel-header:hover .channel-header__info .channel-header__description:has(.header-placeholder) .autotranslation-header::after', 'border-left'],
    [headersCss, '.channel-header .heading', 'color'],
    [headersCss, '.channel-header .heading', 'font-size'],
    [headersCss, '.channel-header .heading', 'font-weight'],
    [headersCss, '.channel-header__info .channel-header__description', 'color'],
    [headersCss, '.channel-header__info .channel-header__description', 'font-size'],
    [headersCss, '.channel-header__info .channel-header__description .header-placeholder', 'color'],
    [headersCss, '.channel-header__info .channel-header__description:has(.header-description__text) .has-guest-header::after', 'border-left'],
    [headersCss, '.channel-header__info .channel-header__description:has(.header-description__text) .header-status__text::after', 'border-left'],
    [headersCss, '.channel-header__info .channel-header__description:has(.header-description__text) .autotranslation-header::after', 'border-left'],
    [headersCss, '.channel-header__info .has-guest-header', 'color'],
    [headersCss, '.channel-header__info .header-status__text span.last-active__text', 'color'],
    [iconCss, ICON, 'min-width'],
    [iconCss, ICON, 'height'],
    [iconCss, ICON, 'border-radius'],
    [iconCss, ICON, 'color'],
    [iconCss, ICON, 'transition'],
    [iconCss, `${ICON}:hover`, 'background'],
    [iconCss, `${ICON}:hover`, 'color'],
    [iconCss, `${ICON}--active`, 'background'],
    [iconCss, `${ICON}--active`, 'color'],
    [iconCss, `${ICON}--active .icon__text`, 'color'],
    [iconCss, `${ICON}--active .icon`, 'color'],
    [iconCss, `${ICON}[data-active=true]`, 'background'],
    [iconCss, `${ICON}[data-active=true]`, 'color'],
    [iconCss, IN_HEADER, 'width'],
    [iconCss, IN_HEADER, 'min-width'],
    [iconCss, IN_HEADER, 'height'],
    [iconCss, IN_ICONS, 'min-width'],
    [iconCss, IN_ICONS, 'height'],
    [iconCss, SCOPED, 'border-radius'],
    [iconCss, SCOPED, 'color'],
    [iconCss, SCOPED, 'transition'],
    [iconCss, SCOPED_32, 'width'],
    [iconCss, SCOPED_32, 'min-width'],
    [iconCss, SCOPED_32, 'height'],
    [iconCss, `${SCOPED}:hover`, 'background'],
    [iconCss, `${SCOPED}:hover`, 'color'],
    [iconCss, `${SCOPED}--active`, 'background'],
    [iconCss, `${SCOPED}--active`, 'color'],
    [iconCss, `${SCOPED}--active:hover`, 'background'],
    [iconCss, `${SCOPED}--active:hover`, 'color'],
    [iconCss, `${SCOPED}[data-active=true]`, 'background'],
    [iconCss, `${SCOPED}[data-active=true]`, 'color'],
    [iconCss, `${SCOPED}[data-active=true]:hover`, 'background'],
    [iconCss, `${SCOPED}[data-active=true]:hover`, 'color'],
    [popoverCss, '.channel-header-text-popover', 'border'],
    [popoverCss, '.channel-header-text-popover', 'border-radius'],
    [popoverCss, '.channel-header-text-popover', 'background'],
    [popoverCss, '.channel-header-text-popover', 'box-shadow'],
    [popoverCss, '.channel-header-text-popover', 'font-size'],
];

describe('3b.4.6 token rule (ADR-053) on changed declarations', () => {
    test.each(CHANGED.map(([css, sel, prop]) => [sel, prop, css]))('%s { %s }', (selector, prop, css) => {
        const v = value(css as string, selector as string, prop as string);
        expect(v).toBeDefined();
        expect(v).toMatch(/var\(--sp-/);
        expect(tokenViolations([{prop: prop as string, value: v as string}])).toEqual([]);
    });

    test('no source line using an --sp- token also carries a hex, $ variable or rgba()', () => {
        for (const file of [headersPath, iconPath, popoverPath]) {
            const bad = fs.readFileSync(file, 'utf8').split(/\r?\n/).
                map((line, i) => ({file: path.basename(file), line, n: i + 1})).
                filter(({line}) => line.includes('--sp-') && ((/#[0-9a-f]{3,8}\b/i).test(line) || (/\$[a-z_-]/i).test(line) || (/rgba?\(/).test(line)));
            expect(bad).toEqual([]);
        }
    });
});

describe('3b.4.6 favourites button', () => {
    test('colours: secondary, caption on hover, primary when active', () => {
        expect(value(headersCss, FAV, 'color')).toBe('var(--sp-text-secondary)');
        expect(value(headersCss, `${FAV}:hover:not(:disabled)`, 'color')).toBe('var(--sp-text-caption)');
        expect(value(headersCss, `${FAV}.active`, 'color')).toBe('var(--sp-primary)');
        expect(value(headersCss, `${FAV}.active:hover:not(:disabled)`, 'color')).toBe('var(--sp-primary)');
    });

    test('svg keeps color: inherit and has no fill', () => {
        expect(declsFor(headersCss, `${FAV} svg`)).toEqual([{prop: 'color', value: 'inherit'}]);
    });

    test('no favourites rule sets fill', () => {
        const fills = flatRules(headersCss).filter((r) => r.selector.startsWith(FAV) && r.decls.some((d) => d.prop === 'fill'));
        expect(fills).toEqual([]);
    });
});

// Outside L5-589 of _headers.scss: expected values copied from the pre-change file (HEAD a69b372a).
describe('3b.4.6 range guard', () => {
    const TEAM = '.sidebar--left .team__header';

    // ::before, :hover::before and .user__name were restyled by 3b.4.21 (shared team-header block); those three values
    // are the post-3b.4.21 state, also asserted in console_sidebar.test.ts.
    test.each([
        [TEAM, 'position: relative; display: flex; max-height: 63px; flex: 0 0 63px; flex-direction: row-reverse; align-items: center; padding: 10px'],
        [`${TEAM}::before`, 'position: absolute; top: 0; left: 0; width: 100%; height: 100%; background: none; content: ""; transition: background-color var(--sp-duration) var(--sp-ease)'],
        [`${TEAM}:hover::before`, 'background: var(--sp-nav-hover)'],
        [`${TEAM}:hover .user__name`, 'color: var(--sidebar-header-text-color)'],
        [`${TEAM} .user__name`, 'display: block; overflow: hidden; font-size: var(--sp-font-size-16); font-weight: var(--sp-font-weight-600); text-decoration: none; text-overflow: ellipsis; white-space: nowrap; position: relative; top: -3px; padding-right: 4px; color: rgba(var(--sidebar-header-text-color-rgb), 0.8); font-size: var(--sp-font-size-14); font-weight: 400; transition: all 0.12s ease-in-out'],
        ['.channel-header-archived-icon', 'position: relative; top: -1px; margin-right: 5px; color: var(--center-channel-color)'],
        ['.search-channel__archived .channel-header-archived-icon', 'top: 2px; margin-left: 4px'],
        ['.channel-header__info .channel-header__title .channel-header-archived-icon', 'opacity: 0.64'],
    ])('%s is unchanged', (selector, expected) => {
        expect(declsFor(headersCss, selector).map((d) => `${d.prop}: ${d.value}`).join('; ')).toBe(expected);
    });

    test('source from the trailing .status block of .channel-header to .channel-intro is byte-identical to before', () => {
        // Pre-change file: `.status {` at L580, `.navbar__popover {` at L590; this slice up to `.channel-intro {` is
        // 188 chars (LF). Later blocks (intro, navbar, tail) are guarded by channel_intro.test.ts (3b.4.7).
        // The restored `.btn-icon { margin: 0 }` sits at ~L363, before this point, so the hash is unchanged.
        const src = fs.readFileSync(headersPath, 'utf8').replace(/\r\n/g, '\n');
        const nav = src.indexOf('\n.navbar__popover {');
        expect(nav).toBeGreaterThan(0);
        const start = src.lastIndexOf('\n    .status {', nav) + 1;
        expect(start).toBeGreaterThan(0);
        const end = src.indexOf('\n.channel-intro {') + 1;
        expect(end).toBeGreaterThan(start);
        const tail = src.slice(start, end);
        expect(tail.length).toBe(188);
        expect(crypto.createHash('sha256').update(tail).digest('hex')).toBe('45d3e4ef12f7f12d2c1bf21558426ced2d07b1f5cdda3bd7f57a6ed32c6607ae');
    });
});
