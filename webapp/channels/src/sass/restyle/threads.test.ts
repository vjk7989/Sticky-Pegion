// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';
import React from 'react';

import DraftsAndSchedulePostsPageHeader from 'components/drafts/drafts_and_schedule_posts_page_header';
import Header from 'components/widgets/header';

import {renderWithContext} from 'tests/react_testing_utils';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

// 3b.4.11: global threads list, thread rows and the shared widget header (docs/plans/phase-3b-restyle.md §2 row
// 3b.4.11, §1, §8). The scss files are compiled and checked as compiled CSS. The state tests build the DOM the
// TSX renders (class names are checked against the TSX source), pick every compiled rule whose selector matches
// (element.matches) and resolve the cascade by !important, specificity and source order. jsdom has no real
// :hover/:focus/:focus-within and :has() support is not relied on, so those are rewritten to state classes of
// the same specificity.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const threadsDir = path.join(srcDir, 'components', 'threading', 'global_threads');

const FILES = {
    globalThreads: path.join(threadsDir, 'global_threads.scss'),
    item: path.join(threadsDir, 'thread_item', 'thread_item.scss'),
    list: path.join(threadsDir, 'thread_list', 'thread_list.scss'),
    pane: path.join(threadsDir, 'thread_pane', 'thread_pane.scss'),
    header: path.join(srcDir, 'components', 'widgets', 'header', 'header.scss'),
};
const DRAFTS_FILE = path.join(srcDir, 'components', 'drafts', 'drafts_and_schedule_posts.scss');
const TOKENS_FILE = path.join(sassDir, 'base', '_sp_tokens.scss');

const css = {
    globalThreads: compileScss(FILES.globalThreads),
    item: compileScss(FILES.item),
    list: compileScss(FILES.list),
    pane: compileScss(FILES.pane),
    header: compileScss(FILES.header),
};
const draftsCss = compileScss(DRAFTS_FILE);
const tokensCss = compileScss(TOKENS_FILE);

function resolved(source: string, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(source, selector)) {
        out[d.prop] = d.value;
    }
    return out;
}

// :root custom properties of _sp_tokens.scss.
const rootTokens: Record<string, string> = resolved(tokensCss, ':root');

// px value of a literal or a var(--sp-*) token defined in :root.
function px(value: string): number {
    const v = value.trim();
    const m = (/^var\(\s*(--[\w-]+)\s*\)$/).exec(v);
    const lit = m ? rootTokens[m[1]] : v;
    const ok = lit !== undefined && ((/^-?[\d.]+px$/).test(lit.trim()) || lit.trim() === '0');
    if (!ok) {
        throw new Error(`not a px value: ${value} (${lit})`);
    }
    return parseFloat(lit);
}

function splitSpaces(s: string): string[] {
    return s.trim().split(/\s+(?![^(]*\))/);
}

function paddingSides(shorthand: string): {top: string; right: string; bottom: string; left: string} {
    const v = splitSpaces(shorthand);
    const [top, right = top, bottom = top, left = right] = v;
    return {top, right, bottom, left};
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

// Each rewrite keeps the specificity: a pseudo-class and :has([attr]) both count (0,1,0), as does one class.
const toStateClasses = (sel: string) => sel.
    replace(/:has\(\[aria-expanded="?true"?\]\)/g, '.is-menu-open').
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

// Rules nested in an at-rule (@media, @keyframes) never apply here: these tests model the desktop layout.
function applies(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if ((p as AtRule).type === 'atrule') {
            return false;
        }
    }
    return true;
}

type Hit = {selector: string; prop: string; value: string; important: boolean; spec: Spec; order: number};

// Every declaration of `prop` from rules that match `el`, across `sources` in load order (winner last).
function cascade(sources: string[], el: Element, prop: string | string[]): Hit[] {
    const props = typeof prop === 'string' ? [prop] : prop;
    const hits: Hit[] = [];
    let order = 0;
    postcss.parse(sources.join('\n')).walkRules((rule) => {
        if (!applies(rule)) {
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

const winner = (sources: string[], el: Element, prop: string | string[]) => cascade(sources, el, prop).pop()?.value;

function mount(html: string, pick: string): Element {
    document.body.innerHTML = html;
    const el = document.querySelector(pick);
    if (!el) {
        throw new Error(`no element for ${pick}`);
    }
    return el;
}

// Markup of thread_item.tsx (classes checked against the source below), inside the thread_list.tsx list.
const itemHtml = (cls: string, opts: {menuOpen?: boolean; mentions?: boolean} = {}) =>
    `<div class="ThreadList"><div class="threads"><div id="row" class="ThreadItem ${cls}" tabindex="0" role="link">` +
    '<div class="thread-item-header" id="hdr">' +
    `<div class="indicator" id="ind">${opts.mentions ? '<div class="dot-mentions" id="dot">3</div>' : '<div class="dot-unreads" id="dot"></div>'}</div>` +
    '<div class="ThreadItem__author" id="author">Author</div><div class="ThreadItem__tags"></div>' +
    '<time class="alt-hidden" id="time">1:00</time></div>' +
    `<div class="menu-anchor alt-visible"><button class="btn" aria-expanded="${opts.menuOpen ? 'true' : 'false'}"></button></div>` +
    '<div class="preview" id="preview" dir="auto"><p>hi</p></div>' +
    '<div class="activity" id="activity">2 replies</div>' +
    '</div></div></div>';

const ITEM_SOURCES = [css.item, css.list, css.globalThreads];
const rowBg = (cls: string, opts: {menuOpen?: boolean} = {}) => winner(ITEM_SOURCES, mount(itemHtml(cls, opts), '#row'), ['background', 'background-color']);

// ---- 0. the DOM the tests build matches the TSX -------------------------------------------------

describe('3b.4.11 test markup matches the TSX', () => {
    const itemTsx = fs.readFileSync(path.join(threadsDir, 'thread_item', 'thread_item.tsx'), 'utf8');
    const listTsx = fs.readFileSync(path.join(threadsDir, 'thread_list', 'thread_list.tsx'), 'utf8');
    const paneTsx = fs.readFileSync(path.join(threadsDir, 'thread_pane', 'thread_pane.tsx'), 'utf8');

    test.each([
        "'ThreadItem'", "'has-unreads'", "'is-selected'", "className='thread-item-header'", "className='indicator'",
        "'dot-mentions'", "className='dot-unreads'", "className='ThreadItem__author'", "className='alt-hidden'",
        "className='menu-anchor alt-visible'", "className='preview'", "className='activity'",
    ])('thread_item.tsx uses %s', (cls) => {
        expect(itemTsx).toContain(cls);
    });

    test('the indicator is rendered inside .thread-item-header, before the author', () => {
        const hdr = itemTsx.indexOf("className='thread-item-header'");
        const ind = itemTsx.indexOf("className='indicator'");
        const author = itemTsx.indexOf("className='ThreadItem__author'");
        expect(hdr).toBeGreaterThan(-1);
        expect(ind).toBeGreaterThan(hdr);
        expect(author).toBeGreaterThan(ind);
    });

    test('thread_list.tsx renders the widget Header inside .ThreadList; thread_pane.tsx inside .ThreadPane', () => {
        expect(listTsx).toContain("className={'ThreadList'}");
        expect(listTsx).toContain('<Header');
        expect(paneTsx).toContain("className='ThreadPane'");
        expect(paneTsx).toContain("className='ThreadPane___header'");
        expect(paneTsx).toMatch(/<h3>\s*<span className='separated'>/);
    });
});

// ---- 1. exact tokens per AC selector ------------------------------------------------------------

describe('3b.4.11 exact tokens per AC selector', () => {
    test('row rest: list-row background, divider border, padding 12/16/12/32, transition', () => {
        const r = resolved(css.item, '.ThreadItem');
        expect(r.background).toBe('var(--sp-list-row)');
        expect(r['border-bottom']).toBe('1px solid var(--sp-divider)');
        expect(r.padding).toBe('var(--sp-space-12) var(--sp-space-16) var(--sp-space-12) var(--sp-space-32)');
        expect(r.transition).toBe('background-color var(--sp-duration) var(--sp-ease)');
    });

    test('hover, focus, focus-within and menu-open share one rule painting --sp-hover', () => {
        const sel = '.ThreadItem:hover';
        for (const s of [sel, '.ThreadItem:focus', '.ThreadItem:focus-within', '.ThreadItem:has([aria-expanded=true])']) {
            expect(resolved(css.item, s).background).toBe('var(--sp-hover)');
        }
    });

    test('selected and selected hover/focus are --sp-selected', () => {
        expect(resolved(css.item, '.ThreadItem.is-selected').background).toBe('var(--sp-selected)');
        expect(resolved(css.item, '.ThreadItem.is-selected:hover').background).toBe('var(--sp-selected)');
        expect(resolved(css.item, '.ThreadItem.is-selected:focus').background).toBe('var(--sp-selected)');
    });

    test('the old .ThreadList .ThreadItem border is gone', () => {
        expect(declsFor(css.list, '.ThreadList .ThreadItem')).toEqual([]);
    });

    test('title: caption colour, 14, 600', () => {
        const r = resolved(css.item, '.ThreadItem > .thread-item-header');
        expect(r.color).toBe('var(--sp-text-caption)');
        expect(r['font-size']).toBe('var(--sp-font-size-14)');
        expect(r['font-weight']).toBe('var(--sp-font-weight-600)');
    });

    test('preview: 14, secondary', () => {
        const r = resolved(css.item, '.ThreadItem div.preview');
        expect(r.color).toBe('var(--sp-text-secondary)');
        expect(r['font-size']).toBe('var(--sp-font-size-14)');
    });

    test.each(['.ThreadItem > .thread-item-header > time', '.ThreadItem .activity'])('meta %s: 12, tertiary', (sel) => {
        const r = resolved(css.item, sel);
        expect(r.color).toBe('var(--sp-text-tertiary)');
        expect(r['font-size']).toBe('var(--sp-font-size-12)');
    });

    test('.has-unreads .activity keeps the accent', () => {
        expect(resolved(css.item, '.ThreadItem.has-unreads .activity').color).toBe('rgba(var(--sidebar-text-active-border-rgb), 1)');
    });

    test.each([
        ['list', '.ThreadList .Header'],
        ['pane', '.ThreadPane .Header'],
        ['header', '.Header'],
    ] as const)('%s header %s: divider border, panel background', (file, sel) => {
        const r = resolved(css[file], sel);
        expect(r['border-bottom']).toBe('1px solid var(--sp-divider)');
        expect(r.background ?? r['background-color']).toBe('var(--sp-panel-bg)');
    });

    test('.GlobalThreads___header border is the divider', () => {
        expect(resolved(css.globalThreads, '.GlobalThreads .GlobalThreads___header')['border-bottom']).toBe('1px solid var(--sp-divider)');
    });

    test('widget header h2 and pane title span: caption 16/600', () => {
        const h2 = resolved(css.header, '.Header h2');
        expect(h2.color).toBe('var(--sp-text-caption)');
        expect(h2['font-size']).toBe('var(--sp-font-size-16)');
        expect(h2['font-weight']).toBe('var(--sp-font-weight-600)');
        expect(resolved(css.pane, '.ThreadPane .Header h3').color).toBe('var(--sp-text-caption)');
        const span = resolved(css.pane, '.ThreadPane .Header h3 > span');
        expect(span['font-size']).toBe('var(--sp-font-size-16)');
        expect(span['font-weight']).toBe('var(--sp-font-weight-600)');
    });

    test('secondary header text is --sp-text-secondary', () => {
        expect(resolved(css.header, '.Header > div p').color).toBe('var(--sp-text-secondary)');
        expect(resolved(css.list, '.ThreadList .Header').color).toBe('var(--sp-text-secondary)');
        expect(resolved(css.pane, '.ThreadPane .Header h3 .Button').color).toBe('var(--sp-text-secondary)');
    });

    test('FINDING: no TSX under global_threads renders .GlobalThreads___header, so its rule is dead', () => {
        const tsx: string[] = [];
        const walk = (dir: string) => {
            for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
                const p = path.join(dir, e.name);
                if (e.isDirectory()) {
                    walk(p);
                } else if (p.endsWith('.tsx') && !p.endsWith('.test.tsx')) {
                    tsx.push(p);
                }
            }
        };
        walk(path.join(srcDir, 'components', 'threading'));
        expect(tsx.length).toBeGreaterThan(0);
        expect(tsx.filter((f) => fs.readFileSync(f, 'utf8').includes('GlobalThreads___header'))).toEqual([]);
    });

    test('no --border-default is left on any AC header or row rule', () => {
        const rules: Array<[string, string]> = [
            [css.item, '.ThreadItem'], [css.list, '.ThreadList .Header'], [css.pane, '.ThreadPane .Header'],
            [css.header, '.Header'], [css.globalThreads, '.GlobalThreads .GlobalThreads___header'],
        ];
        for (const [c, sel] of rules) {
            expect(declsFor(c, sel).filter((d) => d.value.includes('--border-default'))).toEqual([]);
        }
    });
});

// ---- 2. cascade on the real classes -------------------------------------------------------------

describe('3b.4.11 row background wins per state (cascade)', () => {
    test.each([
        ['', {}, 'var(--sp-list-row)'],
        ['is-hover', {}, 'var(--sp-hover)'],
        ['is-focus', {}, 'var(--sp-hover)'],
        ['is-focus-within', {}, 'var(--sp-hover)'],
        ['is-menu-open', {}, 'var(--sp-hover)'],
        ['is-selected', {}, 'var(--sp-selected)'],
        ['has-unreads', {}, 'var(--sp-list-row)'],
        ['has-unreads is-hover', {}, 'var(--sp-hover)'],
    ] as const)('row "%s": %s -> %s', (cls, opts, bg) => {
        expect(rowBg(cls, opts)).toBe(bg);
    });

    test.each([
        'is-hover', 'is-focus', 'is-focus-within', 'is-menu-open',
        'is-hover is-focus', 'is-hover is-focus-within', 'is-hover is-menu-open', 'is-focus is-focus-within is-menu-open',
        'is-hover is-focus is-focus-within is-menu-open', 'has-unreads is-hover is-focus-within',
    ])('selected wins with "%s"', (states) => {
        expect(rowBg(`is-selected ${states}`)).toBe('var(--sp-selected)');
    });

    test('the menu-open state is the :has([aria-expanded=true]) rule, which equals a class in specificity', () => {
        expect(specificity('.ThreadItem:has([aria-expanded=true])')).toEqual(specificity('.ThreadItem.is-menu-open'));
        expect(specificity('.ThreadItem:has([aria-expanded=true])')).toEqual(specificity('.ThreadItem.is-selected'));
    });

    test('selected beats menu-open/focus-within by source order: the is-selected rule comes after the hover rule', () => {
        const order: string[] = [];
        postcss.parse(css.item).walkRules((r) => {
            order.push(r.selector);
        });
        const hover = order.findIndex((s) => s.includes('.ThreadItem:has([aria-expanded=true])') && !s.includes('.alt-'));
        expect(hover).toBeGreaterThan(-1);
        expect(order.indexOf('.ThreadItem.is-selected')).toBeGreaterThan(hover);
    });

    test('row border is the divider in the list (no .ThreadList rule overrides it)', () => {
        expect(winner(ITEM_SOURCES, mount(itemHtml(''), '#row'), 'border-bottom')).toBe('1px solid var(--sp-divider)');
        expect(winner(ITEM_SOURCES, mount(itemHtml('is-selected'), '#row'), 'border-bottom')).toBe('1px solid var(--sp-divider)');
    });

    test('unread row: activity keeps the accent, also when selected and hovered', () => {
        const accent = 'rgba(var(--sidebar-text-active-border-rgb), 1)';
        expect(winner(ITEM_SOURCES, mount(itemHtml('has-unreads'), '#activity'), 'color')).toBe(accent);
        expect(winner(ITEM_SOURCES, mount(itemHtml('has-unreads is-selected is-hover'), '#activity'), 'color')).toBe(accent);
        expect(winner(ITEM_SOURCES, mount(itemHtml(''), '#activity'), 'color')).toBe('var(--sp-text-tertiary)');
    });

    test('time wins tertiary/12 over the caption/14 of the title row', () => {
        const el = mount(itemHtml(''), '#time');
        expect(winner(ITEM_SOURCES, el, 'color')).toBe('var(--sp-text-tertiary)');
        expect(winner(ITEM_SOURCES, el, 'font-size')).toBe('var(--sp-font-size-12)');
    });

    test('author inherits the title tokens: no rule sets its colour or size', () => {
        const el = mount(itemHtml(''), '#author');
        expect(winner(ITEM_SOURCES, el, 'color')).toBeUndefined();
        expect(winner(ITEM_SOURCES, el, 'font-size')).toBeUndefined();
    });

    test('preview is secondary/14 in rest and selected rows', () => {
        for (const cls of ['', 'is-selected is-hover']) {
            const el = mount(itemHtml(cls), '#preview');
            expect(winner(ITEM_SOURCES, el, 'color')).toBe('var(--sp-text-secondary)');
            expect(winner(ITEM_SOURCES, el, 'font-size')).toBe('var(--sp-font-size-14)');
        }
    });
});

// ---- 3. indicator geometry ----------------------------------------------------------------------

// The indicator sits inside the row padding box when its left edge, measured from the row's border box, is >= 0.
// Its containing block is .thread-item-header, whose left edge is the row's content edge (row padding-left).
const indicatorInsideRow = (rowPaddingLeft: number, indicatorLeft: number) => rowPaddingLeft + indicatorLeft >= 0;

describe('3b.4.11 indicator geometry', () => {
    const ind = () => resolved(css.item, '.ThreadItem .indicator');

    test('indicator is absolute, left -24px, 24px wide', () => {
        expect(ind().position).toBe('absolute');
        expect(px(ind().left)).toBe(-24);
        expect(px(ind().width)).toBe(24);
    });

    test('the containing block is .thread-item-header (position relative), with no left padding or margin', () => {
        const hdr = mount(itemHtml('has-unreads'), '#hdr');
        expect(winner(ITEM_SOURCES, hdr, 'position')).toBe('relative');
        expect(winner(ITEM_SOURCES, hdr, ['padding', 'padding-left'])).toBeUndefined();
        const margin = winner(ITEM_SOURCES, hdr, ['margin', 'margin-left']) ?? '0';
        expect(px(paddingSides(margin).left)).toBe(0);
        expect(hdr.querySelector('.indicator')).not.toBeNull();
    });

    test('row padding-left resolves to 32px and is at least the 24px indicator box', () => {
        const left = px(paddingSides(resolved(css.item, '.ThreadItem').padding).left);
        expect(left).toBe(32);
        expect(left).toBeGreaterThanOrEqual(px(ind().width));
        expect(indicatorInsideRow(left, px(ind().left))).toBe(true);
    });

    test('boundary: 24px padding is the smallest that holds the box, 23px is not', () => {
        expect(indicatorInsideRow(24, -24)).toBe(true);
        expect(indicatorInsideRow(23, -24)).toBe(false);
    });

    test('row padding resolves to 12/16/12/32 px', () => {
        const p = paddingSides(resolved(css.item, '.ThreadItem').padding);
        expect([px(p.top), px(p.right), px(p.bottom), px(p.left)]).toEqual([12, 16, 12, 32]);
    });

    test('the indicator box ends at the title start: left + width <= 0 (no overlap with the author)', () => {
        expect(px(ind().left) + px(ind().width)).toBeLessThanOrEqual(0);
    });

    test('the unread dot (8px + 8px margins each side) fits the 24px box', () => {
        const d = resolved(css.item, '.ThreadItem .dot-unreads');
        const m = splitSpaces(d.margin);
        const horizontal = px(m[1] ?? m[0]) * 2;
        expect(px(d.width) + horizontal).toBeLessThanOrEqual(px(ind().width));
    });

    test('the mentions dot (16px) fits the 24px box', () => {
        expect(px(resolved(css.item, '.ThreadItem .dot-mentions').width)).toBeLessThanOrEqual(px(ind().width));
    });

    test('the indicator is centred (place-content: center), so the dots stay inside its box', () => {
        expect(ind()['place-content']).toBe('center');
        expect(ind().display).toBe('grid');
    });

    test('in a rendered row the dot is inside the indicator, which is inside the header', () => {
        for (const mentions of [false, true]) {
            const dot = mount(itemHtml('has-unreads', {mentions}), '#dot');
            expect(dot.parentElement?.id).toBe('ind');
            expect(dot.parentElement?.parentElement?.id).toBe('hdr');
        }
    });
});

// ---- 4. header heights --------------------------------------------------------------------------

describe('3b.4.11 header heights resolve to the header token', () => {
    test('list and pane grids: first row is the header token', () => {
        expect(resolved(css.list, '.ThreadList')['grid-template-rows']).toBe('var(--sp-header-height) 1fr');
        expect(resolved(css.pane, '.ThreadPane')['grid-template-rows']).toBe('var(--sp-header-height) 1fr');
    });

    test('widget header and pane header heights are the header token', () => {
        expect(resolved(css.header, '.Header').height).toBe('var(--sp-header-height)');
        expect(resolved(css.pane, '.ThreadPane .Header').height).toBe('var(--sp-header-height)');
    });

    test('rendered list header: height, border, background and text colour win as tokens', () => {
        const {container} = renderWithContext(
            React.createElement('div', {className: 'ThreadList'}, React.createElement(Header, {heading: 'Tabs', right: React.createElement('div', {className: 'right-anchor'})})),
        );
        const el = container.querySelector('.ThreadList > .Header') as Element;
        expect(el).not.toBeNull();
        const src = [css.header, css.list];
        expect(winner(src, el, 'height')).toBe('var(--sp-header-height)');
        expect(winner(src, el, 'border-bottom')).toBe('1px solid var(--sp-divider)');
        expect(winner(src, el, ['background', 'background-color'])).toBe('var(--sp-panel-bg)');
        expect(winner(src, el, 'color')).toBe('var(--sp-text-secondary)');
    });

    test('rendered pane header (ThreadPane___header): height, border and background win as tokens', () => {
        const {container} = renderWithContext(
            React.createElement('div', {className: 'ThreadPane'}, React.createElement(Header, {className: 'ThreadPane___header', heading: 'Thread'})),
        );
        const el = container.querySelector('.ThreadPane___header') as Element;
        expect(el.classList.contains('Header')).toBe(true);
        const src = [css.header, css.pane];
        expect(winner(src, el, 'height')).toBe('var(--sp-header-height)');
        expect(winner(src, el, 'border-bottom')).toBe('1px solid var(--sp-divider)');
        expect(winner(src, el, ['background', 'background-color'])).toBe('var(--sp-panel-bg)');
    });

    test('the header token is defined and the grid row equals the header box', () => {
        expect(px('var(--sp-header-height)')).toBe(56);
    });

    test.each(Object.entries(FILES))('no 56px literal is left in %s', (_name, file) => {
        expect(fs.readFileSync(file, 'utf8')).not.toMatch(/\b56px\b/);
    });
});

// ---- 5. drafts page reuses the widget header ----------------------------------------------------

describe('3b.4.11 drafts page header (shared widget header)', () => {
    // Bundle order: drafts/index.tsx imports the page header (which pulls header.scss) before its own scss.
    const src = [css.header, draftsCss];
    const renderDrafts = () => {
        const {container} = renderWithContext(React.createElement(DraftsAndSchedulePostsPageHeader, null, React.createElement('div', {id: 'tabs'})));
        return container;
    };

    test('renders .Header.Drafts__header with an h2 title and a subtitle p', () => {
        const c = renderDrafts();
        const el = c.querySelector('.Drafts .Header.Drafts__header');
        expect(el).not.toBeNull();
        expect(el?.querySelector('.left > h2')?.textContent).toBe('Drafts');
        expect(el?.querySelector('.left > p')).not.toBeNull();
        expect(el?.getAttribute('data-testid')).toBe('drafts-header');
    });

    test('height and background are the new tokens', () => {
        const el = renderDrafts().querySelector('.Drafts__header') as Element;
        expect(winner(src, el, 'height')).toBe('var(--sp-header-height)');
        expect(winner(src, el, ['background', 'background-color'])).toBe('var(--sp-panel-bg)');
    });

    test('title is caption 16/600 and the subtitle secondary', () => {
        const c = renderDrafts();
        const h2 = c.querySelector('.Drafts__header h2') as Element;
        expect(winner(src, h2, 'color')).toBe('var(--sp-text-caption)');
        expect(winner(src, h2, 'font-size')).toBe('var(--sp-font-size-16)');
        expect(winner(src, h2, 'font-weight')).toBe('var(--sp-font-weight-600)');
        expect(winner(src, c.querySelector('.Drafts__header p') as Element, 'color')).toBe('var(--sp-text-secondary)');
    });

    // Regression for 3b.4.37: the grid row, __main top and __main height were 56px literals; they now use the header token.
    test('layout holds: the drafts grid row and __main offset use the header token (no 56px literal comes back)', () => {
        const token = px('var(--sp-header-height)');
        const rows = splitSpaces(resolved(draftsCss, '.Drafts')['grid-template-rows']);
        expect(rows[0]).toBe('var(--sp-header-height)');
        expect(px(rows[0])).toBe(token);
        expect(resolved(draftsCss, '.Drafts__main').top).toBe('var(--sp-header-height)');
        expect(resolved(draftsCss, '.Drafts__main').height).toBe('calc(100% - var(--sp-header-height))');
        expect(draftsCss).not.toMatch(/\b56px\b/);
    });

    test('layout holds: the header is still a flex row in the header grid area', () => {
        const el = renderDrafts().querySelector('.Drafts__header') as Element;
        expect(winner(src, el, 'display')).toBe('flex');
        expect(winner(src, el, 'grid-area')).toBe('header');
        expect(winner(src, el, 'align-items')).toBe('center');
    });

    // Regression for 3b.4.37: .Drafts__header still wins over .Header by source order, but it now sets the same divider
    // token, so var(--border-default) can no longer override the shared header border.
    test('regression: the drafts header border is the divider token on both rules; .Drafts__header wins by source order', () => {
        const el = renderDrafts().querySelector('.Drafts__header') as Element;
        const hits = cascade(src, el, 'border-bottom');
        expect(hits.map((h) => h.value)).toEqual(['1px solid var(--sp-divider)', '1px solid var(--sp-divider)']);
        expect(hits.pop()?.selector).toBe('.Drafts__header');
        expect(declsFor(draftsCss, '.Drafts__header', true).map((d) => d.value)).not.toContain('var(--border-default)');
    });
});

// ---- 6. token rule on the added lines -----------------------------------------------------------

function markedDecls(file: string): Decl[] {
    return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.includes('// ADR-053')).map((l) => {
        const m = (/^\s*([\w-]+)\s*:\s*(.+?);\s*\/\/ ADR-053/).exec(l);
        if (!m) {
            throw new Error(`unparsable ADR-053 line in ${file}: ${l}`);
        }
        return {prop: m[1], value: m[2]};
    });
}

describe('3b.4.11 token rule (ADR-053) on the added lines', () => {
    test.each([
        ['globalThreads', 1],
        ['item', 16],
        ['list', 4],
        ['pane', 8],
        ['header', 7],
    ] as const)('%s.scss carries %i ADR-053 lines, all passing the token rule', (name, count) => {
        const decls = markedDecls(FILES[name]);
        expect(decls).toHaveLength(count);
        expect(tokenViolations(decls)).toEqual([]);
    });

    test('every added font-size and font-weight is a token, not a literal', () => {
        for (const file of Object.values(FILES)) {
            for (const d of markedDecls(file).filter((x) => x.prop === 'font-size' || x.prop === 'font-weight')) {
                expect(d.value).toMatch(/^var\(--sp-font-(size|weight)-\d+\)$/);
            }
        }
    });

    test('every added colour, background and border uses a --sp-* token', () => {
        for (const file of Object.values(FILES)) {
            for (const d of markedDecls(file).filter((x) => (/^(color|background|background-color|border-bottom)$/).test(x.prop))) {
                expect(d.value).toMatch(/var\(--sp-[\w-]+\)/);
            }
        }
    });

    test('every --sp-* token an added line uses is defined in _sp_tokens.scss', () => {
        const used = new Set<string>();
        for (const file of Object.values(FILES)) {
            for (const d of markedDecls(file)) {
                for (const m of d.value.matchAll(/var\((--sp-[\w-]+)/g)) {
                    used.add(m[1]);
                }
            }
        }
        expect(used.size).toBeGreaterThan(0);
        for (const t of used) {
            expect(tokensCss).toMatch(new RegExp(`${t}\\s*:`));
        }
    });

    test('the compiled AC rules pass the token rule', () => {
        const rules: Array<[string, string]> = [
            [css.item, '.ThreadItem'], [css.item, '.ThreadItem:hover'], [css.item, '.ThreadItem.is-selected'],
            [css.item, '.ThreadItem.is-selected:hover'], [css.item, '.ThreadItem .activity'],
            [css.item, '.ThreadItem > .thread-item-header'], [css.item, '.ThreadItem > .thread-item-header > time'],
            [css.item, '.ThreadItem div.preview'], [css.list, '.ThreadList'], [css.list, '.ThreadList .Header'],
            [css.pane, '.ThreadPane'], [css.pane, '.ThreadPane .Header'], [css.pane, '.ThreadPane .Header h3'],
            [css.pane, '.ThreadPane .Header h3 > span'], [css.pane, '.ThreadPane .Header h3 .Button'],
            [css.header, '.Header'], [css.header, '.Header h2'], [css.header, '.Header > div p'],
            [css.globalThreads, '.GlobalThreads .GlobalThreads___header'],
        ];
        for (const [c, sel] of rules) {
            const d = declsFor(c, sel);
            expect(d.length).toBeGreaterThan(0);
            expect(tokenViolations(d)).toEqual([]);
        }
    });
});
