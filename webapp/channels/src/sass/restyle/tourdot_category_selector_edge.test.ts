// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';
import React from 'react';

import Preferences from 'mattermost-redux/constants/preferences';
import {makeGetSidebarCategoryNamesForTeam} from 'mattermost-redux/selectors/entities/channel_categories';

import CategorySelector from 'components/category_selector/category_selector';

import {renderWithContext, screen, userEvent} from 'tests/react_testing_utils';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';

// 3b.7.32 edge cases: the tour pulsating dot and both pulse rings paint var(--sp-link) (ADR-067 accent), no literal,
// no --sp-primary and no --online-indicator anywhere in the sheet; --sp-link on --sp-panel-bg is >= 3:1 (non-text UI) in both
// built-in themes; composer_plus_tour_tip keeps its own pulsatingDotTranslate.
// 3b.7.36 edge cases: the real CategorySelector is rendered in jsdom so react-select's emotion rules are in the
// cascade; each state's winning declaration is resolved by !important, specificity and source order (both
// orders: SCSS last and emotion last) to prove the control stays transparent and borderless, the menu stays
// opaque, the error border comes from the fieldset, and the control's used height is 30px with centred content.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const webappRoot = path.dirname(channelsRoot);

const DOT_FILE = path.join(webappRoot, 'platform', 'components', 'src', 'pulsating_dot', 'pulsating_dot.scss');
const CS_FILE = path.join(srcDir, 'components', 'category_selector', 'category_selector.scss');
const INPUT_FILE = path.join(srcDir, 'components', 'widgets', 'inputs', 'input', 'input.scss');
const TOKENS_FILE = path.join(srcDir, 'sass', 'base', '_sp_tokens.scss');
const COMPOSER_TIP_FILE = path.join(srcDir, 'components', 'advanced_text_editor', 'composer_plus_tour_tip.tsx');

// ---- 3b.7.32: pulsating dot -----------------------------------------------------------------------

describe('3b.7.32: pulsating dot colour', () => {
    const dotSrc = fs.readFileSync(DOT_FILE, 'utf8');
    const dotCss = compileScss(DOT_FILE);

    const bgOf = (sel: string) => declsFor(dotCss, sel).filter((d) => d.prop === 'background-color' || d.prop === 'background');

    test.each(['.pulsating_dot', '.pulsating_dot::before', '.pulsating_dot::after'])('AC: %s paints var(--sp-link)', (sel) => {
        const bg = bgOf(sel);
        expect(bg.length).toBeGreaterThan(0);
        expect(bg[bg.length - 1].value).toBe('var(--sp-link)');
    });

    test('AC: source background line carries the // ADR-053 marker', () => {
        const lines = dotSrc.split(/\r?\n/).filter((l) => (/background(-color)?\s*:/).test(l));
        expect(lines.length).toBeGreaterThan(0);
        for (const l of lines) {
            expect(l).toMatch(/var\(--sp-link\);\s*\/\/\s*ADR-053/);
        }
    });

    test('guard: the dot no longer uses --sp-primary (source or compiled)', () => {
        expect(dotSrc).not.toMatch(/--sp-primary/);
        expect(dotCss).not.toMatch(/--sp-primary/);
    });

    test('edge: no --online-indicator and no literal colour anywhere in the compiled sheet (incl. @keyframes)', () => {
        expect(dotCss).not.toMatch(/--online-indicator/);
        const all: Array<{prop: string; value: string}> = [];
        postcss.parse(dotCss).walkDecls((d) => {
            all.push({prop: d.prop, value: d.value});
        });
        expect(tokenViolations(all)).toEqual([]);
        expect(all.filter((d) => (/\b(red|blue|green|white|black|currentcolor)\b/i).test(d.value))).toEqual([]);
    });

    test('edge: the pulse keyframes animate only opacity/transform (no colour override mid-pulse)', () => {
        const props = new Set<string>();
        postcss.parse(dotCss).walkAtRules(/keyframes$/, (at) => {
            at.walkDecls((d) => {
                props.add(d.prop);
            });
        });
        expect([...props].sort()).toEqual(['opacity', 'transform']);
    });

    // WCAG relative luminance / contrast ratio.
    function lum(hex: string): number {
        const h = hex.replace('#', '');
        const c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).
            map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
        return (0.2126 * c[0]) + (0.7152 * c[1]) + (0.0722 * c[2]);
    }
    function ratio(a: string, b: string): number {
        const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
        return (x + 0.05) / (y + 0.05);
    }

    test('edge: --sp-link maps to --link-color and --sp-panel-bg to --center-channel-bg, not overridden per theme', () => {
        const tokens = compileScss(TOKENS_FILE);
        const root = declsFor(tokens, ':root');
        expect(root.find((d) => d.prop === '--sp-link')?.value).toBe('var(--link-color)');
        expect(root.find((d) => d.prop === '--sp-panel-bg')?.value).toBe('var(--center-channel-bg)');
        for (const theme of ['light', 'dark']) {
            const sel = `html[data-sp-theme=${theme}]`;
            const decls = [...declsFor(tokens, sel), ...declsFor(tokens, `html[data-sp-theme="${theme}"]`)];
            expect(decls.filter((d) => d.prop === '--sp-link' || d.prop === '--sp-panel-bg')).toEqual([]);
        }
    });

    const THEMES = Object.entries(Preferences.THEMES) as Array<[string, {linkColor: string; centerChannelBg: string}]>;

    test('edge: there are exactly two built-in themes', () => {
        expect(THEMES.map(([k]) => k).sort()).toEqual(['sticky_pigeon_dark', 'sticky_pigeon_light']);
    });

    test('edge: built-in theme link colours are the expected light #205dc2 / dark #6aa0f0', () => {
        expect(Object.fromEntries(THEMES.map(([k, t]) => [k, t.linkColor.toLowerCase()]))).
            toEqual({sticky_pigeon_light: '#205dc2', sticky_pigeon_dark: '#6aa0f0'});
    });

    test.each(THEMES)('edge: %s dot (--sp-link) vs centre (--sp-panel-bg) contrast >= 3:1', (_name, theme) => {
        const r = ratio(theme.linkColor, theme.centerChannelBg);
        expect({linkColor: theme.linkColor, centerChannelBg: theme.centerChannelBg, ratio: Number(r.toFixed(2)), ok: r >= 3}).
            toEqual(expect.objectContaining({ok: true}));
    });

    test('edge: composer_plus_tour_tip still passes its own pulsatingDotTranslate', () => {
        const src = fs.readFileSync(COMPOSER_TIP_FILE, 'utf8');
        expect(src).toMatch(/pulsatingDotTranslate=\{\{\s*x:\s*16,\s*y:\s*-12\s*\}\}/);
    });
});

// ---- 3b.7.36: category selector cascade ---------------------------------------------------------------

type Spec = [number, number, number];

function specificity(sel: string): Spec {
    const s = sel.replace(/::[\w-]+/g, ' x');
    const ids = (s.match(/#[\w-]+/g) ?? []).length;
    const classes = (s.match(/\.[\w-]+|\[[^\]]+\]|:(?!not\b|is\b|where\b|has\b)[\w-]+/g) ?? []).length;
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

type CDecl = {prop: string; value: string; important: boolean};
type CRule = {file: string; selectors: string[]; decls: CDecl[]};

function rulesOf(file: string, css: string): CRule[] {
    const out: CRule[] = [];
    postcss.parse(css).walkRules((rule) => {
        if (inAtRule(rule)) {
            return;
        }
        const decls: CDecl[] = [];
        rule.walkDecls((d) => {
            if (d.parent === rule) {
                decls.push({prop: d.prop, value: d.value.replace(/\s*!important\s*$/, ''), important: Boolean(d.important) || (/!important/).test(d.value)});
            }
        });
        out.push({file, selectors: rule.selectors, decls});
    });
    return out;
}

const toState = (sel: string) => sel.
    replace(/:hover(?![\w-])/g, '.is-hover').
    replace(/:focus-within(?![\w-])/g, '.is-focus-within').
    replace(/:focus(?![\w-])/g, '.is-focus');

function safeMatches(el: Element, sel: string): boolean {
    if ((/::|:-(ms|moz|webkit)-/).test(sel)) {
        return false;
    }
    try {
        return el.matches(toState(sel));
    } catch {
        return false;
    }
}

type Hit = CDecl & {spec: Spec; order: number; file: string; selector: string};

// Winning declaration for any of `props` (pass a shorthand together with its longhand).
function winner(el: Element, rules: CRule[], props: string[]): Hit | undefined {
    let best: Hit | undefined;
    rules.forEach((r, order) => {
        const matching = r.selectors.filter((s) => safeMatches(el, s));
        if (!matching.length) {
            return;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop()!;
        for (const d of r.decls) {
            if (!props.includes(d.prop)) {
                continue;
            }
            const hit: Hit = {...d, spec, order, file: r.file, selector: matching.join(', ')};
            if (!best ||
                (hit.important && !best.important) ||
                (hit.important === best.important && (cmpSpec(spec, best.spec) > 0 || (cmpSpec(spec, best.spec) === 0 && order >= best.order)))) {
                best = hit;
            }
        }
    });
    return best;
}

function emotionRules(): CRule[] {
    const texts: string[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
        for (const r of Array.from((sheet as CSSStyleSheet).cssRules)) {
            texts.push(r.cssText);
        }
    }
    return rulesOf('emotion(react-select)', texts.join('\n'));
}

const SCSS_RULES = [...rulesOf('input.scss', compileScss(INPUT_FILE)), ...rulesOf('category_selector.scss', compileScss(CS_FILE))];

const baseState = {
    entities: {
        general: {config: {FeatureFlagManagedChannelCategories: 'true'}},
        teams: {currentTeamId: 'team1'},
        channelCategories: {byId: {}, orderByTeam: {}, managedCategoryMappings: {team1: {channel1: 'Operations', channel2: 'Intel'}}},
    },
};

type Props = {value?: string; disabled?: boolean; menuPortalTargetId?: string};

function renderSelector(p: Props = {}) {
    return renderWithContext(
        React.createElement(CategorySelector, {value: p.value ?? '', onChange: jest.fn(), getOptions: makeGetSidebarCategoryNamesForTeam(), disabled: p.disabled, menuPortalTargetId: p.menuPortalTargetId}),
        baseState as never,
    );
}

function orders(): Array<[string, CRule[]]> {
    const emo = emotionRules();
    expect(emo.some((r) => r.selectors.some((s) => (/-control$/).test(s)))).toBe(true);
    return [['scss after emotion', [...emo, ...SCSS_RULES]], ['emotion after scss', [...SCSS_RULES, ...emo]]];
}

function control(): Element {
    const el = document.querySelector('.CategorySelector__controlContainer .CategorySelector__control');
    expect(el).not.toBeNull();
    return el!;
}

function isClear(v: string | undefined): boolean {
    return v === 'transparent' || v === 'none';
}

function px(v: string | undefined): number | undefined {
    if (!v) {
        return undefined;
    }
    const m = v.match(/^calc\(var\(--sp-control-height-32\)\s*-\s*(\d+)px\)$/);
    if (m) {
        return 32 - Number(m[1]); // --sp-control-height-32: 32px (_sp_tokens.scss)
    }
    const n = v.match(/^(\d+(?:\.\d+)?)px$/);
    return n ? Number(n[1]) : undefined;
}

describe('3b.7.36 AC: compiled .CategorySelector__control', () => {
    const decls = declsFor(compileScss(CS_FILE), '.CategorySelector__controlContainer .CategorySelector__control');
    const get = (prop: string) => decls.filter((d) => d.prop === prop).pop()?.value;

    test('background-color is transparent', () => {
        expect(get('background-color')).toBe('transparent');
    });

    test('height is calc(var(--sp-control-height-32) - 2px) and the token is 32px', () => {
        expect(get('height')).toBe('calc(var(--sp-control-height-32) - 2px)');
        const tok = declsFor(compileScss(TOKENS_FILE), ':root').find((d) => d.prop === '--sp-control-height-32');
        expect(tok?.value).toBe('32px');
    });

    test('control has no border of its own (fieldset border is the only frame)', () => {
        expect(get('border')).toBe('none');
        expect(get('box-shadow')).toBe('none');
    });
});

describe('3b.7.36 edge: cascade over react-select emotion rules', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    test('rest state: control background is transparent and border none in both source orders', () => {
        renderSelector();
        for (const [name, rules] of orders()) {
            const bg = winner(control(), rules, ['background', 'background-color']);
            expect({name, value: bg?.value, file: bg?.file}).toEqual({name, value: 'transparent', file: 'category_selector.scss'});
            const border = winner(control(), rules, ['border', 'border-style']);
            expect({name, value: border?.value}).toEqual({name, value: 'none'});
        }
    });

    test('focused + menu open (and hovered): no opaque background returns', async () => {
        renderSelector({value: 'Operations'});
        await userEvent.click(screen.getByRole('combobox'));
        const ctl = control();
        expect(ctl.className).toMatch(/CategorySelector__control--is-focused/);
        expect(ctl.className).toMatch(/CategorySelector__control--menu-is-open/);
        document.querySelector('.Input_fieldset')!.classList.add('is-focus-within');
        for (const hover of [false, true]) {
            ctl.classList.toggle('is-hover', hover);
            for (const [name, rules] of orders()) {
                const bg = winner(ctl, rules, ['background', 'background-color']);
                expect({name, hover, clear: isClear(bg?.value), value: bg?.value}).toEqual({name, hover, clear: true, value: bg?.value});
                const border = winner(ctl, rules, ['border', 'border-style']);
                expect({name, hover, value: border?.value}).toEqual({name, hover, value: 'none'});
                const shadow = winner(ctl, rules, ['box-shadow']);
                expect({name, hover, value: shadow?.value}).toEqual({name, hover, value: 'none'});
            }
        }
    });

    test('disabled: react-select grey surface does not come back', () => {
        renderSelector({disabled: true});
        const ctl = control();
        expect(ctl.className).toMatch(/CategorySelector__control--is-disabled/);
        for (const [name, rules] of orders()) {
            const bg = winner(ctl, rules, ['background', 'background-color']);
            expect({name, value: bg?.value}).toEqual({name, value: 'transparent'});
        }
    });

    test.each([
        ['inline menu', undefined],
        ['portalled menu', 'cs-portal-target'],
    ])('open %s keeps an opaque popup background', async (_label, portalId) => {
        if (portalId) {
            const target = document.createElement('div');
            target.id = portalId;
            document.body.appendChild(target);
        }
        renderSelector({menuPortalTargetId: portalId});
        await userEvent.click(screen.getByRole('combobox'));
        const menu = document.querySelector('.CategorySelector__menu');
        expect(menu).not.toBeNull();
        if (portalId) {
            expect(menu!.closest('.CategorySelector')).toBeNull();
        }
        for (const [name, rules] of orders()) {
            const bg = winner(menu!, rules, ['background', 'background-color']);
            expect({name, clear: isClear(bg?.value) || (/rgba\([^)]*,\s*0(\.\d+)?\)$/).test(bg?.value ?? '')}).toEqual({name, clear: false});
            expect({name, value: bg?.value, important: bg?.important}).toEqual({name, value: 'var(--center-channel-bg)', important: true});
        }
    });

    test('error state: fieldset paints the error border; the control neither borders nor covers it', () => {
        renderSelector({value: 'Operations'});
        const fieldset = document.querySelector('.Input_fieldset')!;
        fieldset.classList.add('Input_fieldset___error');
        for (const state of ['rest', 'is-hover', 'is-focus-within']) {
            fieldset.classList.remove('is-hover', 'is-focus-within');
            if (state !== 'rest') {
                fieldset.classList.add(state);
            }
            for (const [name, rules] of orders()) {
                const fsBorder = winner(fieldset, rules, ['border', 'border-color']);
                expect({name, state, value: fsBorder?.value}).toEqual({name, state, value: 'var(--error-text)'});
                const ctl = control();
                expect({name, state, bg: winner(ctl, rules, ['background', 'background-color'])?.value}).toEqual({name, state, bg: 'transparent'});
                expect({name, state, border: winner(ctl, rules, ['border', 'border-style'])?.value}).toEqual({name, state, border: 'none'});
            }
        }
    });

    test('used height is 30px (min-height must not exceed it) so the 1px fieldset border fits in 32px', () => {
        renderSelector({value: 'Operations'});
        for (const [name, rules] of orders()) {
            const h = px(winner(control(), rules, ['height'])?.value);
            const minHit = winner(control(), rules, ['min-height']);
            const min = px(minHit?.value) ?? 0;
            const used = Math.max(h ?? 0, min);
            expect({name, height: h, minHeight: minHit ? `${minHit.value} (${minHit.file} ${minHit.selector})` : 'none', used}).
                toEqual(expect.objectContaining({name, height: 30, used: 30}));
        }
    });

    test('value text is vertically centred: control and inner value row align-items center, no vertical padding skew', () => {
        renderSelector({value: 'Operations'});
        for (const [name, rules] of orders()) {
            expect({name, v: winner(control(), rules, ['align-items'])?.value}).toEqual({name, v: 'center'});
            expect({name, v: winner(control(), rules, ['display'])?.value}).toEqual({name, v: 'flex'});
            const inner = document.querySelector('.CategorySelector__valueContainerInner')!;
            expect({name, v: winner(inner, rules, ['align-items'])?.value}).toEqual({name, v: 'center'});
            expect({name, v: winner(inner, rules, ['display'])?.value}).toEqual({name, v: 'flex'});
            const single = document.querySelector('.CategorySelector__single-value')!;
            expect(single.textContent).toBe('Operations');
            for (const prop of ['top', 'bottom', 'margin-top', 'margin-bottom', 'padding-top', 'padding-bottom']) {
                expect({name, prop, v: winner(single, rules, [prop])?.value}).toEqual({name, prop, v: undefined});
            }
        }
    });
});
