// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Node, Rule} from 'postcss';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';

// 3b.7.1 edge cases: the shared Input widget surface. `.Input_container .Input` is transparent so it beats
// Bootstrap's `.form-control {background-color: #fff}` on pages without .app__body and in the console; its text
// and placeholder colours are tokens; the large height is unchanged. Part 2 builds the widget DOM in jsdom and
// resolves background over Bootstrap plus every scss partial with a .form-control rule, in two source orders:
// the real one (input.scss last) and a pessimistic one (input.scss first), so the result must not depend on
// input.scss loading after the competing rules.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const INPUT_FILE = path.join(srcDir, 'components', 'widgets', 'inputs', 'input', 'input.scss');

const inputCss = compileScss(INPUT_FILE);
const tokensCss = compileScss(path.join(sassDir, 'base', '_sp_tokens.scss'));

const INPUT = '.Input_container .Input';

function resolved(source: string, selector: string): Record<string, string> {
    const out: Record<string, string> = {};
    for (const d of declsFor(source, selector)) {
        out[d.prop] = d.value;
    }
    return out;
}

// A background value that cannot paint Bootstrap white or another literal colour.
function clearOrToken(value: string): boolean {
    const v = value.replace(/\s*!important\s*$/, '').trim();
    if (v === 'transparent' || v === 'none' || v === 'inherit') {
        return true;
    }
    if ((/^var\(--sp-[\w-]+\)$/).test(v)) {
        return true;
    }
    if ((/^rgba\(var\(--sp-[\w-]+-rgb\),\s*[\d.]+\)$/).test(v)) {
        return true;
    }
    return false;
}

// ---- 1. compiled input.scss ----------------------------------------------------------------------

describe('3b.7.1 AC: .Input_container .Input surface (compiled input.scss)', () => {
    const r = resolved(inputCss, INPUT);

    test('background-color is transparent', () => {
        expect(r['background-color']).toBe('transparent');
    });

    test('no background shorthand in the same rule undoes it', () => {
        expect(r.background).toBeUndefined();
        expect(declsFor(inputCss, INPUT).filter((d) => d.prop === 'background-color')).toHaveLength(1);
    });

    test('text colour is --sp-text-caption', () => {
        expect(r.color).toBe('var(--sp-text-caption)');
    });

    test('the rule has no literal colour and no banned theme var', () => {
        expect(tokenViolations(declsFor(inputCss, INPUT))).toEqual([]);
        for (const d of declsFor(inputCss, INPUT)) {
            expect(d.value).not.toMatch(/\b(white|black|#fff)\b/i);
        }
    });

    test('.large height stays calc(var(--sp-control-height-40) - 2px); default stays 32', () => {
        expect(resolved(inputCss, `${INPUT}.large:not(textarea)`).height).toBe('calc(var(--sp-control-height-40) - 2px)');
        expect(resolved(inputCss, `${INPUT}:not(textarea)`).height).toBe('calc(var(--sp-control-height-32) - 2px)');
    });

    test('placeholder colour is --sp-text-placeholder, not a literal', () => {
        const ph = declsFor(inputCss, `${INPUT}::placeholder`);
        expect(ph).toEqual([{prop: 'color', value: 'var(--sp-text-placeholder)'}]);
    });

    test('--sp-text-caption and --sp-text-placeholder are defined tokens', () => {
        const root = resolved(tokensCss, ':root');
        expect(root['--sp-text-caption']).toBeDefined();
        expect(root['--sp-text-placeholder']).toBeDefined();
    });

    test('[disabled] background stays none and its colour a token', () => {
        const d = resolved(inputCss, '.Input_container .Input_wrapper .form-control[disabled]');
        expect(d.background).toBe('none');
        expect(d.color).toBe('var(--sp-text-disabled)');
    });

    test('no rule in input.scss sets a non-transparent, non-token background on an .Input / .form-control subject', () => {
        const bad: string[] = [];
        postcss.parse(inputCss).walkRules((rule) => {
            const subjects = rule.selectors.filter((s) => (/(\.Input|\.form-control)(?![\w-])[^\s>+~]*$/).test(s.trim()));
            if (!subjects.length) {
                return;
            }
            rule.walkDecls(/^background(-color)?$/, (d) => {
                if (d.parent === rule && !clearOrToken(d.value)) {
                    bad.push(`${subjects.join(', ')} { ${d.prop}: ${d.value} }`);
                }
            });
        });
        expect(bad).toEqual([]);
    });

    test('no background rule targets .Input___customMessage, error or focus states with a literal', () => {
        const bad: string[] = [];
        postcss.parse(inputCss).walkRules((rule) => {
            if (!rule.selectors.some((s) => (/Input___customMessage|Input___error|Input__focus|Input_fieldset___error|:focus/).test(s))) {
                return;
            }
            rule.walkDecls(/^background(-color)?$/, (d) => {
                if (d.parent === rule && !clearOrToken(d.value)) {
                    bad.push(`${rule.selector} { ${d.prop}: ${d.value} }`);
                }
            });
        });
        expect(bad).toEqual([]);
    });

    test('clearOrToken helper: rejects literals, accepts transparent/none/--sp tokens', () => {
        expect(clearOrToken('transparent')).toBe(true);
        expect(clearOrToken('none')).toBe(true);
        expect(clearOrToken('var(--sp-panel-bg)')).toBe(true);
        expect(clearOrToken('rgba(var(--sp-text-base-rgb), 0.08)')).toBe(true);
        expect(clearOrToken('#fff')).toBe(false);
        expect(clearOrToken('white')).toBe(false);
        expect(clearOrToken('var(--center-channel-bg)')).toBe(false);
        expect(clearOrToken('rgba(255, 255, 255, 0.5)')).toBe(false);
        expect(clearOrToken('')).toBe(false);
    });
});

// ---- 2. cascade against Bootstrap and every .form-control rule under src/sass ------------------------

type Spec = [number, number, number];

function specificity(sel: string): Spec {
    const s = sel.replace(/::[\w-]+/g, ' x');
    const ids = (s.match(/#[\w-]+/g) ?? []).length;
    const classes = (s.match(/\.[\w-]+|\[[^\]]+\]|:(?!not\b|is\b|where\b|has\b)[\w-]+/g) ?? []).length;
    const types = (s.replace(/\[[^\]]+\]|\([^)]*\)/g, '').match(/(^|[\s>+~])[a-zA-Z][\w-]*/g) ?? []).length;
    return [ids, classes, types];
}

const cmpSpec = (x: Spec, y: Spec) => (x[0] - y[0]) || (x[1] - y[1]) || (x[2] - y[2]);

// Rules inside @media with width conditions are kept (any viewport); print, forced-colors, @keyframes etc. are not.
function keepRule(rule: Rule): boolean {
    for (let p: Node | undefined = rule.parent; p; p = p.parent) {
        if ((p as AtRule).type === 'atrule') {
            const at = p as AtRule;
            if (at.name === 'supports') {
                continue;
            }
            if (at.name !== 'media' || !(/width/).test(at.params) || (/print/).test(at.params)) {
                return false;
            }
        }
    }
    return true;
}

type CRule = {file: string; selectors: string[]; decls: Array<{prop: string; value: string; important: boolean}>};

function rulesOf(file: string, css: string): CRule[] {
    const out: CRule[] = [];
    postcss.parse(css).walkRules((rule) => {
        if (!keepRule(rule)) {
            return;
        }
        const decls: CRule['decls'] = [];
        rule.walkDecls((d) => {
            if (d.parent === rule && (d.prop === 'background' || d.prop === 'background-color')) {
                decls.push({prop: d.prop, value: d.value, important: Boolean(d.important)});
            }
        });
        if (decls.length) {
            out.push({file, selectors: rule.selectors, decls});
        }
    });
    return out;
}

function bootstrapCss(): string {
    const candidates = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', 'bootstrap', 'dist', 'css', 'bootstrap.css'));
    const entry = candidates.find((c) => fs.existsSync(c));
    if (!entry) {
        throw new Error('bootstrap.css not found');
    }
    return fs.readFileSync(entry, 'utf8');
}

// styles.scss load order: routes, layout, components, responsive (then widgets, admin_console_base).
const SASS_ORDER = ['routes', 'layout', 'components', 'responsive', 'widgets', 'admin_console_base'];
const formControlPartials = SASS_ORDER.flatMap((dir) => {
    const d = path.join(sassDir, dir);
    if (!fs.existsSync(d)) {
        return [];
    }
    return fs.readdirSync(d).filter((f) => f.endsWith('.scss')).sort().
        map((f) => path.join(d, f)).
        filter((f) => fs.readFileSync(f, 'utf8').includes('form-control'));
});

const COMPETITORS: CRule[] = [
    ...rulesOf('bootstrap.css', bootstrapCss()),
    ...formControlPartials.flatMap((f) => rulesOf(path.relative(srcDir, f).split(path.sep).join('/'), compileScss(f))),
];
const INPUT_RULES = rulesOf('input.scss', inputCss);

const toState = (sel: string) => sel.
    replace(/:hover(?![\w-])/g, '.is-hover').
    replace(/:focus-within(?![\w-])/g, '.is-focus-within').
    replace(/:focus(?![\w-])/g, '.is-focus').
    replace(/:active(?![\w-])/g, '.is-active');

function safeMatches(el: Element, sel: string): boolean {
    if ((/::|:-(ms|moz|webkit)-/).test(sel)) {
        return false; // pseudo-elements are not the element's own background
    }
    try {
        return el.matches(toState(sel));
    } catch {
        return false;
    }
}

type Hit = {value: string; important: boolean; spec: Spec; order: number; file: string; selector: string};

function winner(el: Element, rules: CRule[]): Hit | undefined {
    let best: Hit | undefined;
    rules.forEach((r, order) => {
        const matching = r.selectors.filter((s) => safeMatches(el, s));
        if (!matching.length) {
            return;
        }
        const spec = matching.map(specificity).sort(cmpSpec).pop()!;
        for (const d of r.decls) {
            const hit: Hit = {value: d.value, important: d.important, spec, order, file: r.file, selector: matching.join(', ')};
            if (!best ||
                (hit.important && !best.important) ||
                (hit.important === best.important && (cmpSpec(spec, best.spec) > 0 || (cmpSpec(spec, best.spec) === 0 && order >= best.order)))) {
                best = hit;
            }
        }
    });
    return best;
}

const REAL = [...COMPETITORS, ...INPUT_RULES];
const PESSIMISTIC = [...INPUT_RULES, ...COMPETITORS];

type Variant = {name: string; tag: 'input' | 'textarea'; classes?: string[]; attrs?: Record<string, string>; containerDisabled?: boolean};

const VARIANTS: Variant[] = [
    {name: 'input (rest)', tag: 'input', attrs: {type: 'text'}},
    {name: 'input.large', tag: 'input', classes: ['large'], attrs: {type: 'text'}},
    {name: 'input type=email', tag: 'input', attrs: {type: 'email'}},
    {name: 'input type=password', tag: 'input', attrs: {type: 'password'}},
    {name: 'input focused (.Input__focus + :focus)', tag: 'input', classes: ['Input__focus', 'is-focus'], attrs: {type: 'text'}},
    {name: 'input hovered', tag: 'input', classes: ['is-hover'], attrs: {type: 'text'}},
    {name: 'input disabled', tag: 'input', attrs: {type: 'text', disabled: ''}, containerDisabled: true},
    {name: 'textarea', tag: 'textarea'},
    {name: 'textarea focused', tag: 'textarea', classes: ['Input__focus', 'is-focus']},
    {name: 'textarea disabled', tag: 'textarea', attrs: {disabled: ''}, containerDisabled: true},
];

// Ancestor wrappers: none (login, signup, reset), the app shell, the console, error and form-group contexts.
const CONTEXTS: Array<{name: string; wrap: string[]}> = [
    {name: 'no wrapper (login/signup/reset)', wrap: []},
    {name: '.app__body', wrap: ['app__body']},
    {name: '.admin-console', wrap: ['admin-console']},
    {name: '.app__body .admin-console', wrap: ['app__body', 'admin-console']},
    {name: '.app__body .has-error', wrap: ['app__body', 'has-error']},
    {name: '.form-group', wrap: ['form-group']},
    {name: '.signup-body', wrap: ['signup-body']},
    {name: '.app__body .modal .modal-body', wrap: ['app__body', 'modal', 'modal-body']},
];

function build(ctx: string[], v: Variant): Element {
    document.body.innerHTML = '';
    let parent: Element = document.body;
    for (const cls of ctx) {
        const div = document.createElement('div');
        div.className = cls;
        parent.appendChild(div);
        parent = div;
    }
    const container = document.createElement('div');
    container.className = v.containerDisabled ? 'Input_container disabled' : 'Input_container';
    const fieldset = document.createElement('div');
    fieldset.className = 'Input_fieldset';
    const wrapper = document.createElement('div');
    wrapper.className = 'Input_wrapper';
    const el = document.createElement(v.tag);
    el.className = ['Input', 'form-control', ...(v.classes ?? [])].join(' ');
    for (const [k, val] of Object.entries(v.attrs ?? {})) {
        el.setAttribute(k, val);
    }
    wrapper.appendChild(el);
    fieldset.appendChild(wrapper);
    container.appendChild(fieldset);
    parent.appendChild(container);
    return el;
}

const CASES = CONTEXTS.flatMap((c) => VARIANTS.map((v) => [c.name, v.name, c.wrap, v] as const));

describe('3b.7.1 edge: cascade sources', () => {
    test('Bootstrap .form-control white is present and the competitor set includes _forms and _admin-console', () => {
        const bs = COMPETITORS.filter((r) => r.file === 'bootstrap.css' && r.selectors.includes('.form-control'));
        expect(bs.length).toBeGreaterThan(0);
        expect(bs.flatMap((r) => r.decls.map((d) => d.value))).toContain('#fff');
        const files = new Set(COMPETITORS.map((r) => r.file));
        expect(files).toContain('sass/components/_forms.scss');
        expect(files).toContain('sass/routes/_admin-console.scss');
    });

    test('.admin-console .form-control background is transparent', () => {
        const admin = COMPETITORS.filter((r) => r.file === 'sass/routes/_admin-console.scss' && r.selectors.includes('.admin-console .form-control'));
        expect(admin.length).toBeGreaterThan(0);
        expect(admin.flatMap((r) => r.decls.map((d) => d.value))).toContain('transparent');
    });

    test('the Input rule strictly out-specifies Bootstrap .form-control (wins without source order)', () => {
        expect(cmpSpec(specificity(INPUT), specificity('.form-control'))).toBeGreaterThan(0);
    });

    test('control: without the Input rule, Bootstrap white wins on a login input (the bug the AC fixes)', () => {
        const el = build([], VARIANTS[0]);
        expect(winner(el, COMPETITORS)?.value).toBe('#fff');
    });
});

describe('3b.7.1 AC: transparent on pages without .app__body and in the console (real source order)', () => {
    test.each([
        ['no wrapper', [] as string[]],
        ['.admin-console', ['admin-console']],
        ['.app__body .admin-console', ['app__body', 'admin-console']],
        ['.signup-body', ['signup-body']],
    ])('%s: input and textarea resolve to transparent', (_n, wrap) => {
        for (const v of [VARIANTS[0], VARIANTS[1], VARIANTS[7]]) {
            const hit = winner(build(wrap, v), REAL);
            expect({variant: v.name, value: hit?.value}).toEqual({variant: v.name, value: 'transparent'});
        }
    });

    test('disabled input in the widget resolves to none (the [disabled] rule), not Bootstrap #eee', () => {
        const hit = winner(build([], VARIANTS[6]), REAL);
        expect(hit?.value).toBe('none');
    });
});

describe('3b.7.1 edge: background is clear or a token in every context and state', () => {
    test.each(CASES)('real order: %s / %s', (_c, _v, wrap, v) => {
        const hit = winner(build(wrap, v), REAL);
        expect(hit).toBeDefined();
        expect({value: hit!.value, from: `${hit!.file}: ${hit!.selector}`, ok: clearOrToken(hit!.value)}).toMatchObject({ok: true});
    });

    test.each(CASES)('pessimistic order (input.scss first): %s / %s', (_c, _v, wrap, v) => {
        const hit = winner(build(wrap, v), PESSIMISTIC);
        expect(hit).toBeDefined();
        expect({value: hit!.value, from: `${hit!.file}: ${hit!.selector}`, ok: clearOrToken(hit!.value)}).toMatchObject({ok: true});
    });
});
