// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

// 3b.4.10: RHS and thread viewer (docs/plans/phase-3b-restyle.md §2 row 3b.4.10, §1, §8). Section 1 reads the
// compiled files. The cascade sections compile the whole app stylesheet (styles.scss without its two `~` vendor
// imports) with Bootstrap 3 in front, build the real RHS nesting in jsdom, match every rule with element.matches
// and rank by !important, specificity and load order. :hover becomes a class of the same specificity.

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const SIDEBAR_FILE = path.join(sassDir, 'layout', '_sidebar-right.scss');
const POST_RIGHT_FILE = path.join(sassDir, 'components', '_post-right.scss');
const STYLES_FILE = path.join(sassDir, 'styles.scss');

const sidebar = compileScss(SIDEBAR_FILE);
const postRight = compileScss(POST_RIGHT_FILE);

const BODY = '.sidebar--right .sidebar-right__body';
const CONTAINER = '#sidebar-right';
const HEADER = '.sidebar--right .sidebar--right__header';
const HEADER_DESKTOP = '#sidebar-right .sidebar--right__header';
const TITLE = '.sidebar--right .sidebar--right__title';
const SUBTITLE = '.sidebar--right .sidebar--right__title__subtitle';
const CHANNEL = '.sidebar--right .sidebar--right__title__channel';
const CHANNEL_HOVER = '.sidebar--right .sidebar--right__title__channel:hover';
const DIVIDER_LINE = '.post-right__container .root-post__divider::before';
const DIVIDER_LINE_TV = '.ThreadViewer .root-post__divider::before';
const COUNT = '.post-right__container .root-post__divider div';
const COUNT_TV = '.ThreadViewer .root-post__divider div';
const ICON = '.sidebar--right .sidebar-right__table > div:not(.sidebar-collapse__container):last-child .channel-header__icon';

function resolved(css: string, selector: string, includeAtRules = false): Record<string, string> {
    return Object.fromEntries(declsFor(css, selector, includeAtRules).map((d) => [d.prop, d.value]));
}

function pick(css: string, selector: string, prop: string, includeAtRules = false): Decl[] {
    return declsFor(css, selector, includeAtRules).filter((d) => d.prop === prop);
}

describe('3b.4.10 RHS: exact tokens per AC selector', () => {
    test('body and container use the panel background', () => {
        expect(resolved(sidebar, BODY).background).toBe('var(--sp-panel-bg)');
        expect(resolved(sidebar, CONTAINER).background).toBe('var(--sp-panel-bg)');
    });

    test('header height is the header token in the base rule', () => {
        expect(resolved(sidebar, HEADER).flex).toBe('0 0 var(--sp-header-height)');
    });

    test('header height is the header token in the min-width: 769px rule', () => {
        const media: string[] = [];
        postcss.parse(sidebar).walkRules((rule) => {
            if (rule.selectors.includes(HEADER_DESKTOP) && rule.parent?.type === 'atrule') {
                media.push((rule.parent as AtRule).params);
            }
        });
        expect(media).toEqual(['screen and (min-width: 769px)']);
        expect(pick(sidebar, HEADER_DESKTOP, 'flex-basis', true)).toEqual([{prop: 'flex-basis', value: 'var(--sp-header-height)'}]);
    });

    test('no 56px literal is left on any header rule', () => {
        for (const sel of [HEADER, HEADER_DESKTOP]) {
            expect(declsFor(sidebar, sel, true).filter((d) => d.value.includes('56px'))).toEqual([]);
        }
    });

    test('header bottom border is 1px divider', () => {
        expect(pick(sidebar, HEADER, 'border-bottom')).toEqual([{prop: 'border-bottom', value: '1px solid var(--sp-divider)'}]);
    });

    test('title is 600 in caption text', () => {
        const t = resolved(sidebar, TITLE);
        expect(t['font-weight']).toBe('600');
        expect(t.color).toBe('var(--sp-text-caption)');
    });

    test('title font-size is the 16 token (ADR-053 rule 1: --sp-font-size-16 exists)', () => {
        expect(resolved(sidebar, TITLE)['font-size']).toBe('var(--sp-font-size-16)');
    });

    test('subtitle and channel name are 12 in secondary text, hover keeps secondary', () => {
        for (const sel of [SUBTITLE, CHANNEL]) {
            const s = resolved(sidebar, sel);
            expect(s['font-size']).toBe('12px');
            expect(s.color).toBe('var(--sp-text-secondary)');
        }
        expect(resolved(sidebar, CHANNEL_HOVER).color).toBe('var(--sp-text-secondary)');
    });

    test('root-post divider is 1px divider in the RHS and the thread viewer', () => {
        for (const sel of [DIVIDER_LINE, DIVIDER_LINE_TV]) {
            expect(resolved(postRight, sel)['border-top']).toBe('1px solid var(--sp-divider)');
        }
    });

    test('reply count is 12/600 link on the panel surface in the RHS and the thread viewer', () => {
        for (const sel of [COUNT, COUNT_TV]) {
            const c = resolved(postRight, sel);
            expect(c.color).toBe('var(--sp-link)');
            expect(c['font-size']).toBe('12px');
            expect(c['font-weight']).toBe('600');
            expect(c.background).toBe('var(--sp-panel-bg)');
        }
    });

    test('reply count no longer carries a 0.72 alpha or an unresolved v()', () => {
        expect(declsFor(postRight, COUNT).filter((d) => (/0\.72|\bv\(/).test(d.value))).toEqual([]);
    });

    test('channel-header icon margin-right is unchanged', () => {
        expect(resolved(sidebar, ICON)['margin-right']).toBe('12px');
        const line = fs.readFileSync(SIDEBAR_FILE, 'utf8').split(/\r?\n/);
        expect(line[58].trim()).toBe('.channel-header__icon {');
        expect(line[59].trim()).toBe('margin-right: 12px;');
    });
});

describe('3b.4.10 RHS: compact same-root comment time (compiled file)', () => {
    test('no rule in _post-right.scss puts an opacity below 1 on .post__time', () => {
        const hits: string[] = [];
        postcss.parse(postRight).walkRules((rule) => {
            if (rule.selectors.some((s) => s.includes('.post__time'))) {
                rule.walkDecls('opacity', (d) => {
                    if (d.value === '1') {
                        return;
                    }
                    hits.push(`${rule.selector}: ${d.value}`);
                });
            }
        });
        expect(hits).toEqual([]);
    });

    test('the compact same-root comment header keeps its layout declarations', () => {
        const sel = '.post-right__container .post.post--compact.same--root.post--comment .post__header';
        expect(resolved(postRight, sel)).toEqual({height: 'auto', 'margin-left': '0', float: 'none'});
    });
});

describe('3b.4.10 RHS: ADR-053 on every added line', () => {
    const added: Array<[string, string, string, string]> = [
        ['sidebar', BODY, 'background', 'var(--sp-panel-bg)'],
        ['sidebar', TITLE, 'color', 'var(--sp-text-caption)'],
        ['sidebar', TITLE, 'font-size', ''],
        ['sidebar', CHANNEL, 'color', 'var(--sp-text-secondary)'],
        ['sidebar', CHANNEL_HOVER, 'color', 'var(--sp-text-secondary)'],
        ['sidebar', SUBTITLE, 'color', 'var(--sp-text-secondary)'],
        ['sidebar', HEADER, 'flex', '0 0 var(--sp-header-height)'],
        ['sidebar', HEADER, 'border-bottom', '1px solid var(--sp-divider)'],
        ['sidebar', CONTAINER, 'background', 'var(--sp-panel-bg)'],
        ['postRight', COUNT, 'background', 'var(--sp-panel-bg)'],
        ['postRight', COUNT, 'color', 'var(--sp-link)'],
        ['postRight', DIVIDER_LINE, 'border-top', '1px solid var(--sp-divider)'],
    ];
    const css = {sidebar, postRight};

    test.each(added)('%s %s %s has no banned variable, hex, rgb literal or v()', (file, sel, prop) => {
        const d = pick(css[file as keyof typeof css], sel, prop);
        expect(d.length).toBeGreaterThan(0);
        expect(tokenViolations(d)).toEqual([]);
    });

    test('the media-rule flex-basis passes the token rule', () => {
        expect(tokenViolations(pick(sidebar, HEADER_DESKTOP, 'flex-basis', true))).toEqual([]);
    });

    test('every added colour, background and border uses a --sp-* token', () => {
        for (const [file, sel, prop] of added) {
            for (const d of pick(css[file as keyof typeof css], sel, prop)) {
                if (prop !== 'font-size') {
                    expect(d.value).toMatch(/var\(--sp-[\w-]+\)/);
                }
            }
        }
    });

    test('the changed title font-size is a --sp-font-size-* token, not a literal (the helper does not catch px)', () => {
        const d = pick(sidebar, TITLE, 'font-size');
        expect(tokenViolations(d)).toEqual([]);
        expect(d.map((x) => x.value)).toEqual([expect.stringMatching(/^var\(--sp-font-size-\d+\)$/)]);
    });
});

// ---- Cascade over the compiled app bundle ----

function vendorFile(rel: string): string {
    const file = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', rel)).find((f) => fs.existsSync(f));
    if (!file) {
        throw new Error(`${rel} not found`);
    }
    return file;
}

// styles.scss without the two `~` vendor imports sass cannot resolve (Bootstrap is added back as vendorCss).
function compileBundle(): string {
    const sass = require(vendorFile(path.join('sass', 'sass.node.js')));
    const source = fs.readFileSync(STYLES_FILE, 'utf8').replace(/@import '~[^']+';/g, '');
    return sass.compileString(source, {
        loadPaths: [sassDir, srcDir],
        url: new URL(`file:///${STYLES_FILE.replace(/\\/g, '/')}`),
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

const toStateClasses = (sel: string) => sel.replace(/:hover(?![\w-])/g, '.is-hover');

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

// A 1440px-wide desktop screen: @media blocks apply when they only test min-width <= 1440 or max-width >= 1440.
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
        const at = p as AtRule;
        if (at.type === 'atrule' && !(at.name === 'media' && desktopMedia(at.params))) {
            return false;
        }
    }
    return true;
}

type FlatDecl = {prop: string; value: string; important: boolean};
type FlatRule = {selector: string; selectors: string[]; decls: FlatDecl[]};

function flatten(css: string): FlatRule[] {
    const out: FlatRule[] = [];
    postcss.parse(css).walkRules((rule) => {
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
            out.push({selector: rule.selector, selectors: rule.selectors.map(toStateClasses), decls});
        }
    });
    return out;
}

const bundleCss = compileBundle();
const vendorCss = fs.readFileSync(vendorFile(path.join('bootstrap', 'dist', 'css', 'bootstrap.css')), 'utf8');
const ALL = [...flatten(vendorCss), ...flatten(bundleCss)];

type Hit = {selector: string; prop: string; value: string; important: boolean; spec: Spec; order: number};

// Every declaration of `props` from rules matching `el`, in rank order (winner last).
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
                hits.push({selector: rule.selector, prop: d.prop, value: d.value, important: d.important, spec, order});
            }
            order++;
        }
    }
    return hits.sort((x, y) => (Number(x.important) - Number(y.important)) || cmpSpec(x.spec, y.spec) || (x.order - y.order));
}

const winner = (el: Element, props: string[]) => cascade(el, props).pop()?.value;

function mount(html: string, sel: string): HTMLElement {
    document.body.innerHTML = html;
    const el = document.querySelector(sel);
    if (!el) {
        throw new Error(`${sel} not mounted`);
    }
    return el as HTMLElement;
}

// The RHS as sidebar_right.tsx + rhs_thread.tsx + rhs_header_post.tsx render it inside the app shell.
function rhsShell(inner: string, extraClass = ''): string {
    return '<div class="app__body"><div id="root" class="channel-view"><div class="main-wrapper rhs-open">' +
        `<div id="sidebar-right" class="sidebar--right move--left is-open ${extraClass}"><div class="sidebar-right-container">` +
        `<div id="rhsContainer" class="sidebar-right__body">${inner}</div></div></div></div></div></div>`;
}

const RHS_HEADER = '<div class="sidebar--right__header"><span class="sidebar--right__title">' +
    '<span class="sidebar--right__title__heading">Thread</span>' +
    '<button class="style--none sidebar--right__title__channel">Town Square</button></span></div>';

// A compact same-root comment, as post_component.tsx (:354, :364, :836-:852) and post_time.tsx render it. In the RHS,
// compact display adds same--user to a consecutive comment (post_component.tsx:364).
function compactComment(sameUser: boolean): string {
    return '<div class="ThreadViewer"><div class="post-right-comments-container">' +
        `<div class="post post--compact same--root post--comment${sameUser ? ' same--user' : ''}">` +
        '<div class="post__content"><div class="post__img"></div><div><div class="post__header">' +
        '<div class="col col__name"></div><div class="badges-wrapper col d-flex align-items-center">' +
        '<a class="post__permalink"><time class="post__time">10:00</time></a>' +
        '</div></div><div class="post__body"></div></div></div></div></div></div>';
}

function opacityBelowOne(time: Element): string[] {
    const below: string[] = [];
    for (let el: Element | null = time; el && el !== document.body; el = el.parentElement) {
        const top = cascade(el, ['opacity']).pop();
        if (top && Number(top.value) < 1) {
            below.push(`${el.className} <- ${top.selector}: ${top.value}`);
        }
    }
    return below;
}

const BG = ['background', 'background-color'];

describe('3b.4.10 RHS: cascade over the compiled app bundle', () => {
    test.each(['', 'sidebar--right--expanded expanded'])('#sidebar-right (%s) resolves to the panel surface', (extra) => {
        const el = mount(rhsShell('', extra), '#sidebar-right');
        expect(winner(el, BG)).toBe('var(--sp-panel-bg)');
    });

    test.each(['', 'sidebar--right--expanded expanded'])('.sidebar-right__body (%s) resolves to the panel surface', (extra) => {
        const el = mount(rhsShell('', extra), '.sidebar-right__body');
        expect(winner(el, BG)).toBe('var(--sp-panel-bg)');
    });

    test('no rule ranked after the panel rule repaints the container or body with --center-channel-bg', () => {
        for (const sel of ['#sidebar-right', '.sidebar-right__body']) {
            const el = mount(rhsShell(RHS_HEADER), sel);
            const hits = cascade(el, BG);
            const at = hits.findIndex((h) => h.value === 'var(--sp-panel-bg)');
            expect(at).toBeGreaterThanOrEqual(0);
            expect(hits.slice(at + 1).map((h) => `${h.selector}: ${h.value}`)).toEqual([]);
        }
    });

    test('the RHS thread header gets the header token height and divider border in the cascade', () => {
        const el = mount(rhsShell(RHS_HEADER), '.sidebar--right__header');
        const basis = cascade(el, ['flex', 'flex-basis']).pop();
        expect(basis?.value).toMatch(/var\(--sp-header-height\)$/);
        expect(winner(el, ['border-bottom'])).toBe('1px solid var(--sp-divider)');
    });

    test('the RHS thread title and channel name win with the AC colours', () => {
        mount(rhsShell(RHS_HEADER), '.sidebar--right__title');
        expect(winner(document.querySelector('.sidebar--right__title') as Element, ['color'])).toBe('var(--sp-text-caption)');
        expect(winner(document.querySelector('.sidebar--right__title__channel') as Element, ['color'])).toBe('var(--sp-text-secondary)');
    });

    test('compact same-root comment time (other user) has no opacity below 1 at rest', () => {
        expect(opacityBelowOne(mount(rhsShell(compactComment(false)), '.post__time'))).toEqual([]);
    });

    // Before 3b.4.10 the removed 0.73 rule (7 classes) outranked _tablet.scss's desktop
    // `.post.same--root.same--user .post__time {opacity: 0}` (4 classes), so the RHS compact consecutive-comment time
    // showed at rest. With the rule gone, the 0 wins and the time disappears until hover.
    test('compact same-root consecutive comment time (same--user) stays visible at rest', () => {
        expect(opacityBelowOne(mount(rhsShell(compactComment(true)), '.post__time'))).toEqual([]);
    });

    test.each([false, true])('compact same-root comment time on hover is fully opaque (same--user: %s)', (sameUser) => {
        const time = mount(rhsShell(compactComment(sameUser)), '.post__time');
        (document.querySelector('.post') as Element).classList.add('is-hover');
        const op = winner(time, ['opacity']);
        expect(op === undefined || Number(op) === 1).toBe(true);
    });

    test.each([false, true])('compact same-root comment time is tertiary with no stacked 0.73 alpha (same--user: %s)', (sameUser) => {
        const time = mount(rhsShell(compactComment(sameUser)), '.post__time');
        expect(winner(time, ['color'])).toBe('var(--sp-text-tertiary)');
        expect(cascade(time, ['opacity']).filter((h) => h.value === '0.73')).toEqual([]);
    });
});
