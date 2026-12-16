// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

// 3b.4.12: composer box (docs/plans/phase-3b-restyle.md §2 row 3b.4.12, §1, §8). The box lives on
// .AdvancedTextEditor__body; .textarea-wrapper stays unboxed. Section 1 reads the compiled files. The cascade
// sections compile the whole app stylesheet (styles.scss without its two `~` vendor imports), put Bootstrap 3 in
// front, add the composer component stylesheets, and load compass IconButton.css first or last. Each test builds
// the real nesting in jsdom, matches every rule with element.matches and ranks by !important, specificity and load
// order. jsdom has no real :hover/:focus/:active, so those pseudo-classes become classes of the same specificity.

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const ateDir = path.join(srcDir, 'components', 'advanced_text_editor');

const ATE_FILE = path.join(ateDir, 'advanced_text_editor.scss');
const SEND_FILE = path.join(ateDir, 'send_button', 'send_button.scss');
const WYSIWYG_FILE = path.join(ateDir, 'wysiwyg_editor', 'wysiwyg_editor.scss');
const HELP_FILE = path.join(ateDir, 'help_button', 'help_button.scss');
const REWRITE_FILE = path.join(ateDir, 'use_rewrite.scss');
const EDIT_POST_FILE = path.join(srcDir, 'components', 'edit_post', 'edit_post.scss');
const TOKENS_FILE = path.join(sassDir, 'base', '_sp_tokens.scss');
const STYLES_FILE = path.join(sassDir, 'styles.scss');
const FORMATTING_ICON_FILE = path.join(ateDir, 'formatting_bar', 'formatting_icon.tsx');
const FORMATTING_BAR_FILE = path.join(ateDir, 'formatting_bar', 'formatting_bar.tsx');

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

const ateCss = compileScss(ATE_FILE);
const sendCss = compileScss(SEND_FILE);
const wysiwygCss = compileScss(WYSIWYG_FILE);
const helpCss = compileScss(HELP_FILE);
const tokensCss = compileScss(TOKENS_FILE);
const bundleCss = compileBundle();
const vendorCss = fs.readFileSync(vendorFile(path.join('bootstrap', 'dist', 'css', 'bootstrap.css')), 'utf8');
const compassCss = fs.readFileSync(vendorFile(path.join('@mattermost', 'compass-ui', 'dist', 'components', 'icon-button', 'IconButton.css')), 'utf8');

// The hashed class names compass IconButton writes, from its CSS-module map.
const compassClassMap: Record<string, string> = Object.fromEntries(
    [...fs.readFileSync(vendorFile(path.join('@mattermost', 'compass-ui', 'dist', 'components', 'icon-button', 'IconButton.module.scss.js')), 'utf8').
        matchAll(/"([\w-]+)":\s*"([\w-]+)"/g)].map((m) => [m[1], m[2]]),
);

const BODY = '.AdvancedTextEditor__body';
const BODY_FOCUS = [`${BODY}:focus-visible`, `${BODY}:focus-within`, `${BODY}:focus-visible:hover`, `${BODY}:focus-within:hover`];
const FMT = '.AdvancedTextEditor [id^=FormattingControl_]:not(#_)';
const HID = '.AdvancedTextEditor [id^=HiddenControlsButton]:not(#_)';

// Fix round 1 (F1/F2): colour and ghost fills sit behind a guard so compass toggled/active chips keep their own look.
const GUARD = ':not([class*=_icon-button--toggled]):not([class*=_icon-button--active])';
const FMT_COLOR = `${FMT}${GUARD}`;
const FMT_HOVER = `${FMT_COLOR}:hover:not(:disabled)`;
const FMT_ACTIVE = `${FMT_COLOR}:active:not(:disabled)`;
const HID_COLOR = `${HID}${GUARD}`;
const HID_HOVER = `${HID_COLOR}:hover:not(:disabled)`;
const HID_ACTIVE = `${HID_COLOR}:active:not(:disabled)`;
const ACTION = '.AdvancedTextEditor__action-button';
const SEND_HOVER = '.splitSendButton .SendMessageButton:not(.disabled):hover';
const OPTIONS_HOVER = '.splitSendButton .button_send_post_options:not(.disabled):hover';
const DIVIDER = '.splitSendButton .button_send_post_options::before';
const DIVIDER_DISABLED = '.splitSendButton.disabled .button_send_post_options::before';

function resolved(css: string, selector: string, includeAtRules = false): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(css, selector, includeAtRules)) {
        out[d.prop] = d.value;
    }
    return out;
}

// ---- 1. exact compiled tokens per AC selector -------------------------------------------------

describe('3b.4.12 compiled values per AC selector', () => {
    test(`${BODY}: --sp-panel-bg, 1px --sp-border, radius --sp-radius-8, token transition`, () => {
        const r = resolved(ateCss, BODY);
        expect(r.border).toBe('solid 1px var(--sp-border)');
        expect(r['border-radius']).toBe('var(--sp-radius-8)');
        expect(r['background-color']).toBe('var(--sp-panel-bg)');
        expect(r.transition).toBe('border-color var(--sp-duration) var(--sp-ease), box-shadow var(--sp-duration) var(--sp-ease)');
    });

    test(`${BODY}: no padding of its own (the inner editors carry the 16px inset)`, () => {
        const props = declsFor(ateCss, BODY, true).map((d) => d.prop);
        expect(props.filter((p) => p.startsWith('padding'))).toEqual([]);
    });

    test(`${BODY}:hover: border rgba(var(--sp-text-base-rgb), 0.16)`, () => {
        expect(resolved(ateCss, `${BODY}:hover`)['border-color']).toBe('rgba(var(--sp-text-base-rgb), 0.16)');
    });

    test.each(BODY_FOCUS)('%s: border --sp-focus, no outline', (sel) => {
        const r = resolved(ateCss, sel);
        expect(r['border-color']).toBe('var(--sp-focus)');
        expect(r.outline).toBe('none');
    });

    test('the old center-channel border tints and --radius-m are gone from the box', () => {
        const all = [BODY, `${BODY}:hover`, ...BODY_FOCUS].flatMap((s) => declsFor(ateCss, s));
        expect(all.filter((d) => (/center-channel|--radius-m\b/).test(d.value))).toEqual([]);
    });

    test('.AdvancedTextEditor .custom-textarea: 14px in --sp-text-caption', () => {
        const r = resolved(ateCss, '.AdvancedTextEditor .custom-textarea');
        expect(r.color).toBe('var(--sp-text-caption)');
        expect(r['font-size']).toBe('var(--sp-font-size-14)');
    });

    test('textarea placeholder: --sp-text-placeholder at full opacity', () => {
        expect(resolved(ateCss, '.AdvancedTextEditor .custom-textarea::placeholder')).toEqual({color: 'var(--sp-text-placeholder)', opacity: '1'});
    });

    test('.WysiwygEditor .ProseMirror: 14px in --sp-text-caption', () => {
        const r = resolved(wysiwygCss, '.WysiwygEditor .ProseMirror');
        expect(r.color).toBe('var(--sp-text-caption)');
        expect(r['font-size']).toBe('var(--sp-font-size-14)');
    });

    test('ProseMirror placeholder (empty first node ::before): --sp-text-placeholder', () => {
        expect(resolved(wysiwygCss, '.WysiwygEditor .ProseMirror .is-editor-empty:first-child::before').color).toBe('var(--sp-text-placeholder)');
    });

    test(`${ACTION}: 32, radius 4, --sp-text-secondary, token transition`, () => {
        const r = resolved(ateCss, ACTION);
        expect(r.width).toBe('var(--sp-control-height-32)');
        expect(r.height).toBe('var(--sp-control-height-32)');
        expect(r['border-radius']).toBe('var(--sp-radius-4)');
        expect(r.color).toBe('var(--sp-text-secondary)');
        expect(r.transition).toBe('background-color var(--sp-duration) var(--sp-ease)');
    });

    test(`${ACTION}: ghost hover and ghost pressed`, () => {
        expect(resolved(ateCss, `${ACTION}:hover`).background).toBe('var(--sp-ghost-hover)');
        expect(resolved(ateCss, `${ACTION}:active`).background).toBe('var(--sp-ghost-pressed)');
    });

    test.each([FMT, HID])('%s: 32, radius 4, token transition, unguarded (no colour or fill here)', (sel) => {
        expect(resolved(ateCss, sel)).toEqual({
            width: 'var(--sp-control-height-32)',
            height: 'var(--sp-control-height-32)',
            'border-radius': 'var(--sp-radius-4)',
            transition: 'background-color var(--sp-duration) var(--sp-ease)',
        });
    });

    test.each([FMT_COLOR, HID_COLOR])('%s: --sp-text-secondary only behind the toggled/active guard', (sel) => {
        expect(resolved(ateCss, sel)).toEqual({color: 'var(--sp-text-secondary)'});
    });

    test.each([[FMT_HOVER, FMT_ACTIVE], [HID_HOVER, HID_ACTIVE]])('%s / pressed: ghost hover and pressed, guarded and skipped when disabled', (hover, active) => {
        expect(resolved(ateCss, hover)).toEqual({background: 'var(--sp-ghost-hover)'});
        expect(resolved(ateCss, active)).toEqual({background: 'var(--sp-ghost-pressed)'});
    });

    test('FormattingControl_ and HiddenControlsButton share each rule (one comma list per state)', () => {
        for (const [a, b] of [[FMT, HID], [FMT_COLOR, HID_COLOR], [FMT_HOVER, HID_HOVER], [FMT_ACTIVE, HID_ACTIVE]]) {
            let shared = false;
            postcss.parse(ateCss).walkRules((r) => {
                shared = shared || (r.selectors.includes(a) && r.selectors.includes(b));
            });
            expect({a, shared}).toEqual({a, shared: true});
        }
    });

    test('no unguarded colour or ghost fill on the formatting selectors (F1 regression guard)', () => {
        for (const sel of [FMT, HID, `${FMT}:hover:not(:disabled)`, `${FMT}:active:not(:disabled)`, `${HID}:hover:not(:disabled)`, `${HID}:active:not(:disabled)`]) {
            const props = declsFor(ateCss, sel, true).map((d) => d.prop);
            expect({sel, props: props.filter((p) => p === 'color' || p.startsWith('background'))}).toEqual({sel, props: []});
        }
    });

    test('.splitSendButton: 32 high, radius 4, --sp-primary / --sp-primary-text', () => {
        const r = resolved(sendCss, '.splitSendButton');
        expect(r.height).toBe('var(--sp-control-height-32)');
        expect(r['border-radius']).toBe('var(--sp-radius-4)');
        expect(r.background).toBe('var(--sp-primary)');
        expect(r.color).toBe('var(--sp-primary-text)');
    });

    test('.splitSendButton .SendMessageButton:not(.singleAction): a 32px segment', () => {
        const r = resolved(sendCss, '.splitSendButton .SendMessageButton:not(.singleAction)');
        expect(r.width).toBe('var(--sp-control-height-32)');
        expect(r.flex).toBe('0 0 var(--sp-control-height-32)');
    });

    test.each([SEND_HOVER, OPTIONS_HOVER])('%s: --sp-button-hover', (sel) => {
        expect(resolved(sendCss, sel)).toEqual({background: 'var(--sp-button-hover)'});
    });

    test('.splitSendButton.disabled: --sp-selected; its svg --sp-text-disabled', () => {
        expect(resolved(sendCss, '.splitSendButton.disabled').background).toBe('var(--sp-selected)');
        expect(resolved(sendCss, '.splitSendButton.disabled svg')).toEqual({color: 'var(--sp-text-disabled)'});
    });

    test('.splitSendButton--agent: 32 x 32, radius 4', () => {
        const r = resolved(sendCss, '.splitSendButton--agent');
        expect(r.width).toBe('var(--sp-control-height-32)');
        expect(r.height).toBe('var(--sp-control-height-32)');
        expect(r['border-radius']).toBe('var(--sp-radius-4)');
    });

    test('send_button.scss: no color-mix in the paths the AC changed (only the out-of-scope ::before divider keeps one)', () => {
        const withMix: string[] = [];
        postcss.parse(sendCss).walkDecls((d) => {
            if ((/color-mix\(/).test(d.value)) {
                withMix.push(`${(d.parent as Rule).selector} { ${d.prop} }`);
            }
        });
        expect(withMix).toEqual([`${DIVIDER} { background }`]);
    });

    test('send_button.scss: no --button-bg / --button-color / --radius-s left', () => {
        expect(sendCss).not.toMatch(/var\(--button-(bg|color)\)/);
        expect(sendCss).not.toMatch(/var\(--radius-s\)/);
    });

    test('.HelpButton__link: --sp-text-secondary 12px, hover --sp-primary, focus ring --sp-focus', () => {
        const r = resolved(helpCss, '.HelpButton__link');
        expect(r.color).toBe('var(--sp-text-secondary)');
        expect(r['font-size']).toBe('var(--sp-font-size-12)');
        expect(resolved(helpCss, '.HelpButton__link:hover').color).toBe('var(--sp-primary)');
        expect(resolved(helpCss, '.HelpButton__link:focus-visible').outline).toBe('2px solid var(--sp-focus)');
    });

    test('every --sp-* token the composer files use is defined in _sp_tokens.scss', () => {
        const defined = new Set<string>();
        postcss.parse(tokensCss).walkDecls((d) => {
            defined.add(d.prop);
        });
        const used = new Set<string>();
        for (const css of [ateCss, sendCss, wysiwygCss, helpCss]) {
            for (const m of css.matchAll(/var\(\s*(--sp-[\w-]+)/g)) {
                used.add(m[1]);
            }
        }
        expect(used.size).toBeGreaterThan(0);
        expect([...used].filter((t) => !defined.has(t))).toEqual([]);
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

const VENDOR = flatten('bootstrap', vendorCss);
const BUNDLE = flatten('styles.scss', bundleCss);
const COMPONENTS = [
    ...flatten('advanced_text_editor.scss', ateCss),
    ...flatten('use_rewrite.scss', compileScss(REWRITE_FILE)),
    ...flatten('wysiwyg_editor.scss', wysiwygCss),
    ...flatten('send_button.scss', sendCss),
    ...flatten('edit_post.scss', compileScss(EDIT_POST_FILE)),
];
const COMPASS = flatten('compass IconButton.css', compassCss);

// Load orders: compass last (the worst case for equal specificity) and compass first.
const ALL = [...VENDOR, ...BUNDLE, ...COMPONENTS, ...COMPASS];
const COMPASS_FIRST = [...COMPASS, ...VENDOR, ...BUNDLE, ...COMPONENTS];
const ORDERS: Array<[string, FlatRule[]]> = [['compass loaded last', ALL], ['compass loaded first', COMPASS_FIRST]];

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

// The winning horizontal padding on one side, from padding / padding-inline / the longhands.
function padding(rules: FlatRule[], el: Element, side: 'left' | 'right'): string | undefined {
    const logical = side === 'left' ? 'padding-inline-start' : 'padding-inline-end';
    const h = top(rules, el, ['padding', `padding-${side}`, 'padding-inline', logical]);
    if (!h) {
        return undefined;
    }
    const t = tokens(h.value);
    if (h.prop === 'padding') {
        return t[side === 'left' ? [0, 1, 1, 3][t.length - 1] : [0, 1, 1, 1][t.length - 1]];
    }
    if (h.prop === 'padding-inline') {
        return side === 'left' ? t[0] : (t[1] ?? t[0]);
    }
    return h.value;
}

function px(v: string | undefined): number {
    if (v === undefined || v === '0' || v === 'unset' || v === 'initial') {
        return 0;
    }
    const m = (/^(-?[\d.]+)px$/).exec(v);
    if (!m) {
        throw new Error(`not a px length: ${v}`);
    }
    return Number(m[1]);
}

function mount(html: string, pick: string): HTMLElement {
    document.body.innerHTML = html;
    const el = document.querySelector<HTMLElement>(pick);
    if (!el) {
        throw new Error(`no element for ${pick}`);
    }
    return el;
}

// ---- 2. the box: body only, no double box -------------------------------------------------------

// Textbox: textbox.tsx:282 (edit area classes) and :300-305 (wrapper, preview). WysiwygEditor: wysiwyg_editor.tsx:738,
// with tiptap's ProseMirror element inside. Body/cell/message: advanced_text_editor.tsx:1348-1393.
const textbox =
    '<div id="w" class="textarea-wrapper">' +
    '<div class="form-control custom-textarea textbox-preview-area"></div>' +
    '<textarea id="ta" class="form-control custom-textarea textbox-edit-area"></textarea></div>';
const wysiwyg = '<div class="WysiwygEditor"><div id="pm" class="tiptap ProseMirror" contenteditable="true"></div></div>';
const editor = (bodyState: string, inner: string) =>
    '<form><div class="AdvancedTextEditor"><div id="body" class="AdvancedTextEditor__body' + (bodyState ? ` ${bodyState}` : '') + '">' +
    '<div id="cell" class="AdvancedTextEditor__cell a11y__region" role="application">' +
    `<div id="msg" class="AdvancedTextEditor__message">${inner}</div></div></div></div></form>`;

// Containers: channel_view.tsx:184 (center), virtualized_thread_viewer/create_comment.tsx:127 inside the RHS
// ThreadViewer (thread_viewer.tsx:249), edit_post.tsx:31 (inline edit).
const COMPOSERS: Array<[string, (state: string, inner?: string) => string]> = [
    ['center channel', (s, inner = textbox) => `<div class="app__body"><div class="app__content"><div id="post-create" class="post-create__container AdvancedTextEditor__ctr">${editor(s, inner)}</div></div></div>`],
    ['RHS thread reply', (s, inner = textbox) => `<div class="app__body"><div id="sidebar-right" class="sidebar--right"><div class="ThreadViewer"><div class="post-create__container" data-testid="comment-create">${editor(s, inner)}</div></div></div></div>`],
    ['edit post', (s, inner = textbox) => `<div class="app__body"><div class="app__content"><div class="post post--editing"><div class="post--editing__wrapper"><div class="post-edit__container">${editor(s, inner)}</div></div></div></div></div>`],
];

const BOX_PROPS = {
    border: ['border', 'border-width', 'border-style', 'border-color', 'border-top', 'border-right', 'border-bottom', 'border-left'],
    radius: ['border-radius'],
    background: ['background', 'background-color'],
};

// The selector of a rule that would paint a visible box edge or fill on `el`, ignoring rules that clear it.
function boxPainter(el: Element) {
    const visible = (h?: Hit) => (h && !(/^(none|0|transparent|0 none|unset|initial|inherit)$/).test(h.value.trim()) ? h.selector : undefined);
    return {
        border: visible(top(ALL, el, BOX_PROPS.border)),
        radius: visible(top(ALL, el, BOX_PROPS.radius)),
        background: visible(top(ALL, el, BOX_PROPS.background)),
    };
}
const NO_BOX = {border: undefined, radius: undefined, background: undefined};

describe('3b.4.12 the box sits on .AdvancedTextEditor__body only (cascade)', () => {
    test.each(COMPOSERS)('%s: body gets 1px --sp-border, --sp-radius-8, --sp-panel-bg from advanced_text_editor.scss', (_label, html) => {
        const el = mount(html(''), '#body');
        const b = top(ALL, el, ['border', 'border-color']);
        expect({value: b?.value, sheet: b?.sheet}).toEqual({value: 'solid 1px var(--sp-border)', sheet: 'advanced_text_editor.scss'});
        expect(winner(ALL, el, ['border-radius'])).toBe('var(--sp-radius-8)');
        expect(background(ALL, el)).toBe('var(--sp-panel-bg)');
    });

    test.each(COMPOSERS)('%s: .textarea-wrapper paints no border, radius or background (at rest and focused)', (_label, html) => {
        for (const state of ['', 'is-focus-within']) {
            expect({state, box: boxPainter(mount(html(state), '#w'))}).toEqual({state, box: NO_BOX});
        }
    });

    test.each(COMPOSERS)('%s: the cell and message containers paint no box either', (_label, html) => {
        for (const id of ['#cell', '#msg']) {
            expect({id, box: boxPainter(mount(html(''), id))}).toEqual({id, box: NO_BOX});
        }
    });

    test.each(COMPOSERS)('%s: the textarea draws no border or ring inside the box', (_label, html) => {
        const el = mount(html(''), '#ta');
        expect(winner(ALL, el, ['box-shadow'])).toBe('none');
        expect(borderColor(ALL, el) ?? 'none').toMatch(/^(none|transparent)$/);
    });

    test.each(COMPOSERS)('%s: the rich text editor (ProseMirror) draws no border or ring and stays transparent', (_label, html) => {
        const el = mount(html('', wysiwyg), '#pm');
        expect(winner(ALL, el, ['box-shadow'])).toBe('none');
        expect(winner(ALL, el, ['border'])).toBe('none');
        expect(background(ALL, el)).toBe('transparent');
    });

    test.each(COMPOSERS)('%s: text 14px in --sp-text-caption (textarea and ProseMirror)', (_label, html) => {
        const ta = mount(html(''), '#ta');
        expect(winner(ALL, ta, ['color'])).toBe('var(--sp-text-caption)');
        expect(winner(ALL, ta, ['font-size'])).toBe('var(--sp-font-size-14)');
        const pm = mount(html('', wysiwyg), '#pm');
        expect(winner(ALL, pm, ['color'])).toBe('var(--sp-text-caption)');
        expect(winner(ALL, pm, ['font-size'])).toBe('var(--sp-font-size-14)');
    });
});

// ---- 2b. effective horizontal inset stays 16px ------------------------------------------------

describe('3b.4.12 effective horizontal text inset inside the box is 16px (cascade)', () => {
    const chain = (inner: string[]) => ['#body', '#cell', '#msg', ...inner];

    test.each(COMPOSERS)('%s: body, cell and message add no horizontal padding', (_label, html) => {
        for (const id of chain([])) {
            const el = mount(html(''), id);
            expect({id, left: px(padding(ALL, el, 'left')), right: px(padding(ALL, el, 'right'))}).toEqual({id, left: 0, right: 0});
        }
    });

    test.each(COMPOSERS)('%s textarea: left inset (body..textarea padding sum) is 16px', (_label, html) => {
        const sum = chain(['#w', '#ta']).reduce((acc, id) => acc + px(padding(ALL, mount(html(''), id), 'left')), 0);
        expect(sum).toBe(16);
    });

    test.each(COMPOSERS.slice(0, 2))('%s textarea: right padding starts at 16px plus the scrollbar/preview gutters', (_label, html) => {
        expect(padding(ALL, mount(html(''), '#ta'), 'right')).toBe('calc(16px + var(--right-padding-for-scrollbar) + var(--right-padding-for-preview-button))');
    });

    test('the gutters default to 0px on .AdvancedTextEditor, so the right inset is 16px at rest', () => {
        const r = resolved(ateCss, '.AdvancedTextEditor');
        expect(r['--right-padding-for-scrollbar']).toBe('0px');
        expect(r['--right-padding-for-preview-button']).toBe('0px');
    });

    test.each(COMPOSERS)('%s ProseMirror: 16px left and right', (_label, html) => {
        const left = chain(['#pm']).reduce((acc, id) => acc + px(padding(ALL, mount(html('', wysiwyg), id), 'left')), 0);
        const right = chain(['#pm']).reduce((acc, id) => acc + px(padding(ALL, mount(html('', wysiwyg), id), 'right')), 0);
        expect({left, right}).toEqual({left: 16, right: 16});
    });

    test('the body border is 1px, so the text sits 17px from the outer edge of the box', () => {
        expect(tokens(resolved(ateCss, BODY).border)).toContain('1px');
    });
});

// ---- 3. focus states -------------------------------------------------------------------------------

describe('3b.4.12 box border states (cascade)', () => {
    const STATES: Array<[string, string]> = [
        ['', 'var(--sp-border)'],
        ['is-hover', 'rgba(var(--sp-text-base-rgb), 0.16)'],
        ['is-focus-within', 'var(--sp-focus)'],
        ['is-focus-visible', 'var(--sp-focus)'],
        ['is-focus-within is-hover', 'var(--sp-focus)'],
        ['is-focus-visible is-hover', 'var(--sp-focus)'],
    ];

    for (const [label, html] of COMPOSERS) {
        test.each(STATES)(`${label}: body [%s] border %s`, (state, expected) => {
            expect(borderColor(ALL, mount(html(state), '#body'))).toBe(expected);
        });
    }

    test.each(COMPOSERS)('%s: focus wins over hover by rank, not only by order (focus:hover selectors exist)', (_label, html) => {
        for (const state of ['is-focus-within is-hover', 'is-focus-visible is-hover']) {
            const hits = cascade(ALL, mount(html(state), '#body'), ['border', 'border-color']);
            const win = hits[hits.length - 1];
            const hover = hits.find((h) => h.value === 'rgba(var(--sp-text-base-rgb), 0.16)');
            expect(hover).toBeDefined();
            expect(cmpSpec(win.spec, hover!.spec)).toBeGreaterThan(0);
        }
    });

    test.each(COMPOSERS)('%s: focused body has no outline', (_label, html) => {
        for (const state of ['is-focus-within', 'is-focus-visible']) {
            expect(winner(ALL, mount(html(state), '#body'), ['outline'])).toBe('none');
        }
    });
});

// ---- 4. formatting bar: compass IconButton -------------------------------------------------------

// FormattingIcon renders a compass IconButton size='small' (formatting_icon.tsx:101-112) with className 'control'
// (formatting_bar.tsx:299). compass adds icon-button--toggled when toggled={isActive === true}. The "More formatting
// options" button is a compass IconButton size='small' with id 'HiddenControlsButton' + location and
// active={showHiddenControls}, which adds icon-button--active (formatting_bar.tsx:346-358).
const compass = (keys: string[]) => keys.map((k) => {
    const c = compassClassMap[k];
    if (!c) {
        throw new Error(`compass class ${k} not in the module map`);
    }
    return c;
}).join(' ');

const fmtHtml = (extra = '', compassExtra: string[] = [], id = 'FormattingControl_bold') =>
    '<div class="app__body"><div class="AdvancedTextEditor formatting-bar"><div class="AdvancedTextEditor__body"><div class="AdvancedTextEditor__cell">' +
    `<div data-testid="formattingBarContainer"><button id="${id}" type="button" class="${compass(['icon-button', 'icon-button--size-small', ...compassExtra])}${id.startsWith('FormattingControl_') ? ' control' : ''}${extra ? ` ${extra}` : ''}"></button></div>` +
    '</div></div></div></div>';

const fmtButton = (extra = '', compassExtra: string[] = [], id?: string) => mount(fmtHtml(extra, compassExtra, id), 'button');

const HIDDEN_ID = 'HiddenControlsButtonCENTER';
const hidButton = (extra = '', compassExtra: string[] = []) => fmtButton(extra, compassExtra, HIDDEN_ID);

// Our rules carry both selectors in one comma list; a hit's rule selector names the whole list.
const sel = (h?: Hit) => h?.selector.replace(/,\s+/g, ', ');
const BASE_RULE = `${FMT}, ${HID}`;
const COLOR_RULE = `${FMT_COLOR}, ${HID_COLOR}`;
const HOVER_RULE = `${FMT_HOVER}, ${HID_HOVER}`;
const ACTIVE_RULE = `${FMT_ACTIVE}, ${HID_ACTIVE}`;

const KINDS: Array<[string, (extra?: string, compassExtra?: string[]) => HTMLElement]> = [
    ['FormattingControl_bold', (e, c) => fmtButton(e, c)],
    [HIDDEN_ID, (e, c) => hidButton(e, c)],
];

describe('3b.4.12 formatting buttons outrank compass IconButton (cascade)', () => {
    test('formatting_icon.tsx renders id FormattingControl_<mode> and formatting_bar.tsx passes no id of its own', () => {
        const icon = fs.readFileSync(FORMATTING_ICON_FILE, 'utf8');
        expect(icon).toMatch(/id=\{props\.id \|\| `FormattingControl_\$\{mode\}`\}/);
        expect(icon).toMatch(/<IconButton[\s\S]*size='small'/);
        const bar = fs.readFileSync(FORMATTING_BAR_FILE, 'utf8');
        const call = (/<FormattingIcon[\s\S]*?\/>/).exec(bar)?.[0] ?? '';
        expect(call).not.toBe('');
        expect(call).not.toMatch(/\bid=/);
    });

    test('formatting_bar.tsx renders the more-options IconButton with id HiddenControlsButton + location, size small, active prop', () => {
        const bar = fs.readFileSync(FORMATTING_BAR_FILE, 'utf8');
        const call = (/<IconButton[\s\S]*?id=\{'HiddenControlsButton' \+ location\}[\s\S]*?\/>\s*<\/WithTooltip>/).exec(bar)?.[0] ?? '';
        expect(call).not.toBe('');
        expect(call).toMatch(/size='small'/);
        expect(call).toMatch(/active=\{showHiddenControls\}/);
    });

    test.each(['bold', 'italic', 'strike', 'heading', 'link', 'code', 'quote', 'ul', 'ol'])('FormattingControl_%s matches the AC selector', (mode) => {
        expect(fmtButton('', [], `FormattingControl_${mode}`).matches(FMT.replace(/:not\(#_\)$/, ''))).toBe(true);
    });

    test.each(['CENTER', 'RHS_COMMENT', ''])('HiddenControlsButton%s matches the more-options selector', (loc) => {
        expect(fmtButton('', [], `HiddenControlsButton${loc}`).matches(HID.replace(/:not\(#_\)$/, ''))).toBe(true);
    });

    test('an id that only contains FormattingControl_ / HiddenControlsButton (not a prefix) is not matched', () => {
        expect(fmtButton('', [], 'xFormattingControl_bold').matches('[id^=FormattingControl_]')).toBe(false);
        expect(fmtButton('', [], 'xHiddenControlsButton').matches('[id^=HiddenControlsButton]')).toBe(false);
    });

    test.each(['FormattingControl_bold', HIDDEN_ID])('%s outside .AdvancedTextEditor is not restyled', (id) => {
        document.body.innerHTML = `<div><button id="${id}" class="${compass(['icon-button', 'icon-button--size-small'])}"></button></div>`;
        const el = document.getElementById(id)!;
        expect(cascade(ALL, el, ['width', 'color', 'background']).filter((h) => h.sheet === 'advanced_text_editor.scss')).toEqual([]);
    });

    test.each(KINDS)('non-vacuous (%s): the compass size, radius and colour rules match the rendered button', (_id, button) => {
        const el = button();
        for (const prop of ['width', 'height', 'border-radius', 'color']) {
            expect({prop, compass: cascade(ALL, el, [prop]).some((h) => h.sheet === 'compass IconButton.css')}).toEqual({prop, compass: true});
        }
    });

    for (const [order, rules] of ORDERS) {
        for (const [id, button] of KINDS) {
            test.each([
                ['width', 'var(--sp-control-height-32)', BASE_RULE],
                ['height', 'var(--sp-control-height-32)', BASE_RULE],
                ['border-radius', 'var(--sp-radius-4)', BASE_RULE],
                ['color', 'var(--sp-text-secondary)', COLOR_RULE],
                ['transition', 'background-color var(--sp-duration) var(--sp-ease)', BASE_RULE],
            ])(`${order}, ${id}: %s is %s from our rule`, (prop, value, from) => {
                const h = top(rules, button(), [prop]);
                expect({value: h?.value, from: sel(h)}).toEqual({value, from});
            });

            test(`${order}, ${id}: hover gives --sp-ghost-hover and keeps --sp-text-secondary`, () => {
                const el = button('is-hover');
                const bg = top(rules, el, ['background', 'background-color']);
                expect({value: bg?.value, from: sel(bg)}).toEqual({value: 'var(--sp-ghost-hover)', from: HOVER_RULE});
                expect(winner(rules, el, ['color'])).toBe('var(--sp-text-secondary)');
            });

            test(`${order}, ${id}: pressed gives --sp-ghost-pressed`, () => {
                const bg = top(rules, button('is-active'), ['background', 'background-color']);
                expect({value: bg?.value, from: sel(bg)}).toEqual({value: 'var(--sp-ghost-pressed)', from: ACTIVE_RULE});
            });

            test(`${order}, ${id}: pressed while hovered stays --sp-ghost-pressed`, () => {
                expect(background(rules, button('is-hover is-active'))).toBe('var(--sp-ghost-pressed)');
            });

            test(`${order}, ${id}: disabled button gets no ghost hover or pressed fill`, () => {
                for (const state of ['is-hover', 'is-active']) {
                    const el = button(state) as HTMLButtonElement;
                    el.disabled = true;
                    expect({state, bg: background(rules, el)}).not.toEqual({state, bg: expect.stringMatching(/--sp-ghost-/)});
                }
            });

            test.each([
                ['size', '', ['width', 'height']],
                ['radius', '', ['border-radius']],
                ['colour', '', ['color']],
                ['hover background', 'is-hover', ['background', 'background-color']],
                ['pressed background', 'is-active', ['background', 'background-color']],
            ])(`${order}, ${id}: %s: our rule strictly outranks every matching compass selector`, (_label, state, props) => {
                const hits = cascade(rules, button(state as string), props as string[]);
                const win = hits[hits.length - 1];
                const compassHits = hits.filter((h) => h.sheet === 'compass IconButton.css');
                expect(compassHits.length).toBeGreaterThan(0);
                expect({sheet: win.sheet, idWeight: win.spec[0]}).toEqual({sheet: 'advanced_text_editor.scss', idWeight: 1});
                expect(compassHits.filter((c) => cmpSpec(win.spec, c.spec) <= 0).map((c) => c.selector)).toEqual([]);
            });

            test(`${order}, ${id}: toggled and active keep our size and radius (only colour and fills are guarded)`, () => {
                for (const flag of ['icon-button--toggled', 'icon-button--active']) {
                    const el = button('', [flag]);
                    expect({flag, w: winner(rules, el, ['width']), r: winner(rules, el, ['border-radius'])}).
                        toEqual({flag, w: 'var(--sp-control-height-32)', r: 'var(--sp-radius-4)'});
                }
            });
        }

        // F1: an active mode (bold on in the rich text editor) renders compass icon-button--toggled, a filled
        // --button-bg chip with --button-color text. Our id-weighted rule must not repaint it.
        test(`${order}: toggled formatting button keeps compass's chip at rest (--button-bg / --button-color)`, () => {
            const el = fmtButton('', ['icon-button--toggled']);
            expect({bg: background(rules, el), color: winner(rules, el, ['color'])}).toEqual({bg: 'var(--button-bg)', color: 'var(--button-color)'});
        });

        test(`${order}: toggled formatting button keeps compass's chip on hover (no ghost hover)`, () => {
            const el = fmtButton('is-hover', ['icon-button--toggled']);
            const bg = top(rules, el, ['background', 'background-color']);
            expect({bg: bg?.value, sheet: bg?.sheet, color: winner(rules, el, ['color'])}).
                toEqual({bg: 'color-mix(in srgb,black 8%,var(--button-bg))', sheet: 'compass IconButton.css', color: 'var(--button-color)'});
        });

        test(`${order}: toggled formatting button keeps compass's pressed chip (no ghost pressed)`, () => {
            const el = fmtButton('is-active', ['icon-button--toggled']);
            expect(background(rules, el)).toBe('color-mix(in srgb,black 16%,var(--button-bg))');
            expect(winner(rules, el, ['color'])).toBe('var(--button-color)');
        });

        test(`${order}: a toggled bold does not leak onto an untoggled italic beside it`, () => {
            document.body.innerHTML = fmtHtml('', ['icon-button--toggled']).replace('</button>', `</button><button id="FormattingControl_italic" type="button" class="${compass(['icon-button', 'icon-button--size-small'])} control is-hover"></button>`);
            const italic = document.getElementById('FormattingControl_italic')!;
            expect(winner(rules, italic, ['color'])).toBe('var(--sp-text-secondary)');
            expect(background(rules, italic)).toBe('var(--sp-ghost-hover)');
        });

        // F2: the open more-options button is compass icon-button--active (primary tint, link colour).
        test(`${order}: ${HIDDEN_ID} active (menu open) keeps compass's active styling at rest`, () => {
            const el = hidButton('', ['icon-button--active']);
            const bg = top(rules, el, ['background', 'background-color']);
            expect({bg: bg?.value, sheet: bg?.sheet, color: winner(rules, el, ['color'])}).
                toEqual({bg: 'rgba(var(--button-bg-rgb),.08)', sheet: 'compass IconButton.css', color: 'var(--link-color)'});
        });

        test(`${order}: ${HIDDEN_ID} active keeps compass's active hover and pressed tints`, () => {
            expect(background(rules, hidButton('is-hover', ['icon-button--active']))).toBe('rgba(var(--button-bg-rgb),.12)');
            expect(background(rules, hidButton('is-active', ['icon-button--active']))).toBe('rgba(var(--button-bg-rgb),.16)');
            expect(winner(rules, hidButton('is-hover', ['icon-button--active']), ['color'])).toBe('var(--link-color)');
        });
    }
});

// ---- 4b. composer action buttons ------------------------------------------------------------------

describe('3b.4.12 .AdvancedTextEditor__action-button (cascade)', () => {
    const html = (state = '') => `<div class="app__body"><div class="AdvancedTextEditor"><div class="AdvancedTextEditor__body"><button id="a" type="button" class="AdvancedTextEditor__action-button${state ? ` ${state}` : ''}"></button></div></div></div>`;

    test('rest: 32 x 32, radius 4, --sp-text-secondary, transparent', () => {
        const el = mount(html(), '#a');
        expect(winner(ALL, el, ['width'])).toBe('var(--sp-control-height-32)');
        expect(winner(ALL, el, ['height'])).toBe('var(--sp-control-height-32)');
        expect(winner(ALL, el, ['border-radius'])).toBe('var(--sp-radius-4)');
        expect(winner(ALL, el, ['color'])).toBe('var(--sp-text-secondary)');
        expect(background(ALL, el)).toBe('transparent');
    });

    test('hover: --sp-ghost-hover; pressed: --sp-ghost-pressed', () => {
        expect(background(ALL, mount(html('is-hover'), '#a'))).toBe('var(--sp-ghost-hover)');
        expect(background(ALL, mount(html('is-active'), '#a'))).toBe('var(--sp-ghost-pressed)');
    });

    test('hover and pressed together: pressed wins (declared later at equal specificity)', () => {
        expect(background(ALL, mount(html('is-hover is-active'), '#a'))).toBe('var(--sp-ghost-pressed)');
    });
});

// ---- 5. send button --------------------------------------------------------------------------------

// send_button.tsx:64-104 and send_post_options/index.tsx:78-83 (menu button id/class through menu.tsx:499-515).
type SendOpts = {disabled?: boolean; optionsDisabled?: boolean; state?: string; optionsState?: string; agent?: boolean};
const sendHtml = ({disabled = false, optionsDisabled = disabled, state = '', optionsState = '', agent = false}: SendOpts = {}) =>
    '<div class="app__body"><div class="AdvancedTextEditor"><div class="AdvancedTextEditor__body"><div class="AdvancedTextEditor__cell">' +
    `<div id="split" class="splitSendButton${agent ? '' : ' scheduledPost'}${disabled ? ' disabled' : ''}${agent ? ' splitSendButton--agent' : ''}">` +
    `<button id="send" class="SendMessageButton${disabled ? ' disabled' : ''}${state ? ` ${state}` : ''}"${disabled ? ' disabled' : ''}><svg id="sendIcon"></svg></button>` +
    `<button id="button_send_post_options" class="button_send_post_options${optionsDisabled ? ' disabled' : ''}${optionsState ? ` ${optionsState}` : ''}"${optionsDisabled ? ' disabled' : ''}><svg id="optIcon"></svg></button>` +
    '</div></div></div></div></div>';

describe('3b.4.12 send button states (cascade)', () => {
    test('enabled: --sp-primary fill, --sp-primary-text, 32 high, radius 4', () => {
        const el = mount(sendHtml(), '#split');
        expect(background(ALL, el)).toBe('var(--sp-primary)');
        expect(winner(ALL, el, ['color'])).toBe('var(--sp-primary-text)');
        expect(winner(ALL, el, ['height'])).toBe('var(--sp-control-height-32)');
        expect(winner(ALL, el, ['border-radius'])).toBe('var(--sp-radius-4)');
    });

    test('enabled: both segments are see-through so the primary fill shows', () => {
        for (const id of ['#send', '#button_send_post_options']) {
            expect({id, bg: background(ALL, mount(sendHtml(), id))}).toEqual({id, bg: 'none'});
        }
    });

    test('enabled: no rule repaints the segment or icon colour (they inherit --sp-primary-text)', () => {
        for (const id of ['#send', '#sendIcon', '#button_send_post_options', '#optIcon']) {
            const c = winner(ALL, mount(sendHtml(), id), ['color']);
            expect({id, c: c ?? 'inherit'}).toEqual({id, c: expect.stringMatching(/^(inherit|currentColor)$/)});
        }
    });

    test('hover: send segment and options chevron get --sp-button-hover', () => {
        expect(background(ALL, mount(sendHtml({state: 'is-hover'}), '#send'))).toBe('var(--sp-button-hover)');
        expect(background(ALL, mount(sendHtml({optionsState: 'is-hover'}), '#button_send_post_options'))).toBe('var(--sp-button-hover)');
    });

    test('disabled: --sp-selected fill, icons --sp-text-disabled', () => {
        expect(background(ALL, mount(sendHtml({disabled: true}), '#split'))).toBe('var(--sp-selected)');
        for (const id of ['#sendIcon', '#optIcon']) {
            expect({id, c: winner(ALL, mount(sendHtml({disabled: true}), id), ['color'])}).toEqual({id, c: 'var(--sp-text-disabled)'});
        }
    });

    test('disabled + hover: no --sp-button-hover on either segment', () => {
        const html = sendHtml({disabled: true, state: 'is-hover', optionsState: 'is-hover'});
        for (const id of ['#send', '#button_send_post_options']) {
            expect({id, bg: background(ALL, mount(html, id))}).toEqual({id, bg: 'none'});
        }
    });

    test('options blocked alone (scheduling blocked, send enabled): chevron gets no hover fill, split stays primary', () => {
        const html = sendHtml({optionsDisabled: true, optionsState: 'is-hover'});
        expect(background(ALL, mount(html, '#button_send_post_options'))).toBe('none');
        expect(background(ALL, mount(html, '#split'))).toBe('var(--sp-primary)');
    });

    test('divider: the disabled override outranks the base ::before rule', () => {
        expect(cmpSpec(specificity(DIVIDER_DISABLED), specificity(DIVIDER))).toBeGreaterThan(0);
        expect(resolved(sendCss, DIVIDER_DISABLED)).toEqual({background: 'rgba(var(--sp-text-base-rgb), 0.16)'});
    });

    test('divider at rest keeps its geometry and the out-of-scope color-mix(currentColor 20%) tint', () => {
        const r = resolved(sendCss, DIVIDER);
        expect(r).toMatchObject({top: '8px', bottom: '8px', width: '1px'});
        expect(r.background).toBe('color-mix(in srgb, currentColor 20%, transparent)');
    });

    test('agent send: 32 x 32, and disabled drops the --sp-selected fill', () => {
        expect(winner(ALL, mount(sendHtml({agent: true}), '#split'), ['width'])).toBe('var(--sp-control-height-32)');
        expect(background(ALL, mount(sendHtml({agent: true, disabled: true}), '#split'))).toBe('none');
    });
});

// ---- 6. token rule on added declarations -------------------------------------------------------

const ADDED: Array<[string, string, Decl]> = [
    ['ate', '.AdvancedTextEditor .custom-textarea', {prop: 'color', value: 'var(--sp-text-caption)'}],
    ['ate', '.AdvancedTextEditor .custom-textarea', {prop: 'font-size', value: 'var(--sp-font-size-14)'}],
    ['ate', '.AdvancedTextEditor .custom-textarea::placeholder', {prop: 'color', value: 'var(--sp-text-placeholder)'}],
    ['ate', BODY, {prop: 'border', value: 'solid 1px var(--sp-border)'}],
    ['ate', BODY, {prop: 'border-radius', value: 'var(--sp-radius-8)'}],
    ['ate', BODY, {prop: 'background-color', value: 'var(--sp-panel-bg)'}],
    ['ate', BODY, {prop: 'transition', value: 'border-color var(--sp-duration) var(--sp-ease), box-shadow var(--sp-duration) var(--sp-ease)'}],
    ['ate', `${BODY}:hover`, {prop: 'border-color', value: 'rgba(var(--sp-text-base-rgb), 0.16)'}],
    ['ate', `${BODY}:focus-within`, {prop: 'border-color', value: 'var(--sp-focus)'}],
    ['ate', ACTION, {prop: 'width', value: 'var(--sp-control-height-32)'}],
    ['ate', ACTION, {prop: 'height', value: 'var(--sp-control-height-32)'}],
    ['ate', ACTION, {prop: 'border-radius', value: 'var(--sp-radius-4)'}],
    ['ate', ACTION, {prop: 'color', value: 'var(--sp-text-secondary)'}],
    ['ate', ACTION, {prop: 'transition', value: 'background-color var(--sp-duration) var(--sp-ease)'}],
    ['ate', `${ACTION}:hover`, {prop: 'background', value: 'var(--sp-ghost-hover)'}],
    ['ate', `${ACTION}:hover`, {prop: 'color', value: 'var(--sp-text-secondary)'}],
    ['ate', `${ACTION}:active`, {prop: 'background', value: 'var(--sp-ghost-pressed)'}],
    ['ate', FMT, {prop: 'width', value: 'var(--sp-control-height-32)'}],
    ['ate', FMT, {prop: 'height', value: 'var(--sp-control-height-32)'}],
    ['ate', FMT, {prop: 'border-radius', value: 'var(--sp-radius-4)'}],
    ['ate', FMT, {prop: 'transition', value: 'background-color var(--sp-duration) var(--sp-ease)'}],
    ['ate', FMT_COLOR, {prop: 'color', value: 'var(--sp-text-secondary)'}],
    ['ate', FMT_HOVER, {prop: 'background', value: 'var(--sp-ghost-hover)'}],
    ['ate', FMT_ACTIVE, {prop: 'background', value: 'var(--sp-ghost-pressed)'}],
    ['ate', HID, {prop: 'width', value: 'var(--sp-control-height-32)'}],
    ['ate', HID, {prop: 'height', value: 'var(--sp-control-height-32)'}],
    ['ate', HID, {prop: 'border-radius', value: 'var(--sp-radius-4)'}],
    ['ate', HID, {prop: 'transition', value: 'background-color var(--sp-duration) var(--sp-ease)'}],
    ['ate', HID_COLOR, {prop: 'color', value: 'var(--sp-text-secondary)'}],
    ['ate', HID_HOVER, {prop: 'background', value: 'var(--sp-ghost-hover)'}],
    ['ate', HID_ACTIVE, {prop: 'background', value: 'var(--sp-ghost-pressed)'}],
    ['help', '.HelpButton__link', {prop: 'color', value: 'var(--sp-text-secondary)'}],
    ['help', '.HelpButton__link', {prop: 'font-size', value: 'var(--sp-font-size-12)'}],
    ['help', '.HelpButton__link:hover', {prop: 'color', value: 'var(--sp-primary)'}],
    ['help', '.HelpButton__link:focus-visible', {prop: 'outline', value: '2px solid var(--sp-focus)'}],
    ['send', '.splitSendButton', {prop: 'height', value: 'var(--sp-control-height-32)'}],
    ['send', '.splitSendButton', {prop: 'border-radius', value: 'var(--sp-radius-4)'}],
    ['send', '.splitSendButton', {prop: 'background', value: 'var(--sp-primary)'}],
    ['send', '.splitSendButton', {prop: 'color', value: 'var(--sp-primary-text)'}],
    ['send', '.splitSendButton.disabled', {prop: 'background', value: 'var(--sp-selected)'}],
    ['send', '.splitSendButton.disabled svg', {prop: 'color', value: 'var(--sp-text-disabled)'}],
    ['send', DIVIDER_DISABLED, {prop: 'background', value: 'rgba(var(--sp-text-base-rgb), 0.16)'}],
    ['send', '.splitSendButton .SendMessageButton', {prop: 'border-radius', value: 'var(--sp-radius-4) 0 0 var(--sp-radius-4)'}],
    ['send', '.splitSendButton .SendMessageButton', {prop: 'transition', value: 'background-color var(--sp-duration) var(--sp-ease)'}],
    ['send', '.splitSendButton .SendMessageButton:not(.singleAction)', {prop: 'width', value: 'var(--sp-control-height-32)'}],
    ['send', '.splitSendButton .SendMessageButton:not(.singleAction)', {prop: 'flex', value: '0 0 var(--sp-control-height-32)'}],
    ['send', '.splitSendButton .SendMessageButton.singleAction', {prop: 'border-radius', value: 'var(--sp-radius-4)'}],
    ['send', SEND_HOVER, {prop: 'background', value: 'var(--sp-button-hover)'}],
    ['send', '.splitSendButton .button_send_post_options', {prop: 'border-radius', value: '0 var(--sp-radius-4) var(--sp-radius-4) 0'}],
    ['send', OPTIONS_HOVER, {prop: 'background', value: 'var(--sp-button-hover)'}],
    ['send', '.splitSendButton--agent', {prop: 'width', value: 'var(--sp-control-height-32)'}],
    ['send', '.splitSendButton--agent', {prop: 'height', value: 'var(--sp-control-height-32)'}],
    ['send', '.splitSendButton--agent', {prop: 'border-radius', value: 'var(--sp-radius-4)'}],
    ['send', '.splitSendButton--agent .SendMessageButton', {prop: 'border-radius', value: 'var(--sp-radius-4)'}],
    ['send', '.splitSendButton--agent .SendMessageButton.singleAction', {prop: 'border-radius', value: 'var(--sp-radius-4)'}],
    ['wysiwyg', '.WysiwygEditor .ProseMirror', {prop: 'color', value: 'var(--sp-text-caption)'}],
    ['wysiwyg', '.WysiwygEditor .ProseMirror', {prop: 'font-size', value: 'var(--sp-font-size-14)'}],
    ['wysiwyg', '.WysiwygEditor .ProseMirror .is-editor-empty:first-child::before', {prop: 'color', value: 'var(--sp-text-placeholder)'}],
];

const CSS_BY_FILE: Record<string, string> = {ate: ateCss, help: helpCss, send: sendCss, wysiwyg: wysiwygCss};

describe('3b.4.12 token rule (ADR-053) on the declarations the diff adds', () => {
    test.each(ADDED)('%s %s { %p } is in the compiled output', (file, sel, decl) => {
        expect(declsFor(CSS_BY_FILE[file], sel, true)).toContainEqual(decl);
    });

    test('no added declaration breaks the token rule', () => {
        expect(tokenViolations(ADDED.map(([, , d]) => d))).toEqual([]);
    });

    test('the token check is live: the replaced old values would have failed it', () => {
        const old: Decl[] = [
            {prop: 'color', value: 'rgba(var(--center-channel-color-rgb), 0.64)'},
            {prop: 'background', value: 'color-mix(in srgb, var(--button-bg) 90%, #000)'},
            {prop: 'border-radius', value: 'var(--radius-s)'},
        ];
        expect(old.filter((d) => tokenViolations([d]).length === 0)).toEqual([]);
    });

    test('send_button.scss and help_button.scss compile with no banned var at all', () => {
        const all: Decl[] = [];
        for (const css of [sendCss, helpCss]) {
            postcss.parse(css).walkDecls((d) => {
                all.push({prop: d.prop, value: d.value});
            });
        }
        expect(tokenViolations(all)).toEqual([]);
    });

    test('the AC selectors carry no token violation except the untouched literal box shadows', () => {
        const touched: Decl[] = [
            BODY, `${BODY}:hover`, ...BODY_FOCUS, ACTION, `${ACTION}:hover`, `${ACTION}:active`, FMT, FMT_COLOR, FMT_HOVER, FMT_ACTIVE,
            HID, HID_COLOR, HID_HOVER, HID_ACTIVE,
            '.AdvancedTextEditor .custom-textarea', '.AdvancedTextEditor .custom-textarea::placeholder',
        ].flatMap((s) => declsFor(ateCss, s)).filter((d) => d.prop !== 'box-shadow');
        expect(tokenViolations(touched)).toEqual([]);
    });
});
