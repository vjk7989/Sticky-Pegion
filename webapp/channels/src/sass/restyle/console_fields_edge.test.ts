// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Root, Rule} from 'postcss';

import {compileScss} from './sp_scss_test_utils';

// 3b.7.2 edge cases (ADR-053): System Console .form-control and the data grid, checked on compiled CSS.
// The cascade tests load bootstrap.css and every sass module in styles.scss order, mount the console markup in
// jsdom and resolve the winning declaration by !important, specificity and source order. jsdom has no real
// :focus/:hover/:focus-visible, so they become .is-focus/.is-hover/.is-focus-visible (same specificity).

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const consolePath = path.join(sassDir, 'routes', '_admin-console.scss');
const gridPath = path.join(srcDir, 'components', 'admin_console', 'data_grid', 'data_grid.scss');

function vendorFile(rel: string): string {
    const file = [channelsRoot, webappRoot].map((d) => path.join(d, 'node_modules', rel)).find((f) => fs.existsSync(f));
    if (!file) {
        throw new Error(`${rel} not found`);
    }
    return file;
}

const bootstrapCss = fs.readFileSync(vendorFile(path.join('bootstrap', 'dist', 'css', 'bootstrap.css')), 'utf8');

// styles.scss: bootstrap, then meta.load-css of each module in this order.
const MODULES = ['utils', 'base', 'routes', 'layout', 'components', 'responsive', 'widgets', 'admin_console_base'];
const moduleCss = MODULES.map((m) => compileScss(path.join(sassDir, m, '_module.scss')));
const SOURCE: Root = postcss.parse([bootstrapCss, ...moduleCss].join('\n'));

const consoleCss = compileScss(consolePath);
const gridCss = compileScss(gridPath);
const gridSrc = fs.readFileSync(gridPath, 'utf8');

// ---- specificity -----------------------------------------------------------------------------------------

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

// ---- cascade ---------------------------------------------------------------------------------------------

const toStateClasses = (sel: string) => sel.
    replace(/:focus-visible(?![\w-])/g, '.is-focus-visible').
    replace(/:focus(?![\w-])/g, '.is-focus').
    replace(/:hover(?![\w-])/g, '.is-hover');

function safeMatches(el: Element, sel: string): boolean {
    try {
        return el.matches(sel);
    } catch {
        return false;
    }
}

// Desktop screen, 1280px wide: print and narrow media queries are off.
function mediaOn(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if (p.type !== 'atrule') {
            continue;
        }
        const at = p as AtRule;
        if (at.name === 'keyframes' || at.name.endsWith('keyframes') || at.name === 'supports') {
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

type Hit = {prop: string; value: string; selector: string; spec: Spec; order: number; important: boolean};

const LONGHAND_SOURCES: Record<string, string[]> = {
    'background-color': ['background', 'background-color'],
    'border-color': ['border', 'border-color'],
    'box-shadow': ['box-shadow'],
    color: ['color'],
    height: ['height'],
};

function hits(el: Element, prop: string): Hit[] {
    const props = LONGHAND_SOURCES[prop] ?? [prop];
    const out: Hit[] = [];
    let order = 0;
    SOURCE.walkRules((rule) => {
        order++;
        if (!mediaOn(rule)) {
            return;
        }
        const matching = rule.selectors.filter((s) => safeMatches(el, toStateClasses(s)));
        if (matching.length === 0) {
            return;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop() as Spec;
        rule.each((d) => {
            if (d.type === 'decl' && props.includes(d.prop)) {
                out.push({prop: d.prop, value: d.value.replace(/\s*!important$/, ''), selector: rule.selector, spec, order, important: Boolean(d.important)});
            }
        });
    });
    return out;
}

function winner(el: Element, prop: string): Hit | undefined {
    return hits(el, prop).sort((a, b) => (Number(a.important) - Number(b.important)) || cmpSpec(a.spec, b.spec) || (a.order - b.order)).pop();
}

function mount(html: string): Element {
    document.body.className = 'app__body';
    document.body.innerHTML = html;
    const el = document.getElementById('t');
    if (!el) {
        throw new Error('no #t');
    }
    return el;
}

const field = (cls = '', attrs = '', wrapper = '') =>
    mount(`<div class="admin-console"><div class="form-group ${wrapper}"><input id="t" class="form-control ${cls}" ${attrs}></div></div>`);

const LITERAL_COLOUR = /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?)\(\s*(?!var\()|\b(white|black|gray|grey|silver)\b/i;

// ---- A1: compiled specificity of the console rule --------------------------------------------------------

describe('console .form-control specificity (compiled)', () => {
    const consoleRules: Rule[] = [];
    postcss.parse(consoleCss).walkRules((r) => {
        if (r.selectors.includes('.admin-console .form-control')) {
            consoleRules.push(r);
        }
    });

    test('compiles to exactly one `.admin-console .form-control` base rule', () => {
        expect(consoleRules).toHaveLength(1);
    });

    test('beats Bootstrap `.form-control` (0,1,0) and ties `.app__body .form-control` (0,2,0)', () => {
        const own = specificity('.admin-console .form-control');
        expect(own).toEqual([0, 2, 0]);
        expect(cmpSpec(own, specificity('.form-control'))).toBeGreaterThan(0);
        expect(cmpSpec(own, specificity('.app__body .form-control'))).toBe(0);
    });

    test('where the tie with `.app__body .form-control` is lost on source order, the later rule sets the same values', () => {
        // routes/ loads before components/, so _forms.scss wins ties. It must not set a different value.
        const el = field();
        for (const [prop, want] of [
            ['background-color', 'transparent'],
            ['color', 'var(--sp-text-caption)'],
        ] as const) {
            const tied = hits(el, prop).filter((h) => cmpSpec(h.spec, [0, 2, 0]) === 0 && h.selector !== '.admin-console .form-control');
            for (const h of tied) {
                expect([h.selector, h.value]).toEqual([h.selector, want]);
            }
        }
    });

    test('focus rule (0,4,0) outranks Bootstrap `.has-error .form-control:focus` (0,3,0) and `.app__body .form-control:focus`', () => {
        const own = specificity('.admin-console .form-control:focus:not(.Input)');
        expect(own).toEqual([0, 4, 0]);
        expect(cmpSpec(own, specificity('.has-error .form-control:focus'))).toBeGreaterThan(0);
        expect(cmpSpec(own, specificity('.app__body .form-control:focus'))).toBeGreaterThan(0);
    });

    test('disabled/readonly rule (0,3,0) outranks Bootstrap and _forms `.form-control[disabled]` (0,2,0)', () => {
        for (const sel of ['.admin-console .form-control.disabled', '.admin-console .form-control[disabled]', '.admin-console .form-control[readonly]']) {
            expect(cmpSpec(specificity(sel), specificity('.form-control[disabled]'))).toBeGreaterThan(0);
        }
    });
});

// ---- A2: resolved values per AC line ---------------------------------------------------------------------

describe('console .form-control resolved cascade (bootstrap + all modules)', () => {
    test.each([
        ['background-color', 'transparent'],
        ['color', 'var(--sp-text-caption)'],
        ['height', 'var(--sp-control-height-32)'],
    ])('rest state %s resolves to %s', (prop, want) => {
        expect(winner(field(), prop)?.value).toBe(want);
    });

    test('rest state border is 1px solid var(--sp-border) and no later rule changes its colour to a literal', () => {
        const w = winner(field(), 'border-color');
        expect(w?.value).toMatch(/var\(--sp-border\)/);
    });

    test('rest state background is not Bootstrap #fff', () => {
        const w = winner(field(), 'background-color');
        expect(w?.value).not.toMatch(/#fff/i);
        expect(w?.selector).not.toBe('.form-control');
    });

    test('focus: border var(--sp-focus), box-shadow none', () => {
        const el = field('is-focus');
        expect(winner(el, 'border-color')?.value).toBe('var(--sp-focus)');
        expect(winner(el, 'box-shadow')?.value).toBe('none');
    });

    test('focus-visible: no glow comes back', () => {
        const el = field('is-focus is-focus-visible');
        expect(winner(el, 'box-shadow')?.value).toBe('none');
        expect(winner(el, 'border-color')?.value).toBe('var(--sp-focus)');
    });

    test('focus inside .has-error: Bootstrap glow (`0 0 6px #ce8483`) loses, box-shadow none', () => {
        const el = field('is-focus is-focus-visible', '', 'has-error');
        const w = winner(el, 'box-shadow');
        expect(w?.value).toBe('none');
        expect(w?.value).not.toMatch(/#ce8483|rgba\(/);
    });

    test('has-error at rest keeps no inset shadow', () => {
        expect(winner(field('', '', 'has-error'), 'box-shadow')?.value).toBe('none');
    });

    test.each([
        ['.disabled', 'disabled', ''],
        ['[disabled]', '', 'disabled'],
        ['[readonly]', '', 'readonly'],
        ['[disabled][readonly]', '', 'disabled readonly'],
    ])('%s background resolves to var(--sp-hover), not Bootstrap #eee', (_label, cls, attrs) => {
        const w = winner(field(cls, attrs), 'background-color');
        expect(w?.value).toBe('var(--sp-hover)');
    });

    test('.Input variant is excluded from the focus rule (`:not(.Input)`)', () => {
        const el = field('Input is-focus');
        expect(hits(el, 'border-color').some((h) => h.selector.includes(':focus:not(.Input)'))).toBe(false);
    });

    test('outside .admin-console the console rule does not apply', () => {
        const el = mount('<div><input id="t" class="form-control"></div>');
        expect(hits(el, 'height').some((h) => h.selector.includes('.admin-console'))).toBe(false);
    });

    test('fieldset[disabled] input (not an AC selector) still resolves to a non-literal background', () => {
        const el = mount('<div class="admin-console"><fieldset disabled><input id="t" class="form-control"></fieldset></div>');
        expect(winner(el, 'background-color')?.value).not.toMatch(LITERAL_COLOUR);
    });
});

// ---- A3: no later .form-control rule in _admin-console.scss sets a literal background ----------------------

describe('_admin-console.scss .form-control backgrounds', () => {
    const offenders: string[] = [];
    const all: string[] = [];
    postcss.parse(consoleCss).walkDecls((d) => {
        const rule = d.parent as Rule;
        if (rule.type !== 'rule' || !rule.selector.includes('form-control') || !(/^background/).test(d.prop)) {
            return;
        }
        all.push(`${rule.selector} { ${d.prop}: ${d.value} }`);
        if (LITERAL_COLOUR.test(d.value) || (/\$/).test(d.value)) {
            offenders.push(`${rule.selector} { ${d.prop}: ${d.value} }`);
        }
    });

    test('at least the base and disabled backgrounds are present', () => {
        expect(all.length).toBeGreaterThanOrEqual(2);
    });

    test('no .form-control rule (incl. nested in @media) sets a literal background', () => {
        expect(offenders).toEqual([]);
    });

    test('source block carries // ADR-053 on every token line', () => {
        const src = fs.readFileSync(consolePath, 'utf8');
        const start = src.indexOf('    .form-control {');
        const block = src.slice(start, src.indexOf('.placeholder-text', start));
        const tokenLines = block.split('\n').filter((l) => (/var\(--sp-|: transparent;|box-shadow: none;/).test(l));
        expect(tokenLines.length).toBeGreaterThanOrEqual(7);
        for (const l of tokenLines) {
            expect(l).toContain('// ADR-053');
        }
    });
});

// ---- A4: data grid -------------------------------------------------------------------------------------------

type GridDecl = {selector: string; prop: string; value: string};

function colourDecls(css: string): GridDecl[] {
    const out: GridDecl[] = [];
    postcss.parse(css).walkDecls((d) => {
        if ((/^(color|background|border)/).test(d.prop) && !(/radius|width|style|collapse|spacing/).test(d.prop)) {
            out.push({selector: (d.parent as Rule).selector.replace(/\s+/g, ' '), prop: d.prop, value: d.value});
        }
    });
    return out;
}

// No known leftovers remain: every compiled grid colour is a token.
const KNOWN_GRID_LITERALS: Array<{selector: string; prop: string; source: string}> = [];

describe('data grid colours (compiled, both themes: tokens only)', () => {
    const decls = colourDecls(gridCss);
    const literal = decls.filter((d) => LITERAL_COLOUR.test(d.value));

    test('every compiled literal colour is in the named known-exception list', () => {
        const unknown = literal.filter((d) => !KNOWN_GRID_LITERALS.some((k) => k.selector === d.selector && k.prop === d.prop));
        expect(unknown).toEqual([]);
    });

    test('known-exception list is not stale (each entry still compiles to a literal)', () => {
        for (const k of KNOWN_GRID_LITERALS) {
            expect([k.selector, k.prop, literal.some((d) => d.selector === k.selector && d.prop === k.prop)]).toEqual([k.selector, k.prop, true]);
            expect(gridSrc).toContain(k.source);
        }
    });

    test('source has no $white, #fff or rgba(0, 0, 0', () => {
        expect(gridSrc).not.toMatch(/\$white\b/);
        expect(gridSrc).not.toMatch(/#fff(f{3})?\b/i);
        expect(gridSrc).not.toMatch(/rgba\(\s*0\s*,\s*0\s*,\s*0\s*,/);
    });

    test('source $ colour variables are exactly the known leftovers', () => {
        const vars = [...gridSrc.matchAll(/^\s*(color|background[\w-]*|border[\w-]*)\s*:[^;]*?(\$[\w-]+)/gm)].map((m) => m[2]);
        expect([...new Set(vars)].sort()).toEqual([]);
    });

    test.each([
        ['.DataGrid .DataGrid_search', 'background', 'var(--sp-panel-bg)'],
        ['.DataGrid .DataGrid_search', 'border-bottom', 'solid 1px var(--sp-divider)'],
        ['.DataGrid .DataGrid_header', 'border-bottom', 'solid 1px var(--sp-divider)'],
        ['.DataGrid .DataGrid_header', 'color', 'var(--sp-text-caption)'],
        ['.DataGrid .DataGrid_rows .DataGrid_loading', 'color', 'var(--sp-text-secondary)'],
        ['.DataGrid .DataGrid_rows .DataGrid_empty', 'color', 'var(--sp-text-secondary)'],
        ['.DataGrid .DataGrid_rows .DataGrid_row .DataGrid_cell .more-modal__shared-actions', 'color', 'var(--sp-text-secondary)'],
        ['.DataGrid .DataGrid_footer', 'border-top', 'solid 1px var(--sp-divider)'],
        ['.DataGrid .DataGrid_footer', 'border-bottom', 'solid 1px var(--sp-divider)'],
        ['.DataGrid .DataGrid_footer', 'background', 'var(--sp-panel-bg)'],
        ['.DataGrid .DataGrid_footer', 'color', 'var(--sp-text-secondary)'],
        ['.DataGrid.customTable', 'background', 'var(--sp-panel-bg)'],
        ['.DataGrid.customTable .DataGrid_row:nth-child(odd)', 'background', 'var(--sp-panel-bg)'],
    ])('%s { %s } compiles to %s', (selector, prop, value) => {
        expect(decls.filter((d) => d.selector === selector && d.prop === prop).map((d) => d.value)).toEqual([value]);
    });

    test('every changed text colour is caption or secondary, every changed border is the divider', () => {
        for (const d of decls.filter((x) => (/var\(--sp-/).test(x.value))) {
            if (d.prop === 'color') {
                expect(['var(--sp-text-caption)', 'var(--sp-text-secondary)']).toContain(d.value);
            } else if (d.prop.startsWith('border')) {
                expect(['solid 1px var(--sp-divider)', '2px solid var(--sp-border)']).toContain(d.value);
            } else if (d.value === 'var(--sp-hover)') {
                expect(d.selector).toContain(':hover');
            } else {
                expect(d.value).toBe('var(--sp-panel-bg)');
            }
        }
    });

    test('every --sp-* line in the source carries // ADR-053', () => {
        const lines = gridSrc.split('\n').filter((l) => (/var\(--sp-/).test(l));
        expect(lines).toHaveLength(18);
        for (const l of lines) {
            expect(l).toContain('// ADR-053');
        }
    });
});

describe('data grid customTable cascade (compiled grid CSS only)', () => {
    const GRID_ROOT = postcss.parse(gridCss);

    function gridWinner(el: Element, prop: string): string | undefined {
        const props = LONGHAND_SOURCES[prop] ?? [prop];
        let best: {spec: Spec; order: number; value: string} | undefined;
        let order = 0;
        GRID_ROOT.walkRules((rule) => {
            order++;
            const matching = rule.selectors.filter((s) => safeMatches(el, toStateClasses(s)));
            if (!matching.length) {
                return;
            }
            const spec = matching.map(specificity).sort(cmpSpec).pop() as Spec;
            rule.each((d) => {
                if (d.type === 'decl' && props.includes(d.prop) && (!best || cmpSpec(spec, best.spec) >= 0)) {
                    best = {spec, order, value: d.value};
                }
            });
        });
        return best?.value;
    }

    const grid = (cls: string) => mount(
        `<div class="DataGrid ${cls}" id="grid"><div class="DataGrid_rows">` +
        '<div class="DataGrid_row" id="r1"><div class="DataGrid_cell" id="c1">a</div></div>' +
        '<div class="DataGrid_row" id="t"><div class="DataGrid_cell">b</div></div>' +
        '<div class="DataGrid_row" id="r3"></div></div></div>',
    );

    test('customTable odd row resolves to var(--sp-panel-bg), beating the $bg--gray stripe on a (0,4,0) tie', () => {
        grid('customTable');
        expect(gridWinner(document.getElementById('r1') as Element, 'background-color')).toBe('var(--sp-panel-bg)');
        expect(gridWinner(document.getElementById('r3') as Element, 'background-color')).toBe('var(--sp-panel-bg)');
    });

    test('customTable table background resolves to var(--sp-panel-bg)', () => {
        grid('customTable');
        expect(gridWinner(document.getElementById('grid') as Element, 'background-color')).toBe('var(--sp-panel-bg)');
    });

    test('customTable hover row has no literal colour', () => {
        grid('customTable');
        const el = document.getElementById('r1') as Element;
        el.classList.add('is-hover');
        expect(gridWinner(el, 'background-color')).not.toMatch(LITERAL_COLOUR);
        expect(gridWinner(el, 'border-left')).toBe('none');
    });

    test('cells set no background of their own (they show the row token)', () => {
        grid('customTable');
        expect(gridWinner(document.getElementById('c1') as Element, 'background-color')).toBeUndefined();
    });

    test('plain DataGrid odd row resolves to var(--sp-panel-bg)', () => {
        grid('');
        expect(gridWinner(document.getElementById('r1') as Element, 'background-color')).toBe('var(--sp-panel-bg)');
    });

    test('plain DataGrid root background resolves to var(--sp-panel-bg)', () => {
        grid('');
        expect(gridWinner(document.getElementById('grid') as Element, 'background')).toBe('var(--sp-panel-bg)');
    });
});
