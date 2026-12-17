// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Container, Rule} from 'postcss';
import React from 'react';

import {Preferences} from 'mattermost-redux/constants';

import {fireEvent, renderWithContext} from 'tests/react_testing_utils';

import Input from './input';

import {compileScss, declsFor} from '../../../../sass/restyle/sp_scss_test_utils';

// 3b.8.7 edge cases: the Input widget's error text is --sp-danger-text (ADR-053) and its focused label is --sp-link
// (ADR-067); borders, the error ring and the focus border keep --error-text / --sp-focus, and the 3b.7.30 notch is
// untouched. Like bare_routes_dark_edge.test.ts this resolves the APPLIED value on a real DOM: Bootstrap 3, the whole
// app stylesheet, input.scss and the sheets that restyle this widget, ranked by !important, specificity and source
// order. jsdom cannot hold :focus-within or :hover, so those become the classes .is-focus-within / .is-hover (same
// specificity), as in inputs_forms.test.ts.

const channelsRoot = path.resolve(__dirname, '../../../../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const compDir = path.join(srcDir, 'components');
const INPUT_FILE = path.join(compDir, 'widgets', 'inputs', 'input', 'input.scss');

const DANGER = 'var(--sp-danger-text)';
const LINK = 'var(--sp-link)';
const ERROR = 'var(--error-text)';
const FOCUS = 'var(--sp-focus)';
const BORDER = 'var(--sp-border)';
const SECONDARY = 'var(--sp-text-secondary)';
const PANEL = 'var(--sp-panel-bg)';

// Sheets that restyle this widget, loaded after input.scss as webpack does (each component imports Input first).
const CONSUMERS = {
    login: path.join(compDir, 'login', 'login.scss'),
    adminModal: path.join(compDir, 'admin_console', 'admin_modal_with_input.scss'),
    customPolicy: path.join(compDir, 'admin_console', 'data_retention_settings', 'custom_policy_form', 'custom_policy_form.scss'),
    globalPolicy: path.join(compDir, 'admin_console', 'data_retention_settings', 'global_policy_form', 'global_policy_form.scss'),
    graphValues: path.join(compDir, 'admin_console', 'global_attributes', 'attribute_details', 'graph', 'graph_values.scss'),
    useRewrite: path.join(compDir, 'advanced_text_editor', 'use_rewrite.scss'),
    categorySelector: path.join(compDir, 'category_selector', 'category_selector.scss'),
    dropdownInput: path.join(compDir, 'dropdown_input.scss'),
    asyncTeamSelect: path.join(compDir, 'admin_console', 'system_users', 'system_users_filters_popover', 'system_users_filter_team', 'async_team_select.scss'),
    memberProfile: path.join(compDir, 'invitation_modal', 'member_profile_inputs.scss'),
    createUserGroups: path.join(compDir, 'create_user_groups_modal', 'create_user_groups_modal.scss'),
    startTrial: path.join(compDir, 'start_trial_form_modal', 'start_trial_form_modal.scss'),
    updateUserGroup: path.join(compDir, 'update_user_group_modal', 'update_user_group_modal.scss'),
};

// ---- bundle ----------------------------------------------------------------------------------------------

function nodeModule(...parts: string[]): string {
    const found = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', ...parts)).find((p) => fs.existsSync(p));
    if (!found) {
        throw new Error(`${parts.join('/')} not found in node_modules`);
    }
    return found;
}

const pseudoToClass = (css: string) => css.
    replace(/:focus-within(?![\w-])/g, '.is-focus-within').
    replace(/:hover(?![\w-])/g, '.is-hover');

const inputCss = compileScss(INPUT_FILE);

function compileBundle(): string {
    const sass = require(nodeModule('sass', 'sass.node.js'));
    const stylesPath = path.join(sassDir, 'styles.scss');
    const app = sass.compileString(fs.readFileSync(stylesPath, 'utf8').replace(/@import '~[^']+';/g, ''), {
        loadPaths: [sassDir, srcDir],
        url: new URL(`file:///${stylesPath.replace(/\\/g, '/')}`),
        quietDeps: true,
        logger: sass.Logger.silent,
    }).css;
    return pseudoToClass([
        fs.readFileSync(nodeModule('bootstrap', 'dist', 'css', 'bootstrap.css'), 'utf8'),
        app,
        inputCss,
        ...Object.values(CONSUMERS).map((f) => compileScss(f)),
    ].join('\n'));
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

type Entry = {selectors: Array<{text: string; spec: Spec}>; media: string[]; decls: Array<{prop: string; value: string; important: boolean; order: number}>};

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
            out.push({selectors: rule.selectors.map((s) => s.replace(/\s+/g, ' ').trim()).map((text) => ({text, spec: specificity(text)})), media, decls});
        }
    });
    return out;
}

const COLOR_TOKEN = /^(var\(|rgba?\(|hsla?\(|#)/;
const COLOR_WORDS = ['transparent', 'inherit', 'white', 'black', 'currentcolor', 'none', 'unset'];

function longhands(prop: string, value: string): Array<[string, string]> {
    if (prop === 'background') {
        const color = splitTop(value, ' ').find((t) => COLOR_TOKEN.test(t) || COLOR_WORDS.includes(t.toLowerCase()));
        return [['background-color', color === 'none' || !color ? 'transparent' : color]];
    }
    if (prop === 'border') {
        const parts = splitTop(value, ' ');
        const color = parts.find((t) => COLOR_TOKEN.test(t) || COLOR_WORDS.includes(t.toLowerCase()));
        const out: Array<[string, string]> = [['border-color', color ?? 'currentcolor']];
        if (parts.some((t) => (/^(none|0)$/).test(t))) {
            out.push(['border-style', 'none']);
        }
        return out;
    }
    if (prop === 'padding' || prop === 'margin') {
        const [top, right = top, , left = right] = splitTop(value, ' ');
        return [[prop, value], [`${prop}-left`, left], [`${prop}-right`, right]];
    }
    return [[prop, value]];
}

type Winner = {value: string; selector: string; spec: Spec};

const bundle = parseSheet(compileBundle());

function applied(el: Element, width = 1440): Record<string, Winner> {
    const won: Record<string, Winner & {order: number; important: boolean}> = {};
    for (const entry of bundle) {
        if (!entry.media.every((m) => mediaMatches(m, width))) {
            continue;
        }
        let best: {text: string; spec: Spec} | undefined;
        for (const sel of entry.selectors) {
            let ok = false;
            try {
                ok = el.matches(sel.text);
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

const win = (el: Element, prop: string) => applied(el)[prop]?.value;

function paintedBg(el: Element): Winner {
    for (let n: Element | null = el; n; n = n.parentElement) {
        const w = applied(n)['background-color'];
        if (w && !['transparent', 'none', 'inherit', 'unset'].includes(w.value.toLowerCase())) {
            return w;
        }
    }
    throw new Error('no painted background up to <html>');
}

function textColor(el: Element): Winner {
    for (let n: Element | null = el; n; n = n.parentElement) {
        const c = applied(n).color;
        if (c && !['inherit', 'unset', 'currentcolor'].includes(c.value.toLowerCase())) {
            return c;
        }
    }
    throw new Error('no color rule up to <html>');
}

// ---- colours ---------------------------------------------------------------------------------------------

type RGB = [number, number, number];
type Mode = 'light' | 'dark';
type ThemeColors = {centerChannelBg: string; centerChannelColor: string; linkColor: string; errorTextColor: string; buttonBg: string};

const tokensCss = compileScss(path.join(sassDir, 'base', '_sp_tokens.scss'));

function hexRgb(hex: string): RGB {
    let h = hex.replace('#', '');
    if (h.length === 3) {
        h = h.split('').map((c) => c + c).join('');
    }
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
}

function luminance(rgb: RGB): number {
    const [r, g, b] = rgb.map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
}

function contrast(a: RGB, b: RGB): number {
    const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
}

const over = (fg: RGB, alpha: number, back: RGB) => fg.map((c, i) => (alpha * c) + ((1 - alpha) * back[i])) as RGB;

function rootToken(token: string): string {
    const v = declsFor(tokensCss, ':root').find((d) => d.prop === token);
    if (!v) {
        throw new Error(`${token} missing from :root`);
    }
    return v.value;
}

function resolve(value: string, t: ThemeColors, mode: Mode): {rgb: RGB; alpha: number} {
    const v = value.trim().toLowerCase();
    if (v === PANEL || v === 'var(--center-channel-bg)') {
        return {rgb: hexRgb(t.centerChannelBg), alpha: 1};
    }
    if (v === LINK || v === 'var(--link-color)') {
        return {rgb: hexRgb(t.linkColor), alpha: 1};
    }
    if (v === ERROR) {
        return {rgb: hexRgb(t.errorTextColor), alpha: 1};
    }
    if (v === 'var(--button-bg)') {
        return {rgb: hexRgb(t.buttonBg), alpha: 1};
    }
    const modeToken = (/^var\((--sp-[a-z-]+)\)$/).exec(v);
    if (modeToken) {
        for (const s of [`html[data-sp-theme="${mode}"]`, `html[data-sp-theme=${mode}]`]) {
            const d = declsFor(tokensCss, s).find((x) => x.prop === modeToken[1]);
            if (d && (/^#[0-9a-f]{6}$/i).test(d.value)) {
                return {rgb: hexRgb(d.value), alpha: 1};
            }
        }
    }
    const token = (/^var\((--sp-text-[a-z]+)\)$/).exec(v);
    if (token) {
        const def = rootToken(token[1]);
        const a = (/^rgba\(var\(--sp-text-base-rgb\),\s*([\d.]+)\)$/).exec(def);
        if (a || (/^rgb\(var\(--sp-text-base-rgb\)\)$/).test(def)) {
            return {rgb: hexRgb(t.centerChannelColor), alpha: a ? Number(a[1]) : 1};
        }
        throw new Error(`${token[1]} is not a text-base colour: ${def}`);
    }
    if ((/^#[0-9a-f]{3}([0-9a-f]{3})?$/).test(v)) {
        return {rgb: hexRgb(v), alpha: 1};
    }
    throw new Error(`cannot resolve colour "${value}"`);
}

const THEMES = (['sticky_pigeon_light', 'sticky_pigeon_dark'] as const).map((k) => {
    const t = (Preferences.THEMES as unknown as Record<string, ThemeColors>)[k];
    if (!t) {
        throw new Error(`${k} missing from Preferences.THEMES`);
    }
    return [k, t] as [string, ThemeColors];
});
const modeOf = (t: ThemeColors): Mode => (luminance(hexRgb(t.centerChannelBg)) < 0.5 ? 'dark' : 'light');

function ratio(fgValue: string, bgValue: string, t: ThemeColors): number {
    const mode = modeOf(t);
    const back = resolve(bgValue, t, mode);
    if (back.alpha !== 1) {
        throw new Error(`background ${bgValue} is not opaque`);
    }
    const fg = resolve(fgValue, t, mode);
    return contrast(over(fg.rgb, fg.alpha, back.rgb), back.rgb);
}

// ---- mounting --------------------------------------------------------------------------------------------

type Context = {name: string; bodyClass: string; wrap: string[]; surface: string};

// Each context is the chain of wrapper class names, outermost first, around the widget.
const CONTEXTS: Context[] = [
    {name: 'modal', bodyClass: 'app__body', wrap: ['modal', 'modal-dialog', 'modal-content', 'modal-body'], surface: 'var(--sp-popup)'},
    {name: 'auth card', bodyClass: '', wrap: ['login-body', 'login-body-content', 'login-body-card', 'login-body-card-content'], surface: PANEL},
    {name: 'console panel', bodyClass: 'app__body', wrap: ['admin-console', 'AdminPanel'], surface: PANEL},
];

type State = 'rest' | 'focused' | 'value' | 'error' | 'error+focused' | 'error+value' | 'limit' | 'disabled';
const STATES: State[] = ['rest', 'focused', 'value', 'error', 'error+focused', 'error+value', 'limit', 'disabled'];

function propsFor(state: State): React.ComponentProps<typeof Input> {
    const err = {customMessage: {type: 'error' as const, value: 'Bad value'}};
    switch (state) {
    case 'value': return {value: 'abc'};
    case 'error': return {...err};
    case 'error+focused': return {...err};
    case 'error+value': return {...err, value: 'abc'};
    case 'limit': return {limit: 3, value: 'abcdef'};
    case 'disabled': return {disabled: true, value: 'abc'};
    default: return {};
    }
}

function wrapIn(classes: string[], child: React.ReactElement): React.ReactElement {
    return classes.reduceRight<React.ReactElement>((acc, cls) => React.createElement(cls === 'AdminPanel' ? 'section' : 'div', {className: cls}, acc), child);
}

function renderState(state: State, ctx: Context = CONTEXTS[0]) {
    document.body.className = ctx.bodyClass;
    const {container} = renderWithContext(wrapIn(ctx.wrap, React.createElement(Input, {name: 'n', label: 'Name', onChange: jest.fn(), ...propsFor(state)})));
    const q = (sel: string) => container.querySelector<HTMLElement>(sel);
    const input = q('.Input') as HTMLElement;
    if (state === 'focused' || state === 'error+focused') {
        fireEvent.focus(input);
    }
    if (state === 'limit') {
        fireEvent.focus(input);
        fireEvent.blur(input);
    }
    const fieldset = q('.Input_fieldset') as HTMLElement;
    if (state === 'focused' || state === 'error+focused') {
        fieldset.classList.add('is-focus-within');
    }
    return {container, fieldset, input, legend: q('.Input_legend') as HTMLElement, message: q('.Input___customMessage'), messageText: q('.Input___customMessage span')};
}

function mountHtml(bodyClass: string, html: string) {
    document.body.className = bodyClass;
    document.body.innerHTML = html;
    const el = (k: string) => {
        const found = document.querySelector<HTMLElement>(`[data-k="${k}"]`);
        if (!found) {
            throw new Error(`${k} not mounted`);
        }
        return found;
    };
    return el;
}

afterEach(() => {
    document.body.className = '';
});

const HAS_ERROR = new Set<State>(['error', 'error+focused', 'error+value', 'limit']);
const FOCUSED = new Set<State>(['focused', 'error+focused']);
const LEGEND_SHOWN = new Set<State>(['focused', 'value', 'error+focused', 'error+value', 'limit', 'disabled']);

function expectedLegend(state: State): string {
    if (HAS_ERROR.has(state)) {
        return DANGER;
    }
    return FOCUSED.has(state) ? LINK : SECONDARY;
}

function expectedBorder(state: State): string {
    if (HAS_ERROR.has(state)) {
        return ERROR;
    }
    return FOCUSED.has(state) ? FOCUS : BORDER;
}

// =========================================================================================================

describe('3b.8.7 AC: source lines keep their numbers and tokens', () => {
    const lines = fs.readFileSync(INPUT_FILE, 'utf8').split(/\r?\n/);

    test.each([2, 88, 171, 176, 179, 188])('L%i is `color: var(--sp-danger-text); // ADR-053`', (n) => {
        expect(lines[n - 1].trim()).toBe('color: var(--sp-danger-text); // ADR-053');
    });

    test.each([161, 164])('L%i is `color: var(--sp-link); // ADR-067`', (n) => {
        expect(lines[n - 1].trim()).toBe('color: var(--sp-link); // ADR-067');
    });

    test('unchanged: focus border --sp-focus (L160); error borders and ring --error-text (L94, L170, L174, L175, L184)', () => {
        expect(lines[159].trim()).toBe('border-color: var(--sp-focus);');
        for (const n of [94, 170, 174, 184]) {
            expect(lines[n - 1].trim()).toBe('border-color: var(--error-text);');
        }
        expect(lines[174].trim()).toBe('box-shadow: inset 0 0 0 1px var(--error-text);');
    });
});

describe('3b.8.7 edge 1: winning colours of the real Input in every state', () => {
    test.each(STATES)('%s: legend colour', (state) => {
        const {legend} = renderState(state);
        expect(textColor(legend).value).toBe(expectedLegend(state));
    });

    test.each(STATES)('%s: fieldset border colour', (state) => {
        const {fieldset} = renderState(state);
        expect(win(fieldset, 'border-color')).toBe(expectedBorder(state));
    });

    test.each(STATES)('%s: legend shown only when focused or valued', (state) => {
        const {legend} = renderState(state);
        expect(legend.classList.contains('Input_legend___focus')).toBe(LEGEND_SHOWN.has(state));
        expect(win(legend, 'opacity')).toBe(LEGEND_SHOWN.has(state) ? '1' : '0');
    });

    test.each(['error', 'error+focused', 'error+value', 'limit'] as State[])('%s: the error message (and its text span) is --sp-danger-text', (state) => {
        const {message, messageText} = renderState(state);
        expect(message).not.toBeNull();
        expect(message!.classList.contains('Input___error')).toBe(true);
        expect(textColor(message!).value).toBe(DANGER);
        expect(textColor(messageText!).value).toBe(DANGER);
    });

    test('limit exceeded: the real Input shows the max-length error, not a .Input_limit-exceeded counter', () => {
        const {container, message} = renderState('limit');
        expect(message?.textContent).toContain('Must be no more than 3 characters');
        expect(container.querySelector('.Input_limit-exceeded')).toBeNull();
    });

    test('a .Input_limit-exceeded counter inside the container wins --sp-danger-text', () => {
        const el = mountHtml('app__body', '<div class="Input_container"><div class="Input_fieldset"><span class="Input_limit-exceeded" data-k="c">-3</span></div></div>');
        expect(textColor(el('c')).value).toBe(DANGER);
    });

    test('.Input_limit-exceeded outside .Input_container gets no colour from input.scss', () => {
        const el = mountHtml('app__body', '<span class="Input_limit-exceeded" data-k="c">-3</span>');
        expect(applied(el('c')).color?.selector ?? '').not.toContain('Input_limit-exceeded');
    });

    test('a bare .error element anywhere is --sp-danger-text', () => {
        const el = mountHtml('', '<span class="error" data-k="e">x</span>');
        expect(win(el('e'), 'color')).toBe(DANGER);
    });

    test('non-error message types keep their own colours (.info/.warning/.success untouched)', () => {
        const el = mountHtml('', '<span class="info" data-k="i">x</span><span class="warning" data-k="w">x</span><span class="success" data-k="s">x</span>');
        expect(win(el('i'), 'color')).toBe('var(--sidebar-text-active-border)');
        expect(win(el('w'), 'color')).toBe('var(--away-indicator-dark)');
        expect(win(el('s'), 'color')).toBe('var(--online-indicator)');
    });

    test('error + hover keeps the --error-text border', () => {
        const {fieldset} = renderState('error');
        fieldset.classList.add('is-hover');
        expect(win(fieldset, 'border-color')).toBe(ERROR);
    });

    test('focus + hover (no error): --sp-focus border and --sp-link legend', () => {
        const {fieldset, legend} = renderState('focused');
        fieldset.classList.add('is-hover');
        expect(win(fieldset, 'border-color')).toBe(FOCUS);
        expect(textColor(legend).value).toBe(LINK);
    });

    test('hasError prop alone (no message) still paints the legend --sp-danger-text when valued', () => {
        document.body.className = 'app__body';
        const {container} = renderWithContext(React.createElement(Input, {name: 'n', label: 'Name', onChange: jest.fn(), hasError: true, value: 'abc'}));
        const legend = container.querySelector('.Input_legend') as HTMLElement;
        expect(textColor(legend).value).toBe(DANGER);
        expect(container.querySelector('.Input___customMessage')).toBeNull();
    });
});

describe('3b.8.7 edge 1: contrast >= 4.5:1 on the surface the widget sits on', () => {
    const CONTRAST_STATES: State[] = ['focused', 'value', 'error', 'error+focused', 'error+value', 'limit'];
    const cases = THEMES.flatMap(([themeName, theme]) => CONTEXTS.flatMap((ctx) => CONTRAST_STATES.map((state) => [themeName, ctx.name, state, theme, ctx] as const)));

    test.each(cases)('%s / %s / %s: legend text on its own painted notch box', (_n, _c, state, theme, ctx) => {
        const {legend} = renderState(state, ctx);
        const fg = textColor(legend).value;
        const back = paintedBg(legend).value;
        expect(back).toBe(PANEL);
        expect(ratio(fg, back, theme)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(cases.filter((c) => HAS_ERROR.has(c[2])))('%s / %s / %s: error message on the context surface', (_n, _c, state, theme, ctx) => {
        const {messageText} = renderState(state, ctx);
        const back = paintedBg(messageText!).value;
        expect(back).toBe(ctx.surface);
        expect(ratio(textColor(messageText!).value, back, theme)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(THEMES)('%s: a .Input_limit-exceeded counter on modal, auth card and console surfaces', (_n, theme) => {
        for (const surface of ['var(--sp-popup)', PANEL]) {
            expect(ratio(DANGER, surface, theme)).toBeGreaterThanOrEqual(4.5);
        }
    });

    test.each(THEMES)('%s: the old --error-text would have failed somewhere (the token change is load-bearing)', (_n, theme) => {
        const worst = Math.min(ratio(ERROR, 'var(--sp-popup)', theme), ratio(ERROR, PANEL, theme));
        const now = Math.min(ratio(DANGER, 'var(--sp-popup)', theme), ratio(DANGER, PANEL, theme));
        expect(now).toBeGreaterThan(worst);
    });
});

describe('3b.8.7 edge 2: error wins over focus', () => {
    test.each(CONTEXTS)('$name: error + focused legend is --sp-danger-text, not --sp-link', (ctx) => {
        const {legend} = renderState('error+focused', ctx);
        const c = textColor(legend);
        expect(c.value).toBe(DANGER);
        expect(c.value).not.toBe(LINK);
        expect(c.selector).toBe('.Input_container .Input_fieldset___error.is-focus-within .Input_legend');
    });

    test.each(CONTEXTS)('$name: error + focused border is --error-text with the inset --error-text ring', (ctx) => {
        const {fieldset} = renderState('error+focused', ctx);
        expect(win(fieldset, 'border-color')).toBe(ERROR);
        expect(win(fieldset, 'box-shadow')).toBe('inset 0 0 0 1px var(--error-text)');
    });

    test('error + focused + hover: still --error-text', () => {
        const {fieldset, legend} = renderState('error+focused');
        fieldset.classList.add('is-hover');
        expect(win(fieldset, 'border-color')).toBe(ERROR);
        expect(textColor(legend).value).toBe(DANGER);
    });

    test('the fieldset own colour follows the same order (error focus-within beats plain focus-within)', () => {
        const {fieldset} = renderState('error+focused');
        expect(win(fieldset, 'color')).toBe(DANGER);
        const plain = renderState('focused');
        expect(win(plain.fieldset, 'color')).toBe(LINK);
    });
});

describe('3b.8.7 edge 3: the 3b.7.30 notch is intact in focus and error states', () => {
    const NOTCH = ['background-color', 'width', 'padding', 'margin-left', 'z-index', 'position', 'top', 'display', 'opacity', 'transform'];
    const geometry = (el: Element) => Object.fromEntries(NOTCH.map((p) => [p, win(el, p)]));

    test('focused legend geometry is the 3b.7.30 notch', () => {
        const g = geometry(renderState('focused').legend);
        expect(g).toEqual({
            'background-color': PANEL,
            width: 'auto',
            padding: '0 4px',
            'margin-left': '12px',
            'z-index': '1',
            position: 'absolute',
            top: '-8px',
            display: 'flex',
            opacity: '1',
            transform: 'translateY(0)',
        });
    });

    test.each(['error+focused', 'error+value', 'limit'] as State[])('%s legend geometry equals the focused legend', (state) => {
        const focused = geometry(renderState('focused').legend);
        document.body.innerHTML = '';
        expect(geometry(renderState(state).legend)).toEqual(focused);
    });

    test.each(['focused', 'error+focused', 'error+value'] as State[])('%s legend is not hidden and has its label text', (state) => {
        const {legend} = renderState(state);
        expect(win(legend, 'display')).not.toBe('none');
        expect(win(legend, 'visibility')).not.toBe('hidden');
        expect(legend.textContent?.trim()).toBe('Name');
    });

    test('compiled error and focus legend rules set colour only', () => {
        for (const sel of ['.Input_container .Input_fieldset___error .Input_legend', '.Input_container .Input_fieldset___error:focus-within .Input_legend', '.Input_container .Input_fieldset:focus-within .Input_legend']) {
            expect(declsFor(inputCss, sel).map((d) => d.prop)).toEqual(['color']);
        }
    });
});

describe('3b.8.7 edge 4: other consumers of the widget', () => {
    // Static markup that mirrors the Input DOM, inside each consumer's own wrapper.
    const field = (opts: {error?: boolean; focus?: boolean; container?: string} = {}) =>
        `<div class="${opts.container ?? 'Input_container'}"><div class="Input_fieldset${opts.error ? ' Input_fieldset___error' : ''}${opts.focus ? ' is-focus-within' : ''}" data-k="f">` +
        '<label class="Input_legend Input_legend___focus" data-k="l">Name</label><div class="Input_wrapper"><input class="Input form-control"></div></div>' +
        (opts.error ? '<div class="Input___customMessage Input___error" data-k="m"><i class="icon error icon-alert-circle-outline" data-k="i"></i><span data-k="s">Bad</span></div>' : '') +
        '</div>';

    test.each([
        ['dropdown_input.scss / async_team_select.scss', 'DropdownInput Input_container'],
        ['category_selector.scss', 'CategorySelector Input_container'],
    ])('%s: legend margin-left 8px wins; error + focus legend stays --sp-danger-text', (_f, container) => {
        const el = mountHtml('app__body', field({error: true, focus: true, container}));
        expect(win(el('l'), 'margin-left')).toBe('8px');
        expect(textColor(el('l')).value).toBe(DANGER);
        expect(textColor(el('s')).value).toBe(DANGER);
        expect(win(el('f'), 'border-color')).toBe(ERROR);
    });

    test('use_rewrite.scss: the legend is hidden inside .rewrite-menu-header (override wins at equal specificity by order)', () => {
        const el = mountHtml('app__body', `<div class="rewrite-menu-header">${field({error: true, focus: true})}</div>`);
        expect(win(el('l'), 'display')).toBe('none');
        expect(textColor(el('s')).value).toBe(DANGER);
    });

    test('admin_modal_with_input.scss: legend notch box is --center-channel-bg; error legend text --sp-danger-text', () => {
        const el = mountHtml('app__body', `<div class="ResetPasswordModal">${field({error: true, focus: true})}</div>`);
        expect(win(el('l'), 'background-color')).toBe('var(--center-channel-bg)');
        expect(textColor(el('l')).value).toBe(DANGER);
        expect(textColor(el('s')).value).toBe(DANGER);
    });

    test.each(THEMES)('admin_modal_with_input.scss in %s: error legend >= 4.5:1 on its --center-channel-bg box', (_n, theme) => {
        const el = mountHtml('app__body', `<div class="ResetPasswordModal">${field({error: true, focus: true})}</div>`);
        expect(ratio(textColor(el('l')).value, paintedBg(el('l')).value, theme)).toBeGreaterThanOrEqual(4.5);
    });

    test.each([
        ['empty form', 'attribute-options-graph-values__empty-form'],
        ['draft row', 'attribute-options-graph-values__row--draft'],
    ])('graph_values.scss %s: error + focus keeps an --error-text border and outset ring; legend --sp-danger-text', (_n, inner) => {
        const el = mountHtml('app__body', `<div class="attribute-options-graph-values"><div class="${inner}">${field({error: true, focus: true})}</div></div>`);
        expect(win(el('f'), 'border-color')).toBe(ERROR);
        expect(win(el('f'), 'box-shadow')).toBe('0 0 0 1px var(--error-text)');
        expect(textColor(el('l')).value).toBe(DANGER);
    });

    test('graph_values.scss empty form: focus without error is --button-bg (its own override still wins)', () => {
        const el = mountHtml('app__body', `<div class="attribute-options-graph-values"><div class="attribute-options-graph-values__empty-form">${field({focus: true})}</div></div>`);
        expect(win(el('f'), 'border-color')).toBe('var(--button-bg)');
    });

    test.each([
        ['custom_policy_form.scss', 'CustomPolicy__fields'],
        ['global_policy_form.scss', 'global_policy'],
    ])('%s: focused legend (no error) keeps its --sys-button-bg override over --sp-link', (_f, wrap) => {
        const el = mountHtml('app__body', `<div class="${wrap}">${field({focus: true})}</div>`);
        expect(textColor(el('l')).value).toBe('var(--sys-button-bg)');
    });

    test.each([
        ['custom_policy_form.scss', 'CustomPolicy__fields'],
        ['global_policy_form.scss', 'global_policy'],
    ])('%s: error at rest keeps the --sp-danger-text legend and message', (_f, wrap) => {
        const el = mountHtml('app__body', `<div class="${wrap}">${field({error: true})}</div>`);
        expect(textColor(el('l')).value).toBe(DANGER);
        expect(textColor(el('s')).value).toBe(DANGER);
    });

    // Known defect, pre-existing (not introduced by 3b.8.7): `.CustomPolicy__fields .Input_fieldset:focus-within`
    // and its `.Input_legend` rule tie input.scss's error focus-within rules on specificity (0,3,0 / 0,4,0) and load
    // later, so focus wins over error in the data-retention forms. Flip to `test` once fixed.
    test.failing.each([
        ['custom_policy_form.scss', 'CustomPolicy__fields'],
        ['global_policy_form.scss', 'global_policy'],
    ])('KNOWN DEFECT %s: error + focus legend should be --sp-danger-text and border --error-text', (_f, wrap) => {
        const el = mountHtml('app__body', `<div class="${wrap}">${field({error: true, focus: true})}</div>`);
        expect(textColor(el('l')).value).toBe(DANGER);
        expect(win(el('f'), 'border-color')).toBe(ERROR);
    });

    test('the icon and text of an in-widget .Input___error stay --sp-danger-text (create/update user group, start trial)', () => {
        const el = mountHtml('app__body', field({error: true}));
        expect(textColor(el('s')).value).toBe(DANGER);
        expect(textColor(el('i')).value).toBe(DANGER);
    });

    test('no consumer sheet sets an --error-text text colour on .Input_legend, .Input_fieldset___error or .Input___error, except member_profile_inputs', () => {
        const offenders: string[] = [];
        for (const [key, file] of Object.entries(CONSUMERS)) {
            postcss.parse(compileScss(file)).walkDecls('color', (d) => {
                const sel = (d.parent as Rule).selector ?? '';
                if (d.value.includes('--error-text') && (/Input_legend|Input_fieldset___error|Input___error|(^|[\s,])\.error\b/).test(sel)) {
                    offenders.push(`${key}: ${sel.replace(/\s+/g, ' ')}`);
                }
            });
        }
        expect(offenders).toEqual(['memberProfile: .MemberProfileInputs__error .Input___error']);
    });

    // Known defect, pre-existing (not introduced by 3b.8.7): member_profile_inputs.scss:48 paints the InputError
    // message (rendered outside any .Input_container) with --error-text, which fails 4.5:1 in sticky_pigeon_dark.
    test.failing.each(THEMES)('KNOWN DEFECT member_profile_inputs.scss in %s: the username error is --sp-danger-text and >= 4.5:1 on the modal', (_n, theme) => {
        const el = mountHtml('app__body', '<div class="modal"><div class="modal-content"><div class="MemberProfileInputs"><div class="MemberProfileInputs__error">' +
            '<div class="Input___error"><i class="icon icon-alert-outline"></i><span data-k="s">Bad</span></div></div></div></div></div>');
        const fg = textColor(el('s')).value;
        expect(fg).toBe(DANGER);
        expect(ratio(fg, paintedBg(el('s')).value, theme)).toBeGreaterThanOrEqual(4.5);
    });
});

describe('3b.8.7 edge 5: no leftovers in input.scss', () => {
    test('no compiled color declaration uses --error-text or --sp-focus', () => {
        const bad: string[] = [];
        postcss.parse(inputCss).walkDecls((d) => {
            if (d.prop === 'color' && (/--error-text|--sp-focus/).test(d.value)) {
                bad.push(`${(d.parent as Rule).selector}: ${d.value}`);
            }
        });
        expect(bad).toEqual([]);
    });

    test('the --error-text and --sp-focus uses that remain are borders and the error ring only', () => {
        const props = new Set<string>();
        postcss.parse(inputCss).walkDecls((d) => {
            if ((/--error-text|--sp-focus/).test(d.value)) {
                props.add(d.prop);
            }
        });
        expect([...props].sort()).toEqual(['border-color', 'box-shadow']);
    });

    test('every --sp-danger-text use is a color declaration (6 of them, after @extend .error is merged)', () => {
        const uses: string[] = [];
        postcss.parse(inputCss).walkDecls((d) => {
            if (d.value.includes('--sp-danger-text')) {
                uses.push(d.prop);
            }
        });
        expect(uses.every((p) => p === 'color')).toBe(true);
        expect(uses).toHaveLength(6);
    });
});
