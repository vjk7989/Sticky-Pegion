// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import cssVars from 'css-vars-ponyfill';
import postcss from 'postcss';
import type {AtRule, Node} from 'postcss';
import React from 'react';

import {Preferences} from 'mattermost-redux/constants';
import type {Theme} from 'mattermost-redux/selectors/entities/preferences';

import {compileScss} from 'sass/restyle/sp_scss_test_utils';
import {renderWithContext, screen, within} from 'tests/react_testing_utils';
import {LicenseSkus} from 'utils/constants';
import {TestHelper} from 'utils/test_helper';
import {applyThemeStyles} from 'utils/utils';

import Header from './header';

// 3b.7.5 edge cases: auth header logo pair and edition badge. The light/dark logo swap is pure CSS keyed on
// html[data-sp-theme$="dark"]; these tests feed the values the app really sets (applyThemeStyles) into the
// compiled header.scss and resolve `display` by specificity and source order.

jest.mock('css-vars-ponyfill', () => jest.fn());
jest.mock('images/logo.png', () => 'logo.png');
jest.mock('images/logoWhite.png', () => 'logoWhite.png');

const srcDir = path.resolve(__dirname, '../..');
const headerTsx = path.join(__dirname, 'header.tsx');
const headerCss = compileScss(path.join(__dirname, 'header.scss'));

const LICENSES: Array<[string, Record<string, string>]> = [
    ['unlicensed', {IsLicensed: 'false'}],
    ['Entry SKU', {IsLicensed: 'true', SkuShortName: LicenseSkus.Entry}],
    ['licensed professional', {IsLicensed: 'true', SkuShortName: 'professional'}],
    ['licensed enterprise', {IsLicensed: 'true', SkuShortName: 'enterprise'}],
];

const makeState = (siteName: string | undefined, license: Record<string, string> | undefined) => ({
    entities: {
        general: {
            config: siteName === undefined ? {} : {SiteName: siteName},
            license: license === undefined ? {} : TestHelper.getLicenseMock(license),
        },
    },
});

const header = () => screen.getByTestId('hfroute-header');

// ---- cascade helpers ----------------------------------------------------------------------------

function specificity(selector: string): [number, number, number] {
    let s = selector.replace(/::[\w-]+/g, ' ');
    const ids = (s.match(/#[\w-]+/g) || []).length;
    const attrs = (s.match(/\[[^\]]*\]/g) || []).length;
    s = s.replace(/\[[^\]]*\]/g, ' ');
    const classes = (s.match(/\.[\w-]+/g) || []).length;
    const pseudos = (s.match(/:[\w-]+/g) || []).length;
    s = s.replace(/[#.:][\w-]+/g, ' ');
    const types = (s.match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) || []).length;
    return [ids, classes + attrs + pseudos, types];
}

function cmpSpec(a: number[], b: number[]): number {
    for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i]) {
            return a[i] - b[i];
        }
    }
    return 0;
}

function inAtRule(n: Node): boolean {
    for (let p = n.parent; p; p = p.parent) {
        if ((p as AtRule).type === 'atrule') {
            return true;
        }
    }
    return false;
}

// Resolved `display` for `el` from the compiled header.scss (top-level rules only; the narrow-screen @media
// rule sets no display). undefined when no rule sets it.
function displayOf(el: Element): string | undefined {
    let best: {spec: [number, number, number]; order: number; value: string} | undefined;
    let order = 0;
    postcss.parse(headerCss).walkRules((rule) => {
        order++;
        if (inAtRule(rule)) {
            return;
        }
        let value: string | undefined;
        rule.each((n) => {
            if (n.type === 'decl' && n.prop === 'display') {
                value = n.value;
            }
        });
        if (value === undefined) {
            return;
        }
        for (const sel of rule.selectors) {
            if (el.matches(sel)) {
                const spec = specificity(sel);
                if (!best || cmpSpec(spec, best.spec) > 0 || (cmpSpec(spec, best.spec) === 0 && order >= best.order)) {
                    best = {spec, order, value};
                }
            }
        }
    });
    return best?.value;
}

const visible = (el: Element) => displayOf(el) !== 'none';

function renderLogoHeader() {
    renderWithContext(<Header/>, makeState(undefined, {IsLicensed: 'false'}));
    return {
        dark: header().querySelector('.header-logo-dark')!,
        light: header().querySelector('.header-logo-light')!,
    };
}

// ---- AC: no edition badge in any licence state ----------------------------------------------------------

describe('3b.7.5 edge: edition badge gone in every licence state', () => {
    test.each([...LICENSES, ['no license object', undefined] as [string, undefined]])('%s: no badge, no EDITION text, no badge-like element', (_n, license) => {
        renderWithContext(<Header/>, makeState(undefined, license));
        const h = header();
        expect(within(h).queryByText(/edition/i)).not.toBeInTheDocument();
        expect(within(h).queryByText(/^(team|entry|free|enterprise|professional)$/i)).not.toBeInTheDocument();
        expect(Array.from(h.querySelectorAll('*')).filter((e) => (/badge|edition/i).test(e.getAttribute('class') || ''))).toEqual([]);
        expect(h.className).not.toMatch(/free-banner/);
        expect(h.querySelectorAll('img')).toHaveLength(2);
    });

    test.each(LICENSES)('%s with a custom SiteName: no badge either', (_n, license) => {
        renderWithContext(<Header/>, makeState('Acme Corp', license));
        expect(within(header()).queryByText(/edition/i)).not.toBeInTheDocument();
        expect(Array.from(header().querySelectorAll('*')).filter((e) => (/badge|edition/i).test(e.getAttribute('class') || ''))).toEqual([]);
    });

    test('header.tsx no longer reads the licence or SKU', () => {
        const src = fs.readFileSync(headerTsx, 'utf8');
        expect(src).not.toMatch(/getLicense|IsLicensed|SkuShortName|LicenseSkus|freeBadge|has-free-banner/);
    });
});

// ---- AC: the two images ----------------------------------------------------------------------------

describe('3b.7.5 edge: logo images', () => {
    test.each([
        ['unset', undefined],
        ['empty', ''],
        ['Sticky Pigeon', 'Sticky Pigeon'],
        ['legacy Mattermost', 'Mattermost'],
    ])('SiteName %s: dark logo is logo.png with alt Sticky Pigeon, light logo is logoWhite.png, alt "", aria-hidden', (_n, siteName) => {
        renderWithContext(<Header/>, makeState(siteName, {IsLicensed: 'false'}));
        const imgs = Array.from(header().querySelectorAll('img'));
        expect(imgs.map((i) => i.className)).toEqual(['header-logo-dark', 'header-logo-light']);

        const [dark, light] = imgs;
        expect(dark).toHaveAttribute('alt', 'Sticky Pigeon');
        expect(dark).not.toHaveAttribute('aria-hidden');
        expect(light).toHaveAttribute('alt', '');
        expect(light).toHaveAttribute('aria-hidden', 'true');
    });

    // moduleNameMapper sends every .png to one stub module, so both jest.mock factories hit the same module and the
    // rendered src cannot tell the two files apart. The pairing is checked in the source instead.
    test('source pairs logo.png with .header-logo-dark and logoWhite.png with .header-logo-light', () => {
        const src = fs.readFileSync(headerTsx, 'utf8');
        const darkVar = src.match(/import (\w+) from 'images\/logo\.png'/)?.[1];
        const lightVar = src.match(/import (\w+) from 'images\/logoWhite\.png'/)?.[1];
        expect(darkVar).toBeDefined();
        expect(lightVar).toBeDefined();
        expect(src).toMatch(new RegExp(`className='header-logo-dark'\\s+src=\\{${darkVar}\\}`));
        expect(src).toMatch(new RegExp(`className='header-logo-light'\\s+src=\\{${lightVar}\\}`));
    });

    test.each([
        ['Acme', 'Acme'],
        ['casing variant', 'sticky pigeon'],
        ['whitespace-padded product name', ' Sticky Pigeon '],
        ['one character', 'X'],
    ])('custom SiteName (%s): neither logo renders, only the text', (_n, siteName) => {
        renderWithContext(<Header/>, makeState(siteName, {IsLicensed: 'true', SkuShortName: 'professional'}));
        const h = header();
        expect(h.querySelector('img')).toBeNull();
        expect(h.querySelector('.header-logo-dark, .header-logo-light')).toBeNull();
        const link = screen.getByTestId('header-logo-link');
        expect(link.textContent).toBe(siteName);
        expect(link).toHaveAttribute('aria-label', siteName);
    });

    test.each([...LICENSES.map(([n, l]) => [n, undefined, l, 1]), ['custom SiteName', 'Acme', {IsLicensed: 'false'}, 0]] as Array<[string, string | undefined, Record<string, string>, number]>)(
        '%s: assistive tech sees exactly the expected number of images',
        (_n, siteName, license, expected) => {
            renderWithContext(<Header/>, makeState(siteName, license));
            const exposed = within(header()).queryAllByRole('img');
            expect(exposed).toHaveLength(expected);
            if (expected === 1) {
                expect(exposed[0]).toHaveClass('header-logo-dark');
                expect(exposed[0]).toHaveAccessibleName('Sticky Pigeon');
            }
        },
    );

    test('the light logo is not an image role even when hidden elements are included (alt="" makes it presentational)', () => {
        const {light} = renderLogoHeader();
        expect(within(header()).getAllByRole('img', {hidden: true})).toHaveLength(1);
        expect(light).toHaveAttribute('alt', '');
    });
});

// ---- AC: CSS swap, and the data-sp-theme values the app really sets ---------------------------------------

describe('3b.7.5 edge: CSS logo swap', () => {
    afterEach(() => {
        delete document.documentElement.dataset.spTheme;
        jest.mocked(cssVars).mockClear();
    });

    test('no data-sp-theme (before any theme applies): dark logo shown, light hidden', () => {
        delete document.documentElement.dataset.spTheme;
        const {dark, light} = renderLogoHeader();
        expect(visible(dark)).toBe(true);
        expect(displayOf(light)).toBe('none');
    });

    test.each([
        ['dark', true],
        ['custom-dark', true],
        ['light', false],
        ['custom-light', false],
        ['', false],
        ['darkish', false],
        ['not-dark-but-ends-in-dark', true],
    ])('data-sp-theme="%s": light logo shown is %s', (value, darkMode) => {
        document.documentElement.setAttribute('data-sp-theme', value);
        const {dark, light} = renderLogoHeader();
        expect(visible(light)).toBe(darkMode);
        expect(visible(dark)).toBe(!darkMode);
        expect(displayOf(light)).toBe(darkMode ? 'block' : 'none');
    });

    test('exactly one of the two logos is visible under every value', () => {
        for (const v of ['dark', 'custom-dark', 'light', 'custom-light']) {
            document.documentElement.setAttribute('data-sp-theme', v);
            const {dark, light} = renderLogoHeader();
            expect([visible(dark), visible(light)].filter(Boolean)).toHaveLength(1);
            document.body.innerHTML = '';
        }
    });

    test('the dark-mode light-logo rule outranks the default .header-logo-light {display:none}', () => {
        const rules: Array<{sel: string; value: string}> = [];
        postcss.parse(headerCss).walkRules((rule) => {
            if (inAtRule(rule)) {
                return;
            }
            rule.each((n) => {
                if (n.type === 'decl' && n.prop === 'display') {
                    rule.selectors.filter((s) => (/\.header-logo-light$/).test(s)).forEach((sel) => rules.push({sel, value: n.value}));
                }
            });
        });
        const def = rules.find((r) => r.value === 'none' && !r.sel.includes('data-sp-theme'));
        const darkRule = rules.find((r) => r.value !== 'none' && r.sel.includes('data-sp-theme'));
        expect(def).toBeDefined();
        expect(darkRule).toBeDefined();
        expect(darkRule!.sel).toMatch(/^html\[data-sp-theme\$=["']?dark["']?\]\s/);
        expect(cmpSpec(specificity(darkRule!.sel), specificity(def!.sel))).toBeGreaterThan(0);
    });

    test('no other header.scss rule sets display on the logo images (img rule, media rule)', () => {
        const offenders: string[] = [];
        postcss.parse(headerCss).walkRules((rule) => {
            rule.each((n) => {
                if (n.type === 'decl' && n.prop === 'display' && rule.selectors.some((s) => (/\bimg$/).test(s.trim()))) {
                    offenders.push(rule.selector);
                }
            });
        });
        expect(offenders).toEqual([]);
    });

    const {sticky_pigeon_light: lightPreset, sticky_pigeon_dark: darkPreset} = Preferences.THEMES;
    const custom = (t: Theme): Theme => ({...t, type: 'custom'});

    test.each([
        ['built-in light', lightPreset, false],
        ['built-in dark', darkPreset, true],
        ['custom light', custom(lightPreset), false],
        ['custom dark', custom(darkPreset), true],
        ['custom dark from a light preset with a dark centre', custom({...lightPreset, centerChannelBg: '#101010', centerChannelColor: '#eeeeee'}), true],
        ['custom light from a dark preset with a light centre', custom({...darkPreset, centerChannelBg: '#fafafa', centerChannelColor: '#111111'}), false],
    ])('applyThemeStyles(%s) sets a data-sp-theme value that %s the $="dark" selector correctly', (_n, theme, darkMode) => {
        applyThemeStyles(theme as Theme);
        const value = document.documentElement.dataset.spTheme!;
        expect(['light', 'dark', 'custom-light', 'custom-dark']).toContain(value);
        expect(document.documentElement.matches('html[data-sp-theme$="dark"]')).toBe(darkMode);

        const {dark, light} = renderLogoHeader();
        expect(visible(light)).toBe(darkMode);
        expect(visible(dark)).toBe(!darkMode);
    });

    test('every data-sp-theme value the tokens declare is one of the four the swap is tested against', () => {
        const tokens = fs.readFileSync(path.join(srcDir, 'sass', 'base', '_sp_tokens.scss'), 'utf8');
        const values = Array.from(tokens.matchAll(/data-sp-theme="([^"]+)"/g), (m) => m[1]);
        expect(new Set(values)).toEqual(new Set(['light', 'dark', 'custom-light', 'custom-dark']));
    });
});

// ---- AC: the theme is not read in JS ----------------------------------------------------------------

describe('3b.7.5 edge: no theme read in JS', () => {
    test('header.tsx does not touch the theme, the data-sp-theme attribute or prefers-color-scheme', () => {
        const src = fs.readFileSync(headerTsx, 'utf8');
        expect(src).not.toMatch(/getTheme|\btheme\b|Theme\b|spTheme|data-sp-theme|matchMedia|prefers-color-scheme|isDark|documentElement/i);
    });

    test('render output is identical whatever data-sp-theme is', () => {
        document.documentElement.setAttribute('data-sp-theme', 'light');
        const a = renderWithContext(<Header/>, makeState(undefined, {IsLicensed: 'false'}));
        const lightHtml = a.container.innerHTML;
        a.unmount();
        document.documentElement.setAttribute('data-sp-theme', 'custom-dark');
        const b = renderWithContext(<Header/>, makeState(undefined, {IsLicensed: 'false'}));
        expect(b.container.innerHTML).toBe(lightHtml);
        delete document.documentElement.dataset.spTheme;
    });
});

// ---- Edge: no stale badge references anywhere under src/ -----------------------------------------------

function walk(dir: string): string[] {
    const out: string[] = [];
    for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
        if (e.name === 'node_modules' || e.name.startsWith('.')) {
            continue;
        }
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            out.push(...walk(p));
        } else if ((/\.(scss|css|tsx?|jsx?)$/).test(e.name) && !(/\.test\.(tsx?|jsx?)$/).test(e.name)) {
            out.push(p);
        }
    }
    return out;
}

describe('3b.7.5 edge: no stale badge references', () => {
    const STALE = [['has', 'free', 'banner'].join('-'), ['free', 'Badge'].join('')];

    test.each(STALE)('no non-test file under src/ mentions %s', (needle) => {
        const hits = walk(srcDir).filter((f) => fs.readFileSync(f, 'utf8').includes(needle)).
            map((f) => path.relative(srcDir, f).replace(/\\/g, '/'));
        expect(hits).toEqual([]);
    });

    test('compiled header.scss has no has-custom-site-name + free-banner combination', () => {
        expect(headerCss).not.toMatch(/free-banner|freeBadge/);
    });
});
