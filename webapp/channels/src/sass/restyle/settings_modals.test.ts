// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';
import React from 'react';

import {GenericModal} from '@mattermost/components';

import ConfirmModal from 'components/confirm_modal';
import SettingItemMin from 'components/setting_item_min';
import SettingsSidebar from 'components/settings_sidebar/settings_sidebar';

import {renderWithContext} from 'tests/react_testing_utils';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

// 3b.4.17: settings and confirm modals (docs/plans/phase-3b-restyle.md §2 row 3b.4.17, §1, §8.9).
// The settings nav is styled twice: `.modal .nav-pills__tab` in routes/_settings.scss and
// `.app__body .settings-modal .nav-pills__tab` in components/_settings-modal.scss. styles.scss loads
// routes before components, so the cascade below joins the compiled files in that order (Bootstrap 3
// first) and resolves !important, specificity and source order against the DOM that SettingsSidebar,
// SettingItemMin, GenericModal and ConfirmModal render. jsdom has no real :hover or :focus-visible, so
// they are rewritten to .is-hover / .is-focus-visible classes (same specificity).

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');

const SETTINGS_ROUTE_FILE = path.join(srcDir, 'sass', 'routes', '_settings.scss');
const SETTINGS_MODAL_FILE = path.join(srcDir, 'sass', 'components', '_settings-modal.scss');
const BUTTONS_FILE = path.join(srcDir, 'sass', 'components', '_buttons.scss');
const MODAL_FILE = path.join(srcDir, 'sass', 'components', '_modal.scss');
const TOKENS_FILE = path.join(srcDir, 'sass', 'base', '_sp_tokens.scss');
const CONFIRM_FILE = path.join(srcDir, 'components', 'confirm_modal.scss');
const GENERIC_MODAL_FILE = path.join(webappRoot, 'platform', 'components', 'src', 'generic_modal', 'generic_modal.scss');

function bootstrapCss(): string {
    const candidates = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', 'bootstrap', 'dist', 'css', 'bootstrap.css'));
    const file = candidates.find((c) => fs.existsSync(c));
    if (!file) {
        throw new Error('bootstrap.css not found');
    }
    return fs.readFileSync(file, 'utf8');
}

const routeCss = compileScss(SETTINGS_ROUTE_FILE);
const settingsModalCss = compileScss(SETTINGS_MODAL_FILE);
const buttonsCss = compileScss(BUTTONS_FILE);
const modalCss = compileScss(MODAL_FILE);
const tokensCss = compileScss(TOKENS_FILE);
const confirmCss = compileScss(CONFIRM_FILE);
const genericCss = compileScss(GENERIC_MODAL_FILE);
const vendorCss = bootstrapCss();

// styles.scss order: vendor, routes (_settings), components (_buttons, _modal, _settings-modal).
// generic_modal.scss is bundled with the component, so it is put last here and swapped in the dialog tests.
const APP = [vendorCss, routeCss, buttonsCss, modalCss, settingsModalCss, genericCss];
const ROUTE_ONLY = [vendorCss, routeCss, buttonsCss];
const MODAL_ONLY = [vendorCss, buttonsCss, settingsModalCss];

// Last value per property across every rule whose selector list contains `selector` (outside at-rules).
function resolved(css: string, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(css, selector)) {
        out[d.prop] = d.value;
    }
    return out;
}

const TRANSITION = 'background-color var(--sp-duration) var(--sp-ease)';
const NAV_REST = {
    'border-radius': 'var(--sp-radius-6)',
    'margin-bottom': 'var(--sp-space-8)',
    color: 'var(--sp-text-caption)',
    'font-size': 'var(--sp-font-size-14)',
    'font-weight': 'var(--sp-font-weight-600)',
};
const DIALOG = {
    border: '1px solid var(--sp-divider)',
    'border-radius': 'var(--sp-radius-8)',
    background: 'var(--sp-popup)',
    'box-shadow': 'var(--sp-shadow-modal)',
};

const MT = '.app__body .settings-modal .nav-pills__tab';
const RT = '.modal .nav-pills__tab';
const LINKS = '.app__body .settings-modal .settings-table .settings-links';
const ROUTE_LINKS = '.modal .settings-modal .settings-table .settings-links';

// Declarations the diff adds or changes, by compiled selector and source.
const ADDED: Array<[string, string, Decl]> = [
    ...Object.entries(NAV_REST).map(([prop, value]): [string, string, Decl] => [settingsModalCss, MT, {prop, value}]),
    [settingsModalCss, MT, {prop: 'transition', value: TRANSITION}],
    [settingsModalCss, `${MT} i`, {prop: 'color', value: 'var(--sp-text-secondary)'}],
    [settingsModalCss, `${MT}:hover`, {prop: 'border-radius', value: 'var(--sp-radius-6)'}],
    [settingsModalCss, `${MT}:hover`, {prop: 'background-color', value: 'var(--sp-hover)'}],
    [settingsModalCss, `${MT}:hover`, {prop: 'color', value: 'var(--sp-text-caption)'}],
    [settingsModalCss, `${MT}.active`, {prop: 'background', value: 'var(--sp-selected)'}],
    [settingsModalCss, `${MT}.active`, {prop: 'color', value: 'var(--sp-text-caption)'}],
    [settingsModalCss, `${MT}.active:hover`, {prop: 'background', value: 'var(--sp-selected)'}],
    [settingsModalCss, `${MT}.active i`, {prop: 'color', value: 'var(--sp-text-caption)'}],
    [settingsModalCss, `${MT}.active:hover i`, {prop: 'color', value: 'var(--sp-text-caption)'}],
    [settingsModalCss, LINKS, {prop: 'border-right', value: '1px solid var(--sp-divider)'}],
    [settingsModalCss, LINKS, {prop: 'background', value: 'var(--sp-popup)'}],
    [routeCss, '.modal .settings-modal .nav-pills__tab', {prop: 'color', value: 'var(--sp-text-caption)'}],
    ...Object.entries(NAV_REST).map(([prop, value]): [string, string, Decl] => [routeCss, RT, {prop, value}]),
    [routeCss, `${RT}:hover`, {prop: 'background-color', value: 'var(--sp-hover)'}],
    [routeCss, `${RT}:hover`, {prop: 'color', value: 'var(--sp-text-caption)'}],
    [routeCss, `${RT}.active`, {prop: 'background', value: 'var(--sp-selected)'}],
    [routeCss, `${RT}.active`, {prop: 'color', value: 'var(--sp-text-caption)'}],
    [routeCss, `${RT}:focus-visible`, {prop: 'border-radius', value: 'var(--sp-radius-6)'}],
    [routeCss, '.section-min', {prop: 'border-radius', value: 'var(--sp-radius-6)'}],
    [routeCss, '.section-min', {prop: 'border-bottom', value: '1px solid var(--sp-divider)'}],
    [routeCss, '.section-min', {prop: 'transition', value: TRANSITION}],
    [routeCss, '.section-min:hover', {prop: 'background', value: 'var(--sp-hover)'}],
    [routeCss, '.section-min__title', {prop: 'color', value: 'var(--sp-text-caption)'}],
    [routeCss, '.section-min__title', {prop: 'font-size', value: 'var(--sp-font-size-14)'}],
    [routeCss, '.section-min__title', {prop: 'font-weight', value: 'var(--sp-font-weight-600)'}],
    [routeCss, '.section-min__title.isDisabled', {prop: 'color', value: 'var(--sp-text-secondary)'}],
    [routeCss, '.section-min__describe', {prop: 'color', value: 'var(--sp-text-secondary)'}],
    [routeCss, '.section-min__describe', {prop: 'font-size', value: 'var(--sp-font-size-12)'}],
    [routeCss, '.section-min__describe.isDisabled', {prop: 'color', value: 'var(--sp-text-tertiary)'}],
];

// Every custom property declared anywhere in the compiled token file.
const declaredTokens = new Set<string>();
postcss.parse(tokensCss).walkDecls((d) => {
    if (d.prop.startsWith('--')) {
        declaredTokens.add(d.prop);
    }
});

// ---- cascade in jsdom -----------------------------------------------------------------------------

type Spec = [number, number, number];
const cmpSpec = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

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

const stateSel = (s: string) => s.replace(/:hover(?![\w-])/g, '.is-hover').replace(/:focus-visible(?![\w-])/g, '.is-focus-visible');

// Every declaration of `props` from rules of `sources` (in that order, outside at-rules) that match `el`,
// winner last.
function cascade(sources: string[], el: Element, props: string[]): Hit[] {
    const hits: Hit[] = [];
    let order = 0;
    postcss.parse(sources.join('\n')).walkRules((rule) => {
        if (insideAtRule(rule)) {
            return;
        }
        const matching = rule.selectors.map(stateSel).filter((s) => safeMatches(el, s));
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

function winner(sources: string[], el: Element, props: string[]): Hit | undefined {
    return cascade(sources, el, props).pop();
}

const BG = ['background', 'background-color'];

afterEach(() => {
    document.body.innerHTML = '';
    document.body.className = '';
});

// The user settings modal: GenericModal with the settings-modal class, links column with the real
// SettingsSidebar, content column with enabled and disabled SettingItemMin rows.
function renderSettings() {
    document.body.className = 'app__body';
    const tabs = [
        {name: 'notifications', uiName: 'Notifications', icon: 'icon icon-bell-outline', iconTitle: 'Notifications'},
        {name: 'display', uiName: 'Display', icon: 'icon icon-eye-outline', iconTitle: 'Display'},
    ];
    const children = React.createElement('div', {className: 'settings-table'},
        React.createElement('div', {className: 'settings-links'},
            React.createElement(SettingsSidebar, {tabs, activeTab: 'notifications', updateTab: jest.fn(), isMobileView: false}),
        ),
        React.createElement('div', {className: 'settings-content minimize-settings'},
            React.createElement(SettingItemMin, {title: 'Theme', describe: 'Denim', section: 'theme', updateSection: jest.fn()}),
            React.createElement(SettingItemMin, {title: 'Language', describe: 'English', section: 'lang', updateSection: jest.fn(), isDisabled: true}),
        ),
    );
    const props = {
        id: 'accountSettingsModal',
        className: 'a11y__modal settings-modal UserSettingsModal',
        show: true,
        compassDesign: true,
        bodyPadding: false,
        modalHeaderText: 'Settings',
        onExited: jest.fn(),
        children,
    };
    renderWithContext(React.createElement(GenericModal, props));
    const q = (sel: string) => {
        const el = document.querySelector(sel);
        if (!el) {
            throw new Error(`${sel} not rendered`);
        }
        return el as HTMLElement;
    };
    const rows = document.querySelectorAll('[data-testid="section-min"]');
    if (rows.length !== 2) {
        throw new Error('section rows not rendered');
    }
    return {
        content: q('.settings-modal .modal-content'),
        links: q('.settings-links'),
        active: q('#notificationsButton'),
        inactive: q('#displayButton'),
        row: rows[0] as HTMLElement,
        disabledRow: rows[1] as HTMLElement,
        title: q('#themeTitle'),
        describe: q('#themeDesc'),
        disabledTitle: q('#langTitle'),
        disabledDescribe: q('#langDesc'),
    };
}

// ---- 1. exact compiled tokens ---------------------------------------------------------------------

describe('3b.4.17 compiled values per AC selector', () => {
    test('_settings-modal.scss tab rest: radius 6, 8 gap, 14/600 caption, background transition', () => {
        expect(resolved(settingsModalCss, MT)).toMatchObject({...NAV_REST, transition: TRANSITION});
    });

    test('_settings-modal.scss tab hover: --sp-hover, caption, radius 6', () => {
        expect(resolved(settingsModalCss, `${MT}:hover`)).toEqual({
            'border-radius': 'var(--sp-radius-6)',
            'background-color': 'var(--sp-hover)',
            color: 'var(--sp-text-caption)',
        });
    });

    test('_settings-modal.scss tab .active and .active:hover share one rule with --sp-selected', () => {
        let found = false;
        postcss.parse(settingsModalCss).walkRules((rule) => {
            if (rule.selectors.includes(`${MT}.active`)) {
                found = true;
                expect(rule.selectors).toEqual([`${MT}.active`, `${MT}.active:hover`]);
            }
        });
        expect(found).toBe(true);
        expect(resolved(settingsModalCss, `${MT}.active`)).toEqual({background: 'var(--sp-selected)', color: 'var(--sp-text-caption)'});
        expect(resolved(settingsModalCss, `${MT}.active:hover`)).toEqual({background: 'var(--sp-selected)', color: 'var(--sp-text-caption)'});
    });

    test('_settings-modal.scss tab icon: secondary at rest, caption when selected', () => {
        expect(resolved(settingsModalCss, `${MT} i`)).toEqual({color: 'var(--sp-text-secondary)'});
        expect(resolved(settingsModalCss, `${MT}.active i`)).toEqual({color: 'var(--sp-text-caption)'});
        expect(resolved(settingsModalCss, `${MT}.active:hover i`)).toEqual({color: 'var(--sp-text-caption)'});
    });

    test('_settings-modal.scss links column: --sp-popup and divider border', () => {
        expect(resolved(settingsModalCss, LINKS)).toMatchObject({'border-right': '1px solid var(--sp-divider)', background: 'var(--sp-popup)'});
    });

    test('_settings.scss .modal .nav-pills__tab rest: radius 6, 8 gap, 14/600 caption', () => {
        expect(resolved(routeCss, RT)).toMatchObject(NAV_REST);
        expect(resolved(routeCss, '.modal .settings-modal .nav-pills__tab')).toEqual({color: 'var(--sp-text-caption)'});
    });

    test('_settings.scss .modal .nav-pills__tab rest: background transition (AC: nav has a transition)', () => {
        expect(resolved(routeCss, RT).transition).toBe(TRANSITION);
    });

    test('_settings.scss .modal .nav-pills__tab hover / active / focus-visible', () => {
        expect(resolved(routeCss, `${RT}:hover`)).toEqual({'background-color': 'var(--sp-hover)', color: 'var(--sp-text-caption)'});
        expect(resolved(routeCss, `${RT}.active`)).toMatchObject({background: 'var(--sp-selected)', color: 'var(--sp-text-caption)'});
        expect(resolved(routeCss, `${RT}:focus-visible`)['border-radius']).toBe('var(--sp-radius-6)');
    });

    test('.section-min: divider border, radius 6, transition; hover --sp-hover', () => {
        expect(resolved(routeCss, '.section-min')).toMatchObject({
            'border-radius': 'var(--sp-radius-6)',
            'border-bottom': '1px solid var(--sp-divider)',
            transition: TRANSITION,
        });
        expect(resolved(routeCss, '.section-min:hover')).toEqual({background: 'var(--sp-hover)'});
    });

    test('.section-min__title: 14/600 caption; disabled secondary', () => {
        expect(resolved(routeCss, '.section-min__title')).toMatchObject({
            color: 'var(--sp-text-caption)',
            'font-size': 'var(--sp-font-size-14)',
            'font-weight': 'var(--sp-font-weight-600)',
        });
        expect(resolved(routeCss, '.section-min__title.isDisabled')).toEqual({color: 'var(--sp-text-secondary)'});
    });

    test('.section-min__describe: 12 secondary, no opacity left; disabled tertiary', () => {
        const d = resolved(routeCss, '.section-min__describe');
        expect(d).toMatchObject({color: 'var(--sp-text-secondary)', 'font-size': 'var(--sp-font-size-12)'});
        expect(d.opacity).toBeUndefined();
        expect(resolved(routeCss, '.section-min__describe.isDisabled')).toEqual({color: 'var(--sp-text-tertiary)'});
    });
});

// ---- 2. cascade on the rendered settings modal ------------------------------------------------------

describe('3b.4.17 cascade on the rendered settings nav and section rows', () => {
    const NAV_PROPS = ['border-radius', 'color', 'font-size', 'font-weight', 'transition'];

    function navState(el: HTMLElement, sources: string[]) {
        const out: Record<string, string | undefined> = {};
        for (const p of NAV_PROPS) {
            out[p] = winner(sources, el, [p])?.value;
        }
        out.background = winner(sources, el, BG)?.value;
        return out;
    }

    test('rest tab: transparent background, radius 6, 14/600 caption, transition', () => {
        const {inactive} = renderSettings();
        expect(navState(inactive, APP)).toEqual({
            background: 'transparent',
            'border-radius': 'var(--sp-radius-6)',
            color: 'var(--sp-text-caption)',
            'font-size': 'var(--sp-font-size-14)',
            'font-weight': 'var(--sp-font-weight-600)',
            transition: TRANSITION,
        });
        expect(winner(APP, inactive.querySelector('i') as Element, ['color'])?.value).toBe('var(--sp-text-secondary)');
    });

    test('hovered tab: --sp-hover', () => {
        const {inactive} = renderSettings();
        inactive.classList.add('is-hover');
        expect(navState(inactive, APP)).toMatchObject({background: 'var(--sp-hover)', color: 'var(--sp-text-caption)', 'border-radius': 'var(--sp-radius-6)'});
    });

    test('active tab: --sp-selected, caption icon', () => {
        const {active} = renderSettings();
        expect(active.classList.contains('active')).toBe(true);
        expect(navState(active, APP)).toMatchObject({background: 'var(--sp-selected)', color: 'var(--sp-text-caption)'});
        expect(winner(APP, active.querySelector('i') as Element, ['color'])?.value).toBe('var(--sp-text-caption)');
    });

    test('active + hover: selected wins over hover', () => {
        const {active} = renderSettings();
        active.classList.add('is-hover');
        const w = winner(APP, active, BG);
        expect(w).toMatchObject({value: 'var(--sp-selected)', selector: expect.stringContaining(`${MT}.active:hover`)});
        expect(winner(APP, active.querySelector('i') as Element, ['color'])?.value).toBe('var(--sp-text-caption)');
    });

    test('focus-visible tab: radius 6 kept, existing focus ring still applies', () => {
        const {inactive} = renderSettings();
        inactive.classList.add('is-focus-visible');
        expect(winner(APP, inactive, ['border-radius'])?.value).toBe('var(--sp-radius-6)');
        expect(winner(APP, inactive, ['box-shadow'])?.selector).toBe(`${RT}:focus-visible`);
    });

    test.each([
        ['rest', [] as string[], 'inactive'],
        ['hover', ['is-hover'], 'inactive'],
        ['active', [] as string[], 'active'],
        ['active+hover', ['is-hover'], 'active'],
    ] as Array<[string, string[], 'inactive' | 'active']>)('both nav blocks agree on their own (%s)', (_, classes, which) => {
        const els = renderSettings();
        const el = els[which];
        el.classList.add(...classes);
        const route = navState(el, ROUTE_ONLY);
        const modal = navState(el, MODAL_ONLY);

        // transition is checked once, in the _settings.scss exact-token test above.
        delete route.transition;
        delete modal.transition;
        expect(route).toEqual(modal);
    });

    test.each([
        ['rest', [] as string[], 'inactive'],
        ['hover', ['is-hover'], 'inactive'],
        ['active', [] as string[], 'active'],
        ['active+hover', ['is-hover'], 'active'],
    ] as Array<[string, string[], 'inactive' | 'active']>)('in the app the _settings-modal.scss block wins every AC prop (%s)', (_, classes, which) => {
        const els = renderSettings();
        const el = els[which];
        el.classList.add(...classes);
        const props = which === 'inactive' && !classes.length ? NAV_PROPS : [...NAV_PROPS, 'bg'];
        for (const p of props) {
            const w = p === 'bg' ? winner(APP, el, BG) : winner(APP, el, [p]);
            expect([p, w?.selector.startsWith('.app__body .settings-modal .nav-pills__tab')]).toEqual([p, true]);
        }
    });

    test('section row rest: divider bottom border, radius 6, no background', () => {
        const {row} = renderSettings();
        expect(winner(APP, row, ['border', 'border-bottom'])?.value).toBe('1px solid var(--sp-divider)');
        expect(winner(APP, row, ['border-radius'])?.value).toBe('var(--sp-radius-6)');
        expect(winner(APP, row, ['transition'])?.value).toBe(TRANSITION);
        expect(winner(APP, row, BG)).toBeUndefined();
    });

    test('section row hover: --sp-hover', () => {
        const {row} = renderSettings();
        row.classList.add('is-hover');
        expect(winner(APP, row, BG)?.value).toBe('var(--sp-hover)');
    });

    test('disabled section row hover: no hover tint', () => {
        const {disabledRow} = renderSettings();
        disabledRow.classList.add('is-hover');
        expect(winner(APP, disabledRow, BG)?.value).toBe('inherit');
    });

    test('section title 14/600 caption beats Bootstrap h4', () => {
        const {title} = renderSettings();
        expect(title.tagName).toBe('H4');
        expect(winner(APP, title, ['color'])?.value).toBe('var(--sp-text-caption)');
        expect(winner(APP, title, ['font-size'])?.value).toBe('var(--sp-font-size-14)');
        expect(winner(APP, title, ['font-weight'])?.value).toBe('var(--sp-font-weight-600)');
    });

    test('section description 12 secondary, no opacity', () => {
        const {describe: d} = renderSettings();
        expect(winner(APP, d, ['color'])?.value).toBe('var(--sp-text-secondary)');
        expect(winner(APP, d, ['font-size'])?.value).toBe('var(--sp-font-size-12)');
        expect(winner(APP, d, ['opacity'])).toBeUndefined();
    });

    test('disabled title: --sp-text-secondary; disabled description: --sp-text-tertiary', () => {
        const {disabledTitle, disabledDescribe} = renderSettings();
        expect(disabledTitle.classList.contains('isDisabled')).toBe(true);
        expect(disabledDescribe.classList.contains('isDisabled')).toBe(true);
        expect(winner(APP, disabledTitle, ['color'])?.value).toBe('var(--sp-text-secondary)');
        expect(winner(APP, disabledDescribe, ['color'])?.value).toBe('var(--sp-text-tertiary)');
    });

    test('disabled description is dimmer than the enabled one (tertiary vs secondary)', () => {
        const {describe: enabled, disabledDescribe} = renderSettings();
        expect(enabled.classList.contains('isDisabled')).toBe(false);
        const on = winner(APP, enabled, ['color'])?.value;
        const off = winner(APP, disabledDescribe, ['color'])?.value;
        expect(on).toBe('var(--sp-text-secondary)');
        expect(off).toBe('var(--sp-text-tertiary)');
        expect(off).not.toBe(on);
    });

    test('links column: --sp-popup and divider border win in the app', () => {
        const {links} = renderSettings();
        expect(winner(APP, links, BG)).toMatchObject({selector: LINKS, value: 'var(--sp-popup)'});
        expect(winner(APP, links, ['border-right'])?.value).toBe('1px solid var(--sp-divider)');
    });

    test.each([
        ['settings_modal.scss last', APP],
        ['_settings.scss last', [vendorCss, buttonsCss, modalCss, settingsModalCss, genericCss, routeCss]],
    ])('links column: both background rules resolve to --sp-popup whatever the load order (%s)', (_, sources) => {
        const {links} = renderSettings();
        const hits = cascade(sources, links, BG);
        const route = hits.find((h) => h.selector === ROUTE_LINKS);
        const ours = hits.find((h) => h.selector === LINKS);
        expect(route?.value).toBe('var(--sp-popup)');
        expect(ours?.value).toBe('var(--sp-popup)');
        expect(winner(sources, links, BG)?.value).toBe('var(--sp-popup)');
    });

    test.each([
        ['generic_modal.scss last', APP],
        ['generic_modal.scss first', [vendorCss, genericCss, routeCss, buttonsCss, modalCss, settingsModalCss]],
    ])('settings modal surface keeps the 3b.4.16 dialog tokens (%s)', (_, sources) => {
        const {content} = renderSettings();
        for (const [p, v] of Object.entries(DIALOG)) {
            expect([p, winner(sources, content, [p])?.value]).toEqual([p, v]);
        }
    });
});

// ---- 3. confirm modal -------------------------------------------------------------------------------

describe('3b.4.17 confirm modal follows the 3b.4.16 base', () => {
    function renderConfirm() {
        document.body.className = 'app__body';
        renderWithContext(React.createElement(ConfirmModal, {show: true, title: 'Delete?', message: 'Sure?', confirmButtonText: 'Delete', onConfirm: jest.fn(), onCancel: jest.fn()}));
        const content = document.querySelector('.ConfirmModal .modal-content');
        if (!content || !document.querySelector('.ConfirmModal__footer')) {
            throw new Error('confirm modal not rendered');
        }
        return content;
    }

    test.each([
        ['confirm_modal.scss last', [vendorCss, modalCss, genericCss, confirmCss]],
        ['confirm_modal.scss first', [vendorCss, confirmCss, genericCss, modalCss]],
    ])('rendered .modal-content gets popup bg, radius 8, modal shadow, divider border (%s)', (_, sources) => {
        const content = renderConfirm();
        for (const [p, v] of Object.entries(DIALOG)) {
            expect([p, winner(sources, content, [p])?.value]).toEqual([p, v]);
        }
    });

    test('confirm_modal.scss has no radius, colour, background, border or shadow declaration', () => {
        const props: string[] = [];
        postcss.parse(confirmCss).walkDecls((d) => {
            props.push(d.prop);
        });
        expect(props.length).toBeGreaterThan(0);
        expect(props.filter((p) => (/radius|color|background|border|shadow|opacity/).test(p))).toEqual([]);
    });

    test('no confirm_modal.scss rule matches the rendered dialog chrome', () => {
        renderConfirm();
        const chrome = ['.modal-dialog', '.modal-content', '.modal-header', '.modal-body', '.modal-title'].
            map((s) => document.querySelector(`.ConfirmModal ${s}, .ConfirmModal${s}`)).filter(Boolean) as Element[];
        expect(chrome.length).toBeGreaterThanOrEqual(4);
        const matched: string[] = [];
        postcss.parse(confirmCss).walkRules((rule) => {
            if (chrome.some((el) => rule.selectors.some((s) => safeMatches(el, s)))) {
                matched.push(rule.selector);
            }
        });
        expect(matched).toEqual([]);
    });
});

// ---- 4. FA caret mask (3b.3.8b) unchanged ------------------------------------------------------------

describe('3b.4.17 keeps the FA caret mask in _settings.scss', () => {
    const CARET = '.modal .settings-modal .settings-table .settings-content .appearance-section .group--code::before';
    const SVG = 'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 24 24\' fill=\'none\' stroke=\'black\' stroke-width=\'1.5\' stroke-linecap=\'round\' stroke-linejoin=\'round\'%3E%3Cpath d=\'m6 9 6 6 6-6\'/%3E%3C/svg%3E")';

    function atRuleDecls(params: string): Decl[] {
        const out: Decl[] = [];
        postcss.parse(routeCss).walkAtRules('media', (at) => {
            if (at.params !== params) {
                return;
            }
            at.walkRules((rule) => {
                if (rule.selectors.includes(CARET)) {
                    rule.walkDecls((d) => {
                        out.push({prop: d.prop, value: d.value});
                    });
                }
            });
        });
        return out;
    }

    test('mask declarations are unchanged', () => {
        expect(declsFor(routeCss, CARET)).toEqual([
            {prop: 'position', value: 'absolute'},
            {prop: 'z-index', value: '5'},
            {prop: 'top', value: '11px'},
            {prop: 'right', value: '50px'},
            {prop: 'display', value: 'inline-block'},
            {prop: 'width', value: '14px'},
            {prop: 'height', value: '14px'},
            {prop: 'background-color', value: 'currentColor'},
            {prop: 'content', value: '""'},
            {prop: '-webkit-mask-image', value: SVG},
            {prop: 'mask-image', value: SVG},
            {prop: '-webkit-mask-position', value: 'center'},
            {prop: 'mask-position', value: 'center'},
            {prop: '-webkit-mask-repeat', value: 'no-repeat'},
            {prop: 'mask-repeat', value: 'no-repeat'},
            {prop: '-webkit-mask-size', value: 'contain'},
            {prop: 'mask-size', value: 'contain'},
            {prop: 'pointer-events', value: 'none'},
        ]);
    });

    test('forced-colors block is unchanged', () => {
        expect(atRuleDecls('(forced-colors: active)')).toEqual([
            {prop: 'background-color', value: 'CanvasText'},
            {prop: 'forced-color-adjust', value: 'none'},
        ]);
    });

    test('print block is unchanged', () => {
        expect(atRuleDecls('print')).toEqual([
            {prop: '-webkit-print-color-adjust', value: 'exact'},
            {prop: 'print-color-adjust', value: 'exact'},
        ]);
    });
});

// ---- 5. token rule on added lines ---------------------------------------------------------------------

describe('3b.4.17 token rule (ADR-053) on the added declarations', () => {
    test('every added declaration is in the compiled CSS', () => {
        const missing = ADDED.filter(([css, sel, d]) => !declsFor(css, sel).some((x) => x.prop === d.prop && x.value === d.value));
        expect(missing.map(([, sel, d]) => `${sel} { ${d.prop}: ${d.value} }`)).toEqual([]);
    });

    test('added declarations have no hex, literal rgb, banned var, $variable or v() call', () => {
        expect(tokenViolations(ADDED.map(([, , d]) => d))).toEqual([]);
    });

    test('every --sp-* token used is declared in _sp_tokens.scss', () => {
        const used = new Set(ADDED.flatMap(([, , d]) => [...d.value.matchAll(/var\((--sp-[\w-]+)/g)].map((m) => m[1])));
        expect(used.size).toBeGreaterThan(10);
        expect([...used].filter((t) => !declaredTokens.has(t))).toEqual([]);
    });

    test('_settings-modal.scss nav and links rules carry no banned value at all', () => {
        const sels = [MT, `${MT} i`, `${MT}:hover`, `${MT}.active`, `${MT}.active i`, LINKS];
        expect(tokenViolations(sels.flatMap((s) => declsFor(settingsModalCss, s)))).toEqual([]);
    });
});
