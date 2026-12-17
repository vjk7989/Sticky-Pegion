// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';
import React from 'react';

import {Preferences} from 'mattermost-redux/constants';

import Login from 'components/login/login';
import LoginMfa from 'components/login/login_mfa';
import Signup from 'components/signup/signup';

import {renderWithContext} from 'tests/react_testing_utils';
import {WindowSizes} from 'utils/constants';

import type {GlobalState} from 'types/store';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';

// 3b.4.24: login, signup and MFA (docs/plans/phase-3b-restyle.md §2 row 3b.4.24, §1, §8). The four scss files and
// the shared input widget are compiled and checked as compiled CSS. The cascade tests render the real components,
// pick every compiled rule whose selector matches the rendered element (:hover/:focus-within rewritten to a class of
// the same specificity, @media rules kept when their width conditions hold for the simulated viewport) and resolve
// the winner by specificity and source order, walking up the tree for inherited properties.

jest.unmock('react-intl');
jest.unmock('react-router-dom');

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const compDir = path.join(srcDir, 'components');

const FILES = {
    input: path.join(compDir, 'widgets', 'inputs', 'input', 'input.scss'),
    login: path.join(compDir, 'login', 'login.scss'),
    mfa: path.join(compDir, 'login', 'login_mfa.scss'),
    signup: path.join(compDir, 'signup', 'signup.scss'),
    route: path.join(srcDir, 'sass', 'routes', '_signup.scss'),
};
type FileKey = keyof typeof FILES;
const KEYS = Object.keys(FILES) as FileKey[];
const CHANGED: FileKey[] = ['login', 'mfa', 'signup', 'route'];

const css = Object.fromEntries(KEYS.map((k) => [k, compileScss(FILES[k])])) as Record<FileKey, string>;
const tokensCss = compileScss(path.join(srcDir, 'sass', 'base', '_sp_tokens.scss'));

function resolved(source: string, selector: string, includeAtRules = false): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(source, selector, includeAtRules)) {
        out[d.prop] = d.value;
    }
    return out;
}

const L = '.login-body .login-body-content';
const LC = `${L} .login-body-card`;
const LCC = `${LC} .login-body-card-content`;
const S = '.signup-body .signup-body-content';
const SC = `${S} .signup-body-card`;
const SCC = `${SC} .signup-body-card-content`;
const MFA_BTN = '.login-mfa-form .login-mfa-form-button-container .login-mfa-form-button-submit';

const SEL = {
    login: {
        card: LC,
        content: LCC,
        title: `${LCC} .login-body-card-title`,
        subtitle: `${L} .login-body-message-subtitle`,
        submit: `${LCC} .login-body-card-form .login-body-card-form-button-submit`,
        divider: `${LCC} .login-body-card-form-divider`,
        label: `${LCC} .login-body-card-form-divider .login-body-card-form-divider-label`,
        link: `${LCC} .login-body-card-form .login-body-card-form-link a`,
    },
    signup: {
        card: SC,
        content: SCC,
        title: `${SCC} .signup-body-card-title`,
        subtitle: `${S} .signup-body-message-subtitle`,
        submit: `${SCC} .signup-body-card-form .signup-body-card-form-button-submit`,
        divider: `${SCC} .signup-body-card-form-divider`,
        label: `${SCC} .signup-body-card-form-divider .signup-body-card-form-divider-label`,
    },
};
type Page = keyof typeof SEL;
const PAGES = Object.keys(SEL) as Page[];

const CARD = {
    'background-color': 'var(--sp-panel-bg)',
    border: '1px solid var(--sp-divider)',
    'border-radius': 'var(--sp-radius-8)',
    'box-shadow': 'var(--sp-shadow-popup)',
};
const TITLE = {
    color: 'var(--sp-text-content)',
    'font-size': 'var(--sp-font-size-20)',
    'font-weight': 'var(--sp-font-weight-600)',
};
const SUBTITLE = {color: 'var(--sp-text-secondary)', 'font-size': 'var(--sp-font-size-14)'};
const SUBMIT = {
    height: 'var(--sp-control-height-40)',
    'border-radius': 'var(--sp-radius-4)',
    'font-size': 'var(--sp-font-size-14)',
};

// ---- 1. exact tokens per AC line ----------------------------------------------------------------

describe('3b.4.24 exact tokens per AC line', () => {
    test.each(PAGES)('%s card: panel fill, 1px divider border, radius 8, popup shadow', (page) => {
        expect(resolved(css[page], SEL[page].card)).toMatchObject(CARD);
    });

    test.each(PAGES)('%s card content padding is --sp-space-32', (page) => {
        expect(resolved(css[page], SEL[page].content).padding).toBe('var(--sp-space-32)');
    });

    test.each(PAGES)('%s card title is --sp-text-content at 20/600', (page) => {
        expect(resolved(css[page], SEL[page].title)).toMatchObject(TITLE);
    });

    test.each(PAGES)('%s subtitle is 14 --sp-text-secondary', (page) => {
        expect(resolved(css[page], SEL[page].subtitle)).toMatchObject(SUBTITLE);
    });

    test.each(PAGES)('%s submit is 40 high, radius 4, 14px, full width', (page) => {
        expect(resolved(css[page], SEL[page].submit)).toMatchObject({...SUBMIT, width: '100%'});
    });

    test('MFA submit is 40 high, radius 4, 14px and fills its container (flex: 1, no width)', () => {
        const r = resolved(css.mfa, MFA_BTN);
        expect(r).toMatchObject({...SUBMIT, flex: '1'});
        expect(r.width).toBeUndefined();
    });

    test.each([
        ['login', SEL.login.submit],
        ['signup', SEL.signup.submit],
        ['mfa', MFA_BTN],
    ] as Array<[FileKey, string]>)('%s submit: the button-large 48px/16px come first in the same rule and lose by source order', (file, sel) => {
        const decls = declsFor(css[file], sel);
        const idx = (prop: string, value: string) => decls.findIndex((d) => d.prop === prop && d.value === value);
        expect(idx('height', '48px')).toBeGreaterThanOrEqual(0);
        expect(idx('font-size', '16px')).toBeGreaterThanOrEqual(0);
        expect(idx('height', '48px')).toBeLessThan(idx('height', 'var(--sp-control-height-40)'));
        expect(idx('font-size', '16px')).toBeLessThan(idx('font-size', 'var(--sp-font-size-14)'));

        // The primary-button radius 4px is set in an earlier rule of the same selector; ours is the last word.
        const radii = decls.filter((d) => d.prop === 'border-radius').map((d) => d.value);
        expect(radii[radii.length - 1]).toBe('var(--sp-radius-4)');
    });

    test.each(PAGES)('%s divider: line is --sp-divider, label fill equals the card fill so the line is masked', (page) => {
        expect(resolved(css[page], SEL[page].divider).background).toBe('var(--sp-divider)');
        const label = resolved(css[page], SEL[page].label);
        expect(label['background-color']).toBe(resolved(css[page], SEL[page].card)['background-color']);
        expect(label['background-color']).toBe('var(--sp-panel-bg)');
        expect(label.color).toBe('var(--sp-text-secondary)');
    });

    test('login link: --sp-link is declared after mixins.link (same selector) and wins', () => {
        const colors = declsFor(css.login, SEL.login.link).filter((d) => d.prop === 'color').map((d) => d.value);
        expect(colors).toEqual(['var(--link-color)', 'var(--sp-link)']);
    });

    test('.signup-page-container uses --sp-app-bg', () => {
        expect(resolved(css.route, '.signup-page-container')['background-color']).toBe('var(--sp-app-bg)');
    });

    test('3b.7.4: reset-page surfaces and footer follow the theme tokens', () => {
        expect(resolved(css.route, '.signup-header').background).toBe('var(--sp-panel-bg)');
        expect(resolved(css.route, '.signup-team__container .terms-of-service__markdown')['background-color']).toBe('var(--sp-panel-bg)');
        const footer = fs.readFileSync(path.join(srcDir, 'sass', 'layout', '_footer.scss'), 'utf8');
        expect(footer).toContain('background: var(--sp-panel-bg); // ADR-053');
        expect(footer).toContain('color: var(--sp-text-secondary); // ADR-053');
    });

    test('MFA input container and button container are the panel fill', () => {
        expect(resolved(css.mfa, '.login-mfa-form .login-mfa-form-input')['background-color']).toBe('var(--sp-panel-bg)');
        expect(resolved(css.mfa, '.login-mfa-form .login-mfa-form-button-container')['background-color']).toBe('var(--sp-panel-bg)');
    });

    test('the sizes resolve to the AC numbers: 20/600 title, 14 text, 40 control, 4/8 radius, 32 padding', () => {
        const root = resolved(tokensCss, ':root');
        expect(root).toMatchObject({
            '--sp-font-size-20': '20px',
            '--sp-font-weight-600': '600',
            '--sp-font-size-14': '14px',
            '--sp-control-height-40': '40px',
            '--sp-radius-4': '4px',
            '--sp-radius-8': '8px',
            '--sp-space-32': '32px',
            '--sp-panel-bg': 'var(--center-channel-bg)',
            '--sp-link': 'var(--link-color)',
        });
    });
});

// ---- 2. theme: tokens only, defined for light and dark -------------------------------------------

// Sass drops the quotes in attribute selectors (html[data-sp-theme=light]), so compare unquoted.
const unquote = (s: string) => s.replace(/["']/g, '');

function blockTokens(selector: string): Set<string> {
    const out = new Set<string>();
    postcss.parse(tokensCss).walkRules((rule) => {
        if (rule.selectors.map(unquote).includes(unquote(selector))) {
            rule.walkDecls((d) => {
                if (d.prop.startsWith('--')) {
                    out.add(d.prop);
                }
            });
        }
    });
    return out;
}

const ROOT_ONLY = new Set([...blockTokens(':root')].filter((t) => !blockTokens('html[data-sp-theme="light"]').has(t)));
const LIGHT = blockTokens('html[data-sp-theme="light"]');
const DARK = blockTokens('html[data-sp-theme="dark"]');

function markerLines(file: FileKey): string[] {
    return fs.readFileSync(FILES[file], 'utf8').split(/\r?\n/).filter((l) => l.includes('// ADR-053'));
}

const usedTokens = [...new Set(CHANGED.flatMap((k) => markerLines(k).flatMap((l) => [...l.matchAll(/var\(\s*(--sp-[\w-]+)/g)].map((m) => m[1]))))];

describe('3b.4.24 theme: tokens defined for both built-in themes', () => {
    test('the light and dark theme blocks are found (guards the checks below against a vacuous pass)', () => {
        expect(LIGHT.size).toBeGreaterThan(0);
        expect(DARK.size).toBeGreaterThan(0);
        expect(ROOT_ONLY.has('--sp-app-bg')).toBe(false);
    });

    test('the added lines use the expected token set', () => {
        expect(new Set(usedTokens)).toEqual(new Set([
            '--sp-text-secondary', '--sp-font-size-14', '--sp-divider', '--sp-radius-8', '--sp-panel-bg', '--sp-shadow-popup',
            '--sp-space-32', '--sp-text-content', '--sp-font-size-20', '--sp-font-weight-600', '--sp-link',
            '--sp-control-height-40', '--sp-radius-4', '--sp-app-bg', '--sp-text-caption', '--sp-danger-text', '--sp-font-sans',
        ]));
    });

    test.each(usedTokens)('%s resolves under the light and the dark theme block', (token) => {
        // :root-only tokens apply under every data-sp-theme; theme tokens must be in both light and dark blocks.
        const light = ROOT_ONLY.has(token) || LIGHT.has(token);
        const dark = ROOT_ONLY.has(token) || DARK.has(token);
        expect({token, light, dark}).toEqual({token, light: true, dark: true});
    });

    test('--sp-app-bg is a theme token: defined in light, dark, custom-light and custom-dark', () => {
        for (const sel of ['light', 'dark', 'custom-light', 'custom-dark']) {
            expect(blockTokens(`html[data-sp-theme="${sel}"]`).has('--sp-app-bg')).toBe(true);
        }
    });
});

// ---- 3. token rule (ADR-053) on the added lines --------------------------------------------------

describe('3b.4.24 token rule (ADR-053)', () => {
    test.each(CHANGED)('%s has ADR-053 lines and each is a single --sp-* declaration with no violation', (file) => {
        const lines = markerLines(file);
        expect(lines.length).toBeGreaterThan(0);
        for (const line of lines) {
            const m = line.match(/^\s*([\w-]+)\s*:\s*(.+?);\s*\/\/ ADR-053\s*$/);
            expect({line, parsed: Boolean(m)}).toEqual({line, parsed: true});
            const [, prop, value] = m!;
            expect(tokenViolations([{prop, value}])).toEqual([]);
            expect({line, usesSp: (/var\(--sp-/).test(value)}).toEqual({line, usesSp: true});

            // No bare px/hex literal next to the token (`1px` border width is the only allowed number).
            const rest = value.replace(/var\([^)]*\)/g, '').replace(/^1px solid\s*/, '').trim();
            expect({line, rest}).toEqual({line, rest: ''});
        }
    });

    test('marker counts per file (pins the diff size)', () => {
        expect(Object.fromEntries(CHANGED.map((k) => [k, markerLines(k).length]))).toEqual({
            login: 20,
            mfa: 5,
            signup: 23,
            route: 7,
        });
    });

    test('the replaced theme vars are gone from the AC selectors (resolved values)', () => {
        for (const page of PAGES) {
            for (const key of ['card', 'content', 'title', 'subtitle', 'divider', 'label'] as const) {
                const r = resolved(css[page], SEL[page][key]);
                const bad = tokenViolations(Object.entries(r).map(([prop, value]) => ({prop, value})));
                expect({page, key, bad}).toEqual({page, key, bad: []});
            }
        }
    });

    test('pre-existing: the submit fill/text still come from mixins.primary-button (--button-bg/--button-color)', () => {
        // Out of the diff: the mixin keeps the theme vars; --sp-primary/--sp-primary-text alias the same pair.
        for (const [file, sel] of [['login', SEL.login.submit], ['signup', SEL.signup.submit], ['mfa', MFA_BTN]] as Array<[FileKey, string]>) {
            const r = resolved(css[file], sel);
            expect(r.background).toBe('var(--button-bg)');
            expect(r.color).toBe('var(--button-color)');
        }
        const root = resolved(tokensCss, ':root');
        expect(root['--sp-primary']).toBe('var(--button-bg)');
        expect(root['--sp-primary-text']).toBe('var(--button-color)');
    });

    test('remaining literals in the AC selectors (pinned)', () => {
        const pick = (file: FileKey, sel: string, props: string[]) => {
            const r = resolved(css[file], sel);
            return props.map((p) => `${p}: ${r[p]}`);
        };
        expect(pick('login', SEL.login.card, ['width', 'margin-left'])).toEqual(['width: 540px', 'margin-left: 60px']);
        expect(pick('login', SEL.login.title, ['line-height', 'font-family'])).toEqual(['line-height: 28px', 'font-family: var(--sp-font-sans)']);
        expect(pick('login', SEL.login.subtitle, ['font-weight', 'line-height'])).toEqual(['font-weight: 400', 'line-height: 28px']);
        expect(pick('login', SEL.login.submit, ['margin-top', 'padding', 'line-height'])).toEqual(['margin-top: 30px', 'padding: 0 24px', 'line-height: 18px']);
        expect(pick('login', SEL.login.divider, ['margin'])).toEqual(['margin: 40px 0']);
        expect(pick('login', SEL.login.label, ['font-size', 'padding'])).toEqual(['font-size: 12px', 'padding: 0 10px']);
        expect(pick('signup', SEL.signup.subtitle, ['padding-right'])).toEqual(['padding-right: 170px']);
    });
});

// ---- 4. cascade on the rendered components -------------------------------------------------------

type Spec = [number, number, number];

function specificity(sel: string): Spec {
    const s = sel.replace(/::[\w-]+/g, ' x');
    const ids = (s.match(/#[\w-]+/g) ?? []).length;
    const classes = (s.match(/\.[\w-]+|\[[^\]]+\]|:(?!not\b|is\b|where\b|has\b)[\w-]+/g) ?? []).length;
    const types = (s.replace(/\[[^\]]+\]|\([^)]*\)/g, '').match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) ?? []).length;
    return [ids, classes, types];
}

const cmpSpec = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

function mediaParent(rule: Rule): AtRule | undefined | null {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if ((p as AtRule).type === 'atrule') {
            return (p as AtRule).name === 'media' ? p as AtRule : null;
        }
    }
    return undefined;
}

function mediaMatches(params: string, width: number): boolean {
    for (const m of params.matchAll(/\((max|min)-width:\s*(\d+)px\)/g)) {
        const n = Number(m[2]);
        if ((m[1] === 'max' && width > n) || (m[1] === 'min' && width < n)) {
            return false;
        }
    }
    return true;
}

type CRule = {selectors: string[]; decls: Array<{prop: string; value: string}>; order: number; media?: string};

const ALL_RULES: CRule[] = [];
for (const k of KEYS) {
    postcss.parse(css[k]).walkRules((rule) => {
        const media = mediaParent(rule);
        if (media === null) {
            return; // @keyframes
        }
        const decls: Array<{prop: string; value: string}> = [];
        rule.walkDecls((d) => {
            if (d.parent === rule) {
                decls.push({prop: d.prop, value: d.value});
            }
        });
        ALL_RULES.push({selectors: rule.selectors, decls, order: ALL_RULES.length, media: media?.params});
    });
}

const DESKTOP = 1440;
let viewport = DESKTOP;

const toState = (sel: string) => sel.replace(/:hover(?![\w-])/g, '.is-hover').replace(/:focus-within(?![\w-])/g, '.is-focus-within');

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

type Hit = {spec: Spec; order: number; value: string};

function own(el: Element, prop: string): string | undefined {
    let best: Hit | undefined;
    for (const r of ALL_RULES) {
        if (r.media !== undefined && !mediaMatches(r.media, viewport)) {
            continue;
        }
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

function baseState(config: Record<string, string>): GlobalState {
    return {
        entities: {
            general: {config: {SiteName: 'Mattermost', ...config}, license: {IsLicensed: 'false'}},
            users: {currentUserId: '', profiles: {}},
            teams: {currentTeamId: '', teams: {}, myMembers: {}},
        },
        requests: {users: {logout: {status: 'not_started'}}},
        storage: {initialized: true},
        views: {browser: {windowSize: WindowSizes.DESKTOP_VIEW}},
    } as unknown as GlobalState;
}

const renderLogin = () => renderWithContext(
    React.createElement(Login),
    baseState({EnableSignInWithEmail: 'true', EnableSignUpWithGitLab: 'true', PasswordEnableForgotLink: 'true', EnableCustomBrand: 'false'}),
).container;

const renderSignup = () => renderWithContext(
    React.createElement(Signup),
    baseState({EnableSignUpWithEmail: 'true', EnableSignUpWithGitLab: 'true', EnableOpenServer: 'true', EnableUserCreation: 'true', EnableCustomBrand: 'false'}),
).container;

const renderMfa = () => renderWithContext(
    React.createElement(LoginMfa, {loginId: 'login_id', password: 'password', onSubmit: jest.fn()}),
).container;

const RENDER: Record<Page, () => HTMLElement> = {login: renderLogin, signup: renderSignup};

describe('3b.4.24 cascade on the rendered pages (desktop)', () => {
    beforeEach(() => {
        viewport = DESKTOP;
    });

    test.each(PAGES)('%s card renders with the panel card tokens and 32 padding', (page) => {
        const root = RENDER[page]();
        const card = q(root, `.${page}-body-card`);
        expect(computed(card, 'background-color')).toBe('var(--sp-panel-bg)');
        expect(computed(card, 'border')).toBe('1px solid var(--sp-divider)');
        expect(computed(card, 'border-radius')).toBe('var(--sp-radius-8)');
        expect(computed(card, 'box-shadow')).toBe('var(--sp-shadow-popup)');
        expect(computed(q(root, `.${page}-body-card-content`), 'padding')).toBe('var(--sp-space-32)');
    });

    test.each(PAGES)('%s title and subtitle', (page) => {
        const root = RENDER[page]();
        const title = q(root, `.${page}-body-card-title`);
        expect(computed(title, 'color')).toBe('var(--sp-text-content)');
        expect(computed(title, 'font-size')).toBe('var(--sp-font-size-20)');
        expect(computed(title, 'font-weight')).toBe('var(--sp-font-weight-600)');
        const sub = q(root, `.${page}-body-message .${page}-body-message-subtitle`);
        expect(computed(sub, 'color')).toBe('var(--sp-text-secondary)');
        expect(computed(sub, 'font-size')).toBe('var(--sp-font-size-14)');
    });

    test.each(PAGES)('%s submit button beats the button-large mixin', (page) => {
        const btn = q(RENDER[page](), `button.${page}-body-card-form-button-submit`);
        expect(computed(btn, 'height')).toBe('var(--sp-control-height-40)');
        expect(computed(btn, 'font-size')).toBe('var(--sp-font-size-14)');
        expect(computed(btn, 'border-radius')).toBe('var(--sp-radius-4)');
        expect(computed(btn, 'width')).toBe('100%');
    });

    test.each(PAGES)('%s divider renders; the label fill equals the resolved card fill', (page) => {
        const root = RENDER[page]();
        const divider = q(root, `.${page}-body-card-form-divider`);
        expect(computed(divider, 'background')).toBe('var(--sp-divider)');
        const label = q(divider, `.${page}-body-card-form-divider-label`);
        expect(computed(label, 'background-color')).toBe(computed(q(root, `.${page}-body-card`), 'background-color'));
    });

    test('login forgot-password link resolves to --sp-link', () => {
        const a = q(renderLogin(), '.login-body-card-form-link a');
        expect(computed(a, 'color')).toBe('var(--sp-link)');
    });

    test('Signup does not render .signup-page-container (the route rule only reaches terms of service)', () => {
        const root = renderSignup();
        expect(root.querySelector('.signup-page-container')).toBeNull();
        expect(root.querySelector('.signup-body')).not.toBeNull();
    });

    test('LoginMfa submit: 40 high, 14px, radius 4; input and button containers are the panel fill', () => {
        const root = renderMfa();
        const btn = q(root, 'button.login-mfa-form-button-submit');
        expect(computed(btn, 'height')).toBe('var(--sp-control-height-40)');
        expect(computed(btn, 'font-size')).toBe('var(--sp-font-size-14)');
        expect(computed(btn, 'border-radius')).toBe('var(--sp-radius-4)');
        expect(computed(btn, 'flex')).toBe('1');
        expect(computed(q(root, '.login-mfa-form-input'), 'background-color')).toBe('var(--sp-panel-bg)');
        expect(computed(q(root, '.login-mfa-form-button-container'), 'background-color')).toBe('var(--sp-panel-bg)');
    });
});

describe('3b.4.24 inputs: shared Input widget outside .app__body', () => {
    beforeEach(() => {
        viewport = DESKTOP;
    });

    test('input.scss is not scoped under .app__body', () => {
        const scoped: string[] = [];
        postcss.parse(css.input).walkRules((r) => {
            if (r.selector.includes('.app__body')) {
                scoped.push(r.selector);
            }
        });
        expect(scoped).toEqual([]);
    });

    const CASES: Array<[string, () => HTMLElement, number]> = [
        ['login', renderLogin, 2],
        ['signup', renderSignup, 3],
        ['mfa', renderMfa, 1],
    ];

    test.each(CASES)('%s large inputs: 40 (38 + 2px fieldset border), 1px --sp-border, --sp-focus, 14px', (_name, render, count) => {
        const root = render();
        expect(root.closest('.app__body')).toBeNull();
        expect(document.querySelector('.app__body')).toBeNull();

        const inputs = [...root.querySelectorAll('input.Input')];
        expect(inputs.length).toBe(count);
        for (const input of inputs) {
            expect(input.classList.contains('large')).toBe(true);
            expect(computed(input, 'height')).toBe('calc(var(--sp-control-height-40) - 2px)');
            expect(computed(input, 'font-size')).toBe('var(--sp-font-size-14)');
            expect(computed(input, 'background-color')).toBe('transparent');
            expect(computed(input, 'color')).toBe('var(--sp-text-caption)');

            const fieldset = input.closest('.Input_fieldset')!;
            expect(fieldset).not.toBeNull();
            expect(computed(fieldset, 'border')).toBe('1px solid var(--sp-border)');
            expect(computed(fieldset, 'border-radius')).toBe('var(--sp-radius-4)');
            fieldset.classList.add('is-focus-within');
            expect(computed(fieldset, 'border-color')).toBe('var(--sp-focus)');
            fieldset.classList.remove('is-focus-within');
        }
    });
});

// ---- 5. narrow screens (pinned; the <1200px query is not in the diff) -------------------------------

describe('3b.4.24 narrow screens', () => {
    afterEach(() => {
        viewport = DESKTOP;
    });

    test.each(PAGES)('%s at 1200px (just above the 1199 query): desktop card and 32 padding', (page) => {
        viewport = 1200;
        const root = RENDER[page]();
        expect(computed(q(root, `.${page}-body-card`), 'background-color')).toBe('var(--sp-panel-bg)');
        expect(computed(q(root, `.${page}-body-card-content`), 'padding')).toBe('var(--sp-space-32)');
    });

    test.each([1199, 699, 375])('login at %ipx: card chrome dropped, literal 16px 24px padding, inputs keep --center-channel-bg', (width) => {
        viewport = width;
        const root = renderLogin();
        const card = q(root, '.login-body-card');
        expect(computed(card, 'background-color')).toBe('unset');
        expect(computed(card, 'border')).toBe('none');
        expect(computed(card, 'box-shadow')).toBe('none');
        expect(computed(q(root, '.login-body-card-content'), 'padding')).toBe('16px 24px');
        expect(computed(q(root, '.login-body-card-title'), 'display')).toBe('none');
        expect(computed(q(root, '.login-body-card-form-input'), 'background-color')).toBe('var(--center-channel-bg)');

        // The divider label keeps the panel fill while the card fill is unset: it masks only when the page is panel-coloured.
        expect(computed(q(root, '.login-body-card-form-divider-label'), 'background-color')).toBe('var(--sp-panel-bg)');

        // The restyled submit size survives the narrow layout.
        expect(computed(q(root, 'button.login-body-card-form-button-submit'), 'height')).toBe('var(--sp-control-height-40)');
    });

    test.each([1199, 699])('signup at %ipx: literal 16px 24px padding, inputs keep --center-channel-bg', (width) => {
        viewport = width;
        const root = renderSignup();
        expect(computed(q(root, '.signup-body-card'), 'background-color')).toBe('unset');
        expect(computed(q(root, '.signup-body-card-content'), 'padding')).toBe('16px 24px');
        for (const cls of ['email', 'name', 'password']) {
            const el = root.querySelector(`.signup-body-card-form-${cls}-input`);
            expect({cls, found: Boolean(el)}).toEqual({cls, found: true});
            expect(computed(el!, 'background-color')).toBe('var(--center-channel-bg)');
        }
    });

    test('card width: 640px at 700 and 1199, 100% at 699 (both sides of the 699 query)', () => {
        const width = (w: number) => {
            viewport = w;
            return computed(q(renderLogin(), '.login-body-card'), 'width');
        };
        expect(width(1199)).toBe('640px');
        expect(width(700)).toBe('640px');
        expect(width(699)).toBe('100%');
        expect(width(1200)).toBe('540px');
    });

    test('.login-body-action is full width at 700 and not at 701 (the max-width: 700px query)', () => {
        viewport = 700;
        expect(computed(q(renderLogin(), '.login-body-action'), 'width')).toBe('100%');
        viewport = 701;
        expect(computed(q(renderLogin(), '.login-body-action'), 'width')).toBeUndefined();
    });
});

// ---- 6. contrast on the built-in themes ----------------------------------------------------------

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

const luminance = (hex: string) => luminanceRgb(hexRgb(hex));

function contrastRgb(a: number[], b: number[]): number {
    const [x, y] = [luminanceRgb(a), luminanceRgb(b)].sort((p, q2) => q2 - p);
    return (x + 0.05) / (y + 0.05);
}

// Alpha-composite `fg` at `alpha` over `bg` (sRGB, as browsers paint rgba text).
function over(fg: string, alpha: number, bg: string): number[] {
    const f = hexRgb(fg);
    const b = hexRgb(bg);
    return f.map((c, i) => (alpha * c) + ((1 - alpha) * b[i]));
}

function alphaOf(token: string): number {
    const m = resolved(tokensCss, ':root')[token].match(/^rgba\(var\(--sp-text-base-rgb\),\s*([\d.]+)\)$/);
    if (!m) {
        throw new Error(`${token} is not a text-base alpha`);
    }
    return Number(m[1]);
}

const THEMES = Object.entries(Preferences.THEMES);

describe('3b.4.24 contrast on the built-in themes', () => {
    test('there is a light and a dark built-in theme to check', () => {
        const dark = THEMES.filter(([, t]) => luminance(t.centerChannelBg) < 0.5);
        expect(dark.length).toBeGreaterThan(0);
        expect(dark.length).toBeLessThan(THEMES.length);
    });

    test('text tokens are text-base alphas: content 0.8, secondary 0.72', () => {
        expect(resolved(tokensCss, ':root')['--sp-text-base-rgb']).toBe('var(--center-channel-color-rgb)');
        expect(alphaOf('--sp-text-content')).toBe(0.8);
        expect(alphaOf('--sp-text-secondary')).toBe(0.72);
    });

    test.each(THEMES)('%s: title (--sp-text-content) on --sp-panel-bg is at least 4.5:1', (_name, t) => {
        const fg = over(t.centerChannelColor, alphaOf('--sp-text-content'), t.centerChannelBg);
        expect(contrastRgb(fg, hexRgb(t.centerChannelBg))).toBeGreaterThanOrEqual(4.5);
    });

    test.each(THEMES)('%s: subtitle (--sp-text-secondary) on --sp-panel-bg is at least 4.5:1', (_name, t) => {
        const fg = over(t.centerChannelColor, alphaOf('--sp-text-secondary'), t.centerChannelBg);
        expect(contrastRgb(fg, hexRgb(t.centerChannelBg))).toBeGreaterThanOrEqual(4.5);
    });

    test.each(THEMES)('%s: submit text (--button-color) on primary (--button-bg) is at least 4.5:1', (_name, t) => {
        expect(contrastRgb(hexRgb(t.buttonColor), hexRgb(t.buttonBg))).toBeGreaterThanOrEqual(4.5);
    });
});

// ---- 3b.7.3 auth page text colours (V5-3, V5-4) ------------------------------------------------------

describe('3b.7.3 auth page text colours', () => {
    const layoutDir = path.join(compDir, 'header_footer_route', 'content_layouts');
    const alternate = compileScss(path.join(layoutDir, 'alternate_link.scss'));
    const column = compileScss(path.join(layoutDir, 'column.scss'));

    test('alternate link message is --sp-text-secondary', () => {
        expect(resolved(alternate, '.alternate-link__message').color).toBe('var(--sp-text-secondary)');
    });

    test.each([
        ['login headline', css.login, `${L} .login-body-message .login-body-message-title`],
        ['signup headline', css.signup, `${S} .signup-body-message .signup-body-message-title`],
        ['signup no-login headline', css.signup, `${S} .signup-body-no-login .signup-body-no-login-title`],
        ['column layout title', column, '.content-layout-column .content-layout-column-title'],
    ])('%s is --sp-text-caption', (_name, source, selector) => {
        expect(resolved(source, selector).color).toBe('var(--sp-text-caption)');
    });

    test.each([
        ['alternate_link', path.join(layoutDir, 'alternate_link.scss')],
        ['column', path.join(layoutDir, 'column.scss')],
        ['login', FILES.login],
        ['signup', FILES.signup],
    ])('%s has no indigo-500 title colour or #1e325c literal', (_name, file) => {
        const src = fs.readFileSync(file, 'utf8');
        expect(src).not.toMatch(/--title-color-indigo-500/);
        expect(src).not.toMatch(/#1e325c/i);
    });
});

// 3b.8.7: the Input widget's error text is --sp-danger-text and its focused label is --sp-link; borders, shadows and
// the focus ring keep their tokens.
describe('3b.8.7 Input widget error text and focus label', () => {
    const I = '.Input_container';
    const E = `${I} .Input_fieldset___error`;
    const own = (sel: string, prop: string) => resolved(css.input, sel)[prop];

    test.each([
        ['.error', '.error'],
        ['limit exceeded', `${I} .Input_limit-exceeded`],
        ['error fieldset', E],
        ['error fieldset focus', `${E}:focus-within`],
        ['error fieldset focus legend', `${E}:focus-within .Input_legend`],
        ['error legend', `${E} .Input_legend`],
    ])('%s text is --sp-danger-text', (_n, sel) => {
        expect(own(sel, 'color')).toBe('var(--sp-danger-text)');
    });

    test('focused label (fieldset and legend) is --sp-link; the focus border stays --sp-focus', () => {
        expect(own(`${I} .Input_fieldset:focus-within`, 'color')).toBe('var(--sp-link)');
        expect(own(`${I} .Input_fieldset:focus-within .Input_legend`, 'color')).toBe('var(--sp-link)');
        expect(own(`${I} .Input_fieldset:focus-within`, 'border-color')).toBe('var(--sp-focus)');
    });

    test('error borders and the focus shadow keep --error-text', () => {
        expect(own(`${I} .Input-border-error`, 'border-color')).toBe('var(--error-text)');
        expect(own(E, 'border-color')).toBe('var(--error-text)');
        expect(own(`${E}:focus-within`, 'border-color')).toBe('var(--error-text)');
        expect(own(`${E}:focus-within`, 'box-shadow')).toBe('inset 0 0 0 1px var(--error-text)');
        expect(own(`${E}:hover`, 'border-color')).toBe('var(--error-text)');
    });

    test('no text colour in input.scss uses --error-text', () => {
        const bad: string[] = [];
        postcss.parse(css.input).walkDecls('color', (d) => {
            if (d.value.includes('--error-text')) {
                bad.push(`${(d.parent as Rule).selector}: ${d.value}`);
            }
        });
        expect(bad).toEqual([]);
    });

    const lum = (hex: string) => {
        const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((s) => (s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4));
        return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
    };
    const ratio = (a: string, b: string) => {
        const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
        return (x + 0.05) / (y + 0.05);
    };

    test.each([
        ['sticky_pigeon_light', 'light'],
        ['sticky_pigeon_dark', 'dark'],
    ])('%s: danger text and link are at least 4.5:1 on --sp-panel-bg', (key, mode) => {
        const theme = (Preferences.THEMES as unknown as Record<string, Record<string, string>>)[key];
        expect(css.input).toContain('var(--sp-panel-bg)');
        expect(resolved(tokensCss, ':root')['--sp-panel-bg']).toBe('var(--center-channel-bg)');
        expect(resolved(tokensCss, ':root')['--sp-link']).toBe('var(--link-color)');
        const panel = theme.centerChannelBg;
        const danger = resolved(tokensCss, `html[data-sp-theme=${mode}]`)['--sp-danger-text'];
        expect(danger).toMatch(/^#[0-9a-f]{6}$/i);
        expect(ratio(danger, panel)).toBeGreaterThanOrEqual(4.5);
        expect(ratio(theme.linkColor, panel)).toBeGreaterThanOrEqual(4.5);
    });
});
