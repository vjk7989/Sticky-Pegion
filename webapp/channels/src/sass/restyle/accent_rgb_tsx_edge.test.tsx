// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Container, Rule} from 'postcss';
import React from 'react';

import type {ChannelBookmark} from '@mattermost/types/channel_bookmarks';
import type {NotifyAdminRequest} from '@mattermost/types/cloud';

import {Preferences} from 'mattermost-redux/constants';

import BookmarkItemContent from 'components/channel_bookmarks/bookmark_item_content';
import LineLimiter from 'components/channel_info_rhs/components/linelimiter';
import {NotifyStatus, useGetNotifyAdmin} from 'components/common/hooks/useGetNotifyAdmin';
import NotifyAdminCTA from 'components/notify_admin_cta/notify_admin_cta';
import Completed from 'components/onboarding_tasklist/onboarding_tasklist_completed';
import {StyledCheckIcon} from 'components/post_priority/post_priority_picker_item';

import {renderWithContext} from 'tests/react_testing_utils';

import {compileScss, declsFor} from './sp_scss_test_utils';

// Edge tests for two finished sweeps that move primary-blue TEXT to --sp-link (ADR-067):
//   3b.8.3  scss, the rgb(var(--button-bg-rgb)) / rgba(..., 1) form, plus the platform footer pagination;
//   3b.8.5  styled-components strings in TSX.
// Written from the diff and the acceptance criteria only.

jest.mock('components/channel_bookmarks/bookmark_dot_menu', () => ({
    __esModule: true,
    default: () => null,
}));

jest.mock('components/common/hooks/useGetNotifyAdmin', () => ({
    ...jest.requireActual('components/common/hooks/useGetNotifyAdmin'),
    useGetNotifyAdmin: jest.fn(),
}));

jest.mock('@mattermost/shared/utils/user_agent', () => ({
    ...jest.requireActual('@mattermost/shared/utils/user_agent'),
    isDesktopApp: jest.fn(() => false),
}));

jest.mock('mattermost-redux/actions/admin', () => ({
    ...jest.requireActual('mattermost-redux/actions/admin'),
    getPrevTrialLicense: () => ({type: 'MOCK_GET_PREV_TRIAL_LICENSE'}),
}));

jest.mock('components/common/hooks/useOpenStartTrialFormModal', () => ({
    __esModule: true,
    default: () => jest.fn(),
}));

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const compDir = path.join(srcDir, 'components');
const platformDir = path.join(webappRoot, 'platform', 'components', 'src');

const LINK = 'var(--sp-link)';
const SWEPT = 'color: var(--sp-link); // ADR-067';
const norm = (s: string) => s.replace(/\s+/g, '');
const LONG = 'long text';
const SHORT = 'short';

// =========================================================================================================
// The guards under test are unexported consts in test files. Read each pattern from its source, so these
// tests exercise the real guard and not a copy.
// =========================================================================================================

const SCSS_GUARD_FILE = path.join(sassDir, 'accent_text_guard.test.ts');
const TSX_GUARD_FILE = path.join(sassDir, 'restyle', 'accent_text_sweep_edge.test.ts');

function regexFromSource(file: string, name: string): RegExp {
    const m = new RegExp(`const ${name} = \\/(.+)\\/([a-z]*);`).exec(fs.readFileSync(file, 'utf8'));
    if (!m) {
        throw new Error(`${name} not found in ${file}`);
    }
    return new RegExp(m[1], m[2]);
}

const SCSS_GUARD = regexFromSource(SCSS_GUARD_FILE, 'FILL_AS_TEXT');
const TSX_GUARD = regexFromSource(TSX_GUARD_FILE, 'TSX_FILL_AS_TEXT');

function scssFiles(dir: string): string[] {
    return fs.readdirSync(dir, {withFileTypes: true}).flatMap((e) => {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            return e.name === 'node_modules' ? [] : scssFiles(p);
        }
        return e.name.endsWith('.scss') ? [p] : [];
    });
}

// =========================================================================================================
// 3b.8.3 inlined fixture (git diff HEAD -U3 headers + the -/+ lines). Not read from git at test time.
// lines: newline count of the file, which the same-line rule says must not change.
// =========================================================================================================

type Hunk = {oldStart: number; oldCount: number; newStart: number; newCount: number; line: number; before: string; after: string};
type FileFix = {file: string; lines: number; hunks: Hunk[]};

const RGB = '        color: rgb(var(--button-bg-rgb));';
const h = (start: number, line: number, before: string, indent: number): Hunk => ({
    oldStart: start,
    oldCount: 7,
    newStart: start,
    newCount: 7,
    line,
    before,
    after: `${' '.repeat(indent)}${SWEPT}`,
});

const SCSS_FIXTURE: FileFix[] = [
    {
        file: 'channels/src/sass/components/_buttons.scss',
        lines: 493,
        hunks: [
            h(73, 76, '            color: rgba(var(--button-bg-rgb), 1);', 12),
            h(209, 212, RGB, 8),
            h(230, 233, `    ${RGB}`, 12),
            h(395, 398, RGB, 8),
        ],
    },
    {file: 'channels/src/components/advanced_text_editor/advanced_text_editor.scss', lines: 468, hunks: [h(249, 252, RGB, 8)]},
    {
        file: 'channels/src/components/burn_on_read/burn_on_read_label.scss',
        lines: 57,

        // One merged hunk holding both edits: -47,11 +47,11.
        hunks: [
            {...h(47, 50, RGB, 8), oldCount: 11, newCount: 11},
            {...h(47, 55, RGB, 8), oldCount: 11, newCount: 11},
        ],
    },
    {file: 'channels/src/components/channel_bookmarks/channel_bookmarks.scss', lines: 147, hunks: [h(39, 42, RGB, 8), h(70, 73, RGB, 8)]},
    {
        file: 'channels/src/components/post_view/post_attachment_opengraph/post_attachment_opengraph.scss',
        lines: 201,
        hunks: [h(69, 72, '            color: rgba(var(--button-bg-rgb), 1);', 12)],
    },
    {file: 'channels/src/plugins/call_button/call_button.scss', lines: 139, hunks: [h(6, 9, RGB, 8), h(68, 71, `    ${RGB}`, 12)]},
    {file: 'platform/components/src/footer_pagination/footer_pagination.scss', lines: 83, hunks: [h(14, 17, '    color: var(--button-bg);', 4)]},
];

// The AC list, verbatim.
const AC_SCSS_LINES: Record<string, number[]> = {
    'channels/src/sass/components/_buttons.scss': [76, 212, 233, 398],
    'channels/src/components/advanced_text_editor/advanced_text_editor.scss': [252],
    'channels/src/components/burn_on_read/burn_on_read_label.scss': [50, 55],
    'channels/src/components/channel_bookmarks/channel_bookmarks.scss': [42, 73],
    'channels/src/components/post_view/post_attachment_opengraph/post_attachment_opengraph.scss': [72],
    'channels/src/plugins/call_button/call_button.scss': [9, 71],
    'platform/components/src/footer_pagination/footer_pagination.scss': [17],
};

const readWeb = (rel: string) => fs.readFileSync(path.join(webappRoot, rel), 'utf8');
const linesOf = (rel: string) => readWeb(rel).split(/\r?\n/);
const indentOf = (s: string) => (/^ */).exec(s)![0].length;

describe('3b.8.3 edge: the AC lines read color: var(--sp-link); // ADR-067', () => {
    test.each(Object.entries(AC_SCSS_LINES).flatMap(([f, ls]) => ls.map((l) => [`${f}:${l}`, f, l] as [string, string, number])))('%s', (_, file, line) => {
        expect(linesOf(file)[line - 1].trim()).toBe(SWEPT);
    });

    test('the fixture covers exactly the AC lines', () => {
        const fromFixture = Object.fromEntries(SCSS_FIXTURE.map((f) => [f.file, f.hunks.map((x) => x.line)]));
        expect(fromFixture).toEqual(AC_SCSS_LINES);
    });

    test('every scss file holds no other line that the guard bans', () => {
        const hits = SCSS_FIXTURE.flatMap((f) => linesOf(f.file).map((l, i) => [`${f.file}:${i + 1}`, l] as const).filter(([, l]) => SCSS_GUARD.test(l)));
        expect(hits).toEqual([]);
    });
});

describe('3b.8.3 edge: same-line rule (inlined fixture)', () => {
    test.each(SCSS_FIXTURE.flatMap((f) => f.hunks.map((x) => [`${f.file} @@ -${x.oldStart},${x.oldCount} +${x.newStart},${x.newCount}`, x] as [string, Hunk])))('%s is -N +N at the same start', (_, x) => {
        expect(x.newCount).toBe(x.oldCount);
        expect(x.newStart).toBe(x.oldStart);
        expect(x.line).toBeGreaterThanOrEqual(x.newStart);
        expect(x.line).toBeLessThan(x.newStart + x.newCount);
    });

    test.each(SCSS_FIXTURE.map((f) => [f.file, f] as [string, FileFix]))('%s keeps its line count', (_, f) => {
        expect((readWeb(f.file).match(/\n/g) || []).length).toBe(f.lines);
    });

    test.each(SCSS_FIXTURE.flatMap((f) => f.hunks.map((x) => [`${f.file}:${x.line}`, f.file, x] as [string, string, Hunk])))('%s: edited in place, indent kept', (_, file, x) => {
        const now = linesOf(file)[x.line - 1];
        expect(now).toBe(x.after);
        expect(indentOf(now)).toBe(indentOf(x.before));
    });

    test.each(SCSS_FIXTURE.flatMap((f) => f.hunks.map((x) => [`${f.file}:${x.line}`, x] as [string, Hunk])))('%s: the old line is one the guard bans', (_, x) => {
        expect(SCSS_GUARD.test(x.before)).toBe(true);
        expect(SCSS_GUARD.test(x.after)).toBe(false);
    });
});

// =========================================================================================================
// 3b.8.5 source lines (read from the working tree; the AC pins file:line).
// =========================================================================================================

const TSX = {
    secure: 'components/admin_console/secure_connections/secure_connection_detail.tsx',
    linelimiter: 'components/channel_info_rhs/components/linelimiter.tsx',
    onboarding: 'components/onboarding_tasklist/onboarding_tasklist_completed.tsx',
    priority: 'components/post_priority/post_priority_picker_item.tsx',
    notify: 'components/notify_admin_cta/notify_admin_cta.tsx',
    bookmark: 'components/channel_bookmarks/bookmark_item_content.tsx',
};
const srcLine = (rel: string, n: number) => fs.readFileSync(path.join(srcDir, rel), 'utf8').split(/\r?\n/)[n - 1].trim();

describe('3b.8.5 edge: the AC source lines', () => {
    test.each([
        [TSX.secure, 395, 'color: var(--sp-link);'],
        [TSX.linelimiter, 81, 'color: var(--sp-link);'],
        [TSX.onboarding, 107, 'color: var(--sp-link) !important;'],
        [TSX.priority, 41, 'color: var(--sp-link);'],
        // eslint-disable-next-line no-template-curly-in-string
        [TSX.notify, 24, "color: ${(props: any) => (props.notified ? 'var(--online-indicator)' : 'var(--sp-link)')};"],
        [TSX.bookmark, 288, 'color: var(--sp-link) !important;'],
        [TSX.bookmark, 291, 'color: var(--sp-link);'],
        [TSX.bookmark, 295, 'color: var(--sp-link);'],
    ])('%s:%i', (file, n, want) => {
        expect(srcLine(file, n)).toBe(want);
    });

    test.each([
        [TSX.secure, 392, 'border-bottom: 2px solid var(--button-bg);'],
        [TSX.linelimiter, 80, 'background-color: var(--center-channel-bg);'],
        [TSX.onboarding, 106, 'background: none !important;'],
        [TSX.bookmark, 287, 'background: rgba(var(--button-bg-rgb), 0.08);'],
    ])('borders and fills untouched: %s:%i', (file, n, want) => {
        expect(srcLine(file, n)).toBe(want);
    });

    test('no swept TSX file still holds the invalid rgb(var(--button-bg))', () => {
        const hits = Object.values(TSX).filter((f) => norm(fs.readFileSync(path.join(srcDir, f), 'utf8')).includes('rgb(var(--button-bg))'));
        expect(hits).toEqual([]);
    });

    test('the TSX guard finds nothing in the six swept files', () => {
        const hits = Object.values(TSX).flatMap((f) => fs.readFileSync(path.join(srcDir, f), 'utf8').split(/\r?\n/).
            map((l, i) => [`${f}:${i + 1}`, l] as const).filter(([, l]) => TSX_GUARD.test(l)));
        expect(hits).toEqual([]);
    });
});

// =========================================================================================================
// 4. Guard robustness: both guards, planted cases.
// =========================================================================================================

describe('guard robustness: scss guard (accent_text_guard)', () => {
    test.each([
        ['rgb no alpha', 'color: rgb(var(--button-bg-rgb));'],
        ['rgba alpha 1', 'color: rgba(var(--button-bg-rgb), 1);'],
        ['rgba alpha 1.0', 'color: rgba(var(--button-bg-rgb), 1.0);'],
        ['rgba alpha 1.00', 'color: rgba(var(--button-bg-rgb), 1.00);'],
        ['uppercase property and function', 'COLOR: RGB(var(--button-bg-rgb));'],
        ['uppercase rgba, alpha 1.0', 'Color: RGBA(var(--button-bg-rgb), 1.0);'],
        ['internal spacing', 'color :  rgb(  var(  --button-bg-rgb  )  ) ;'],
        ['internal spacing, alpha 1', 'color: rgba( var( --button-bg-rgb ) ,  1  );'],
        ['!important kept', '    color: rgb(var(--button-bg-rgb)) !important;'],
        ['trailing comment', '    color: rgba(var(--button-bg-rgb), 1); // was'],
        ['var(--button-bg) (the old footer_pagination line)', '    color: var(--button-bg);'],
        ['uppercase var() of the fill', 'COLOR: VAR(--button-bg);'],
        ['var with fallback', 'color: var(--button-bg, #1c58d9);'],
        ['rgba alpha 100% (opaque, same as 1)', 'color: rgba(var(--button-bg-rgb), 100%);'],
    ])('catches %s', (_, line) => {
        expect(SCSS_GUARD.test(line)).toBe(true);
    });

    test.each([
        ['alpha 0.88 (add_to_channels.scss:38)', 'color: rgba(var(--button-bg-rgb), 0.88);'],
        ['alpha 0.99, just below 1', 'color: rgba(var(--button-bg-rgb), 0.99);'],
        ['alpha .5 without a leading zero', 'color: rgba(var(--button-bg-rgb), .5);'],
        ['alpha 0', 'color: rgba(var(--button-bg-rgb), 0);'],
        ['background-color', 'background-color: rgb(var(--button-bg-rgb));'],
        ['background-color alpha 1', 'background-color: rgba(var(--button-bg-rgb), 1);'],
        ['border-bottom', 'border-bottom: 2px solid rgb(var(--button-bg-rgb));'],
        ['border-bottom var', 'border-bottom: 2px solid var(--button-bg);'],
        ['JSX color= prop', "color='var(--button-bg)'"],
        ['JSX color={} prop', "color={'rgb(var(--button-bg-rgb))'}"],
        ['the swept line', SWEPT],
        ['a commented-out old line', '// color: rgb(var(--button-bg-rgb));'],
        ['the button-color channel', 'color: rgb(var(--button-color-rgb));'],
    ])('ignores %s', (_, line) => {
        expect(SCSS_GUARD.test(line)).toBe(false);
    });

    test('the guard source scans platform/components/src as well as channels/src', () => {
        const src = fs.readFileSync(SCSS_GUARD_FILE, 'utf8');
        const m = (/const PLATFORM = path\.resolve\(__dirname, '([^']+)'\);/).exec(src);
        expect(m).not.toBeNull();
        expect(path.resolve(path.dirname(SCSS_GUARD_FILE), m![1])).toBe(platformDir);
        expect(src).toMatch(/for \(const file of \[\.\.\.scssFiles\(SRC\), \.\.\.scssFiles\(PLATFORM\)\]\)/);
    });

    test('its platform file list includes footer_pagination.scss', () => {
        const rel = scssFiles(platformDir).map((f) => path.relative(platformDir, f).replace(/\\/g, '/'));
        expect(rel).toContain('footer_pagination/footer_pagination.scss');
    });

    test('a planted old footer line would be caught where the guard reads it', () => {
        const planted = linesOf('platform/components/src/footer_pagination/footer_pagination.scss').map((l, i) => (i === 16 ? '    color: var(--button-bg);' : l));
        expect(planted.filter((l) => SCSS_GUARD.test(l))).toHaveLength(1);
    });
});

describe('guard robustness: TSX guard (accent_text_sweep_edge)', () => {
    test.each([
        ['var(--button-bg)', 'color: var(--button-bg);'],
        ['var(--sp-primary)', 'color: var(--sp-primary);'],
        ['invalid rgb(var(--button-bg))', '    color: rgb(var(--button-bg));'],
        ['rgb(var(--button-bg-rgb)) !important', '    color: rgb(var(--button-bg-rgb)) !important;'],
        ['rgba alpha 1', '    color: rgba(var(--button-bg-rgb), 1);'],
        ['rgba alpha 1.0', '    color: rgba(var(--button-bg-rgb), 1.0);'],
        ['uppercase property', '    COLOR: var(--button-bg);'],
        ['uppercase function', '    color: RGB(var(--button-bg-rgb));'],
        ['internal spacing', '    color :  rgb(  var(  --button-bg-rgb  )  ) ;'],
        ['internal spacing in var()', '    color: var( --button-bg );'],
        ['style object, quoted', "{color: 'var(--button-bg)'}"],
        ['var with fallback', '    color: var(--button-bg, #1c58d9);'],
        // eslint-disable-next-line no-template-curly-in-string
        ['interpolated ternary branch (the old notify_admin_cta line)', "    color: ${(props: any) => (props.notified ? 'var(--online-indicator)' : 'var(--button-bg)')};"],
    ])('catches %s', (_, line) => {
        expect(TSX_GUARD.test(line)).toBe(true);
    });

    test.each([
        ['alpha 0.88', '    color: rgba(var(--button-bg-rgb), 0.88);'],
        ['alpha 0.99', '    color: rgba(var(--button-bg-rgb), 0.99);'],
        ['background-color', '    background-color: var(--button-bg);'],
        ['background', '    background: rgba(var(--button-bg-rgb), 0.08);'],
        ['border-bottom', '    border-bottom: 2px solid var(--button-bg);'],
        ['border-color', '    border-color: var(--button-bg);'],
        ['JSX color= prop', "                color='var(--button-bg)'"],
        ['JSX color={} prop', "                color={'var(--button-bg)'}"],
        ['the new value', '    color: var(--sp-link) !important;'],
        // eslint-disable-next-line no-template-curly-in-string
        ['the online branch', "    color: ${(p) => (p.notified ? 'var(--online-indicator)' : 'var(--sp-link)')};"],
        ['a longer variable sharing the prefix', '    color: var(--button-bg-8);'],
        ['the button text variable', '    color: var(--button-color);'],
    ])('ignores %s', (_, line) => {
        expect(TSX_GUARD.test(line)).toBe(false);
    });
});

// =========================================================================================================
// 1. Compiled cascade and contrast, both themes. Resolver copied from bare_routes_dark_edge /
// accent_text_sweep_edge (unexported there).
// =========================================================================================================

function nodeModule(...parts: string[]): string {
    const found = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', ...parts)).find((p) => fs.existsSync(p));
    if (!found) {
        throw new Error(`${parts.join('/')} not found in node_modules`);
    }
    return found;
}

function compileBundle(): string {
    const sass = require(nodeModule('sass', 'sass.node.js'));
    const stylesPath = path.join(sassDir, 'styles.scss');
    const app = sass.compileString(fs.readFileSync(stylesPath, 'utf8').replace(/@import '~[^']+';/g, ''), {
        loadPaths: [sassDir, srcDir],
        url: new URL(`file:///${stylesPath.replace(/\\/g, '/')}`),
        quietDeps: true,
        logger: sass.Logger.silent,
    }).css;
    return [
        fs.readFileSync(nodeModule('bootstrap', 'dist', 'css', 'bootstrap.css'), 'utf8'),
        app,
        compileScss(path.join(compDir, 'advanced_text_editor', 'advanced_text_editor.scss')),
        compileScss(path.join(compDir, 'burn_on_read', 'burn_on_read_label.scss')),
        compileScss(path.join(compDir, 'channel_bookmarks', 'channel_bookmarks.scss')),
        compileScss(path.join(compDir, 'post_view', 'post_attachment_opengraph', 'post_attachment_opengraph.scss')),
        compileScss(path.join(srcDir, 'plugins', 'call_button', 'call_button.scss')),
        compileScss(path.join(platformDir, 'footer_pagination', 'footer_pagination.scss')),
    ].join('\n');
}

type Spec = [number, number, number];
const cmpSpec = (a: Spec, b: Spec) => (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2]);

function splitTop(s: string, sep: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')') {
            depth--;
        } else if (s[i] === sep && depth === 0) {
            out.push(s.slice(start, i));
            start = i + 1;
        }
    }
    out.push(s.slice(start));
    return out.map((x) => x.trim()).filter(Boolean);
}

function closeParen(s: string, open: number): number {
    let depth = 0;
    for (let i = open; i < s.length; i++) {
        if (s[i] === '(') {
            depth++;
        } else if (s[i] === ')' && --depth === 0) {
            return i;
        }
    }
    return s.length - 1;
}

function specificity(sel: string): Spec {
    const sp: Spec = [0, 0, 0];
    const ident = /^-?[_a-zA-Z\\][-_a-zA-Z0-9\\]*/;
    let i = 0;
    while (i < sel.length) {
        const ch = sel[i];
        const rest = (from: number) => (ident.exec(sel.slice(from))?.[0].length ?? 0);
        if (ch === '#') {
            sp[0]++;
            i += 1 + rest(i + 1);
        } else if (ch === '.') {
            sp[1]++;
            i += 1 + rest(i + 1);
        } else if (ch === '[') {
            sp[1]++;
            i = sel.indexOf(']', i) + 1;
        } else if (ch === ':' && sel[i + 1] === ':') {
            sp[2]++;
            i += 2 + rest(i + 2);
        } else if (ch === ':') {
            const name = ident.exec(sel.slice(i + 1))?.[0] ?? '';
            const end = i + 1 + name.length;
            if (sel[end] === '(') {
                const close = closeParen(sel, end);
                if (['is', 'not', 'has'].includes(name)) {
                    const best = splitTop(sel.slice(end + 1, close), ',').map(specificity).sort(cmpSpec).pop() ?? [0, 0, 0];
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
        } else if ((/[a-zA-Z*]/).test(ch)) {
            if (ch !== '*') {
                sp[2]++;
            }
            i += Math.max(1, rest(i));
        } else {
            i++;
        }
    }
    return sp;
}

// jsdom cannot put an element in :hover/:active/:focus; each becomes a marker class of the same specificity.
function forceable(sel: string): string {
    return sel.
        replace(/:focus-within(?![-\w])/g, '.pseudo-focus-within').
        replace(/:focus-visible(?![-\w])/g, '.pseudo-focus-visible').
        replace(/:focus(?![-\w])/g, '.pseudo-focus').
        replace(/:hover(?![-\w])/g, '.pseudo-hover').
        replace(/:active(?![-\w])/g, '.pseudo-active');
}

function mediaMatches(params: string, width: number): boolean {
    return params.split(',').some((query) => {
        const q = query.trim().toLowerCase();
        if ((/\bprint\b|\bnot\b/).test(q)) {
            return false;
        }
        return (q.match(/\([^)]*\)/g) || []).every((f) => {
            const m = (/^\((min|max)-width:\s*(\d+(?:\.\d+)?)px\)$/).exec(f);
            if (!m) {
                return false;
            }
            return m[1] === 'min' ? width >= Number(m[2]) : width <= Number(m[2]);
        });
    });
}

type Entry = {selectors: Array<{text: string; match: string; spec: Spec}>; media: string[]; decls: Array<{prop: string; value: string; important: boolean; order: number}>};

function parseSheet(css: string): Entry[] {
    const out: Entry[] = [];
    let order = 0;
    postcss.parse(css).walkRules((rule: Rule) => {
        const media: string[] = [];
        for (let n = rule.parent as Container | undefined; n && n.type !== 'root'; n = n.parent as Container | undefined) {
            if (n.type === 'atrule') {
                const at = n as AtRule;
                if (at.name.endsWith('keyframes') || at.name === 'supports') {
                    return;
                }
                if (at.name === 'media') {
                    media.push(at.params);
                }
            }
        }
        const decls: Entry['decls'] = [];
        rule.each((d) => {
            if (d.type === 'decl') {
                decls.push({prop: d.prop.toLowerCase(), value: d.value.replace(/\s+/g, ' ').trim(), important: Boolean(d.important), order: ++order});
            }
        });
        if (decls.length) {
            out.push({
                selectors: rule.selectors.map((s) => s.replace(/\s+/g, ' ').trim()).map((text) => ({text, match: forceable(text), spec: specificity(text)})),
                media,
                decls,
            });
        }
    });
    return out;
}

function longhands(prop: string, value: string): Array<[string, string]> {
    if (prop === 'background') {
        const color = splitTop(value, ' ').find((t) => (/^(var\(|rgba?\(|hsla?\(|#)/).test(t) || ['transparent', 'inherit', 'white', 'black', 'currentcolor', 'none'].includes(t.toLowerCase()));
        return [['background-color', color === 'none' || !color ? 'transparent' : color]];
    }
    return [[prop, value]];
}

type Winner = {value: string; selector: string};

const bundle = parseSheet(compileBundle());

function applied(el: Element, width = 1440): Record<string, Winner> {
    const won: Record<string, Winner & {spec: Spec; order: number; important: boolean}> = {};
    for (const entry of bundle) {
        if (!entry.media.every((m) => mediaMatches(m, width))) {
            continue;
        }
        let best: Entry['selectors'][number] | undefined;
        for (const sel of entry.selectors) {
            let ok = false;
            try {
                ok = el.matches(sel.match);
            } catch {
                ok = false;
            }
            if (ok && (!best || cmpSpec(sel.spec, best.spec) > 0)) {
                best = sel;
            }
        }
        if (!best) {
            continue;
        }
        for (const d of entry.decls) {
            for (const [prop, value] of longhands(d.prop, d.value)) {
                const cur = won[prop];
                const beats = !cur || (d.important && !cur.important) ||
                    (d.important === cur.important && (cmpSpec(best.spec, cur.spec) > 0 || (cmpSpec(best.spec, cur.spec) === 0 && d.order >= cur.order)));
                if (beats) {
                    won[prop] = {value, selector: best.text, spec: best.spec, order: d.order, important: d.important};
                }
            }
        }
    }
    return won;
}

function textColor(el: Element): Winner {
    for (let n: Element | null = el; n; n = n.parentElement) {
        const c = applied(n).color;
        if (c && !['inherit', 'unset'].includes(c.value.toLowerCase())) {
            return c;
        }
    }
    throw new Error('no color rule up to <html>');
}

type RGBt = [number, number, number];
type Mode = 'light' | 'dark';
type Theme = Record<string, string>;
type Paint = {rgb: RGBt; alpha: number};

const tokensCss = compileScss(path.join(sassDir, 'base', '_sp_tokens.scss'));

function hexRgb(hex: string): Paint {
    let x = hex.replace('#', '');
    if (x.length === 3 || x.length === 4) {
        x = x.split('').map((c) => c + c).join('');
    }
    const rgb = [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)) as RGBt;
    return {rgb, alpha: x.length === 8 ? parseInt(x.slice(6, 8), 16) / 255 : 1};
}

function luminance(rgb: RGBt): number {
    const [r, g, b] = rgb.map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
}

function contrast(a: RGBt, b: RGBt): number {
    const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
}

const over = (fg: Paint, back: RGBt) => fg.rgb.map((c, i) => (fg.alpha * c) + ((1 - fg.alpha) * back[i])) as RGBt;

function token(name: string, mode: Mode): string | undefined {
    for (const s of [`html[data-sp-theme="${mode}"]`, `html[data-sp-theme=${mode}]`, ':root']) {
        const d = declsFor(tokensCss, s).find((x) => x.prop === name);
        if (d) {
            return d.value;
        }
    }
    return undefined;
}

const themeKey = (name: string) => name.replace(/^--/, '').replace(/-([a-z])/g, (_, c) => c.toUpperCase());

function varRgb(name: string, t: Theme, mode: Mode): RGBt {
    const v = token(name, mode);
    if (v) {
        const ref = (/^var\((--[\w-]+)\)$/).exec(v);
        if (ref) {
            return varRgb(ref[1], t, mode);
        }
        const nums = (/^(\d+),\s*(\d+),\s*(\d+)$/).exec(v);
        if (nums) {
            return [Number(nums[1]), Number(nums[2]), Number(nums[3])];
        }
        throw new Error(`cannot resolve ${name}: ${v}`);
    }
    const key = themeKey(name.replace(/-rgb$/, ''));
    if (name.endsWith('-rgb') && t[key]) {
        return hexRgb(t[key]).rgb;
    }
    throw new Error(`cannot resolve ${name}`);
}

function resolve(value: string, t: Theme, mode: Mode): Paint {
    const v = value.trim().toLowerCase();
    if (v === 'white') {
        return {rgb: [255, 255, 255], alpha: 1};
    }
    if (v === 'black') {
        return {rgb: [0, 0, 0], alpha: 1};
    }
    if (['transparent', 'none', 'initial', 'unset'].includes(v)) {
        return {rgb: [0, 0, 0], alpha: 0};
    }
    if ((/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/).test(v)) {
        return hexRgb(v);
    }
    const ref = (/^var\((--[\w-]+)\s*(?:,\s*(.+))?\)$/).exec(v);
    if (ref) {
        const tok = token(ref[1], mode);
        if (tok) {
            return resolve(tok, t, mode);
        }
        const key = themeKey(ref[1]);
        if (t[key]) {
            return hexRgb(t[key]);
        }
        if (ref[2]) {
            return resolve(ref[2], t, mode);
        }
        throw new Error(`cannot resolve ${ref[1]}`);
    }
    const viaVar = (/^rgba?\(var\((--[\w-]+)\)(?:,\s*([\d.]+))?\)$/).exec(v);
    if (viaVar) {
        return {rgb: varRgb(viaVar[1], t, mode), alpha: viaVar[2] === undefined ? 1 : Number(viaVar[2])};
    }
    const fn = (/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)$/).exec(v);
    if (fn) {
        return {rgb: [Number(fn[1]), Number(fn[2]), Number(fn[3])], alpha: fn[4] === undefined ? 1 : Number(fn[4])};
    }
    throw new Error(`cannot resolve colour "${value}"`);
}

const THEMES = (['sticky_pigeon_light', 'sticky_pigeon_dark'] as const).map((k) => {
    const t = (Preferences.THEMES as unknown as Record<string, Theme>)[k];
    if (!t) {
        throw new Error(`${k} missing from Preferences.THEMES`);
    }
    return [k, t, k.endsWith('dark') ? 'dark' : 'light'] as [string, Theme, Mode];
});

function surface(el: Element, t: Theme, mode: Mode): RGBt {
    const layers: Paint[] = [];
    for (let n: Element | null = el; n; n = n.parentElement) {
        const w = applied(n)['background-color'];
        if (!w || w.value.toLowerCase() === 'inherit') {
            continue;
        }
        const p = resolve(w.value, t, mode);
        if (p.alpha === 0) {
            continue;
        }
        layers.push(p);
        if (p.alpha === 1) {
            break;
        }
    }
    let back: RGBt = layers.length && layers[layers.length - 1].alpha === 1 ? layers.pop()!.rgb : resolve('var(--sp-panel-bg)', t, mode).rgb;
    for (const l of layers.reverse()) {
        back = over(l, back);
    }
    return back;
}

// at: the swept line the element's colour comes from. keeps: the paired background that must still win.
type Case = {name: string; at: string; html: string; keeps: Record<string, string>};

const TINT8 = 'rgba(var(--button-bg-rgb), 0.08)';
const TINT16 = 'rgba(var(--button-bg-rgb), 0.16)';
const BUTTONS = 'channels/src/sass/components/_buttons.scss';

const CASES: Case[] = [
    {name: '.btn-icon active', at: `${BUTTONS}:76`, html: '<button class="btn btn-icon btn-force-active" data-k="t"><i class="icon icon-star"></i></button>', keeps: {'background-color': TINT8}},
    {name: '.btn-icon :active', at: `${BUTTONS}:76`, html: '<button class="btn btn-icon pseudo-active" data-k="t"></button>', keeps: {'background-color': TINT8}},
    {name: '.btn-link rest', at: `${BUTTONS}:212`, html: '<button class="btn btn-link" data-k="t">Link</button>', keeps: {'background-color': 'transparent'}},
    {name: '.btn-link hover', at: `${BUTTONS}:233`, html: '<button class="btn btn-link btn-force-hover" data-k="t">Link</button>', keeps: {'background-color': 'transparent'}},
    {name: '.btn-link :focus', at: `${BUTTONS}:233`, html: '<button class="btn btn-link pseudo-focus" data-k="t">Link</button>', keeps: {'background-color': 'transparent'}},
    {name: '.btn-link active', at: `${BUTTONS}:233`, html: '<button class="btn btn-link btn-force-active" data-k="t">Link</button>', keeps: {'background-color': 'transparent'}},
    {name: '.btn-link a (anchor)', at: `${BUTTONS}:212`, html: '<a class="btn btn-link" href="#" data-k="t">Link</a>', keeps: {}},
    {
        name: '.btn-quaternary rest (console role link)',
        at: `${BUTTONS}:398`,
        html: '<div class="admin-console__wrapper"><div class="admin-console"><button class="btn btn-quaternary" data-k="t">Edit</button></div></div>',
        keeps: {'background-color': 'transparent'},
    },
    {
        name: '.btn-quaternary hover (console role link)',
        at: `${BUTTONS}:398`,
        html: '<div class="admin-console__wrapper"><div class="admin-console"><button class="btn btn-quaternary btn-force-hover" data-k="t">Edit</button></div></div>',
        keeps: {'background-color': TINT8},
    },
    {
        name: '.btn-quaternary active (console role link)',
        at: `${BUTTONS}:398`,
        html: '<div class="admin-console__wrapper"><div class="admin-console"><button class="btn btn-quaternary btn-force-active" data-k="t">Edit</button></div></div>',
        keeps: {'background-color': 'rgb(var(--button-bg-rgb), 0.12)'},
    },
    {
        name: 'editor: active action button',
        at: 'channels/src/components/advanced_text_editor/advanced_text_editor.scss:252',
        html: '<div class="AdvancedTextEditor"><button class="AdvancedTextEditor__action-button AdvancedTextEditor__action-button--active" data-k="t"></button></div>',
        keeps: {'background-color': TINT8},
    },
    {
        name: 'bookmarks: menu button expanded',
        at: 'channels/src/components/channel_bookmarks/channel_bookmarks.scss:42',
        html: '<div class="channel-bookmarks-container"><button class="channelBookmarksMenuButton" aria-expanded="true" data-k="t">+</button></div>',
        keeps: {'background-color': TINT8},
    },
    {
        name: 'bookmarks: menu button :active',
        at: 'channels/src/components/channel_bookmarks/channel_bookmarks.scss:42',
        html: '<div class="channel-bookmarks-container"><button class="channelBookmarksMenuButton pseudo-active" data-k="t">+</button></div>',
        keeps: {'background-color': TINT8},
    },
    {
        name: 'bookmarks bar: labelled chip expanded',
        at: 'channels/src/components/channel_bookmarks/channel_bookmarks.scss:73',
        html: '<div class="channel-bookmarks-container"><button class="channelBookmarksBarMenuButton withLabel" aria-expanded="true" data-k="t">Add a bookmark</button></div>',
        keeps: {'background-color': TINT8},
    },
    {
        name: 'burn on read: close hover',
        at: 'channels/src/components/burn_on_read/burn_on_read_label.scss:50',
        html: '<div class="BurnOnReadLabel"><button class="BurnOnReadLabel__close pseudo-hover" data-k="t">x</button></div>',
        keeps: {'background-color': TINT8},
    },
    {
        name: 'burn on read: close active',
        at: 'channels/src/components/burn_on_read/burn_on_read_label.scss:55',
        html: '<div class="BurnOnReadLabel"><button class="BurnOnReadLabel__close pseudo-active" data-k="t">x</button></div>',
        keeps: {'background-color': TINT16},
    },
    {
        name: 'opengraph: remove button active',
        at: 'channels/src/components/post_view/post_attachment_opengraph/post_attachment_opengraph.scss:72',
        html: '<div class="post__body"><a class="PostAttachmentOpenGraph"><button class="remove-button pseudo-active" data-k="t">x</button></a></div>',
        keeps: {'background-color': TINT16},
    },
    {name: 'call button rest', at: 'channels/src/plugins/call_button/call_button.scss:9', html: '<div class="channel-header"><button class="call-button" data-k="t">Call</button></div>', keeps: {}},
    {
        name: 'call button hover',
        at: 'channels/src/plugins/call_button/call_button.scss:9',
        html: '<div class="channel-header"><button class="call-button pseudo-hover" data-k="t">Call</button></div>',
        keeps: {'background-color': TINT8},
    },
    {
        name: 'call button active',
        at: 'channels/src/plugins/call_button/call_button.scss:9',
        html: '<div class="channel-header"><button class="call-button active" data-k="t">Call</button></div>',
        keeps: {'background-color': TINT16},
    },
    {
        name: 'call button dropdown item',
        at: 'channels/src/plugins/call_button/call_button.scss:71',
        html: '<div class="Menu"><div class="MenuItem"><button class="call-button-dropdown" data-k="t">Start call</button></div></div>',
        keeps: {},
    },
    {
        name: 'footer pagination button',
        at: 'platform/components/src/footer_pagination/footer_pagination.scss:17',
        html: '<div class="footer-pagination"><div class="footer-pagination__button-container"><button class="footer-pagination__button-container__button" data-k="t">Next</button></div></div>',
        keeps: {'background-color': TINT8},
    },
    {
        name: 'footer pagination button hover',
        at: 'platform/components/src/footer_pagination/footer_pagination.scss:17',
        html: '<div class="footer-pagination"><div class="footer-pagination__button-container"><button class="footer-pagination__button-container__button pseudo-hover" data-k="t">Next</button></div></div>',
        keeps: {'background-color': 'rgba(var(--button-bg-rgb), 0.12)'},
    },
    {
        name: 'footer pagination button active',
        at: 'platform/components/src/footer_pagination/footer_pagination.scss:17',
        html: '<div class="footer-pagination"><div class="footer-pagination__button-container"><button class="footer-pagination__button-container__button pseudo-active" data-k="t">Next</button></div></div>',
        keeps: {'background-color': TINT16},
    },
];

function mount(html: string, mode: Mode): Record<string, Element> {
    document.documentElement.setAttribute('data-sp-theme', mode);
    document.body.className = 'app__body';
    document.body.innerHTML = `<div id="root"><div class="channel-view">${html}</div></div>`;
    const out: Record<string, Element> = {};
    document.querySelectorAll('[data-k]').forEach((e) => {
        out[e.getAttribute('data-k')!] = e;
    });
    return out;
}

afterEach(() => {
    document.body.innerHTML = '';
    document.body.className = '';
    document.documentElement.removeAttribute('data-sp-theme');
});

describe('3b.8.3 edge: compiled cascade and contrast, both themes', () => {
    test('every case points at an AC line', () => {
        const ac = new Set(Object.entries(AC_SCSS_LINES).flatMap(([f, ls]) => ls.map((l) => `${f}:${l}`)));
        expect(CASES.filter((c) => !ac.has(c.at)).map((c) => c.at)).toEqual([]);
    });

    describe.each(THEMES)('%s', (_, theme, mode) => {
        test.each(CASES.map((c) => [c.name, c] as [string, Case]))('%s: winning color is var(--sp-link)', (name, c) => {
            expect(textColor(mount(c.html, mode).t).value).toBe(LINK);
        });

        test.each(CASES.map((c) => [c.name, c] as [string, Case]))('%s: at least 4.5:1 on the painted surface', (name, c) => {
            const el = mount(c.html, mode).t;
            const fg = resolve(textColor(el).value, theme, mode);
            const back = surface(el, theme, mode);
            const ratio = contrast(over(fg, back), back);
            expect([name, Math.round(ratio * 100) / 100 >= 4.5]).toEqual([name, true]);
        });

        test.each(CASES.filter((c) => Object.keys(c.keeps).length).map((c) => [c.name, c] as [string, Case]))('%s: the paired background is untouched', (name, c) => {
            const won = applied(mount(c.html, mode).t);
            for (const [prop, value] of Object.entries(c.keeps)) {
                expect([prop, won[prop]?.value]).toEqual([prop, value]);
            }
        });
    });

    test('dark: --sp-link differs from --button-bg (else the sweep is a no-op there)', () => {
        const [, t, mode] = THEMES.find(([, , m]) => m === 'dark')!;
        expect(resolve(LINK, t, mode).rgb).not.toEqual(hexRgb(t.buttonBg).rgb);
    });

    test('negative control: the old rgb(var(--button-bg-rgb)) on the dark panel would not reach 4.5:1 for at least one theme', () => {
        const ratios = THEMES.map(([, t, mode]) => {
            const back = resolve('var(--sp-panel-bg)', t, mode).rgb;
            return contrast(over(resolve('rgb(var(--button-bg-rgb))', t, mode), back), back);
        });
        expect(Math.min(...ratios)).toBeLessThan(4.5);
    });
});

// =========================================================================================================
// 3. TSX consumers: render and read the styled-components sheet.
// =========================================================================================================

type ScRule = {selector: string; decls: Record<string, string>};

function scRules(): ScRule[] {
    const css = Array.from(document.querySelectorAll('style')).map((s) => s.textContent || '').join('\n');
    const out: ScRule[] = [];
    postcss.parse(css).walkRules((rule) => {
        const decls: Record<string, string> = {};
        rule.each((d) => {
            if (d.type === 'decl') {
                decls[d.prop.toLowerCase()] = norm(`${d.value}${d.important ? '!important' : ''}`);
            }
        });
        for (const s of rule.selectors) {
            out.push({selector: s.trim(), decls});
        }
    });
    return out;
}

// Rules whose selector the element matches (state pseudo-classes are not forced).
function rulesMatching(el: Element): ScRule[] {
    return scRules().filter((r) => {
        try {
            return el.matches(r.selector);
        } catch {
            return false;
        }
    });
}

// Rules that are about one generated class.
function rulesForClass(cls: string): ScRule[] {
    const re = new RegExp(`\\.${cls.replace(/[-\\^$*+?.()|[\]{}]/g, '\\$&')}(?![\\w-])`);
    return scRules().filter((r) => re.test(r.selector));
}

const allScCss = () => norm(Array.from(document.querySelectorAll('style')).map((s) => s.textContent || '').join('\n'));

const notifyHook = jest.mocked(useGetNotifyAdmin);
function setNotifyStatus(status: string) {
    notifyHook.mockReturnValue({
        btnText: () => ({id: 'x', defaultMessage: 'Notify admin'}),
        notifyAdmin: jest.fn(),
        notifyStatus: status,
    } as unknown as ReturnType<typeof useGetNotifyAdmin>);
}
const REQ: NotifyAdminRequest = {trial_notification: false, required_plan: 'professional', required_feature: 'x'};

const onboardingState = {
    entities: {
        admin: {prevTrialLicense: {IsLicensed: 'false'}},
        general: {license: {IsLicensed: 'false'}},
        cloud: {subscription: {product_id: 'prod_professional', is_free_trial: 'false', trial_end_at: 1}},
    },
};

const linkBookmark = {
    id: 'bm1',
    channel_id: 'c1',
    owner_id: 'u1',
    type: 'link',
    link_url: 'https://example.com/page',
    display_name: 'Example',
    sort_order: 0,
    create_at: 0,
    update_at: 0,
    delete_at: 0,
} as ChannelBookmark;

// The Chip is the nearest ancestor of the bookmark link whose class owns the active rule.
function chipClassOf(link: Element): string {
    for (let n: Element | null = link.parentElement; n; n = n.parentElement) {
        for (const c of Array.from(n.classList)) {
            if (rulesForClass(c).some((r) => (/ a$/).test(r.selector))) {
                return c;
            }
        }
    }
    throw new Error('no Chip class found');
}

function renderAllConsumers() {
    setNotifyStatus(NotifyStatus.NotStarted);
    renderWithContext(
        <BookmarkItemContent
            bookmark={linkBookmark}
            disableInteractions={false}
        />,
    );
    renderWithContext(<NotifyAdminCTA notifyRequestData={REQ}/>);
    renderWithContext(<StyledCheckIcon size={18}/>);
    renderWithContext(<Completed {...{dismissAction: jest.fn(), isCurrentUserSystemAdmin: true, isFirstAdmin: true}}/>, onboardingState);
}

describe('3b.8.5 edge: TSX consumers paint text with --sp-link', () => {
    let scrollSpy: jest.SpyInstance | undefined;

    afterEach(() => {
        scrollSpy?.mockRestore();
        scrollSpy = undefined;
    });

    test('bookmark_item_content: active link, icon text and icon are --sp-link; link keeps !important and the tint', () => {
        const {container} = renderWithContext(
            <BookmarkItemContent
                bookmark={linkBookmark}
                disableInteractions={false}
            />,
        );
        const link = container.querySelector('a, span[role="link"]');
        expect(link).not.toBeNull();
        const rules = rulesForClass(chipClassOf(link!));

        const activeA = rules.filter((r) => (/:active:not\(:has\(button:active\)\) a$/).test(r.selector));
        expect(activeA.map((r) => r.decls.color)).toEqual([norm('var(--sp-link) !important')]);
        expect(activeA.map((r) => r.decls.background)).toEqual([norm(TINT8)]);

        expect(rules.filter((r) => (/:active:not\(:has\(button:active\)\) a \.icon__text$/).test(r.selector)).map((r) => r.decls.color)).toEqual([LINK]);
        expect(rules.filter((r) => (/:active:not\(:has\(button:active\)\) a \.icon$/).test(r.selector)).map((r) => r.decls.color)).toEqual([LINK]);
        expect(rules.map((r) => r.decls.color).filter(Boolean).some((c) => c.includes('button-bg'))).toBe(false);
    });

    test('bookmark_item_content with disableInteractions: no active block at all, so no --sp-link rule', () => {
        const {container} = renderWithContext(
            <BookmarkItemContent
                bookmark={linkBookmark}
                disableInteractions={true}
            />,
        );
        const link = container.querySelector('a, span[role="link"]')!;
        let chip: Element | null = link.parentElement;
        while (chip && !chip.className) {
            chip = chip.parentElement;
        }
        const own = Array.from(chip!.classList).flatMap((c) => rulesForClass(c));
        expect(own.some((r) => r.decls.color === LINK || r.decls.color === norm('var(--sp-link) !important'))).toBe(false);
    });

    test.each([
        ['without ctaText (title + button)', {}],
        ['with ctaText (button only)', {ctaText: 'Notify'}],
    ])('notify_admin_cta %s, not notified: --sp-link', (_, extra) => {
        setNotifyStatus(NotifyStatus.NotStarted);
        const {container} = renderWithContext(
            <NotifyAdminCTA
                notifyRequestData={REQ}
                {...extra}
            />,
        );
        const btn = container.querySelector('#notify_admin_cta')!;
        expect(rulesMatching(btn).map((r) => r.decls.color).filter(Boolean)).toEqual([LINK]);
        expect(btn.hasAttribute('notified')).toBe(false);
    });

    test.each([
        ['without ctaText (title + button)', {}],
        ['with ctaText (button only)', {ctaText: 'Notify'}],
    ])('notify_admin_cta %s, notified: the other ternary branch, --online-indicator', (_, extra) => {
        setNotifyStatus(NotifyStatus.Success);
        const {container} = renderWithContext(
            <NotifyAdminCTA
                notifyRequestData={REQ}
                {...extra}
            />,
        );
        const btn = container.querySelector('#notify_admin_cta')!;
        expect(rulesMatching(btn).map((r) => r.decls.color).filter(Boolean)).toEqual(['var(--online-indicator)']);
    });

    test('notify_admin_cta AlreadyComplete (disabled) still uses --sp-link, not the fill', () => {
        setNotifyStatus(NotifyStatus.AlreadyComplete);
        const {container} = renderWithContext(<NotifyAdminCTA notifyRequestData={REQ}/>);
        const btn = container.querySelector('#notify_admin_cta')!;
        expect(btn).toBeDisabled();
        expect(rulesMatching(btn).map((r) => r.decls.color).filter(Boolean)).toEqual([LINK]);
    });

    test('post_priority_picker_item StyledCheckIcon: --sp-link', () => {
        const {container} = renderWithContext(<StyledCheckIcon size={18}/>);
        const svg = container.querySelector('svg')!;
        expect(svg).not.toBeNull();
        expect(rulesMatching(svg).map((r) => r.decls.color).filter(Boolean)).toEqual([LINK]);
    });

    test('linelimiter toggle button: --sp-link text, --center-channel-bg fill', () => {
        scrollSpy = jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(500);
        const {container} = renderWithContext(
            <LineLimiter
                maxLines={1}
                lineHeight={20}
                moreText='more'
                lessText='less'
            >
                {LONG}
            </LineLimiter>,
        );
        const btn = container.querySelector('.LineLimiter__toggler');
        expect(btn).not.toBeNull();
        const rules = rulesMatching(btn!);
        expect(rules.map((r) => r.decls.color).filter(Boolean)).toEqual([LINK]);
        expect(rules.map((r) => r.decls['background-color']).filter(Boolean)).toEqual(['var(--center-channel-bg)']);
    });

    test('linelimiter with short content: no toggle button is rendered (nothing to colour)', () => {
        const {container} = renderWithContext(
            <LineLimiter
                maxLines={3}
                lineHeight={20}
                moreText='more'
                lessText='less'
            >
                {SHORT}
            </LineLimiter>,
        );
        expect(container.querySelector('.LineLimiter__toggler')).toBeNull();
    });

    test('onboarding_tasklist_completed "No thanks" style-link: --sp-link !important, background none !important', () => {
        const {container} = renderWithContext(
            <Completed {...{dismissAction: jest.fn(), isCurrentUserSystemAdmin: true, isFirstAdmin: true}}/>,
            onboardingState,
        );
        const link = container.querySelector('.no-thanks-link.style-link');
        expect(link).not.toBeNull();
        const styleLink = rulesMatching(link!).filter((r) => (/\.style-link$/).test(r.selector));
        expect(styleLink.map((r) => r.decls.color)).toEqual([norm('var(--sp-link) !important')]);
        expect(styleLink.map((r) => r.decls.background)).toEqual([norm('none !important')]);
    });

    test('no rendered styled-components output contains the invalid rgb(var(--button-bg))', () => {
        renderAllConsumers();
        scrollSpy = jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(500);
        renderWithContext(
            <LineLimiter
                maxLines={1}
                lineHeight={20}
                moreText='more'
                lessText='less'
            >
                {LONG}
            </LineLimiter>,
        );
        const css = allScCss();
        expect(css.length).toBeGreaterThan(0);
        expect(css.includes(norm('var(--sp-link)'))).toBe(true);
        expect(css.includes('rgb(var(--button-bg))')).toBe(false);
        expect((/color:var\(--button-bg\)/).test(css)).toBe(false);
    });
});

// =========================================================================================================
// 5. Leftovers seen during the sweep, out of scope for 3b.8.3 / 3b.8.5.
// =========================================================================================================

describe('3b.8.3/3b.8.5 edge: leftovers', () => {
    test.todo("icon color='var(--button-bg)' props still paint text-weight glyphs with the fill colour: " +
        'admin_console/access_control/editors/table_editor/attribute_selector_menu.tsx:226, ' +
        'channel_move_to_sub_menu/index.tsx:108, searchable_channel_list.tsx:745 (neither guard sees JSX props)');

    test.todo('admin_console/jobs/table.scss:52 and :79 set --button-fg: var(--button-bg), so text drawn with ' +
        '--button-fg there is the fill colour; neither guard sees a custom-property indirection');

    test.todo('invitation_modal/add_to_channels.scss:38 color: rgba(var(--button-bg-rgb), 0.88) is text at alpha 0.88; ' +
        'allowed by the guard (alpha below 1) but its contrast on dark is not checked');
});
