// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Root, Rule} from 'postcss';

import Preferences from 'mattermost-redux/constants/preferences';

import {compileScss, declsFor} from './sp_scss_test_utils';

// 3b.7.10 edge cases (ADR-053, ADR-067: --sp-link is the text/icon accent).
// 1. Var chains: every var the diff touches resolves to a concrete colour in :root and in each html[data-sp-theme]
//    block of _sp_tokens.scss, with no reference cycle.
// 2. -rgb twins equal their hex var, so the flash never shows two blues.
// 3. Contrast of the flash link colour (rest and 10% darker hover) on the flash --center-channel-bg.
// 4. Anchor cascade: bootstrap.css plus every sass module in styles.scss order, compiled with source maps so a
//    winning rule can be reported as file:line; the winner is picked by !important, specificity and source order.
// 5. Leftover Mattermost blues, recorded as findings for 3b.7.29.
// No test reads git: CI uses a shallow clone.

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const varsFile = path.join(sassDir, 'base', '_css_variables.scss');
const typographyFile = path.join(sassDir, 'base', '_typography.scss');
const tokensFile = path.join(sassDir, 'base', '_sp_tokens.scss');
const variablesFile = path.join(sassDir, 'utils', '_variables.scss');

const OLD_BLUES = ['#166de0', '#1c58d9', '#1e325c', '#2389d7'];
const SP_BLUE = '#205dc2';
const SP_BLUE_RGB = '32, 93, 194';
const FLOOR = 4.5;

// ---- colour maths ---------------------------------------------------------------------------------

type RGB = [number, number, number];

function parseColour(value: string): RGB {
    const v = value.trim().toLowerCase();
    let m = (/^#([0-9a-f]{3})$/).exec(v);
    if (m) {
        return m[1].split('').map((c) => parseInt(c + c, 16)) as RGB;
    }
    m = (/^#([0-9a-f]{6})$/).exec(v);
    if (m) {
        return [0, 2, 4].map((i) => parseInt(m![1].substring(i, i + 2), 16)) as RGB;
    }
    m = (/^(?:rgb\()?\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)?$/).exec(v);
    if (m) {
        return [Number(m[1]), Number(m[2]), Number(m[3])];
    }
    throw new Error(`not a concrete colour: "${value}"`);
}

function luminance(c: RGB): number {
    const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
    return (0.2126 * r) + (0.7152 * g) + (0.0722 * b);
}

function contrast(a: RGB, b: RGB): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

// color-mix(in srgb, C, black P%) is a straight per-channel mix in gamma-encoded sRGB.
const mixBlack = (c: RGB, pct: number): RGB => c.map((v) => v * (1 - (pct / 100))) as RGB;

// ---- custom-property graph ------------------------------------------------------------------------

type Env = Record<string, string>;

function varsOf(css: string, selector: string): Env {
    const out: Env = {};
    for (const d of declsFor(css, selector)) {
        if (d.prop.startsWith('--')) {
            out[d.prop] = d.value.trim();
        }
    }
    return out;
}

const varsCss = compileScss(varsFile);
const tokensCss = compileScss(tokensFile);
const flashRoot = varsOf(varsCss, ':root');

// base/_module.scss loads _css_variables before _sp_tokens, so a later :root wins a shared name.
const rootEnv: Env = {...flashRoot, ...varsOf(tokensCss, ':root')};
const THEME_BLOCKS = ['light', 'dark', 'custom-light', 'custom-dark'].map((t) => `html[data-sp-theme=${t}]`);
const ENVS: Array<[string, Env]> = [
    [':root', rootEnv],
    ...THEME_BLOCKS.map((sel): [string, Env] => [sel, {...rootEnv, ...varsOf(tokensCss, sel)}]),
];

const VAR_RE = /var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*))?\)/;

class CycleError extends Error {}

// Substitutes var() references until none are left. Throws CycleError on a cycle; an undefined var with no
// fallback becomes UNDEFINED(--name) unless strict.
function resolve(name: string, env: Env, strict = true, stack: string[] = []): string {
    if (stack.includes(name)) {
        throw new CycleError([...stack, name].join(' -> '));
    }
    if (!(name in env)) {
        if (strict) {
            throw new Error(`${name} undefined (chain ${[...stack, name].join(' -> ')})`);
        }
        return `UNDEFINED(${name})`;
    }
    let v = env[name];
    for (let m = VAR_RE.exec(v); m; m = VAR_RE.exec(v)) {
        const ref = m[1];
        const sub = (ref in env || m[2] === undefined) ? resolve(ref, env, strict, [...stack, name]) : m[2].trim();
        v = v.slice(0, m.index) + sub + v.slice(m.index + m[0].length);
    }
    return v;
}

// rgb(var(--x-rgb)) collapses to the triplet once --x-rgb is substituted.
const concrete = (name: string, env: Env) => resolve(name, env).replace(/^rgb\((\d+,\s*\d+,\s*\d+)\)$/, '$1');

// Every var name a chain visits, in order.
function chain(name: string, env: Env, seen: string[] = []): string[] {
    if (seen.includes(name) || !(name in env)) {
        return [...seen, name];
    }
    const refs = [...env[name].matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]);
    let out = [...seen, name];
    for (const r of refs) {
        out = chain(r, env, out);
    }
    return out;
}

const TOUCHED = [
    '--button-bg', '--link-color', '--mention-highlight-link', '--denim-button-bg', '--title-color-indigo-500',
    '--button-bg-rgb', '--link-color-rgb', '--mention-highlight-link-rgb', '--denim-button-bg-rgb', '--title-color-indigo-500-rgb',
    '--sp-link', '--sp-text-caption',
];

describe('resolve() helper', () => {
    test('detects a direct and an indirect cycle', () => {
        expect(() => resolve('--a', {'--a': 'var(--a)'})).toThrow(CycleError);
        expect(() => resolve('--a', {'--a': 'var(--b)', '--b': 'var(--c)', '--c': 'var(--a)'})).toThrow(CycleError);
    });

    test('an undefined var throws when strict and uses the fallback when given', () => {
        expect(() => resolve('--a', {'--a': 'var(--nope)'})).toThrow(/--nope undefined/);
        expect(resolve('--a', {'--a': 'var(--nope, #fff)'})).toBe('#fff');
    });

    test('a diamond (two refs to one var) is not a cycle', () => {
        expect(resolve('--a', {'--a': 'color-mix(in srgb, var(--b), var(--b))', '--b': '#000'})).toBe('color-mix(in srgb, #000, #000)');
    });
});

describe('var chains touched by the diff resolve without a cycle', () => {
    describe.each(ENVS)('%s', (_label, env) => {
        test.each(TOUCHED)('%s resolves to a concrete value', (name) => {
            const v = concrete(name, env);
            expect(v).not.toMatch(/var\(|UNDEFINED/);
            expect(() => parseColour(v)).not.toThrow();
        });

        test('--denim-button-bg -> --sp-link -> --link-color never leads back to --denim-button-bg', () => {
            const c = chain('--denim-button-bg', env);
            expect(c.slice(0, 3)).toEqual(['--denim-button-bg', '--sp-link', '--link-color']);
            expect(c.filter((n) => n === '--denim-button-bg')).toHaveLength(1);
            expect(concrete('--denim-button-bg', env)).toBe(SP_BLUE);
        });

        test('--title-color-indigo-500 -> --sp-text-caption -> --sp-text-base-rgb -> --center-channel-color-rgb', () => {
            expect(chain('--title-color-indigo-500', env)).toEqual(['--title-color-indigo-500', '--sp-text-caption', '--sp-text-base-rgb', '--center-channel-color-rgb']);
            expect(concrete('--title-color-indigo-500', env)).toBe('61, 60, 64');
        });

        test('no var anywhere in the merged sheet is part of a cycle', () => {
            const cycles: string[] = [];
            for (const name of Object.keys(env)) {
                try {
                    resolve(name, env, false);
                } catch (e) {
                    if (e instanceof CycleError) {
                        cycles.push(e.message);
                    } else {
                        throw e;
                    }
                }
            }
            expect(cycles).toEqual([]);
        });

        test('the anchor hover colour resolves to the flash blue mixed with black', () => {
            const hover = 'color-mix(in srgb, var(--sp-link), black 10%)';
            const v = hover.replace('var(--sp-link)', concrete('--sp-link', env));
            expect(v).toBe(`color-mix(in srgb, ${SP_BLUE}, black 10%)`);
        });
    });

    test('_sp_tokens theme blocks do not redefine --sp-link or --sp-text-caption (one chain for all themes)', () => {
        for (const sel of THEME_BLOCKS) {
            const block = varsOf(tokensCss, sel);
            expect(Object.keys(block).length).toBeGreaterThan(0);
            expect(block['--sp-link']).toBeUndefined();
            expect(block['--sp-text-caption']).toBeUndefined();
        }
    });

    test('_sp_tokens :root does not redefine a var from the flash block', () => {
        const tokensRoot = varsOf(tokensCss, ':root');
        expect(TOUCHED.filter((n) => n in flashRoot && n in tokensRoot)).toEqual([]);
    });
});

describe('-rgb twins match their hex var', () => {
    test.each([
        ['--button-bg'],
        ['--link-color'],
        ['--mention-highlight-link'],
        ['--denim-button-bg'],
        ['--title-color-indigo-500'],
    ])('%s', (name) => {
        expect(parseColour(concrete(`${name}-rgb`, rootEnv))).toEqual(parseColour(concrete(name, rootEnv)));
    });

    test('every SP-blue twin is exactly 32, 93, 194 (no stray spacing or channel order)', () => {
        for (const n of ['--button-bg-rgb', '--link-color-rgb', '--denim-button-bg-rgb']) {
            expect(flashRoot[n]).toBe(SP_BLUE_RGB);
        }
    });

    test('--mention-highlight-link-rgb is exactly 0, 0, 0 and equals mentionHighlightLink of Sticky Pigeon light', () => {
        expect(flashRoot['--mention-highlight-link-rgb']).toBe('0, 0, 0');
        expect(parseColour(flashRoot['--mention-highlight-link-rgb'])).toEqual(parseColour(Preferences.THEMES.sticky_pigeon_light.mentionHighlightLink));
    });

    test('parseColour boundaries: 3-digit hex, 6-digit hex, rgb(), bare triplet; rejects var() and junk', () => {
        expect(parseColour('#fff')).toEqual([255, 255, 255]);
        expect(parseColour('#205DC2')).toEqual([32, 93, 194]);
        expect(parseColour('rgb(32, 93, 194)')).toEqual([32, 93, 194]);
        expect(parseColour('32,93,194')).toEqual([32, 93, 194]);
        expect(() => parseColour('var(--sp-link)')).toThrow();
        expect(() => parseColour('')).toThrow();
    });

    // Pre-existing (not in this diff): twins that already disagree with their hex var.
    const preexisting = Object.keys(flashRoot).
        filter((n) => n.endsWith('-rgb') && !TOUCHED.includes(n) && n.replace(/-rgb$/, '') in flashRoot).
        filter((n) => {
            try {
                return parseColour(concrete(n, rootEnv)).join() !== parseColour(concrete(n.replace(/-rgb$/, ''), rootEnv)).join();
            } catch {
                return false;
            }
        });
    for (const n of preexisting) {
        test.todo(`FINDING (pre-existing, out of 3b.7.10 scope): ${n} is ${flashRoot[n]} but ${n.replace(/-rgb$/, '')} is ${flashRoot[n.replace(/-rgb$/, '')]} (_css_variables.scss)`);
    }
});

describe('contrast before the theme applies', () => {
    const bg = parseColour(concrete('--center-channel-bg', rootEnv));
    const rest = parseColour(concrete('--sp-link', rootEnv));
    const hover = mixBlack(rest, 10);

    test('contrast() boundaries: 21:1, 1:1, and either side of 4.5 (#767676 passes, #777777 fails)', () => {
        expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 5);
        expect(contrast(bg, bg)).toBe(1);
        expect(contrast(parseColour('#767676'), [255, 255, 255])).toBeGreaterThanOrEqual(FLOOR);
        expect(contrast(parseColour('#777777'), [255, 255, 255])).toBeLessThan(FLOOR);
    });

    test('the flash :root --center-channel-bg is white', () => {
        expect(bg).toEqual([255, 255, 255]);
    });

    test(`rest ${SP_BLUE} on --center-channel-bg is >= ${FLOOR}:1`, () => {
        expect(contrast(rest, bg)).toBeGreaterThanOrEqual(FLOOR);
    });

    test(`hover (10% black) on --center-channel-bg is >= ${FLOOR}:1`, () => {
        expect(contrast(hover, bg)).toBeGreaterThanOrEqual(FLOOR);
    });

    test('hover is visibly different from rest (darker, luminance ratio >= 1.1, each channel moved)', () => {
        expect(luminance(hover)).toBeLessThan(luminance(rest));
        expect(contrast(hover, rest)).toBeGreaterThanOrEqual(1.1);
        hover.forEach((v, i) => expect(Math.round(v)).not.toBe(rest[i]));
    });

    test('the flash link and button blue equal the Sticky Pigeon light theme, so applyTheme causes no shift', () => {
        const t = Preferences.THEMES.sticky_pigeon_light;
        expect(flashRoot['--link-color']).toBe(t.linkColor.toLowerCase());
        expect(flashRoot['--button-bg']).toBe(t.buttonBg.toLowerCase());
        expect(parseColour(flashRoot['--center-channel-bg'])).toEqual(parseColour(t.centerChannelBg));
    });

    // Fix round 1: --mention-highlight-link follows Sticky Pigeon light (#000000), not the SP blue.
    test('flash --mention-highlight-link equals mentionHighlightLink of the Sticky Pigeon light theme', () => {
        const mhl = Preferences.THEMES.sticky_pigeon_light.mentionHighlightLink;
        expect(flashRoot['--mention-highlight-link']).toBe(mhl.toLowerCase());
        expect(parseColour(flashRoot['--mention-highlight-link'])).toEqual(parseColour(mhl));
        expect(flashRoot['--mention-highlight-link']).toBe('#000000');
    });

    test(`mention-highlight link on the flash --mention-highlight-bg is >= ${FLOOR}:1`, () => {
        const fg = parseColour(concrete('--mention-highlight-link', rootEnv));
        expect(contrast(fg, parseColour(concrete('--mention-highlight-bg', rootEnv)))).toBeGreaterThanOrEqual(FLOOR);
    });

    test(`mention-highlight link on Sticky Pigeon light mentionHighlightBg is >= ${FLOOR}:1 (after applyTheme)`, () => {
        const t = Preferences.THEMES.sticky_pigeon_light;
        expect(contrast(parseColour(t.mentionHighlightLink), parseColour(t.mentionHighlightBg))).toBeGreaterThanOrEqual(FLOOR);
    });
});

// ---- full-sheet anchor cascade --------------------------------------------------------------------

function loadSass() {
    const entry = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', 'sass', 'sass.node.js')).find((c) => fs.existsSync(c));
    if (!entry) {
        throw new Error('sass.node.js not found');
    }
    return require(entry);
}

function vendorFile(rel: string): string {
    const file = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', rel)).find((f) => fs.existsSync(f));
    if (!file) {
        throw new Error(`${rel} not found`);
    }
    return file;
}

const sass = loadSass();
const MODULES = ['utils', 'base', 'routes', 'layout', 'components', 'responsive', 'widgets', 'admin_console_base'];

// styles.scss order: bootstrap, then each module. Parsed with the sass source map so each rule knows its scss file:line.
const SHEETS: Root[] = [
    postcss.parse(fs.readFileSync(vendorFile(path.join('bootstrap', 'dist', 'css', 'bootstrap.css')), 'utf8'), {from: 'bootstrap.css'}),
    ...MODULES.map((m) => {
        const r = sass.compile(path.join(sassDir, m, '_module.scss'), {loadPaths: [sassDir, srcDir], quietDeps: true, logger: sass.Logger.silent, sourceMap: true});
        return postcss.parse(r.css, {from: `${m}.css`, map: {prev: r.sourceMap}});
    }),
];

function where(rule: Rule): string {
    const start = rule.source?.start;
    if (!start) {
        return '?';
    }
    const o = rule.source!.input.origin(start.line, start.column);
    if (o && o.file) {
        return `${path.relative(channelsRoot, o.file).replace(/\\/g, '/')}:${o.line}`;
    }
    return `${rule.source!.input.from ? path.basename(rule.source!.input.from) : '?'}:${start.line}`;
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
        } else if ((/[a-zA-Z*]/).test(ch)) {
            if (ch !== '*') {
                sp[2]++;
            }
            i = ch === '*' ? i + 1 : skipIdent(sel, i);
        } else {
            i++;
        }
    }
    return sp;
}

// :hover/:focus become .is-hover/.is-focus so a state can be forced with a class. Pseudo-elements never match.
function safeMatches(el: Element, sel: string): boolean {
    if ((/::?(before|after|placeholder|-webkit-|-moz-|selection)/).test(sel)) {
        return false;
    }
    try {
        return el.matches(sel.replace(/:(hover|focus|focus-visible|focus-within|active|visited|link)(?![\w-])/g, (_m, s: string) => ((s === 'visited' || s === 'link') ? '' : `.is-${s}`)));
    } catch {
        return false;
    }
}

// A 1280px-wide screen: drop print-only, @supports and @keyframes, and width queries that exclude 1280.
function mediaOn(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if (p.type !== 'atrule') {
            continue;
        }
        const at = p as AtRule;
        if (at.name.endsWith('keyframes') || at.name === 'supports') {
            return false;
        }
        if (at.name !== 'media') {
            continue;
        }
        if ((/\bprint\b/).test(at.params) && !(/\bscreen\b/).test(at.params)) {
            return false;
        }
        const min = (/min-width:\s*(\d+)px/).exec(at.params);
        const max = (/max-width:\s*(\d+)px/).exec(at.params);
        if ((min && Number(min[1]) > 1280) || (max && Number(max[1]) < 1280)) {
            return false;
        }
    }
    return true;
}

type Hit = {value: string; selector: string; at: string; spec: Spec; order: number; important: boolean};

// Every rule in sheet order; the index is the source order.
const RULES: Rule[] = [];
for (const sheet of SHEETS) {
    sheet.walkRules((rule) => {
        RULES.push(rule);
    });
}

function hits(el: Element): Hit[] {
    const out: Hit[] = [];
    RULES.forEach((rule, order) => {
        if (!mediaOn(rule)) {
            return;
        }
        const matching = rule.selectors.filter((s) => safeMatches(el, s));
        if (matching.length === 0) {
            return;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop() as Spec;
        rule.each((d) => {
            if (d.type === 'decl' && d.prop === 'color') {
                out.push({value: d.value.trim(), selector: rule.selector, at: where(rule), spec, order, important: Boolean(d.important)});
            }
        });
    });
    return out.sort((a, b) => (Number(a.important) - Number(b.important)) || cmpSpec(a.spec, b.spec) || (a.order - b.order));
}

function mount(html: string): HTMLElement {
    document.body.innerHTML = html;
    const el = document.getElementById('target');
    if (!el) {
        throw new Error('no #target');
    }
    return el;
}

function painted(html: string, state = ''): Hit {
    const el = mount(html);
    if (state) {
        el.classList.add(`is-${state}`);
    }
    const h = hits(el).pop();
    if (!h) {
        throw new Error('no colour rule on the anchor');
    }
    return h;
}

const isLiteral = (v: string) => (/#[0-9a-f]{3,8}\b|\b(rgba?|hsla?)\(\s*[\d.]/i).test(v) && !(/var\(/).test(v);
const usesSpLink = (v: string) => (/var\(--sp-link\)/).test(v);

// Markup from post_message_view / rhs_root_post / generic modal, reduced to the class chain.
const A = (cls = '') => `<a id="target" href="#"${cls ? ` class="${cls}"` : ''}>link</a>`;
const CONTEXTS: Array<[string, (inner: string) => string]> = [
    ['body', (inner) => inner],
    ['post text', (inner) => `<div class="app__body"><div id="post-list"><div class="post"><div class="post__content"><div class="post__body"><div class="post-message"><div class="post-message__text"><p>${inner}</p></div></div></div></div></div></div></div>`],
    ['RHS', (inner) => `<div class="app__body"><div id="sidebar-right" class="sidebar--right"><div class="sidebar-right__body"><div class="post-right__container"><div class="post post-right-root"><div class="post__body"><div class="post-message__text"><p>${inner}</p></div></div></div></div></div></div></div>`],
    ['modal', (inner) => `<div class="app__body"><div class="modal fade in"><div class="modal-dialog"><div class="modal-content"><div class="modal-body"><p>${inner}</p></div></div></div></div></div>`],
];

const HOVER = 'color-mix(in srgb, var(--sp-link), black 10%)';
const TYPO_SPEC: Spec = [0, 0, 1];
const describeHit = (h: Hit) => `${h.selector} { color: ${h.value} } at ${h.at}`;

describe('anchor cascade (full sheet)', () => {
    test('harness: the _typography.scss a rules are in the cascade for a bare anchor', () => {
        const all = hits(mount(A()));
        expect(all.some((h) => h.selector === 'a' && h.value === 'var(--sp-link)' && h.at.startsWith('src/sass/base/_typography.scss'))).toBe(true);
        const hov = mount(A());
        hov.classList.add('is-hover');
        expect(hits(hov).some((h) => h.value === HOVER && h.at.startsWith('src/sass/base/_typography.scss'))).toBe(true);
    });

    test('harness: specificity of a, a:hover, .btn.btn-primary', () => {
        expect(specificity('a')).toEqual([0, 0, 1]);
        expect(specificity('a:hover')).toEqual([0, 1, 1]);
        expect(specificity('.btn.btn-primary')).toEqual([0, 2, 0]);
        expect(specificity('#sidebar-right a')).toEqual([1, 0, 1]);
    });

    // A rule that is not more specific than `a` must not win (an equal-specificity rule later in the sheet would).
    describe.each(CONTEXTS)('bare <a> in %s', (_name, wrap) => {
        test.each([
            ['rest', '', 'var(--sp-link)'],
            ['hover', 'hover', HOVER],
            ['focus', 'focus', HOVER],
        ])('%s paints the --sp-link value unless a more specific rule wins', (_s, state, want) => {
            const h = painted(wrap(A()), state);
            const stateSpec: Spec = state ? [0, 1, 1] : TYPO_SPEC;
            if (cmpSpec(h.spec, stateSpec) > 0 || h.important) {
                return; // a more specific existing rule wins; reported as a todo below when it is a literal
            }
            expect(describeHit(h)).toBe(describeHit({...h, value: want}));
            expect(h.value).toBe(want);
        });
    });

    // Markdown output in posts and the RHS: <a class="theme markdown__link">.
    describe.each(CONTEXTS.filter(([n]) => n === 'post text' || n === 'RHS'))('markdown link in %s', (_name, wrap) => {
        test('rest uses --sp-link unless a more specific rule wins', () => {
            const h = painted(wrap(A('theme markdown__link')));
            if (cmpSpec(h.spec, TYPO_SPEC) > 0 || h.important) {
                return;
            }
            expect(describeHit(h)).toBe(describeHit({...h, value: 'var(--sp-link)'}));
        });
    });

    // Findings: more specific rules that override the anchor with a non-token literal.
    const overrides = new Map<string, string>();
    for (const [ctx, wrap] of CONTEXTS) {
        for (const cls of ['', 'theme markdown__link']) {
            for (const state of ['', 'hover', 'focus']) {
                const h = painted(wrap(A(cls)), state);
                const stateSpec: Spec = state ? [0, 1, 1] : TYPO_SPEC;
                if ((cmpSpec(h.spec, stateSpec) > 0 || h.important) && !usesSpLink(h.value) && isLiteral(h.value)) {
                    overrides.set(h.at, `${describeHit(h)} (seen on ${cls || 'bare'} <a> ${state || 'rest'} in ${ctx})`);
                }
            }
        }
    }
    for (const [, msg] of overrides) {
        test.todo(`FINDING: more specific literal overrides --sp-link: ${msg}`);
    }

    describe.each(CONTEXTS)('<a class="btn btn-primary"> in %s', (_name, wrap) => {
        test.each(['', 'hover', 'focus'])('state "%s" keeps the button text colour, not the link colour', (state) => {
            const a = painted(wrap(A('btn btn-primary')), state);
            const b = painted(wrap('<button id="target" class="btn btn-primary">x</button>'), state);
            expect(a.value).not.toMatch(/--sp-link|--link-color/);
            expect(a.value).not.toBe(HOVER);
            expect(a.value).toBe(b.value);
        });
    });
});

describe('leftover Mattermost blues', () => {
    test('the old blues are absent from both files, in hex and in rgb() form, outside .color--link', () => {
        const rgbForms = OLD_BLUES.map((h) => parseColour(h)).map((c) => new RegExp(`rgba?\\(\\s*${c[0]}\\s*,\\s*${c[1]}\\s*,\\s*${c[2]}\\b`));
        for (const file of [varsFile, typographyFile]) {
            const src = fs.readFileSync(file, 'utf8');
            const root = postcss.parse(compileScss(file));
            root.walkRules((rule) => {
                if (rule.selectors.some((s) => s.startsWith('.color--link'))) {
                    return;
                }
                const body = rule.toString().toLowerCase();
                for (const h of OLD_BLUES) {
                    expect(body).not.toContain(h);
                }
                for (const re of rgbForms) {
                    expect(body).not.toMatch(re);
                }
            });
            for (const h of OLD_BLUES) {
                expect(src.toLowerCase()).not.toContain(h);
            }
        }
    });

    test('no $primary-color or $link-color reference remains in _css_variables.scss or in the a rule of _typography.scss', () => {
        expect(fs.readFileSync(varsFile, 'utf8')).not.toMatch(/\$(primary-color|link-color)/);
        const typo = fs.readFileSync(typographyFile, 'utf8');
        const aBlock = (/^a \{[\s\S]*?^\}/m).exec(typo);
        expect(aBlock).not.toBeNull();
        expect(aBlock![0]).not.toMatch(/\$|#[0-9a-f]{3,6}\b/i);
    });

    const typoLines = fs.readFileSync(typographyFile, 'utf8').split('\n');
    const colorLinkLine = typoLines.findIndex((l) => (/variables\.\$link-color/).test(l));
    if (colorLinkLine >= 0) {
        test.todo(`FINDING (3b.7.29): .color--link still uses variables.$link-color (#2389d7, compiled as rgb(35, 137, 215)) at src/sass/base/_typography.scss:${colorLinkLine + 1}`);
    }
    const varLines = fs.readFileSync(variablesFile, 'utf8').split('\n');
    varLines.forEach((l, i) => {
        if ((/^\$(primary-color|link-color)\s*:/).test(l)) {
            test.todo(`FINDING (3b.7.29): src/sass/utils/_variables.scss:${i + 1} still defines ${l.trim()}`);
        }
    });
});
