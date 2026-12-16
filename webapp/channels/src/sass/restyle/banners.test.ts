// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';
import React from 'react';

import 'tests/helpers/localstorage';

import {Preferences} from 'mattermost-redux/constants';

import AlertBanner from 'components/alert_banner';
import type {ModeType} from 'components/alert_banner';
import AnnouncementBar from 'components/announcement_bar/default_announcement_bar/announcement_bar';

import {renderWithContext} from 'tests/react_testing_utils';
import {AnnouncementBarTypes} from 'utils/constants';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

// 3b.4.29: banners (docs/plans/phase-3b-restyle.md §2 row 3b.4.29, §1, §8). _announcement-bar.scss and
// alert_banner.scss are checked as compiled CSS. The cascade tests render the real AnnouncementBar and AlertBanner,
// pick every compiled rule whose selector matches the element and resolve !important, specificity and source order,
// walking up the tree for inherited properties. The bar-height tests compile the three layout files that offset
// content by $announcement-bar-height and evaluate the compiled calc() for 1 and 2 stacked bars.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');

const BAR_FILE = path.join(sassDir, 'components', '_announcement-bar.scss');
const ALERT_FILE = path.join(srcDir, 'components', 'alert_banner', 'alert_banner.scss');
const VARIABLES_FILE = path.join(sassDir, 'utils', '_variables.scss');

const barCss = compileScss(BAR_FILE);
const alertCss = compileScss(ALERT_FILE);
const tokensCss = compileScss(path.join(sassDir, 'base', '_sp_tokens.scss'));
const mobileCss = compileScss(path.join(sassDir, 'responsive', '_mobile.scss'));
const signupCss = compileScss(path.join(sassDir, 'routes', '_signup.scss'));
const adminCss = compileScss(path.join(sassDir, 'routes', '_admin-console.scss'));
const newChannelCss = compileScss(path.join(srcDir, 'components', 'new_channel_modal', 'new_channel_modal.scss'));

function resolved(css: string, selector: string, includeAtRules = false): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(css, selector, includeAtRules)) {
        out[d.prop] = d.value;
    }
    return out;
}

const rootTokens = resolved(tokensCss, ':root');

function tokenPx(name: string): number {
    const m = (/^(\d+(?:\.\d+)?)px$/).exec(rootTokens[name] ?? '');
    if (!m) {
        throw new Error(`${name} is not a px token: ${rootTokens[name]}`);
    }
    return Number(m[1]);
}

const BAR = '.announcement-bar';
const BAR_TEXT = '.announcement-bar .announcement-bar__text > span';
const BAR_HEIGHT = 'var(--sp-control-height-32)';

const BAR_STATES: Array<[string, string]> = [
    ['.announcement-bar-critical', 'var(--error-text)'],
    ['.announcement-bar-success', 'var(--sp-positive-solid)'],
    ['.announcement-bar-advisor', 'var(--sp-primary)'],
    ['.announcement-bar-advisor-ack', 'var(--sp-positive-solid)'],
    ['.announcement-bar-warning', 'var(--sp-warning)'],
];

const APP_MODES: Array<[ModeType, string, string]> = [
    ['info', 'rgba(var(--button-bg-rgb), 0.08)', 'var(--sp-primary)'],
    ['danger', 'rgba(var(--error-text-color-rgb), 0.08)', 'var(--error-text)'],
    ['success', 'var(--sp-card-bg)', 'var(--sp-positive)'],
    ['warning', 'var(--sp-card-bg)', 'var(--sp-warning)'],
];

// ---- 1. announcement bar: exact compiled tokens ---------------------------------------------------

describe('3b.4.29 announcement bar compiled values', () => {
    test('bar: 32 high (min = max = --sp-control-height-32), primary fill, white text', () => {
        expect(resolved(barCss, BAR)).toMatchObject({
            'min-height': BAR_HEIGHT,
            'max-height': BAR_HEIGHT,
            'background-color': 'var(--sp-primary)',
            color: 'rgb(255, 255, 255)',
        });
    });

    test('--sp-control-height-32 is 32px', () => {
        expect(tokenPx('--sp-control-height-32')).toBe(32);
    });

    test('text: 14 / 500 tokens, the 20px line-height fits inside the 32px bar', () => {
        const r = resolved(barCss, BAR_TEXT);
        expect(r['font-size']).toBe('var(--sp-font-size-14)');
        expect(r['font-weight']).toBe('var(--sp-font-weight-500)');
        expect(rootTokens['--sp-font-size-14']).toBe('14px');
        expect(rootTokens['--sp-font-weight-500']).toBe('500');
        expect(parseFloat(r['line-height'])).toBeLessThanOrEqual(tokenPx('--sp-control-height-32'));
    });

    test.each(BAR_STATES)('state %s: solid fill %s', (sel, fill) => {
        expect(declsFor(barCss, sel).filter((d) => d.prop.startsWith('background'))).toEqual([{prop: 'background-color', value: fill}]);
    });

    test('warning keeps dark text (--sp-on-warning) on the bar and on its CTA', () => {
        expect(resolved(barCss, '.announcement-bar-warning').color).toBe('var(--sp-on-warning)');
        expect(resolved(barCss, '.announcement-bar-warning .announcement-bar__text .announcement-bar__cta')).toMatchObject({
            '--button-fg': 'var(--sp-on-warning)',
            'border-color': 'var(--sp-on-warning)',
        });
    });

    test('general bar is untouched (#3d3c40)', () => {
        expect(resolved(barCss, '.announcement-bar-general')['background-color']).toBe('#3d3c40');
    });

    test('the old fills (#579eff, #f74343, #06d6a0, --yellow-400) and the 13/600 text are gone', () => {
        expect(barCss).not.toMatch(/#579eff|#f74343|#06d6a0|--yellow-400/i);
        expect(declsFor(barCss, BAR_TEXT).filter((d) => d.prop === 'font-weight').map((d) => d.value)).toEqual(['var(--sp-font-weight-500)']);
    });

    test('the bar no longer reads $announcement-bar-height (one source of truth: the token)', () => {
        expect(fs.readFileSync(BAR_FILE, 'utf8')).not.toMatch(/\$announcement-bar-height/);
    });
});

// ---- 2. alert banner: exact compiled tokens -------------------------------------------------------

describe('3b.4.29 alert banner compiled values', () => {
    test('base: radius 8, 1px --sp-border', () => {
        const r = resolved(alertCss, '.AlertBanner');
        expect(r.border).toBe('1px solid var(--sp-border)');
        expect(r['border-radius']).toBe('var(--sp-radius-8)');
        expect(rootTokens['--sp-radius-8']).toBe('8px');
    });

    test.each(APP_MODES)('--app %s: fill %s, icon %s', (mode, fill, icon) => {
        expect(resolved(alertCss, `.AlertBanner--app.${mode}`).background).toBe(fill);
        expect(resolved(alertCss, `.AlertBanner--app.${mode} .AlertBanner__icon`).color).toBe(icon);
    });

    test.each(APP_MODES)('--app %s: no border-color override, so the neutral --sp-border holds', (mode) => {
        expect(declsFor(alertCss, `.AlertBanner--app.${mode}`).filter((d) => d.prop.startsWith('border'))).toEqual([]);
    });

    test('--app: the old sidebar/away/online theme colours are gone', () => {
        const app: string[] = [];
        postcss.parse(alertCss).walkRules((r) => {
            if (r.selector.includes('AlertBanner--app')) {
                r.walkDecls((d) => {
                    app.push(d.value);
                });
            }
        });
        expect(app.join(' ')).not.toMatch(/--(sidebar-text-active-border|away-indicator|online-indicator)/);
    });
});

// ---- 3. AlertBanner--sys unchanged ----------------------------------------------------------------

// Accepted as-is (fix round 2): the base .AlertBanner radius 8 also reaches the --sys (System Console) banners;
// only their --sys rules below are pinned as unchanged.

describe('3b.4.29 AlertBanner--sys unchanged', () => {
    test('compiled --sys rules are exactly the pre-change rules', () => {
        const rules: string[] = [];
        postcss.parse(alertCss).walkRules((r) => {
            if (r.selector.includes('AlertBanner--sys')) {
                const decls: string[] = [];
                r.walkDecls((d) => {
                    decls.push(`${d.prop}: ${d.value}`);
                });
                rules.push(`${r.selector} { ${decls.join('; ')} }`);
            }
        });
        expect(rules).toEqual([
            '.AlertBanner--sys.danger { border-color: rgba(var(--sys-error-text-color-rgb), 0.24); background: rgba(var(--sys-error-text-color-rgb), 0.08) }',
            '.AlertBanner--sys.danger .AlertBanner__icon { color: var(--sys-error-text) }',
            '.AlertBanner--sys.info { border-color: rgba(var(--sys-sidebar-text-active-border-rgb), 0.24); background: rgba(var(--sys-sidebar-text-active-border-rgb), 0.08) }',
            '.AlertBanner--sys.info .AlertBanner__icon { color: var(--sys-sidebar-text-active-border) }',
            '.AlertBanner--sys.warning { border-color: rgba(var(--sys-away-indicator-rgb), 0.24); background: rgba(var(--sys-away-indicator-rgb), 0.08) }',
            '.AlertBanner--sys.warning .AlertBanner__icon { color: var(--sys-away-indicator) }',
            '.AlertBanner--sys.success { border-color: rgba(var(--sys-online-indicator-rgb), 0.16); background: rgba(var(--sys-online-indicator-rgb), 0.08) }',
            '.AlertBanner--sys.success .AlertBanner__icon { color: var(--sys-online-indicator) }',
            '.AlertBanner--sys .AlertBanner__body { color: var(--sys-center-channel-color) }',
            '.AlertBanner--sys .AlertBanner__closeButton { color: rgba(var(--sys-center-channel-color-rgb), 0.75) }',
        ]);
    });
});

// ---- 4. bar height = layout offsets -----------------------------------------------------------------

// px value of `32px`, `75px` or `calc(var(--announcement-bar-count, 1) * 32px)` for a given bar count
// (undefined = the custom property is not set, so the fallback 1 applies).
function offsetPx(value: string, count?: number): number {
    const v = value.trim();
    const calc = (/^calc\(var\(--announcement-bar-count,\s*(\d+)\)\s*\*\s*(\d+(?:\.\d+)?)px\)$/).exec(v);
    if (calc) {
        return (count ?? Number(calc[1])) * Number(calc[2]);
    }
    const px = (/^(\d+(?:\.\d+)?)px$/).exec(v);
    if (px) {
        return Number(px[1]);
    }
    throw new Error(`cannot resolve ${value}`);
}

const MOBILE_MODAL = '.app__body.announcement-bar--fixed .modal';
const SIGNUP_HEADER = 'body.announcement-bar--fixed .signup-header';
const ADMIN_SIDEBAR = 'body.announcement-bar--fixed .admin-sidebar';
const BACKSTAGE = 43;
const NEW_CHANNEL_WRAPPER = '.app__body.announcement-bar--fixed .new-channel-modal .modal-content .GenericModal__wrapper';

describe('3b.4.29 bar height lines up with the layout offsets', () => {
    const barPx = tokenPx('--sp-control-height-32');

    test('$announcement-bar-height is 32px in utils/_variables.scss, equal to the bar token', () => {
        const m = (/^\$announcement-bar-height:\s*(\d+)px;/m).exec(fs.readFileSync(VARIABLES_FILE, 'utf8'));
        expect(m).not.toBeNull();
        expect(Number(m![1])).toBe(barPx);
    });

    test('$backstage-bar-height is still 43px (admin sidebar offset adds it)', () => {
        expect(fs.readFileSync(VARIABLES_FILE, 'utf8')).toMatch(/^\$backstage-bar-height:\s*43px;/m);
    });

    test('mobile modal offset compiles to count * 32px', () => {
        expect(resolved(mobileCss, MOBILE_MODAL, true)['padding-top']).toBe('calc(var(--announcement-bar-count, 1) * 32px)');
    });

    test('signup header offset compiles to count * 32px', () => {
        expect(resolved(signupCss, SIGNUP_HEADER).top).toBe('calc(var(--announcement-bar-count, 1) * 32px)');
    });

    test.each([
        ['mobile modal padding-top', () => resolved(mobileCss, MOBILE_MODAL, true)['padding-top']],
        ['signup header top', () => resolved(signupCss, SIGNUP_HEADER).top],
    ])('%s: equals the stacked bar height for 1 and 2 bars and for the unset fallback', (_name, get) => {
        const value = get();
        expect(offsetPx(value)).toBe(barPx);
        expect(offsetPx(value, 1)).toBe(barPx);
        expect(offsetPx(value, 2)).toBe(2 * barPx);
        expect(offsetPx(value, 0)).toBe(0);
    });

    // Accepted as-is (fix round 2): the admin sidebar offset is fixed at one bar and does not scale with
    // --announcement-bar-count, so with 2 stacked bars it is one bar short (pre-existing).
    test('admin sidebar: top = one 32px bar + 43px backstage, padding-bottom = one 32px bar', () => {
        const r = resolved(adminCss, ADMIN_SIDEBAR);
        expect(offsetPx(r.top)).toBe(barPx + BACKSTAGE);
        expect(offsetPx(r['padding-bottom'])).toBe(barPx);
    });

    test('new channel modal (mobile): the wrapper height subtracts exactly one bar height', () => {
        const height = resolved(newChannelCss, NEW_CHANNEL_WRAPPER, true).height;
        const m = (/^calc\(100vh - (\d+(?:\.\d+)?)px\)$/).exec(height ?? '');
        expect(m).not.toBeNull();
        expect(Number(m![1])).toBe(barPx);
    });

    test('no 40px offset is left in any compiled .announcement-bar--fixed rule of the three files', () => {
        const left: string[] = [];
        for (const css of [mobileCss, signupCss, adminCss]) {
            postcss.parse(css).walkRules((r) => {
                if (r.selector.includes('announcement-bar--fixed')) {
                    r.walkDecls((d) => {
                        if ((/\b40px\b|\b83px\b/).test(d.value)) {
                            left.push(`${r.selector} { ${d.prop}: ${d.value} }`);
                        }
                    });
                }
            });
        }
        expect(left).toEqual([]);
    });

    test('the bar height is fixed: min-height equals max-height, so stacked bars add exactly 32px each', () => {
        const r = resolved(barCss, BAR);
        expect(r['min-height']).toBe(r['max-height']);
    });
});

// ---- 5. cascade on the rendered components ------------------------------------------------------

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

const RULES: CRule[] = [];
for (const css of [barCss, alertCss]) {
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
        RULES.push({selectors: rule.selectors, decls, order: RULES.length});
    });
}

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

function background(el: Element): string | undefined {
    return own(el, 'background-color') ?? own(el, 'background');
}

function q(root: ParentNode, sel: string): Element {
    const el = root.querySelector(sel);
    if (!el) {
        throw new Error(`no element for ${sel}`);
    }
    return el;
}

const barActions = {incrementAnnouncementBarCount: jest.fn(), decrementAnnouncementBarCount: jest.fn()};

function renderBar(props: Record<string, unknown>) {
    return renderWithContext(React.createElement(AnnouncementBar, {
        showCloseButton: true,
        handleClose: jest.fn(),
        message: React.createElement('span', null, 'Banner text'),
        announcementBarCount: 0,
        actions: barActions,
        ...props,
    } as unknown as React.ComponentProps<typeof AnnouncementBar>)).container;
}

const RENDERED_STATES: Array<[string, string, string]> = [
    [AnnouncementBarTypes.CRITICAL, 'announcement-bar-critical', 'var(--error-text)'],
    [AnnouncementBarTypes.DEVELOPER, 'announcement-bar-critical', 'var(--error-text)'],
    [AnnouncementBarTypes.SUCCESS, 'announcement-bar-success', 'var(--sp-positive-solid)'],
    [AnnouncementBarTypes.ADVISOR, 'announcement-bar-advisor', 'var(--sp-primary)'],
    [AnnouncementBarTypes.ADVISOR_ACK, 'announcement-bar-advisor-ack', 'var(--sp-positive-solid)'],
    [AnnouncementBarTypes.WARNING, 'announcement-bar-warning', 'var(--sp-warning)'],
];

describe('3b.4.29 cascade on the rendered AnnouncementBar', () => {
    afterEach(() => {
        document.documentElement.style.removeProperty('--announcement-bar-count');
        document.body.classList.remove('announcement-bar--fixed');
    });

    test.each(RENDERED_STATES)('type %s: class %s, fill %s, 32 high, 14/500 text', (type, cls, fill) => {
        const bar = q(renderBar({type}), '.announcement-bar');
        expect(bar.classList.contains(cls)).toBe(true);
        expect(background(bar)).toBe(fill);
        expect(own(bar, 'min-height')).toBe(BAR_HEIGHT);
        expect(own(bar, 'max-height')).toBe(BAR_HEIGHT);
        const span = q(bar, '.announcement-bar__text > span');
        expect(computed(span, 'font-size')).toBe('var(--sp-font-size-14)');
        expect(computed(span, 'font-weight')).toBe('var(--sp-font-weight-500)');
    });

    test.each(RENDERED_STATES.filter(([type]) => type !== AnnouncementBarTypes.WARNING))('type %s: message and close link are white', (type) => {
        const bar = q(renderBar({type}), '.announcement-bar');
        expect(computed(q(bar, '.announcement-bar__text > span'), 'color')).toBe('rgb(255, 255, 255)');
        expect(computed(q(bar, '.announcement-bar__close'), 'color')).toBe('rgb(255, 255, 255)');
    });

    test('warning: message and close link resolve to dark --sp-on-warning (inherit !important beats the white close)', () => {
        const bar = q(renderBar({type: AnnouncementBarTypes.WARNING}), '.announcement-bar');
        expect(computed(q(bar, '.announcement-bar__text > span'), 'color')).toBe('var(--sp-on-warning)');
        expect(computed(q(bar, '.announcement-bar__close'), 'color')).toBe('var(--sp-on-warning)');
    });

    test('no type given: defaults to critical (--error-text)', () => {
        const bar = q(renderBar({}), '.announcement-bar');
        expect(bar.classList.contains('announcement-bar-critical')).toBe(true);
        expect(background(bar)).toBe('var(--error-text)');
    });

    test('announcement type has no state class: falls back to the base --sp-primary fill', () => {
        const bar = q(renderBar({type: AnnouncementBarTypes.ANNOUNCEMENT}), '.announcement-bar');
        expect([...bar.classList].filter((c) => c.startsWith('announcement-bar'))).toEqual(['announcement-bar']);
        expect(background(bar)).toBe('var(--sp-primary)');
    });

    test('admin custom colours: inline style wins over the token fill', () => {
        const bar = q(renderBar({color: '#123456', textColor: '#ffffff'}), '.announcement-bar') as HTMLElement;
        expect(bar.style.backgroundColor).toBe('rgb(18, 52, 86)');
        expect(bar.style.color).toBe('rgb(255, 255, 255)');
    });

    test('empty message renders nothing', () => {
        expect(renderBar({message: ''}).querySelector('.announcement-bar')).toBeNull();
    });

    test('two stacked bars set --announcement-bar-count to 2 and add the fixed class', () => {
        renderBar({announcementBarCount: 1});
        expect(document.documentElement.style.getPropertyValue('--announcement-bar-count')).toBe('2');
        expect(document.body.classList.contains('announcement-bar--fixed')).toBe(true);
        const signup = resolved(signupCss, SIGNUP_HEADER).top;
        expect(offsetPx(signup, 2)).toBe(2 * tokenPx('--sp-control-height-32'));
    });
});

describe('3b.4.29 cascade on the rendered AlertBanner', () => {
    const renderAlert = (mode: ModeType, variant?: 'app' | 'sys') => renderWithContext(
        React.createElement(AlertBanner, {mode, variant, title: 'Title', message: 'Message', onDismiss: jest.fn()}),
    ).container;

    test.each(APP_MODES)('app %s: radius 8, 1px --sp-border, fill and icon colour', (mode, fill, icon) => {
        const el = q(renderAlert(mode, 'app'), '.AlertBanner');
        expect(el.classList.contains('AlertBanner--app')).toBe(true);
        expect(own(el, 'border')).toBe('1px solid var(--sp-border)');
        expect(own(el, 'border-color')).toBeUndefined();
        expect(own(el, 'border-radius')).toBe('var(--sp-radius-8)');
        expect(background(el)).toBe(fill);
        expect(computed(q(el, '.AlertBanner__icon'), 'color')).toBe(icon);
    });

    test.each([
        ['danger', 'rgba(var(--sys-error-text-color-rgb), 0.24)', 'var(--sys-error-text)'],
        ['info', 'rgba(var(--sys-sidebar-text-active-border-rgb), 0.24)', 'var(--sys-sidebar-text-active-border)'],
        ['warning', 'rgba(var(--sys-away-indicator-rgb), 0.24)', 'var(--sys-away-indicator)'],
        ['success', 'rgba(var(--sys-online-indicator-rgb), 0.16)', 'var(--sys-online-indicator)'],
    ] as Array<[ModeType, string, string]>)('default (sys) %s: its tinted border colour still beats the base --sp-border', (mode, border, icon) => {
        const el = q(renderAlert(mode), '.AlertBanner');
        expect(el.classList.contains('AlertBanner--sys')).toBe(true);
        expect(own(el, 'border-color')).toBe(border);
        expect(computed(q(el, '.AlertBanner__icon'), 'color')).toBe(icon);
    });
});

// ---- 6. contrast on the built-in themes -------------------------------------------------------------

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

const WHITE = '#ffffff';
const SP_WARNING = rootTokens['--sp-warning'];
const SP_POSITIVE_SOLID = rootTokens['--sp-positive-solid'];
const SP_ON_WARNING = rootTokens['--sp-on-warning'];
const THEMES = Object.entries(Preferences.THEMES);

function declaredIn(name: string): string[] {
    const blocks: string[] = [];
    postcss.parse(tokensCss).walkDecls(name, (d) => {
        blocks.push(...(d.parent as Rule).selectors);
    });
    return blocks;
}

describe('3b.4.29 bar text contrast', () => {
    test('--sp-warning is a fixed hex declared only in :root (same on every built-in theme)', () => {
        expect(SP_WARNING).toMatch(/^#[0-9a-f]{6}$/i);
        expect(declaredIn('--sp-warning')).toEqual([':root']);
    });

    test.each([
        ['--sp-positive-solid', '#037A47'],
        ['--sp-on-warning', '#1E1F21'],
    ])('%s is %s, declared only in :root', (name, hex) => {
        expect(rootTokens[name]).toBe(hex);
        expect(declaredIn(name)).toEqual([':root']);
    });

    test('warning: dark --sp-on-warning text reads better on --sp-warning than white would', () => {
        expect(contrast(SP_ON_WARNING, SP_WARNING)).toBeGreaterThan(contrast(WHITE, SP_WARNING));
    });

    // 14/500 is not large text, so the AA body-text bar of 4.5:1 applies (fix round 2: 7.41:1).
    test('warning: dark text on --sp-warning is at least 4.5:1', () => {
        expect(contrast(SP_ON_WARNING, SP_WARNING)).toBeGreaterThanOrEqual(4.5);
    });

    // Fix round 2: the solid success fill is the darker --sp-positive-solid (5.41:1); --sp-positive gave 3.39:1.
    test('success / advisor-ack: white text on --sp-positive-solid is at least 4.5:1', () => {
        expect(contrast(WHITE, SP_POSITIVE_SOLID)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(THEMES)('%s: white text on the info/advisor fill (--sp-primary = buttonBg) is at least 4.5:1', (_name, t) => {
        expect(rootTokens['--sp-primary']).toBe('var(--button-bg)');
        expect(contrast(WHITE, t.buttonBg)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(THEMES)('%s: white text on the critical fill (--error-text = errorTextColor) is at least 4.5:1', (_name, t) => {
        expect(contrast(WHITE, t.errorTextColor)).toBeGreaterThanOrEqual(4.5);
    });
});

// ---- 7. token rule (ADR-053) and §8.11 ----------------------------------------------------------------

function markedDecls(file: string): Decl[] {
    return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.includes('// ADR-053')).map((l) => {
        const m = (/^\s*([\w-]+)\s*:\s*(.+?);\s*\/\/ ADR-053/).exec(l);
        if (!m) {
            throw new Error(`unparsable ADR-053 line in ${file}: ${l}`);
        }
        return {prop: m[1], value: m[2]};
    });
}

function allDecls(css: string): Decl[] {
    const out: Decl[] = [];
    postcss.parse(css).walkDecls((d) => {
        out.push({prop: d.prop, value: d.value});
    });
    return out;
}

describe('3b.4.29 token rule (ADR-053)', () => {
    test.each([
        ['_announcement-bar.scss', 13, BAR_FILE],
        ['alert_banner.scss', 9, ALERT_FILE],
    ])('%s carries %i ADR-053 lines, all passing the token rule', (_name, count, file) => {
        const decls = markedDecls(file as string);
        expect(decls).toHaveLength(count as number);
        expect(tokenViolations(decls)).toEqual([]);
    });

    test.each([
        ['_announcement-bar.scss', BAR_FILE, barCss],
        ['alert_banner.scss', ALERT_FILE, alertCss],
    ])('%s: each ADR-053 line is in the compiled output (not stale)', (_name, file, css) => {
        const compiled = allDecls(css);
        for (const d of markedDecls(file)) {
            expect(compiled).toContainEqual(d);
        }
    });

    test('added sizes and weights are --sp-font-* tokens, heights are --sp-control-height-* tokens', () => {
        for (const d of [...markedDecls(BAR_FILE), ...markedDecls(ALERT_FILE)]) {
            if (d.prop.startsWith('font-')) {
                expect(d.value).toMatch(/^var\(--sp-font-(size|weight)-\d+\)$/);
            }
            if (d.prop.endsWith('height')) {
                expect(d.value).toMatch(/^var\(--sp-control-height-\d+\)$/);
            }
        }
    });

    test('every --sp-* token the two files use is declared in _sp_tokens.scss', () => {
        const declared = new Set<string>();
        postcss.parse(tokensCss).walkDecls((d) => {
            if (d.prop.startsWith('--')) {
                declared.add(d.prop);
            }
        });
        const used = [...`${barCss}${alertCss}`.matchAll(/var\((--sp-[\w-]+)\)/g)].map((m) => m[1]);
        expect(used.filter((t) => !declared.has(t))).toEqual([]);
    });
});

// Value of a token in a built-in theme: the theme block overrides :root.
function themeValue(name: string, theme: 'light' | 'dark'): string | undefined {
    let v: string | undefined;
    postcss.parse(tokensCss).walkRules((r) => {
        if (r.selectors.includes(':root') || r.selectors.includes(`html[data-sp-theme=${theme}]`)) {
            r.walkDecls(name, (d) => {
                if (r.selectors.includes(`html[data-sp-theme=${theme}]`) || v === undefined) {
                    v = d.value;
                }
            });
        }
    });
    return v;
}

function reachesColorMix(name: string, theme: 'light' | 'dark', depth = 0): boolean {
    const v = themeValue(name, theme);
    if (!v || depth > 5) {
        return false;
    }
    if ((/color-mix\(/).test(v)) {
        return true;
    }
    return [...v.matchAll(/var\((--sp-[\w-]+)/g)].some((m) => reachesColorMix(m[1], theme, depth + 1));
}

describe('3b.4.29 §8.11 no color-mix on the built-in themes', () => {
    test('neither compiled file contains color-mix', () => {
        expect(barCss).not.toMatch(/color-mix/);
        expect(alertCss).not.toMatch(/color-mix/);
    });

    test.each(['light', 'dark'] as const)('%s: no --sp-* token the two files use resolves to color-mix', (theme) => {
        const used = [...new Set([...`${barCss}${alertCss}`.matchAll(/var\((--sp-[\w-]+)\)/g)].map((m) => m[1]))];
        expect(used.length).toBeGreaterThan(0);
        expect(used.filter((t) => reachesColorMix(t, theme))).toEqual([]);
    });
});
