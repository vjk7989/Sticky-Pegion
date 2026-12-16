// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {DateTime} from 'luxon';
import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';
import React from 'react';

import type {DeepPartial} from '@mattermost/types/utilities';

import PriorityLabels from 'components/advanced_text_editor/priority_labels';
import {SendPostOptions} from 'components/advanced_text_editor/send_button/send_post_options';
import UnifiedLabelsWrapper from 'components/advanced_text_editor/unified_labels_wrapper';

import {fireEvent, renderWithContext, screen} from 'tests/react_testing_utils';
import {WindowSizes} from 'utils/constants';

import type {GlobalState} from 'types/store';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

// 3b.4.13: composer extras (docs/plans/phase-3b-restyle.md §2 row 3b.4.13, §1, §8). Section 1 reads the compiled
// files. The cascade sections rank every rule that matches an element (element.matches; :hover/:active rewritten to
// classes of the same specificity) by specificity and load order. The send-options surface competes with compass
// PopoverMenu.css, components/menu/menu.scss and the other `:has` surface rule (post_priority_picker.scss). The added
// declarations are found by their `// ADR-053` markers in the scss sources.

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const ateDir = path.join(srcDir, 'components', 'advanced_text_editor');

const FILES = {
    send: path.join(ateDir, 'send_button', 'send_post_options', 'style.scss'),
    priority: path.join(ateDir, 'priority_labels', 'priority_labels.scss'),
    unified: path.join(ateDir, 'unified_labels_wrapper.scss'),
    postBox: path.join(ateDir, 'post_box_indicator', 'style.scss'),
    scheduled: path.join(ateDir, 'scheduled_post_indicator', 'scheduled_post_indicator.scss'),
};
type FileKey = keyof typeof FILES;
const KEYS = Object.keys(FILES) as FileKey[];
const css = Object.fromEntries(KEYS.map((k) => [k, compileScss(FILES[k])])) as Record<FileKey, string>;
const tokensCss = compileScss(path.join(srcDir, 'sass', 'base', '_sp_tokens.scss'));
const menuCss = compileScss(path.join(srcDir, 'components', 'menu', 'menu.scss'));
const priorityPickerCss = compileScss(path.join(srcDir, 'components', 'post_priority', 'post_priority_picker.scss'));

function vendorFile(rel: string): string {
    const file = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', rel)).find((f) => fs.existsSync(f));
    if (!file) {
        throw new Error(`${rel} not found`);
    }
    return file;
}
const POPOVER_DIR = path.join('@mattermost', 'compass-ui', 'dist', 'components', 'popover-menu');
const compassCss = fs.readFileSync(vendorFile(path.join(POPOVER_DIR, 'PopoverMenu.css')), 'utf8');
const compassItemCss = fs.readFileSync(vendorFile(path.join('@mattermost', 'compass-ui', 'dist', 'components', 'menu-item', 'MenuItem.css')), 'utf8');
const compassItemClass = fs.readFileSync(vendorFile(path.join('@mattermost', 'compass-ui', 'dist', 'components', 'menu-item', 'MenuItem.module.scss.js')), 'utf8').
    match(/"menu-item":\s*"([\w-]+)"/)![1];
const compassClassMap: Record<string, string> = Object.fromEntries(
    [...fs.readFileSync(vendorFile(path.join(POPOVER_DIR, 'PopoverMenu.module.scss.js')), 'utf8').
        matchAll(/"([\w-]+)":\s*"([\w-]+)"/g)].map((m) => [m[1], m[2]]),
);

const SURFACE = '.menu_menuStyled__surface:not(#_):has(#dropdown_send_post_options)';
const ITEM = '#dropdown_send_post_options [role=menuitem]';
const ITEM_HOVER = '#dropdown_send_post_options [role=menuitem]:hover:not([aria-disabled=true]):not(:disabled)';
const PL = '.priorityLabelsContainer';
const CLOSE = '.UnifiedLabelsWrapper__close';

// sass may or may not keep the attribute quotes; compare selectors without them
const unq = (s: string) => s.replace(/["']/g, '');
function decls(source: string, selector: string): Decl[] {
    const out: Decl[] = [];
    postcss.parse(source).walkRules((rule) => {
        if (rule.selectors.some((s) => unq(s) === unq(selector))) {
            rule.walkDecls((d) => {
                if (d.parent === rule) {
                    out.push({prop: d.prop, value: d.value});
                }
            });
        }
    });
    return out;
}
function resolved(source: string, selector: string): Record<string, string> {
    return Object.fromEntries(decls(source, selector).map((d) => [d.prop, d.value]));
}

type TokenBlock = {selector: string; props: Map<string, string>};
const TOKEN_BLOCKS: TokenBlock[] = [];
postcss.parse(tokensCss).walkRules((r) => {
    const props = new Map<string, string>();
    r.walkDecls((d) => {
        props.set(d.prop, d.value);
    });
    TOKEN_BLOCKS.push({selector: r.selector, props});
});
const ROOT = TOKEN_BLOCKS.find((b) => b.selector === ':root')!;

// The light block shares its rule with :root (`:root, html[data-sp-theme=light]`).
const THEMES = TOKEN_BLOCKS.filter((b) => (/html\[data-sp-theme=/).test(b.selector));

// ---- 1. exact tokens per AC selector ------------------------------------------------------------

describe('3b.4.13 exact tokens per AC selector', () => {
    test.each([
        ['acknowledgement', `${PL} .priorityLabelsAcknowledgements`, 'var(--sp-online)'],
        ['error', `${PL} .priorityLabelsError`, 'var(--sp-dnd)'],
    ])('priority %s label: radius 4, 11/600, %s', (_n, sel, color) => {
        expect(resolved(css.priority, sel)).toMatchObject({
            'border-radius': 'var(--sp-radius-4)',
            color,
            'font-size': 'var(--sp-font-size-11)',
            'font-weight': 'var(--sp-font-weight-600)',
        });
    });

    test('priority icons: bell and error use --sp-dnd, check uses --sp-online', () => {
        expect(resolved(css.priority, `${PL} span.icon.icon-bell-ring-outline`).color).toBe('var(--sp-dnd)');
        expect(resolved(css.priority, `${PL} span.icon.icon-check-circle-outline`).color).toBe('var(--sp-online)');
        expect(resolved(css.priority, `${PL} span.icon.icon-check-circle-outline.hasError`).color).toBe('var(--sp-dnd)');
    });

    test('priority close: rgb(var(--sp-text-base-rgb))', () => {
        expect(resolved(css.priority, `${PL} .priorityLabelsClose`).color).toBe('rgb(var(--sp-text-base-rgb))');
    });

    test('no theme indicator var is left in priority_labels.scss', () => {
        expect(css.priority).not.toMatch(/--(online|dnd|away)-indicator/);
        expect(css.priority).not.toMatch(/var\(--center-channel-color\)/);
    });

    test('unified-labels close: radius 4, --sp-text-tertiary', () => {
        expect(resolved(css.unified, CLOSE)).toMatchObject({'border-radius': 'var(--sp-radius-4)', color: 'var(--sp-text-tertiary)'});
    });

    test('unified-labels close hover: --sp-ghost-hover / --sp-text-secondary', () => {
        expect(resolved(css.unified, `${CLOSE}:hover`)).toEqual({background: 'var(--sp-ghost-hover)', color: 'var(--sp-text-secondary)'});
    });

    test('unified-labels close active: 16% of the text base', () => {
        expect(resolved(css.unified, `${CLOSE}:active`)).toEqual({background: 'rgba(var(--sp-text-base-rgb), 0.16)'});
    });

    test.each([
        ['postBox', '.postBoxIndicator'],
        ['scheduled', '.ScheduledPostIndicator'],
    ] as Array<[FileKey, string]>)('%s indicator %s: 12 --sp-text-secondary', (k, sel) => {
        expect(resolved(css[k], sel)).toMatchObject({color: 'var(--sp-text-secondary)', 'font-size': 'var(--sp-font-size-12)'});
    });

    test('send-options surface: popup, 1px divider, radius 8, popup shadow, padding 4 (exactly these)', () => {
        expect(resolved(css.send, SURFACE)).toEqual({
            padding: 'var(--sp-space-4)',
            border: '1px solid var(--sp-divider)',
            'border-radius': 'var(--sp-radius-8)',
            background: 'var(--sp-popup)',
            'box-shadow': 'var(--sp-shadow-popup)',
        });
    });

    test('send-options rows: min-height 32, radius 4, transparent', () => {
        expect(resolved(css.send, ITEM)).toEqual({
            'min-height': 'var(--sp-control-height-32)',
            'border-radius': 'var(--sp-radius-4)',
            'background-color': 'transparent',
        });
    });

    test('the row selectors assume no tag (compass renders div + button, not ul + li)', () => {
        expect(css.send).not.toMatch(/\bul#dropdown_send_post_options|\bli\[/);
    });

    test('the dead li rules (aria-disabled opacity, .label-elements 600, li.core-menu-options) are gone', () => {
        expect(css.send).not.toMatch(/label-elements|core-menu-options|opacity:\s*1/);
    });

    test('unified close transition uses the motion tokens for every property', () => {
        expect(resolved(css.unified, CLOSE).transition).toBe(
            'opacity var(--sp-duration) var(--sp-ease), background-color var(--sp-duration) var(--sp-ease), color var(--sp-duration) var(--sp-ease)',
        );
    });

    test('send-options item hover (not disabled): --sp-popup-hover', () => {
        expect(resolved(css.send, ITEM_HOVER)).toEqual({background: 'var(--sp-popup-hover)'});
    });

    test('every AC token is defined in _sp_tokens.scss', () => {
        const defined = new Set(TOKEN_BLOCKS.flatMap((b) => [...b.props.keys()]));
        const used = [
            '--sp-radius-4', '--sp-radius-8', '--sp-online', '--sp-dnd', '--sp-font-size-11', '--sp-font-size-12', '--sp-font-weight-600',
            '--sp-text-tertiary', '--sp-text-secondary', '--sp-ghost-hover', '--sp-text-base-rgb', '--sp-popup', '--sp-divider',
            '--sp-shadow-popup', '--sp-space-4', '--sp-control-height-32', '--sp-popup-hover',
        ];
        expect(used.filter((t) => !defined.has(t))).toEqual([]);
    });
});

describe('3b.4.13 alias tokens and --sp-text-base-rgb', () => {
    test('--sp-online / --sp-dnd alias the theme indicators, so the rendered colour is unchanged', () => {
        expect(ROOT.props.get('--sp-online')).toBe('var(--online-indicator)');
        expect(ROOT.props.get('--sp-dnd')).toBe('var(--dnd-indicator)');
    });

    test('no theme block re-points --sp-online or --sp-dnd', () => {
        expect(THEMES.length).toBe(4);
        expect(THEMES.filter((b) => b.props.has('--sp-online') || b.props.has('--sp-dnd')).map((b) => b.selector)).toEqual([]);
    });

    test('--sp-text-base-rgb is set on :root from the theme text colour', () => {
        expect(ROOT.props.get('--sp-text-base-rgb')).toBe('var(--center-channel-color-rgb)');
    });

    // The theme blocks are html[data-sp-theme=...], the same element as :root, and none override the slot, so the
    // :root value holds under every theme.
    test('every theme block resolves --sp-text-base-rgb (inherited from :root, none override it)', () => {
        for (const b of THEMES) {
            expect(b.selector).toMatch(/(^|\s)html\[data-sp-theme=/);
            expect(b.props.get('--sp-text-base-rgb') ?? ROOT.props.get('--sp-text-base-rgb')).toBe('var(--center-channel-color-rgb)');
        }
    });

    test('--sp-text-base-rgb is an rgb triplet slot (used inside rgb()/rgba()), never a colour', () => {
        const uses = [...css.priority.matchAll(/[\w-]*\(var\(--sp-text-base-rgb\)/g), ...css.unified.matchAll(/[\w-]*\(var\(--sp-text-base-rgb\)/g)].map((m) => m[0]);
        expect(uses.length).toBeGreaterThan(0);
        expect(uses.every((u) => (/^rgba?\(/).test(u))).toBe(true);
    });
});

// ---- 2. specificity of the :has surface rule ----------------------------------------------------

type Spec = [number, number, number];
const cmpSpec = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

function identEnd(s: string, i: number): number {
    let j = i;
    while (j < s.length && (/[\w-]/).test(s[j])) {
        j++;
    }
    return j;
}

function closeParen(s: string, open: number): number {
    let depth = 0;
    for (let j = open; j < s.length; j++) {
        if (s[j] === '(') {
            depth++;
        } else if (s[j] === ')') {
            depth--;
            if (depth === 0) {
                return j;
            }
        }
    }
    return s.length - 1;
}

function splitTop(s: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let start = 0;
    for (let j = 0; j < s.length; j++) {
        if (s[j] === '(') {
            depth++;
        } else if (s[j] === ')') {
            depth--;
        } else if (s[j] === ',' && depth === 0) {
            out.push(s.slice(start, j));
            start = j + 1;
        }
    }
    out.push(s.slice(start));
    return out.map((x) => x.trim().replace(/^>\s*/, ''));
}

// Selectors Level 4: :not/:is/:has take their most specific argument, :where counts zero.
function specificity(sel: string): Spec {
    const sp: Spec = [0, 0, 0];
    let i = 0;
    while (i < sel.length) {
        const ch = sel[i];
        if (ch === '#') {
            sp[0]++;
            i = identEnd(sel, i + 1);
        } else if (ch === '.') {
            sp[1]++;
            i = identEnd(sel, i + 1);
        } else if (ch === '[') {
            sp[1]++;
            i = sel.indexOf(']', i) + 1;
        } else if (ch === ':') {
            const pseudoEl = sel[i + 1] === ':';
            const end = identEnd(sel, i + (pseudoEl ? 2 : 1));
            const name = sel.slice(i + (pseudoEl ? 2 : 1), end);
            const close = sel[end] === '(' ? closeParen(sel, end) : -1;
            if (pseudoEl) {
                sp[2]++;
            } else if (close > 0 && ['not', 'is', 'has'].includes(name)) {
                const best = splitTop(sel.slice(end + 1, close)).map(specificity).sort(cmpSpec).pop()!;
                sp[0] += best[0];
                sp[1] += best[1];
                sp[2] += best[2];
            } else if (name !== 'where') {
                sp[1]++;
            }
            i = close > 0 ? close + 1 : end;
        } else if ((/[a-zA-Z]/).test(ch) && (i === 0 || (/[\s>+~(,]/).test(sel[i - 1]))) {
            sp[2]++;
            i = identEnd(sel, i);
        } else {
            i++;
        }
    }
    return sp;
}

const SURFACE_PROPS = /^(padding|padding-.+|border|border-(color|width|style|radius)|background|background-color|box-shadow)$/;

function surfaceRules(source: string): Array<{sel: string; spec: Spec}> {
    const out: Array<{sel: string; spec: Spec}> = [];
    postcss.parse(source).walkRules((rule) => {
        if (!rule.nodes.some((n) => n.type === 'decl' && SURFACE_PROPS.test(n.prop))) {
            return;
        }
        for (const sel of rule.selectors) {
            out.push({sel, spec: specificity(sel)});
        }
    });
    return out;
}

describe('3b.4.13 the :not(#_):has() surface rule outranks compass', () => {
    test('the specificity helper follows Selectors Level 4', () => {
        expect(specificity('.a:not(#_)')).toEqual([1, 1, 0]);
        expect(specificity('.a:has(> .b)')).toEqual([0, 2, 0]);
        expect(specificity('.a:where(#b)')).toEqual([0, 1, 0]);
        expect(specificity('#x [role=menuitem]:hover:not([aria-disabled=true]):not(:disabled)')).toEqual([1, 4, 0]);
        expect(specificity('.a:nth-of-type(9n)')).toEqual([0, 2, 0]);
    });

    test('the surface selector is (2,1,0): one class, #_ from :not, #dropdown_send_post_options from :has', () => {
        expect(specificity(SURFACE)).toEqual([2, 1, 0]);
    });

    test('compass PopoverMenu.css surface rules are all at most (0,2,0), so every one loses', () => {
        const rules = surfaceRules(compassCss);
        expect(rules.length).toBeGreaterThan(0);
        const max = rules.map((r) => r.spec).sort(cmpSpec).pop()!;
        expect(max).toEqual([0, 2, 0]);
        expect(rules.filter((r) => cmpSpec(r.spec, specificity(SURFACE)) >= 0)).toEqual([]);
    });

    test('app rules on the same surface (menu.scss, post_priority_picker.scss :has) also lose', () => {
        const rules = [...surfaceRules(menuCss), ...surfaceRules(priorityPickerCss)].filter((r) => r.sel.includes('menu_menuStyled__surface'));
        expect(rules.map((r) => r.sel)).toContain('.menu_menuStyled__surface:has(.post-priority-picker-header)');
        expect(rules.filter((r) => cmpSpec(r.spec, specificity(SURFACE)) >= 0)).toEqual([]);
    });

    test('without :not(#_) the rule would only tie the :has(#id) part and still win; the hack adds one id of margin', () => {
        expect(specificity('.menu_menuStyled__surface:has(#dropdown_send_post_options)')).toEqual([1, 1, 0]);
    });

    test('rows are (1,1,0) and hover (1,4,0)', () => {
        expect(specificity(ITEM)).toEqual([1, 1, 0]);
        expect(specificity(ITEM_HOVER)).toEqual([1, 4, 0]);
    });

    test('rows outrank every compass MenuItem.css rule on the row (rest, hover, focus-visible, active, --active)', () => {
        const onRow: Array<{sel: string; spec: Spec}> = [];
        postcss.parse(compassItemCss).walkRules((rule) => {
            for (const sel of rule.selectors) {
                if ((/^\._menu-item[\w-]*(:[\w-]+(\([^)]*\))?)*$/).test(sel) && rule.nodes.some((n) => n.type === 'decl' && (/^(background|background-color|min-height|border-radius)$/).test(n.prop))) {
                    onRow.push({sel, spec: specificity(sel)});
                }
            }
        });
        expect(onRow.map((r) => r.sel)).toContain(`.${compassItemClass}:hover:not(:disabled)`);
        expect(onRow.filter((r) => cmpSpec(r.spec, specificity(ITEM)) >= 0)).toEqual([]);
    });
});

// ---- 3. cascade -------------------------------------------------------------------------------

function inAtRule(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if ((p as AtRule).type === 'atrule') {
            return true;
        }
    }
    return false;
}

type CssRule = {selectors: string[]; decls: Decl[]; order: number};
function collect(sources: string[]): CssRule[] {
    const out: CssRule[] = [];
    for (const source of sources) {
        postcss.parse(source).walkRules((rule) => {
            if (inAtRule(rule)) {
                return;
            }
            const ds: Decl[] = [];
            rule.walkDecls((d) => {
                if (d.parent === rule) {
                    ds.push({prop: d.prop, value: d.value});
                }
            });
            out.push({selectors: rule.selectors, decls: ds, order: out.length});
        });
    }
    return out;
}

// compass loads first (vendor chunk), the app stylesheets after it
const STATIC_RULES = collect([compassCss, compassItemCss, menuCss, priorityPickerCss, ...KEYS.map((k) => css[k])]);

const toState = (sel: string) => sel.
    replace(/:hover(?![\w-])/g, '.is-hover').
    replace(/:active(?![\w-])/g, '.is-active').
    replace(/:focus-within(?![\w-])/g, '.is-focus-within').
    replace(/:focus-visible(?![\w-])/g, '.is-focus-visible');

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

// `prop` may list a shorthand with its longhand (background / background-color): the most specific of them wins.
function own(el: Element, prop: string | string[], rules: CssRule[] = STATIC_RULES): string | undefined {
    const props = Array.isArray(prop) ? prop : [prop];
    let best: {spec: Spec; order: number; value: string} | undefined;
    for (const r of rules) {
        const matching = r.selectors.filter((s) => safeMatches(el, toState(s)));
        if (!matching.length) {
            continue;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop()!;
        for (const d of r.decls) {
            if (props.includes(d.prop) && (!best || cmpSpec(spec, best.spec) > 0 || (cmpSpec(spec, best.spec) === 0 && r.order >= best.order))) {
                best = {spec, order: r.order, value: d.value};
            }
        }
    }
    return best?.value;
}

function computed(el: Element, prop: string): string | undefined {
    for (let e: Element | null = el; e; e = e.parentElement) {
        const v = own(e, prop);
        if (v !== undefined && v !== 'inherit') {
            return v;
        }
    }
    return undefined;
}

function background(el: Element, rules: CssRule[] = STATIC_RULES): string | undefined {
    return own(el, ['background-color', 'background'], rules);
}

function q(root: ParentNode, sel: string): Element {
    const el = root.querySelector(sel);
    if (!el) {
        throw new Error(`no element for ${sel}`);
    }
    return el;
}

function hasSupported(): boolean {
    try {
        document.createElement('div').matches(':has(*)');
        return true;
    } catch {
        return false;
    }
}

type Row = {disabled?: boolean; ariaDisabled?: string};

// The compass DOM as menu.tsx (compass: true) writes it: the PopoverMenu surface (hashed module classes plus
// menu_menuStyled__surface), MuiMenuList as div#<id>[role=menu], and CompassMenuItem button[role=menuitem] rows.
// A disabled row carries both `disabled` and aria-disabled="true" (menu_item.tsx renderCompassMenuItem).
function surfaceFixture(listId: string, rows: Row[]): HTMLElement {
    const surface = document.createElement('div');
    surface.className = `${compassClassMap['popover-menu']} ${compassClassMap['popover-menu--parent']} menu_menuStyled__surface`;
    const list = document.createElement('div');
    list.id = listId;
    list.className = 'MuiList-root menu_menuStyled__list--compass';
    list.setAttribute('role', 'menu');
    for (const r of rows) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = compassItemClass;
        btn.setAttribute('role', 'menuitem');
        btn.disabled = Boolean(r.disabled);
        if (r.ariaDisabled !== undefined) {
            btn.setAttribute('aria-disabled', r.ariaDisabled);
        }
        list.appendChild(btn);
    }
    surface.appendChild(list);
    document.body.appendChild(surface);
    return surface;
}

describe('3b.4.13 send-options surface and compass rows (cascade, compass DOM fixture)', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    const row = (r: Row = {}, id = 'dropdown_send_post_options') => q(surfaceFixture(id, [r]), '[role=menuitem]');

    test('jsdom supports :has, so the surface rule is runtime-tested', () => {
        expect(hasSupported()).toBe(true);
    });

    test('the compass class maps have the surface and row classes the fixture uses', () => {
        expect(compassClassMap['popover-menu']).toMatch(/^_popover-menu_/);
        expect(compassClassMap['popover-menu--parent']).toBeTruthy();
        expect(compassItemClass).toMatch(/^_menu-item_/);
    });

    test('send-options surface: the AC tokens win over compass and menu.scss', () => {
        const s = surfaceFixture('dropdown_send_post_options', [{}]);
        expect(s.matches(SURFACE)).toBe(true);
        expect(background(s)).toBe('var(--sp-popup)');
        expect(own(s, 'border')).toBe('1px solid var(--sp-divider)');
        expect(own(s, 'border-radius')).toBe('var(--sp-radius-8)');
        expect(own(s, 'box-shadow')).toBe('var(--sp-shadow-popup)');
        expect(own(s, 'padding')).toBe('var(--sp-space-4)');
        expect(own(s, 'max-height')).toBe('80vh');
    });

    test.each(['dropdown_other_menu', 'dropdown_send_post_options_extra', 'xdropdown_send_post_options'])('another compass menu (#%s) keeps the compass surface', (id) => {
        const s = surfaceFixture(id, [{}]);
        expect(s.matches(SURFACE)).toBe(false);
        expect(background(s)).toBe('var(--center-channel-bg)');
        expect(own(s, 'border-radius')).toBe('var(--radius-m)');
        expect(own(s, 'box-shadow')).toBe('var(--elevation-4)');
    });

    test('the id must be inside the surface: a sibling #dropdown_send_post_options does not paint it', () => {
        const s = surfaceFixture('dropdown_other_menu', [{}]);
        const sibling = document.createElement('div');
        sibling.id = 'dropdown_send_post_options';
        document.body.appendChild(sibling);
        expect(s.matches(SURFACE)).toBe(false);
    });

    test('an element that only has the id (no surface class) is not painted', () => {
        const div = document.createElement('div');
        div.innerHTML = '<div id="dropdown_send_post_options"></div>';
        document.body.appendChild(div);
        expect(div.matches(SURFACE)).toBe(false);
        expect(background(div)).toBeUndefined();
    });

    test('row at rest: min-height 32, radius 4, transparent (beats the compass --center-channel-bg row fill)', () => {
        const el = row();
        expect(own(el, 'min-height')).toBe('var(--sp-control-height-32)');
        expect(own(el, 'border-radius')).toBe('var(--sp-radius-4)');
        expect(background(el)).toBe('transparent');
    });

    test('enabled row hover: --sp-popup-hover (beats the compass hover)', () => {
        const el = row();
        el.classList.add('is-hover');
        expect(background(el)).toBe('var(--sp-popup-hover)');
    });

    test('aria-disabled="false" row hover still gets --sp-popup-hover', () => {
        const el = row({ariaDisabled: 'false'});
        el.classList.add('is-hover');
        expect(background(el)).toBe('var(--sp-popup-hover)');
    });

    test.each([
        ['disabled + aria-disabled="true" (what compass writes)', {disabled: true, ariaDisabled: 'true'}],
        ['aria-disabled="true" only', {ariaDisabled: 'true'}],
        ['disabled only', {disabled: true}],
    ] as Array<[string, Row]>)('disabled row hover, %s: no hover fill, stays transparent, still 32 / radius 4', (_n, r) => {
        const el = row(r);
        el.classList.add('is-hover');
        expect(background(el)).toBe('transparent');
        expect(own(el, 'min-height')).toBe('var(--sp-control-height-32)');
        expect(own(el, 'border-radius')).toBe('var(--sp-radius-4)');
    });

    // Our transparent rest fill (1,1,0) also outranks the compass pressed and keyboard-focus fills (0,2,0)-(0,3,0).
    // Pinned as current behaviour (see report): the focus ring (box-shadow) survives, the pressed tint does not.
    test('keyboard focus keeps the compass focus ring; the focus fill is transparent', () => {
        const el = row();
        el.classList.add('is-focus-visible');
        expect(own(el, 'box-shadow')).toBe('inset 0 0 0 2px var(--sidebar-text-active-border)');
        expect(background(el)).toBe('transparent');
    });

    test('pressed (:active) row: transparent, the compass pressed tint is overridden', () => {
        const el = row();
        el.classList.add('is-active');
        expect(background(el)).toBe('transparent');
    });

    test('rows of another compass menu keep the compass styles and get none of ours', () => {
        const el = row({}, 'dropdown_other_menu');
        expect(own(el, 'min-height')).toBeUndefined();
        expect(background(el)).toBe('var(--center-channel-bg)');
        el.classList.add('is-hover');
        expect(background(el)).toBe('rgba(var(--center-channel-color-rgb),.08)');
    });

    test('the separator (div[role=separator]) in the list gets no row rules', () => {
        const s = surfaceFixture('dropdown_send_post_options', []);
        const sep = document.createElement('div');
        sep.setAttribute('role', 'separator');
        s.querySelector('[role=menu]')!.appendChild(sep);
        sep.classList.add('is-hover');
        expect(own(sep, 'min-height')).toBeUndefined();
        expect(background(sep)).toBeUndefined();
    });
});

describe('3b.4.13 real SendPostOptions menu (desktop)', () => {
    const userTimezone = 'America/New_York';
    const state: DeepPartial<GlobalState> = {
        entities: {
            general: {config: {ScheduledPosts: 'true'}, license: {IsLicensed: 'true'}},
            users: {
                currentUserId: 'currentUserId',
                profiles: {currentUserId: {id: 'currentUserId', timezone: {useAutomaticTimezone: 'false', automaticTimezone: '', manualTimezone: userTimezone}}},
            },
            channels: {channels: {channelId: {id: 'channelId', type: 'O'}}},
            preferences: {myPreferences: {}},
        },
        views: {browser: {windowSize: WindowSizes.DESKTOP_VIEW}},
    };

    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(DateTime.fromISO('2024-11-06T10:00:00', {zone: userTimezone}).toJSDate());
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    function openMenu() {
        renderWithContext(React.createElement(SendPostOptions, {channelId: 'channelId', onSelect: jest.fn()}), state);
        fireEvent.click(screen.getByRole('button', {name: 'Schedule message'}));
        return screen.getByRole('menu');
    }

    // Emotion (MUI) injects its rules into <style> tags; rank them together with the static sheets and the compass
    // MenuItem.css that styles the rendered rows.
    function liveRules(): CssRule[] {
        const injected = [...document.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n');
        return collect([compassCss, compassItemCss, injected, menuCss, priorityPickerCss, ...KEYS.map((k) => css[k])]);
    }

    test('the surface around #dropdown_send_post_options matches the rule and is painted with the AC tokens', () => {
        const menu = openMenu();
        expect(menu.id).toBe('dropdown_send_post_options');
        const surface = menu.closest('.menu_menuStyled__surface');
        expect(surface).not.toBeNull();
        expect(surface!.matches(SURFACE)).toBe(true);
        const rules = liveRules();
        expect(background(surface!, rules)).toBe('var(--sp-popup)');
        expect(own(surface!, 'border', rules)).toBe('1px solid var(--sp-divider)');
        expect(own(surface!, 'border-radius', rules)).toBe('var(--sp-radius-8)');
        expect(own(surface!, 'box-shadow', rules)).toBe('var(--sp-shadow-popup)');
        expect(own(surface!, 'padding', rules)).toBe('var(--sp-space-4)');
    });

    // compass: true renders MuiMenuList with component='div' and CompassMenuItem buttons (see report).
    test('compass renders the list as a div of button[role=menuitem] rows', () => {
        const menu = openMenu();
        expect(menu.tagName).toBe('DIV');
        const items = [...menu.querySelectorAll('[role="menuitem"]')];
        expect(items.length).toBeGreaterThan(0);
        expect(items.every((el) => el.tagName === 'BUTTON')).toBe(true);
    });

    test('AC: every rendered menu row gets min-height 32 and radius 4', () => {
        const menu = openMenu();
        const rules = liveRules();
        const rows = [...menu.querySelectorAll('[role="menuitem"]')].map((el) => ({
            row: el.textContent,
            minHeight: own(el, 'min-height', rules),
            radius: own(el, 'border-radius', rules),
        }));
        expect(rows.length).toBeGreaterThan(0);
        expect(rows.filter((r) => r.minHeight !== 'var(--sp-control-height-32)' || r.radius !== 'var(--sp-radius-4)')).toEqual([]);
    });

    test('AC: hovering an enabled rendered row paints --sp-popup-hover (beats the compass row hover)', () => {
        const menu = openMenu();
        const row = [...menu.querySelectorAll('[role="menuitem"]')].find((el) => el.getAttribute('aria-disabled') !== 'true')!;
        row.classList.add('is-hover');
        expect(background(row, liveRules())).toBe('var(--sp-popup-hover)');
    });
});

describe('3b.4.13 priority and unified labels (cascade on the real components)', () => {
    test('acknowledgement label: radius 4, 11/600, --sp-online; its icon --sp-online', () => {
        const {container} = renderWithContext(React.createElement(PriorityLabels, {canRemove: false, hasError: false, requestedAck: true}));
        const ack = q(container, '.priorityLabelsAcknowledgements');
        expect(own(ack, 'border-radius')).toBe('var(--sp-radius-4)');
        expect(computed(ack, 'color')).toBe('var(--sp-online)');
        expect(own(ack, 'font-size')).toBe('var(--sp-font-size-11)');
        expect(own(ack, 'font-weight')).toBe('var(--sp-font-weight-600)');
        expect(own(q(ack, 'span.icon-check-circle-outline'), 'color')).toBe('var(--sp-online)');
    });

    test('error label: radius 4, 11/600, --sp-dnd', () => {
        const {container} = renderWithContext(React.createElement(PriorityLabels, {canRemove: false, hasError: true, requestedAck: true}));
        const err = q(container, '.priorityLabelsError');
        expect(own(err, 'border-radius')).toBe('var(--sp-radius-4)');
        expect(computed(err, 'color')).toBe('var(--sp-dnd)');
        expect(own(err, 'font-size')).toBe('var(--sp-font-size-11)');
        expect(own(err, 'font-weight')).toBe('var(--sp-font-weight-600)');
    });

    // hasError lands on the label div, not on the icon span, so `span.icon.icon-check-circle-outline.hasError`
    // never matches and the icon stays --sp-online. Accepted as pre-existing (3b.4.13 review): pinned as current
    // behaviour so a fix is a conscious change; flip this to --sp-dnd when the selector is fixed.
    test('with hasError the ack icon is still --sp-online (the .hasError icon rule never matches)', () => {
        const {container} = renderWithContext(React.createElement(PriorityLabels, {canRemove: false, hasError: true, requestedAck: true}));
        const ack = q(container, '.priorityLabelsAcknowledgements');
        expect(ack.classList.contains('hasError')).toBe(true);
        const icon = q(ack, 'span.icon-check-circle-outline');
        expect(icon.classList.contains('hasError')).toBe(false);
        expect(own(icon, 'color')).toBe('var(--sp-online)');
    });

    test('persistent-notification bell: --sp-dnd', () => {
        const {container} = renderWithContext(React.createElement(PriorityLabels, {canRemove: false, hasError: false, persistentNotifications: true}));
        expect(own(q(container, 'span.icon-bell-ring-outline'), 'color')).toBe('var(--sp-dnd)');
    });

    test('priority close button: rgb(var(--sp-text-base-rgb))', () => {
        const {container} = renderWithContext(React.createElement(PriorityLabels, {canRemove: true, hasError: false, requestedAck: true, onRemove: jest.fn()}));
        expect(own(q(container, '.priorityLabelsClose'), 'color')).toBe('rgb(var(--sp-text-base-rgb))');
    });

    test('unified close: rest radius 4 / tertiary; hover ghost-hover / secondary; active 16% text base', () => {
        const {container} = renderWithContext(React.createElement(UnifiedLabelsWrapper, {
            priorityLabels: React.createElement('span', null, 'label'),
            onRemoveAll: jest.fn(),
            canRemove: true,
        }));
        const btn = q(container, CLOSE);
        expect(own(btn, 'border-radius')).toBe('var(--sp-radius-4)');
        expect(own(btn, 'color')).toBe('var(--sp-text-tertiary)');
        expect(background(btn)).toBe('transparent');
        btn.classList.add('is-hover');
        expect(background(btn)).toBe('var(--sp-ghost-hover)');
        expect(own(btn, 'color')).toBe('var(--sp-text-secondary)');
        btn.classList.add('is-active');
        expect(background(btn)).toBe('rgba(var(--sp-text-base-rgb), 0.16)');
    });

    test('unified close: canRemove=false renders no close button', () => {
        const {container} = renderWithContext(React.createElement(UnifiedLabelsWrapper, {
            priorityLabels: React.createElement('span', null, 'label'),
            onRemoveAll: jest.fn(),
            canRemove: false,
        }));
        expect(container.querySelector(CLOSE)).toBeNull();
    });

    test.each(['postBoxIndicator', 'ScheduledPostIndicator'])('.%s children inherit 12 --sp-text-secondary', (cls) => {
        const div = document.createElement('div');
        div.className = cls;
        div.innerHTML = '<span>text</span>';
        document.body.appendChild(div);
        const span = q(div, 'span');
        expect(computed(span, 'color')).toBe('var(--sp-text-secondary)');
        expect(computed(span, 'font-size')).toBe('var(--sp-font-size-12)');
        div.remove();
    });
});

// ---- 4. token rule (ADR-053) on the declarations the diff adds -----------------------------------

type Added = {file: FileKey; line: number; decl: Decl};
const ADDED: Added[] = KEYS.flatMap((file) => fs.readFileSync(FILES[file], 'utf8').split(/\r?\n/).flatMap((text, i) => {
    const m = text.match(/^\s*([\w-]+)\s*:\s*(.+?)\s*;\s*\/\/\s*ADR-053/);
    return m ? [{file, line: i + 1, decl: {prop: m[1], value: m[2]}}] : [];
}));

describe('3b.4.13 token rule (ADR-053) on the declarations the diff adds', () => {
    test('the markers cover every changed declaration (9 + 12 + 6 + 2 + 2)', () => {
        const count = Object.fromEntries(KEYS.map((k) => [k, ADDED.filter((a) => a.file === k).length]));
        expect(count).toEqual({send: 9, priority: 12, unified: 6, postBox: 2, scheduled: 2});
    });

    test.each(ADDED.map((a) => [a.file, a.line, a.decl] as const))('%s:%i %p is in the compiled output', (file, _line, decl) => {
        const all: Decl[] = [];
        postcss.parse(css[file]).walkDecls((d) => {
            all.push({prop: d.prop, value: d.value});
        });
        expect(all).toContainEqual(decl);
    });

    test('no added declaration breaks the token rule', () => {
        expect(tokenViolations(ADDED.map((a) => a.decl))).toEqual([]);
    });

    test('no added declaration carries a px literal', () => {
        expect(ADDED.filter((a) => (/\b\d+(\.\d+)?px\b/).test(a.decl.value) && !(/^1px solid var\(--sp-/).test(a.decl.value)).
            map((a) => `${a.file}:${a.line} ${a.decl.prop}: ${a.decl.value}`)).toEqual([]);
    });

    test('the token check is live: the replaced old values would have failed it', () => {
        const old: Decl[] = [
            {prop: 'color', value: 'var(--online-indicator)'},
            {prop: 'color', value: 'var(--dnd-indicator)'},
            {prop: 'color', value: 'rgb(var(--center-channel-color))'},
            {prop: 'color', value: 'rgba(var(--center-channel-color-rgb), 0.56)'},
            {prop: 'background', value: 'rgba(var(--center-channel-color-rgb), 0.16)'},
        ];
        expect(old.filter((d) => tokenViolations([d]).length === 0)).toEqual([]);
    });

    test('no banned var is left anywhere in the five compiled files', () => {
        const all: Decl[] = [];
        for (const k of KEYS) {
            postcss.parse(css[k]).walkDecls((d) => {
                all.push({prop: d.prop, value: d.value});
            });
        }
        expect(tokenViolations(all)).toEqual([]);
    });

    test('declsFor sees the surface rule (the helper matches the :has selector verbatim)', () => {
        expect(declsFor(css.send, SURFACE)).toHaveLength(5);
    });
});
