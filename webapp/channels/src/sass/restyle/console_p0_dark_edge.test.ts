// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Container, Rule} from 'postcss';

import {Preferences} from 'mattermost-redux/constants';

import {compileScss, declsFor} from './sp_scss_test_utils';

// 3b.8.1 / 3b.8.2 edge cases: the console read-only value boxes (Columns, Duration) and the System Console Team
// Membership list in light and dark. Like bare_routes_dark_edge.test.ts, this resolves the APPLIED value on a realistic
// DOM: Bootstrap 3 (first, as webpack loads it), the whole app stylesheet (sass/styles.scss), the Input widget sheet,
// admin_panel.scss and the team_list component sheets, matched with jsdom and ranked by !important, specificity and
// source order. :hover / :focus / :read-only are matched through data attributes (same specificity), since jsdom has
// no hover and the readonly attribute is what the component sets. The Compass AdminPanel surface is not in this
// bundle; the element marked data-panel stands in for it as --sp-panel-bg.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const compDir = path.join(srcDir, 'components');
const listDir = path.join(compDir, 'admin_console', 'system_user_detail', 'team_list');

const FILES = {
    inputs: path.join(sassDir, 'components', '_inputs.scss'),
    list: path.join(listDir, 'abstract_list.scss'),
    row: path.join(listDir, 'team_row.scss'),
    adminPanel: path.join(compDir, 'widgets', 'admin_console', 'admin_panel.scss'),
};

const PANEL = 'var(--sp-panel-bg)';
const APP_BG = 'var(--sp-app-bg)';

// ---- bundle ----------------------------------------------------------------------------------------------

function nodeModule(...parts: string[]): string {
    const found = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', ...parts)).find((p) => fs.existsSync(p));
    if (!found) {
        throw new Error(`${parts.join('/')} not found in node_modules`);
    }
    return found;
}

function compileBundle(): string {
    // Load the Node build explicitly: the jsdom environment would otherwise resolve the browser build.
    const sass = require(nodeModule('sass', 'sass.node.js'));
    const stylesPath = path.join(sassDir, 'styles.scss');
    const app = sass.compileString(fs.readFileSync(stylesPath, 'utf8').replace(/@import '~[^']+';/g, ''), {
        loadPaths: [sassDir, srcDir],
        url: new URL(`file:///${stylesPath.replace(/\\/g, '/')}`),
        quietDeps: true,
        logger: sass.Logger.silent,
    }).css;
    return [
        fs.readFileSync(nodeModule('bootstrap', 'dist', 'css', 'bootstrap.css'), 'utf8'),
        app,
        compileScss(path.join(compDir, 'widgets', 'inputs', 'input', 'input.scss')),
        compileScss(FILES.adminPanel),
        compileScss(FILES.list),
        compileScss(FILES.row),
    ].join('\n');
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

// :hover and :focus become data attributes and :read-only the readonly attribute: one class-level unit each, so the
// specificity is the one computed from the real selector text.
const stateSelector = (sel: string) => sel.
    replace(/:hover(?![-\w])/g, '[data-hover]').
    replace(/:focus(?![-\w])/g, '[data-focus]').
    replace(/:read-only(?![-\w])/g, '[readonly]');

type Entry = {selectors: Array<{text: string; match: string; spec: Spec}>; media: string[]; decls: Array<{prop: string; value: string; important: boolean; order: number}>};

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
            out.push({selectors: rule.selectors.map((s) => s.replace(/\s+/g, ' ').trim()).map((text) => ({text, match: stateSelector(text), spec: specificity(text)})), media, decls});
        }
    });
    return out;
}

function longhands(prop: string, value: string): Array<[string, string]> {
    if (prop === 'background') {
        const color = splitTop(value, ' ').find((t) => (/^(var\(|rgba?\(|hsla?\(|#)/).test(t) || ['transparent', 'inherit', 'white', 'black', 'currentcolor', 'none'].includes(t.toLowerCase()));
        return [['background-color', color === 'none' || !color ? 'transparent' : color]];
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
                ok = el.matches(sel.match);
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

const bg = (el: Element) => applied(el)['background-color'];
const isClear = (v?: string) => !v || ['transparent', 'none', 'inherit'].includes(v.toLowerCase());

// The inherited `color`: the nearest ancestor-or-self with a winning, non-inherit value.
function textColor(el: Element): Winner {
    for (let n: Element | null = el; n; n = n.parentElement) {
        const c = applied(n).color;
        if (c && !['inherit', 'unset'].includes(c.value.toLowerCase())) {
            return c;
        }
    }
    throw new Error('no color rule up to <html>');
}

// ---- colour ---------------------------------------------------------------------------------------------

type RGB = [number, number, number];
type Mode = 'light' | 'dark';
type ThemeColors = {centerChannelBg: string; centerChannelColor: string; buttonBg: string};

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

function modeToken(token: string, mode: Mode): string | undefined {
    for (const s of [`html[data-sp-theme="${mode}"]`, `html[data-sp-theme=${mode}]`]) {
        const d = declsFor(tokensCss, s).find((x) => x.prop === token);
        if (d) {
            return d.value;
        }
    }
    return undefined;
}

// A colour value as {rgb, alpha} in one built-in theme. Throws on anything it cannot resolve, so an unexpected
// value fails loudly instead of passing.
function resolve(value: string, t: ThemeColors, mode: Mode): {rgb: RGB; alpha: number} {
    const v = value.trim().toLowerCase();
    if (v === PANEL || v === 'var(--center-channel-bg)') {
        return {rgb: hexRgb(t.centerChannelBg), alpha: 1};
    }
    if (v === 'var(--center-channel-color)') {
        return {rgb: hexRgb(t.centerChannelColor), alpha: 1};
    }
    const rgbVar = (/^rgba\(var\(--(center-channel-color|button-bg)-rgb\),\s*([\d.]+)\)$/).exec(v);
    if (rgbVar) {
        return {rgb: hexRgb(rgbVar[1] === 'button-bg' ? t.buttonBg : t.centerChannelColor), alpha: Number(rgbVar[2])};
    }
    const token = (/^var\((--sp-[a-z0-9-]+)\)$/).exec(v);
    if (token) {
        const byMode = modeToken(token[1], mode);
        if (byMode && (/^#[0-9a-f]{6}$/i).test(byMode)) {
            return {rgb: hexRgb(byMode), alpha: 1};
        }
        const def = declsFor(tokensCss, ':root').find((d) => d.prop === token[1])?.value ?? '';
        const a = (/^rgba\(var\(--sp-text-base-rgb\),\s*([\d.]+)\)$/).exec(def);
        if (a || (/^rgb\(var\(--sp-text-base-rgb\)\)$/).test(def)) {
            return {rgb: hexRgb(t.centerChannelColor), alpha: a ? Number(a[1]) : 1};
        }
        if (v === APP_BG && byMode) {
            return {rgb: hexRgb(byMode), alpha: 1};
        }
        throw new Error(`cannot resolve token ${token[1]} (${def || byMode})`);
    }
    if ((/^#[0-9a-f]{3}([0-9a-f]{3})?$/).test(v)) {
        return {rgb: hexRgb(v), alpha: 1};
    }
    if (v === 'white') {
        return {rgb: [255, 255, 255], alpha: 1};
    }
    if (v === 'transparent' || v === 'none') {
        return {rgb: [0, 0, 0], alpha: 0};
    }
    const fn = (/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)$/).exec(v);
    if (fn) {
        return {rgb: [Number(fn[1]), Number(fn[2]), Number(fn[3])], alpha: fn[4] === undefined ? 1 : Number(fn[4])};
    }
    throw new Error(`cannot resolve colour "${value}"`);
}

const THEMES = (['sticky_pigeon_light', 'sticky_pigeon_dark'] as const).map((name) => {
    const t = Preferences.THEMES[name] as ThemeColors;
    return [name, t, (luminance(hexRgb(t.centerChannelBg)) < 0.5 ? 'dark' : 'light') as Mode] as const;
});

// The painted surface under el: every translucent background from el up to the first opaque one (the data-panel
// element counts as --sp-panel-bg when nothing of its own paints), composited bottom-up.
function surface(el: Element, t: ThemeColors, mode: Mode): RGB {
    const layers: Array<{rgb: RGB; alpha: number}> = [];
    for (let n: Element | null = el; n; n = n.parentElement) {
        const w = bg(n);
        if (!isClear(w?.value)) {
            const c = resolve(w.value, t, mode);
            layers.push(c);
            if (c.alpha === 1) {
                break;
            }
        }
        if (n.hasAttribute('data-panel')) {
            layers.push(resolve(PANEL, t, mode));
            break;
        }
    }
    const base = layers.pop();
    if (!base || base.alpha !== 1) {
        throw new Error('no opaque surface under the element');
    }
    return layers.reverse().reduce((acc, l) => over(l.rgb, l.alpha, acc), base.rgb);
}

function textOn(el: Element, t: ThemeColors, mode: Mode): {ratio: number; back: RGB} {
    const back = surface(el, t, mode);
    const fg = resolve(textColor(el).value, t, mode);
    const opacity = Number(applied(el).opacity?.value ?? 1);
    const ink = over(over(fg.rgb, fg.alpha, back), opacity, back);
    return {ratio: contrast(ink, back), back};
}

const TOKEN_BG = /^(var\(--sp-[a-z0-9-]+\)|rgba\(var\(--(center-channel-color|button-bg)-rgb\), [\d.]+\)|transparent)$/;
const TOKEN_FG = /^var\(--(sp-[a-z0-9-]+|center-channel-color)\)$/;

// ---- DOM --------------------------------------------------------------------------------------------------

function mount(html: string) {
    document.body.className = 'app__body';
    document.body.innerHTML = html;
}

const el = (k: string) => {
    const found = document.querySelector(`[data-k="${k}"]`);
    if (!found) {
        throw new Error(`${k} not mounted`);
    }
    return found;
};

// Menu.Container menuButton (as: 'div', class 'inputWithMenu') around the Input widget with readOnly, as rendered by
// system_users_column_toggler_menu and system_users_date_range_menu.
const menuInput = (wrap: string, legend: string, value: string, k: string) =>
    `<div class="${wrap}"><div class="inputWithMenu" role="button">` +
        '<div class="Input_container"><div class="Input_fieldset">' +
            `<label class="Input_legend">${legend}</label>` +
            `<div class="Input_wrapper"><input class="Input form-control medium" readonly value="${value}" data-k="${k}"></div>` +
        '</div></div>' +
    '</div></div>';

function mountConsoleInputs() {
    mount(
        '<div class="admin-console admin"><section class="AdminPanel" data-panel>' +
            menuInput('systemUsersColumnToggler', 'Columns', '3 selected', 'columns') +
            menuInput('systemUsersDateRangeMenu', 'Duration', 'All time', 'duration') +
        '</section></div>',
    );
}

const teamRow = (k: string) =>
    `<div class="TeamRow" data-testid="teamRow" data-k="${k}"><div class="TeamRow__row">` +
        '<div class="TeamRow__team-name"><div class="col-md-auto"><b>Team</b>' +
            '<div class="overflow--ellipsis text-nowrap TeamRow__team-description">About</div></div></div>' +
        `<span class="TeamRow__description"><a href="#" data-k="${k}-link">Invite Only</a></span>` +
        `<span class="TeamRow__description"><a href="#" class="warning" data-k="${k}-warning">Remove</a></span>` +
    '</div></div>';

function mountTeamList({empty = false}: {empty?: boolean} = {}) {
    const rows = empty ? '<div class="AbstractList__empty" data-k="empty">No teams</div>' : teamRow('odd') + teamRow('even');
    mount(
        '<div class="admin-console admin"><section class="AdminPanel" data-panel>' +
            '<div class="AbstractList" data-k="list">' +
                (empty ? '' : '<div class="AbstractList__header" data-k="header"><div class="AbstractList__header-label" data-k="header-label">Name</div></div>') +
                `<div class="AbstractList__body" data-k="body">${rows}</div>` +
                (empty ? '' : '<div class="AbstractList__footer" data-k="footer">' +
                    '<div class="counter" data-k="counter">1 - 2 of 2</div>' +
                    '<button class="btn btn-tertiary prev disabled" disabled data-k="prev">Prev</button>' +
                    '<button class="btn btn-tertiary next" data-k="next">Next</button>' +
                '</div>') +
            '</div>' +
        '</section></div>',
    );
}

afterEach(() => {
    document.body.innerHTML = '';
});

// =========================================================================================================

describe('3b.8.1 edge: console read-only value boxes (Columns, Duration)', () => {
    test.each(['columns', 'duration'])('%s: the winning background is .admin-console .form-control[readonly] -> --sp-hover', (k) => {
        mountConsoleInputs();
        const won = bg(el(k));
        expect(won.value).toBe('var(--sp-hover)');
        expect(won.selector).toBe('.admin-console .form-control[readonly]');
    });

    test.each(['columns', 'duration'])('%s: no selector with inputWithMenu paints its background', (k) => {
        mountConsoleInputs();
        expect(bg(el(k)).selector).not.toMatch(/inputWithMenu/);
    });

    describe.each(THEMES)('%s', (_name, t, mode) => {
        test.each(['columns', 'duration'])('%s: text is a token and reaches 4.5:1 on the painted surface', (k) => {
            mountConsoleInputs();
            expect(textColor(el(k)).value).toMatch(TOKEN_FG);
            expect(textOn(el(k), t, mode).ratio).toBeGreaterThanOrEqual(4.5);
        });

        if (mode === 'dark') {
            test.each(['columns', 'duration'])('%s: the painted surface is dark (luminance < 0.2), not white', (k) => {
                mountConsoleInputs();
                expect(luminance(surface(el(k), t, mode))).toBeLessThan(0.2);
            });
        }

        test.each([['focus', 'data-focus'], ['hover', 'data-hover'], ['focus+hover', 'data-focus data-hover']])('columns %s: background stays a token, text stays >= 4.5:1', (_s, attrs) => {
            mountConsoleInputs();
            const input = el('columns');
            attrs.split(' ').forEach((a) => input.setAttribute(a, ''));
            expect(bg(input).value).toMatch(TOKEN_BG);
            expect(textColor(input).value).toMatch(TOKEN_FG);
            const {ratio, back} = textOn(input, t, mode);
            expect(ratio).toBeGreaterThanOrEqual(4.5);
            if (mode === 'dark') {
                expect(luminance(back)).toBeLessThan(0.2);
            }
        });

        test('an inputWithMenu read-only box outside .admin-console falls back to a transparent box with readable text', () => {
            mount('<div class="settings-modal" data-panel>' + menuInput('filter', 'Filter', 'All', 'outside') + '</div>');
            const input = el('outside');
            const won = bg(input);
            expect(won.value).toMatch(TOKEN_BG);
            expect(won.value.toLowerCase()).not.toMatch(/white|#fff/);
            expect(textOn(input, t, mode).ratio).toBeGreaterThanOrEqual(4.5);
            if (mode === 'dark') {
                expect(luminance(surface(input, t, mode))).toBeLessThan(0.2);
            }
        });
    });

    test('an editable (not read-only) console input does not pick up the read-only --sp-hover fill', () => {
        mountConsoleInputs();
        const input = el('columns');
        input.removeAttribute('readonly');
        expect(bg(input).value).not.toBe('var(--sp-hover)');
    });
});

describe('3b.8.2 edge: Team Membership list cascade', () => {
    const WANT: Array<[string, string, string]> = [
        ['body', 'background-color', PANEL],
        ['footer', 'background-color', PANEL],
        ['odd', 'background-color', 'transparent'],
        ['header', 'border-bottom', 'solid 1px var(--sp-divider)'],
        ['footer', 'border-top', 'solid 1px var(--sp-divider)'],
        ['odd-link', 'color', 'var(--sp-text-caption)'],
        ['odd-warning', 'color', 'var(--sp-danger-text)'],
        ['counter', 'color', 'var(--sp-text-secondary)'],
        ['next', 'color', 'var(--sp-text-secondary)'],
    ];
    test.each(WANT)('%s wins %s: %s', (k, prop, want) => {
        mountTeamList();
        expect(applied(el(k))[prop]?.value).toBe(want);
    });

    test('the even row paints nothing of its own', () => {
        mountTeamList();
        expect(isClear(bg(el('even'))?.value)).toBe(true);
    });

    test('the link hover background is --sp-hover', () => {
        mountTeamList();
        el('odd-link').setAttribute('data-hover', '');
        expect(bg(el('odd-link')).value).toBe('var(--sp-hover)');
    });

    test('the empty state wins --sp-text-secondary on a transparent box', () => {
        mountTeamList({empty: true});
        expect(applied(el('empty')).color.value).toBe('var(--sp-text-secondary)');
        expect(bg(el('empty')).value).toBe('transparent');
    });

    describe.each(THEMES)('%s', (_name, t, mode) => {
        const TEXT = ['header-label', 'odd-link', 'odd-warning', 'even-link', 'even-warning', 'counter', 'next'];

        test.each(TEXT)('%s: colour is a token and reaches 4.5:1', (k) => {
            mountTeamList();
            expect(textColor(el(k)).value).toMatch(TOKEN_FG);
            expect(textOn(el(k), t, mode).ratio).toBeGreaterThanOrEqual(4.5);
        });

        test.each(['header', 'body', 'odd', 'even', 'footer', 'counter'])('%s: winning background is a token or transparent', (k) => {
            mountTeamList();
            const w = bg(el(k));
            expect(isClear(w?.value) || TOKEN_BG.test(w.value)).toBe(true);
        });

        if (mode === 'dark') {
            test.each(['body', 'odd', 'even', 'footer', 'odd-link', 'counter'])('%s: painted surface is dark (luminance < 0.2)', (k) => {
                mountTeamList();
                expect(luminance(surface(el(k), t, mode))).toBeLessThan(0.2);
            });
        }

        test.each(['odd-link', 'odd-warning', 'even-link'])('%s hover: --sp-hover over --sp-panel-bg keeps the text >= 4.5:1', (k) => {
            mountTeamList();
            el(k).setAttribute('data-hover', '');
            const {ratio, back} = textOn(el(k), t, mode);
            expect(ratio).toBeGreaterThanOrEqual(4.5);
            if (mode === 'dark') {
                expect(luminance(back)).toBeLessThan(0.2);
            }
        });

        test('empty state text reaches 4.5:1', () => {
            mountTeamList({empty: true});
            expect(textOn(el('empty'), t, mode).ratio).toBeGreaterThanOrEqual(4.5);
            if (mode === 'dark') {
                expect(luminance(surface(el('empty'), t, mode))).toBeLessThan(0.2);
            }
        });

        // Recorded: disabled 1.99:1 light, 2.54:1 dark (enabled 4.93:1 / 6.35:1). Disabled controls are exempt from
        // WCAG 1.4.3/1.4.11; the floor only guards against the glyph vanishing.
        test('disabled pager button is dimmed (opacity 0.5) but stays visible (>= 1.5:1)', () => {
            mountTeamList();
            const prev = el('prev');
            expect(applied(prev).opacity?.value).toBe('0.5');
            const {ratio} = textOn(prev, t, mode);
            expect(ratio).toBeLessThan(textOn(el('next'), t, mode).ratio);
            expect(ratio).toBeGreaterThanOrEqual(1.5);
        });
    });
});

describe('3b.8.1 / 3b.8.2 edge: compile safety', () => {
    test.each([['abstract_list', FILES.list], ['team_row', FILES.row], ['_inputs', FILES.inputs]])('%s compiles standalone with no Sass leftovers', (_n, file) => {
        const src = fs.readFileSync(file, 'utf8');
        expect(src).not.toMatch(/@use\b/);
        expect(src).not.toMatch(/\b(variables|functions)\./);
        expect(src).not.toMatch(/\$[a-z]/i);
        const css = compileScss(file);
        expect(css).not.toMatch(/alpha-color\(/);
        expect(css).not.toMatch(/\$|variables\.|functions\./);
    });

    test('no rgba(0, 0, 0, ...) or white is left in the team list output', () => {
        const css = compileScss(FILES.list) + compileScss(FILES.row);
        expect(css).not.toMatch(/rgba?\(\s*0\s*,\s*0\s*,\s*0/);
        expect(css).not.toMatch(/#fff\b|#ffffff\b|\bwhite\b/i);
    });

    test('.inputWithMenu rules in the app stylesheet set no background and no white', () => {
        const inputWithMenu = bundle.filter((e) => e.selectors.some((s) => s.text.includes('inputWithMenu')));
        expect(inputWithMenu.length).toBeGreaterThan(0);
        for (const e of inputWithMenu) {
            for (const d of e.decls) {
                expect(d.prop).not.toMatch(/^background/);
                expect(d.value.toLowerCase()).not.toMatch(/#fff\b|#ffffff\b|\bwhite\b/);
            }
        }
    });
});

describe('3b.8.2 edge: consumers of the team_list sheets', () => {
    const files = (fs.readdirSync(srcDir, {recursive: true}) as string[]).
        filter((f) => (/\.(tsx?|scss)$/).test(f) && !(/\.test\.tsx?$/).test(f)).
        map((f) => path.join(srcDir, f));

    test('abstract_list.scss and team_row.scss are imported only by their own components', () => {
        const importers = files.filter((f) => (/abstract_list\.scss|team_row\.scss/).test(fs.readFileSync(f, 'utf8'))).
            map((f) => path.relative(listDir, f).replace(/\\/g, '/')).sort();
        expect(importers).toEqual(['abstract_list.tsx', 'team_row.tsx']);
    });

    test('every selector in the two sheets is scoped to .AbstractList, .TeamRow or the .SystemUserDetail page', () => {
        const sels: string[] = [];
        for (const file of [FILES.list, FILES.row]) {
            postcss.parse(compileScss(file)).walkRules((r: Rule) => {
                sels.push(...r.selectors);
            });
        }
        expect(sels.filter((s) => !(/^\.(AbstractList|TeamRow|SystemUserDetail )/).test(s.trim()))).toEqual([]);
    });

    test('the other sheet reusing .AbstractList (admin_panel.scss) still compiles and only sets padding on it', () => {
        const others = files.filter((f) => f.endsWith('.scss') && !f.startsWith(listDir) && (/\.AbstractList\b/).test(fs.readFileSync(f, 'utf8'))).
            map((f) => path.relative(srcDir, f).replace(/\\/g, '/'));
        expect(others).toEqual(['components/widgets/admin_console/admin_panel.scss']);
        const props = new Set<string>();
        postcss.parse(compileScss(FILES.adminPanel)).walkRules((r: Rule) => {
            if (r.selectors.some((s) => (/\.AbstractList\b/).test(s))) {
                r.walkDecls((d) => {
                    props.add(d.prop);
                });
            }
        });
        expect([...props]).toEqual(['padding']);
    });
});
