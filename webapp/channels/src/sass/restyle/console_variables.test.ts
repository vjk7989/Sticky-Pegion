// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';

import {compileScss, declsFor, tokenViolations} from './sp_scss_test_utils';
import type {Decl} from './sp_scss_test_utils';

// 3b.4.20: the System Console --sys-* variables follow the user theme (ADR-056, docs/plans/phase-3b-restyle.md
// row 3b.4.20). Every --sys-* colour points at a --sp-* token or a theme slot, the -rgb forms point at the matching
// --*-rgb slot, no upstream hex is left and the only plain literal is --sys-away-indicator-dark-rgb.

const srcDir = path.resolve(__dirname, '../..');
const sassDir = path.join(srcDir, 'sass');

const FILES = {
    sys: path.join(sassDir, 'admin_console_base', '_sys_css_variables.scss'),
    tokens: path.join(sassDir, 'base', '_sp_tokens.scss'),
    themeSlots: path.join(sassDir, 'base', '_css_variables.scss'),
};

const css = compileScss(FILES.sys);
const tokensCss = compileScss(FILES.tokens);
const themeSlotsCss = compileScss(FILES.themeSlots);

const decls = declsFor(css, ':root');
const value = (prop: string) => decls.find((d) => d.prop === prop)?.value;

const toMap = (list: Decl[]) => new Map(list.map((d) => [d.prop, d.value]));
const tokenDefs = toMap(declsFor(tokensCss, ':root'));
const themeSlotDefs = toMap(declsFor(themeSlotsCss, ':root'));
const sysDefs = toMap(decls);

// Expected declarations of _sys_css_variables.scss, in file order (hardcoded from the 3b.4.20 diff).
const EXPECTED: Array<[string, string]> = [
    ['--icon-opacity', '0.64'],
    ['--icon-opacity-hover', '0.8'],
    ['--sys-away-indicator', 'var(--sp-away)'],
    ['--sys-away-indicator-dark', 'var(--away-indicator-dark)'],
    ['--sys-button-bg', 'var(--sp-primary)'],
    ['--sys-button-color', 'var(--sp-primary-text)'],
    ['--sys-center-channel-bg', 'var(--sp-panel-bg)'],
    ['--sys-center-channel-color', 'var(--sp-text-caption)'],
    ['--sys-dnd-indicator', 'var(--sp-dnd)'],
    ['--sys-error-text', 'var(--error-text)'],
    ['--sys-link-color', 'var(--sp-link)'],
    ['--sys-mention-bg', 'var(--mention-bg)'],
    ['--sys-mention-color', 'var(--mention-color)'],
    ['--sys-mention-highlight-bg', 'var(--mention-highlight-bg)'],
    ['--sys-mention-highlight-link', 'var(--mention-highlight-link)'],
    ['--sys-new-message-separator', 'var(--new-message-separator)'],
    ['--sys-online-indicator', 'var(--sp-online)'],
    ['--sys-sidebar-bg', 'var(--sp-nav-bg)'],
    ['--sys-sidebar-header-text-color', 'var(--sidebar-header-text-color)'],
    ['--sys-sidebar-text', 'rgb(var(--sp-nav-text-rgb))'],
    ['--sys-sidebar-text-60', 'rgba(var(--sp-nav-text-rgb), 0.6)'],
    ['--sys-sidebar-text-80', 'rgba(var(--sp-nav-text-rgb), 0.8)'],
    ['--sys-sidebar-text-active-border', 'var(--sidebar-text-active-border)'],
    ['--sys-sidebar-text-active-color', 'var(--sidebar-text-active-color)'],
    ['--sys-sidebar-unread-text', 'var(--sidebar-unread-text)'],
    ['--sys-denim-button-bg', 'var(--denim-button-bg)'],
    ['--sys-denim-center-channel-text', 'var(--sp-text-caption)'],
    ['--admin-sidebar-width', '264px'],
    ['--sys-away-indicator-rgb', 'var(--away-indicator-rgb)'],
    ['--sys-away-indicator-dark-rgb', '153, 113, 19'],
    ['--sys-button-bg-rgb', 'var(--button-bg-rgb)'],
    ['--sys-button-color-rgb', 'var(--button-color-rgb)'],
    ['--sys-center-channel-bg-rgb', 'var(--center-channel-bg-rgb)'],
    ['--sys-center-channel-color-rgb', 'var(--sp-text-base-rgb)'],
    ['--sys-dnd-indicator-rgb', 'var(--dnd-indicator-rgb)'],
    ['--sys-error-text-color-rgb', 'var(--error-text-color-rgb)'],
    ['--sys-link-color-rgb', 'var(--link-color-rgb)'],
    ['--sys-mention-bg-rgb', 'var(--mention-bg-rgb)'],
    ['--sys-mention-color-rgb', 'var(--mention-color-rgb)'],
    ['--sys-mention-highlight-bg-rgb', 'var(--mention-highlight-bg-rgb)'],
    ['--sys-mention-highlight-link-rgb', 'var(--mention-highlight-link-rgb)'],
    ['--sys-new-message-separator-rgb', 'var(--new-message-separator-rgb)'],
    ['--sys-online-indicator-rgb', 'var(--online-indicator-rgb)'],
    ['--sys-sidebar-bg-rgb', 'var(--sidebar-bg-rgb)'],
    ['--sys-sidebar-header-text-color-rgb', 'var(--sidebar-header-text-color-rgb)'],
    ['--sys-sidebar-text-rgb', 'var(--sp-nav-text-rgb)'],
    ['--sys-sidebar-text-active-border-rgb', 'var(--sidebar-text-active-border-rgb)'],
    ['--sys-sidebar-text-active-color-rgb', 'var(--sidebar-text-active-color-rgb)'],
    ['--sys-sidebar-unread-text-rgb', 'var(--sidebar-unread-text-rgb)'],
    ['--sys-denim-button-bg-rgb', 'var(--denim-button-bg-rgb)'],
    ['--sys-denim-center-channel-text-rgb', 'var(--sp-text-base-rgb)'],
];

const sysColourDecls = decls.filter((d) => d.prop.startsWith('--sys-'));
const referencedVars = (v: string) => [...v.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]);
const TRIPLE = /^\d{1,3},\s*\d{1,3},\s*\d{1,3}$/;

// Follows a pure `var(--x)` chain through sys, token and theme-slot :root definitions to its last value.
function resolveChain(prop: string, seen: string[] = []): string[] {
    if (seen.includes(prop)) {
        throw new Error(`cycle: ${[...seen, prop].join(' -> ')}`);
    }
    const v = sysDefs.get(prop) ?? tokenDefs.get(prop) ?? themeSlotDefs.get(prop);
    if (v === undefined) {
        return [...seen, prop, '<undefined>'];
    }
    const m = (/^var\(\s*(--[\w-]+)\s*\)$/).exec(v);
    return m ? resolveChain(m[1], [...seen, prop]) : [...seen, prop, v];
}

function walkScss(dir: string, out: string[] = []): string[] {
    for (const e of fs.readdirSync(dir, {withFileTypes: true})) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            if (e.name !== 'node_modules') {
                walkScss(p, out);
            }
        } else if (e.name.endsWith('.scss')) {
            out.push(p);
        }
    }
    return out;
}

// Strip // line comments (not `://` in urls) and /* */ blocks so a comment like rgba(var(--sys-color-rgb), ...) is not read as a use.
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('console --sys-* variables', () => {
    test('no upstream hex remains', () => {
        expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);
        expect(stripComments(fs.readFileSync(FILES.sys, 'utf8'))).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    });

    test.each([
        ['--sys-button-bg', 'var(--sp-primary)'],
        ['--sys-sidebar-bg', 'var(--sp-nav-bg)'],
        ['--sys-center-channel-bg', 'var(--sp-panel-bg)'],
        ['--sys-link-color', 'var(--sp-link)'],
        ['--sys-sidebar-text', 'rgb(var(--sp-nav-text-rgb))'],
        ['--sys-sidebar-text-rgb', 'var(--sp-nav-text-rgb)'],
        ['--sys-sidebar-bg-rgb', 'var(--sidebar-bg-rgb)'],
        ['--sys-center-channel-color-rgb', 'var(--sp-text-base-rgb)'],
    ])('%s -> %s', (prop, expected) => {
        expect(value(prop)).toBe(expected);
    });

    test('every colour --sys-* is a var() or rgb function except the kept dark-away rgb', () => {
        const literal = sysColourDecls.filter((d) => !(/var\(|rgba?\(/).test(d.value)).map((d) => d.prop);
        expect(literal).toEqual(['--sys-away-indicator-dark-rgb']);
    });

    test('the kept literal is a plain r, g, b triple', () => {
        expect(value('--sys-away-indicator-dark-rgb')).toMatch(TRIPLE);
    });
});

describe('full mapping (edge 1)', () => {
    test('the file declares exactly the expected props and values, in order', () => {
        expect(decls.map((d) => [d.prop, d.value])).toEqual(EXPECTED);
    });

    test('no prop is declared twice', () => {
        const props = decls.map((d) => d.prop);
        expect(props.length).toBe(new Set(props).size);
    });

    test('every --sys-* colour has an -rgb form, except the opacity-baked sidebar-text-60/80', () => {
        const colours = sysColourDecls.map((d) => d.prop).filter((p) => !p.endsWith('-rgb'));
        const missing = colours.filter((p) => !sysDefs.has(`${p}-rgb`) && !(/-(60|80)$/).test(p));

        // --sys-error-text's rgb form is named --sys-error-text-color-rgb (upstream name, kept).
        expect(missing).toEqual(['--sys-error-text']);
        expect(sysDefs.has('--sys-error-text-color-rgb')).toBe(true);
    });

    test('each -rgb var points at an -rgb var (never a full colour)', () => {
        const bad = sysColourDecls.
            filter((d) => d.prop.endsWith('-rgb') && d.prop !== '--sys-away-indicator-dark-rgb').
            filter((d) => !(/^var\(--[\w-]+-rgb\)$/).test(d.value));
        expect(bad).toEqual([]);
    });

    test('each non-rgb colour points at a non-rgb var or wraps an -rgb var in rgb()/rgba()', () => {
        const bad = sysColourDecls.filter((d) => !d.prop.endsWith('-rgb')).filter((d) => {
            const plainVar = (/^var\((--[\w-]+)\)$/).exec(d.value);
            if (plainVar) {
                return plainVar[1].endsWith('-rgb');
            }
            return !(/^rgba?\(var\(--[\w-]+-rgb\)(, [\d.]+)?\)$/).test(d.value);
        });
        expect(bad).toEqual([]);
    });

    test('-rgb forms match their colour: --sys-X-rgb uses the -rgb twin of the slot --sys-X uses', () => {
        // Pairs where the colour points at a theme slot: the -rgb must point at that slot's -rgb.
        const mismatched: string[] = [];
        for (const d of sysColourDecls.filter((x) => !x.prop.endsWith('-rgb'))) {
            const m = (/^var\((--(?!sp-)[\w-]+)\)$/).exec(d.value);
            const rgb = sysDefs.get(`${d.prop}-rgb`);
            if (!m || !rgb || d.prop === '--sys-away-indicator-dark') {
                continue;
            }
            if (rgb !== `var(${m[1]}-rgb)`) {
                mismatched.push(`${d.prop}: ${d.value} vs ${rgb}`);
            }
        }
        expect(mismatched).toEqual([]);
    });
});

describe('every referenced variable is defined (edge 2)', () => {
    const refs = [...new Set(sysColourDecls.flatMap((d) => referencedVars(d.value)))].sort();

    test('the sys file references at least one var', () => {
        expect(refs.length).toBeGreaterThan(30);
    });

    test.each(refs)('%s is defined in _sp_tokens.scss or _css_variables.scss on :root', (ref) => {
        expect(tokenDefs.has(ref) || themeSlotDefs.has(ref)).toBe(true);
    });

    test.each([
        '--away-indicator-dark', '--denim-button-bg', '--denim-button-bg-rgb', '--error-text-color-rgb',
        '--sidebar-header-text-color-rgb', '--sidebar-text-active-border-rgb', '--sidebar-text-active-color-rgb',
        '--sidebar-unread-text-rgb', '--mention-bg-rgb', '--mention-color-rgb', '--mention-highlight-bg-rgb',
        '--mention-highlight-link-rgb',
    ])('flagged slot %s has a :root default in _css_variables.scss', (ref) => {
        expect(themeSlotDefs.get(ref)).toBeDefined();
    });

    test.each(refs.filter((r) => r.startsWith('--sp-')))('%s token chain ends in a defined value', (ref) => {
        const chain = resolveChain(ref);
        expect(chain).not.toContain('<undefined>');
    });

    test.each(sysColourDecls.filter((d) => d.prop.endsWith('-rgb')).map((d) => d.prop))('%s resolves to an r, g, b triple', (prop) => {
        const chain = resolveChain(prop);
        expect(chain[chain.length - 1]).toMatch(TRIPLE);
    });

    test('the theme slots the console follows are set by applyTheme (src/utils/utils.tsx)', () => {
        const utils = fs.readFileSync(path.join(srcDir, 'utils', 'utils.tsx'), 'utf8');
        const themeRefs = refs.filter((r) => !r.startsWith('--sp-'));
        const notSet = themeRefs.filter((r) => !utils.includes(`'${r.slice(2)}':`));

        // These keep their static :root default from _css_variables.scss: no theme field drives them.
        expect(notSet).toEqual(['--away-indicator-dark', '--denim-button-bg', '--denim-button-bg-rgb']);
    });
});

describe('scope (edge 3)', () => {
    test('every --sys-* var is declared only on :root, outside any at-rule', () => {
        const selectors = new Set<string>();
        postcss.parse(css).walkDecls(/^--sys-/, (d) => {
            const parent = d.parent as postcss.Rule;
            selectors.add(parent.selector);
            expect(parent.parent?.type).toBe('root');
        });
        expect([...selectors]).toEqual([':root']);
    });

    test('theme slots are on :root and the tokens are on :root or html[data-sp-theme] (both match <html>)', () => {
        const slotSelectors = new Set<string>();
        postcss.parse(themeSlotsCss).walkRules((r) => {
            if (r.nodes.some((n) => n.type === 'decl' && n.prop.startsWith('--'))) {
                slotSelectors.add(r.selector);
            }
        });
        expect([...slotSelectors]).toEqual([':root']);

        const tokenSelectors = new Set<string>();
        postcss.parse(tokensCss).walkRules((r) => r.selectors.forEach((s) => tokenSelectors.add(s)));
        for (const s of tokenSelectors) {
            expect(s === ':root' || (/^html\[data-sp-theme="?[\w-]+"?\]$/).test(s)).toBe(true);
        }

        document.documentElement.setAttribute('data-sp-theme', 'dark');
        expect(document.documentElement.matches(':root')).toBe(true);
        expect(document.documentElement.matches('html[data-sp-theme="dark"]')).toBe(true);
        document.documentElement.removeAttribute('data-sp-theme');
    });

    test('nothing else in src redefines a --sys-* var (so the console sees this file only)', () => {
        const redefined = walkScss(srcDir).
            filter((f) => path.resolve(f) !== path.resolve(FILES.sys)).
            filter((f) => (/^\s*--sys-[\w-]+\s*:/m).test(stripComments(fs.readFileSync(f, 'utf8'))));
        expect(redefined).toEqual([]);
    });
});

describe('theme switching in jsdom (edge 4)', () => {
    // jsdom does not resolve var(), so this checks the declared chain: for each step it takes the last declaration of
    // the prop among the injected rules whose selector matches <html> (source order; the matching selectors here are
    // :root and html[data-sp-theme=...], which come later and are more specific, so source order equals the cascade).
    let styleEl: HTMLStyleElement;

    beforeAll(() => {
        styleEl = document.createElement('style');
        styleEl.textContent = [themeSlotsCss, tokensCss, css].join('\n');
        document.head.appendChild(styleEl);
    });

    afterAll(() => {
        styleEl.remove();
        document.documentElement.removeAttribute('data-sp-theme');
    });

    function declaredOnHtml(prop: string): string | undefined {
        let out: string | undefined;
        for (const sheet of Array.from(document.styleSheets)) {
            for (const rule of Array.from(sheet.cssRules)) {
                if (!(rule instanceof CSSStyleRule) || !document.documentElement.matches(rule.selectorText)) {
                    continue;
                }
                const v = rule.style.getPropertyValue(prop).trim();
                if (v) {
                    out = v;
                }
            }
        }
        return out;
    }

    function chain(prop: string): string[] {
        const steps = [prop];
        let v = declaredOnHtml(prop);
        while (v) {
            const m = (/^var\(\s*(--[\w-]+)\s*\)$/).exec(v);
            if (!m) {
                steps.push(v);
                break;
            }
            steps.push(m[1]);
            v = declaredOnHtml(m[1]);
        }
        return steps;
    }

    test.each(['dark', 'light', 'custom-dark', 'custom-light'])('data-sp-theme=%s: --sys-button-bg -> --sp-primary -> --button-bg', (theme) => {
        document.documentElement.setAttribute('data-sp-theme', theme);
        expect(chain('--sys-button-bg').slice(0, 3)).toEqual(['--sys-button-bg', '--sp-primary', '--button-bg']);
    });

    test('dark: --sys-sidebar-bg and --sys-center-channel-bg still lead to the user theme slots', () => {
        document.documentElement.setAttribute('data-sp-theme', 'dark');
        expect(chain('--sys-sidebar-bg').slice(0, 3)).toEqual(['--sys-sidebar-bg', '--sp-nav-bg', '--sidebar-bg']);
        expect(chain('--sys-center-channel-bg').slice(0, 3)).toEqual(['--sys-center-channel-bg', '--sp-panel-bg', '--center-channel-bg']);
    });

    test('no attribute: the chain is the same (theme slots carry the user colours)', () => {
        document.documentElement.removeAttribute('data-sp-theme');
        expect(chain('--sys-button-bg').slice(0, 3)).toEqual(['--sys-button-bg', '--sp-primary', '--button-bg']);
    });

    const THEMES = [undefined, 'light', 'dark', 'custom-light', 'custom-dark'];
    const setTheme = (theme?: string) => {
        if (theme) {
            document.documentElement.setAttribute('data-sp-theme', theme);
        } else {
            document.documentElement.removeAttribute('data-sp-theme');
        }
    };

    test.each(THEMES)('data-sp-theme=%s: every --sys-* chain ends in a declared value (no dangling var)', (theme) => {
        setTheme(theme);
        const dangling = sysColourDecls.
            map((d) => chain(d.prop)).
            filter((c) => c.length < 2 || c[c.length - 1].startsWith('--'));
        expect(dangling).toEqual([]);
    });

    test.each(THEMES)('data-sp-theme=%s: declared values match the file (e.g. --sys-button-bg -> var(--sp-primary))', (theme) => {
        setTheme(theme);
        expect(declaredOnHtml('--sys-button-bg')).toBe('var(--sp-primary)');
        expect(declaredOnHtml('--sys-sidebar-text-rgb')).toBe('var(--sp-nav-text-rgb)');
        expect(declaredOnHtml('--sys-away-indicator-dark-rgb')).toBe('153, 113, 19');
        for (const [prop, expected] of EXPECTED.filter(([p]) => p.startsWith('--sys-'))) {
            expect(declaredOnHtml(prop)).toBe(expected);
        }
    });

    // A --sys-X that goes through a --sp-* token must land on the same theme slot as its --sys-X-rgb in every theme,
    // so rgba(var(--sys-X-rgb), a) and var(--sys-X) show the same colour.
    test.each(THEMES)('data-sp-theme=%s: colour and -rgb forms land on the same theme slot', (theme) => {
        setTheme(theme);
        const mismatched: string[] = [];
        for (const d of sysColourDecls.filter((x) => !x.prop.endsWith('-rgb') && x.value.startsWith('var(--sp-'))) {
            const rgbChain = chain(`${d.prop}-rgb`);
            const rgbSlot = rgbChain.find((s) => s.startsWith('--') && !s.startsWith('--sys-') && !s.startsWith('--sp-'));
            const colourChain = chain(d.prop);
            const colourSlot = colourChain.find((s) => s.startsWith('--') && !s.startsWith('--sys-') && !s.startsWith('--sp-'));
            if (!rgbSlot || colourSlot !== rgbSlot.replace(/-rgb$/, '')) {
                mismatched.push(`${d.prop}: ${colourChain.join(' > ')} vs ${rgbChain.join(' > ')}`);
            }
        }

        // --sys-center-channel-color and --sys-denim-center-channel-text go through rgb(var(--sp-text-base-rgb)) and
        // --sys-sidebar-text* through rgb(var(--sp-nav-text-rgb)), the same -rgb token their -rgb form uses.
        expect(mismatched.sort()).toEqual([
            expect.stringMatching(/^--sys-center-channel-color: .* > rgb\(var\(--sp-text-base-rgb\)\)/),
            expect.stringMatching(/^--sys-denim-center-channel-text: .* > rgb\(var\(--sp-text-base-rgb\)\)/),
        ]);
        expect(chain('--sys-center-channel-color-rgb')).toEqual([
            '--sys-center-channel-color-rgb', '--sp-text-base-rgb', '--center-channel-color-rgb', expect.stringMatching(TRIPLE),
        ]);
    });

    test('an element inside the console inherits from <html>: the vars are declared on no other selector', () => {
        const el = document.createElement('div');
        el.className = 'admin-console';
        document.body.appendChild(el);
        for (const sheet of Array.from(document.styleSheets)) {
            for (const rule of Array.from(sheet.cssRules)) {
                if (rule instanceof CSSStyleRule && rule.style.getPropertyValue('--sys-button-bg')) {
                    expect(el.matches(rule.selectorText)).toBe(false);
                }
            }
        }
        el.remove();
    });
});

describe('consumers still work (edge 5)', () => {
    const uses = new Map<string, string[]>();
    for (const f of walkScss(srcDir)) {
        const text = stripComments(fs.readFileSync(f, 'utf8'));
        for (const m of text.matchAll(/rgba?\(\s*var\((--sys-[\w-]+)\)/g)) {
            const rel = path.relative(srcDir, f).split(path.sep).join('/');
            uses.set(m[1], [...(uses.get(m[1]) ?? []), rel]);
        }
    }

    // Pre-existing (not from this diff): consumers of --sys-* names that were never defined upstream either.
    const KNOWN_UNDEFINED = ['--sys-color-sidebar-text-rgb', '--sys-white-rgb'];

    test('consumers exist', () => {
        expect(uses.size).toBeGreaterThan(5);
    });

    test('every rgb()/rgba() consumer uses an -rgb var', () => {
        expect([...uses.keys()].filter((v) => !v.endsWith('-rgb'))).toEqual([]);
    });

    test('every consumed -rgb var is defined in the sys file, apart from the known pre-existing gaps', () => {
        const undefinedUses = [...uses.keys()].filter((v) => !sysDefs.has(v)).sort();
        expect(undefinedUses).toEqual(KNOWN_UNDEFINED);
    });

    test.each([
        ['--sys-sidebar-text-rgb', ['--sys-sidebar-text-rgb', '--sp-nav-text-rgb', '--sidebar-text-rgb']],
        ['--sys-center-channel-color-rgb', ['--sys-center-channel-color-rgb', '--sp-text-base-rgb', '--center-channel-color-rgb']],
    ])('%s is consumed in rgba() and resolves through the -rgb token to a triple', (prop, steps) => {
        expect(uses.get(prop as string)?.length).toBeGreaterThan(0);
        const c = resolveChain(prop as string);
        expect(c.slice(0, 3)).toEqual(steps);
        expect(c[3]).toMatch(TRIPLE);
    });

    test('a bare var(--sys-*-rgb) outside rgb()/rgba() only feeds another -rgb custom property', () => {
        const bad: string[] = [];
        for (const f of walkScss(srcDir).filter((x) => path.resolve(x) !== path.resolve(FILES.sys))) {
            const text = stripComments(fs.readFileSync(f, 'utf8')).replace(/rgba?\(\s*var\(--sys-[\w-]+\)/g, '');
            for (const m of text.matchAll(/^\s*([\w-]+)\s*:[^;]*var\((--sys-[\w-]+-rgb)\)/gm)) {
                if (!(/^--[\w-]+-rgb$/).test(m[1])) {
                    bad.push(`${path.relative(srcDir, f)}: ${m[1]} <- ${m[2]}`);
                }
            }
        }
        expect(bad).toEqual([]);
    });

    test('the kept --sys-away-indicator-dark-rgb literal has no consumer (its colour twin now follows --away-indicator-dark)', () => {
        // Finding: --sys-away-indicator-dark resolves to --away-indicator-dark (#c79e3f, 199, 158, 63) while the kept
        // -rgb literal is the old #997113. Harmless while nothing reads the -rgb form; this pins that.
        expect(resolveChain('--sys-away-indicator-dark')).toEqual(['--sys-away-indicator-dark', '--away-indicator-dark', '#c79e3f']);
        const readers = walkScss(srcDir).
            filter((f) => path.resolve(f) !== path.resolve(FILES.sys)).
            filter((f) => stripComments(fs.readFileSync(f, 'utf8')).includes('--sys-away-indicator-dark-rgb'));
        expect(readers).toEqual([]);
    });

    test('every consumed -rgb var resolves to an r, g, b triple', () => {
        const bad = [...uses.keys()].
            filter((v) => sysDefs.has(v)).
            map((v) => resolveChain(v)).
            filter((c) => !TRIPLE.test(c[c.length - 1]));
        expect(bad).toEqual([]);
    });
});

describe('token rule (edge 6)', () => {
    // ADR-053 bans the -rgb forms of the base theme slots (except --button-bg-rgb). The 3b.4.20 AC asks the -rgb
    // variants to point at the matching --*-rgb theme variable, so these are the accepted exceptions here; the list is
    // pinned so a new one is noticed.
    test('tokenViolations flags only the AC-mandated -rgb theme slots', () => {
        const flagged = tokenViolations(decls).map((m) => (/^banned var (--[\w-]+)/).exec(m)?.[1] ?? m).sort();
        expect(flagged).toEqual([
            '--away-indicator-rgb',
            '--button-color-rgb',
            '--center-channel-bg-rgb',
            '--dnd-indicator-rgb',
            '--link-color-rgb',
            '--online-indicator-rgb',
            '--sidebar-bg-rgb',
        ]);
    });

    test('the flagged slots have no --sp-*-rgb token to use instead (only text-base and nav-text exist)', () => {
        // So ADR-053's allowed list (or an ADR-056 note) has to name these -rgb forms for _sys_css_variables.scss;
        // the rule itself offers no compliant alternative.
        const rgbTokens = [...tokenDefs.keys()].filter((k) => k.endsWith('-rgb')).sort();
        expect(rgbTokens).toEqual(['--sp-nav-text-rgb', '--sp-text-base-rgb']);
    });

    test('no colour (non-rgb) --sys-* var uses a banned theme var', () => {
        expect(tokenViolations(sysColourDecls.filter((d) => !d.prop.endsWith('-rgb')))).toEqual([]);
    });
});
