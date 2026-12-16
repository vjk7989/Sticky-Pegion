// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

// 3b.4.3: team sidebar + global header icon buttons (docs/plans/phase-3b-restyle.md §2 row 3b.4.3, §1, §8.10).
// Compiled CSS is checked per selector; the state tests mount a DOM in jsdom, collect every compiled rule whose
// selector matches (element.matches) and resolve the cascade by !important, specificity and source order.
// jsdom has no real :hover/:active, so those are rewritten to .is-hover/.is-active (same specificity).

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');

const FILES = {
    teamSidebar: path.join(srcDir, 'sass', 'layout', '_team-sidebar.scss'),
    teamIcon: path.join(srcDir, 'components', 'widgets', 'team_icon', 'team_icon.scss'),
    headerIconButton: path.join(srcDir, 'components', 'global_header', 'header_icon_button', 'header_icon_button.scss'),
    leftControls: path.join(srcDir, 'components', 'global_header', 'left_controls', 'left_controls.scss'),
};
type FileKey = keyof typeof FILES;

const css = Object.fromEntries(Object.entries(FILES).map(([k, f]) => [k, compileScss(f)])) as Record<FileKey, string>;

const TEAM_ICON = '.team-sidebar .team-wrapper .team-container .TeamIcon';
const TEAM_ICON_HOVER = `${TEAM_ICON}:not(.no-hover):hover`;
const TEAM_ICON_PRESSED = `${TEAM_ICON}:not(.no-hover):active`;
const TEAM_ICON_ACTIVE = `${TEAM_ICON}.active`;
const ADD_TEAM = '.team-sidebar .team-wrapper .team-container .add-team-button';

const HIB = '.HeaderIconButton';
const HIB_HOVER = '.HeaderIconButton:not(:disabled):not(.HeaderIconButton--toggled):hover';
const HIB_PRESSED = [
    '.HeaderIconButton:not(:disabled):not(.HeaderIconButton--toggled).HeaderIconButton--active',
    '.HeaderIconButton:not(:disabled):not(.HeaderIconButton--toggled):active',
    '.HeaderIconButton:not(:disabled):not(.HeaderIconButton--toggled)[aria-expanded=true][aria-haspopup=true]',
];

const HOVER_BG = 'rgba(var(--sidebar-header-text-color-rgb), 0.08)';
const PRESSED_BG = 'rgba(var(--sidebar-header-text-color-rgb), 0.16)';
const TRANSITION = 'background-color var(--sp-duration) var(--sp-ease)';

// Last value per property across every rule whose selector list contains `selector` (outside at-rules).
function resolved(file: FileKey, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(css[file], selector)) {
        out[d.prop] = d.value;
    }
    return out;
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
    replace(/:active(?![\w-])/g, '.is-active');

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

// Every declaration of `props` from rules that match `el`, in cascade order (winner last). `source` is the
// concatenation of the compiled files in load order.
function cascade(source: string, el: Element, props: string[]): Hit[] {
    const hits: Hit[] = [];
    let order = 0;
    postcss.parse(source).walkRules((rule) => {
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

const winner = (source: string, el: Element, prop: string) => cascade(source, el, [prop]).pop()?.value;

// Background shorthand and longhand are resolved together; the winner's value is the painted colour source.
const bgWinner = (source: string, el: Element) => cascade(source, el, ['background', 'background-color']).pop()?.value;

function mount(html: string, pick: string): Element {
    document.body.innerHTML = html;
    const el = document.querySelector(pick);
    if (!el) {
        throw new Error(`no element for ${pick}`);
    }
    return el;
}

// Every compiled selector (outside at-rules) of the rules that the diff added to _team-sidebar.scss.
const NEW_TEAM_ICON_SELECTORS = [TEAM_ICON, TEAM_ICON_HOVER, TEAM_ICON_PRESSED, TEAM_ICON_ACTIVE];
const NEW_HIB_STATE_SELECTORS = [HIB_HOVER, ...HIB_PRESSED];

// team_button.tsx renders, for the active team: <div class="team-container active"><a><div class="team-btn">
// <TeamIcon className="active" withHover/></div></a></div>. TeamIcon puts className on its root .TeamIcon.
const teamSidebarHtml = (containerCls: string, iconCls: string) =>
    '<div class="team-sidebar"><div class="team-wrapper">' +
    `<div class="team-container ${containerCls}"><a href="#"><div class="team-btn">` +
    `<div id="ti" class="TeamIcon TeamIcon__sm ${iconCls}"><div class="TeamIcon__content">AB</div></div>` +
    '</div></a></div></div></div>';

// Places TeamIcon renders outside the team sidebar (team_selector_modal.tsx, admin console team lists, etc).
const OUTSIDE_SIDEBAR_HTML: Array<[string, string]> = [
    ['team selector modal', '<div class="more-modal"><div class="more-modal__row"><div id="ti" class="TeamIcon TeamIcon__sm active"><div class="TeamIcon__content">AB</div></div></div></div>'],
    ['admin console team list', '<div class="DataGrid"><div class="team-container active"><div id="ti" class="TeamIcon TeamIcon__sm withImage active"></div></div></div>'],
    ['team-wrapper without team-sidebar', '<div class="team-wrapper"><div class="team-container active"><div id="ti" class="TeamIcon TeamIcon__sm active"></div></div></div>'],
    ['team-sidebar without team-container', '<div class="team-sidebar"><div class="team-wrapper"><div id="ti" class="TeamIcon TeamIcon__sm active"></div></div></div>'],
];

// ---- 1. compiled values per AC selector ---------------------------------------------------------

describe('3b.4.3 team bar compiled values', () => {
    test('.team-sidebar background is --sp-appbar-bg (no legacy --sidebar-header-bg)', () => {
        const r = resolved('teamSidebar', '.team-sidebar');
        expect(r['background-color']).toBe('var(--sp-appbar-bg)');
        expect(r.background).toBeUndefined();
    });

    test('team button: 40 square, radius 8, border-box, no border/ring, bg transparent, sp transition', () => {
        expect(resolved('teamSidebar', TEAM_ICON)).toEqual({
            width: 'var(--sp-control-height-40)',
            height: 'var(--sp-control-height-40)',
            'box-sizing': 'border-box',
            border: 'none',
            'border-radius': 'var(--sp-radius-8)',
            'background-color': 'transparent',
            'box-shadow': 'none',
            transition: TRANSITION,
        });
    });

    test('team button hover: --sp-nav-hover, ring removed', () => {
        expect(resolved('teamSidebar', TEAM_ICON_HOVER)).toEqual({'background-color': 'var(--sp-nav-hover)', 'box-shadow': 'none'});
    });

    test.each([TEAM_ICON_PRESSED, TEAM_ICON_ACTIVE])('team button %s: --sp-nav-selected, ring removed', (sel) => {
        expect(resolved('teamSidebar', sel)).toEqual({'background-color': 'var(--sp-nav-selected)', 'box-shadow': 'none'});
    });

    test('add-team button radius is --sp-radius-8 (no --radius-m)', () => {
        expect(resolved('teamSidebar', ADD_TEAM)).toEqual({'border-radius': 'var(--sp-radius-8)'});
    });

    test('team button rules sit inside .team-sidebar .team-wrapper only (no top-level .TeamIcon rule in the file)', () => {
        const selectors: string[] = [];
        postcss.parse(css.teamSidebar).walkRules((rule) => {
            selectors.push(...rule.selectors.filter((s) => s.includes('.TeamIcon')));
        });
        expect(selectors.length).toBeGreaterThan(0);
        for (const s of selectors) {
            expect([s, s.startsWith('.team-sidebar .team-wrapper .team-container')]).toEqual([s, true]);
        }
    });
});

describe('3b.4.3 header icon button compiled values', () => {
    test('base: 32 square, radius 4, padding 0, sp transition, bg stays on the header family vars', () => {
        expect(resolved('headerIconButton', HIB)).toMatchObject({
            width: 'var(--sp-control-height-32)',
            height: 'var(--sp-control-height-32)',
            'border-radius': 'var(--sp-radius-4)',
            padding: '0',
            transition: TRANSITION,
            background: 'rgba(var(--bg-color), var(--bg-opacity))',
            '--bg-color': 'var(--sidebar-header-text-color-rgb)',
            '--text-color': 'var(--sidebar-header-text-color-rgb)',
        });
    });

    test('hover: header text colour at 0.08', () => {
        expect(resolved('headerIconButton', HIB_HOVER)).toEqual({background: HOVER_BG});
    });

    test.each(HIB_PRESSED)('pressed %s: header text colour at 0.16', (sel) => {
        expect(resolved('headerIconButton', sel)).toEqual({background: PRESSED_BG});
    });

    test('hover and pressed never use the center-channel family or an --sp-* surface (unreadable on a dark header)', () => {
        for (const sel of NEW_HIB_STATE_SELECTORS) {
            const v = resolved('headerIconButton', sel).background;
            expect(v).toMatch(/^rgba\(var\(--sidebar-header-text-color-rgb\), 0\.(08|16)\)$/);
        }
    });

    test('header background is not changed: no app/appbar bg in the button file, global header vars unchanged', () => {
        expect(css.headerIconButton).not.toMatch(/--sp-app(bar)?-bg/);
        const vars = fs.readFileSync(path.join(srcDir, 'sass', 'base', '_css_variables.scss'), 'utf8');
        expect(vars).toContain('--global-header-background: var(--sidebar-teambar-bg);');
        expect(vars).toContain('--global-header-text: var(--sidebar-header-text-color);');
    });
});

// ---- 2. .TeamIcon override scope ----------------------------------------------------------------

describe('3b.4.3 .TeamIcon override applies only inside .team-sidebar', () => {
    const source = css.teamIcon + css.teamSidebar;

    test.each(OUTSIDE_SIDEBAR_HTML)('%s: TeamIcon matches none of the new rules', (_name, html) => {
        const el = mount(html, '#ti');
        for (const cls of ['', 'is-hover', 'is-active']) {
            el.className = `TeamIcon TeamIcon__sm active ${cls}`.trim();
            for (const sel of NEW_TEAM_ICON_SELECTORS) {
                expect([sel, cls, safeMatches(el, toStateClasses(sel))]).toEqual([sel, cls, false]);
            }
        }
    });

    test.each(OUTSIDE_SIDEBAR_HTML)('%s: TeamIcon keeps its widget size and radius', (_name, html) => {
        const el = mount(html, '#ti');
        expect(winner(source, el, 'width')).toBe(el.classList.contains('withImage') ? '40px' : '34px');
        expect(winner(source, el, 'border-radius')).toBe('8px');
        expect(winner(source, el, 'box-sizing')).toBe('content-box');
    });

    test('inside .team-sidebar the override beats team_icon.scss size modifiers (incl. withImage)', () => {
        for (const extra of ['', 'withImage']) {
            const el = mount(teamSidebarHtml('', extra), '#ti');
            expect(winner(source, el, 'width')).toBe('var(--sp-control-height-40)');
            expect(winner(source, el, 'height')).toBe('var(--sp-control-height-40)');
            expect(winner(source, el, 'border-radius')).toBe('var(--sp-radius-8)');
            expect(winner(source, el, 'box-sizing')).toBe('border-box');
        }
    });

    test('inside .team-sidebar the override wins even when team_icon.scss loads after it', () => {
        const el = mount(teamSidebarHtml('', 'withImage'), '#ti');
        const reversed = css.teamSidebar + css.teamIcon;
        expect(winner(reversed, el, 'width')).toBe('var(--sp-control-height-40)');
        expect(bgWinner(reversed, el)).toBe('transparent');
        expect(winner(reversed, el, 'box-shadow')).toBe('none');
    });

    test('.no-hover TeamIcon in the sidebar gets no hover / pressed bg', () => {
        const el = mount(teamSidebarHtml('', 'no-hover is-hover is-active'), '#ti');
        expect(bgWinner(source, el)).toBe('transparent');
    });
});

// ---- 3. desktop media block ---------------------------------------------------------------------

describe('3b.4.3 desktop media block still wins', () => {
    function mediaBlocks() {
        const root = postcss.parse(css.teamSidebar);
        const blocks: AtRule[] = [];
        root.walkAtRules('media', (at) => {
            if ((/min-width:\s*769px/).test(at.params)) {
                blocks.push(at);
            }
        });
        return {root, blocks};
    }

    test('one min-width: 769px block with background: none and the teambar var remap', () => {
        const {blocks} = mediaBlocks();
        expect(blocks).toHaveLength(1);
        const rule = blocks[0].nodes?.find((n) => n.type === 'rule' && (n as Rule).selector === '.team-sidebar') as Rule | undefined;
        expect(rule).toBeDefined();
        const decls: Record<string, string> = {};
        rule!.walkDecls((d) => {
            decls[d.prop] = d.value;
        });
        expect(decls).toEqual({
            background: 'none',
            '--sidebar-teambar-bg': 'var(--sidebar-header-bg)',
            '--sidebar-header-text-color': 'var(--sidebar-text)',
            '--sidebar-teambar-bg-rgb': 'var(--sidebar-header-bg-rgb)',
            '--sidebar-header-text-color-rgb': 'var(--sidebar-text-rgb)',
        });
    });

    test('block comes after the base .team-sidebar rule with equal specificity, so background: none wins at desktop', () => {
        const {root, blocks} = mediaBlocks();
        const top = root.nodes;
        const baseIdx = top.findIndex((n) => n.type === 'rule' && (n as Rule).selector === '.team-sidebar');
        const mediaIdx = top.indexOf(blocks[0]);
        expect(baseIdx).toBeGreaterThanOrEqual(0);
        expect(mediaIdx).toBeGreaterThan(baseIdx);
        expect(specificity('.team-sidebar')).toEqual([0, 1, 0]);

        const important = (root.toString().match(/!important/g) ?? []).length;
        expect(important).toBe(0);
    });
});

// ---- 4. active state is real --------------------------------------------------------------------

describe('3b.4.3 active team gets --sp-nav-selected', () => {
    const source = css.teamIcon + css.teamSidebar;

    test('team_button.tsx marks the active team by class "active" on both team-container and TeamIcon', () => {
        const tsx = fs.readFileSync(path.join(srcDir, 'components', 'team_sidebar', 'components', 'team_button.tsx'), 'utf8');
        expect(tsx).toMatch(/let teamClass: string = otherProps\.active \? 'active' : '';/);
        expect(tsx).toMatch(/<TeamIcon\s+className=\{teamClass\}/);
        expect(tsx).toMatch(/className=\{`team-container \$\{teamClass\}`\}/);
    });

    test('active team (as rendered) resolves to --sp-nav-selected, no legacy ring', () => {
        const el = mount(teamSidebarHtml('active', 'active'), '#ti');
        expect(safeMatches(el, TEAM_ICON_ACTIVE)).toBe(true);
        expect(bgWinner(source, el)).toBe('var(--sp-nav-selected)');
        expect(winner(source, el, 'box-shadow')).toBe('none');
    });

    test('active team with an image resolves to --sp-nav-selected, no legacy ring', () => {
        const el = mount(teamSidebarHtml('active', 'withImage active'), '#ti');
        expect(bgWinner(source, el)).toBe('var(--sp-nav-selected)');
        expect(winner(source, el, 'box-shadow')).toBe('none');
    });

    test('active stays selected while hovered (selected beats hover)', () => {
        const el = mount(teamSidebarHtml('active', 'active is-hover'), '#ti');
        expect(bgWinner(source, el)).toBe('var(--sp-nav-selected)');
    });

    test('inactive team: rest transparent, hover --sp-nav-hover, pressed --sp-nav-selected', () => {
        expect(bgWinner(source, mount(teamSidebarHtml('', ''), '#ti'))).toBe('transparent');
        expect(bgWinner(source, mount(teamSidebarHtml('', 'is-hover'), '#ti'))).toBe('var(--sp-nav-hover)');
        expect(bgWinner(source, mount(teamSidebarHtml('', 'is-hover is-active'), '#ti'))).toBe('var(--sp-nav-selected)');
    });

    test('unread team (team-container.unread, no active) is not selected', () => {
        const el = mount(teamSidebarHtml('unread', 'unread'), '#ti');
        expect(bgWinner(source, el)).toBe('transparent');
    });
});

// ---- 5. header icon button states ---------------------------------------------------------------

describe('3b.4.3 header icon button states', () => {
    const source = css.headerIconButton;
    const btn = (cls: string, attrs = '') => mount(`<header><button id="b" class="HeaderIconButton ${cls}" ${attrs}><i class="icon-products"></i></button></header>`, '#b');
    const EXPANDED = 'aria-expanded="true" aria-haspopup="true"';

    test('menu.tsx gives the menu button aria-haspopup and aria-expanded (the pressed hook)', () => {
        const tsx = fs.readFileSync(path.join(srcDir, 'components', 'menu', 'menu.tsx'), 'utf8');
        expect(tsx).toMatch(/aria-haspopup=\{true\}/);
        expect(tsx).toMatch(/aria-expanded=\{isMenuOpen\}/);
    });

    test('rest: bg comes from the --bg-opacity rule', () => {
        expect(bgWinner(source, btn(''))).toBe('rgba(var(--bg-color), var(--bg-opacity))');
    });

    test('hover (not toggled): 0.08', () => {
        expect(bgWinner(source, btn('is-hover'))).toBe(HOVER_BG);
    });

    test.each([
        ['--active class', 'HeaderIconButton--active', ''],
        [':active', 'is-active', ''],
        ['expanded menu', '', EXPANDED],
        ['expanded menu while hovered', 'is-hover', EXPANDED],
        ['--active while hovered', 'HeaderIconButton--active is-hover', ''],
    ])('pressed via %s: 0.16', (_n, cls, attrs) => {
        expect(bgWinner(source, btn(cls, attrs))).toBe(PRESSED_BG);
    });

    test.each([
        ['aria-expanded="false"', 'aria-expanded="false" aria-haspopup="true"'],
        ['aria-expanded without aria-haspopup', 'aria-expanded="true"'],
        ['aria-haspopup="menu"', 'aria-expanded="true" aria-haspopup="menu"'],
    ])('not pressed when %s', (_n, attrs) => {
        const el = btn('', attrs);
        for (const sel of HIB_PRESSED) {
            expect([sel, safeMatches(el, sel)]).toEqual([sel, false]);
        }
    });

    test.each([
        ['rest', '', ''],
        ['hover', 'is-hover', ''],
        ['--active', 'HeaderIconButton--active', ''],
        [':active', 'is-active', ''],
        ['expanded', '', EXPANDED],
    ])('toggled + %s: matches none of the new rules, keeps --bg-opacity styling', (_n, cls, attrs) => {
        const el = btn(`HeaderIconButton--toggled ${cls}`, attrs);
        for (const sel of NEW_HIB_STATE_SELECTORS) {
            expect([sel, safeMatches(el, toStateClasses(sel))]).toEqual([sel, false]);
        }
        expect(bgWinner(source, el)).toBe('rgba(var(--bg-color), var(--bg-opacity))');
    });

    test('toggled keeps its existing opacity rules (1, hover 0.92)', () => {
        expect(resolved('headerIconButton', '.HeaderIconButton:not(:disabled).HeaderIconButton--toggled')).toMatchObject({'--bg-opacity': '1'});
        expect(resolved('headerIconButton', '.HeaderIconButton:not(:disabled).HeaderIconButton--toggled:hover')).toMatchObject({'--bg-opacity': '0.92'});
        expect(winner(source, btn('HeaderIconButton--toggled is-hover'), '--bg-opacity')).toBe('0.92');
    });

    test.each([
        ['hover', 'is-hover', ''],
        ['--active', 'HeaderIconButton--active', ''],
        ['expanded', '', EXPANDED],
    ])('disabled + %s: no hover/pressed bg', (_n, cls, attrs) => {
        const el = btn(cls, `disabled ${attrs}`);
        for (const sel of NEW_HIB_STATE_SELECTORS) {
            expect([sel, safeMatches(el, toStateClasses(sel))]).toEqual([sel, false]);
        }
        expect(bgWinner(source, el)).toBe('rgba(var(--bg-color), var(--bg-opacity))');
    });

    test('product menu button (the HeaderIconButton that carries the product branding) is not clamped to 32px width', () => {
        // switch_product_menu.tsx renders class "HeaderIconButton globalHeader-leftControls-productMenuButton" with
        // the icon *and* <ProductBranding/> inside; a fixed 32px width with overflow: visible spills the branding
        // out of the button and the hover/pressed bg covers only the icon.
        const tsx = fs.readFileSync(path.join(srcDir, 'components', 'global_header', 'left_controls', 'switch_product_menu', 'switch_product_menu.tsx'), 'utf8');
        expect(tsx).toContain("'HeaderIconButton globalHeader-leftControls-productMenuButton'");
        expect(tsx).toContain('<ProductBranding/>');

        const el = mount('<div class="globalHeader-leftControls"><button id="b" class="HeaderIconButton globalHeader-leftControls-productMenuButton"><i class="icon-products"></i><div class="globalHeader-leftControls-productBranding-licensedEdition"></div></button></div>', '#b');
        for (const source2 of [css.headerIconButton + css.leftControls, css.leftControls + css.headerIconButton]) {
            expect(winner(source2, el, 'width')).not.toBe('var(--sp-control-height-32)');
        }
    });
});

// ---- 6. token rule on every added line ----------------------------------------------------------

describe('3b.4.3 token rule (ADR-053) on added declarations', () => {
    const ADDED: Array<[FileKey, string, Decl[]]> = [
        ['teamSidebar', '.team-sidebar', [{prop: 'background-color', value: 'var(--sp-appbar-bg)'}]],
        ['teamSidebar', ADD_TEAM, [{prop: 'border-radius', value: 'var(--sp-radius-8)'}]],
        ['teamSidebar', TEAM_ICON, [
            {prop: 'width', value: 'var(--sp-control-height-40)'},
            {prop: 'height', value: 'var(--sp-control-height-40)'},
            {prop: 'box-sizing', value: 'border-box'},
            {prop: 'border', value: 'none'},
            {prop: 'border-radius', value: 'var(--sp-radius-8)'},
            {prop: 'background-color', value: 'transparent'},
            {prop: 'box-shadow', value: 'none'},
            {prop: 'transition', value: TRANSITION},
        ]],
        ['teamSidebar', TEAM_ICON_HOVER, [{prop: 'background-color', value: 'var(--sp-nav-hover)'}, {prop: 'box-shadow', value: 'none'}]],
        ['teamSidebar', TEAM_ICON_PRESSED, [{prop: 'background-color', value: 'var(--sp-nav-selected)'}, {prop: 'box-shadow', value: 'none'}]],
        ['teamSidebar', TEAM_ICON_ACTIVE, [{prop: 'background-color', value: 'var(--sp-nav-selected)'}, {prop: 'box-shadow', value: 'none'}]],
        ['headerIconButton', HIB, [
            {prop: 'width', value: 'var(--sp-control-height-32)'},
            {prop: 'height', value: 'var(--sp-control-height-32)'},
            {prop: 'padding', value: '0'},
            {prop: 'border-radius', value: 'var(--sp-radius-4)'},
            {prop: 'transition', value: TRANSITION},
        ]],
        ['headerIconButton', HIB_HOVER, [{prop: 'background', value: HOVER_BG}]],
        ...HIB_PRESSED.map((s) => ['headerIconButton', s, [{prop: 'background', value: PRESSED_BG}]] as [FileKey, string, Decl[]]),
    ];

    test.each(ADDED)('%s %s: compiled declarations present and token-clean', (file, sel, expected) => {
        const decls = declsFor(css[file], sel);
        for (const e of expected) {
            expect(decls).toContainEqual(e);
        }
        expect(tokenViolations(expected)).toEqual([]);
    });

    test('the new team-icon and header-state rules contain no hex, $ var, banned var or rgb literal anywhere', () => {
        for (const sel of NEW_TEAM_ICON_SELECTORS) {
            expect([sel, tokenViolations(declsFor(css.teamSidebar, sel))]).toEqual([sel, []]);
        }
        for (const sel of NEW_HIB_STATE_SELECTORS) {
            expect([sel, tokenViolations(declsFor(css.headerIconButton, sel))]).toEqual([sel, []]);
        }
    });

    test('scss source of the new blocks has no hex or $ colour var', () => {
        const team = fs.readFileSync(FILES.teamSidebar, 'utf8');
        const start = team.indexOf('.team-container .TeamIcon {');
        expect(start).toBeGreaterThan(0);
        const end = team.indexOf('@media', start);
        const block = team.slice(start, end);
        expect(block).not.toMatch(/#[0-9a-f]{3,8}\b/i);
        expect(block).not.toMatch(/\$[a-z_-]/i);

        const hib = fs.readFileSync(FILES.headerIconButton, 'utf8');
        const hStart = hib.indexOf('&:not(.HeaderIconButton--toggled):hover');
        const hEnd = hib.indexOf('&:disabled', hStart);
        expect(hStart).toBeGreaterThan(0);
        const hBlock = hib.slice(hStart, hEnd);
        expect(hBlock).not.toMatch(/#[0-9a-f]{3,8}\b/i);
        expect(hBlock).not.toMatch(/\$[a-z_-]/i);
    });

    test('tokenViolations rejects the obvious regressions (guard against a vacuous pass)', () => {
        expect(tokenViolations([{prop: 'background-color', value: 'var(--sidebar-teambar-bg)'}])).toHaveLength(1);
        expect(tokenViolations([{prop: 'border-radius', value: 'var(--radius-m)'}])).toHaveLength(1);
        expect(tokenViolations([{prop: 'background', value: 'rgba(var(--center-channel-color-rgb), 0.08)'}])).toHaveLength(1);
        expect(tokenViolations([{prop: 'background', value: 'rgba(255, 255, 255, 0.08)'}])).toHaveLength(1);
        expect(tokenViolations([{prop: 'color', value: '#fff'}])).toHaveLength(1);
    });
});
