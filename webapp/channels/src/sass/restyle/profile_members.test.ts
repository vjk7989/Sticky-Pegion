// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';
import React from 'react';

import type {ChannelType} from '@mattermost/types/channels';
import {CustomStatusDuration} from '@mattermost/types/users';
import type {UserProfile} from '@mattermost/types/users';
import type {DeepPartial} from '@mattermost/types/utilities';

import {Client4} from 'mattermost-redux/client';
import {General, Permissions, Preferences} from 'mattermost-redux/constants';

import Member from 'components/channel_members_rhs/member';
import type {ChannelMember} from 'components/channel_members_rhs/member_list';
import SearchBar from 'components/channel_members_rhs/search';
import ProfilePopover from 'components/profile_popover/profile_popover';

import {act, renderWithContext} from 'tests/react_testing_utils';
import {TestHelper} from 'utils/test_helper';
import {getDirectChannelName} from 'utils/utils';

import type {GlobalState} from 'types/store';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';

// 3b.4.36: profile popover and channel members RHS (docs/plans/phase-3b-restyle.md §1, ADR-053). Section 1 reads
// the two compiled files. Section 3 reads the `// ADR-053` lines from source (no git at test time). Section 4
// compiles the whole app stylesheet (styles.scss without its two `~` vendor imports) with Bootstrap 3 in front and
// the component sheets (profile_popover.scss, channel_members_rhs.scss, widgets input.scss) after it, renders the real
// ProfilePopover (inside the `.user-profile-popover` box ProfilePopoverController wraps it in), the real Member row
// and the real SearchBar, matches every rule with element.matches (:hover, :focus and :focus-within become classes of
// the same specificity) and ranks by !important, specificity and load order. Section 5 reports secondary/tertiary
// contrast (under review, not asserted) and asserts content/caption text at 4.5:1.

jest.mock('@mattermost/client', () => ({
    ...jest.requireActual('@mattermost/client'),
    Client4: class MockClient4 extends jest.requireActual('@mattermost/client').Client4 {
        getCallsChannelState = jest.fn();
        getUserCustomProfileAttributesValues = jest.fn();
    },
}));

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const compDir = path.join(srcDir, 'components');

const FILES = {
    popover: path.join(compDir, 'profile_popover', 'profile_popover.scss'),
    members: path.join(compDir, 'channel_members_rhs', 'channel_members_rhs.scss'),
};
type FileKey = keyof typeof FILES;
const KEYS = Object.keys(FILES) as FileKey[];
const REL: Record<FileKey, string> = {
    popover: 'webapp/channels/src/components/profile_popover/profile_popover.scss',
    members: 'webapp/channels/src/components/channel_members_rhs/channel_members_rhs.scss',
};

const css = Object.fromEntries(KEYS.map((k) => [k, compileScss(FILES[k])])) as Record<FileKey, string>;
const tokensCss = compileScss(path.join(sassDir, 'base', '_sp_tokens.scss'));
const inputCss = compileScss(path.join(compDir, 'widgets', 'inputs', 'input', 'input.scss'));

function resolved(source: string, selector: string): Record<string, string> {
    return Object.fromEntries(declsFor(source, selector).map((d) => [d.prop, d.value]));
}

const report: string[] = [];
const literals: string[] = [];

afterAll(() => {
    console.log(`3b.4.36 findings:\n${report.join('\n')}\n3b.4.36 literals on ADR-053 lines:\n${literals.join('\n')}`);
});

const PP = '.user-profile-popover';
const PP_TITLE = `${PP} .user-profile-popover-title`;
const PP_BOTTOM = `${PP} .user-profile-popover-bottom-row`;
const PP_CONTENT = `${PP} .user-profile-popover-content`;
const PP_STATUS = `${PP_CONTENT} .user-popover-image .user-popover-status`;
const PP_LAST = `${PP_CONTENT} .user-popover-last-active`;
const PP_NAME = `${PP_CONTENT} .user-profile-popover__heading > p`;
const PP_SUB = `${PP_CONTENT} .user-profile-popover__non-heading`;
const PP_HR = `${PP_CONTENT} hr`;
const PP_SHARED_ICON = `${PP_CONTENT} .user-profile-popover__heading i.shared-user-icon`;
const PP_EMAIL_ICON = `${PP_CONTENT} .user-profile-popover__email i.icon-email-outline`;
const PP_CUSTOM = `${PP_CONTENT} .user-popover__custom-status`;
const PP_LABELS = [
    `${PP_CONTENT} .user-popover__custom_attributes .user-popover__subtitle`,
    `${PP_CONTENT} .user-popover__time-status-container .user-popover__subtitle`,
];
const PP_TIME = `${PP_CONTENT} .user-popover__time-status-container .user-popover__subtitle-text`;

const MR = '.channel-members-rhs';
const MR_ROW = `${MR}__member`;
const MR_ROW_HOVER = `${MR}__member:hover`;
const MR_NAME = `${MR}__display-name`;
const MR_USER = `${MR}__username`;
const MR_SEP = `${MR}__member-list-separator`;
const MR_ROLE = `${MR}__role-chooser .MenuWrapper`;
const MR_ROLE_HOVER = `${MR}__role-chooser .MenuWrapper:not(.MenuWrapper--open):hover`;

// ---- 1. exact tokens per AC line -------------------------------------------------------------------

describe('3b.4.36 profile popover: exact tokens', () => {
    test('box: --sp-popup, radius 8, --sp-shadow-popup, 1px divider', () => {
        expect(resolved(css.popover, PP)).toMatchObject({
            border: '1px solid var(--sp-divider)',
            'border-radius': 'var(--sp-radius-8)',
            background: 'var(--sp-popup)',
            'box-shadow': 'var(--sp-shadow-popup)',
        });
    });

    test('negative: the popover uses the popup shadow, not the modal one, and no --elevation-* is left', () => {
        expect(resolved(css.popover, PP)['box-shadow']).not.toBe('var(--sp-shadow-modal)');
        expect(css.popover).not.toMatch(/--elevation-/);
    });

    test.each([PP_TITLE, PP_BOTTOM])('sticky %s paints --sp-popup (no see-through when content scrolls under it)', (sel) => {
        expect(resolved(css.popover, sel).background).toBe('var(--sp-popup)');
        expect(resolved(css.popover, sel).position).toBe('sticky');
    });

    test('status ring falls back to --sp-popup', () => {
        expect(resolved(css.popover, PP_STATUS)['box-shadow']).toBe('0 0 0 2px var(--status-badge-bg, var(--sp-popup))');
    });

    test('name: 16/600 content', () => {
        expect(resolved(css.popover, PP_NAME)).toMatchObject({
            color: 'var(--sp-text-content)',
            'font-size': 'var(--sp-font-size-16)',
            'font-weight': 'var(--sp-font-weight-600)',
        });
    });

    test('position and username lines: 14 secondary', () => {
        expect(resolved(css.popover, PP_SUB)).toMatchObject({
            color: 'var(--sp-text-secondary)',
            'font-size': 'var(--sp-font-size-14)',
        });
    });

    test('last active: 12 secondary', () => {
        expect(resolved(css.popover, PP_LAST)).toMatchObject({
            color: 'var(--sp-text-secondary)',
            'font-size': 'var(--sp-font-size-12)',
        });
    });

    test.each(PP_LABELS)('section label %s: 12/600 tertiary', (sel) => {
        expect(resolved(css.popover, sel)).toMatchObject({
            color: 'var(--sp-text-tertiary)',
            'font-size': 'var(--sp-font-size-12)',
            'font-weight': 'var(--sp-font-weight-600)',
        });
    });

    test('hr uses the divider', () => {
        expect(resolved(css.popover, PP_HR)['border-color']).toBe('var(--sp-divider)');
    });

    test('custom status and time: 14 caption', () => {
        for (const sel of [PP_CUSTOM, PP_TIME]) {
            expect(resolved(css.popover, sel)).toMatchObject({
                color: 'var(--sp-text-caption)',
                'font-size': 'var(--sp-font-size-14)',
            });
        }
    });

    test.each([PP_SHARED_ICON, PP_EMAIL_ICON])('icon %s: tertiary', (sel) => {
        expect(resolved(css.popover, sel).color).toBe('var(--sp-text-tertiary)');
    });

    test('no --center-channel-color / --center-channel-bg left on the restyled popover selectors', () => {
        for (const sel of [PP, PP_TITLE, PP_BOTTOM, PP_STATUS, PP_LAST, PP_NAME, PP_SUB, PP_HR, PP_CUSTOM, PP_TIME, ...PP_LABELS]) {
            expect(declsFor(css.popover, sel).filter((d) => (/--center-channel-(color|bg)/).test(d.value))).toEqual([]);
        }
    });
});

describe('3b.4.36 channel members RHS: exact tokens', () => {
    test('rows: 40 high, padding 0 16px, radius 4', () => {
        const r = resolved(css.members, MR_ROW);
        expect(r.height).toMatch(/^(40px|var\(--sp-control-height-40\))$/);
        expect(r.padding).toBe('0 16px');
        expect(r['border-radius']).toBe('var(--sp-radius-4)');
    });

    test('row hover: --sp-hover', () => {
        expect(resolved(css.members, MR_ROW_HOVER).background).toBe('var(--sp-hover)');
    });

    test('name: 14/500 caption', () => {
        expect(resolved(css.members, MR_NAME)).toMatchObject({
            color: 'var(--sp-text-caption)',
            'font-size': 'var(--sp-font-size-14)',
            'font-weight': 'var(--sp-font-weight-500)',
        });
    });

    test('username: 12 tertiary', () => {
        expect(resolved(css.members, MR_USER)).toMatchObject({
            color: 'var(--sp-text-tertiary)',
            'font-size': 'var(--sp-font-size-12)',
        });
    });

    test('separators: 12/600 tertiary', () => {
        expect(resolved(css.members, MR_SEP)).toMatchObject({
            color: 'var(--sp-text-tertiary)',
            'font-size': 'var(--sp-font-size-12)',
            'font-weight': 'var(--sp-font-weight-600)',
        });
    });

    test('role chooser: 28 high, radius 4, hover --sp-ghost-hover', () => {
        const r = resolved(css.members, MR_ROLE);
        expect(r.height).toMatch(/^(28px|var\(--sp-[\w-]*28\))$/);
        expect(r['border-radius']).toBe('var(--sp-radius-4)');
        expect(resolved(css.members, MR_ROLE_HOVER).background).toBe('var(--sp-ghost-hover)');
    });

    test('boundary: the role chooser box (28) fits the row (40) with 6px either side', () => {
        const row = parseInt(resolved(css.members, MR_ROW).height.replace(/var\(--sp-control-height-(\d+)\)/, '$1'), 10);
        const role = parseInt(resolved(css.members, MR_ROLE).height.replace(/var\(--sp-[\w-]*?(\d+)\)/, '$1'), 10);
        expect((row - role) / 2).toBe(6);
    });

    test('the open role chooser keeps the allowed --button-bg-rgb primary tint', () => {
        expect(resolved(css.members, `${MR}__role-chooser .MenuWrapper.MenuWrapper--open`).background).toBe('rgba(var(--button-bg-rgb), 0.16)');
    });

    test('the channel_members_rhs sheet styles nothing of the search (it is left to the shared input widget)', () => {
        expect(css.members).not.toMatch(/Input_|search/i);
    });
});

// ---- 2. every AC token is defined ------------------------------------------------------------------

const rootTokens = resolved(tokensCss, ':root');
const themeBlock = (mode: string) => resolved(tokensCss, `html[data-sp-theme=${mode}]`);

describe('3b.4.36 every AC token is defined with the expected value', () => {
    test.each([
        ['--sp-radius-4', '4px'],
        ['--sp-radius-8', '8px'],
        ['--sp-font-size-12', '12px'],
        ['--sp-font-size-14', '14px'],
        ['--sp-font-size-16', '16px'],
        ['--sp-font-weight-500', '500'],
        ['--sp-font-weight-600', '600'],
    ])('%s is %s', (name, value) => {
        expect(rootTokens[name]).toBe(value);
    });

    test.each([
        '--sp-divider', '--sp-hover', '--sp-ghost-hover', '--sp-shadow-popup',
        '--sp-text-content', '--sp-text-caption', '--sp-text-secondary', '--sp-text-tertiary',
    ])('%s is defined on :root', (name) => {
        expect(rootTokens[name]).toBeTruthy();
    });

    test.each(['light', 'dark', 'custom-light', 'custom-dark'])('%s defines --sp-popup', (mode) => {
        expect(themeBlock(mode)['--sp-popup']).toBeTruthy();
    });
});

// ---- 3. token rule (ADR-053) on the added lines ----------------------------------------------------

type Marked = {file: FileKey; line: number; prop: string; value: string};

// `$name: <length>;` definitions, so a length variable on a marked line is judged by its value, not flagged as a
// Sass colour variable.
function lengthVars(file: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const m of fs.readFileSync(file, 'utf8').matchAll(/^\$([\w-]+):\s*(\d+px);/gm)) {
        out[m[1]] = m[2];
    }
    return out;
}

function markedLines(): Marked[] {
    const out: Marked[] = [];
    for (const k of KEYS) {
        const vars = lengthVars(FILES[k]);
        fs.readFileSync(FILES[k], 'utf8').split('\n').forEach((l, i) => {
            const m = (/^\s*([\w-]+)\s*:\s*(.+?);\s*\/\/\s*ADR-053\b/).exec(l);
            if (m) {
                const value = m[2].replace(/\$([\w-]+)/g, (s, name) => vars[name] ?? s);
                out.push({file: k, line: i + 1, prop: m[1], value});
            }
        });
    }
    return out;
}

const MARKED = markedLines();
const at = (m: Marked) => `${REL[m.file]}:${m.line} ${m.prop}: ${m.value}`;
const tokensWithValue = (value: string) => Object.entries(rootTokens).filter(([k, v]) => v === value && k.startsWith('--sp-')).map(([k]) => k);

// The token family rule 1 expects for a property, e.g. height 40px -> --sp-control-height-40.
const FAMILY: Record<string, string> = {
    height: '--sp-control-height-',
    'font-size': '--sp-font-size-',
    'font-weight': '--sp-font-weight-',
    'border-radius': '--sp-radius-',
};

describe('3b.4.36 token rule (ADR-053) on the added lines', () => {
    afterAll(() => {
        for (const m of MARKED.filter((x) => (/\b\d+px\b/).test(x.value) && !(/^border(-\w+)?$/).test(x.prop))) {
            const tokens = (m.value.match(/\b\d+px\b/g) ?? []).flatMap(tokensWithValue);
            literals.push(`${at(m)}  (tokens with that value: ${tokens.join(', ') || 'none'})`);
        }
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

    test('no hex, rgb literal, banned var, Sass colour variable or v() on any added line', () => {
        expect(MARKED.flatMap((m) => tokenViolations([m]).map((v) => `${REL[m.file]}:${m.line} ${v}`))).toEqual([]);
    });

    test('every colour on an added line is an --sp-* token (the status ring keeps its --status-badge-bg slot)', () => {
        const colourProps = /^(color|background|background-color|border|border-color|box-shadow)$/;
        const bad = MARKED.filter((m) => colourProps.test(m.prop)).filter((m) => {
            const v = m.value.replace(/^\d+px solid\s+/, '').replace(/^0 0 0 2px\s+/, '');
            return !(/^(var\(--sp-[\w-]+\)|var\(--status-badge-bg, var\(--sp-popup\)\))$/).test(v);
        });
        expect(bad.map(at)).toEqual([]);
    });

    test('rule 1: a height, font-size, font-weight or border-radius literal is a finding when its token exists', () => {
        const bad = MARKED.filter((m) => FAMILY[m.prop] && !(/^var\(--sp-[\w-]+\)$/).test(m.value)).
            filter((m) => rootTokens[`${FAMILY[m.prop]}${m.value.replace(/px$/, '')}`] !== undefined);
        expect(bad.map(at)).toEqual([]);
    });

    test('the role chooser 28px height has no control-height token (reported: only the spacing token --sp-space-28 exists)', () => {
        const role = MARKED.find((m) => m.file === 'members' && m.prop === 'height' && m.value === '28px');
        expect(rootTokens['--sp-control-height-28']).toBeUndefined();
        report.push(`role chooser ${role ? at(role) : 'height not a literal'}; --sp-control-height-28 does not exist, --sp-space-28 = ${rootTokens['--sp-space-28']}`);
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

const ALL = [
    ...flatten('bootstrap.css', vendorCss),
    ...flatten('styles.scss', bundleCss),
    ...flatten('input.scss', inputCss),
    ...flatten('profile_popover.scss', css.popover),
    ...flatten('channel_members_rhs.scss', css.members),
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

function who(el: Element, props: string[]): string {
    const h = topHit(el, props);
    return h ? `${h.prop}: ${h.value} from ${h.sheet} "${h.selector.replace(/\s+/g, ' ')}" [${h.spec.join(',')}]` : 'no rule';
}

const BG = ['background', 'background-color'];
const BORDER = ['border', 'border-width', 'border-style', 'border-color'];
const INHERITED = new Set(['color', 'font-size', 'font-weight']);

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

beforeAll(() => {
    document.body.classList.add('app__body');
});

afterAll(() => {
    document.body.classList.remove('app__body');
});

// Store and props as components/profile_popover/profile_popover.test.tsx builds them, plus a position.
function popoverPropsAndState(): [React.ComponentProps<typeof ProfilePopover>, DeepPartial<GlobalState>] {
    const user = TestHelper.getUserMock({
        id: 'user1',
        first_name: 'user',
        position: 'Engineer',
        props: {
            customStatus: JSON.stringify({emoji: 'calendar', text: 'In a meeting', duration: CustomStatusDuration.DONT_CLEAR}),
        },
    });
    const currentUser = TestHelper.getUserMock({id: 'currentUser', roles: 'role'});
    const currentTeam = TestHelper.getTeamMock({id: 'currentTeam'});
    const channel = TestHelper.getChannelMock({id: 'channelId', team_id: currentTeam.id, type: General.OPEN_CHANNEL});
    const dmChannel = {id: 'dmChannelId', name: getDirectChannelName(user.id, currentUser.id)};
    const state: DeepPartial<GlobalState> = {
        entities: {
            users: {
                profiles: {[user.id]: user, [currentUser.id]: currentUser},
                statuses: {user1: 'offline'},
                currentUserId: currentUser.id,
                lastActivity: {user1: 1},
            },
            teams: {
                teams: {[currentTeam.id]: currentTeam},
                currentTeamId: currentTeam.id,
                membersInTeam: {[currentTeam.id]: {[user.id]: {delete_at: 0}}},
            },
            channels: {
                channels: {[channel.id]: channel, [dmChannel.id]: dmChannel},
                myMembers: {[channel.id]: {}, [dmChannel.id]: {}},
            },
            general: {config: {EnableCustomUserStatuses: 'true', EnableLastActiveTime: 'true'}},
            preferences: {myPreferences: {}},
            groups: {groups: {}, myGroups: []},
            emojis: {customEmoji: {}},
            posts: {posts: {}},
            roles: {roles: {role: {permissions: [Permissions.MANAGE_PUBLIC_CHANNEL_MEMBERS]}}},
        },
        views: {
            rhs: {isSidebarOpen: false},
            modals: {modalState: {}},
            browser: {windowSize: ''},
        },
        plugins: {
            components: {CallButton: [{}]},
            plugins: {'com.mattermost.calls': {version: '0.4.2'}},
        },
    };
    const props = {src: 'src', userId: user.id, hide: jest.fn(), channelId: 'channelId'} as React.ComponentProps<typeof ProfilePopover>;
    return [props, state];
}

// ProfilePopoverController wraps the popover in `.user-profile-popover-floating-overlay > .user-profile-popover`.
async function renderPopover(): Promise<HTMLElement> {
    (Client4.getCallsChannelState as jest.Mock).mockImplementation(async () => ({enabled: true}));
    const [props, state] = popoverPropsAndState();
    const {container} = renderWithContext(
        React.createElement('div', {className: 'user-profile-popover-floating-overlay'},
            React.createElement('div', {className: 'user-profile-popover a11y__popup', 'data-testid': 'user-profile-popover'},
                React.createElement(ProfilePopover, props))),
        state,
        {pluginReducers: ['plugins-com.mattermost.calls']},
    );
    await act(async () => {
        await Promise.resolve();
    });
    return q(container, '.user-profile-popover');
}

describe('3b.4.36 cascade: rendered ProfilePopover', () => {
    test('box: --sp-popup, radius 8, --sp-shadow-popup, 1px divider win', async () => {
        const box = await renderPopover();
        expect(win(box, BORDER)).toBe('1px solid var(--sp-divider)');
        expect(win(box, ['border-radius'])).toBe('var(--sp-radius-8)');
        expect(win(box, BG)).toBe('var(--sp-popup)');
        expect(win(box, ['box-shadow'])).toBe('var(--sp-shadow-popup)');
    });

    test('sticky title and bottom row paint --sp-popup', async () => {
        const box = await renderPopover();
        expect(win(q(box, '.user-profile-popover-title'), BG)).toBe('var(--sp-popup)');
        expect(win(q(box, '.user-profile-popover-bottom-row'), BG)).toBe('var(--sp-popup)');
    });

    test('status ring: the badge falls back to --sp-popup (no --status-badge-bg set inside the popover)', async () => {
        const box = await renderPopover();
        const status = box.querySelector('.user-popover-status');
        if (status) {
            expect(win(status, ['box-shadow'])).toBe('0 0 0 2px var(--status-badge-bg, var(--sp-popup))');
            for (let e: Element | null = status; e; e = e.parentElement) {
                expect(win(e, ['--status-badge-bg'])).toBeUndefined();
            }
        } else {
            report.push('popover: no .user-popover-status rendered for an offline user (ring checked from the compiled sheet only)');
        }
    });

    test('name: 16/600 content wins on the heading line', async () => {
        const name = q(await renderPopover(), '.user-profile-popover__heading > p');
        expect(computed(name, ['color'])).toBe('var(--sp-text-content)');
        expect(computed(name, ['font-size'])).toBe('var(--sp-font-size-16)');
        expect(computed(name, ['font-weight'])).toBe('var(--sp-font-weight-600)');
    });

    test('position and username lines: 14 secondary win', async () => {
        const lines = Array.from((await renderPopover()).querySelectorAll('.user-profile-popover__non-heading'));
        const ids = lines.map((l) => l.id || l.textContent);
        expect(lines.length).toBeGreaterThanOrEqual(2);
        report.push(`popover secondary lines rendered: ${ids.join(', ')}`);
        for (const l of lines) {
            expect(computed(l, ['color'])).toBe('var(--sp-text-secondary)');
            expect(computed(l, ['font-size'])).toBe('var(--sp-font-size-14)');
        }
    });

    test('last active: 12 secondary win', async () => {
        const last = q(await renderPopover(), '.user-popover-last-active');
        expect(computed(last, ['color'])).toBe('var(--sp-text-secondary)');
        expect(computed(last, ['font-size'])).toBe('var(--sp-font-size-12)');
    });

    test('section labels: 12/600 tertiary win on every .user-popover__subtitle', async () => {
        const labels = Array.from((await renderPopover()).querySelectorAll('.user-popover__subtitle'));
        expect(labels.length).toBeGreaterThanOrEqual(1);
        for (const l of labels) {
            expect(computed(l, ['color'])).toBe('var(--sp-text-tertiary)');
            expect(computed(l, ['font-size'])).toBe('var(--sp-font-size-12)');
            expect(computed(l, ['font-weight'])).toBe('var(--sp-font-weight-600)');
        }
    });

    test('hr in the content uses the divider', async () => {
        const hr = q(await renderPopover(), '.user-profile-popover-content hr');
        expect(win(hr, ['border-color', 'border-top-color', 'border-top', 'border'])).toBe('var(--sp-divider)');
    });

    test('hr above the bottom row uses the divider too (it sits outside .user-profile-popover-content)', async () => {
        const hr = q(await renderPopover(), '.user-profile-popover-bottom-row hr.user-popover__bottom-row-hr');
        report.push(`popover bottom-row hr colour winner: ${who(hr, ['border-color', 'border-top-color', 'border-top', 'border'])}; the "&.user-popover__bottom-row-hr" rule nested under the content hr never matches it (${REL.popover}:152)`);
        expect(win(hr, ['border-color', 'border-top-color', 'border-top', 'border'])).toBe('var(--sp-divider)');
    });

    test('custom status: 14 caption wins', async () => {
        const box = await renderPopover();
        const custom = box.querySelector('.user-popover__custom-status');
        if (!custom) {
            throw new Error('custom status not rendered');
        }
        expect(computed(custom, ['color'])).toBe('var(--sp-text-caption)');
        expect(computed(custom, ['font-size'])).toBe('var(--sp-font-size-14)');
    });

    test('local time: 14 caption wins (when the timezone row renders)', async () => {
        const time = (await renderPopover()).querySelector('.user-popover__time-status-container .user-popover__subtitle-text');
        if (time) {
            expect(computed(time, ['color'])).toBe('var(--sp-text-caption)');
            expect(computed(time, ['font-size'])).toBe('var(--sp-font-size-14)');
        } else {
            report.push('popover: timezone row not rendered in jsdom (time checked from the compiled sheet only)');
        }
    });

    test('email icon: tertiary wins', async () => {
        const box = await renderPopover();
        const icon = box.querySelector('.user-profile-popover__email i.icon-email-outline');
        if (icon) {
            expect(computed(icon, ['color'])).toBe('var(--sp-text-tertiary)');
        } else {
            report.push('popover: email row not rendered (icon checked from the compiled sheet only)');
        }
    });

    test('action icon buttons use the shared .btn.btn-icon.btn-sm: 32 high, radius 4', async () => {
        const box = await renderPopover();
        let btns = Array.from(box.querySelectorAll('.user-popover__bottom-row-end .btn.btn-sm'));
        if (!btns.length) {
            // ProfilePopoverAddToChannel renders `btn btn-icon btn-sm`; add it when permissions hide it in jsdom.
            q(box, '.user-popover__bottom-row-end').insertAdjacentHTML('beforeend', '<button class="btn btn-icon btn-sm" id="add"><i class="icon icon-account-plus-outline"></i></button>');
            btns = [q(box, '#add')];
            report.push('popover: no .btn-sm rendered in jsdom; the add-to-channel markup was injected');
        }
        for (const b of btns) {
            report.push(`popover action ${b.className}: height ${who(b, ['height'])}; radius ${who(b, ['border-radius'])}`);
            expect(win(b, ['height'])).toMatch(/^(32px|var\(--sp-control-height-32\))$/);
            expect(win(b, ['border-radius'])).toBe('var(--sp-radius-4)');
            expect(topHit(b, ['height'])?.sheet).toBe('styles.scss');
            expect(cascade(b, ['height', 'border-radius']).filter((h) => h.sheet === 'profile_popover.scss')).toEqual([]);
        }
    });

    test('the Message button is the compass-ui Button, not the shared .btn-sm (reported)', async () => {
        const box = await renderPopover();
        const row = box.querySelector('.user-popover__bottom-row-container');
        const message = row ? Array.from(row.querySelectorAll('button')).find((b) => (/Message/).test(b.textContent ?? '')) : undefined;
        if (message) {
            report.push(`popover Message button classes: "${message.className}" (btn-sm: ${message.classList.contains('btn-sm')}); its size comes from compass-ui Button.css, not _buttons.scss`);
            expect(message.tagName).toBe('BUTTON');
        } else {
            report.push('popover: Message button not rendered in jsdom');
        }
    });
});

const mockUser = TestHelper.getUserMock({id: 'user_id', username: 'testuser', first_name: 'Test', last_name: 'User', nickname: 'Test User', remote_id: ''}) as UserProfile;
const member: ChannelMember = {
    user: mockUser,
    membership: TestHelper.getChannelMembershipMock({channel_id: 'channel_id', user_id: 'user_id', roles: 'channel_user', scheme_user: true, scheme_admin: false}),
    status: 'online',
    displayName: 'Test User',
};
const channelProp = TestHelper.getChannelMock({id: 'channel_id', name: 'test-channel', type: 'O' as ChannelType, team_id: 'team_id'});

// The members list as channel_members_rhs.tsx nests it inside the RHS.
async function renderRow(editing = true): Promise<HTMLElement> {
    const {container} = renderWithContext(
        React.createElement('div', {id: 'sidebar-right', className: 'sidebar--right'},
            React.createElement('div', {className: 'sidebar-right__body channel-members-rhs'},
                React.createElement('div', {className: 'channel-members-rhs__members-container'},
                    React.createElement(Member, {
                        channel: channelProp,
                        member,
                        index: 0,
                        totalUsers: 5,
                        editing,
                        actions: {openDirectMessage: jest.fn(), fetchRemoteClusterInfo: jest.fn()},
                    })))),
        {entities: {sharedChannels: {remotesByRemoteId: {}}}} as DeepPartial<GlobalState>,
    );
    await act(async () => {
        await Promise.resolve();
    });
    return q(container, '.channel-members-rhs__member');
}

describe('3b.4.36 cascade: rendered ChannelMembersRHS rows', () => {
    test('row: 40 high, padding 0 16px, radius 4 win', async () => {
        const row = await renderRow();
        expect(win(row, ['height'])).toMatch(/^(40px|var\(--sp-control-height-40\))$/);
        expect(win(row, ['padding'])).toBe('0 16px');
        expect(win(row, ['border-radius'])).toBe('var(--sp-radius-4)');
        expect(win(row, BG)).toBeUndefined();
    });

    test('row hover: --sp-hover wins the background', async () => {
        const row = await renderRow();
        withState(row, 'is-hover', () => {
            expect(win(row, BG)).toBe('var(--sp-hover)');
        });
    });

    test('row hover: the untouched color-mix line sets only --status-badge-bg, so it does not override --sp-hover (ring/fill mismatch reported)', async () => {
        const row = await renderRow();
        withState(row, 'is-hover', () => {
            const ring = win(row, ['--status-badge-bg']);
            expect(ring).toBe('color-mix(in srgb, var(--center-channel-color) 8%, var(--center-channel-bg))');
            expect(cascade(row, BG).every((h) => !(/color-mix/).test(h.value))).toBe(true);
            report.push(`members row hover: --status-badge-bg is "${ring}" (8% of the centre colour, banned vars) while the row fill is --sp-hover (4%): the status ring around the avatar badge no longer matches the hovered row (${REL.members}:55)`);
        });
    });

    test('row hover keeps the name caption and the username tertiary (the row colour does not leak)', async () => {
        const row = await renderRow();
        withState(row, 'is-hover', () => {
            expect(computed(q(row, '.channel-members-rhs__display-name'), ['color'])).toBe('var(--sp-text-caption)');
            const user = row.querySelector('.channel-members-rhs__username');
            if (user) {
                expect(computed(user, ['color'])).toBe('var(--sp-text-tertiary)');
            }
        });
    });

    test('name: 14/500 caption win', async () => {
        const name = q(await renderRow(), '.channel-members-rhs__display-name');
        expect(computed(name, ['color'])).toBe('var(--sp-text-caption)');
        expect(computed(name, ['font-size'])).toBe('var(--sp-font-size-14)');
        expect(computed(name, ['font-weight'])).toBe('var(--sp-font-weight-500)');
    });

    test('username: 12 tertiary win', async () => {
        const user = q(await renderRow(), '.channel-members-rhs__username');
        expect(computed(user, ['color'])).toBe('var(--sp-text-tertiary)');
        expect(computed(user, ['font-size'])).toBe('var(--sp-font-size-12)');
    });

    test('negative: no username line when the display name is the username', async () => {
        const saved = member.displayName;
        member.displayName = mockUser.username;
        try {
            const row = await renderRow();
            expect(row.querySelector('.channel-members-rhs__username')).toBeNull();
        } finally {
            member.displayName = saved;
        }
    });

    test('role chooser: 28 high, radius 4 win; hover --sp-ghost-hover; open keeps the primary tint', async () => {
        const row = await renderRow(true);
        const chooser = q(row, '.channel-members-rhs__role-chooser');
        expect(chooser.classList.contains('editing')).toBe(true);
        let menu = chooser.querySelector('.MenuWrapper');
        if (!menu) {
            chooser.insertAdjacentHTML('beforeend', '<div class="MenuWrapper"><button class="dropdown-toggle theme color--link style--none"><span>Member </span></button></div>');
            menu = q(chooser, '.MenuWrapper');
            report.push('members: ChannelMembersDropdown renders no MenuWrapper without permissions in jsdom; its markup was injected');
        }
        expect(win(menu, ['height'])).toMatch(/^(28px|var\(--sp-[\w-]*28\))$/);
        expect(win(menu, ['border-radius'])).toBe('var(--sp-radius-4)');
        report.push(`members role chooser font: ${who(menu, ['font-size'])}; padding ${who(menu, ['padding'])}`);
        withState(menu, 'is-hover', () => {
            expect(win(menu!, BG)).toBe('var(--sp-ghost-hover)');
        });
        menu.classList.add('MenuWrapper--open');
        withState(menu, 'is-hover', () => {
            expect(win(menu!, BG)).toBe('rgba(var(--button-bg-rgb), 0.16)');
        });
        menu.classList.remove('MenuWrapper--open');
    });

    test('boundary: role chooser hidden when not editing', async () => {
        const chooser = q(await renderRow(false), '.channel-members-rhs__role-chooser');
        expect(win(chooser, ['display'])).toBe('none');
        chooser.classList.add('editing');
        expect(win(chooser, ['display'])).toBe('block');
    });

    test('separators: 12/600 tertiary win (first and later)', () => {
        document.body.insertAdjacentHTML('beforeend',
            '<div class="sidebar-right__body channel-members-rhs" id="sep-host"><div class="channel-members-rhs__members-container">' +
            '<div class="channel-members-rhs__member-list-separator channel-members-rhs__member-list-separator--first" id="sep1">CHANNEL ADMINS</div>' +
            '<div class="channel-members-rhs__member-list-separator" id="sep2">MEMBERS</div></div></div>');
        try {
            for (const id of ['#sep1', '#sep2']) {
                const sep = q(document, id);
                expect(computed(sep, ['color'])).toBe('var(--sp-text-tertiary)');
                expect(computed(sep, ['font-size'])).toBe('var(--sp-font-size-12)');
                expect(computed(sep, ['font-weight'])).toBe('var(--sp-font-weight-600)');
            }
            expect(win(q(document, '#sep1'), ['margin-top'])).toBe('0px');
        } finally {
            document.getElementById('sep-host')?.remove();
        }
    });
});

describe('3b.4.36 cascade: members search is the shared input widget', () => {
    async function renderSearch(terms = ''): Promise<HTMLElement> {
        const {container} = renderWithContext(React.createElement(SearchBar, {terms, onInput: jest.fn()}));
        await act(async () => {
            await Promise.resolve();
        });
        return container as HTMLElement;
    }

    test('renders the widget markup: .Input_container > .Input_fieldset > .Input_wrapper > input.Input', async () => {
        const root = await renderSearch();
        const input = q(root, '[data-testid="channel-member-rhs-search"]');
        expect(input.tagName).toBe('INPUT');
        expect(input.classList.contains('Input')).toBe(true);
        expect(input.closest('.Input_wrapper')).not.toBeNull();
        expect(input.closest('.Input_fieldset')).not.toBeNull();
        expect(input.closest('.Input_container')).not.toBeNull();
    });

    test('the widget rules win: 1px --sp-border, radius 4, transparent; focus-within --sp-focus; 14px caption text', async () => {
        const root = await renderSearch();
        const fieldset = q(root, '.Input_fieldset');
        const input = q(root, 'input.Input');
        expect(win(fieldset, BORDER)).toBe('1px solid var(--sp-border)');
        expect(win(fieldset, ['border-radius'])).toBe('var(--sp-radius-4)');
        expect(win(fieldset, BG)).toBe('transparent');
        expect(topHit(fieldset, BORDER)?.sheet).toBe('input.scss');
        withState(fieldset, 'is-focus-within', () => {
            expect(win(fieldset, ['border-color'])).toBe('var(--sp-focus)');
        });
        expect(win(input, ['font-size'])).toBe('var(--sp-font-size-14)');
        expect(win(input, ['color'])).toBe('var(--sp-text-caption)');
        expect(win(input, ['height'])).toMatch(/--sp-control-height-(32|40)/);
        report.push(`members search input height: ${who(input, ['height'])}`);
    });

    test('no members-RHS sheet rule reaches the search widget', async () => {
        const root = await renderSearch('abc');
        for (const el of Array.from(root.querySelectorAll('*'))) {
            const hits = cascade(el, ['height', 'border', 'border-color', 'background', 'background-color', 'color', 'font-size']);
            expect(hits.filter((h) => h.sheet === 'channel_members_rhs.scss').map((h) => h.selector)).toEqual([]);
        }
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

describe('3b.4.36 contrast', () => {
    afterAll(() => {
        console.log(`3b.4.36 measured contrast (secondary/tertiary reported, not asserted):\n${measured.join('\n')}`);
    });

    test('token mapping assumed by the maths', () => {
        expect(rootTokens['--sp-text-base-rgb']).toBe('var(--center-channel-color-rgb)');
        expect(themeBlock('light')['--sp-popup']).toMatch(/^#[0-9a-f]{6}$/i);
        expect(themeBlock('dark')['--sp-popup']).toMatch(/^#[0-9a-f]{6}$/i);
    });

    test.each(BUILT_IN)('%s: popover name (content) and custom status / time (caption) are at least 4.5:1 on the popup', (name, mode) => {
        const t = Preferences.THEMES[name];
        const bg = hexRgb(themeBlock(mode)['--sp-popup']);
        const text = hexRgb(t.centerChannelColor);
        expect(contrast(over(text, textAlpha('--sp-text-content'), bg), bg)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(over(text, textAlpha('--sp-text-caption'), bg), bg)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(BUILT_IN)('%s: members name (caption) is at least 4.5:1 on the panel and on a hovered row', (name) => {
        const t = Preferences.THEMES[name];
        const text = hexRgb(t.centerChannelColor);
        const panel = hexRgb(t.centerChannelBg);
        const hover = over(text, textAlpha('--sp-hover'), panel);
        expect(contrast(over(text, textAlpha('--sp-text-caption'), panel), panel)).toBeGreaterThanOrEqual(4.5);
        expect(contrast(over(text, textAlpha('--sp-text-caption'), hover), hover)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(BUILT_IN)('%s: secondary and tertiary text (reported)', (name, mode) => {
        const t = Preferences.THEMES[name];
        const text = hexRgb(t.centerChannelColor);
        const popup = hexRgb(themeBlock(mode)['--sp-popup']);
        const panel = hexRgb(t.centerChannelBg);
        const c = (token: string, bg: RGB) => contrast(over(text, textAlpha(token), bg), bg);
        measured.push(`${name}: popover secondary ${c('--sp-text-secondary', popup).toFixed(2)}:1, tertiary ${c('--sp-text-tertiary', popup).toFixed(2)}:1; ` +
            `members tertiary ${c('--sp-text-tertiary', panel).toFixed(2)}:1 on the panel`);
        expect(c('--sp-text-secondary', popup)).toBeGreaterThan(c('--sp-text-tertiary', popup));
    });

    test.each(BUILT_IN)('%s: hovered-row status ring (8%% centre mix) vs the row fill (--sp-hover) (reported)', (name) => {
        const t = Preferences.THEMES[name];
        const text = hexRgb(t.centerChannelColor);
        const panel = hexRgb(t.centerChannelBg);
        const ring = over(text, 0.08, panel);
        const fill = over(text, textAlpha('--sp-hover'), panel);
        const c = contrast(ring, fill);
        measured.push(`${name}: hovered member status ring vs row fill ${c.toFixed(3)}:1 (1.000 would be seamless)`);
        expect(c).toBeGreaterThanOrEqual(1);
    });
});
