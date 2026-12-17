// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {render} from '@testing-library/react';
import postcss from 'postcss';
import type {Root, Rule} from 'postcss';
import React from 'react';

import {Button} from '@mattermost/compass-ui/components/button';
import type {ButtonEmphasis} from '@mattermost/compass-ui/components/button';

import Preferences from 'mattermost-redux/constants/preferences';

import Tag from 'components/widgets/tag/tag';
import type {TagVariant} from 'components/widgets/tag/tag';

import {compileScss} from './sp_scss_test_utils';

// 3b.8.6 edge cases (ADR-068): compass destructive buttons that are not filled read their label from
// --button-fg = --sp-danger-text, and Tag--dangerDim text is --sp-danger-text. The cascade tests load the real
// compass Button.css with _buttons.scss and system_users.scss, mount real compass <Button>s in jsdom and resolve the
// winning declaration by !important, specificity and source order. jsdom has no :hover/:active/:focus-visible, so
// those become classes of the same specificity, and :disabled becomes [disabled] (same specificity).
// Nothing here reads git: CI uses a shallow clone.

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const BUTTONS_FILE = path.join(sassDir, 'components', '_buttons.scss');
const SYSTEM_USERS_FILE = path.join(srcDir, 'components', 'admin_console', 'system_users', 'system_users.scss');
const TOKENS_FILE = path.join(sassDir, 'base', '_sp_tokens.scss');
const ENTRY_FILE = path.join(srcDir, 'entry.tsx');

function vendorFile(rel: string): string {
    const file = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', rel)).find((f) => fs.existsSync(f));
    if (!file) {
        throw new Error(`${rel} not found`);
    }
    return file;
}

const NEW_RULE_SELECTOR = "[class*='_button--destructive_']:not([class*='_button--emphasis-primary_']):not([class*='_button--appearance-inverted_']):not(:disabled):not([class*='_button--disabled_'])";
const DIM_STATE_SELECTOR = "&[class*='_button--emphasis-dim_']:is(:hover, :focus-visible, :active)";

const compassCss = fs.readFileSync(vendorFile(path.join('@mattermost', 'compass-ui', 'dist', 'components', 'button', 'Button.css')), 'utf8');
const bootstrapCss = fs.readFileSync(vendorFile(path.join('bootstrap', 'dist', 'css', 'bootstrap.css')), 'utf8');
const buttonsScss = fs.readFileSync(BUTTONS_FILE, 'utf8');
const buttonsCss = compileScss(BUTTONS_FILE);
const systemUsersCss = compileScss(SYSTEM_USERS_FILE);

// The same sheet with the 3b.8.6 rule removed: the "before" cascade.
function withoutNewRule(css: string): string {
    const root = postcss.parse(css);
    root.walkRules((r) => {
        if (r.selector.includes('_button--destructive_')) {
            r.remove();
        }
    });
    return root.toString();
}
const buttonsBaseCss = withoutNewRule(buttonsCss);

// entry.tsx imports components/app (whose tree pulls in compass Button.css) before sass/styles.scss, so compass
// rules come first and the app sheet wins ties. `shipped` follows that order; `compassLast` is the reverse.
// Bootstrap 3 has no rule on a bare compass <button> for the props checked here, so it is loaded only for .btn-danger
// (it is 150 KB and every lookup walks it).
const shipped = (buttons = buttonsCss) => [compassCss, buttons, systemUsersCss];
const compassLast = () => [buttonsCss, systemUsersCss, compassCss];
const withBootstrap = (buttons = buttonsCss) => [bootstrapCss, compassCss, buttons, systemUsersCss];

// ---- specificity and cascade -----------------------------------------------------------------------------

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

function safeMatches(el: Element, sel: string): boolean {
    if ((/::?(before|after|placeholder|-webkit-|-moz-|selection)/).test(sel)) {
        return false;
    }
    try {
        return el.matches(sel.
            replace(/:(hover|focus|focus-visible|focus-within|active)(?![\w-])/g, '.is-$1').
            replace(/:disabled(?![\w-])/g, '[disabled]'));
    } catch {
        return false;
    }
}

function inKeyframesOrPrint(rule: Rule): boolean {
    for (let p: postcss.Node | undefined = rule.parent as postcss.Node | undefined; p; p = p.parent as postcss.Node | undefined) {
        if (p.type === 'atrule') {
            const name = (p as postcss.AtRule).name;
            const params = (p as postcss.AtRule).params;
            if (name.endsWith('keyframes') || ((/\bprint\b/).test(params) && !(/\bscreen\b/).test(params))) {
                return true;
            }
            if ((/max-width/).test(params) && !(/min-width/).test(params)) {
                return true;
            }
        }
    }
    return false;
}

type Hit = {prop: string; value: string; selector: string; spec: Spec; order: number; important: boolean};
const cascadeSort = (a: Hit, b: Hit) => (Number(a.important) - Number(b.important)) || cmpSpec(a.spec, b.spec) || (a.order - b.order);

const parsed = new Map<string, Root>();
function sheet(sources: string[]): Root {
    const key = sources.map((s) => s.length).join(':') + sources.map((s) => s.slice(0, 40)).join('|');
    let root = parsed.get(key);
    if (!root) {
        root = postcss.parse(sources.join('\n'));
        parsed.set(key, root);
    }
    return root;
}

function winner(sources: string[], el: Element, props: string[]): Hit | undefined {
    const out: Hit[] = [];
    let order = 0;
    sheet(sources).walkRules((rule) => {
        order++;
        if (inKeyframesOrPrint(rule)) {
            return;
        }
        const matching = rule.selectors.filter((s) => safeMatches(el, s));
        if (matching.length === 0) {
            return;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop() as Spec;
        rule.each((d) => {
            if (d.type === 'decl' && props.includes(d.prop)) {
                out.push({prop: d.prop, value: d.value.trim(), selector: rule.selector, spec, order, important: Boolean(d.important)});
            }
        });
    });
    return out.sort(cascadeSort).pop();
}

// ---- themes and colours ----------------------------------------------------------------------------------

type ThemeName = 'sticky_pigeon_light' | 'sticky_pigeon_dark';
const THEME_NAMES: ThemeName[] = ['sticky_pigeon_light', 'sticky_pigeon_dark'];
const THEMES = Preferences.THEMES as unknown as Record<string, Record<string, string>>;
const tokensSrc = fs.readFileSync(TOKENS_FILE, 'utf8');

function dangerText(name: ThemeName): string {
    const dark = name.endsWith('dark');
    const start = dark ? tokensSrc.indexOf('html[data-sp-theme="dark"]') : 0;
    const end = dark ? tokensSrc.indexOf('html[data-sp-theme="custom-light"]') : tokensSrc.indexOf('html[data-sp-theme="dark"]');
    const m = (/--sp-danger-text:\s*(#[0-9A-Fa-f]{6})/).exec(tokensSrc.slice(start, end));
    if (!m) {
        throw new Error(`--sp-danger-text missing for ${name}`);
    }
    return m[1];
}

const hexRgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(', ');

function themeVars(name: ThemeName): Record<string, string> {
    const t = THEMES[name];
    return {
        '--sp-danger-text': dangerText(name),
        '--sp-panel-bg': t.centerChannelBg,
        '--error-text': t.errorTextColor,
        '--error-text-color-rgb': hexRgb(t.errorTextColor),
        '--center-channel-bg': t.centerChannelBg,
        '--center-channel-color-rgb': hexRgb(t.centerChannelColor),
        '--sidebar-bg': t.sidebarBg,
        '--sidebar-text': t.sidebarText,
        '--sidebar-text-rgb': hexRgb(t.sidebarText),
        '--button-bg': t.buttonBg,
        '--button-bg-rgb': hexRgb(t.buttonBg),
        '--button-color': t.buttonColor,
        '--link-color': t.linkColor,
        '--link-color-rgb': hexRgb(t.linkColor),
        '--semantic-color-danger': '210, 75, 78',
    };
}

function resolveVars(value: string, vars: Record<string, string>): string {
    let v = value;
    for (let i = 0; i < 8 && v.includes('var('); i++) {
        v = v.replace(/var\((--[\w-]+)(?:,\s*((?:[^()]|\([^()]*\))*))?\)/g, (_m, n: string, fb?: string) => {
            if (n in vars) {
                return vars[n];
            }
            if (fb !== undefined) {
                return fb.trim();
            }
            throw new Error(`${n} undefined`);
        });
    }
    return v;
}

type RGBA = [number, number, number, number];

function parseColor(raw: string, vars: Record<string, string>): RGBA {
    const v = resolveVars(raw, vars).trim();
    if (v === 'transparent') {
        return [0, 0, 0, 0];
    }
    if ((/^#[0-9a-f]{6}$/i).test(v)) {
        const [r, g, b] = hexRgb(v).split(', ').map(Number);
        return [r, g, b, 1];
    }
    const rgb = (/^rgba?\(([^)]*)\)$/).exec(v);
    if (rgb) {
        const p = rgb[1].split(',').map((x) => Number(x.trim()));
        return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
    }
    const mix = (/^color-mix\(in srgb,\s*(black|white)\s+([\d.]+)%,\s*(.+)\)$/).exec(v);
    if (mix) {
        const k = mix[1] === 'black' ? 0 : 255;
        const f = Number(mix[2]) / 100;
        const base = parseColor(mix[3], vars);
        return [(k * f) + (base[0] * (1 - f)), (k * f) + (base[1] * (1 - f)), (k * f) + (base[2] * (1 - f)), 1];
    }
    throw new Error(`cannot parse colour "${raw}" -> "${v}"`);
}

function over(fg: RGBA, bg: RGBA): RGBA {
    const a = fg[3];
    return [(fg[0] * a) + (bg[0] * (1 - a)), (fg[1] * a) + (bg[1] * (1 - a)), (fg[2] * a) + (bg[2] * (1 - a)), 1];
}

const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const lum = (c: RGBA) => (0.2126 * lin(c[0])) + (0.7152 * lin(c[1])) + (0.0722 * lin(c[2]));
function contrast(a: RGBA, b: RGBA): number {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

// ---- compass buttons -------------------------------------------------------------------------------------

type State = 'rest' | 'hover' | 'active' | 'focus-visible' | 'disabled';
const STATES: State[] = ['rest', 'hover', 'active', 'focus-visible', 'disabled'];
const LIVE_STATES: State[] = ['rest', 'hover', 'active', 'focus-visible'];
const UNFILLED: ButtonEmphasis[] = ['secondary', 'tertiary', 'quaternary', 'dim', 'link'];
const ALL_EMPHASIS: ButtonEmphasis[] = ['primary', ...UNFILLED];

function mount(emphasis: ButtonEmphasis, state: State, opts: {destructive?: boolean; inverted?: boolean; wrap?: (b: React.ReactElement) => React.ReactElement} = {}): HTMLButtonElement {
    const button = (
        <Button
            emphasis={emphasis}
            destructive={opts.destructive ?? true}
            appearance={opts.inverted ? 'inverted' : 'default'}
            disabled={state === 'disabled'}
        >
            {'Delete'}
        </Button>
    );
    const {container} = render(opts.wrap ? opts.wrap(button) : button);
    const el = container.querySelector('button') as HTMLButtonElement;
    if (state === 'hover' || state === 'active') {
        el.classList.add(`is-${state}`);
    } else if (state === 'focus-visible') {
        el.classList.add('is-focus', 'is-focus-visible');
    }
    return el;
}

const fg = (sources: string[], el: Element) => winner(sources, el, ['--button-fg']);
const bgOf = (sources: string[], el: Element) => winner(sources, el, ['background-color', 'background'])?.value ?? 'transparent';

describe('3b.8.6 AC1: the rule is appended to _buttons.scss', () => {
    const lines = buttonsScss.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');

    test('file is 486 lines', () => {
        expect(lines).toHaveLength(486);
    });

    test('lines 478-486 are the blank line, comment and the ADR-068 block; line 477 closes the previous block', () => {
        expect(lines[476]).toBe('}');
        expect(lines[477]).toBe('');
        expect(lines[478]).toMatch(/^\/\/ /);
        expect(lines[479]).toBe(`${NEW_RULE_SELECTOR} {`);
        expect(lines[480]).toBe('    --button-fg: var(--sp-danger-text); // ADR-068');
        expect(lines[481]).toBe('');
        expect(lines[482]).toBe(`    ${DIM_STATE_SELECTOR} {`);
        expect(lines[483]).toBe('        --button-fg: var(--sp-danger-text); // ADR-068');
        expect(lines[484]).toBe('    }');
        expect(lines[485]).toBe('}');
    });

    test('the selector appears once, only at the end', () => {
        expect(buttonsScss.split('_button--destructive_')).toHaveLength(2);
    });

    test('the two compiled rules set only --button-fg (no fill, border or color)', () => {
        const rules: Rule[] = [];
        postcss.parse(buttonsCss).walkRules((r) => {
            if (r.selector.includes('_button--destructive_')) {
                rules.push(r);
            }
        });
        expect(rules).toHaveLength(2);
        rules.forEach((r) => {
            const decls = r.nodes.filter((n) => n.type === 'decl').map((d) => `${(d as postcss.Declaration).prop}: ${(d as postcss.Declaration).value}`);
            expect(decls).toEqual(['--button-fg: var(--sp-danger-text)']);
        });
    });
});

describe('3b.8.6 specificity against the real compass Button.css', () => {
    const compassFg: Array<{selector: string; spec: Spec}> = [];
    postcss.parse(compassCss).walkRules((r) => {
        if (r.selector.includes('_button--destructive_') && r.some((d) => d.type === 'decl' && d.prop === '--button-fg')) {
            r.selectors.forEach((s) => compassFg.push({selector: s, spec: specificity(s)}));
        }
    });

    const ours: Spec[] = [];
    postcss.parse(buttonsCss).walkRules((r) => {
        if (r.selector.includes('_button--destructive_')) {
            ours.push(...r.selectors.map(specificity));
        }
    });

    test('the compiled rules are (0,5,0) and (0,7,0)', () => {
        expect(ours).toEqual([[0, 5, 0], [0, 7, 0]]);
    });

    test('compass sets --button-fg on every destructive+emphasis rest selector at (0,2,0), below the base rule', () => {
        const rest = compassFg.filter((c) => !c.selector.includes(':'));
        expect(rest.map((c) => c.selector.replace(/_1pij1_\d+/g, '')).sort()).toEqual([
            '._button--destructive._button--emphasis-dim',
            '._button--destructive._button--emphasis-link',
            '._button--destructive._button--emphasis-primary',
            '._button--destructive._button--emphasis-quaternary',
            '._button--destructive._button--emphasis-secondary',
            '._button--destructive._button--emphasis-tertiary',
        ]);
        rest.forEach((c) => expect(c.spec).toEqual([0, 2, 0]));
    });

    test('compass dim hover/focus-visible/active selectors (0,4,0) are below the dim state rule (0,7,0)', () => {
        const dimStates = compassFg.filter((c) => (/emphasis-dim/).test(c.selector) && (/:(hover|active)/).test(c.selector));
        expect(dimStates).toHaveLength(2);
        dimStates.forEach((c) => expect(cmpSpec(c.spec, [0, 7, 0])).toBeLessThan(0));
    });

    test('compass destructive disabled selectors are (0,3,0), and neither of our rules matches a disabled button', () => {
        const disabled = compassFg.filter((c) => c.selector.includes(':disabled') && !c.selector.includes(':not('));
        expect(disabled.length).toBeGreaterThan(0);
        disabled.forEach((c) => expect(c.spec).toEqual([0, 3, 0]));
        const compiled: string[] = [];
        postcss.parse(buttonsCss).walkRules((r) => {
            if (r.selector.includes('_button--destructive_')) {
                compiled.push(...r.selectors);
            }
        });
        UNFILLED.forEach((e) => {
            const el = mount(e, 'disabled');
            const flagged = mount(e, 'rest');
            flagged.classList.add('_button--disabled_1pij1_52');
            compiled.forEach((sel) => {
                expect(safeMatches(el, sel)).toBe(false);
                expect(safeMatches(flagged, sel)).toBe(false);
            });
        });
    });

    test('entry.tsx loads components/app (compass Button.css) before sass/styles.scss', () => {
        const entry = fs.readFileSync(ENTRY_FILE, 'utf8');
        const app = entry.indexOf("from 'components/app'");
        const styles = entry.indexOf("import './sass/styles.scss'");
        expect(app).toBeGreaterThan(-1);
        expect(styles).toBeGreaterThan(app);
    });
});

describe('3b.8.6 AC2: unfilled destructive label is --sp-danger-text (shipped order)', () => {
    const cases = UNFILLED.flatMap((e) => LIVE_STATES.map((s) => [e, s] as const));

    test.each(cases)('%s destructive, %s: --button-fg is var(--sp-danger-text)', (emphasis, state) => {
        const el = mount(emphasis, state);
        expect(fg(shipped(), el)?.value).toBe('var(--sp-danger-text)');
    });

    test.each(UNFILLED.flatMap((e) => [[e, 'shipped'] as const, [e, 'compass last'] as const]))('%s destructive, disabled (%s order): compass keeps its disabled grey', (emphasis, order) => {
        const el = mount(emphasis, 'disabled');
        expect(fg(order === 'shipped' ? shipped() : compassLast(), el)?.value).toBe('rgba(var(--center-channel-color-rgb), .32)');
    });

    test('the label span reads --button-fg (so the button-level variable is what the user sees)', () => {
        const el = mount('tertiary', 'rest');
        const label = el.querySelector('[class*="_button__label_"]') as HTMLElement;
        expect(label).not.toBeNull();
        expect(winner(shipped(), label, ['color'])?.value).toBe('var(--button-fg)');
    });
});

describe('3b.8.6 AC2: filled destructive (emphasis-primary) keeps compass fg', () => {
    test.each(STATES)('primary destructive, %s: --button-fg is unchanged from the base cascade', (state) => {
        const el = mount('primary', state);
        expect(fg(shipped(), el)).toEqual(fg(shipped(buttonsBaseCss), el));
        expect(fg(shipped(), el)?.value).not.toContain('--sp-danger-text');
    });

    test('primary destructive at rest is white (--button-color) on red', () => {
        const el = mount('primary', 'rest');
        expect(fg(shipped(), el)?.value).toBe('var(--button-color)');
        expect(bgOf(shipped(), el)).toBe('var(--error-text, var(--color-danger))');
    });
});

describe('3b.8.6 AC3: fills and borders do not change', () => {
    const PROPS = ['background-color', 'background', 'box-shadow', 'border', 'border-color', 'outline', '--focus-ring-color'];
    const cases = ALL_EMPHASIS.flatMap((e) => STATES.flatMap((s) => [[e, s, false] as const, [e, s, true] as const]));

    test.each(cases)('%s destructive, %s, inverted=%s: fill/border winners equal the base cascade', (emphasis, state, inverted) => {
        const el = mount(emphasis, state, {inverted});
        PROPS.forEach((p) => {
            expect(winner(shipped(), el, [p])).toEqual(winner(shipped(buttonsBaseCss), el, [p]));
        });
    });
});

describe('3b.8.6 edge: contrast of the label on the actual button background', () => {
    const cases = THEME_NAMES.flatMap((t) => UNFILLED.flatMap((e) => LIVE_STATES.map((s) => [t, e, s] as const)));

    test.each(cases)('%s: %s destructive, %s reaches 4.5:1 over --sp-panel-bg', (theme, emphasis, state) => {
        const vars = themeVars(theme);
        const panel = parseColor('var(--sp-panel-bg)', vars);
        const el = mount(emphasis, state);
        const bg = over(parseColor(bgOf(shipped(), el), vars), panel);
        const label = over(parseColor(fg(shipped(), el)!.value, vars), bg);
        expect(contrast(label, bg)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(THEME_NAMES.flatMap((t) => (['rest', 'hover', 'active'] as State[]).map((s) => [t, s] as const)))('%s: primary destructive, %s, white on red reaches 4.5:1', (theme, state) => {
        const vars = themeVars(theme);
        const el = mount('primary', state);
        const bg = over(parseColor(bgOf(shipped(), el), vars), parseColor('var(--sp-panel-bg)', vars));
        expect(contrast(parseColor(fg(shipped(), el)!.value, vars), bg)).toBeGreaterThanOrEqual(4.5);
    });
});

describe('3b.8.6 edge: appearance-inverted destructive', () => {
    const unfilled = UNFILLED.flatMap((e) => LIVE_STATES.map((s) => [e, s] as const));

    test.each(UNFILLED.flatMap((e) => STATES.map((s) => [e, s] as const)))('%s inverted destructive, %s: compass fg wins, unchanged from the base cascade', (emphasis, state) => {
        const el = mount(emphasis, state, {inverted: true});
        const before = fg(shipped(buttonsBaseCss), el);
        expect(fg(shipped(), el)).toEqual(before);
        expect(fg(compassLast(), el)?.value).toBe(before?.value);
        expect(before?.value ?? '').toMatch(state === 'disabled' ? /\.32\)$/ : /--sidebar-text/);
        expect(safeMatches(el, NEW_RULE_SELECTOR)).toBe(false);
    });

    test.each(THEME_NAMES.flatMap((t) => unfilled.map(([e, s]) => [t, e, s] as const)))('%s: %s inverted destructive, %s: compass sidebar-text label reaches 4.5:1 over the sidebar surface', (theme, emphasis, state) => {
        const vars = themeVars(theme);
        const el = mount(emphasis, state, {inverted: true});
        const bg = over(parseColor(bgOf(shipped(), el), vars), parseColor('var(--sidebar-bg)', vars));
        const label = over(parseColor(fg(shipped(), el)!.value, vars), bg);
        expect(contrast(label, bg)).toBeGreaterThanOrEqual(4.5);
    });

    test.each(STATES)('primary inverted destructive, %s: unchanged from the base cascade', (state) => {
        const el = mount('primary', state, {inverted: true});
        expect(fg(shipped(), el)).toEqual(fg(shipped(buttonsBaseCss), el));
    });
});

describe('3b.8.6 edge: load order does not matter (compass Button.css after the app sheet)', () => {
    const cases = UNFILLED.flatMap((e) => LIVE_STATES.map((s) => [e, s] as const));

    test.each(cases)('%s destructive, %s: still var(--sp-danger-text) when compass loads last', (emphasis, state) => {
        const el = mount(emphasis, state);
        expect(fg(compassLast(), el)?.value).toBe('var(--sp-danger-text)');
    });
});

describe('3b.8.6 orchestrator: Revoke All Sessions override in system_users.scss', () => {
    const revoke = (state: State) => mount('tertiary', state, {
        wrap: (b) => (
            <div className='admin-console'>
                <div className='SystemUsers'>{b}</div>
            </div>
        ),
    });

    test('system_users.scss still sets color: var(--sp-danger-text) on the destructive button and its hover', () => {
        const rules: string[] = [];
        postcss.parse(systemUsersCss).walkRules((r) => {
            if (r.selector.includes('_button--destructive_') && r.some((d) => d.type === 'decl' && d.prop === 'color' && d.value.trim() === 'var(--sp-danger-text)')) {
                rules.push(...r.selectors.map((s) => s.replace(/['"]/g, '')));
            }
        });
        expect(rules).toEqual(expect.arrayContaining([
            '.admin-console .SystemUsers button[class*=_button--destructive_]',
            '.admin-console .SystemUsers button[class*=_button--destructive_]:hover',
        ]));
    });

    test.each(['rest', 'hover'] as State[])('Revoke All Sessions, %s: button color and label --button-fg agree on --sp-danger-text', (state) => {
        const el = revoke(state);
        expect(winner(shipped(), el, ['color'])?.value).toBe('var(--sp-danger-text)');
        expect(fg(shipped(), el)?.value).toBe('var(--sp-danger-text)');
    });
});

describe('3b.8.6 edge: no leaks', () => {
    const nonDestructive = ALL_EMPHASIS.flatMap((e) => STATES.flatMap((s) => [[e, s, false] as const, [e, s, true] as const]));

    test.each(nonDestructive)('non-destructive %s, %s, inverted=%s: --button-fg and color unchanged', (emphasis, state, inverted) => {
        const el = mount(emphasis, state, {destructive: false, inverted});
        expect(fg(shipped(), el)).toEqual(fg(shipped(buttonsBaseCss), el));
        expect(fg(shipped(), el)?.value ?? '').not.toContain('--sp-danger-text');
    });

    test.each(['rest', 'hover', 'active', 'focus-visible', 'disabled'] as State[])('Bootstrap .btn.btn-danger, %s: color, fill and border unchanged', (state) => {
        const {container} = render(
            <button
                className='btn btn-danger'
                disabled={state === 'disabled'}
            >
                {'Delete'}
            </button>,
        );
        const el = container.querySelector('button') as HTMLButtonElement;
        if (state === 'hover' || state === 'active') {
            el.classList.add(`is-${state}`);
        } else if (state === 'focus-visible') {
            el.classList.add('is-focus', 'is-focus-visible');
        }
        ['color', 'background-color', 'border-color', '--button-fg'].forEach((p) => {
            expect(winner(withBootstrap(), el, [p])).toEqual(winner(withBootstrap(buttonsBaseCss), el, [p]));
        });
        expect(safeMatches(el, NEW_RULE_SELECTOR)).toBe(false);
    });
});

// ---- Tag -------------------------------------------------------------------------------------------------

function tagRule(variant: TagVariant, onClick?: () => void): {color?: string; background?: string} {
    const {container} = render(
        <Tag
            text={'Danger'}
            variant={variant}
            onClick={onClick}
        />,
    );
    const el = container.querySelector(`.Tag--${variant}`) as HTMLElement;
    expect(el).not.toBeNull();
    const css = Array.from(document.querySelectorAll('style')).map((s) => s.textContent).join('\n');
    const out: {color?: string; background?: string} = {};
    let best: Record<string, Spec> = {};
    postcss.parse(css).walkRules((r) => {
        r.selectors.filter((s) => safeMatches(el, s)).forEach((s) => {
            const spec = specificity(s);
            r.each((d) => {
                if (d.type === 'decl' && (d.prop === 'color' || d.prop === 'background')) {
                    if (!best[d.prop] || cmpSpec(spec, best[d.prop]) >= 0) {
                        best = {...best, [d.prop]: spec};
                        out[d.prop] = d.value.trim().replace(/,\s*/g, ', ');
                    }
                }
            });
        });
    });
    return out;
}

describe('3b.8.6 AC4: Tag--dangerDim', () => {
    test('text is var(--sp-danger-text) and the background stays the 0.08 danger tint', () => {
        const r = tagRule('dangerDim');
        expect(r.color).toBe('var(--sp-danger-text)');
        expect(r.background).toBe('rgba(var(--semantic-color-danger), 0.08)');
    });

    test.each(THEME_NAMES)('%s: text reaches 4.5:1 over the 0.08 tint composited on --sp-panel-bg', (theme) => {
        const vars = themeVars(theme);
        const r = tagRule('dangerDim');
        const bg = over(parseColor(r.background!, vars), parseColor('var(--sp-panel-bg)', vars));
        expect(contrast(parseColor(r.color!, vars), bg)).toBeGreaterThanOrEqual(4.5);
    });

    test('clickable dangerDim on hover keeps the danger text', () => {
        const {container} = render(
            <Tag
                text={'Danger'}
                variant={'dangerDim'}
                onClick={() => {}}
            />,
        );
        const el = container.querySelector('.Tag--dangerDim') as HTMLElement;
        el.classList.add('is-hover');
        const css = Array.from(document.querySelectorAll('style')).map((s) => s.textContent).join('\n');
        const colors: string[] = [];
        postcss.parse(css).walkRules((r) => {
            if (r.selectors.some((s) => safeMatches(el, s) && s.includes('hover'))) {
                r.each((d) => {
                    if (d.type === 'decl' && d.prop === 'color') {
                        colors.push(d.value);
                    }
                });
            }
        });
        expect(colors).toEqual([]);
    });

    test.each([
        ['info', 'rgb(255, 255, 255)', 'rgba(var(--semantic-color-info), 1)'],
        ['success', 'rgb(255, 255, 255)', 'rgba(var(--semantic-color-success), 1)'],
        ['warning', 'rgb(255, 255, 255)', 'rgba(var(--semantic-color-warning), 1)'],
        ['danger', 'rgb(255, 255, 255)', 'rgba(var(--semantic-color-danger), 1)'],
        ['default', 'rgb(var(--semantic-color-general))', 'rgba(var(--semantic-color-general), 0.08)'],
    ] as Array<[TagVariant, string, string]>)('variant %s is unchanged', (variant, color, background) => {
        const r = tagRule(variant);
        expect(r.color).toBe(color);
        expect(r.background).toBe(background);
    });
});
