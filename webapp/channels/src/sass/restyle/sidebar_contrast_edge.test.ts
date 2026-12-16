// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import cssVars from 'css-vars-ponyfill';
import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';

import Preferences from 'mattermost-redux/constants/preferences';
import {setThemeDefaults} from 'mattermost-redux/utils/theme_utils';

import {applyThemeStyles} from 'utils/utils';

import {compileScss, declsFor} from './sp_scss_test_utils';

// 3b.7.20 + 3b.7.33 edge cases (ADR-053). The cascade is resolved in jsdom the same way left_sidebar.test.ts does it:
// every compiled rule that matches the mounted element, ordered by !important, specificity and source order, with
// :hover/:active rewritten to .is-hover/.is-active. Colour is inherited, so the painted colour is the winner on the
// element or its nearest ancestor that has one. Source order: _sidebar-left, _badge, then drafts_link.scss.

jest.mock('css-vars-ponyfill', () => jest.fn());

const srcDir = path.resolve(__dirname, '../..');
const FILES = {
    sidebarLeft: path.join(srcDir, 'sass', 'layout', '_sidebar-left.scss'),
    badge: path.join(srcDir, 'sass', 'components', '_badge.scss'),
    drafts: path.join(srcDir, 'components', 'drafts', 'drafts_link', 'drafts_link.scss'),
};
const css = {
    sidebarLeft: compileScss(FILES.sidebarLeft),
    badge: compileScss(FILES.badge),
    drafts: compileScss(FILES.drafts),
};
const SOURCE = `${css.sidebarLeft}\n${css.badge}\n${css.drafts}`;
const sidebarLines = fs.readFileSync(FILES.sidebarLeft, 'utf8').split('\n');
const draftsLines = fs.readFileSync(FILES.drafts, 'utf8').split('\n');

const NAV_72 = 'rgba(var(--sp-nav-text-rgb), 0.72)';
const SIDEBAR_72 = 'rgba(var(--sidebar-text-rgb), 0.72)';
const FLOOR = 4.5;

// ---- cascade --------------------------------------------------------------------------------------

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

type Hit = {selector: string; matched: string; prop: string; value: string; important: boolean; spec: Spec; order: number};

const parsed = postcss.parse(SOURCE);

function cascade(el: Element, props: string[]): Hit[] {
    const hits: Hit[] = [];
    let order = 0;
    parsed.walkRules((rule) => {
        if (insideAtRule(rule)) {
            return;
        }
        const matching = rule.selectors.map(toStateClasses).filter((s) => safeMatches(el, s));
        if (!matching.length) {
            return;
        }
        const best = matching.map((s) => ({s, sp: specificity(s)})).sort((a, b) => cmpSpec(a.sp, b.sp)).pop()!;
        rule.walkDecls((d) => {
            if (d.parent === rule && props.includes(d.prop)) {
                hits.push({selector: rule.selector, matched: best.s, prop: d.prop, value: d.value, important: Boolean(d.important), spec: best.sp, order: order++});
            }
        });
    });
    return hits.sort((x, y) => (Number(x.important) - Number(y.important)) || cmpSpec(x.spec, y.spec) || (x.order - y.order));
}

const winnerHit = (el: Element, props: string[]) => cascade(el, props).pop();

// Inherited colour: the winner on the element, else on the nearest ancestor that has one.
function paintedColor(el: Element): {hit: Hit; on: Element} {
    for (let e: Element | null = el; e; e = e.parentElement) {
        const hit = winnerHit(e, ['color']);
        if (hit) {
            return {hit, on: e};
        }
    }
    throw new Error('no colour in the cascade');
}

// opacity multiplies down the tree.
function effectiveOpacity(el: Element): number {
    let o = 1;
    for (let e: Element | null = el; e; e = e.parentElement) {
        const hit = winnerHit(e, ['opacity']);
        if (hit) {
            o *= parseFloat(hit.value);
        }
    }
    return o;
}

const bgWinner = (el: Element) => winnerHit(el, ['background', 'background-color']);

function mount(html: string, pick: string): Element {
    document.body.innerHTML = html;
    const el = document.querySelector(pick);
    if (!el) {
        throw new Error(`no element for ${pick}`);
    }
    return el;
}

const wrap = (inner: string) => `<div class="channel-view"><div id="SidebarContainer"><div class="SidebarNavContainer a11y__region">${inner}</div></div></div>`;

// sidebar_channel.tsx + sidebar_channel_link.tsx + channel_mention_badge.tsx
const rowHtml = (li = '', link = '', badge = '') => wrap(
    '<div class="SidebarChannelGroup a11y__section"><div class="SidebarChannelGroup_content"><ul class="NavGroupContent">' +
    `<li class="SidebarChannel expanded ${li}"><div class="SidebarChannel__dragHandle">` +
    `<a id="row" class="SidebarLink ${link}"><i id="icon" class="icon icon-globe"></i>` +
    '<div id="wrapper" class="SidebarChannelLinkLabel_wrapper"><span id="label" class="SidebarChannelLinkLabel">town-square</span></div>' +
    `<span id="unreadMentions" class="badge ${badge}"><span id="count" class="unreadMentions">3</span></span>` +
    '</a></div></li></ul></div></div>',
);

// sidebar_category_header.tsx
const headerHtml = (headerCls = '') => wrap(
    `<div class="SidebarChannelGroup a11y__section"><div class="SidebarChannelGroupHeader ${headerCls}">` +
    '<button id="btn" class="SidebarChannelGroupHeader_groupButton"><i id="chev" class="icon icon-chevron-down"></i>' +
    '<div id="text" class="SidebarChannelGroupHeader_text">Channels</div></button></div></div>',
);

// drafts_link.tsx: the NavLink gets .active when the Drafts view is open; ChannelMentionBadge always renders id="unreadMentions".
const draftsHtml = (link = '', badge = '', extra = '') => wrap(
    '<ul class="SidebarDrafts NavGroupContent nav nav-pills__container"><li class="SidebarChannel" id="sidebar-drafts-button">' +
    `<a id="sidebarItem_drafts" class="SidebarLink sidebar-item ${link}"><i class="icon icon-send-post icon-send"></i>` +
    '<div class="SidebarChannelLinkLabel_wrapper"><span class="SidebarChannelLinkLabel sidebar-item__name">Drafts</span></div>' +
    `<div><span id="unreadMentions" class="badge ${badge}"><i class="icon icon-draft-indicator icon-pencil-outline"></i>` +
    `<span id="draftCount" class="unreadMentions">2</span></span>${extra}</div></a></li></ul>`,
);

// ---- colour maths ---------------------------------------------------------------------------------

type RGB = number[];
type Theme = Record<string, string>;
const builtIn = Object.entries(Preferences.THEMES).filter(([k]) => k.startsWith('sticky_pigeon')) as Array<[string, Theme]>;

const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.substring(i, i + 2), 16));

function luminance(c: RGB): number {
    const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
}

function contrast(a: RGB, b: RGB): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

const over = (fg: RGB, alpha: number, bg: RGB): RGB => fg.map((v, i) => (alpha * v) + ((1 - alpha) * bg[i]));

// The colour values the sidebar uses, resolved against a theme (applyTheme slots + _sp_tokens aliases).
function resolveColour(value: string, t: Theme): {rgb: RGB; alpha: number} {
    const v = value.replace(/\s+/g, ' ').trim();
    const rgba = v.match(/^rgba\(var\(--(sp-nav-text-rgb|sidebar-text-rgb|sidebar-unread-text-rgb)\), ([\d.]+)\)$/);
    if (rgba) {
        return {rgb: hex(rgba[1] === 'sidebar-unread-text-rgb' ? t.sidebarUnreadText : t.sidebarText), alpha: parseFloat(rgba[2])};
    }
    const slot: Record<string, string> = {
        'var(--sidebar-text)': t.sidebarText,
        'var(--sp-nav-text)': t.sidebarText,
        'var(--sidebar-unread-text)': t.sidebarUnreadText,
    };
    if (slot[v]) {
        return {rgb: hex(slot[v]), alpha: 1};
    }
    throw new Error(`unresolved colour ${value}`);
}

const navBg = (t: Theme) => hex(t.sidebarBg);
const hoverBg = (t: Theme) => over(hex(t.sidebarText), 0.04, navBg(t)); // --sp-nav-hover
const selectedBg = (t: Theme) => over(hex(t.sidebarText), 0.08, navBg(t)); // --sp-nav-selected

function ratioOf(value: string, t: Theme, bg: RGB, opacity = 1): number {
    const c = resolveColour(value, t);
    return contrast(over(c.rgb, c.alpha * opacity, bg), bg);
}

// ---- 3b.7.20 -------------------------------------------------------------------------------------

describe('3b.7.20 AC: source lines', () => {
    test.each([
        [173, SIDEBAR_72],
        [562, NAV_72],
        [656, NAV_72],
        [865, SIDEBAR_72],
    ])('_sidebar-left.scss:%i is `color: %s; // ADR-053` (line number pinned)', (line, value) => {
        expect(sidebarLines[line - 1].trim()).toBe(`color: ${value}; // ADR-053`);
    });

    test('the old 0.5 / 0.64 values are gone from the four edited rules', () => {
        for (const line of [173, 562, 656, 865]) {
            expect(sidebarLines[line - 1]).not.toMatch(/0\.5\)|0\.64\)/);
        }
    });

    test('each edited line carries exactly one ADR-053 marker and no literal colour', () => {
        for (const line of [173, 562, 656, 865]) {
            expect(sidebarLines[line - 1].match(/\/\/ ADR-053/g)).toHaveLength(1);
            expect(sidebarLines[line - 1]).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(\s*\d/i);
        }
    });

    test('unread text keeps --sidebar-unread-text (labels, icons and the untouched invite button)', () => {
        const unread = ['#SidebarContainer .SidebarChannel.unread .SidebarChannelLinkLabel', '#SidebarContainer .SidebarChannel.unread .SidebarLink > i',
            '#SidebarContainer .SidebarChannelNavigator__inviteMembersLhsButton--untouched'];
        for (const sel of unread) {
            expect(declsFor(css.sidebarLeft, sel).find((d) => d.prop === 'color')?.value).toBe('var(--sidebar-unread-text)');
        }
    });

    test('hover / menuOpen and active backgrounds are unchanged', () => {
        expect(declsFor(css.sidebarLeft, '#SidebarContainer .SidebarChannel .SidebarLink:hover').find((d) => d.prop === 'background-color')?.value).toBe('var(--sp-nav-hover)');
        expect(declsFor(css.sidebarLeft, '#SidebarContainer .SidebarChannel .SidebarLink.menuOpen').find((d) => d.prop === 'background-color')?.value).toBe('var(--sp-nav-hover)');
        expect(declsFor(css.sidebarLeft, '#SidebarContainer .SidebarChannel.active .SidebarLink').find((d) => d.prop === 'background')?.value).toBe('var(--sp-nav-selected)');
        expect(declsFor(css.sidebarLeft, '#SidebarContainer .SidebarLink.selected').find((d) => d.prop === 'background')?.value).toBe('rgba(var(--sidebar-text-active-border-rgb), 0.64)');
    });
});

describe('3b.7.20 cascade in jsdom: who paints the text', () => {
    test('category header text: groupButton wins with nav-text 0.72', () => {
        const {hit, on} = paintedColor(mount(headerHtml(), '#text'));
        expect(on.id).toBe('btn');
        expect(hit.value).toBe(NAV_72);
    });

    test('invite / add-channels button paints sidebar-text 0.72; --untouched paints unread text', () => {
        const html = (cls: string) => wrap(`<li id="inv" class="SidebarChannelNavigator__inviteMembersLhsButton ${cls}"><span id="t">Invite</span></li>`);
        expect(paintedColor(mount(html(''), '#t')).hit.value).toBe(SIDEBAR_72);
        expect(paintedColor(mount(html('SidebarChannelNavigator__inviteMembersLhsButton--untouched'), '#t')).hit.value).toBe('var(--sidebar-unread-text)');
        const add = wrap('<button class="SidebarChannelNavigator__addChannelsCtaLhsButton"><span id="t">Add</span></button>');
        expect(paintedColor(mount(add, '#t')).hit.value).toBe(SIDEBAR_72);
    });

    test('the .SidebarChannel li itself resolves to sidebar-text 0.72', () => {
        const li = mount(rowHtml(), 'li.SidebarChannel');
        expect(winnerHit(li, ['color'])?.value).toBe(SIDEBAR_72);
    });

    // FINDING: the 0.72 on .SidebarChannel (L865) never reaches a row label: .SidebarChannel .SidebarLink (L1026) sets
    // nav-text 0.8 on the <a>, and the label inherits from it. Contrast is still met (0.8 > 0.72).
    test('unselected, read row label inherits nav-text 0.8 from `.SidebarChannel .SidebarLink` (L1026), not the li 0.72', () => {
        const {hit, on} = paintedColor(mount(rowHtml(), '#label'));
        expect(on.id).toBe('row');
        expect(hit.matched).toBe('#SidebarContainer .SidebarChannel .SidebarLink');
        expect(hit.value).toBe('rgba(var(--sp-nav-text-rgb), 0.8)');
    });

    test('hovered, read row label: same winner as rest (hover changes background only)', () => {
        const {hit} = paintedColor(mount(rowHtml('', 'is-hover'), '#label'));
        expect(hit.value).toBe('rgba(var(--sp-nav-text-rgb), 0.8)');
        expect(bgWinner(document.querySelector('#row')!)?.value).toBe('var(--sp-nav-hover)');
    });

    test('active row label: `.SidebarChannel.active .SidebarLink .SidebarChannelLinkLabel` paints --sidebar-text, not 0.72', () => {
        const {hit, on} = paintedColor(mount(rowHtml('active'), '#label'));
        expect(on.id).toBe('label');
        expect(hit.value).toBe('var(--sidebar-text)');
        expect(hit.selector).toContain('.active .SidebarLink .SidebarChannelLinkLabel');
    });

    test('active via `.active.SidebarLink` on the link (dragHandle child) also paints --sidebar-text', () => {
        const {hit} = paintedColor(mount(rowHtml('', 'active'), '#label'));
        expect(hit.value).toBe('var(--sidebar-text)');
    });

    test('selected link (multi-select): `.SidebarLink.selected` paints sidebar-text at alpha 1', () => {
        const {hit, on} = paintedColor(mount(rowHtml('', 'selected'), '#label'));
        expect(on.id).toBe('row');
        expect(hit.value).toBe('rgba(var(--sidebar-text-rgb), 1)');
    });

    test('unread row label and icon: `.SidebarChannel.unread …` paints --sidebar-unread-text', () => {
        const label = paintedColor(mount(rowHtml('unread'), '#label'));
        expect(label.hit.value).toBe('var(--sidebar-unread-text)');
        expect(label.hit.selector).toContain('.SidebarChannel.unread .SidebarChannelLinkLabel');
        expect(paintedColor(document.querySelector('#icon')!).hit.value).toBe('var(--sidebar-unread-text)');
    });

    test('unread + hover keeps --sidebar-unread-text', () => {
        expect(paintedColor(mount(rowHtml('unread', 'is-hover'), '#label')).hit.value).toBe('var(--sidebar-unread-text)');
    });

    test('unread + active: the unread rule and the active rule tie at (1,3,0)+; record the winner', () => {
        const {hit} = paintedColor(mount(rowHtml('unread active'), '#label'));
        expect(['var(--sidebar-unread-text)', 'var(--sidebar-text)']).toContain(hit.value);
    });

    test('muted row: wrapper opacity 0.4 (L1041) still applies, colour winner unchanged', () => {
        const label = mount(rowHtml('', 'muted'), '#label');
        expect(paintedColor(label).hit.value).toBe('rgba(var(--sp-nav-text-rgb), 0.8)');
        expect(effectiveOpacity(label)).toBeCloseTo(0.4, 5);
    });

    test('muted category header: text opacity 0.4 (L584) on top of the 0.72', () => {
        const text = mount(headerHtml('muted'), '#text');
        expect(paintedColor(text).hit.value).toBe(NAV_72);
        expect(effectiveOpacity(text)).toBeCloseTo(0.4, 5);
    });
});

describe('3b.7.20 contrast on both built-in themes', () => {
    test('there are exactly two built-in Sticky Pigeon themes', () => {
        expect(builtIn).toHaveLength(2);
    });

    test.each(builtIn)('%s: 0.72 text is >= 4.5:1 on the nav bg and on the hover bg', (_n, t) => {
        expect(ratioOf(NAV_72, t, navBg(t))).toBeGreaterThanOrEqual(FLOOR);
        expect(ratioOf(SIDEBAR_72, t, hoverBg(t))).toBeGreaterThanOrEqual(FLOOR);
    });

    test.each(builtIn)('%s: painted read-row label (cascade winner) is >= 4.5:1 at rest and on hover', (_n, t) => {
        const rest = paintedColor(mount(rowHtml(), '#label')).hit.value;
        const hov = paintedColor(mount(rowHtml('', 'is-hover'), '#label')).hit.value;
        expect(ratioOf(rest, t, navBg(t))).toBeGreaterThanOrEqual(FLOOR);
        expect(ratioOf(hov, t, hoverBg(t))).toBeGreaterThanOrEqual(FLOOR);
    });

    test.each(builtIn)('%s: painted category header and invite button are >= 4.5:1 on the nav bg', (_n, t) => {
        expect(ratioOf(paintedColor(mount(headerHtml(), '#text')).hit.value, t, navBg(t))).toBeGreaterThanOrEqual(FLOOR);
        const inv = wrap('<li class="SidebarChannelNavigator__inviteMembersLhsButton"><span id="t">Invite</span></li>');
        expect(ratioOf(paintedColor(mount(inv, '#t')).hit.value, t, navBg(t))).toBeGreaterThanOrEqual(FLOOR);
    });

    test.each(builtIn)('%s: active row label is >= 4.5:1 on --sp-nav-selected', (_n, t) => {
        expect(ratioOf(paintedColor(mount(rowHtml('active'), '#label')).hit.value, t, selectedBg(t))).toBeGreaterThanOrEqual(FLOOR);
    });

    test.each(builtIn)('%s: boundary: 0.72 passes where the old 0.64 row value is lower', (_n, t) => {
        expect(ratioOf(SIDEBAR_72, t, navBg(t))).toBeGreaterThan(ratioOf('rgba(var(--sidebar-text-rgb), 0.64)', t, navBg(t)));
    });

    // Muted rows/headers are meant to be dim; record the effective alpha and ratio, never fail.
    test.each(builtIn)('%s: muted row / header effective alpha recorded (0.8*0.4 = 0.32, 0.72*0.4 = 0.288)', (_n, t) => {
        const row = ratioOf('rgba(var(--sp-nav-text-rgb), 0.8)', t, navBg(t), 0.4);
        const head = ratioOf(NAV_72, t, navBg(t), 0.4);
        expect(row).toBeGreaterThan(1);
        expect(head).toBeGreaterThan(1);
    });

    test.todo('muted channel rows: _sidebar-left.scss:1041 opacity 0.4 over nav-text 0.8 (L1026) = alpha 0.32, below 4.5:1 on both built-in themes (intentional dim)');
    test.todo('muted category headers: _sidebar-left.scss:584 opacity 0.4 over nav-text 0.72 (L562/L656) = alpha 0.288, below 4.5:1 on both built-in themes (intentional dim)');
    test.todo('_sidebar-left.scss:865 `.SidebarChannel` 0.72 is shadowed for row text by `.SidebarChannel .SidebarLink` nav-text 0.8 at L1026; the edit has no visible effect on channel labels');
});

// ---- 3b.7.33 -------------------------------------------------------------------------------------

const DRAFTS_SEL = '#SidebarContainer .SidebarDrafts .SidebarLink .badge.badge:not(.urgent)';

describe('3b.7.33 drafts badge: rule and specificity', () => {
    test('drafts rule specificity is (1,5,0), mention rule (1,4,0)', () => {
        expect(specificity(DRAFTS_SEL)).toEqual([1, 5, 0]);
        expect(specificity('#SidebarContainer .SidebarChannel .SidebarLink .badge:not(.urgent)')).toEqual([1, 4, 0]);
    });

    test('the compiled drafts rule has exactly the five AC declarations', () => {
        const byProp = Object.fromEntries(declsFor(css.drafts, DRAFTS_SEL).map((d) => [d.prop, d.value]));
        expect(byProp).toEqual({
            display: 'inline-flex',
            'align-items': 'center',
            background: 'transparent',
            color: NAV_72,
            gap: 'var(--sp-space-4)',
        });
    });

    test('no literal colour anywhere in the drafts badge rule', () => {
        const values = declsFor(css.drafts, DRAFTS_SEL).map((d) => d.value).join(' ');
        expect(values).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(\s*\d|\b(white|black)\b/i);
    });

    test('the plain `.badge` drafts rule is gone (no second, weaker drafts badge colour)', () => {
        expect(declsFor(css.drafts, '#SidebarContainer .SidebarDrafts .SidebarLink .badge').find((d) => d.prop === 'color')).toBeUndefined();
        expect(draftsLines.some((l) => l.includes('color: var(--sidebar-text);') && l.includes('.badge'))).toBe(false);
    });
});

describe('3b.7.33 drafts badge: cascade in jsdom', () => {
    test('non-urgent drafts badge: drafts rule beats the mention rule for background and display', () => {
        const badge = mount(draftsHtml(), '#unreadMentions');
        const bg = bgWinner(badge)!;
        expect(bg.value).toBe('transparent');
        expect(bg.matched).toBe(DRAFTS_SEL);
        expect(winnerHit(badge, ['display'])?.value).toBe('inline-flex');
        expect(winnerHit(badge, ['gap'])?.value).toBe('var(--sp-space-4)');
    });

    // ChannelMentionBadge always renders id="unreadMentions", so drafts_link.scss:41
    // `#SidebarContainer .SidebarDrafts .SidebarLink #unreadMentions` (2,2,0) is the rule that paints the real badge.
    test('non-urgent drafts badge colour: `… .SidebarLink #unreadMentions` (2,2,0) wins and paints nav-text 0.72', () => {
        const badge = mount(draftsHtml(), '#unreadMentions');
        const hit = winnerHit(badge, ['color'])!;
        expect(hit.spec).toEqual([2, 2, 0]);
        expect(hit.matched).toBe('#SidebarContainer .SidebarDrafts .SidebarLink #unreadMentions');
        expect(hit.value).toBe(NAV_72);
        expect(paintedColor(mount(draftsHtml(), '#draftCount')).hit.value).toBe(NAV_72);
    });

    test('a badge without the id (selector-level check) does get the 0.72 colour', () => {
        const html = draftsHtml().replace('id="unreadMentions" ', '');
        const badge = mount(html, '.badge');
        expect(winnerHit(badge, ['color'])?.value).toBe(NAV_72);
    });

    test('selected Drafts item: `.SidebarLink.active #unreadMentions` paints --sidebar-text on --sp-nav-selected', () => {
        const badge = mount(draftsHtml('active'), '#unreadMentions');
        expect(winnerHit(badge, ['color'])?.value).toBe('var(--sidebar-text)');
        expect(bgWinner(document.querySelector('#sidebarItem_drafts')!)?.value).toBe('var(--sp-nav-selected)');
        expect(bgWinner(badge)?.value).toBe('transparent');
    });

    test('hovered Drafts item: badge stays visible and transparent', () => {
        const badge = mount(draftsHtml('is-hover'), '#unreadMentions');
        expect(winnerHit(badge, ['visibility'])?.value).toBe('visible');
        expect(bgWinner(badge)?.value).toBe('transparent');
    });

    test('urgent badge inside the drafts link keeps its filled style (drafts rule does not match)', () => {
        const badge = mount(draftsHtml('', 'urgent scheduledPostBadge'), '#unreadMentions');
        expect(safeMatches(badge, DRAFTS_SEL)).toBe(false);
        const bg = bgWinner(badge)!;
        expect(bg.value).toBe('var(--dnd-indicator)');
        expect(bg.prop).toBe('background-color');
        expect(winnerHit(badge, ['display'])?.value).not.toBe('inline-flex');
    });

    test('urgent drafts badge colour: `#unreadMentions.scheduledPostBadge.urgent` paints --sidebar-text (pre-existing)', () => {
        const badge = mount(draftsHtml('', 'urgent scheduledPostBadge'), '#unreadMentions');
        expect(winnerHit(badge, ['color'])?.value).toBe('var(--sidebar-text)');
    });

    test('channel-row mention badge (outside drafts) is untouched: mention bg/colour from L1076', () => {
        const badge = mount(rowHtml('unread'), '#unreadMentions');
        expect(safeMatches(badge, DRAFTS_SEL)).toBe(false);
        expect(bgWinner(badge)?.value).toBe('var(--mention-bg)');
        expect(winnerHit(badge, ['color'])?.value).toBe('var(--mention-color)');
        expect(winnerHit(badge, ['display'])?.value).not.toBe('inline-flex');
    });

    test('channel-row urgent badge outside drafts keeps the dnd fill', () => {
        const badge = mount(rowHtml('unread', '', 'urgent'), '#unreadMentions');
        expect(bgWinner(badge)?.value).toBe('var(--dnd-indicator)');
    });

    test('empty drafts link (no badge rendered): nothing to style, the label still resolves', () => {
        const html = draftsHtml().replace(/<span id="unreadMentions"[\s\S]*?<\/span><\/span>/, '');
        mount(html, '#sidebarItem_drafts');
        expect(document.querySelector('.badge')).toBeNull();
        expect(paintedColor(document.querySelector('.SidebarChannelLinkLabel')!).hit.value).toBe('rgba(var(--sp-nav-text-rgb), 0.8)');
    });
});

describe('3b.7.33 drafts count contrast', () => {
    test.each(builtIn)('%s: count at 0.72 is >= 4.5:1 on the nav bg and on the selected bg', (_n, t) => {
        expect(ratioOf(NAV_72, t, navBg(t))).toBeGreaterThanOrEqual(FLOOR);
        expect(ratioOf(NAV_72, t, selectedBg(t))).toBeGreaterThanOrEqual(FLOOR);
    });

    test.each(builtIn)('%s: painted count on a selected Drafts item is >= 4.5:1', (_n, t) => {
        const v = paintedColor(mount(draftsHtml('active'), '#draftCount')).hit.value;
        expect(ratioOf(v, t, selectedBg(t))).toBeGreaterThanOrEqual(FLOOR);
    });

    test.each(builtIn)('%s: painted count at rest is nav-text 0.72 and >= 4.5:1 on the nav bg and the hover bg', (_n, t) => {
        const v = paintedColor(mount(draftsHtml(), '#draftCount')).hit.value;
        expect(v).toBe(NAV_72);
        expect(ratioOf(v, t, navBg(t))).toBeGreaterThanOrEqual(FLOOR);
        expect(ratioOf(v, t, hoverBg(t))).toBeGreaterThanOrEqual(FLOOR);
    });

    test('drafts_link.scss:41 `#unreadMentions` colour is nav-text 0.72 with its ADR-053 marker; no 0.64 left', () => {
        expect(draftsLines[40].trim()).toBe(`color: ${NAV_72}; // ADR-053`);
        expect(declsFor(css.drafts, '#SidebarContainer .SidebarDrafts .SidebarLink #unreadMentions').find((d) => d.prop === 'color')?.value).toBe(NAV_72);
        expect(draftsLines.some((l) => l.includes('rgba(var(--sidebar-text-rgb), 0.64)'))).toBe(false);
    });
});

// ---- custom themes --------------------------------------------------------------------------------

describe('custom themes: the 0.72 derives from the theme variable', () => {
    const tokens = fs.readFileSync(path.join(srcDir, 'sass', 'base', '_sp_tokens.scss'), 'utf8');

    test('--sp-nav-text-rgb is declared once, at :root, aliasing --sidebar-text-rgb (no per-theme override)', () => {
        const decls = [...tokens.matchAll(/--sp-nav-text-rgb:\s*([^;]+);/g)].map((m) => m[1].trim());
        expect(decls).toEqual(['var(--sidebar-text-rgb)']);
        const rootBlock = tokens.slice(tokens.indexOf(':root {'), tokens.indexOf('}', tokens.indexOf(':root {')));
        expect(rootBlock).toContain('--sp-nav-text-rgb: var(--sidebar-text-rgb);');
    });

    test('the hover / selected ramps derive from --sp-nav-text-rgb too', () => {
        expect(tokens).toContain('--sp-nav-hover: rgba(var(--sp-nav-text-rgb), 0.04);');
        expect(tokens).toContain('--sp-nav-selected: rgba(var(--sp-nav-text-rgb), 0.08);');
    });

    test.each([
        ['custom light', {type: 'custom', sidebarBg: '#ffffff', sidebarText: '#123456', centerChannelBg: '#ffffff', centerChannelColor: '#000000'}, '18, 52, 86'],
        ['custom dark', {type: 'custom', sidebarBg: '#000000', sidebarText: '#abcdef', centerChannelBg: '#000000', centerChannelColor: '#ffffff'}, '171, 205, 239'],
    ])('%s: applyThemeStyles sets --sidebar-text-rgb from sidebarText and marks the theme custom-*', (_n, partial, expected) => {
        (cssVars as jest.Mock).mockClear();
        const theme = setThemeDefaults(partial as never);
        applyThemeStyles(theme);
        expect(document.documentElement.dataset.spTheme).toMatch(/^custom-(light|dark)$/);
        const vars = (cssVars as jest.Mock).mock.calls.at(-1)[0].variables;
        expect(vars['sidebar-text-rgb']).toBe(expected);
        expect(vars['sidebar-text']).toBe(partial.sidebarText);
    });

    test('every 3b.7.20 / 3b.7.33 colour goes through a var(), so a custom sidebarText flows into all of them', () => {
        const values = [
            ...[173, 562, 656, 865].map((l) => sidebarLines[l - 1]),
            ...declsFor(css.drafts, DRAFTS_SEL).filter((d) => d.prop === 'color').map((d) => d.value),
        ];
        for (const v of values) {
            expect(v).toMatch(/rgba\(var\(--(sp-nav-text-rgb|sidebar-text-rgb)\), 0\.72\)/);
        }
    });
});

// ---- ADR-054 fixtures ----------------------------------------------------------------------------

describe('ADR-054 icon_fill_to_color fixtures still resolve against the edited drafts_link.scss', () => {
    type Entry = {file: string; selectorPath: string[]; newDecl: {prop: string; value: string} | null};
    const fixture = JSON.parse(fs.readFileSync(path.join(srcDir, 'sass', '__fixtures__', 'icon_fill_to_color_a_h.json'), 'utf8')) as {entries: Entry[]};
    const drafts = fixture.entries.filter((e) => e.file === 'components/drafts/drafts_link/drafts_link.scss');

    test('drafts_link.scss has fixture entries', () => {
        expect(drafts.length).toBeGreaterThan(0);
    });

    test.each(drafts.map((e) => [e.selectorPath.join(' '), e] as [string, Entry]))('%s keeps its fixture declaration', (_s, e) => {
        const sel = e.selectorPath.join(' ');
        const found = declsFor(css.drafts, sel).find((d) => d.prop === e.newDecl?.prop);
        expect(found?.value).toBe(e.newDecl?.value);
    });

    test('neither ADR-054 fixture pins _sidebar-left.scss, so the four edited lines cannot break them', () => {
        for (const f of ['icon_fill_to_color_a_h.json', 'icon_fill_to_color_i_n.json']) {
            expect(fs.readFileSync(path.join(srcDir, 'sass', '__fixtures__', f), 'utf8')).not.toContain('_sidebar-left.scss');
        }
    });
});
