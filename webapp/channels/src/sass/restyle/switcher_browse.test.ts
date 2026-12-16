// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';
import React from 'react';

import type {Channel} from '@mattermost/types/channels';

import {Preferences} from 'mattermost-redux/constants';

import BrowseChannels from 'components/browse_channels/browse_channels';
import type {Props as BrowseProps} from 'components/browse_channels/browse_channels';
import QuickSwitchModal from 'components/quick_switch_modal/quick_switch_modal';

import {act, renderWithContext} from 'tests/react_testing_utils';
import {TestHelper} from 'utils/test_helper';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';

// 3b.4.35: channel switcher and browse channels (docs/plans/phase-3b-restyle.md §1, ADR-053). Section 1 reads the
// two compiled files. Section 3 reads the `// ADR-053` lines from source (no git at test time). Section 4 compiles
// the whole app stylesheet (styles.scss without its two `~` vendor imports) with Bootstrap 3 in front and the
// component sheets (generic_modal.scss, browse_channels.scss) after it, renders the real QuickSwitchModal and
// BrowseChannels, matches every rule with element.matches (:hover, :focus and :focus-within become classes of the
// same specificity) and ranks by !important, specificity and load order. Section 5 reports secondary/tertiary
// contrast (under review, not asserted) and asserts caption text at 4.5:1.

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');

const FILES = {
    switcher: path.join(sassDir, 'components', '_channel-switcher.scss'),
    browse: path.join(srcDir, 'components', 'browse_channels', 'browse_channels.scss'),
};
type FileKey = keyof typeof FILES;
const KEYS = Object.keys(FILES) as FileKey[];
const REL: Record<FileKey, string> = {
    switcher: 'webapp/channels/src/sass/components/_channel-switcher.scss',
    browse: 'webapp/channels/src/components/browse_channels/browse_channels.scss',
};

const css = Object.fromEntries(KEYS.map((k) => [k, compileScss(FILES[k])])) as Record<FileKey, string>;
const tokensCss = compileScss(path.join(sassDir, 'base', '_sp_tokens.scss'));
const GENERIC_MODAL_FILE = path.join(webappRoot, 'platform', 'components', 'src', 'generic_modal', 'generic_modal.scss');
const genericCss = compileScss(GENERIC_MODAL_FILE);

function resolved(source: string, selector: string): Record<string, string> {
    return Object.fromEntries(declsFor(source, selector).map((d) => [d.prop, d.value]));
}

const rootTokens = resolved(tokensCss, ':root');
const report: string[] = [];
const literals: string[] = [];

afterAll(() => {
    console.log(`3b.4.35 findings:\n${report.join('\n')}\n3b.4.35 px literals on ADR-053 lines:\n${literals.join('\n')}`);
});

const SW_DIALOG = '.modal .channel-switcher .modal-content';
const SW_BOX = '.modal .channel-switcher__suggestion-box';

// `:not(#_)` adds one id of specificity so the switcher beats generic_modal.scss (fix round 1).
const SW_INPUT = `${SW_BOX} .form-control:not(#_)`;
const SW_INPUT_FOCUS = `${SW_BOX} .form-control:not(#_):focus`;
const SW_LIST = `${SW_BOX} .suggestion-list`;
const SW_SELECTED = `${SW_BOX} .suggestion--selected`;
const SW_DESC = `${SW_BOX} .suggestion-list__desc`;
const SW_TEAM = `${SW_BOX} .suggestion-list__team-name`;
const SW_HINT = '.channel-switcher__hint';

const BC = '#browseChannelsModal';
const BC_DIALOG = `${BC} .modal-content`;
const BC_SEARCH = `${BC} .filter-row #searchChannelsTextbox`;
const BC_SEARCH_FOCUS = `${BC} .filter-row #searchChannelsTextbox:focus`;
const BC_ICON = `${BC} .filter-row #searchIcon`;
const BC_CLEAR = `${BC} .filter-row .input-clear`;
const BC_ROW = `${BC} .modal-body .more-modal__row`;
const BC_ROW_LAST = `${BC} .modal-body .more-modal__row:last-child`;
const BC_NAME = `${BC_ROW} .more-modal__details .more-modal__name span`;
const BC_DESC = `${BC_ROW} .more-modal__details #channelPurposeContainer .more-modal__description`;
const BC_BADGE = `${BC_ROW} .more-modal__details #channelPurposeContainer #membershipIndicatorContainer`;

const CHROME = {
    border: '1px solid var(--sp-divider)',
    'border-radius': 'var(--sp-radius-8)',
    background: 'var(--sp-popup)',
    'box-shadow': 'var(--sp-shadow-modal)',
};

// ---- 1. exact tokens per AC line -------------------------------------------------------------------

describe('3b.4.35 channel switcher: exact tokens', () => {
    test('dialog: --sp-popup, radius 8, --sp-shadow-modal, 1px --sp-divider', () => {
        expect(resolved(css.switcher, SW_DIALOG)).toEqual(CHROME);
    });

    test('input: 40 high, 1px --sp-border, radius 4, transparent, 14px', () => {
        expect(resolved(css.switcher, SW_INPUT)).toMatchObject({
            height: 'var(--sp-control-height-40)',
            border: '1px solid var(--sp-border)',
            'border-radius': 'var(--sp-radius-4)',
            background: 'transparent',
            'font-size': 'var(--sp-font-size-14)',
        });
    });

    test('input focus: 1px --sp-focus and no box-shadow (nothing else)', () => {
        expect(resolved(css.switcher, SW_INPUT_FOCUS)).toEqual({
            border: '1px solid var(--sp-focus)',
            'box-shadow': 'none',
        });
    });

    test('padding is identical at rest and focus (the border stays 1px, so nothing shifts)', () => {
        expect(resolved(css.switcher, SW_INPUT).padding).toBe('0 34px');
        expect(resolved(css.switcher, SW_INPUT_FOCUS).padding).toBeUndefined();
        expect(declsFor(css.switcher, SW_INPUT_FOCUS).filter((d) => d.prop.startsWith('padding'))).toEqual([]);
    });

    test('the old unscoped selectors are gone (no rule left that generic_modal.scss would beat)', () => {
        expect(declsFor(css.switcher, `${SW_BOX} .form-control`)).toEqual([]);
        expect(declsFor(css.switcher, `${SW_BOX} .form-control:focus`)).toEqual([]);
    });

    test('suggestion list top border is the divider', () => {
        expect(resolved(css.switcher, SW_LIST)['border-top']).toBe('1px solid var(--sp-divider)');
    });

    test('keyboard-selected row: --sp-nav-selected fill and status ring', () => {
        expect(resolved(css.switcher, SW_SELECTED)).toEqual({
            '--status-badge-bg': 'var(--sp-nav-selected)',
            'background-color': 'var(--sp-nav-selected)',
        });
    });

    test.each([SW_DESC, SW_TEAM])('%s: 12, tertiary', (sel) => {
        expect(resolved(css.switcher, sel)).toEqual({
            color: 'var(--sp-text-tertiary)',
            'font-size': 'var(--sp-font-size-12)',
        });
    });

    test('hint: 12, tertiary (the rgb(--center-channel-color-rgb) colour is gone)', () => {
        expect(resolved(css.switcher, SW_HINT)).toEqual({
            color: 'var(--sp-text-tertiary)',
            'font-size': 'var(--sp-font-size-12)',
        });
    });

    test('the dead `@use "utils/functions"` went with the last functions.v() call', () => {
        const src = fs.readFileSync(FILES.switcher, 'utf8');
        expect(src).not.toMatch(/functions\./);
        expect(src).not.toMatch(/@use\s+["']utils\/functions["']/);
    });
});

describe('3b.4.35 browse channels: exact tokens', () => {
    test('dialog chrome is the same as the switcher (width kept)', () => {
        expect(resolved(css.browse, BC_DIALOG)).toEqual({width: '100%', ...CHROME});
    });

    test('search: 40 high, 1px --sp-border, radius 4, transparent, 14px', () => {
        expect(resolved(css.browse, BC_SEARCH)).toMatchObject({
            height: 'var(--sp-control-height-40)',
            border: '1px solid var(--sp-border)',
            'border-radius': 'var(--sp-radius-4)',
            background: 'transparent',
            'font-size': 'var(--sp-font-size-14)',
        });
    });

    test('search focus: 1px --sp-focus (not the old 2px --button-bg)', () => {
        expect(resolved(css.browse, BC_SEARCH_FOCUS)).toEqual({border: '1px solid var(--sp-focus)'});
    });

    test('icon and clear button tops are 12', () => {
        expect(resolved(css.browse, BC_ICON).top).toBe('var(--sp-space-12)');
        expect(resolved(css.browse, BC_CLEAR).top).toBe('var(--sp-space-12)');
    });

    test('the search icon box is an explicit 16 x 16', () => {
        expect(resolved(css.browse, BC_ICON)).toMatchObject({width: '16px', height: '16px'});
    });

    test('boundary: (40 - 16) / 2 = 12 with --sp-space-12 resolved, so the icon centres at 20', () => {
        const px = (v: string) => parseInt(v.replace(/^var\((--sp-[\w-]+)\)$/, (_m, name) => rootTokens[name]), 10);
        const control = px(resolved(css.browse, BC_SEARCH).height);
        const iconTop = px(resolved(css.browse, BC_ICON).top);
        const box = px(resolved(css.browse, BC_ICON).height);
        expect(control).toBe(40);
        expect(iconTop).toBe(12);
        expect((control - box) / 2).toBe(iconTop);
        expect(iconTop + (box / 2)).toBe(control / 2);
        expect((control - 18) / 2).not.toBe(iconTop);
        expect((control - 14) / 2).not.toBe(iconTop);
    });

    test('rows: 1px divider bottom border, none on the last row', () => {
        expect(resolved(css.browse, BC_ROW)['border-bottom']).toBe('1px solid var(--sp-divider)');
        expect(resolved(css.browse, BC_ROW_LAST)['border-bottom']).toBe('none');
    });

    test.each([':hover', ':focus', ':focus-within'])('row %s uses --sp-hover', (state) => {
        expect(resolved(css.browse, `${BC} .modal-body .more-modal__row${state}`)['background-color']).toBe('var(--sp-hover)');
    });

    test('name: 14/600 caption', () => {
        expect(resolved(css.browse, BC_NAME)).toEqual({
            color: 'var(--sp-text-caption)',
            'font-size': 'var(--sp-font-size-14)',
            'font-weight': 'var(--sp-font-weight-600)',
        });
    });

    test('description: 12 secondary', () => {
        expect(resolved(css.browse, BC_DESC)).toMatchObject({
            color: 'var(--sp-text-secondary)',
            'font-size': 'var(--sp-font-size-12)',
        });
    });

    test('joined badge: --sp-selected, radius 4', () => {
        expect(resolved(css.browse, BC_BADGE)).toMatchObject({
            background: 'var(--sp-selected)',
            'border-radius': 'var(--sp-radius-4)',
        });
    });
});

// ---- 2. every AC token is defined ------------------------------------------------------------------

describe('3b.4.35 every AC token is defined with the expected value', () => {
    const root = resolved(tokensCss, ':root');

    test.each([
        ['--sp-control-height-40', '40px'],
        ['--sp-radius-4', '4px'],
        ['--sp-radius-8', '8px'],
        ['--sp-font-size-12', '12px'],
        ['--sp-font-size-14', '14px'],
    ])('%s is %s', (name, value) => {
        expect(root[name]).toBe(value);
    });

    test.each([
        '--sp-divider', '--sp-border', '--sp-hover', '--sp-selected', '--sp-nav-selected',
        '--sp-text-caption', '--sp-text-tertiary', '--sp-shadow-modal',
    ])('%s is defined on :root', (name) => {
        expect(root[name]).toBeTruthy();
    });

    test.each(['light', 'dark', 'custom-light', 'custom-dark'])('%s defines --sp-popup, --sp-popup-hover and --sp-focus', (mode) => {
        const b = resolved(tokensCss, `html[data-sp-theme=${mode}]`);
        expect(b['--sp-popup']).toBeTruthy();
        expect(b['--sp-popup-hover']).toBeTruthy();
        expect(b['--sp-focus']).toBeTruthy();
    });

    test('the selected row tint is built on the nav text, not the centre text (input to the contrast section)', () => {
        expect(root['--sp-nav-selected']).toBe('rgba(var(--sp-nav-text-rgb), 0.08)');
        expect(root['--sp-nav-text-rgb']).toBe('var(--sidebar-text-rgb)');
    });
});

// ---- 3. token rule (ADR-053) on the added lines ----------------------------------------------------

type Marked = {file: FileKey; line: number; prop: string; value: string};

function markedLines(): Marked[] {
    const out: Marked[] = [];
    for (const k of KEYS) {
        fs.readFileSync(FILES[k], 'utf8').split('\n').forEach((l, i) => {
            const m = (/^\s*([\w-]+)\s*:\s*(.+?);\s*\/\/\s*ADR-053\b/).exec(l);
            if (m) {
                out.push({file: k, line: i + 1, prop: m[1], value: m[2]});
            }
        });
    }
    return out;
}

const MARKED = markedLines();
const at = (m: Marked) => `${REL[m.file]}:${m.line} ${m.prop}: ${m.value}`;
const tokenByValue = (value: string) => Object.entries(rootTokens).filter(([, v]) => v === value).map(([k]) => k);

describe('3b.4.35 token rule (ADR-053) on the added lines', () => {
    afterAll(() => {
        // The literal list is printed by the file-level afterAll together with the cascade findings.
        const px = MARKED.filter((m) => (/\b\d+px\b/).test(m.value) && !(/^border(-\w+)?$/).test(m.prop));
        const lines = px.map((m) => {
            const tokens = (m.value.match(/\b\d+px\b/g) ?? []).flatMap((v) => tokenByValue(v)).filter((t) => t.startsWith('--sp-'));
            return `${at(m)}  (tokens with that value: ${tokens.join(', ') || 'none'})`;
        });
        literals.push(...lines);
    });

    test('both changed files carry ADR-053 lines', () => {
        expect(new Set(MARKED.map((m) => m.file))).toEqual(new Set(KEYS));
    });

    test('every ADR-053 marker sits on a single declaration (none on a selector, blank or comment)', () => {
        let count = 0;
        for (const k of KEYS) {
            count += fs.readFileSync(FILES[k], 'utf8').split('\n').filter((l) => l.includes('ADR-053')).length;
        }
        expect(MARKED).toHaveLength(count);
    });

    test('no hex, rgb literal, banned var, $var or v() on any added line', () => {
        expect(MARKED.flatMap((m) => tokenViolations([m]).map((v) => `${REL[m.file]}:${m.line} ${v}`))).toEqual([]);
    });

    test('every colour on an added line is an --sp-* token, transparent or none', () => {
        const colourProps = /^(color|background|background-color|border|border-top|border-bottom|--status-badge-bg)$/;
        const bad = MARKED.filter((m) => colourProps.test(m.prop)).filter((m) => {
            const v = m.value.replace(/^\d+px solid\s+/, '');
            return !(/^(var\(--sp-[\w-]+\)|transparent|none)$/).test(v);
        });
        expect(bad.map(at)).toEqual([]);
    });

    // The token family rule 1 expects for a property, e.g. height 40px -> --sp-control-height-40.
    const FAMILY: Record<string, string[]> = {
        height: ['--sp-control-height-'],
        width: ['--sp-control-height-'],
        'font-size': ['--sp-font-size-'],
        'font-weight': ['--sp-font-weight-'],
        'border-radius': ['--sp-radius-'],
        top: ['--sp-space-'],
    };

    test('rule 1: a height, width, top, font-size, font-weight or border-radius literal is a finding when its token exists', () => {
        const bad = MARKED.filter((m) => FAMILY[m.prop] && !(/^var\(--sp-[\w-]+\)$/).test(m.value)).
            filter((m) => FAMILY[m.prop].some((f) => rootTokens[`${f}${m.value.replace(/px$/, '')}`] !== undefined));
        expect(bad.map(at)).toEqual([]);
    });

    test('the 16px icon box has no size token (reported: only --sp-space-16, --sp-font-size-16, --sp-radius-16, --sp-line-height-ui share the value)', () => {
        expect(rootTokens['--sp-control-height-16']).toBeUndefined();
        expect(Object.keys(rootTokens).filter((k) => (/^--sp-(icon|size|control)[\w-]*16$/).test(k))).toEqual([]);
        report.push(`browse #searchIcon 16px box (${REL.browse}:40-41): no --sp size token for 16; same-value tokens: ${tokenByValue('16px').filter((t) => t.startsWith('--sp-')).join(', ')} (compass --icon-size-16 is not an --sp token)`);
    });

    test('the only px literals on added lines are 1px border widths, the 16px icon box and the badge padding', () => {
        const px = MARKED.filter((m) => (/\d+px/).test(m.value)).map((m) => `${m.prop}: ${m.value}`);
        for (const p of px) {
            expect(p).toMatch(/^(border(-top|-bottom)?: 1px solid |(width|height): 16px$|padding: 2px 4px$)/);
        }
    });
});

// ---- 4. cascade on the rendered components ---------------------------------------------------------

function vendorFile(rel: string): string {
    const file = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', rel)).find((f) => fs.existsSync(f));
    if (!file) {
        throw new Error(`${rel} not found`);
    }
    return file;
}

function compileBundle(): string {
    const stylesFile = path.join(sassDir, 'styles.scss');
    const sass = require(vendorFile(path.join('sass', 'sass.node.js')));
    const source = fs.readFileSync(stylesFile, 'utf8').replace(/@import '~[^']+';/g, '');
    return sass.compileString(source, {
        loadPaths: [sassDir, srcDir],
        url: new URL(`file:///${stylesFile.replace(/\\/g, '/')}`),
        quietDeps: true,
        logger: sass.Logger.silent,
    }).css;
}

type Spec = [number, number, number];
const cmpSpec = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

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

function splitTop(s: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')') {
            depth--;
        } else if (s[i] === ',' && depth === 0) {
            out.push(s.slice(start, i));
            start = i + 1;
        }
    }
    out.push(s.slice(start));
    return out.map((x) => x.trim());
}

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
            const name = sel.slice(i + 1, end);
            if (sel[end] === '(') {
                const close = matchParen(sel, end);
                if (name === 'is' || name === 'not' || name === 'has') {
                    const best = splitTop(sel.slice(end + 1, close)).map(specificity).sort(cmpSpec).pop() ?? [0, 0, 0];
                    sp[0] += best[0];
                    sp[1] += best[1];
                    sp[2] += best[2];
                } else if (name !== 'where') {
                    sp[1]++;
                }
                i = close + 1;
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

// :hover / :focus / :focus-within become classes of the same specificity (one pseudo-class = one class).
const toState = (sel: string) => sel.
    replace(/:hover(?![\w-])/g, '.is-hover').
    replace(/:focus-within(?![\w-])/g, '.is-focus-within').
    replace(/:focus(?![\w-])/g, '.is-focus');

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

// A 1440px-wide desktop screen.
function desktopMedia(params: string): boolean {
    const p = params.replace(/^(only\s+)?screen\s+and\s+/i, '').trim();
    return p.split(/\s+and\s+/i).every((part) => {
        const m = (/^\(\s*(min|max)-width:\s*(\d+)px\s*\)$/).exec(part.trim());
        if (!m) {
            return false;
        }
        const n = Number(m[2]);
        return m[1] === 'min' ? n <= 1440 : n >= 1440;
    });
}

function applies(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        const a = p as AtRule;
        if (a.type === 'atrule' && !(a.name === 'media' && desktopMedia(a.params))) {
            return false;
        }
    }
    return true;
}

type FlatDecl = {prop: string; value: string; important: boolean};
type FlatRule = {sheet: string; selector: string; selectors: string[]; decls: FlatDecl[]};

function flatten(sheet: string, source: string): FlatRule[] {
    const out: FlatRule[] = [];
    postcss.parse(source).walkRules((rule) => {
        if (!applies(rule)) {
            return;
        }
        const decls: FlatDecl[] = [];
        rule.walkDecls((d) => {
            if (d.parent === rule) {
                decls.push({prop: d.prop, value: d.value, important: Boolean(d.important)});
            }
        });
        if (decls.length) {
            out.push({sheet, selector: rule.selector, selectors: rule.selectors.map(toState), decls});
        }
    });
    return out;
}

const bundleCss = compileBundle();
const vendorCss = fs.readFileSync(vendorFile(path.join('bootstrap', 'dist', 'css', 'bootstrap.css')), 'utf8');

// Load order: Bootstrap, the app bundle, then the component sheets webpack bundles with the components.
const ALL = [
    ...flatten('bootstrap.css', vendorCss),
    ...flatten('styles.scss', bundleCss),
    ...flatten('generic_modal.scss', genericCss),
    ...flatten('browse_channels.scss', css.browse),
];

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

const topHit = (el: Element, props: string[]) => cascade(el, props).pop();
const win = (el: Element, props: string[]) => topHit(el, props)?.value;

// The winning rule, for the report.
function who(el: Element, props: string[]): string {
    const h = topHit(el, props);
    return h ? `${h.prop}: ${h.value} from ${h.sheet} "${h.selector.replace(/\s+/g, ' ')}" [${h.spec.join(',')}]` : 'no rule';
}
const BG = ['background', 'background-color'];
const BORDER = ['border', 'border-width', 'border-style', 'border-color'];

const INHERITED = new Set(['color', 'font-size', 'font-weight']);

// Own winner, or the nearest ancestor's for inherited properties.
function computed(el: Element, props: string[]): string | undefined {
    for (let e: Element | null = el; e; e = e.parentElement) {
        const v = win(e, props);
        if (v !== undefined && v !== 'inherit') {
            return v;
        }
        if (!props.some((p) => INHERITED.has(p))) {
            return v;
        }
    }
    return undefined;
}

function q(root: ParentNode, sel: string): HTMLElement {
    const el = root.querySelector(sel);
    if (!el) {
        throw new Error(`no element for ${sel}`);
    }
    return el as HTMLElement;
}

function withState(el: Element, cls: string, fn: () => void) {
    el.classList.add(cls);
    try {
        fn();
    } finally {
        el.classList.remove(cls);
    }
}

const visibleBorder = (v: string | undefined) => v !== undefined && !(/^(none|0|0px|0 none|none 0)$/).test(v.trim()) && !(/\btransparent\b/).test(v);
const visibleShadow = (v: string | undefined) => v !== undefined && v.trim() !== 'none';

function chromeIsSingleFrame(modal: HTMLElement, label: string) {
    const content = q(modal, '.modal-content');
    expect(win(content, BORDER)).toBe(CHROME.border);
    expect(win(content, ['border-radius'])).toBe(CHROME['border-radius']);
    expect(win(content, BG)).toBe(CHROME.background);
    expect(win(content, ['box-shadow'])).toBe(CHROME['box-shadow']);

    // Every radius rule that reaches .modal-content: losers are reported, but none may disagree with the winner at
    // the same or higher rank (that would make the result depend on bundle order).
    const radii = cascade(content, ['border-radius']);
    report.push(`${label} .modal-content border-radius hits: ${radii.map((h) => `${h.sheet} "${h.selector}" ${h.value} [${h.spec.join(',')}]`).join(' < ')}`);
    const best = radii[radii.length - 1];
    const tied = radii.filter((h) => cmpSpec(h.spec, best.spec) === 0 && h.important === best.important);
    expect(new Set(tied.map((h) => h.value))).toEqual(new Set([CHROME['border-radius']]));

    // No second frame inside or around the dialog.
    for (const sel of ['.modal-dialog', '.GenericModal__wrapper', '.modal-header', '.modal-body', '.GenericModal__body']) {
        const el = sel === '.modal-dialog' ? q(modal, '.modal-dialog') : q(content, sel);
        const b = win(el, BORDER);
        const s = win(el, ['box-shadow']);
        if (visibleBorder(b) || visibleShadow(s)) {
            report.push(`${label} ${sel} also draws border "${b}" / shadow "${s}"`);
        }
        expect(visibleShadow(s)).toBe(false);
        expect(visibleBorder(b) && sel !== '.modal-header').toBe(false);
    }
}

beforeAll(() => {
    document.body.classList.add('app__body');
});

afterAll(() => {
    document.body.classList.remove('app__body');
});

describe('3b.4.35 cascade: rendered QuickSwitchModal', () => {
    const props = {
        focusOriginElement: 'anyId',
        onExited: jest.fn(),
        showTeamSwitcher: false,
        isMobileView: false,
        actions: {
            joinChannelById: jest.fn().mockResolvedValue({data: true}),
            switchToChannel: jest.fn().mockResolvedValue({data: true}),
            closeRightHandSide: jest.fn(),
            openRequestJoinModal: jest.fn(),
            withdrawJoinRequest: jest.fn().mockResolvedValue({data: true}),
        },
    };

    // The list only renders with items; add the markup SuggestionList + Suggestion + SwitchChannelProvider render
    // after the input wrapper (so `.suggestion-list:first-child` does not match, as in the app).
    async function renderSwitcher(): Promise<HTMLElement> {
        renderWithContext(React.createElement(QuickSwitchModal, props as unknown as React.ComponentProps<typeof QuickSwitchModal>));
        await act(async () => {
            await Promise.resolve();
        });
        const modal = q(document, '#quickSwitchModal');
        const wrapper = q(modal, '.channel-switcher__suggestion-box .input-wrapper');
        wrapper.insertAdjacentHTML('afterend',
            '<div class="suggestion-list suggestion-list--bottom"><div id="suggestionList" class="suggestion-list__content suggestion-list__content--bottom">' +
            '<div class="suggestion-list__item" id="row-a"><span class="suggestion-list__desc">desc a</span></div>' +
            '<div class="suggestion-list__item suggestion--selected" id="row-b"><span class="suggestion-list__desc">desc b</span>' +
            '<span class="ml-2 suggestion-list__team-name">Team</span></div></div></div>');
        return modal;
    }

    test('the dialog class lands on .modal-dialog so the switcher chrome selector reaches .modal-content', async () => {
        const modal = await renderSwitcher();
        expect(q(modal, '.modal-dialog').classList.contains('channel-switcher')).toBe(true);
        expect(q(modal, '.modal-content').matches(SW_DIALOG)).toBe(true);
    });

    test('dialog chrome wins with the AC tokens; no double frame, no conflicting radius', async () => {
        chromeIsSingleFrame(await renderSwitcher(), 'switcher');
    });

    test('input height: 40 wins (token or the equal 40px of a stronger rule; the winner is reported)', async () => {
        const input = q(await renderSwitcher(), '#quickSwitchInput');
        report.push(`switcher input height winner: ${who(input, ['height'])}`);
        expect(win(input, ['height'])).toMatch(/^(var\(--sp-control-height-40\)|40px)$/);
    });

    test.each([
        ['border', BORDER, '1px solid var(--sp-border)'],
        ['border-radius', ['border-radius'], /^(var\(--sp-radius-4\)|4px)$/],
        ['background', BG, 'transparent'],
        ['font-size', ['font-size'], 'var(--sp-font-size-14)'],
    ])('input %s: the AC value wins on the rendered input (an equal literal of a stronger rule counts, reported)', async (label, props, value) => {
        const input = q(await renderSwitcher(), '#quickSwitchInput');
        report.push(`switcher input ${label} winner: ${who(input, props as string[])}`);
        if (value instanceof RegExp) {
            expect(win(input, props as string[])).toMatch(value);
        } else {
            expect(win(input, props as string[])).toBe(value);
        }
    });

    test('input rest: the switcher rule (1,3,0) beats generic_modal.scss (0,5,0)', async () => {
        const input = q(await renderSwitcher(), '#quickSwitchInput');
        const winner = topHit(input, BORDER)!;
        const generic = cascade(input, BORDER).find((h) => h.sheet === 'generic_modal.scss');
        expect(winner.sheet).toBe('styles.scss');
        expect(winner.spec).toEqual([1, 3, 0]);
        expect(generic?.spec).toEqual([0, 5, 0]);
        expect(cmpSpec(winner.spec, generic!.spec)).toBeGreaterThan(0);
        expect(win(input, ['height'])).toBe('var(--sp-control-height-40)');
        expect(win(input, ['border-radius'])).toBe('var(--sp-radius-4)');
    });

    test('input focus: 1px --sp-focus and box-shadow none win; the switcher rule (1,4,0) beats generic_modal.scss (0,6,0)', async () => {
        const input = q(await renderSwitcher(), '#quickSwitchInput');
        withState(input, 'is-focus', () => {
            const winner = topHit(input, BORDER)!;
            const generic = cascade(input, BORDER).filter((h) => h.sheet === 'generic_modal.scss').pop();
            expect(winner.value).toBe('1px solid var(--sp-focus)');
            expect(winner.spec).toEqual([1, 4, 0]);
            expect(generic?.spec).toEqual([0, 6, 0]);
            expect(generic?.value).toBe('var(--button-bg)');
            const shadow = topHit(input, ['box-shadow'])!;
            expect(shadow.value).toBe('none');
            expect(shadow.spec).toEqual([1, 4, 0]);
            expect(win(input, ['padding'])).toBe('0 34px');
        });
    });

    test('suggestion list top border is the divider', async () => {
        const list = q(await renderSwitcher(), '.suggestion-list');
        expect(win(list, ['border-top', 'border'])).toBe('1px solid var(--sp-divider)');
    });

    test('selected row: --sp-nav-selected beats the shared .app__body .suggestion--selected (--sp-popup-hover)', async () => {
        const row = q(await renderSwitcher(), '#row-b');
        const hits = cascade(row, BG);
        const shared = hits.find((h) => h.selector.includes('.app__body .suggestion--selected'));
        expect(shared?.value).toBe('var(--sp-popup-hover)');
        const winner = hits[hits.length - 1];
        expect(winner.value).toBe('var(--sp-nav-selected)');
        expect(cmpSpec(winner.spec, shared!.spec)).toBeGreaterThan(0);
        expect(win(row, ['--status-badge-bg'])).toBe('var(--sp-nav-selected)');
    });

    test('negative: an unselected row does not pick up --sp-nav-selected', async () => {
        const row = q(await renderSwitcher(), '#row-a');
        expect(win(row, BG)).not.toBe('var(--sp-nav-selected)');
    });

    test('selected row outside the switcher keeps the shared --sp-popup-hover (the override is scoped)', () => {
        document.body.innerHTML = '<div class="suggestion-list"><div class="suggestion-list__item suggestion--selected" id="x"></div></div>';
        expect(win(q(document, '#x'), BG)).toBe('var(--sp-popup-hover)');
        document.body.innerHTML = '';
    });

    test.each(['#row-b .suggestion-list__desc', '#row-b .suggestion-list__team-name', '#row-a .suggestion-list__desc'])('%s: 12, tertiary win', async (sel) => {
        const el = q(await renderSwitcher(), sel);
        expect(computed(el, ['color'])).toBe('var(--sp-text-tertiary)');
        expect(computed(el, ['font-size'])).toBe('var(--sp-font-size-12)');
    });

    test('hint: 12, tertiary win inside the GenericModal subheading', async () => {
        const hint = q(await renderSwitcher(), '#quickSwitchHint');
        expect(computed(hint, ['color'])).toBe('var(--sp-text-tertiary)');
        expect(computed(hint, ['font-size'])).toBe('var(--sp-font-size-12)');
    });
});

const ch1 = TestHelper.getChannelMock({id: 'c1', team_id: 't1', display_name: 'Default', name: 'default', purpose: 'Default purpose'});
const ch2 = TestHelper.getChannelMock({id: 'c2', team_id: 't1', display_name: 'Other', name: 'other', purpose: 'Other purpose'});

function browseProps(channels: Channel[]): BrowseProps {
    return {
        channels,
        archivedChannels: [],
        privateChannels: [],
        currentUserId: 'u1',
        teamId: 't1',
        teamName: 'team',
        canCreatePublicChannel: true,
        channelsRequestStarted: false,
        shouldHideJoinedChannels: false,
        shouldHideArchivedChannels: true,
        accessControlEnabled: false,
        boardChannelIds: new Set<string>(),
        myChannelMemberships: {c1: TestHelper.getChannelMembershipMock({channel_id: 'c1', user_id: 'u1'})},
        discoverableFeatureEnabled: false,
        myPendingJoinRequests: {},
        actions: {
            getChannels: jest.fn().mockResolvedValue({data: channels}),
            getArchivedChannels: jest.fn().mockResolvedValue({data: []}),
            getRecommendedChannelsForUser: jest.fn().mockResolvedValue({data: []}),
            joinChannel: jest.fn().mockResolvedValue({data: true}),
            searchAllChannels: jest.fn().mockResolvedValue({data: []}),
            openModal: jest.fn(),
            closeModal: jest.fn(),
            closeRightHandSide: jest.fn(),
            setGlobalItem: jest.fn(),
            getChannelsMemberCount: jest.fn(),
            getMyChannelJoinRequests: jest.fn().mockResolvedValue({data: {requests: [], total_count: 0}}),
            withdrawMyChannelJoinRequest: jest.fn().mockResolvedValue({data: {}}),
        },
    } as BrowseProps;
}

async function renderBrowse(channels: Channel[] = [ch1, ch2]): Promise<HTMLElement> {
    renderWithContext(React.createElement(BrowseChannels, browseProps(channels)));
    await act(async () => {
        await Promise.resolve();
    });
    return q(document, '#browseChannelsModal');
}

describe('3b.4.35 cascade: rendered BrowseChannels', () => {
    test('dialog chrome wins with the AC tokens; no double frame, no conflicting radius', async () => {
        chromeIsSingleFrame(await renderBrowse(), 'browse');
    });

    test('search: 40 high, 1px --sp-border, radius 4, transparent, 14px win; the 40px of the modal .filter-row rule loses', async () => {
        const input = q(await renderBrowse(), '#searchChannelsTextbox');
        expect(win(input, ['height'])).toBe('var(--sp-control-height-40)');
        expect(win(input, BORDER)).toBe('1px solid var(--sp-border)');
        expect(win(input, ['border-radius'])).toBe('var(--sp-radius-4)');
        expect(win(input, BG)).toBe('transparent');
        expect(win(input, ['font-size'])).toBe('var(--sp-font-size-14)');
    });

    test('search focus: 1px --sp-focus wins', async () => {
        const input = q(await renderBrowse(), '#searchChannelsTextbox');
        withState(input, 'is-focus', () => {
            expect(win(input, BORDER)).toBe('1px solid var(--sp-focus)');
        });
    });

    test('search icon: top --sp-space-12 and the 16 x 16 box win, so it centres at 20 in the 40px control', async () => {
        const icon = q(await renderBrowse(), '#searchIcon');
        expect(win(icon, ['top'])).toBe('var(--sp-space-12)');
        expect(win(icon, ['height'])).toBe('16px');
        expect(win(icon, ['width'])).toBe('16px');
        const t = parseInt(rootTokens['--sp-space-12'], 10);
        expect(t + (16 / 2)).toBe(20);
    });

    test('clear button: top --sp-space-12 wins and its 16px box centres in the 40px control', async () => {
        const modal = await renderBrowse();
        q(modal, '#searchChannelsTextbox').insertAdjacentHTML('afterend',
            '<button class="input-clear visible" id="clear"><span class="input-clear-x"><i class="icon icon-close-circle"></i></span></button>');
        const clear = q(modal, '#clear');
        expect(win(clear, ['top'])).toBe('var(--sp-space-12)');
        const h = win(clear, ['height']);
        report.push(`browse .input-clear: height "${h}" from ${who(clear, ['height'])}`);
        expect(h).toBe('16px');
        expect(parseInt(rootTokens['--sp-space-12'], 10) + (parseInt(h!, 10) / 2)).toBe(20);
    });

    test('rows: 1px divider bottom border on every row but the last', async () => {
        const rows = Array.from((await renderBrowse()).querySelectorAll('.more-modal__row'));
        expect(rows).toHaveLength(2);
        expect(win(rows[0], ['border-bottom', 'border'])).toBe('1px solid var(--sp-divider)');
        expect(rows[1].matches(':last-child')).toBe(true);
        expect(win(rows[1], ['border-bottom', 'border'])).toBe('none');
    });

    test('boundary: a single row is also the last row and has no border', async () => {
        const rows = Array.from((await renderBrowse([ch1])).querySelectorAll('.more-modal__row'));
        expect(rows).toHaveLength(1);
        expect(win(rows[0], ['border-bottom', 'border'])).toBe('none');
    });

    test('empty list: no row, nothing to border', async () => {
        const modal = await renderBrowse([]);
        expect(modal.querySelectorAll('.more-modal__row')).toHaveLength(0);
    });

    test.each(['is-hover', 'is-focus', 'is-focus-within'])('row %s: --sp-hover wins', async (state) => {
        const row = (await renderBrowse()).querySelector('.more-modal__row')!;
        expect(win(row, BG)).toBeUndefined();
        withState(row, state, () => {
            expect(win(row, BG)).toBe('var(--sp-hover)');
        });
    });

    test('name: 14/600 caption win on #channelName', async () => {
        const name = q(await renderBrowse(), '#channelName');
        expect(computed(name, ['color'])).toBe('var(--sp-text-caption)');
        expect(computed(name, ['font-size'])).toBe('var(--sp-font-size-14)');
        expect(computed(name, ['font-weight'])).toBe('var(--sp-font-weight-600)');
    });

    test('description: 12 secondary beat the generic #channelPurposeContainer span rule (12px/600)', async () => {
        const desc = q(await renderBrowse(), '.more-modal__description');
        const hits = cascade(desc, ['font-size']);
        expect(hits.some((h) => h.value === '12px')).toBe(true);
        expect(win(desc, ['font-size'])).toBe('var(--sp-font-size-12)');
        expect(computed(desc, ['color'])).toBe('var(--sp-text-secondary)');
        expect(win(desc, ['font-weight'])).toBe('400');
    });

    test('joined badge: --sp-selected, radius 4 win; only joined rows have it', async () => {
        const modal = await renderBrowse();
        expect(modal.querySelectorAll('#membershipIndicatorContainer')).toHaveLength(1);
        const badge = q(modal, '#membershipIndicatorContainer');
        expect(win(badge, BG)).toBe('var(--sp-selected)');
        expect(win(badge, ['border-radius'])).toBe('var(--sp-radius-4)');
        report.push(`browse joined badge: text colour ${computed(badge, ['color'])}, icon colour ${win(q(badge, 'svg'), ['color'])} (untouched --online-indicator, ${REL.browse}:214)`);
    });
});

// ---- 5. contrast on the built-in themes ------------------------------------------------------------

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

function tint(token: string, base: string): number {
    const v = rootTokens[token];
    if (v === `rgb(var(${base}))`) {
        return 1;
    }
    const m = new RegExp(`^rgba\\(var\\(${base}\\),\\s*([\\d.]+)\\)$`).exec(v ?? '');
    if (!m) {
        throw new Error(`${token} is not a ${base} tint: ${v}`);
    }
    return Number(m[1]);
}

const textAlpha = (token: string) => tint(token, '--sp-text-base-rgb');
const themeBlock = (mode: string) => resolved(tokensCss, `html[data-sp-theme=${mode}]`);

const BUILT_IN = [
    ['sticky_pigeon_light', 'light'],
    ['sticky_pigeon_dark', 'dark'],
] as const;

const measured: string[] = [];

describe('3b.4.35 contrast on --sp-popup', () => {
    afterAll(() => {
        console.log(`3b.4.35 measured contrast (secondary/tertiary reported, not asserted):\n${measured.join('\n')}`);
    });

    test('token mapping assumed by the maths', () => {
        expect(rootTokens['--sp-text-base-rgb']).toBe('var(--center-channel-color-rgb)');
        expect(themeBlock('light')['--sp-popup']).toMatch(/^#[0-9a-f]{6}$/i);
        expect(themeBlock('dark')['--sp-popup']).toMatch(/^#[0-9a-f]{6}$/i);
    });

    test.each(BUILT_IN)('%s: browse channel name (caption) is at least 4.5:1 on the popup', (name, mode) => {
        const t = Preferences.THEMES[name];
        const bg = hexRgb(themeBlock(mode)['--sp-popup']);
        const c = contrast(over(hexRgb(t.centerChannelColor), textAlpha('--sp-text-caption'), bg), bg);
        expect(c).toBeGreaterThanOrEqual(4.5);
    });

    test.each(BUILT_IN)('%s: browse channel name (caption) is at least 4.5:1 on a hovered row', (name, mode) => {
        const t = Preferences.THEMES[name];
        const text = hexRgb(t.centerChannelColor);
        const bg = over(text, textAlpha('--sp-hover'), hexRgb(themeBlock(mode)['--sp-popup']));
        expect(contrast(over(text, textAlpha('--sp-text-caption'), bg), bg)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(BUILT_IN)('%s: tertiary desc / hint / team name on the popup and on the selected row (reported)', (name, mode) => {
        const t = Preferences.THEMES[name];
        const text = hexRgb(t.centerChannelColor);
        const popup = hexRgb(themeBlock(mode)['--sp-popup']);
        const selected = over(hexRgb(t.sidebarText), tint('--sp-nav-selected', '--sp-nav-text-rgb'), popup);
        const onPopup = contrast(over(text, textAlpha('--sp-text-tertiary'), popup), popup);
        const onSelected = contrast(over(text, textAlpha('--sp-text-tertiary'), selected), selected);
        measured.push(`${name}: tertiary on popup ${onPopup.toFixed(2)}:1, on selected row ${onSelected.toFixed(2)}:1`);
        expect(onPopup).toBeGreaterThan(1);
        expect(onSelected).toBeGreaterThan(1);
    });

    test.each(BUILT_IN)('%s: the selected row fill is distinguishable from the popup', (name, mode) => {
        const t = Preferences.THEMES[name];
        const popup = hexRgb(themeBlock(mode)['--sp-popup']);
        const selected = over(hexRgb(t.sidebarText), tint('--sp-nav-selected', '--sp-nav-text-rgb'), popup);
        const c = contrast(selected, popup);
        measured.push(`${name}: selected row fill vs popup ${c.toFixed(3)}:1`);
        expect(c).toBeGreaterThan(1.02);
    });

    test('custom theme with a dark sidebar (white nav text) over a white centre: selected row vs popup (reported)', () => {
        // custom-light popup = color-mix(centre bg, text 6%); the selected tint is 8% of the sidebar text.
        const centre: RGB = [255, 255, 255];
        const text = hexRgb('#3f4350');
        const popup = over(text, 0.06, centre);
        const selected = over(hexRgb('#ffffff'), tint('--sp-nav-selected', '--sp-nav-text-rgb'), popup);
        const c = contrast(selected, popup);
        report.push(`custom theme (sidebar text #ffffff, centre #ffffff/#3f4350): switcher selected row is ${c.toFixed(3)}:1 against the popup, a LIGHTER row than its neighbours; --sp-nav-selected follows the sidebar, not the popup (${REL.switcher}:137)`);
        measured.push(`custom dark-sidebar: selected row fill vs popup ${c.toFixed(3)}:1`);
        expect(c).toBeGreaterThanOrEqual(1);
    });
});
