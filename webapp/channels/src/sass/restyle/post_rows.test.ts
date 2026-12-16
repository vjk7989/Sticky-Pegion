// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

// 3b.4.8: post rows (docs/plans/phase-3b-restyle.md §2 row 3b.4.8, §1, §8). The highlight, pinned tint and
// code blocks moved to 3b.4.9 and are not checked here. _post.scss is compiled and checked as compiled CSS.
// The state tests build a DOM in jsdom, pick every compiled rule whose selector matches (element.matches)
// and resolve the cascade by !important, specificity and source order. jsdom has no real :hover, so
// :hover is rewritten to .is-hover (same specificity).

const channelsRoot = path.resolve(__dirname, '../../..');
const sassDir = path.join(channelsRoot, 'src', 'sass');

const postCss = compileScss(path.join(sassDir, 'components', '_post.scss'));

// The desktop hide/reveal of consecutive-post times spans _post.scss and responsive/_tablet.scss
// (styles.scss loads components before responsive). The (min-width: 769px) block applies on desktop.
const tabletCss = compileScss(path.join(sassDir, 'responsive', '_tablet.scss'));
const DESKTOP_MEDIA = 'screen and (min-width: 769px)';

const ROW = '.post';
const ROW_HOVER = '.post:not(.post--editing):not(.post--editing):hover';
const HOVERED = '.post.post--hovered';
const A11Y = '.post.a11y--active';
const EDIT_HOVERED = '.post.post--editing.post--hovered';
const AUTHOR = ['.post .post__header .col__name', '.post .post-preview__header .col__name'];
const BODY = '.post .post__body';
const TIME = ['.post .post__time', '.post .post-preview__time'];

const badge = (pct: 4 | 8) => `color-mix(in srgb, var(--sp-text-caption) ${pct}%, var(--sp-panel-bg))`;

function resolved(css: string, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(css, selector)) {
        out[d.prop] = d.value;
    }
    return out;
}

// ---- 1. exact compiled tokens per AC selector -------------------------------------------------

describe('3b.4.8 compiled values per selector', () => {
    test('post row: padding 8x20 and token transition, height 200ms kept', () => {
        const r = resolved(postCss, ROW);
        expect(r.padding).toBe('var(--sp-space-8) var(--sp-space-20)');
        expect(r.transition).toBe('height 200ms, background-color var(--sp-duration) var(--sp-ease)');
    });

    test('post row hover: background --sp-hover', () => {
        expect(resolved(postCss, ROW_HOVER)['background-color']).toBe('var(--sp-hover)');
    });

    test.each(AUTHOR)('author %s: 14 / 600 / caption', (sel) => {
        expect(resolved(postCss, sel)).toMatchObject({
            color: 'var(--sp-text-caption)',
            'font-size': 'var(--sp-font-size-14)',
            'font-weight': 'var(--sp-font-weight-600)',
        });
    });

    test('author: the old numeric weight 630 is gone', () => {
        for (const sel of AUTHOR) {
            expect(declsFor(postCss, sel).filter((d) => d.prop === 'font-weight').map((d) => d.value)).toEqual(['var(--sp-font-weight-600)']);
        }
    });

    test('body: 14 / caption / line-height 1.5, old padding kept', () => {
        expect(resolved(postCss, BODY)).toMatchObject({
            color: 'var(--sp-text-caption)',
            'font-size': 'var(--sp-font-size-14)',
            'line-height': '1.5',
            padding: '0 0 0.2em',
        });
    });

    test.each(TIME)('time %s: 12 / tertiary', (sel) => {
        expect(resolved(postCss, sel)).toMatchObject({
            color: 'var(--sp-text-tertiary)',
            'font-size': 'var(--sp-font-size-12)',
        });
    });

    test('time and preview time share one rule (same values)', () => {
        expect(resolved(postCss, TIME[0])).toEqual(resolved(postCss, TIME[1]));
    });
});

// ---- 2. status badge per state -----------------------------------------------------------------

describe('3b.4.8 status badge background per state', () => {
    test.each([
        [ROW_HOVER, 4],
        [HOVERED, 8],
        [A11Y, 4],
        [EDIT_HOVERED, 8],
    ] as const)('%s: badge mix at %i%%', (sel, pct) => {
        expect(declsFor(postCss, sel).filter((d) => d.prop === '--status-badge-bg').map((d) => d.value)).toEqual([badge(pct)]);
    });

    test('no badge mix in this block still uses --center-channel-color', () => {
        const hits: string[] = [];
        postcss.parse(postCss).walkDecls('--status-badge-bg', (d) => {
            if ((/--center-channel-color\b/).test(d.value)) {
                hits.push(`${(d.parent as Rule).selector}: ${d.value}`);
            }
        });
        expect(hits).toEqual([]);
    });
});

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

const toStateClasses = (sel: string) => sel.replace(/:hover(?![\w-])/g, '.is-hover');

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

// Rules outside at-rules always apply; rules inside @media apply only when every enclosing at-rule is an
// @media whose params are in `media`.
function applies(rule: Rule, media: string[]): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        const at = p as AtRule;
        if (at.type === 'atrule' && !(at.name === 'media' && media.includes(at.params))) {
            return false;
        }
    }
    return true;
}

type Hit = {selector: string; prop: string; value: string; important: boolean; spec: Spec; order: number};

// Every declaration of `prop` from rules that match `el`, across `sources` in load order (winner last).
function cascade(sources: string[], el: Element, prop: string | string[], media: string[] = []): Hit[] {
    const props = typeof prop === 'string' ? [prop] : prop;
    const hits: Hit[] = [];
    let order = 0;
    postcss.parse(sources.join('\n')).walkRules((rule) => {
        if (!applies(rule, media)) {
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

const winner = (sources: string[], el: Element, prop: string, media: string[] = []) => cascade(sources, el, prop, media).pop()?.value;

function mount(html: string, pick: string): Element {
    document.body.innerHTML = html;
    const el = document.querySelector(pick);
    if (!el) {
        throw new Error(`no element for ${pick}`);
    }
    return el;
}

const postHtml = (cls: string) =>
    `<div id="p" class="post ${cls}"><div class="post__header"><div class="col__name">n</div><div class="post__header--info"><a class="post__permalink"><time id="t" class="post__time">1:00</time></a></div></div>` +
    '<div class="post__body" id="b">hi</div></div>';

describe('3b.4.8 status badge wins per state (cascade)', () => {
    test.each([
        ['is-hover', 4],
        ['post--hovered', 8],
        ['is-hover post--hovered', 4],
        ['a11y--active', 4],
        ['post--editing post--hovered', 8],
        ['post--editing is-hover post--hovered', 8],
    ] as const)('class "%s": badge %i%%', (cls, pct) => {
        const el = mount(postHtml(cls), '#p');
        expect(winner([postCss], el, '--status-badge-bg')).toBe(badge(pct));
    });

    test('plain row has no badge override', () => {
        expect(winner([postCss], mount(postHtml(''), '#p'), '--status-badge-bg')).toBeUndefined();
    });

    test('editing row without hover keeps its own (3b.4.9) badge, not the caption mix', () => {
        const v = winner([postCss], mount(postHtml('post--editing'), '#p'), '--status-badge-bg');
        expect(v).not.toBe(badge(4));
        expect(v).not.toBe(badge(8));
    });

    test('editing row: :hover does not paint --sp-hover', () => {
        expect(winner([postCss], mount(postHtml('post--editing is-hover'), '#p'), 'background-color')).not.toBe('var(--sp-hover)');
        expect(winner([postCss], mount(postHtml('is-hover'), '#p'), 'background-color')).toBe('var(--sp-hover)');
    });
});

// ---- 3. consecutive-post (same--user) overrides still win ---------------------------------------

describe('3b.4.8 same--user time overrides win over the 12px token', () => {
    test('thread same--user: 0.7em wins over --sp-font-size-12', () => {
        const el = mount(postHtml('post--thread same--user'), '#t');
        expect(winner([postCss], el, 'font-size')).toBe('0.7em');
    });

    test('thread same--user via .post-preview__header: 0.7em wins', () => {
        const el = mount('<div class="post post--thread same--user"><div class="post-preview__header"><div class="post__header--info"><time id="t" class="post__time"></time></div></div></div>', '#t');
        expect(winner([postCss], el, 'font-size')).toBe('0.7em');
    });

    test('desktop same--root same--user (not compact): tablet 12px wins over the token', () => {
        const el = mount(postHtml('same--root same--user'), '#t');
        expect(winner([postCss, tabletCss], el, 'font-size', [DESKTOP_MEDIA])).toBe('12px');
    });

    test('desktop compact time: #post-list 0.85em wins', () => {
        const el = mount(`<div class="channel__wrap"><div id="post-list">${postHtml('post--compact')}</div></div>`, '#t');
        expect(winner([postCss, tabletCss], el, 'font-size', [DESKTOP_MEDIA])).toBe('0.85em');
    });

    test('plain post (no override): token 12 applies', () => {
        expect(winner([postCss, tabletCss], mount(postHtml(''), '#t'), 'font-size', [DESKTOP_MEDIA])).toBe('var(--sp-font-size-12)');
    });

    test('same--user layout rules (padding 2px x 20, time block, author hidden)', () => {
        expect(resolved(postCss, '.post.same--root.same--user').padding).toBe('2px var(--sp-space-20)');
        expect(resolved(postCss, '.post.post--thread.same--user .post__header .post__header--info .post__time')).toEqual({
            position: 'absolute',
            top: '4px',
            left: '-14px',
            display: 'inline-block',
            width: '51px',
            'font-size': '0.7em',
            'line-height': '20px',
            'text-align': 'right',
            'text-rendering': 'auto',
        });
        expect(resolved(postCss, '.post.same--root.same--user .post__header .col__name').display).toBe('none');
    });

    test('same--user author stays hidden over the new author rule', () => {
        const el = mount(postHtml('same--root same--user'), '.col__name');
        expect(winner([postCss], el, 'display')).toBe('none');
    });
});

// ---- 4. time colour without base opacity; hover reveal still works -------------------------------

describe('3b.4.8 time colour without opacity', () => {
    test.each(TIME)('%s has no opacity in its base rule', (sel) => {
        expect(declsFor(postCss, sel).some((d) => d.prop === 'opacity')).toBe(false);
    });

    test('plain post time: no opacity applies, colour is tertiary', () => {
        const el = mount(postHtml(''), '#t');
        expect(winner([postCss, tabletCss], el, 'opacity', [DESKTOP_MEDIA])).toBeUndefined();
        expect(winner([postCss, tabletCss], el, 'color', [DESKTOP_MEDIA])).toBe('var(--sp-text-tertiary)');
    });

    test('same--user time is hidden by opacity 0 at rest (desktop)', () => {
        const el = mount(postHtml('same--root same--user'), '#t');
        expect(winner([postCss, tabletCss], el, 'opacity', [DESKTOP_MEDIA])).toBe('0');
    });

    test.each(['is-hover', 'post--hovered', 'a11y--active'])('same--user time revealed on "%s" (opacity > 0)', (state) => {
        const el = mount(postHtml(`same--root same--user ${state}`), '#t');
        const v = winner([postCss, tabletCss], el, 'opacity', [DESKTOP_MEDIA]);
        expect(v).toBeDefined();
        expect(Number(v)).toBeGreaterThan(0);
    });

    test('same--user time reveal does not use display/visibility (none set to hide it)', () => {
        const el = mount(postHtml('same--root same--user'), '#t');
        expect(winner([postCss, tabletCss], el, 'visibility', [DESKTOP_MEDIA])).toBeUndefined();
        expect(winner([postCss, tabletCss], el, 'display', [DESKTOP_MEDIA])).not.toBe('none');
    });
});

// ---- fix round 1, finding A: the time's alpha does not stack ----------------------------------

const tokensCss = compileScss(path.join(sassDir, 'base', '_sp_tokens.scss'));
const BOT_HTML = (extra = '') => postHtml(`same--root post--comment same--user post--bot ${extra}`);
const COMPACT_PREVIEW_HTML = '<div id="p" class="post post--compact same--root same--user"><div class="post-preview"><time id="t" class="post__time"></time></div></div>';

// Effective opacity of the time: the winning opacity, or 1 when none applies.
const timeOpacity = (el: Element) => Number(winner([postCss, tabletCss], el, 'opacity', [DESKTOP_MEDIA]) ?? '1');

describe('3b.4.8 fix A: same--user time alpha', () => {
    test('--sp-text-tertiary has alpha 0.5 in every block that declares it', () => {
        const alphas: string[] = [];
        postcss.parse(tokensCss).walkDecls('--sp-text-tertiary', (d) => {
            alphas.push(d.value.match(/,\s*([\d.]+)\)\s*$/)?.[1] ?? d.value);
        });
        expect(alphas.length).toBeGreaterThan(0);
        expect(new Set(alphas)).toEqual(new Set(['0.5']));
    });

    test.each(['is-hover', 'post--hovered', 'a11y--active'])('revealed same--user time on "%s": opacity exactly 1, alpha 0.5 (no stacking)', (state) => {
        const el = mount(postHtml(`same--root same--user ${state}`), '#t');
        expect(winner([postCss, tabletCss], el, 'opacity', [DESKTOP_MEDIA])).toBe('1');
        expect(winner([postCss, tabletCss], el, 'color', [DESKTOP_MEDIA])).toBe('var(--sp-text-tertiary)');
        expect(timeOpacity(el) * 0.5).toBe(0.5);
    });

    test('revealed time matches a plain post time (both effective opacity 1)', () => {
        expect(timeOpacity(mount(postHtml('same--root same--user is-hover'), '#t'))).toBe(timeOpacity(mount(postHtml(''), '#t')));
    });

    test('no rule in _post.scss sets an opacity between 0 and 1 on a same--user .post__time', () => {
        const bad: string[] = [];
        postcss.parse(postCss).walkDecls('opacity', (d) => {
            const sel = (d.parent as Rule).selector ?? '';
            const v = Number(d.value);
            if ((/same--user/).test(sel) && (/\.post__time\b/).test(sel) && v > 0 && v < 1) {
                bad.push(`${sel}: ${d.value}`);
            }
        });
        expect(bad).toEqual([]);
    });

    test('desktop _tablet.scss: no opacity between 0 and 1 on a same--user .post__time', () => {
        const bad: string[] = [];
        postcss.parse(tabletCss).walkDecls('opacity', (d) => {
            const sel = (d.parent as Rule).selector ?? '';
            const v = Number(d.value);
            if ((/same--user/).test(sel) && (/\.post__time\b/).test(sel) && v > 0 && v < 1) {
                bad.push(`${sel}: ${d.value}`);
            }
        });
        expect(bad).toEqual([]);
    });

    test.each(['is-hover', 'post--hovered', 'a11y--active'])('bot same--user time on "%s": opacity 1', (state) => {
        expect(timeOpacity(mount(BOT_HTML(state), '#t'))).toBe(1);
    });

    test('bot same--user time at rest: no opacity under 1 except the shared rest-state 0', () => {
        const v = timeOpacity(mount(BOT_HTML(), '#t'));
        expect(v === 0 || v === 1).toBe(true);
    });

    test.each([
        ['compact root', postHtml('post--compact same--root same--user post--root is-hover')],
        ['compact preview', COMPACT_PREVIEW_HTML.replace('same--user"', 'same--user is-hover"')],
    ])('%s same--user time on hover (desktop): opacity 1', (_n, html) => {
        expect(timeOpacity(mount(html, '#t'))).toBe(1);
    });

    test.each([
        ['plain', postHtml('same--root same--user')],
        ['bot', BOT_HTML()],
        ['compact root', postHtml('post--compact same--root same--user post--root')],
        ['compact preview', COMPACT_PREVIEW_HTML],
    ])('%s same--user time at rest (desktop): still hidden by opacity 0', (_n, html) => {
        expect(winner([postCss, tabletCss], mount(html, '#t'), 'opacity', [DESKTOP_MEDIA])).toBe('0');
    });
});

// ---- fix round 1, finding B: right padding matches across a group --------------------------------

function sides(shorthand: string): {right: string; left: string} {
    const v = shorthand.trim().split(/\s+(?![^(]*\))/);
    return {right: v[1] ?? v[0], left: v[3] ?? v[1] ?? v[0]};
}

// Winning right/left padding, from either `padding` or `padding-<side>`, whichever wins the cascade.
function paddingSide(el: Element, side: 'right' | 'left'): string | undefined {
    const top = cascade([postCss, tabletCss], el, ['padding', `padding-${side}`], [DESKTOP_MEDIA]).pop();
    if (!top) {
        return undefined;
    }
    return top.prop === 'padding' ? sides(top.value)[side] : top.value;
}

const rowEl = (cls: string) => mount(postHtml(cls), '#p');

describe('3b.4.8 fix B: row padding across a group', () => {
    test('sides() expands the shorthand', () => {
        expect(sides('var(--sp-space-8) var(--sp-space-20)')).toEqual({right: 'var(--sp-space-20)', left: 'var(--sp-space-20)'});
        expect(sides('0 0.5em 0 77px')).toEqual({right: '0.5em', left: '77px'});
        expect(sides('0')).toEqual({right: '0', left: '0'});
    });

    test('first and consecutive posts: right padding --sp-space-20', () => {
        expect(paddingSide(rowEl(''), 'right')).toBe('var(--sp-space-20)');
        expect(paddingSide(rowEl('same--root same--user'), 'right')).toBe('var(--sp-space-20)');
    });

    test('first and consecutive posts: left padding also matches (--sp-space-20)', () => {
        expect(paddingSide(rowEl('same--root same--user'), 'left')).toBe(paddingSide(rowEl(''), 'left'));
    });

    test('consecutive comment and thread rows keep --sp-space-20 right padding', () => {
        expect(paddingSide(rowEl('same--root post--comment same--user'), 'right')).toBe('var(--sp-space-20)');
        expect(paddingSide(rowEl('post--thread same--root same--user'), 'right')).toBe('var(--sp-space-20)');
    });

    test('consecutive vertical padding stays 2px (layout kept)', () => {
        expect(cascade([postCss], rowEl('same--root same--user'), ['padding']).pop()?.value).toBe('2px var(--sp-space-20)');
    });

    test('compact (desktop): the _tablet.scss 0 0.5em 0 77px override still wins for first posts', () => {
        expect(cascade([postCss, tabletCss], rowEl('post--compact'), ['padding'], [DESKTOP_MEDIA]).pop()?.value).toBe('0 0.5em 0 77px');
        expect(paddingSide(rowEl('post--compact'), 'right')).toBe('0.5em');
    });

    test('compact (desktop): consecutive posts also take the compact padding, left 77px', () => {
        const el = rowEl('post--compact same--root same--user');
        expect(paddingSide(el, 'right')).toBe('0.5em');
        expect(paddingSide(el, 'left')).toBe('77px');
    });

    test('without the desktop media query the compact override does not apply', () => {
        expect(cascade([postCss, tabletCss], rowEl('post--compact'), ['padding']).pop()?.value).toBe('var(--sp-space-8) var(--sp-space-20)');
    });
});

// ---- 5. .post-row__padding alignment (finding only; 3b.4.9 owns that range) ----------------------

describe('3b.4.8 .post-row__padding (record only)', () => {
    test('row top/bottom overrides exist; values recorded for the report', () => {
        // Not an assertion on alignment: see the report. Only checks the rules are still present.
        expect(resolved(postCss, '.post-row__padding.top .post')['padding-top']).toBeDefined();
        expect(resolved(postCss, '.post-row__padding.bottom .post')['padding-bottom']).toBeDefined();
    });
});

// ---- 6. token rule on every added line --------------------------------------------------------

const ADDED: Array<[string, Decl]> = [
    [ROW, {prop: 'padding', value: 'var(--sp-space-8) var(--sp-space-20)'}],
    [ROW, {prop: 'transition', value: 'height 200ms, background-color var(--sp-duration) var(--sp-ease)'}],
    [ROW_HOVER, {prop: '--status-badge-bg', value: badge(4)}],
    [ROW_HOVER, {prop: 'background-color', value: 'var(--sp-hover)'}],
    [HOVERED, {prop: '--status-badge-bg', value: badge(8)}],
    [A11Y, {prop: '--status-badge-bg', value: badge(4)}],
    [EDIT_HOVERED, {prop: '--status-badge-bg', value: badge(8)}],
    [AUTHOR[0], {prop: 'color', value: 'var(--sp-text-caption)'}],
    [AUTHOR[0], {prop: 'font-size', value: 'var(--sp-font-size-14)'}],
    [AUTHOR[0], {prop: 'font-weight', value: 'var(--sp-font-weight-600)'}],
    [BODY, {prop: 'color', value: 'var(--sp-text-caption)'}],
    [BODY, {prop: 'font-size', value: 'var(--sp-font-size-14)'}],
    [BODY, {prop: 'line-height', value: '1.5'}],
    [TIME[0], {prop: 'color', value: 'var(--sp-text-tertiary)'}],
    [TIME[0], {prop: 'font-size', value: 'var(--sp-font-size-12)'}],
];

describe('3b.4.8 ADR-053 token rule on added lines', () => {
    test.each(ADDED.map(([s, d]) => [s, d.prop, d] as const))('%s { %s } is in the compiled CSS', (sel, _p, d) => {
        expect(declsFor(postCss, sel)).toContainEqual(d);
    });

    test('no added declaration has a hex, rgb literal, banned var or $ variable', () => {
        expect(tokenViolations(ADDED.map(([, d]) => d))).toEqual([]);
    });

    test('all declarations of the touched selectors pass the token rule', () => {
        const sels = [ROW, ROW_HOVER, HOVERED, A11Y, EDIT_HOVERED, ...AUTHOR, BODY, ...TIME];
        expect(tokenViolations(sels.flatMap((s) => declsFor(postCss, s)))).toEqual([]);
    });

    test('control: the replaced values would have been flagged', () => {
        const old: Decl[] = [
            {prop: '--status-badge-bg', value: 'color-mix(in srgb, var(--center-channel-color) 4%, var(--center-channel-bg))'},
            {prop: 'background-color', value: 'rgba(var(--center-channel-color-rgb), 0.04)'},
        ];
        expect(tokenViolations(old)).toHaveLength(3);
    });
});
