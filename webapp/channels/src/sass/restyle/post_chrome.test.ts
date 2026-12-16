// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

// 3b.4.9: post chrome (docs/plans/phase-3b-restyle.md §2 row 3b.4.9, §8.6): hover menu, reactions, composer box,
// highlight, pinned tint, code background and the date-separator row padding carried over from 3b.4.8.
// Section 1 reads the compiled files. The cascade sections compile the whole app stylesheet (styles.scss without
// its two `~` vendor imports), put Bootstrap 3 in front, add the component stylesheets that style the same
// elements, and load compass IconButton.css last (the worst case for our rules). Each test builds the real
// nesting in jsdom, matches every rule with element.matches and ranks by !important, specificity and load
// order. jsdom has no real :hover/:focus, so those pseudo-classes become classes of the same specificity.

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');

const POST_FILE = path.join(sassDir, 'components', '_post.scss');
const POST_MENU_FILE = path.join(sassDir, 'components', '_post-menu.scss');
const REACTION_FILE = path.join(srcDir, 'components', 'post_view', 'reaction', 'reaction.scss');
const ATE_FILE = path.join(srcDir, 'components', 'advanced_text_editor', 'advanced_text_editor.scss');
const EDIT_POST_FILE = path.join(srcDir, 'components', 'edit_post', 'edit_post.scss');
const TOKENS_FILE = path.join(sassDir, 'base', '_sp_tokens.scss');
const BRIDGE_FILE = path.join(sassDir, 'tokens', '_compass_bridge.scss');
const STYLES_FILE = path.join(sassDir, 'styles.scss');

function vendorFile(rel: string): string {
    const file = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', rel)).find((f) => fs.existsSync(f));
    if (!file) {
        throw new Error(`${rel} not found`);
    }
    return file;
}

function loadSass() {
    return require(vendorFile(path.join('sass', 'sass.node.js')));
}

// styles.scss without the two `~` vendor imports sass cannot resolve (Bootstrap is added back as vendorCss).
function compileBundle(): string {
    const sass = loadSass();
    const source = fs.readFileSync(STYLES_FILE, 'utf8').replace(/@import '~[^']+';/g, '');
    return sass.compileString(source, {
        loadPaths: [sassDir, srcDir],
        url: new URL(`file:///${STYLES_FILE.replace(/\\/g, '/')}`),
        quietDeps: true,
        logger: sass.Logger.silent,
    }).css;
}

const postCss = compileScss(POST_FILE);
const postMenuCss = compileScss(POST_MENU_FILE);
const reactionCss = compileScss(REACTION_FILE);
const tokensCss = compileScss(TOKENS_FILE);
const bridgeCss = compileScss(BRIDGE_FILE);
const bundleCss = compileBundle();
const vendorCss = fs.readFileSync(vendorFile(path.join('bootstrap', 'dist', 'css', 'bootstrap.css')), 'utf8');
const compassCss = fs.readFileSync(vendorFile(path.join('@mattermost', 'compass-ui', 'dist', 'components', 'icon-button', 'IconButton.css')), 'utf8');

// The hashed class names compass IconButton writes, from its CSS-module map.
const compassClassMap: Record<string, string> = Object.fromEntries(
    [...fs.readFileSync(vendorFile(path.join('@mattermost', 'compass-ui', 'dist', 'components', 'icon-button', 'IconButton.module.scss.js')), 'utf8').
        matchAll(/"([\w-]+)":\s*"([\w-]+)"/g)].map((m) => [m[1], m[2]]),
);

// Fix round 1 (F1): the menu-item rules carry :not(#_) for id weight over compass IconButton.
const ITEM = '.post-menu .post-menu__item:not(#_)';
const ITEM_SIZE = '.post-menu .post-menu__item:not(#_):not(.post-menu__item--wide)';
const ITEM_HOVER = '.post-menu .post-menu__item:not(#_):hover:not(:disabled)';

function resolved(css: string, selector: string, includeAtRules = false): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(css, selector, includeAtRules)) {
        out[d.prop] = d.value;
    }
    return out;
}

// ---- 1. exact compiled tokens per AC selector -------------------------------------------------

describe('3b.4.9 compiled values per AC selector', () => {
    test('.post-menu: radius --sp-radius-6, transparent border at rest', () => {
        const r = resolved(postMenuCss, '.post-menu');
        expect(r['border-radius']).toBe('var(--sp-radius-6)');
        expect(r.border).toBe('1px solid transparent');
    });

    test.each([
        '.post:hover .post-menu',
        '.post.post--hovered .post-menu',
        '.post.a11y--active .post-menu',
    ])('%s (min-width 768px): --sp-popup / --sp-border / --sp-shadow-popup', (sel) => {
        expect(resolved(postMenuCss, sel, true)).toEqual({
            'border-color': 'var(--sp-border)',
            'background-color': 'var(--sp-popup)',
            'box-shadow': 'var(--sp-shadow-popup)',
        });
    });

    test(`${ITEM}: height 24, radius 4, token transition`, () => {
        expect(resolved(postMenuCss, ITEM)).toEqual({
            height: 'var(--sp-control-height-24)',
            'border-radius': 'var(--sp-radius-4)',
            transition: 'background-color var(--sp-duration) var(--sp-ease)',
        });
    });

    test(`${ITEM_SIZE}: width 24 only (--wide excluded)`, () => {
        expect(resolved(postMenuCss, ITEM_SIZE)).toEqual({
            width: 'var(--sp-control-height-24)',
        });
    });

    test(`${ITEM_HOVER}: --sp-ghost-hover`, () => {
        expect(resolved(postMenuCss, ITEM_HOVER)).toEqual({background: 'var(--sp-ghost-hover)'});
    });

    test('the old button.post-menu__item sizing/hover rule is gone (only the media-query display rules remain)', () => {
        expect(resolved(postMenuCss, 'button.post-menu__item')).toEqual({});
        expect(declsFor(postMenuCss, 'button.post-menu__item:hover', true)).toEqual([]);
        expect(declsFor(postMenuCss, 'button.post-menu__item', true)).toEqual([{prop: 'display', value: 'none'}]);
    });

    test('_post-menu.scss no longer emits the $elevation-1 shadow or the 4px menu radius', () => {
        expect(postMenuCss).not.toMatch(/box-shadow:\s*0 0 0 1px/);
        expect(resolved(postMenuCss, '.post-menu')['border-radius']).not.toBe('4px');
    });

    test('.Reaction: 24 high, radius 6, 1px --sp-border, --sp-card-bg, 12px text', () => {
        const r = resolved(reactionCss, '.Reaction');
        expect(r.height).toBe('var(--sp-control-height-24)');
        expect(r['border-radius']).toBe('var(--sp-radius-6)');
        expect(r.border).toBe('1px solid var(--sp-border)');
        expect(r.background).toBe('var(--sp-card-bg)');
        expect(r['font-size']).toBe('var(--sp-font-size-12)');
    });

    test.each(['.Reaction.Reaction--reacted', '.Reaction.Reaction--reacting'])('%s: primary tint .08 and --sp-primary border', (sel) => {
        const r = resolved(reactionCss, sel);
        expect(r['border-color']).toBe('var(--sp-primary)');
        expect(r['background-color']).toBe('rgba(var(--button-bg-rgb), 0.08)');
    });

    test.each(['.Reaction.Reaction--reacted:hover', '.Reaction.Reaction--reacting:hover'])('%s keeps the --sp-primary border', (sel) => {
        expect(resolved(reactionCss, sel)['border-color']).toBe('var(--sp-primary)');
    });

    test('.textarea-wrapper: only position and min-height (no border, radius or background: no double box)', () => {
        expect(resolved(postCss, '.textarea-wrapper')).toEqual({position: 'relative', 'min-height': '37px'});
    });

    test('no .textarea-wrapper:focus-within rule', () => {
        expect(declsFor(postCss, '.textarea-wrapper:focus-within', true)).toEqual([]);
    });

    test.each(['.textarea-wrapper .custom-textarea', '.textarea-wrapper .custom-textarea:focus'])('no %s ring override', (sel) => {
        expect(declsFor(postCss, sel, true)).toEqual([]);
    });

    test('_post.scss keeps the original .custom-textarea inset ring, at rest and focused', () => {
        expect(resolved(postCss, '.app__body .custom-textarea')['box-shadow']).toBe('inset 0 0 0 1px rgba(var(--center-channel-color-rgb), 0.24)');
        expect(resolved(postCss, '.app__body .custom-textarea:focus')['box-shadow']).toBe('inset 0 0 0 2px rgba(var(--center-channel-color-rgb), 0.32)');
    });

    test('.post-create__container: --sp-panel-bg and no 0 0 12px 12px radius', () => {
        const r = resolved(postCss, '.post-create__container');
        expect(r.background).toBe('var(--sp-panel-bg)');
        expect(r['border-radius']).toBeUndefined();
        expect(postCss).not.toMatch(/border-radius:\s*0 0 12px 12px/);
    });

    test('.post--highlight: --sp-selected, the postHighlight fade kept', () => {
        expect(resolved(postCss, '.app__body .app__content .post.post--highlight')).toEqual({
            '--status-badge-bg': 'rgb(var(--mention-highlight-bg-mixed-rgb))',
            'animation-delay': '5s',
            'animation-duration': '2s',
            'animation-fill-mode': 'forwards',
            'animation-name': 'postHighlight',
            background: 'var(--sp-selected)',
        });
    });

    test('.post--pinned-or-flagged: primary tint .08', () => {
        expect(resolved(postCss, '.post--pinned-or-flagged')['background-color']).toBe('rgba(var(--button-bg-rgb), 0.08)');
    });

    test.each(['.post-code', '.post-message__text code'])('%s: --sp-code-bg, radius 4', (sel) => {
        const r = resolved(postCss, sel);
        expect(r.background).toBe('var(--sp-code-bg)');
        expect(r['border-radius']).toBe('var(--sp-radius-4)');
    });

    test.each([
        ['.post-row__padding.top .post', 'padding-top', 'calc(var(--sp-space-8) + 1em)'],
        ['.post-row__padding.bottom .post', 'padding-bottom', 'calc(var(--sp-space-8) + 1em)'],
        ['.post-row__padding.top .post.same--root.same--user', 'padding-top', 'calc(2px + 1em)'],
        ['.post-row__padding.bottom .post.same--root.same--user', 'padding-bottom', 'calc(2px + 1em)'],
    ])('%s: %s %s', (sel, prop, value) => {
        expect(resolved(postCss, sel)).toEqual({[prop]: value});
    });

    test('every token the diff uses is defined in _sp_tokens.scss', () => {
        const used = ['--sp-radius-6', '--sp-radius-4', '--sp-popup', '--sp-border', '--sp-shadow-popup',
            '--sp-control-height-24', '--sp-duration', '--sp-ease', '--sp-ghost-hover', '--sp-card-bg', '--sp-font-size-12',
            '--sp-primary', '--sp-panel-bg', '--sp-selected', '--sp-code-bg', '--sp-space-8'];
        const defined = new Set<string>();
        postcss.parse(tokensCss).walkDecls((d) => {
            defined.add(d.prop);
        });
        expect(used.filter((t) => !defined.has(t))).toEqual([]);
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

// :hover -> .is-hover, :focus-within -> .is-focus-within, :focus-visible -> .is-focus-visible, :focus -> .is-focus,
// :active -> .is-active. Same specificity (one pseudo-class = one class).
const toStateClasses = (sel: string) => sel.
    replace(/:hover(?![\w-])/g, '.is-hover').
    replace(/:focus-within(?![\w-])/g, '.is-focus-within').
    replace(/:focus-visible(?![\w-])/g, '.is-focus-visible').
    replace(/:focus(?![\w-])/g, '.is-focus').
    replace(/:active(?![\w-])/g, '.is-active');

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
    const parts = p.split(/\s+and\s+/i);
    return parts.every((part) => {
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
type FlatRule = {sheet: string; selector: string; selectors: string[]; decls: FlatDecl[]};

function flatten(sheet: string, css: string): FlatRule[] {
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
            out.push({sheet, selector: rule.selector, selectors: rule.selectors.map(toStateClasses), decls});
        }
    });
    return out;
}

// Load order: Bootstrap (styles.scss imports it first), the app bundle, component stylesheets, compass last.
const VENDOR = flatten('bootstrap', vendorCss);
const BUNDLE = flatten('styles.scss', bundleCss);
const REACTION = flatten('reaction.scss', reactionCss);
const ATE = flatten('advanced_text_editor.scss', compileScss(ATE_FILE));
const EDIT_POST = flatten('edit_post.scss', compileScss(EDIT_POST_FILE));
const COMPASS = flatten('compass IconButton.css', compassCss);
const ALL = [...VENDOR, ...BUNDLE, ...REACTION, ...ATE, ...EDIT_POST, ...COMPASS];

type Hit = {sheet: string; selector: string; prop: string; value: string; important: boolean; spec: Spec; order: number};

// Every declaration of `props` from rules matching `el`, in rank order (winner last).
function cascade(rules: FlatRule[], el: Element, props: string[]): Hit[] {
    const hits: Hit[] = [];
    let order = 0;
    for (const rule of rules) {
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

const top = (rules: FlatRule[], el: Element, props: string[]) => cascade(rules, el, props).pop();
const winner = (rules: FlatRule[], el: Element, props: string[]) => top(rules, el, props)?.value;

// Top-level whitespace split, keeping var()/calc() groups whole.
const tokens = (v: string) => v.trim().split(/\s+(?![^(]*\))/);

function borderColor(rules: FlatRule[], el: Element): string | undefined {
    const h = top(rules, el, ['border', 'border-color']);
    if (!h) {
        return undefined;
    }
    return h.prop === 'border' ? tokens(h.value).pop() : h.value;
}

function background(rules: FlatRule[], el: Element): string | undefined {
    return winner(rules, el, ['background', 'background-color']);
}

function mount(html: string, pick: string): HTMLElement {
    document.body.innerHTML = html;
    const el = document.querySelector<HTMLElement>(pick);
    if (!el) {
        throw new Error(`no element for ${pick}`);
    }
    return el;
}

// ---- 2. code background vs layout/_markdown.scss ------------------------------------------------

// Rendered markup: post_message_view.tsx:175 (.post-message__text), renderer.tsx:94 (inline code in
// span.codespan__pre-wrap), code_block.tsx:133-176 (div.post-code > div.hljs > code).
const MESSAGE_HTML =
    '<div class="app__body"><div class="app__content"><div class="post"><div class="post__body">' +
    '<div class="post-message__text-container"><div class="post-message__text">' +
    '<p>a <span class="codespan__pre-wrap"><code id="ic">x</code></span></p>' +
    '<div id="pc" class="post-code"><div class="post-code__overlay"></div><div id="hl" class="hljs"><code id="bc">y</code></div></div>' +
    '</div></div></div></div></div></div>';

describe('3b.4.9 code background wins over _markdown.scss (cascade)', () => {
    test('styles.scss loads layout (_markdown) before components (_post)', () => {
        const styles = fs.readFileSync(STYLES_FILE, 'utf8');
        expect(styles.indexOf("load-css('layout/module')")).toBeGreaterThan(-1);
        expect(styles.indexOf("load-css('layout/module')")).toBeLessThan(styles.indexOf("load-css('components/module')"));
    });

    test('rendered .post-code: --sp-code-bg and radius 4 win', () => {
        const el = mount(MESSAGE_HTML, '#pc');
        expect(background(ALL, el)).toBe('var(--sp-code-bg)');
        expect(winner(ALL, el, ['border-radius'])).toBe('var(--sp-radius-4)');
    });

    test('inline code in .post-message__text: --sp-code-bg beats the _markdown `code` tint and Bootstrap', () => {
        const el = mount(MESSAGE_HTML, '#ic');
        const hits = cascade(ALL, el, ['background', 'background-color']);
        expect(hits.pop()?.value).toBe('var(--sp-code-bg)');

        // Non-vacuous: the losers are really there.
        expect(hits.some((h) => h.selector === 'code' && h.value === 'rgba(var(--center-channel-color-rgb), 0.1)')).toBe(true);
        expect(hits.some((h) => h.sheet === 'bootstrap')).toBe(true);
        expect(winner(ALL, el, ['border-radius'])).toBe('var(--sp-radius-4)');
    });

    test('code inside a block still inherits the .hljs surface (_markdown .post-code .hljs code outranks ours)', () => {
        const el = mount(MESSAGE_HTML, '#bc');
        expect(top(ALL, el, ['background', 'background-color'])).toMatchObject({selector: '.post-code .hljs code', value: 'inherit'});
    });
});

// ---- 3. composer box ------------------------------------------------------------------------------

// The Textbox (textbox.tsx:298-305) inside AdvancedTextEditor (advanced_text_editor.tsx:1347-1394).
const textbox = (focused: boolean) =>
    `<div id="w" class="textarea-wrapper${focused ? ' is-focus-within' : ''}">` +
    '<div class="form-control custom-textarea textbox-preview-area"></div>' +
    `<textarea id="ta" class="form-control custom-textarea textbox-edit-area${focused ? ' is-focus' : ''}"></textarea></div>`;
const editor = (focused: boolean) =>
    '<div class="AdvancedTextEditor"><div class="AdvancedTextEditor__body"><div class="AdvancedTextEditor__cell a11y__region">' +
    `<div class="AdvancedTextEditor__message">${textbox(focused)}</div></div></div></div>`;

// Containers: channel_view.tsx:184 (center), create_comment.tsx:127 inside the RHS thread, edit_post.tsx:31.
const COMPOSERS: Array<[string, (f: boolean) => string]> = [
    ['center channel', (f) => `<div class="app__body"><div class="app__content"><div id="post-create" class="post-create__container AdvancedTextEditor__ctr">${editor(f)}</div></div></div>`],
    ['thread reply (RHS)', (f) => `<div class="app__body"><div id="sidebar-right" class="sidebar--right"><div class="ThreadViewer"><div id="post-create" class="post-create__container">${editor(f)}</div></div></div></div>`],
    ['edit post', (f) => `<div class="app__body"><div class="app__content"><div class="post post--editing"><div class="post--editing__wrapper"><div class="post-edit__container">${editor(f)}</div></div></div></div></div>`],
];

const noBox = (el: Element) => ({
    border: top(ALL, el, ['border', 'border-width', 'border-style', 'border-color', 'border-top', 'border-right', 'border-bottom', 'border-left'])?.selector,
    radius: top(ALL, el, ['border-radius'])?.selector,
    background: top(ALL, el, ['background', 'background-color'])?.selector,
    boxShadow: top(ALL, el, ['box-shadow'])?.selector,
});
const NO_BOX = {border: undefined, radius: undefined, background: undefined, boxShadow: undefined};
const RING_REST = 'inset 0 0 0 1px rgba(var(--center-channel-color-rgb), 0.24)';
const RING_FOCUS = 'inset 0 0 0 2px rgba(var(--center-channel-color-rgb), 0.32)';

// Fix round 1 (F3): the wrapper box was reverted; 3b.4.12 restyles .AdvancedTextEditor__body instead.
describe('3b.4.9 composer: the textarea wrapper draws no box (cascade)', () => {
    test.each(COMPOSERS)('%s: no rule gives .textarea-wrapper a border, radius, background or shadow', (_label, html) => {
        expect(noBox(mount(html(false), '#w'))).toEqual(NO_BOX);
    });

    test.each(COMPOSERS)('%s: still no wrapper border when focused (no focus-within box)', (_label, html) => {
        expect(noBox(mount(html(true), '#w'))).toEqual(NO_BOX);
    });

    test.each(COMPOSERS)('%s: the textarea ring is removed by advanced_text_editor.scss, as before the diff', (_label, html) => {
        for (const focused of [false, true]) {
            const h = top(ALL, mount(html(focused), '#ta'), ['box-shadow']);
            expect({focused, value: h?.value, sheet: h?.sheet}).toEqual({focused, value: 'none', sheet: 'advanced_text_editor.scss'});
        }
    });

    test('without advanced_text_editor.scss, a textarea inside the wrapper keeps the original inset ring', () => {
        const rules = [...VENDOR, ...BUNDLE];
        expect(winner(rules, mount(`<div class="app__body">${textbox(false)}</div>`, '#ta'), ['box-shadow'])).toBe(RING_REST);
        expect(winner(rules, mount(`<div class="app__body">${textbox(true)}</div>`, '#ta'), ['box-shadow'])).toBe(RING_FOCUS);
    });

    test('edit channel header modal (wrapper nested in a wrapper): neither wrapper draws a border, so no double box', () => {
        for (const focused of [false, true]) {
            const html = `<div class="app__body"><div class="modal"><div class="modal-body edit-modal-body"><div id="outer" class="textarea-wrapper">${textbox(focused)}</div></div></div></div>`;
            expect(noBox(mount(html, '#outer'))).toEqual(NO_BOX);
            expect(noBox(mount(html, '#w'))).toEqual(NO_BOX);
        }
    });

    test('edit channel header modal: the textarea keeps its original ring', () => {
        const html = (f: boolean) => `<div class="app__body"><div class="modal"><div class="modal-body edit-modal-body"><div class="textarea-wrapper">${textbox(f)}</div></div></div></div>`;
        expect(winner(ALL, mount(html(false), '#ta'), ['box-shadow'])).toBe(RING_REST);
        expect(winner(ALL, mount(html(true), '#ta'), ['box-shadow'])).toBe(RING_FOCUS);
    });

    test('a .custom-textarea outside any wrapper keeps the inset ring', () => {
        const rest = mount('<div class="app__body"><textarea id="ta" class="form-control custom-textarea"></textarea></div>', '#ta');
        expect(winner([...VENDOR, ...BUNDLE], rest, ['box-shadow'])).toBe(RING_REST);
        const focus = mount('<div class="app__body"><textarea id="ta" class="form-control custom-textarea is-focus"></textarea></div>', '#ta');
        expect(winner([...VENDOR, ...BUNDLE], focus, ['box-shadow'])).toBe(RING_FOCUS);
    });

    test('.post-create__container: --sp-panel-bg and square corners in the center channel', () => {
        const el = mount(COMPOSERS[0][1](false), '#post-create');
        expect(background(ALL, el)).toBe('var(--sp-panel-bg)');
        expect(winner(ALL, el, ['border-radius'])).not.toBe('0 0 12px 12px');
    });
});

// ---- 4. hover menu vs compass IconButton ----------------------------------------------------------

// Every post-menu item is a compass IconButton with size='small' padding='compact' (comment_icon.tsx,
// post_reaction.tsx, recent_reactions_emoji_item.tsx, actions_menu_button.tsx, post_flag_icon.tsx, and
// dot_menu.tsx:60 through createMenuIconButtonTrigger).
const ITEM_SOURCES = [
    'components/common/comment_icon.tsx',
    'components/post_view/post_reaction/post_reaction.tsx',
    'components/post_view/post_recent_reactions/recent_reactions_emoji_item.tsx',
    'components/actions_menu/actions_menu_button.tsx',
    'components/post_view/post_flag_icon/post_flag_icon.tsx',
    'components/dot_menu/dot_menu.tsx',
];

const compassClasses = (extra: string[] = []) => ['icon-button', 'icon-button--size-small', 'icon-button--padding-compact', ...extra].
    map((k) => {
        const c = compassClassMap[k];
        if (!c) {
            throw new Error(`compass class ${k} not in the module map`);
        }
        return c;
    }).join(' ');

const menuHtml = (postCls: string, itemCls = 'post-menu__item', compassExtra: string[] = []) =>
    `<div class="app__body"><div class="app__content"><div id="p" class="post ${postCls}"><div class="post__content">` +
    `<div id="m" class="post-menu"><button id="b" type="button" class="${compassClasses(compassExtra)} ${itemCls}"></button></div>` +
    '</div></div></div></div>';

// compass_bridge.scss re-points compass root vars at sp tokens; resolve one var() through it.
const BRIDGE: Record<string, string> = {};
postcss.parse(bridgeCss).walkDecls((d) => {
    BRIDGE[`var(${d.prop})`] = d.value;
});
const viaBridge = (v?: string) => (v && BRIDGE[v]) || v;

describe('3b.4.9 hover menu (cascade, compass IconButton.css loaded last)', () => {
    test('every post-menu item source renders compass IconButton small/compact with the post-menu__item class', () => {
        for (const rel of ITEM_SOURCES) {
            const src = fs.readFileSync(path.join(srcDir, rel), 'utf8');
            expect({rel, item: src.includes('post-menu__item')}).toEqual({rel, item: true});
            expect({rel, small: (/size[:=]\s*'small'/).test(src), compact: (/padding[:=]\s*'compact'/).test(src)}).toEqual({rel, small: true, compact: true});
        }
    });

    test.each(['is-hover', 'post--hovered', 'a11y--active'])('post %s: menu gets --sp-popup, --sp-border, --sp-shadow-popup, radius 6', (state) => {
        const el = mount(menuHtml(state), '#m');
        expect(background(ALL, el)).toBe('var(--sp-popup)');
        expect(borderColor(ALL, el)).toBe('var(--sp-border)');
        expect(winner(ALL, el, ['box-shadow'])).toBe('var(--sp-shadow-popup)');
        expect(winner(ALL, el, ['border-radius'])).toBe('var(--sp-radius-6)');
    });

    test('post at rest: menu stays borderless and unpainted', () => {
        const el = mount(menuHtml(''), '#m');
        expect(borderColor(ALL, el)).toBe('transparent');
        expect(background(ALL, el)).not.toBe('var(--sp-popup)');
        expect(winner(ALL, el, ['box-shadow'])).not.toBe('var(--sp-shadow-popup)');
    });

    test('the rendered item carries the compass classes and the compass size rule matches it (non-vacuous)', () => {
        const el = mount(menuHtml('is-hover'), '#b');
        expect(cascade(ALL, el, ['width']).some((h) => h.sheet === 'compass IconButton.css')).toBe(true);
    });

    test.each(['width', 'height'])('item %s: 24 (--sp-control-height-24) applies over compass small/compact 28px', (prop) => {
        const h = top(ALL, mount(menuHtml('is-hover'), '#b'), [prop]);
        expect({prop, value: h?.value, from: h?.selector}).toEqual({prop, value: 'var(--sp-control-height-24)', from: expect.stringContaining('post-menu__item')});
    });

    test('item radius resolves to --sp-radius-4 (ours, or compass --radius-s through compass_bridge.scss)', () => {
        const v = viaBridge(winner(ALL, mount(menuHtml('is-hover'), '#b'), ['border-radius']));
        expect(v).toBe('var(--sp-radius-4)');
    });

    test('item hover: --sp-ghost-hover applies over the compass hover tint', () => {
        const h = top(ALL, mount(menuHtml('is-hover', 'post-menu__item is-hover'), '#b'), ['background', 'background-color']);
        expect({value: h?.value, from: h?.selector}).toEqual({value: 'var(--sp-ghost-hover)', from: expect.stringContaining('post-menu__item')});
    });

    test('item transition: background-color with the sp duration/ease', () => {
        expect(winner(ALL, mount(menuHtml('is-hover'), '#b'), ['transition'])).toBe('background-color var(--sp-duration) var(--sp-ease)');
    });

    test('reply item with a count (compass has-count + post-menu__item--wide) keeps width auto, so the count is not clipped', () => {
        const el = mount(menuHtml('is-hover', 'post-menu__item post-menu__item--wide post-menu__item--show', ['icon-button--has-count']), '#b');
        expect(winner(ALL, el, ['width'])).toBe('auto');
    });

    const WIDE_REPLY = 'post-menu__item post-menu__item--wide post-menu__item--show';

    test('--wide reply button: keeps width auto but still gets the ghost hover', () => {
        const el = mount(menuHtml('is-hover', `${WIDE_REPLY} is-hover`, ['icon-button--has-count']), '#b');
        expect(winner(ALL, el, ['width'])).toBe('auto');
        const h = top(ALL, el, ['background', 'background-color']);
        expect({value: h?.value, from: h?.selector}).toEqual({value: 'var(--sp-ghost-hover)', from: ITEM_HOVER});
    });

    test('--wide reply button: height is still 24, level with the other items', () => {
        const el = mount(menuHtml('is-hover', WIDE_REPLY, ['icon-button--has-count']), '#b');
        expect(winner(ALL, el, ['height'])).toBe('var(--sp-control-height-24)');
    });

    test('disabled item: no ghost hover', () => {
        document.body.innerHTML = menuHtml('is-hover', 'post-menu__item is-hover');
        const el = document.getElementById('b') as HTMLButtonElement;
        el.disabled = true;
        expect(background(ALL, el)).not.toBe('var(--sp-ghost-hover)');
    });

    test.each([
        ['width', 'post-menu__item', ['width']],
        ['height', 'post-menu__item', ['height']],
        ['hover background', 'post-menu__item is-hover', ['background', 'background-color']],
    ])('%s: our :not(#_) rule strictly outranks every matching compass selector', (_label, cls, props) => {
        const hits = cascade(ALL, mount(menuHtml('is-hover', cls as string), '#b'), props as string[]);
        const win = hits[hits.length - 1];
        const compass = hits.filter((h) => h.sheet === 'compass IconButton.css');
        expect(compass.length).toBeGreaterThan(0);
        expect({sheet: win.sheet, from: win.selector.startsWith(ITEM), idWeight: win.spec[0]}).toEqual({sheet: 'styles.scss', from: true, idWeight: 1});
        expect(compass.filter((c) => cmpSpec(win.spec, c.spec) <= 0).map((c) => c.selector)).toEqual([]);
    });

    test('hidden at rest on desktop, shown on post hover', () => {
        expect(winner(ALL, mount(menuHtml(''), '#b'), ['display'])).toBe('none');
        expect(winner(ALL, mount(menuHtml('is-hover'), '#b'), ['display'])).toBe('inline-flex');
    });
});

// ---- reactions (cascade) ---------------------------------------------------------------------------

const reactionHtml = (cls: string) =>
    `<div class="app__body"><div class="post"><div class="post-reaction-list"><button id="r" class="Reaction ${cls}"></button></div></div></div>`;

describe('3b.4.9 reaction chip (cascade)', () => {
    test('at rest: 24 high, radius 6, 1px --sp-border, --sp-card-bg, 12px text', () => {
        const el = mount(reactionHtml(''), '#r');
        expect(winner(ALL, el, ['height'])).toBe('var(--sp-control-height-24)');
        expect(winner(ALL, el, ['border-radius'])).toBe('var(--sp-radius-6)');
        expect(borderColor(ALL, el)).toBe('var(--sp-border)');
        expect(background(ALL, el)).toBe('var(--sp-card-bg)');
        expect(winner(ALL, el, ['font-size'])).toBe('var(--sp-font-size-12)');
    });

    test.each(['Reaction--reacted', 'Reaction--reacting'])('%s: --sp-primary border and primary tint .08', (cls) => {
        const el = mount(reactionHtml(cls), '#r');
        expect(borderColor(ALL, el)).toBe('var(--sp-primary)');
        expect(background(ALL, el)).toBe('rgba(var(--button-bg-rgb), 0.08)');
    });

    test.each(['Reaction--reacted', 'Reaction--reacting'])('%s on hover: the --sp-primary border survives the :not(.Reaction--reacted):hover rule', (cls) => {
        expect(borderColor(ALL, mount(reactionHtml(`${cls} is-hover`), '#r'))).toBe('var(--sp-primary)');
    });
});

// ---- 5. highlight fade, pinned tint ---------------------------------------------------------------

describe('3b.4.9 highlight fade and pinned tint', () => {
    function keyframes(css: string, name: string): Array<{frame: string; decls: Decl[]}> {
        const out: Array<{frame: string; decls: Decl[]}> = [];
        postcss.parse(css).walkAtRules('keyframes', (at) => {
            if (at.params !== name) {
                return;
            }
            at.walkRules((r) => {
                const decls: Decl[] = [];
                r.walkDecls((d) => {
                    decls.push({prop: d.prop, value: d.value});
                });
                out.push({frame: r.selector, decls});
            });
        });
        return out;
    }

    test('postHighlight animates only the background, to `initial` (transparent), with no 0% frame', () => {
        // No 0% frame: the animation starts from the element's own background (--sp-selected) and
        // interpolates to transparent, so there is no hard jump at the start.
        expect(keyframes(postCss, 'postHighlight')).toEqual([{frame: '100%', decls: [{prop: 'background', value: 'initial'}]}]);
    });

    test('postHighlight is defined once in the whole bundle', () => {
        expect(keyframes(bundleCss, 'postHighlight')).toHaveLength(1);
    });

    test('the start colour --sp-selected is translucent, so the fade blends rather than flashes', () => {
        const values: string[] = [];
        postcss.parse(tokensCss).walkDecls('--sp-selected', (d) => {
            values.push(d.value);
        });
        expect(values.length).toBeGreaterThan(0);
        for (const v of values) {
            const m = (/^rgba\(.+,\s*(0?\.\d+)\)$/).exec(v);
            expect({v, translucent: Boolean(m) && Number(m![1]) < 1}).toEqual({v, translucent: true});
        }
    });

    test('the highlight rule uses no step timing (no hard flash)', () => {
        const r = resolved(postCss, '.app__body .app__content .post.post--highlight');
        expect(r['animation-timing-function'] ?? '').not.toMatch(/steps|step-/);
    });

    const postEl = (cls: string) => mount(`<div class="app__body"><div class="app__content"><div id="p" class="post ${cls}"></div></div></div>`, '#p');

    test('highlighted post: --sp-selected wins (also over pinned and hover)', () => {
        expect(background(ALL, postEl('post--highlight'))).toBe('var(--sp-selected)');
        expect(background(ALL, postEl('post--highlight post--pinned-or-flagged'))).toBe('var(--sp-selected)');
        expect(background(ALL, postEl('post--highlight is-hover'))).toBe('var(--sp-selected)');
    });

    test('pinned/flagged post: primary tint .08 at rest; hover still shows --sp-hover', () => {
        expect(background(ALL, postEl('post--pinned-or-flagged'))).toBe('rgba(var(--button-bg-rgb), 0.08)');
        expect(background(ALL, postEl('post--pinned-or-flagged is-hover'))).toBe('var(--sp-hover)');
    });
});

// ---- 6. date-separator row padding ------------------------------------------------------------------

// post_list_virtualized.tsx:334-350: `.post-row__padding top` on the post after a date line / new-messages
// line, `bottom` on the post before one, both when it sits between two.
describe('3b.4.9 post-row__padding arithmetic (cascade, desktop)', () => {
    const rowHtml = (wrap: string, postCls: string) =>
        `<div class="app__body"><div class="app__content"><div id="post-list"><div class="${wrap}"><div><div id="p" class="post ${postCls}"></div></div></div></div></div></div>`;

    function side(el: Element, s: 'top' | 'bottom'): string | undefined {
        const h = top(ALL, el, ['padding', `padding-${s}`]);
        if (!h || h.prop !== 'padding') {
            return h?.value;
        }
        const t = tokens(h.value);
        if (s === 'top') {
            return t[0];
        }
        return t.length > 2 ? t[2] : t[0];
    }

    test.each([
        ['', 'var(--sp-space-8)'],
        ['same--root same--user', '2px'],
    ])('row "%s" own vertical padding is %s', (cls, own) => {
        const el = mount(rowHtml('', cls), '#p');
        expect(side(el, 'top')).toBe(own);
        expect(side(el, 'bottom')).toBe(own);
    });

    test.each([
        ['post-row__padding top', '', 'top', 'calc(var(--sp-space-8) + 1em)'],
        ['post-row__padding bottom', '', 'bottom', 'calc(var(--sp-space-8) + 1em)'],
        ['post-row__padding top', 'same--root same--user', 'top', 'calc(2px + 1em)'],
        ['post-row__padding bottom', 'same--root same--user', 'bottom', 'calc(2px + 1em)'],
        ['post-row__padding bottom top', '', 'top', 'calc(var(--sp-space-8) + 1em)'],
        ['post-row__padding bottom top', '', 'bottom', 'calc(var(--sp-space-8) + 1em)'],
        ['post-row__padding bottom top', 'same--root same--user', 'top', 'calc(2px + 1em)'],
        ['post-row__padding bottom top', 'same--root same--user', 'bottom', 'calc(2px + 1em)'],
    ] as const)('"%s" row "%s": padding-%s = %s', (wrap, cls, s, value) => {
        expect(side(mount(rowHtml(wrap, cls), '#p'), s)).toBe(value);
    });

    test.each([
        ['post-row__padding top', 'top', 'bottom'],
        ['post-row__padding bottom', 'bottom', 'top'],
    ] as const)('"%s" leaves the other side at the row padding', (wrap, _s, other) => {
        expect(side(mount(rowHtml(wrap, ''), '#p'), other)).toBe('var(--sp-space-8)');
        expect(side(mount(rowHtml(wrap, 'same--root same--user'), '#p'), other)).toBe('2px');
    });

    test.each([
        ['', 'top'],
        ['', 'bottom'],
        ['same--root same--user', 'top'],
        ['same--root same--user', 'bottom'],
    ] as const)('row "%s": the gap is exactly the row\'s own %s padding + 1em', (cls, s) => {
        const own = side(mount(rowHtml('', cls), '#p'), s);
        const gap = side(mount(rowHtml(`post-row__padding ${s}`, cls), '#p'), s);
        expect(gap).toBe(`calc(${own} + 1em)`);
    });

    test('--sp-space-8 is 8px, so the default gap is 8px + 1em', () => {
        expect(resolved(tokensCss, ':root')['--sp-space-8']).toBe('8px');
    });
});

// ---- 7. token rule on added declarations --------------------------------------------------------------

const ADDED: Array<[string, string, Decl]> = [
    ['post-menu', '.post-menu', {prop: 'border-radius', value: 'var(--sp-radius-6)'}],
    ['post-menu', ITEM_SIZE, {prop: 'width', value: 'var(--sp-control-height-24)'}],
    ['post-menu', ITEM, {prop: 'height', value: 'var(--sp-control-height-24)'}],
    ['post-menu', ITEM, {prop: 'border-radius', value: 'var(--sp-radius-4)'}],
    ['post-menu', ITEM, {prop: 'transition', value: 'background-color var(--sp-duration) var(--sp-ease)'}],
    ['post-menu', ITEM_HOVER, {prop: 'background', value: 'var(--sp-ghost-hover)'}],
    ['post-menu', '.post:hover .post-menu', {prop: 'border-color', value: 'var(--sp-border)'}],
    ['post-menu', '.post:hover .post-menu', {prop: 'background-color', value: 'var(--sp-popup)'}],
    ['post-menu', '.post:hover .post-menu', {prop: 'box-shadow', value: 'var(--sp-shadow-popup)'}],
    ['reaction', '.Reaction', {prop: 'height', value: 'var(--sp-control-height-24)'}],
    ['reaction', '.Reaction', {prop: 'border', value: '1px solid var(--sp-border)'}],
    ['reaction', '.Reaction', {prop: 'border-radius', value: 'var(--sp-radius-6)'}],
    ['reaction', '.Reaction', {prop: 'background', value: 'var(--sp-card-bg)'}],
    ['reaction', '.Reaction', {prop: 'font-size', value: 'var(--sp-font-size-12)'}],
    ['reaction', '.Reaction.Reaction--reacted', {prop: 'border-color', value: 'var(--sp-primary)'}],
    ['reaction', '.Reaction.Reaction--reacted:hover', {prop: 'border-color', value: 'var(--sp-primary)'}],
    ['post', '.post-create__container', {prop: 'background', value: 'var(--sp-panel-bg)'}],
    ['post', '.post-code', {prop: 'border-radius', value: 'var(--sp-radius-4)'}],
    ['post', '.post-code', {prop: 'background', value: 'var(--sp-code-bg)'}],
    ['post', '.post-row__padding.top .post', {prop: 'padding-top', value: 'calc(var(--sp-space-8) + 1em)'}],
    ['post', '.post-row__padding.top .post.same--root.same--user', {prop: 'padding-top', value: 'calc(2px + 1em)'}],
    ['post', '.post-row__padding.bottom .post', {prop: 'padding-bottom', value: 'calc(var(--sp-space-8) + 1em)'}],
    ['post', '.post-row__padding.bottom .post.same--root.same--user', {prop: 'padding-bottom', value: 'calc(2px + 1em)'}],
    ['post', '.app__body .app__content .post.post--highlight', {prop: 'background', value: 'var(--sp-selected)'}],
    ['post', '.post--pinned-or-flagged', {prop: 'background-color', value: 'rgba(var(--button-bg-rgb), 0.08)'}],
];

const CSS_BY_FILE: Record<string, string> = {post: postCss, 'post-menu': postMenuCss, reaction: reactionCss};

describe('3b.4.9 token rule (ADR-053) on the declarations the diff adds', () => {
    test.each(ADDED)('%s %s { %p } is in the compiled output', (file, sel, decl) => {
        expect(declsFor(CSS_BY_FILE[file], sel, true)).toContainEqual(decl);
    });

    test('no added declaration breaks the token rule', () => {
        expect(tokenViolations(ADDED.map(([, , d]) => d))).toEqual([]);
    });

    test('_post-menu.scss compiles with no $variable or unresolved v() left (utils/variables use dropped)', () => {
        expect(postMenuCss).not.toMatch(/\$[a-z]/i);
        expect(postMenuCss).not.toMatch(/\bv\(/);
    });

    test('the AC selectors carry no banned var in the declarations the diff touches', () => {
        const touched: Decl[] = [
            ...declsFor(postMenuCss, '.post:hover .post-menu', true),
            ...declsFor(postMenuCss, ITEM), ...declsFor(postMenuCss, ITEM_SIZE),
            ...declsFor(postMenuCss, ITEM_HOVER),
            ...declsFor(postCss, '.post-code'),
            ...declsFor(postCss, '.post-message__text code'),
        ];
        expect(tokenViolations(touched)).toEqual([]);
    });
});
