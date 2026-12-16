// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Root, Rule} from 'postcss';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

import {aliasTokens, rampTokens, sharedTokens} from '../tokens/sp_tokens';

// 3b.4.21: System Console sidebar restyle (docs/plans/phase-3b-restyle.md §2 row 3b.4.21, §1, §8.7, §8.16; ADR-056).
// Compiled CSS is checked per selector. The state tests mount the real admin_sidebar TSX class names in jsdom and
// resolve the cascade over bootstrap.css + routes + layout + components, in the order styles.scss loads them.
// jsdom has no real :hover/:active/:focus, so those become .is-hover/.is-active/.is-focus (same specificity).

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');

const FILES = {
    adminConsole: path.join(srcDir, 'sass', 'routes', '_admin-console.scss'),
    headers: path.join(srcDir, 'sass', 'layout', '_headers.scss'),
    adminHeader: path.join(srcDir, 'sass', 'components', '_admin-sidebar-header.scss'),
    sidebarLeft: path.join(srcDir, 'sass', 'layout', '_sidebar-left.scss'),
    sidebarHeader: path.join(srcDir, 'components', 'sidebar', 'sidebar_header', 'sidebar_header.scss'),
};
type FileKey = keyof typeof FILES;

const css = Object.fromEntries(Object.entries(FILES).map(([k, f]) => [k, compileScss(f)])) as Record<FileKey, string>;

const bootstrapPath = [channelsRoot, path.dirname(channelsRoot)].
    map((d) => path.join(d, 'node_modules', 'bootstrap', 'dist', 'css', 'bootstrap.css')).
    find((p) => fs.existsSync(p));

// styles.scss: bootstrap.css, then routes/module, layout/module, components/module.
const SOURCE_ROOT = postcss.parse([
    bootstrapPath ? fs.readFileSync(bootstrapPath, 'utf8') : '',
    css.adminConsole,
    css.headers,
    css.adminHeader,
].join('\n'));

const AS = '.admin-sidebar';
const SECTION = `${AS} .sidebar-section-title`;
const SUBSECTION = `${AS} .sidebar-subsection-title`;
const ROWS = [SECTION, SUBSECTION];
const ACTIVE = [`${AS} .sidebar-section-title--active`, `${AS} .sidebar-subsection-title--active`];
const CATEGORY = `${AS} .sidebar-category .category-title`;
const HEADER = '.AdminSidebarHeader';
const HEADER_TITLE = `${HEADER} .header__info .header__title`;
const HEADER_USER = `${HEADER} .header__info .user__name`;
const TEAM_ROOTS = ['.sidebar--left', '#SidebarContainer', AS];

// 3b.4.4 selectors (left_sidebar.test.ts)
const SC = '#SidebarContainer';
const MAIN_ROW = `${SC} .SidebarChannel .SidebarLink`;
const MAIN_ROW_ACTIVE = `${SC} .SidebarChannel.active .SidebarLink`;
const MAIN_GROUP_BUTTON = `${SC} .SidebarChannelGroupHeader_groupButton`;
const MAIN_HEADER_TITLE = '.sidebarHeaderContainer button#sidebarTeamMenuButton';

const TEXT_80 = 'rgba(var(--sp-nav-text-rgb), 0.8)';
const TEXT_72 = 'rgba(var(--sp-nav-text-rgb), 0.72)';
const TRANSITION = 'background-color var(--sp-duration) var(--sp-ease)';

// Bootstrap 3: body font-size 14px, line-height 1.42857143 (20px); rows inherit the unitless line-height.
const BODY_LINE_HEIGHT = 1.42857143;

function resolved(file: FileKey, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(css[file], selector)) {
        out[d.prop] = d.value;
    }
    return out;
}

const tokens = Object.fromEntries([...aliasTokens, ...rampTokens, ...sharedTokens]);

const pxOf = (v: string) => {
    const m = (/^var\((--sp-[\w-]+)\)$/).exec(v);
    const raw = m ? tokens[m[1]] : v;
    return Number.parseFloat(raw);
};

// Vertical padding of a `padding` shorthand (1-4 values).
function vPadding(shorthand: string): [number, number] {
    const p = shorthand.trim().split(/\s+/).map((x) => Number.parseFloat(x));
    if (p.length === 1) {
        return [p[0], p[0]];
    }
    return [p[0], p.length >= 3 ? p[2] : p[0]];
}

// ---- cascade in jsdom ---------------------------------------------------------------------------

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

const toStateClasses = (sel: string) => sel.
    replace(/:hover(?![\w-])/g, '.is-hover').
    replace(/:active(?![\w-])/g, '.is-active').
    replace(/:focus-visible(?![\w-])/g, '.is-focus-visible').
    replace(/:focus(?![\w-])/g, '.is-focus');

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

// Every declaration of `props` from rules that match `el`, in cascade order (winner last).
function cascade(root: Root, el: Element, props: string[]): Hit[] {
    const hits: Hit[] = [];
    let order = 0;
    root.walkRules((rule) => {
        if (insideAtRule(rule)) {
            return;
        }
        const matching = rule.selectors.map(toStateClasses).filter((s) => safeMatches(el, s));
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

const winner = (el: Element, prop: string) => cascade(SOURCE_ROOT, el, [prop]).pop()?.value;
const bgWinner = (el: Element) => cascade(SOURCE_ROOT, el, ['background', 'background-color']).pop()?.value;

function mount(html: string, pick: string): Element {
    document.body.innerHTML = html;
    const el = document.querySelector(pick);
    if (!el) {
        throw new Error(`no element for ${pick}`);
    }
    return el;
}

// admin_sidebar.tsx: <div class="admin-sidebar"><div class="nav-pills__container"><ul class="nav nav-pills nav-stacked">;
// admin_sidebar_category.tsx: <li class="sidebar-category"><div class="category-title category-title--active">…
// <ul class="sections">; admin_sidebar_section.tsx: <li class="sidebar-section"><a class="sidebar-section-title
// [sidebar-section-title--active]">, and children in <ul class="nav nav__sub-menu subsections"> with
// <li class="sidebar-section sidebar-subsection"><a class="sidebar-subsection-title [--active]">.
type RowOpts = {section?: string; subsection?: string};
const sidebarHtml = ({section = '', subsection = ''}: RowOpts = {}) =>
    '<div class="admin-sidebar"><div class="nav-pills__container"><ul class="nav nav-pills nav-stacked">' +
    '<li class="sidebar-category"><div id="cat" class="category-title category-title--active">' +
    '<span class="category-icon"></span><span class="category-title__text">Reporting</span></div>' +
    '<ul class="sections"><li class="sidebar-section">' +
    `<a id="section" class="sidebar-section-title ${section}"><span class="sidebar-section-title__text">Site</span></a>` +
    '<ul class="nav nav__sub-menu subsections"><li class="sidebar-section sidebar-subsection">' +
    `<a id="sub" class="sidebar-subsection-title ${subsection}"><span class="sidebar-subsection-title__text">Users</span></a>` +
    '</li></ul></li></ul></li></ul></div></div>';

// admin_sidebar_header.tsx: Menu.Container button with class AdminSidebarHeader, avatar (lg, 36px), header__info.
const headerHtml = (cls = '') =>
    `<div class="admin-sidebar"><button id="hdr" class="AdminSidebarHeader ${cls}"><img class="Avatar Avatar-lg">` +
    '<div class="header__info"><div id="title" class="header__title">System Console</div>' +
    '<div id="user" class="user__name overflow--ellipsis whitespace--nowrap">@admin</div></div></button></div>';

// ---- 1. exact compiled tokens -------------------------------------------------------------------

describe('3b.4.21 admin sidebar compiled declarations', () => {
    test('sidebar background is --sp-nav-bg', () => {
        expect(resolved('adminConsole', AS).background).toBe('var(--sp-nav-bg)');
    });

    test.each(ROWS)('%s: radius 6, text 14 at nav-text 0.8, background-color transition', (sel) => {
        const r = resolved('adminConsole', sel);
        expect(r['border-radius']).toBe('var(--sp-radius-6)');
        expect(r.color).toBe(TEXT_80);
        expect(r['font-size']).toBe('var(--sp-font-size-14)');
        expect(r.transition).toBe(TRANSITION);
    });

    // Plan §2 said row 28; fix round 1 chose 32 for parity with the 3b.4.4 main row (coordinator decision).
    test.each(ROWS)('%s: row height from padding and the inherited 20px line is 32px', (sel) => {
        const [top, bottom] = vPadding(resolved('adminConsole', sel).padding);
        const line = Math.round(pxOf(resolved('adminConsole', sel)['font-size']) * BODY_LINE_HEIGHT);
        expect(line).toBe(20);
        expect(top + bottom + line).toBe(32);
    });

    test.each(ROWS)('%s:hover, :focus and :focus-visible background-color is --sp-nav-hover', (sel) => {
        for (const s of [`${sel}:hover`, `${sel}:focus`, `${sel}:focus-visible`]) {
            expect(resolved('adminConsole', s)['background-color']).toBe('var(--sp-nav-hover)');
        }
    });

    test.each(ACTIVE)('%s and its :hover / :focus use --sp-nav-selected', (sel) => {
        for (const s of [sel, `${sel}:hover`, `${sel}:focus`]) {
            expect(resolved('adminConsole', s).background).toBe('var(--sp-nav-selected)');
        }
    });

    test('category titles are 12/600 at nav-text 0.72', () => {
        const r = resolved('adminConsole', CATEGORY);
        expect(r.color).toBe(TEXT_72);
        expect(r['font-size']).toBe('var(--sp-font-size-12)');
        expect(r['font-weight']).toBe('var(--sp-font-weight-600)');
    });
});

describe('3b.4.21 admin header compiled declarations', () => {
    test('height is --sp-header-height, vertical padding 0, nav-token transition', () => {
        const r = resolved('adminHeader', HEADER);
        expect(r.height).toBe('var(--sp-header-height)');
        expect(r.padding).toBe('0 18px');
        expect(r.transition).toBe(TRANSITION);
    });

    test('title is 16/600', () => {
        const r = resolved('adminHeader', HEADER_TITLE);
        expect(r['font-size']).toBe('var(--sp-font-size-16)');
        expect(r['font-weight']).toBe('var(--sp-font-weight-600)');
    });

    test('hover --sp-nav-hover, active --sp-nav-selected', () => {
        expect(resolved('adminHeader', `${HEADER}:hover`)['background-color']).toBe('var(--sp-nav-hover)');
        expect(resolved('adminHeader', `${HEADER}:active`)['background-color']).toBe('var(--sp-nav-selected)');
    });
});

describe('3b.4.21 shared team-header block (.sidebar--left, #SidebarContainer, .admin-sidebar)', () => {
    test.each(TEAM_ROOTS)('%s .team__header::before transitions background-color on nav tokens', (root) => {
        expect(resolved('headers', `${root} .team__header::before`).transition).toBe(TRANSITION);
    });

    test.each(TEAM_ROOTS)('%s .team__header:hover::before is --sp-nav-hover', (root) => {
        expect(declsFor(css.headers, `${root} .team__header:hover::before`)).toEqual([{prop: 'background', value: 'var(--sp-nav-hover)'}]);
    });

    test.each(TEAM_ROOTS)('%s .team__name is 16/600', (root) => {
        const r = resolved('headers', `${root} .team__header .team__name`);
        expect(r['font-size']).toBe('var(--sp-font-size-16)');
        expect(r['font-weight']).toBe('var(--sp-font-weight-600)');
    });

    test.each(TEAM_ROOTS)('%s .user__name: 16/600 in the shared rule, then the small line at 14', (root) => {
        const decls = declsFor(css.headers, `${root} .team__header .user__name`);
        const sizes = decls.filter((d) => d.prop === 'font-size').map((d) => d.value);
        const weights = decls.filter((d) => d.prop === 'font-weight').map((d) => d.value);
        expect(sizes).toEqual(['var(--sp-font-size-16)', 'var(--sp-font-size-14)']);
        expect(weights).toEqual(['var(--sp-font-weight-600)', '400']);
    });
});

// ---- 2. cascade on the real admin_sidebar classes -----------------------------------------------

describe('3b.4.21 admin sidebar row states (cascade)', () => {
    test('bootstrap.css is part of the cascade source', () => {
        expect(bootstrapPath).toBeDefined();
    });

    test.each([['#section', 'section'], ['#sub', 'subsection']])('%s rest: no nav fill, text 0.8, radius 6, 14px', (pick, key) => {
        const el = mount(sidebarHtml({[key]: ''}), pick);
        expect([undefined, 'none', 'transparent']).toContain(bgWinner(el));
        expect(winner(el, 'color')).toBe(TEXT_80);
        expect(winner(el, 'border-radius')).toBe('var(--sp-radius-6)');
        expect(winner(el, 'font-size')).toBe('var(--sp-font-size-14)');
        expect(winner(el, 'transition')).toBe(TRANSITION);
    });

    test.each([
        ['#section', 'section', 'sidebar-section-title'],
        ['#sub', 'subsection', 'sidebar-subsection-title'],
    ])('%s hover: --sp-nav-hover beats bootstrap .nav > li > a:hover', (pick, key) => {
        const el = mount(sidebarHtml({[key]: 'is-hover'}), pick);
        expect(bgWinner(el)).toBe('var(--sp-nav-hover)');
    });

    test.each([
        ['#section', 'section', 'sidebar-section-title--active'],
        ['#sub', 'subsection', 'sidebar-subsection-title--active'],
    ])('%s active: --sp-nav-selected', (pick, key, active) => {
        const el = mount(sidebarHtml({[key]: active}), pick);
        expect(bgWinner(el)).toBe('var(--sp-nav-selected)');
        expect(winner(el, 'font-weight')).toBe('600');
    });

    test.each([
        ['#section', 'section', 'sidebar-section-title--active'],
        ['#sub', 'subsection', 'sidebar-subsection-title--active'],
    ])('%s active+hover: selected wins over hover', (pick, key, active) => {
        const el = mount(sidebarHtml({[key]: `${active} is-hover`}), pick);
        expect(bgWinner(el)).toBe('var(--sp-nav-selected)');
        const hits = cascade(SOURCE_ROOT, el, ['background', 'background-color']).map((h) => h.value);
        expect(hits).toContain('var(--sp-nav-hover)');
        expect(hits.indexOf('var(--sp-nav-hover)')).toBeLessThan(hits.lastIndexOf('var(--sp-nav-selected)'));
    });

    test.each([
        ['#section', 'section', 'sidebar-section-title--active'],
        ['#sub', 'subsection', 'sidebar-subsection-title--active'],
    ])('%s active+focus: selected (beats bootstrap .nav > li > a:focus #eee)', (pick, key, active) => {
        const el = mount(sidebarHtml({[key]: `${active} is-focus`}), pick);
        expect(bgWinner(el)).toBe('var(--sp-nav-selected)');
    });

    test.each([
        ['#section', 'section', 'sidebar-section-title--active'],
        ['#sub', 'subsection', 'sidebar-subsection-title--active'],
    ])('%s active+hover+focus: still selected', (pick, key, active) => {
        const el = mount(sidebarHtml({[key]: `${active} is-hover is-focus`}), pick);
        expect(bgWinner(el)).toBe('var(--sp-nav-selected)');
    });

    test.each([
        ['#section', 'section', 'sidebar-section-title--active'],
        ['#sub', 'subsection', 'sidebar-subsection-title--active'],
    ])('%s active + keyboard focus (:focus and :focus-visible): selected wins over the focus hover fill', (pick, key, active) => {
        const el = mount(sidebarHtml({[key]: `${active} is-focus is-focus-visible`}), pick);
        expect(bgWinner(el)).toBe('var(--sp-nav-selected)');
    });

    test.each([['#section', 'section'], ['#sub', 'subsection']])('%s focused, not active: --sp-nav-hover', (pick, key) => {
        const el = mount(sidebarHtml({[key]: 'is-focus'}), pick);
        expect(bgWinner(el)).toBe('var(--sp-nav-hover)');
        const elVisible = mount(sidebarHtml({[key]: 'is-focus is-focus-visible'}), pick);
        expect(bgWinner(elVisible)).toBe('var(--sp-nav-hover)');
    });

    test('focused non-active subsection: bootstrap .nav > li > a:focus #eeeeee is in the cascade and loses', () => {
        const el = mount(sidebarHtml({subsection: 'is-focus'}), '#sub');
        const hits = cascade(SOURCE_ROOT, el, ['background', 'background-color']);
        const boot = hits.find((h) => h.value === '#eeeeee');
        expect(boot).toBeDefined();
        expect(boot?.selector).toContain('.nav > li > a:focus');
        expect(hits[hits.length - 1].value).toBe('var(--sp-nav-hover)');
        expect(hits.indexOf(boot as Hit)).toBeLessThan(hits.length - 1);
    });

    test.each([
        ['#section', 'section', 'sidebar-section-title--active'],
        ['#sub', 'subsection', 'sidebar-subsection-title--active'],
    ])('%s active row does not shift sideways: same padding as rest, no border-left', (pick, key, active) => {
        const rest = mount(sidebarHtml(), pick);
        const restPadding = winner(rest, 'padding');
        const restPaddingLeft = winner(rest, 'padding-left');
        const el = mount(sidebarHtml({[key]: active}), pick);
        expect(winner(el, 'padding')).toBe(restPadding);
        expect(winner(el, 'padding-left')).toBe(restPaddingLeft);
        expect(winner(el, 'border-left')).toBeUndefined();
        expect(winner(el, 'border-left-width')).toBeUndefined();
    });

    test('hover on the section row does not paint the nested subsection row', () => {
        const el = mount(sidebarHtml({section: 'is-hover'}), '#sub');
        expect(bgWinner(el)).not.toBe('var(--sp-nav-hover)');
    });

    test('category title (always rendered with category-title--active): 12/600 at 0.72, no fill', () => {
        const el = mount(sidebarHtml(), '#cat');
        expect(winner(el, 'color')).toBe(TEXT_72);
        expect(winner(el, 'font-size')).toBe('var(--sp-font-size-12)');
        expect(winner(el, 'font-weight')).toBe('var(--sp-font-weight-600)');
        expect(bgWinner(el)).toBeUndefined();
    });

    test('sidebar container paints --sp-nav-bg', () => {
        const el = mount(sidebarHtml(), '.admin-sidebar');
        expect(bgWinner(el)).toBe('var(--sp-nav-bg)');
    });

    test('admin .team__header stays transparent (the hover is the ::before overlay)', () => {
        const el = mount('<div class="admin-sidebar"><div id="th" class="team__header"></div></div>', '#th');
        expect(bgWinner(el)).toBe('transparent');
    });
});

describe('3b.4.21 admin header states (cascade)', () => {
    test.each([
        ['', 'transparent'],
        ['is-hover', 'var(--sp-nav-hover)'],
        ['is-active', 'var(--sp-nav-selected)'],
        ['is-hover is-active', 'var(--sp-nav-selected)'],
    ])('state "%s" paints %s', (cls, expected) => {
        expect(bgWinner(mount(headerHtml(cls), '#hdr'))).toBe(expected);
    });

    test('height wins as --sp-header-height with no min/max-height override', () => {
        const el = mount(headerHtml(), '#hdr');
        expect(winner(el, 'height')).toBe('var(--sp-header-height)');
        expect(winner(el, 'min-height')).toBeUndefined();
        expect(winner(el, 'max-height')).toBeUndefined();
        expect(winner(el, 'padding')).toBe('0 18px');
    });

    test('title wins at 16/600', () => {
        const el = mount(headerHtml(), '#title');
        expect(winner(el, 'font-size')).toBe('var(--sp-font-size-16)');
        expect(winner(el, 'font-weight')).toBe('var(--sp-font-weight-600)');
    });
});

// ---- 3. parity with the committed 3b.4.4 main sidebar -------------------------------------------

describe('3b.4.21 parity with 3b.4.4 (main sidebar)', () => {
    test.each(ROWS)('%s uses the 3b.4.4 row radius, text colour, size and transition', (sel) => {
        const a = resolved('adminConsole', sel);
        const m = resolved('sidebarLeft', MAIN_ROW);
        for (const prop of ['border-radius', 'color', 'font-size', 'transition']) {
            expect(a[prop]).toBe(m[prop]);
        }
    });

    test.each(ROWS)('%s height (padding + 20px line) equals the 3b.4.4 main row height', (sel) => {
        const [top, bottom] = vPadding(resolved('adminConsole', sel).padding);
        const line = Math.round(pxOf(resolved('adminConsole', sel)['font-size']) * BODY_LINE_HEIGHT);
        expect(resolved('sidebarLeft', MAIN_ROW).height).toBe('32px');
        expect(`${top + bottom + line}px`).toBe(resolved('sidebarLeft', MAIN_ROW).height);
    });

    test('hover and selected fills match the 3b.4.4 row', () => {
        expect(resolved('adminConsole', `${SECTION}:hover`)['background-color']).toBe(resolved('sidebarLeft', `${MAIN_ROW}:hover`)['background-color']);
        expect(resolved('adminConsole', ACTIVE[0]).background).toBe(resolved('sidebarLeft', MAIN_ROW_ACTIVE).background);
    });

    test('category title matches the 3b.4.4 group header button (size, weight, colour)', () => {
        const a = resolved('adminConsole', CATEGORY);
        const m = resolved('sidebarLeft', MAIN_GROUP_BUTTON);
        for (const prop of ['font-size', 'font-weight', 'color']) {
            expect(a[prop]).toBe(m[prop]);
        }
    });

    test('sidebar bg token matches the 3b.4.4 container', () => {
        expect(resolved('adminConsole', AS).background).toBe(resolved('sidebarLeft', SC)['background-color']);
    });

    test('admin header title matches the 3b.4.4 sidebar header title', () => {
        const a = resolved('adminHeader', HEADER_TITLE);
        const m = resolved('sidebarHeader', MAIN_HEADER_TITLE);
        expect(a['font-size']).toBe(m['font-size']);
        expect(a['font-weight']).toBe(m['font-weight']);
    });

    test('team-header overlay hover and transition equal the 3b.4.4 row hover and transition', () => {
        expect(resolved('headers', `${SC} .team__header:hover::before`).background).toBe(resolved('sidebarLeft', `${MAIN_ROW}:hover`)['background-color']);
        expect(resolved('headers', `${SC} .team__header::before`).transition).toBe(resolved('sidebarLeft', MAIN_ROW).transition);
    });

    test('the three team-header roots compile to identical declarations', () => {
        for (const suffix of ['::before', ':hover::before', ' .team__name', ' .user__name']) {
            const [first, ...rest] = TEAM_ROOTS.map((r) => declsFor(css.headers, `${r} .team__header${suffix}`));
            expect(first.length).toBeGreaterThan(0);
            for (const d of rest) {
                expect(d).toEqual(first);
            }
        }
    });
});

// ---- 4. active marker: background only (fix round 1 removed the 2px border-left) -----------------

describe('3b.4.21 active marker', () => {
    test.each(ACTIVE)('%s: no border-left or padding override, background --sp-nav-selected', (sel) => {
        const props = declsFor(css.adminConsole, sel).map((d) => d.prop);
        expect(props.filter((p) => p.startsWith('border-left') || p.startsWith('padding'))).toEqual([]);
        expect(resolved('adminConsole', sel).background).toBe('var(--sp-nav-selected)');
    });

    test.each([
        ['#section', 'section', 'sidebar-section-title--active'],
        ['#sub', 'subsection', 'sidebar-subsection-title--active'],
    ])('%s: active and rest rows resolve to equal padding', (pick, key, active) => {
        const restPadding = winner(mount(sidebarHtml(), pick), 'padding');
        expect(restPadding).toBeDefined();
        expect(winner(mount(sidebarHtml({[key]: active}), pick), 'padding')).toBe(restPadding);
    });

    test('active row keeps the radius 6 from the base row (no override on --active)', () => {
        expect(resolved('adminConsole', ACTIVE[0])['border-radius']).toBeUndefined();
        const el = mount(sidebarHtml({section: 'sidebar-section-title--active'}), '#section');
        expect(winner(el, 'border-radius')).toBe('var(--sp-radius-6)');
    });
});

// ---- 5. admin header height versus content -------------------------------------------------------

describe('3b.4.21 admin header fits its content', () => {
    const height = pxOf(resolved('adminHeader', HEADER).height);
    const [pt, pb] = vPadding(resolved('adminHeader', HEADER).padding);

    test('--sp-header-height is 56px', () => {
        expect(tokens['--sp-header-height']).toBe('56px');
        expect(height).toBe(56);
    });

    test('content box (height - vertical padding) holds the title + user lines and the 36px avatar', () => {
        const title = resolved('adminHeader', HEADER_TITLE);
        const user = resolved('adminHeader', HEADER_USER);
        const textStack = Number.parseFloat(title['line-height']) + Number.parseFloat(user['line-height']);
        const avatar = 36; // avatar.tsx getAvatarWidth('lg')
        expect(textStack).toBe(36);
        expect(height - pt - pb).toBeGreaterThanOrEqual(Math.max(textStack, avatar));
    });

    test('title line-height is not smaller than its 16px font (overflow: hidden does not clip glyphs)', () => {
        const title = resolved('adminHeader', HEADER_TITLE);
        expect(title.overflow).toBe('hidden');
        expect(Number.parseFloat(title['line-height'])).toBeGreaterThanOrEqual(pxOf(title['font-size']));
        expect(Number.parseFloat(title['line-height'])).toBeGreaterThanOrEqual(20); // ChevronDownIcon size={20}
    });

    test('old 14px vertical padding is gone (would leave 28px for 36px of content)', () => {
        expect(declsFor(css.adminHeader, HEADER)).not.toContainEqual({prop: 'padding', value: '14px 18px'});
    });
});

// ---- 6. token rule on every added line ----------------------------------------------------------

const ADDED: Array<[FileKey, string, Decl[]]> = [
    ['adminHeader', HEADER, [
        {prop: 'height', value: 'var(--sp-header-height)'},
        {prop: 'padding', value: '0 18px'},
        {prop: 'transition', value: TRANSITION},
    ]],
    ['adminHeader', HEADER_TITLE, [{prop: 'font-size', value: 'var(--sp-font-size-16)'}, {prop: 'font-weight', value: 'var(--sp-font-weight-600)'}]],
    ['adminHeader', `${HEADER}:hover`, [{prop: 'background-color', value: 'var(--sp-nav-hover)'}]],
    ['adminHeader', `${HEADER}:active`, [{prop: 'background-color', value: 'var(--sp-nav-selected)'}]],
    ...TEAM_ROOTS.flatMap((r): Array<[FileKey, string, Decl[]]> => [
        ['headers', `${r} .team__header::before`, [{prop: 'transition', value: TRANSITION}]],
        ['headers', `${r} .team__header:hover::before`, [{prop: 'background', value: 'var(--sp-nav-hover)'}]],
        ['headers', `${r} .team__header .team__name`, [{prop: 'font-size', value: 'var(--sp-font-size-16)'}, {prop: 'font-weight', value: 'var(--sp-font-weight-600)'}]],
        ['headers', `${r} .team__header .user__name`, [{prop: 'font-size', value: 'var(--sp-font-size-14)'}]],
    ]),
    ['adminConsole', AS, [{prop: 'background', value: 'var(--sp-nav-bg)'}]],
    ['adminConsole', CATEGORY, [
        {prop: 'color', value: TEXT_72},
        {prop: 'font-size', value: 'var(--sp-font-size-12)'},
        {prop: 'font-weight', value: 'var(--sp-font-weight-600)'},
    ]],
    ...ROWS.flatMap((s): Array<[FileKey, string, Decl[]]> => [
        ['adminConsole', s, [
            {prop: 'border-radius', value: 'var(--sp-radius-6)'},
            {prop: 'color', value: TEXT_80},
            {prop: 'font-size', value: 'var(--sp-font-size-14)'},
            {prop: 'transition', value: TRANSITION},
        ]],
        ['adminConsole', `${s}:hover`, [{prop: 'background-color', value: 'var(--sp-nav-hover)'}]],
        ['adminConsole', `${s}:focus`, [{prop: 'background-color', value: 'var(--sp-nav-hover)'}]],
        ['adminConsole', `${s}:focus-visible`, [{prop: 'background-color', value: 'var(--sp-nav-hover)'}]],
    ]),
    ...ACTIVE.flatMap((s): Array<[FileKey, string, Decl[]]> => [
        ['adminConsole', s, [{prop: 'background', value: 'var(--sp-nav-selected)'}]],
        ['adminConsole', `${s}:hover`, [{prop: 'background', value: 'var(--sp-nav-selected)'}]],
        ['adminConsole', `${s}:focus`, [{prop: 'background', value: 'var(--sp-nav-selected)'}]],
    ]),
];

describe('3b.4.21 token rule (ADR-053) on added lines', () => {
    test.each(ADDED)('%s %s: added declarations are compiled and token-clean', (file, sel, decls) => {
        const compiled = declsFor(css[file], sel);
        for (const d of decls) {
            expect(compiled).toContainEqual(d);
        }
        expect(tokenViolations(decls)).toEqual([]);
    });

    test('every --sp-* var used by the added lines is defined in sp_tokens', () => {
        const used = new Set(ADDED.flatMap(([, , ds]) => ds.flatMap((d) => [...d.value.matchAll(/var\(\s*(--sp-[\w-]+)/g)].map((m) => m[1]))));
        expect(used.size).toBeGreaterThanOrEqual(12);
        for (const v of used) {
            expect(tokens[v]).toBeDefined();
        }
    });

    test('old literal/theme values are gone from the restyled rules', () => {
        const adminSrc = fs.readFileSync(FILES.adminConsole, 'utf8');
        const headerSrc = fs.readFileSync(FILES.adminHeader, 'utf8');
        for (const s of [...ROWS, ...ROWS.map((r) => `${r}:hover`), ...ACTIVE, ...ACTIVE.map((a) => `${a}:hover`)]) {
            expect(declsFor(css.adminConsole, s).map((d) => d.value).join(' ')).not.toMatch(/--sys-sidebar-text-rgb|--radius-s|0\.2s/);
        }
        expect(declsFor(css.adminConsole, CATEGORY).map((d) => d.value)).not.toContain('var(--sys-sidebar-text)');
        expect(declsFor(css.adminConsole, AS).map((d) => d.value)).not.toContain('var(--sys-sidebar-bg)');
        expect(adminSrc).not.toMatch(/border-radius: var\(--radius-s\);\n\s*margin: 0 12px;/);
        expect(adminSrc).not.toMatch(/border-left: 2px solid var\(--sys-sidebar-text-active-border\)/);
        expect(declsFor(css.adminConsole, SECTION)).not.toContainEqual({prop: 'padding', value: '5px 24px 5px 10px'});
        expect(headerSrc).not.toMatch(/0\.2s ease-in-out/);
        expect(headerSrc).not.toMatch(/rgba\(var\(--sys-sidebar-text-rgb\), 0\.0[48]\)/);
        for (const r of TEAM_ROOTS) {
            expect(declsFor(css.headers, `${r} .team__header:hover::before`).map((d) => d.value)).not.toContain('rgba(var(--sidebar-text-rgb), 0.08)');
            expect(declsFor(css.headers, `${r} .team__header::before`).map((d) => d.value)).not.toContain('all 0.12s ease-in-out');
        }
    });
});
