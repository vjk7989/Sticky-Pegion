// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

import {aliasTokens, rampTokens, sharedTokens} from '../tokens/sp_tokens';

// 3b.4.4: left sidebar restyle (docs/plans/phase-3b-restyle.md §2 row 3b.4.4, §1, §8).
// Compiled CSS is checked per selector; the state tests mount the real TSX class names in jsdom, collect every
// compiled rule whose selector matches (element.matches) and resolve the cascade by !important, specificity and
// source order. jsdom has no real :hover/:active, so those are rewritten to .is-hover/.is-active (same specificity).
// The cascade source is _sidebar-left.scss then _badge.scss: styles.scss loads layout/module before components/module.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');

const FILES = {
    sidebarLeft: path.join(srcDir, 'sass', 'layout', '_sidebar-left.scss'),
    badge: path.join(srcDir, 'sass', 'components', '_badge.scss'),
    sidebarHeader: path.join(srcDir, 'components', 'sidebar', 'sidebar_header', 'sidebar_header.scss'),
    unreadIndicator: path.join(srcDir, 'components', 'sidebar', 'unread_channel_indicator', 'unread_channel_indicator.scss'),
};
type FileKey = keyof typeof FILES;

const css = Object.fromEntries(Object.entries(FILES).map(([k, f]) => [k, compileScss(f)])) as Record<FileKey, string>;
const SOURCE = `${css.sidebarLeft}\n${css.badge}`;

const SC = '#SidebarContainer';
const ROW = `${SC} .SidebarChannel .SidebarLink`;
const ROW_HOVER = `${ROW}:hover`;
const ROW_MENU_OPEN = `${ROW}.menuOpen`;
const ROW_ACTIVE = [
    `${SC} .SidebarChannel > .active.SidebarLink`,
    `${SC} .SidebarChannel__dragHandle > .active.SidebarLink`,
    `${SC} .SidebarChannel.active .SidebarLink`,
];
const ROW_BADGE = `${ROW} .badge`;
const ROW_BADGE_NOT_URGENT = `${ROW} .badge:not(.urgent)`;
const GROUP_HEADER = `${SC} .SidebarChannelGroup .SidebarChannelGroupHeader`;
const GROUP_BUTTON = `${SC} .SidebarChannelGroupHeader_groupButton`;
const CHEVRON = `${GROUP_BUTTON} i.icon-chevron-down`;
const ROTATE = `${SC} .icon-rotate-minus-90`;
const UNREAD_LABEL = [
    `${SC} .SidebarChannel.unread .SidebarChannelLinkLabel`,
    `${SC} .SidebarChannel.unread .SidebarLink:hover .SidebarChannelLinkLabel`,
];
const HEADER_TITLE = '.sidebarHeaderContainer button#sidebarTeamMenuButton';
const UNREAD_PILL = '.nav-pills__unread-indicator';

const TEXT_80 = 'rgba(var(--sp-nav-text-rgb), 0.8)';
const TEXT_72 = 'rgba(var(--sp-nav-text-rgb), 0.72)';
const ROW_TRANSITION = 'background-color var(--sp-duration) var(--sp-ease)';
const SPRING = 'transform var(--sp-duration-transform) var(--sp-ease-spring)';
const STATUS_HOVER = 'color-mix(in srgb, rgb(var(--sp-nav-text-rgb)) 4%, var(--sp-nav-bg))';
const STATUS_ACTIVE = 'color-mix(in srgb, rgb(var(--sp-nav-text-rgb)) 8%, var(--sp-nav-bg))';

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

// Every declaration of `props` from rules that match `el`, in cascade order (winner last).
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

const winner = (el: Element, prop: string, source = SOURCE) => cascade(source, el, [prop]).pop()?.value;

// Background shorthand and longhand are resolved together; the winner's value is the painted colour source.
const bgWinner = (el: Element, source = SOURCE) => cascade(source, el, ['background', 'background-color']).pop()?.value;

function mount(html: string, pick: string): Element {
    document.body.innerHTML = html;
    const el = document.querySelector(pick);
    if (!el) {
        throw new Error(`no element for ${pick}`);
    }
    return el;
}

// sidebar_channel.tsx renders <li class="SidebarChannel expanded unread active"> with a .SidebarChannel__dragHandle
// around sidebar_channel_link.tsx's <a class="SidebarLink menuOpen muted unread-title selected">, which holds the
// channel icon, the label wrapper and channel_mention_badge.tsx's <span class="badge urgent">.
type RowOpts = {li?: string; link?: string; badge?: string; dm?: boolean};
const rowHtml = ({li = '', link = '', badge = '', dm = false}: RowOpts = {}) =>
    `<div class="channel-view"><div id="${SC.slice(1)}"><div class="SidebarNavContainer a11y__region">` +
    '<div class="SidebarChannelGroup a11y__section"><div class="SidebarChannelGroup_content"><ul class="NavGroupContent">' +
    `<li class="SidebarChannel expanded ${li}"><div class="SidebarChannel__dragHandle">` +
    `<a id="row" class="SidebarLink ${link}">` +
    (dm ? '<div class="DirectChannel__profile-picture status-wrapper"><span id="status" class="DirectChannel__status-icon status"></span></div>' : '<i id="icon" class="icon icon-globe"></i>') +
    '<div id="wrapper" class="SidebarChannelLinkLabel_wrapper"><span id="label" class="SidebarChannelLinkLabel">town-square</span></div>' +
    `<span id="unreadMentions" class="badge ${badge}"><span class="unreadMentions">3</span></span>` +
    '<div class="SidebarMenu MenuWrapper"></div>' +
    '</a></div></li></ul></div></div></div></div></div>';

// sidebar_category_header.tsx: <div class="SidebarChannelGroupHeader muted"><button class="SidebarChannelGroupHeader_groupButton">
// <i class="icon icon-chevron-down icon-rotate-minus-90 hide-arrow"/>...
const headerHtml = (iconCls: string, headerCls = '') =>
    `<div class="channel-view"><div id="${SC.slice(1)}"><div class="SidebarNavContainer a11y__region">` +
    '<div class="SidebarChannelGroup a11y__section">' +
    `<div class="SidebarChannelGroupHeader ${headerCls}"><button id="btn" class="SidebarChannelGroupHeader_groupButton" aria-expanded="true">` +
    `<i id="chev" class="icon icon-chevron-down ${iconCls}"></i>` +
    '<div id="text" class="SidebarChannelGroupHeader_text">Channels</div>' +
    '</button></div></div></div></div></div>';

// ---- 1. exact compiled tokens ---------------------------------------------------------------------

describe('3b.4.4 compiled declarations', () => {
    test('sidebar container background is --sp-nav-bg (mobile base rule)', () => {
        expect(resolved('sidebarLeft', SC)['background-color']).toBe('var(--sp-nav-bg)');
    });

    test('row: radius 6, text 14 at nav-text 0.8, background-color transition', () => {
        const r = resolved('sidebarLeft', ROW);
        expect(r['border-radius']).toBe('var(--sp-radius-6)');
        expect(r.color).toBe(TEXT_80);
        expect(r['font-size']).toBe('var(--sp-font-size-14)');
        expect(r.transition).toBe(ROW_TRANSITION);
    });

    test('row hover and menuOpen share --sp-nav-hover', () => {
        for (const sel of [ROW_HOVER, ROW_MENU_OPEN]) {
            expect(resolved('sidebarLeft', sel)['background-color']).toBe('var(--sp-nav-hover)');
        }
    });

    test('row active (all three selectors) uses --sp-nav-selected', () => {
        for (const sel of ROW_ACTIVE) {
            expect(resolved('sidebarLeft', sel).background).toBe('var(--sp-nav-selected)');
        }
    });

    test('unread label weight is the 600 token (was 630), on both unread selectors', () => {
        for (const sel of UNREAD_LABEL) {
            expect(resolved('sidebarLeft', sel)['font-weight']).toBe('var(--sp-font-weight-600)');
        }
    });

    test('category header: 12/600 at nav-text 0.72; header strip on --sp-nav-bg', () => {
        const b = resolved('sidebarLeft', GROUP_BUTTON);
        expect(b['font-size']).toBe('var(--sp-font-size-12)');
        expect(b['font-weight']).toBe('var(--sp-font-weight-600)');
        expect(b.color).toBe(TEXT_72);
        const h = resolved('sidebarLeft', GROUP_HEADER);
        expect(h.color).toBe(TEXT_72);
        expect(h['background-color']).toBe('var(--sp-nav-bg)');
    });

    test('chevron and collapsed rotation use the spring transform transition', () => {
        expect(resolved('sidebarLeft', CHEVRON).transition).toBe(SPRING);
        const rot = resolved('sidebarLeft', ROTATE);
        expect(rot.transition).toBe(SPRING);
        expect(rot.transform).toBe('rotate(-90deg)');
    });

    test('row badge: radius 16, 11/600, mention colours only when not urgent', () => {
        expect(declsFor(css.sidebarLeft, ROW_BADGE)).toEqual([
            {prop: 'border-radius', value: 'var(--sp-radius-16)'},
            {prop: 'font-size', value: 'var(--sp-font-size-11)'},
            {prop: 'font-weight', value: 'var(--sp-font-weight-600)'},
        ]);
        expect(declsFor(css.sidebarLeft, ROW_BADGE_NOT_URGENT)).toEqual([
            {prop: 'background', value: 'var(--mention-bg)'},
            {prop: 'color', value: 'var(--mention-color)'},
        ]);
    });

    test('unread pill: radius 16, weight 600, mention colours kept', () => {
        const r = resolved('unreadIndicator', UNREAD_PILL);
        expect(r['border-radius']).toBe('var(--sp-radius-16)');
        expect(r['font-weight']).toBe('var(--sp-font-weight-600)');
        expect(r.background).toBe('var(--mention-bg)');
        expect(r.color).toBe('var(--mention-color)');
    });

    test('sidebar header title is 16/600', () => {
        const r = resolved('sidebarHeader', HEADER_TITLE);
        expect(r['font-size']).toBe('var(--sp-font-size-16)');
        expect(r['font-weight']).toBe('var(--sp-font-weight-600)');
    });

    test('active marker keeps --sidebar-text-active-border', () => {
        for (const sel of [`${SC} .SidebarLink.active::before`, `${SC} .SidebarChannel.active .SidebarLink::before`]) {
            expect(resolved('sidebarLeft', sel).background).toBe('var(--sidebar-text-active-border)');
        }
    });

    test('status badge ring: exact color-mix values on hover/menuOpen and active', () => {
        for (const sel of [ROW_HOVER, ROW_MENU_OPEN]) {
            expect(resolved('sidebarLeft', sel)['--status-badge-bg']).toBe(STATUS_HOVER);
        }
        for (const sel of ROW_ACTIVE) {
            expect(resolved('sidebarLeft', sel)['--status-badge-bg']).toBe(STATUS_ACTIVE);
        }
    });
});

// ---- 2. cascade on real TSX classes ---------------------------------------------------------------

describe('3b.4.4 row states (cascade)', () => {
    test('plain row: transparent-to-sidebar, text 0.8, radius 6, transition', () => {
        const el = mount(rowHtml(), '#row');
        expect(bgWinner(el)).toBeUndefined();
        expect(winner(el, 'color')).toBe(TEXT_80);
        expect(winner(el, 'border-radius')).toBe('var(--sp-radius-6)');
        expect(winner(el, 'transition')).toBe(ROW_TRANSITION);
    });

    test('hover row paints --sp-nav-hover', () => {
        expect(bgWinner(mount(rowHtml({link: 'is-hover'}), '#row'))).toBe('var(--sp-nav-hover)');
    });

    test('menuOpen row (no hover) paints the hover colour', () => {
        expect(bgWinner(mount(rowHtml({link: 'menuOpen'}), '#row'))).toBe('var(--sp-nav-hover)');
    });

    test('active row paints --sp-nav-selected', () => {
        expect(bgWinner(mount(rowHtml({li: 'active'}), '#row'))).toBe('var(--sp-nav-selected)');
    });

    test.each([
        ['active + hover', {li: 'active', link: 'is-hover'}],
        ['active + menuOpen', {li: 'active', link: 'menuOpen'}],
        ['active + hover + menuOpen', {li: 'active', link: 'is-hover menuOpen'}],
        ['active + unread + hover', {li: 'active unread', link: 'is-hover unread-title'}],
    ])('%s stays --sp-nav-selected (hover must not win)', (_n, opts) => {
        expect(bgWinner(mount(rowHtml(opts), '#row'))).toBe('var(--sp-nav-selected)');
    });

    test('unread label is weight 600 in idle, hover and active rows', () => {
        for (const opts of [{li: 'unread'}, {li: 'unread', link: 'is-hover'}, {li: 'unread active'}, {li: 'unread active', link: 'is-hover'}]) {
            const label = mount(rowHtml(opts), '#label');
            expect(winner(label, 'font-weight')).toBe('var(--sp-font-weight-600)');
        }
    });

    test('unread + active: label colour is --sidebar-text (active), not unread text', () => {
        const label = mount(rowHtml({li: 'unread active'}), '#label');
        expect(winner(label, 'color')).toBe('var(--sidebar-text)');
    });

    test('read row label has no weight override (weight comes from the row, not 600)', () => {
        expect(winner(mount(rowHtml(), '#label'), 'font-weight')).toBeUndefined();
    });

    test.each([
        ['idle', {}],
        ['hover', {link: 'is-hover'}],
        ['active', {li: 'active'}],
        ['unread', {li: 'unread'}],
    ])('muted %s row: label wrapper, icon and badge keep opacity 0.4', (_n, opts: RowOpts) => {
        const html = rowHtml({...opts, link: `muted ${opts.link ?? ''}`});
        for (const pick of ['#wrapper', '#icon', '#unreadMentions']) {
            expect(winner(mount(html, pick), 'opacity')).toBe('0.4');
        }
    });

    test('muted row background still follows the state colours', () => {
        expect(bgWinner(mount(rowHtml({link: 'muted is-hover'}), '#row'))).toBe('var(--sp-nav-hover)');
        expect(bgWinner(mount(rowHtml({li: 'active', link: 'muted'}), '#row'))).toBe('var(--sp-nav-selected)');
    });

    test('status badge ring var resolves per state on the row', () => {
        const ring = (opts: RowOpts) => winner(mount(rowHtml({...opts, dm: true}), '#row'), '--status-badge-bg');
        expect(ring({})).toBe('var(--sidebar-bg)');
        expect(ring({link: 'is-hover'})).toBe(STATUS_HOVER);
        expect(ring({link: 'menuOpen'})).toBe(STATUS_HOVER);
        expect(ring({li: 'active'})).toBe(STATUS_ACTIVE);
        expect(ring({li: 'active', link: 'is-hover'})).toBe(STATUS_ACTIVE);
    });

    test('status icon paints from --status-badge-bg', () => {
        expect(bgWinner(mount(rowHtml({dm: true}), '#status'))).toBe('var(--status-badge-bg, var(--sidebar-bg))');
    });

    test('active marker ::before rule matches an active row', () => {
        const el = mount(rowHtml({li: 'active'}), '#row');
        expect(safeMatches(el, `${SC} .SidebarChannel.active .SidebarLink`)).toBe(true);
    });
});

// ---- 3. badges ------------------------------------------------------------------------------------

describe('3b.4.4 badges', () => {
    const selectorsIn = (source: string) => {
        const out: string[] = [];
        postcss.parse(source).walkRules((r) => {
            if (!insideAtRule(r)) {
                out.push(...r.selectors);
            }
        });
        return out;
    };

    test('new badge selectors out-rank every _badge.scss #SidebarContainer badge selector', () => {
        const badgeSels = selectorsIn(css.badge);
        const old = ['.channel-view #SidebarContainer .badge', '.channel-view #SidebarContainer .active .badge', '.channel-view #SidebarContainer .badge.persistent'];
        for (const s of old) {
            expect(badgeSels).toContain(s);
        }
        const leftSels = selectorsIn(css.sidebarLeft);
        expect(leftSels).toContain(ROW_BADGE);
        expect(leftSels).toContain(ROW_BADGE_NOT_URGENT);
        expect(specificity(ROW_BADGE)).toEqual([1, 3, 0]);
        expect(specificity(ROW_BADGE_NOT_URGENT)).toEqual([1, 4, 0]);
        expect(cmpSpec(specificity(ROW_BADGE), specificity('.channel-view #SidebarContainer .badge'))).toBeGreaterThan(0);
        for (const s of old) {
            expect(cmpSpec(specificity(ROW_BADGE_NOT_URGENT), specificity(s))).toBeGreaterThan(0);
        }
    });

    test.each([
        ['idle row', {}],
        ['active row', {li: 'active'}],
        ['unread row', {li: 'unread'}],
    ])('non-urgent badge in %s: radius 16, 11/600, mention colours', (_n, opts: RowOpts) => {
        const el = mount(rowHtml(opts), '#unreadMentions');
        expect(winner(el, 'border-radius')).toBe('var(--sp-radius-16)');
        expect(winner(el, 'font-size')).toBe('var(--sp-font-size-11)');
        expect(winner(el, 'font-weight')).toBe('var(--sp-font-weight-600)');
        expect(bgWinner(el)).toBe('var(--mention-bg)');
        expect(winner(el, 'color')).toBe('var(--mention-color)');
    });

    test.each([
        ['idle row', {}],
        ['active row', {li: 'active'}],
    ])('urgent badge in %s keeps its red and white text, gets radius 16', (_n, opts: RowOpts) => {
        const el = mount(rowHtml({...opts, badge: 'urgent'}), '#unreadMentions');
        expect(bgWinner(el)).toBe('var(--dnd-indicator)');
        expect(winner(el, 'color')).toBe('#fff');
        expect(winner(el, 'border-radius')).toBe('var(--sp-radius-16)');
    });

    test('badge hides on hover but urgent badge stays visible', () => {
        expect(winner(mount(rowHtml({link: 'is-hover'}), '#unreadMentions'), 'visibility')).toBe('hidden');
        expect(winner(mount(rowHtml({link: 'is-hover', badge: 'urgent'}), '#unreadMentions'), 'visibility')).toBe('visible');
    });

    test.each([
        ['team sidebar', '<div class="channel-view"><div class="team-sidebar"><span id="b" class="badge">2</span></div></div>', '8px', 'var(--mention-bg)'],
        ['#SidebarContainer outside a channel row', '<div class="channel-view"><div id="SidebarContainer"><div class="SidebarChannelNavigator"><span id="b" class="badge">2</span></div></div></div>', '8px', 'var(--mention-bg)'],
        ['.SidebarLink outside .SidebarChannel', '<div class="channel-view"><div id="SidebarContainer"><a class="SidebarLink"><span id="b" class="badge">2</span></a></div></div>', '8px', 'var(--mention-bg)'],
        ['center channel', '<div class="channel-view"><div class="post"><span id="b" class="badge">2</span></div></div>', '100px', undefined],
    ])('badge in %s is untouched by the new rule', (_n, html, radius, bg) => {
        const el = mount(html, '#b');
        expect(winner(el, 'border-radius')).toBe(radius);
        expect(bgWinner(el)).toBe(bg);
        expect(winner(el, 'font-weight')).not.toBe('var(--sp-font-weight-600)');
    });
});

// ---- 4. chevron both directions --------------------------------------------------------------------

describe('3b.4.4 chevron', () => {
    test('expanded (no rotate class): spring transition, no transform; .icon 0.15s loses', () => {
        const el = mount(headerHtml(''), '#chev');
        const hits = cascade(SOURCE, el, ['transition']);
        expect(hits.map((h) => h.value)).toContain('transform 0.15s ease-out');
        expect(hits.pop()?.value).toBe(SPRING);
        expect(winner(el, 'transform')).toBeUndefined();
    });

    test('collapsed (icon-rotate-minus-90): spring transition, rotate(-90deg)', () => {
        const el = mount(headerHtml('icon-rotate-minus-90'), '#chev');
        expect(winner(el, 'transition')).toBe(SPRING);
        expect(winner(el, 'transform')).toBe('rotate(-90deg)');
    });

    test('toggling the class on the same element keeps the spring transition both ways', () => {
        const el = mount(headerHtml(''), '#chev');
        el.classList.add('icon-rotate-minus-90');
        expect(winner(el, 'transition')).toBe(SPRING);
        el.classList.remove('icon-rotate-minus-90');
        expect(winner(el, 'transition')).toBe(SPRING);
    });

    test('hide-arrow chevron is hidden; muted header dims chevron and text', () => {
        expect(winner(mount(headerHtml('hide-arrow'), '#chev'), 'visibility')).toBe('hidden');
        expect(winner(mount(headerHtml('', 'muted'), '#chev'), 'opacity')).toBe('0.4');
        expect(winner(mount(headerHtml('', 'muted'), '#text'), 'opacity')).toBe('0.4');
    });

    test('category header button resolves 12/600 at nav-text 0.72', () => {
        const el = mount(headerHtml(''), '#btn');
        expect(winner(el, 'font-size')).toBe('var(--sp-font-size-12)');
        expect(winner(el, 'font-weight')).toBe('var(--sp-font-weight-600)');
        expect(winner(el, 'color')).toBe(TEXT_72);
    });

    test('rotate class on an icon outside a category header also springs (shared helper)', () => {
        const el = mount('<div id="SidebarContainer"><i id="x" class="icon icon-rotate-minus-90"></i></div>', '#x');
        expect(winner(el, 'transition')).toBe(SPRING);
    });
});

// ---- 6. desktop media ------------------------------------------------------------------------------

describe('3b.4.4 desktop media', () => {
    test('#SidebarContainer keeps background: none at min-width 769px', () => {
        const found: Decl[] = [];
        postcss.parse(css.sidebarLeft).walkAtRules('media', (at) => {
            if (at.params.replace(/\s+/g, ' ') !== 'screen and (min-width: 769px)') {
                return;
            }
            at.walkRules((r) => {
                if (r.selectors.includes(SC)) {
                    r.walkDecls((d) => {
                        found.push({prop: d.prop, value: d.value});
                    });
                }
            });
        });
        expect(found).toContainEqual({prop: 'background', value: 'none'});
    });

    test('base (mobile) rule still sets --sp-nav-bg and nothing else paints the container outside media', () => {
        const el = mount('<div id="SidebarContainer"></div>', '#SidebarContainer');
        expect(bgWinner(el)).toBe('var(--sp-nav-bg)');
    });
});

// ---- 7. token rule on every added line ------------------------------------------------------------

const ADDED: Array<[FileKey, string, Decl[]]> = [
    ['sidebarLeft', SC, [{prop: 'background-color', value: 'var(--sp-nav-bg)'}]],
    ['sidebarLeft', GROUP_HEADER, [{prop: 'background-color', value: 'var(--sp-nav-bg)'}, {prop: 'color', value: TEXT_72}]],
    ['sidebarLeft', GROUP_BUTTON, [
        {prop: 'color', value: TEXT_72},
        {prop: 'font-size', value: 'var(--sp-font-size-12)'},
        {prop: 'font-weight', value: 'var(--sp-font-weight-600)'},
    ]],
    ['sidebarLeft', CHEVRON, [{prop: 'transition', value: SPRING}]],
    ['sidebarLeft', ROW, [
        {prop: 'border-radius', value: 'var(--sp-radius-6)'},
        {prop: 'color', value: TEXT_80},
        {prop: 'font-size', value: 'var(--sp-font-size-14)'},
        {prop: 'transition', value: ROW_TRANSITION},
    ]],
    ['sidebarLeft', ROW_BADGE, [
        {prop: 'border-radius', value: 'var(--sp-radius-16)'},
        {prop: 'font-size', value: 'var(--sp-font-size-11)'},
        {prop: 'font-weight', value: 'var(--sp-font-weight-600)'},
    ]],
    ['sidebarLeft', ROW_BADGE_NOT_URGENT, [{prop: 'background', value: 'var(--mention-bg)'}, {prop: 'color', value: 'var(--mention-color)'}]],
    ['sidebarLeft', ROW_HOVER, [{prop: '--status-badge-bg', value: STATUS_HOVER}, {prop: 'background-color', value: 'var(--sp-nav-hover)'}]],
    ['sidebarLeft', ROW_ACTIVE[2], [{prop: '--status-badge-bg', value: STATUS_ACTIVE}, {prop: 'background', value: 'var(--sp-nav-selected)'}]],
    ['sidebarLeft', UNREAD_LABEL[0], [{prop: 'font-weight', value: 'var(--sp-font-weight-600)'}]],
    ['sidebarLeft', ROTATE, [{prop: 'transition', value: SPRING}]],
    ['sidebarHeader', HEADER_TITLE, [{prop: 'font-size', value: 'var(--sp-font-size-16)'}, {prop: 'font-weight', value: 'var(--sp-font-weight-600)'}]],
    ['unreadIndicator', UNREAD_PILL, [{prop: 'border-radius', value: 'var(--sp-radius-16)'}, {prop: 'font-weight', value: 'var(--sp-font-weight-600)'}]],
];

describe('3b.4.4 token rule (ADR-053) on added lines', () => {
    test.each(ADDED)('%s %s: added declarations are compiled and token-clean', (file, sel, decls) => {
        const compiled = declsFor(css[file], sel);
        for (const d of decls) {
            expect(compiled).toContainEqual(d);
        }
        expect(tokenViolations(decls)).toEqual([]);
    });

    test('every --sp-* var used by the added lines is defined in sp_tokens', () => {
        const defined = new Set([...aliasTokens, ...rampTokens, ...sharedTokens].map(([k]) => k));
        const used = new Set(ADDED.flatMap(([, , ds]) => ds.flatMap((d) => [...d.value.matchAll(/var\(\s*(--sp-[\w-]+)/g)].map((m) => m[1]))));
        expect(used.size).toBeGreaterThan(10);
        for (const v of used) {
            expect(defined).toContain(v);
        }
    });

    test('nav hover/selected ramps are 4% / 8% alphas of the nav text (status ring percentages match)', () => {
        const ramps = Object.fromEntries(rampTokens);
        expect(ramps['--sp-nav-hover']).toBe('rgba(var(--sp-nav-text-rgb), 0.04)');
        expect(ramps['--sp-nav-selected']).toBe('rgba(var(--sp-nav-text-rgb), 0.08)');
        expect(STATUS_HOVER).toContain(' 4%,');
        expect(STATUS_ACTIVE).toContain(' 8%,');
    });

    test('old values are gone from the restyled rules', () => {
        const src = fs.readFileSync(FILES.sidebarLeft, 'utf8');
        expect(src).not.toMatch(/font-weight:\s*630/);
        expect(src).not.toMatch(/transition: transform 0\.15s ease-out;\n\s*\n\s*\/\* should match collapse animation speed \*\/\n\s*\}\n\n\s*:root/);
        expect(declsFor(css.sidebarLeft, ROW_HOVER)).not.toContainEqual({prop: 'background-color', value: 'var(--sidebar-text-hover-bg)'});
        expect(declsFor(css.sidebarLeft, ROW).map((d) => d.value)).not.toContain('rgba(var(--sidebar-text-rgb), 0.64)');
        expect(declsFor(css.sidebarLeft, GROUP_BUTTON).map((d) => d.value)).not.toContain('rgba(var(--sidebar-text-rgb), 0.64)');
    });
});
