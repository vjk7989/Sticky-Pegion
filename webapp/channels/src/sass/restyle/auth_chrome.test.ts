// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {act, waitFor} from '@testing-library/react';
import postcss from 'postcss';
import type {AtRule, Node} from 'postcss';
import React from 'react';

import {Preferences} from 'mattermost-redux/constants';

import ErrorPage from 'components/error_page/error_page';
import ExternalLoginButton from 'components/external_login_button/external_login_button';
import Footer from 'components/header_footer_route/footer';
import Header from 'components/header_footer_route/header';
import {HFRoute} from 'components/header_footer_route/header_footer_route';

import {renderWithContext} from 'tests/react_testing_utils';
import {ErrorPageTypes} from 'utils/constants';
import {TestHelper} from 'utils/test_helper';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';

jest.mock('images/logo.png', () => 'logo.png');
jest.mock('components/announcement_bar', () => () => null);

// 3b.4.25: auth chrome and error page (docs/plans/phase-3b-restyle.md §1 row 3b.4.25). The five scss files are
// compiled and checked as compiled CSS. The cascade tests render the real components, pick every compiled rule
// whose selector matches the rendered element (element.matches, :hover rewritten to an `.is-hover` class of the
// same specificity) and resolve the winner by specificity and source order, walking up the tree for inherited
// properties.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const compDir = path.join(srcDir, 'components');
const sassDir = path.join(srcDir, 'sass');

const FILES = {
    route: path.join(compDir, 'header_footer_route', 'header_footer_route.scss'),
    header: path.join(compDir, 'header_footer_route', 'header.scss'),
    footer: path.join(compDir, 'header_footer_route', 'footer.scss'),
    error: path.join(sassDir, 'routes', '_error-page.scss'),
    sso: path.join(compDir, 'external_login_button', 'external_login_button.scss'),
};
type FileKey = keyof typeof FILES;
const KEYS = Object.keys(FILES) as FileKey[];

const css = Object.fromEntries(KEYS.map((k) => [k, compileScss(FILES[k])])) as Record<FileKey, string>;
const raw = Object.fromEntries(KEYS.map((k) => [k, fs.readFileSync(FILES[k], 'utf8').replace(/\r\n/g, '\n')])) as Record<FileKey, string>;
const tokensCss = compileScss(path.join(sassDir, 'base', '_sp_tokens.scss'));

function resolved(source: string, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(source, selector)) {
        out[d.prop] = d.value;
    }
    return out;
}

const TRANSITION_BG = 'background-color var(--sp-duration) var(--sp-ease)';
const TRANSITION_COLOR = 'color var(--sp-duration) var(--sp-ease)';

// ---- 1. exact tokens per AC line (compiled CSS) ----------------------------------------------------

describe('3b.4.25 container (.header-footer-route-container)', () => {
    const sel = '.header-footer-route .header-footer-route-container';

    test('background: var(--sp-app-bg)', () => {
        expect(resolved(css.route, sel).background).toBe('var(--sp-app-bg)');
    });

    test('the upstream background image and its size, position and repeat lines are gone', () => {
        const d = resolved(css.route, sel);
        for (const prop of ['background-image', 'background-size', 'background-position', 'background-repeat']) {
            expect(d[prop]).toBeUndefined();
        }
        expect(css.route).not.toMatch(/url\(/);
    });

    test('grep pin: admin-onboarding-background does not appear in header_footer_route.scss', () => {
        expect(raw.route).not.toContain('admin-onboarding-background');
    });

    test('the iOS scroll hack and overflow survive next to the new background', () => {
        const d = resolved(css.route, sel);
        expect(d['-webkit-overflow-scrolling']).toBe('touch');
        expect(d['overflow-y']).toBe('auto');
    });
});

describe('3b.4.25 header (.hfroute-header)', () => {
    const logo = '.hfroute-header .header-main .header-logo-link';

    test('header background is transparent', () => {
        expect(resolved(css.header, '.hfroute-header').background).toBe('transparent');
    });

    test('logo link colour: --sp-text-secondary', () => {
        expect(resolved(css.header, logo).color).toBe('var(--sp-text-secondary)');
    });

    test('logo svg fill: --sp-text-caption', () => {
        expect(resolved(css.header, `${logo} svg`).fill).toBe('var(--sp-text-caption)');
    });

    test('no .freeBadge or TEAM EDITION rule; dark-theme swap shows .header-logo-light and hides the dark logo', () => {
        expect(css.header).not.toMatch(/freeBadge/);
        expect(css.header).not.toMatch(/EDITION/);
        expect(resolved(css.header, `${logo} .header-logo-light`).display).toBe('none');
        const darkRules = css.header.match(/html\[data-sp-theme\$=["']?dark["']?\][^{]*\.header-logo-(?:dark|light)\s*\{[^}]*\}/g) ?? [];
        expect(darkRules.some((r) => (/header-logo-dark/).test(r) && (/display:\s*none/).test(r))).toBe(true);
        expect(darkRules.some((r) => (/header-logo-light/).test(r) && (/display:\s*block/).test(r))).toBe(true);
    });

    test('the mixins.link --link-color on the logo link is overridden later in the same rule', () => {
        const decls = declsFor(css.header, logo).filter((d) => d.prop === 'color');
        expect(decls.map((d) => d.value)).toEqual(['var(--link-color)', 'var(--sp-text-secondary)']);
    });
});

describe('3b.4.25 footer (.hfroute-footer)', () => {
    test.each(['.footer-link', '.footer-copyright'])('%s: 12px, --sp-text-tertiary', (cls) => {
        const d = resolved(css.footer, `.hfroute-footer ${cls}`);
        expect(d['font-size']).toBe('var(--sp-font-size-12)');
        expect(d.color).toBe('var(--sp-text-tertiary)');
    });

    test('link hovers to --sp-text-secondary', () => {
        expect(resolved(css.footer, '.hfroute-footer .footer-link:hover').color).toBe('var(--sp-text-secondary)');
    });

    test('link has a colour transition on the motion tokens', () => {
        expect(resolved(css.footer, '.hfroute-footer .footer-link').transition).toBe(TRANSITION_COLOR);
    });

    test('the copyright does not get a hover colour (it is not a link)', () => {
        expect(declsFor(css.footer, '.hfroute-footer .footer-copyright:hover')).toEqual([]);
    });
});

describe('3b.4.25 error page (body.error)', () => {
    test('body.error: --sp-panel-bg, --sp-text-caption', () => {
        const d = resolved(css.error, 'body.error');
        expect(d.background).toBe('var(--sp-panel-bg)');
        expect(d.color).toBe('var(--sp-text-caption)');
    });

    test('body.error.app__body: --sp-panel-bg, --sp-text-caption', () => {
        const d = resolved(css.error, 'body.error.app__body');
        expect(d['background-color']).toBe('var(--sp-panel-bg)');
        expect(d.color).toBe('var(--sp-text-caption)');
    });

    test('h2: 20/600, caption colour', () => {
        const d = resolved(css.error, 'body.error h2');
        expect(d['font-size']).toBe('var(--sp-font-size-20)');
        expect(d['font-weight']).toBe('var(--sp-font-weight-600)');
        expect(d.color).toBe('var(--sp-text-caption)');
    });

    test('p: 14px, secondary', () => {
        const d = resolved(css.error, 'body.error p');
        expect(d['font-size']).toBe('var(--sp-font-size-14)');
        expect(d.color).toBe('var(--sp-text-secondary)');
    });

    test('.error__icon: tertiary', () => {
        expect(resolved(css.error, 'body.error .error__icon').color).toBe('var(--sp-text-tertiary)');
    });

    test.each(['body.error a', 'body.error a:hover', 'body.error a:focus'])('%s: --sp-link', (sel) => {
        expect(resolved(css.error, sel).color).toBe('var(--sp-link)');
    });

    test('.error__container text is caption', () => {
        expect(resolved(css.error, 'body.error .error__container').color).toBe('var(--sp-text-caption)');
    });
});

describe('3b.4.25 SSO button (.external-login-button)', () => {
    const own = () => resolved(css.sso, '.external-login-button');

    test('height --sp-control-height-40, overriding button-medium 40px in source order', () => {
        const heights = declsFor(css.sso, '.external-login-button').filter((d) => d.prop === 'height').map((d) => d.value);
        expect(heights).toEqual(['40px', 'var(--sp-control-height-40)']);
    });

    test('border 1px solid --sp-border, radius 4, colour --sp-text-caption', () => {
        const d = own();
        expect(d.border).toBe('1px solid var(--sp-border)');
        expect(d['border-radius']).toBe('var(--sp-radius-4)');
        expect(d.color).toBe('var(--sp-text-caption)');
    });

    test('the old border-color line is gone, so the shorthand is not undercut by a later longhand', () => {
        expect(own()['border-color']).toBeUndefined();
    });

    test('transition: background-color on the motion tokens, replacing the mixin "all 0.15s ease-out"', () => {
        const all = declsFor(css.sso, '.external-login-button').filter((d) => d.prop === 'transition').map((d) => d.value);
        expect(all).toEqual(['all 0.15s ease-out', TRANSITION_BG]);
        expect(own().transition).toBe(TRANSITION_BG);
    });

    test('hover: --sp-hover', () => {
        expect(resolved(css.sso, '.external-login-button:hover').background).toBe('var(--sp-hover)');
    });

    test('hover beats the secondary-button mixin: same selector (same specificity), later in source order', () => {
        const hovers: string[] = [];
        postcss.parse(css.sso).walkRules((rule) => {
            if (rule.selectors.includes('.external-login-button:hover')) {
                rule.walkDecls('background', (d) => {
                    hovers.push(d.value);
                });
            }
        });
        expect(hovers).toEqual(['rgba(var(--button-bg-rgb), 0.08)', 'var(--sp-hover)']);
    });
});

describe('3b.4.25 no center-channel, radius-s or link-color vars in the changed source files', () => {
    test.each(KEYS)('%s source', (k) => {
        expect(raw[k]).not.toMatch(/--center-channel/);
        expect(raw[k]).not.toMatch(/--radius-s\b/);
        expect(raw[k]).not.toMatch(/--link-color/);
    });
});

// ---- 2. token rule on the added lines (ADR-053 markers) -------------------------------------------

type Marked = {file: FileKey; line: number; prop: string; value: string};

function markedLines(): Marked[] {
    const out: Marked[] = [];
    for (const k of KEYS) {
        raw[k].split('\n').forEach((l, i) => {
            const m = (/^\s*([\w-]+)\s*:\s*(.+?);\s*\/\/\s*ADR-053\b/).exec(l);
            if (m) {
                out.push({file: k, line: i + 1, prop: m[1], value: m[2]});
            }
        });
    }
    return out;
}

const MARKED = markedLines();

describe('3b.4.25 token rule (ADR-053) on the added lines', () => {
    test('every changed file has added lines', () => {
        expect(new Set(MARKED.map((m) => m.file))).toEqual(new Set(KEYS));
    });

    test('the added lines pass the token rule', () => {
        expect(tokenViolations(MARKED)).toEqual([]);
    });

    test('every --sp-* token used on an added line is defined in _sp_tokens.scss', () => {
        const defined = new Set<string>();
        postcss.parse(tokensCss).walkDecls((d) => {
            if (d.prop.startsWith('--sp-')) {
                defined.add(d.prop);
            }
        });
        const used = MARKED.flatMap((m) => [...m.value.matchAll(/var\((--sp-[\w-]+)/g)].map((x) => x[1]));
        expect(used.length).toBeGreaterThan(0);
        expect(used.filter((u) => !defined.has(u))).toEqual([]);
    });

    test('report literals: the only non-var() value on an added line is `transparent`', () => {
        const literal = MARKED.filter((m) => !m.value.includes('var('));
        expect(literal.map((m) => `${m.file} ${m.prop}: ${m.value}`)).toEqual(['header background: transparent']);
    });
});

// ---- 3. cascade on the rendered components ---------------------------------------------------------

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
            if (sel[end] === '(') {
                // :not(x) counts as its argument; the files here only use simple arguments.
                const inner = specificity(sel.slice(end + 1, matchParen(sel, end)));
                const name = sel.slice(i + 1, end);
                if (name !== 'where') {
                    sp[0] += inner[0];
                    sp[1] += name === 'not' || name === 'is' || name === 'has' ? inner[1] : 1;
                    sp[2] += inner[2];
                }
                i = matchParen(sel, end) + 1;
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

const toStateClasses = (sel: string) => sel.
    replace(/:hover(?![\w-])/g, '.is-hover').
    replace(/:focus(?![\w-])/g, '.is-focus').
    replace(/:active(?![\w-])/g, '.is-active');

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

function topLevel(node: Node): boolean {
    for (let p: Node | undefined = node.parent; p; p = p.parent) {
        if ((p as AtRule).type === 'atrule') {
            return false;
        }
    }
    return true;
}

type FlatDecl = {prop: string; value: string; important: boolean};
type FlatRule = {sheet: string; selector: string; selectors: string[]; decls: FlatDecl[]};

// Desktop width: the max-width 699px blocks are skipped.
function flatten(sheet: string, source: string): FlatRule[] {
    const out: FlatRule[] = [];
    postcss.parse(source).walkRules((rule) => {
        if (!topLevel(rule)) {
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

const ALL = KEYS.flatMap((k) => flatten(k, css[k]));

type Hit = {sheet: string; selector: string; prop: string; value: string; important: boolean; spec: Spec; order: number};

function cascade(el: Element, props: string[]): Hit[] {
    const hits: Hit[] = [];
    let order = 0;
    for (const rule of ALL) {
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

const winnerHit = (el: Element, props: string[]) => cascade(el, props).pop();
const winner = (el: Element, props: string[]) => winnerHit(el, props)?.value;
const background = (el: Element) => winner(el, ['background', 'background-color']);

// Inherited properties (color, font-size, fill) walk up to the nearest ancestor with a matching rule.
function computed(el: Element, prop: string): string | undefined {
    for (let e: Element | null = el; e; e = e.parentElement) {
        const v = winner(e, [prop]);
        if (v !== undefined) {
            return v;
        }
    }
    return undefined;
}

function q<T extends Element = HTMLElement>(root: ParentNode, sel: string): T {
    const el = root.querySelector<T>(sel);
    if (!el) {
        throw new Error(`no element for ${sel}`);
    }
    return el;
}

function hover(el: Element) {
    el.classList.add('is-hover');
}

const unlicensedState = (config: Record<string, string> = {}) => ({
    entities: {
        general: {
            config,
            license: TestHelper.getLicenseMock({IsLicensed: 'false'}),
        },
    },
});

describe('3b.4.25 cascade: HFRoute container', () => {
    test('renders .header-footer-route-container with --sp-app-bg and no background image', async () => {
        const Page = () => React.createElement('div', {className: 'page'}, 'page');
        renderWithContext(React.createElement(HFRoute, {path: '/', component: Page}), unlicensedState({AboutLink: 'https://a.example'}));
        const container = q(document.body, '.header-footer-route-container');
        expect(background(container)).toBe('var(--sp-app-bg)');
        expect(winner(container, ['background-image'])).toBeUndefined();

        // The lazy header renders inside the container, transparent over the app bg.
        await waitFor(() => expect(document.body.querySelector('.hfroute-header')).not.toBeNull());
        const header = q(document.body, '.hfroute-header');
        expect(container.contains(header)).toBe(true);
        expect(background(header)).toBe('transparent');
        await act(async () => {
            await Promise.resolve();
        });
    });
});

describe('3b.4.25 cascade: Header', () => {
    const renderHeader = () => {
        renderWithContext(React.createElement(Header), unlicensedState());
        return document.body;
    };

    test('.hfroute-header is transparent', () => {
        expect(background(q(renderHeader(), '.hfroute-header'))).toBe('transparent');
    });

    test('logo link is --sp-text-secondary (beats mixins.link --link-color)', () => {
        const link = q(renderHeader(), '.header-logo-link');
        const hits = cascade(link, ['color']).map((h) => h.value);
        expect(hits).toContain('var(--link-color)');
        expect(hits[hits.length - 1]).toBe('var(--sp-text-secondary)');
    });

    test('logo svg fill is --sp-text-caption (svg injected: the shipped Logo renders an <img>, see finding pin)', () => {
        const link = q(renderHeader(), '.header-logo-link');
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        link.appendChild(svg);
        expect(computed(svg, 'fill')).toBe('var(--sp-text-caption)');
    });

    test('finding pin: the rendered logo is an <img>, so the svg fill rule matches nothing today', () => {
        const link = q(renderHeader(), '.header-logo-link');
        expect(link.querySelector('img')).not.toBeNull();
        expect(link.querySelector('svg')).toBeNull();
    });

    test('no .freeBadge and no TEAM EDITION text render; both logo images are present', () => {
        const root = renderHeader();
        expect(root.querySelector('.freeBadge')).toBeNull();
        expect(root.textContent).not.toMatch(/EDITION/);
        expect(root.querySelector('.header-logo-dark')).not.toBeNull();
        expect(root.querySelector('.header-logo-light')).not.toBeNull();
    });
});

describe('3b.4.25 cascade: Footer', () => {
    const renderFooter = () => {
        renderWithContext(React.createElement(Footer), unlicensedState({AboutLink: 'https://about.example', HelpLink: 'https://help.example'}));
        return document.body;
    };

    test('copyright is 12px tertiary', () => {
        const c = q(renderFooter(), '.footer-copyright');
        expect(computed(c, 'font-size')).toBe('var(--sp-font-size-12)');
        expect(computed(c, 'color')).toBe('var(--sp-text-tertiary)');
    });

    test('links are 12px tertiary at rest and beat mixins.link 12px / --link-color', () => {
        const links = renderFooter().querySelectorAll('.footer-link');
        expect(links.length).toBe(2);
        for (const l of Array.from(links)) {
            expect(computed(l, 'font-size')).toBe('var(--sp-font-size-12)');
            expect(computed(l, 'color')).toBe('var(--sp-text-tertiary)');
            expect(winner(l, ['transition'])).toBe(TRANSITION_COLOR);
        }
    });

    test('link hover is --sp-text-secondary', () => {
        const l = q(renderFooter(), '.footer-link');
        hover(l);
        expect(computed(l, 'color')).toBe('var(--sp-text-secondary)');
    });

    test('empty config: only the copyright renders, still 12px tertiary', () => {
        renderWithContext(React.createElement(Footer), unlicensedState());
        expect(document.body.querySelectorAll('.footer-link').length).toBe(0);
        expect(computed(q(document.body, '.footer-copyright'), 'color')).toBe('var(--sp-text-tertiary)');
    });
});

describe('3b.4.25 cascade: ErrorPage', () => {
    afterEach(() => {
        document.body.className = '';
    });

    const renderError = () => {
        renderWithContext(React.createElement(ErrorPage, {location: {search: `?type=${ErrorPageTypes.TEAM_NOT_FOUND}`}}));
        return document.body;
    };

    test('body.error.app__body: panel bg (app__body rule wins) and caption text', () => {
        const body = renderError();
        expect(body.classList.contains('error')).toBe(true);
        expect(body.classList.contains('app__body')).toBe(true);
        const hit = winnerHit(body, ['background', 'background-color']);
        expect(hit?.selector).toBe('body.error.app__body');
        expect(hit?.value).toBe('var(--sp-panel-bg)');
        expect(winner(body, ['color'])).toBe('var(--sp-text-caption)');
    });

    test('h2 is 20/600 caption', () => {
        const h2 = q(renderError(), 'h2');
        expect(computed(h2, 'font-size')).toBe('var(--sp-font-size-20)');
        expect(computed(h2, 'font-weight')).toBe('var(--sp-font-weight-600)');
        expect(computed(h2, 'color')).toBe('var(--sp-text-caption)');
    });

    test('p is 14px secondary', () => {
        const p = q(renderError(), '.error__container p');
        expect(computed(p, 'font-size')).toBe('var(--sp-font-size-14)');
        expect(computed(p, 'color')).toBe('var(--sp-text-secondary)');
    });

    test('.error__icon is tertiary', () => {
        expect(computed(q(renderError(), '.error__icon'), 'color')).toBe('var(--sp-text-tertiary)');
    });

    test('links are --sp-link at rest and on hover (not secondary from the p rule)', () => {
        const a = q(renderError(), '.error__container a');
        expect(computed(a, 'color')).toBe('var(--sp-link)');
        hover(a);
        expect(computed(a, 'color')).toBe('var(--sp-link)');
    });
});

describe('3b.4.25 cascade: ExternalLoginButton', () => {
    const renderButton = (style?: React.CSSProperties, direction: 'row' | 'column' = 'row') => {
        renderWithContext(React.createElement(ExternalLoginButton, {
            id: 'gitlab',
            url: '/oauth/gitlab/login',
            icon: null,
            label: 'GitLab',
            style,
            direction,
            onClick: jest.fn(),
        }));
        return q(document.body, 'a.external-login-button');
    };

    test('rest: height 40 token, border, radius 4, caption colour, bg transition', () => {
        const b = renderButton();
        expect(winner(b, ['height'])).toBe('var(--sp-control-height-40)');
        expect(winner(b, ['border'])).toBe('1px solid var(--sp-border)');
        expect(winner(b, ['border-radius'])).toBe('var(--sp-radius-4)');
        expect(winner(b, ['color'])).toBe('var(--sp-text-caption)');
        expect(winner(b, ['transition'])).toBe(TRANSITION_BG);
    });

    test('hover: --sp-hover beats the mixin rgba(var(--button-bg-rgb), .08)', () => {
        const b = renderButton();
        hover(b);
        const hits = cascade(b, ['background']);
        const values = hits.map((h) => h.value);
        expect(values).toContain('rgba(var(--button-bg-rgb), 0.08)');
        const [mixin, ours] = hits.filter((h) => h.selector === '.external-login-button:hover');
        expect(cmpSpec(mixin.spec, ours.spec)).toBe(0);
        expect(ours.order).toBeGreaterThan(mixin.order);
        expect(values[values.length - 1]).toBe('var(--sp-hover)');
    });

    test('direction=column keeps the same tokens', () => {
        const b = renderButton(undefined, 'column');
        expect(b.classList.contains('direction-column')).toBe(true);
        expect(winner(b, ['height'])).toBe('var(--sp-control-height-40)');
        expect(winner(b, ['color'])).toBe('var(--sp-text-caption)');
    });

    test('an inline brand style (GitLab/OpenID pattern) still wins: no !important on colour, border or background', () => {
        const b = renderButton({color: '#e24329', borderColor: '#e24329'});
        expect(b.style.color).toBe('rgb(226, 67, 41)');
        expect(b.style.borderColor).toBe('rgb(226, 67, 41)');
        hover(b);
        const props = ['color', 'border', 'border-color', 'background', 'background-color'];
        expect(cascade(b, props).filter((h) => h.important)).toEqual([]);
    });

    test('no !important anywhere in the button sheet', () => {
        expect(css.sso).not.toMatch(/!important/);
    });

    test('finding pin: the rest background still comes from the secondary-button mixin (--center-channel-bg)', () => {
        expect(background(renderButton())).toBe('var(--center-channel-bg)');
    });
});

// ---- 4. contrast on the built-in themes ------------------------------------------------------------

type RGB = [number, number, number];

function hexRgb(hex: string): RGB {
    const h = hex.replace('#', '');
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
}

function over(fg: RGB, alpha: number, bg: RGB): RGB {
    return fg.map((c, i) => (c * alpha) + (bg[i] * (1 - alpha))) as RGB;
}

function luminance(rgb: RGB): number {
    const [r, g, b] = rgb.map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
}

function contrast(a: RGB, b: RGB): number {
    const [x, y] = [luminance(a), luminance(b)].sort((p, q2) => q2 - p);
    return (x + 0.05) / (y + 0.05);
}

const rootTokens = resolved(tokensCss, ':root');
const themeBlock = (mode: string) => resolved(tokensCss, `html[data-sp-theme=${mode}]`);

// Alpha of a text token defined as rgb(var(--sp-text-base-rgb)) or rgba(var(--sp-text-base-rgb), a).
function textAlpha(token: string): number {
    const v = rootTokens[token];
    if (v === 'rgb(var(--sp-text-base-rgb))') {
        return 1;
    }
    const m = (/^rgba\(var\(--sp-text-base-rgb\),\s*([\d.]+)\)$/).exec(v ?? '');
    if (!m) {
        throw new Error(`${token} is not a text-base tint: ${v}`);
    }
    return Number(m[1]);
}

const BUILT_IN = [
    ['sticky_pigeon_light', 'light'],
    ['sticky_pigeon_dark', 'dark'],
] as const;

const measured: string[] = [];

describe('3b.4.25 contrast', () => {
    afterAll(() => {
        // Reported, not asserted: see the test names below.
        console.log(`3b.4.25 measured contrast:\n${measured.join('\n')}`);
    });

    test('token mapping assumed by the maths', () => {
        expect(rootTokens['--sp-text-base-rgb']).toBe('var(--center-channel-color-rgb)');
        expect(rootTokens['--sp-panel-bg']).toBe('var(--center-channel-bg)');
        expect(rootTokens['--sp-link']).toBe('var(--link-color)');
        expect(themeBlock('light')['--sp-app-bg']).toMatch(/^#[0-9a-f]{6}$/i);
        expect(themeBlock('dark')['--sp-app-bg']).toMatch(/^#[0-9a-f]{6}$/i);
    });

    test.each(BUILT_IN)('%s: footer tertiary 12px on --sp-app-bg (reported, not asserted)', (name, mode) => {
        const t = Preferences.THEMES[name];
        const bg = hexRgb(themeBlock(mode)['--sp-app-bg']);
        const text = hexRgb(t.centerChannelColor);
        const tertiary = contrast(over(text, textAlpha('--sp-text-tertiary'), bg), bg);
        const hoverC = contrast(over(text, textAlpha('--sp-text-secondary'), bg), bg);
        measured.push(`${name}: footer tertiary ${tertiary.toFixed(2)}:1, hover secondary ${hoverC.toFixed(2)}:1 on ${themeBlock(mode)['--sp-app-bg']}`);
        expect(tertiary).toBeGreaterThan(1);
        expect(hoverC).toBeGreaterThan(tertiary);
    });

    test.each(BUILT_IN)('%s: error page caption (body, h2) on panel is at least 4.5:1', (name) => {
        const t = Preferences.THEMES[name];
        const bg = hexRgb(t.centerChannelBg);
        const c = contrast(over(hexRgb(t.centerChannelColor), textAlpha('--sp-text-caption'), bg), bg);
        measured.push(`${name}: error caption ${c.toFixed(2)}:1`);
        expect(c).toBeGreaterThanOrEqual(4.5);
    });

    test.each(BUILT_IN)('%s: error page p (secondary) on panel is at least 4.5:1', (name) => {
        const t = Preferences.THEMES[name];
        const bg = hexRgb(t.centerChannelBg);
        const c = contrast(over(hexRgb(t.centerChannelColor), textAlpha('--sp-text-secondary'), bg), bg);
        measured.push(`${name}: error p secondary ${c.toFixed(2)}:1`);
        expect(c).toBeGreaterThanOrEqual(4.5);
    });

    test.each(BUILT_IN)('%s: error page link and icon on panel (reported, not asserted: link is the theme slot)', (name) => {
        const t = Preferences.THEMES[name];
        const bg = hexRgb(t.centerChannelBg);
        const link = contrast(hexRgb(t.linkColor), bg);
        const icon = contrast(over(hexRgb(t.centerChannelColor), textAlpha('--sp-text-tertiary'), bg), bg);
        measured.push(`${name}: error link ${link.toFixed(2)}:1, icon tertiary ${icon.toFixed(2)}:1`);
        expect(link).toBeGreaterThan(1);
        expect(icon).toBeGreaterThan(1);
    });
});
