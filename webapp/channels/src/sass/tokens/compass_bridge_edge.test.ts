// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import * as sass from 'sass';

// Edge cases for the compass-ui bridge (sub-task 3b.2.5, ADR-043). The bridge is checked on its compiled CSS,
// so nesting, media queries or layers added later cannot hide behind the source text.

const channelsRoot = path.resolve(__dirname, '../../..');
const webappRoot = path.resolve(channelsRoot, '..');
const bridgePath = path.join(__dirname, '_compass_bridge.scss');
const spTokensPath = path.resolve(__dirname, '../base/_sp_tokens.scss');
const cssVariablesPath = path.resolve(__dirname, '../base/_css_variables.scss');
const entryPath = path.join(channelsRoot, 'src', 'entry.tsx');
const compassDist = path.join(webappRoot, 'node_modules', '@mattermost', 'compass-ui', 'dist');
const compassCssPath = path.join(compassDist, 'compass-ui.css');

const THEME_SELECTORS: Record<string, string> = {
    light: 'html[data-sp-theme="light"]',
    dark: 'html[data-sp-theme="dark"]',
    'custom-light': 'html[data-sp-theme="custom-light"]',
    'custom-dark': 'html[data-sp-theme="custom-dark"]',
};

const GENERIC_FAMILIES = ['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace'];

type Block = {selectors: string[]; decls: Array<[string, string]>};

// Innermost `selector { decls }` blocks; wrapping at-rules (@layer, @media) are skipped, not flattened.
function parseBlocks(css: string): Block[] {
    const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const blocks: Block[] = [];
    for (const m of noComments.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
        const selectors = m[1].split(',').map((s) => s.trim()).filter(Boolean);
        const decls = [...m[2].matchAll(/(--[\w-]+)\s*:\s*([^;]*);?/g)].map((d): [string, string] => [d[1], d[2].trim()]);
        blocks.push({selectors, decls});
    }
    return blocks;
}

const varRefs = (value: string) => [...value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]);

type Graph = Map<string, Set<string>>;

function addToGraph(graph: Graph, blocks: Block[]) {
    for (const {decls} of blocks) {
        for (const [name, value] of decls) {
            const edges = graph.get(name) ?? new Set<string>();
            varRefs(value).forEach((ref) => edges.add(ref));
            graph.set(name, edges);
        }
    }
}

// Returns one cycle as a path of names, or null.
function findCycle(graph: Graph): string[] | null {
    const state = new Map<string, 'visiting' | 'done'>();
    const stack: string[] = [];
    const visit = (node: string): string[] | null => {
        if (state.get(node) === 'done') {
            return null;
        }
        if (state.get(node) === 'visiting') {
            return [...stack.slice(stack.indexOf(node)), node];
        }
        state.set(node, 'visiting');
        stack.push(node);
        for (const next of graph.get(node) ?? []) {
            const cycle = visit(next);
            if (cycle) {
                return cycle;
            }
        }
        stack.pop();
        state.set(node, 'done');
        return null;
    };
    for (const node of graph.keys()) {
        const cycle = visit(node);
        if (cycle) {
            return cycle;
        }
    }
    return null;
}

function transitiveDeps(graph: Graph, start: string): Set<string> {
    const seen = new Set<string>();
    const queue = [...(graph.get(start) ?? [])];
    while (queue.length) {
        const n = queue.shift()!;
        if (!seen.has(n)) {
            seen.add(n);
            queue.push(...(graph.get(n) ?? []));
        }
    }
    return seen;
}

function listCssFiles(dir: string): string[] {
    return fs.readdirSync(dir, {withFileTypes: true}).flatMap((e) => {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            return listCssFiles(p);
        }
        return e.name.endsWith('.css') ? [p] : [];
    });
}

const bridgeSource = fs.readFileSync(bridgePath, 'utf8');
const bridgeCss = sass.compile(bridgePath).css;
const spTokensCss = fs.readFileSync(spTokensPath, 'utf8');
const cssVariablesCss = fs.readFileSync(cssVariablesPath, 'utf8');
const compassCss = fs.readFileSync(compassCssPath, 'utf8');

const bridgeBlocks = parseBlocks(bridgeCss);
const bridgeDecls = bridgeBlocks.flatMap((b) => b.decls);
const bridgeNames = bridgeDecls.map(([name]) => name);
const spBlocks = parseBlocks(spTokensCss);
const compassBlocks = parseBlocks(compassCss);

// --sp-* names visible on <html> for a theme: :root always matches, plus the theme's own attribute selector.
function spDefinedFor(theme: string): Map<string, string> {
    const defined = new Map<string, string>();
    for (const {selectors, decls} of spBlocks) {
        if (selectors.includes(':root') || selectors.includes(THEME_SELECTORS[theme])) {
            decls.forEach(([n, v]) => defined.set(n, v));
        }
    }
    return defined;
}

describe('compass bridge edge cases', () => {
    describe('compile', () => {
        test('_compass_bridge.scss compiles with sass and keeps every declaration', () => {
            expect(() => sass.compile(bridgePath)).not.toThrow();
            expect(bridgeDecls.length).toBeGreaterThan(0);
            const sourceDecls = [...bridgeSource.matchAll(/^\s*(--[\w-]+)\s*:/gm)].map((m) => m[1]);
            expect(bridgeNames).toEqual(sourceDecls);
        });

        test('_sp_tokens.scss compiles with sass', () => {
            expect(() => sass.compile(spTokensPath)).not.toThrow();
        });

        test('the bridge compiles as a plain string too (no import or load-path dependency)', () => {
            expect(() => sass.compileString(bridgeSource)).not.toThrow();
        });
    });

    describe('AC: coverage of Huly equivalents', () => {
        test.each([
            ['radius', /^--radius-/],
            ['font family', /^--font-family-/],
            ['elevation/shadow', /^--elevation-/],
            ['motion', /^--(duration|ease)-/],
            ['focus ring', /^--focus-ring-color$/],
        ])('bridges at least one %s variable', (_label, re) => {
            expect(bridgeNames.some((n) => re.test(n))).toBe(true);
        });

        test('every bridged value is exactly one var(--sp-*) with no fallback or literal', () => {
            for (const [name, value] of bridgeDecls) {
                expect([name, value]).toEqual([name, expect.stringMatching(/^var\(--sp-[a-z0-9-]+\)$/)]);
            }
        });
    });

    describe('AC: every bridged name exists in compass-ui', () => {
        test('each bridged name is declared on :root in compass-ui.css (a root custom property, not component scoped)', () => {
            const compassRootNames = new Set(compassBlocks.filter((b) => b.selectors.includes(':root')).flatMap((b) => b.decls.map(([n]) => n)));
            const missing = bridgeNames.filter((n) => !compassRootNames.has(n));
            expect(missing).toEqual([]);
        });

        test('each bridged name is actually consumed via var() somewhere in compass-ui dist (bridge is not dead)', () => {
            const dist = listCssFiles(compassDist).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
            const unused = bridgeNames.filter((n) => !new RegExp(`var\\(\\s*${n}\\s*[,)]`).test(dist));
            expect(unused).toEqual([]);
        });
    });

    describe('AC: only defined --sp-* tokens are referenced', () => {
        test.each(Object.keys(THEME_SELECTORS))('every var(--sp-*) in the bridge is defined, transitively, for the %s theme', (theme) => {
            const defined = spDefinedFor(theme);
            const undefinedRefs: string[] = [];
            const queue = bridgeDecls.flatMap(([, v]) => varRefs(v));
            const seen = new Set<string>();
            while (queue.length) {
                const ref = queue.shift()!;
                if (seen.has(ref) || !ref.startsWith('--sp-')) {
                    continue;
                }
                seen.add(ref);
                if (defined.has(ref)) {
                    queue.push(...varRefs(defined.get(ref)!));
                } else {
                    undefinedRefs.push(ref);
                }
            }
            expect(undefinedRefs).toEqual([]);
        });

        test('bridged tokens are theme invariant (defined in a :root-only block, so the bridge never flips by theme)', () => {
            const rootOnly = new Set(spBlocks.filter((b) => b.selectors.length === 1 && b.selectors[0] === ':root').flatMap((b) => b.decls.map(([n]) => n)));

            // --sp-focus is per-theme since 3b.4.1 (--button-bg in custom themes). The bridge sits on the <html> element
            // that carries data-sp-theme, so the var() still resolves there.
            const themed = bridgeDecls.flatMap(([, v]) => varRefs(v)).filter((r) => !rootOnly.has(r) && r !== '--sp-focus');
            expect(themed).toEqual([]);
        });
    });

    describe('unique declarations and selector', () => {
        test('each name is declared exactly once in the bridge source', () => {
            const names = [...bridgeSource.matchAll(/^\s*(--[\w-]+)\s*:/gm)].map((m) => m[1]);
            const dupes = names.filter((n, i) => names.indexOf(n) !== i);
            expect(dupes).toEqual([]);
        });

        test('the compiled bridge is a single :root rule', () => {
            expect(bridgeBlocks).toHaveLength(1);
            expect(bridgeBlocks[0].selectors).toEqual([':root']);
        });

        test('the bridge is not inside a media query, @supports, @layer or theme-attribute selector', () => {
            expect(bridgeCss).not.toMatch(/@(media|supports|layer|container)\b/);
            expect(bridgeCss).not.toMatch(/data-sp-theme|data-theme|\.dark|\.light/);
        });

        test('compass-ui tokens are layered, so the unlayered bridge outranks them regardless of import order', () => {
            // Unlayered styles beat every @layer at equal specificity. If compass-ui ever stops layering its
            // tokens, the bridge relies on source order alone and the import-order test below is what guards it.
            const tokenLayer = compassCss.indexOf('@layer compass-ui.tokens');
            const firstRadius = compassCss.indexOf('--radius-xs:');
            expect(tokenLayer).toBeGreaterThan(-1);
            expect(firstRadius).toBeGreaterThan(tokenLayer);
        });
    });

    describe('AC: no custom-property cycle', () => {
        const buildGraph = () => {
            const graph: Graph = new Map();
            addToGraph(graph, bridgeBlocks);
            addToGraph(graph, spBlocks);
            addToGraph(graph, parseBlocks(cssVariablesCss));
            addToGraph(graph, compassBlocks);
            return graph;
        };

        test('the var->var graph of bridge + _sp_tokens + _css_variables + compass-ui.css has no cycle', () => {
            expect(findCycle(buildGraph())).toBeNull();
        });

        test('the bridge defines no name that any --sp-* token depends on (e.g. --button-bg behind --sp-primary)', () => {
            const graph = buildGraph();
            const spDeps = new Set<string>();
            for (const name of graph.keys()) {
                if (name.startsWith('--sp-')) {
                    transitiveDeps(graph, name).forEach((d) => spDeps.add(d));
                }
            }
            expect(spDeps.has('--button-bg')).toBe(true);
            expect(bridgeNames.filter((n) => spDeps.has(n))).toEqual([]);
        });

        test('the bridge never defines an --sp-* name itself', () => {
            expect(bridgeNames.filter((n) => n.startsWith('--sp-'))).toEqual([]);
        });

        test('the cycle detector catches a --button-bg -> --sp-primary loop (negative control)', () => {
            const graph = buildGraph();
            addToGraph(graph, parseBlocks(':root { --button-bg: var(--sp-primary); }'));
            const cycle = findCycle(graph);
            expect(cycle).not.toBeNull();
            expect(cycle).toEqual(expect.arrayContaining(['--button-bg', '--sp-primary']));
        });

        test('the cycle detector handles a self reference and an empty graph', () => {
            expect(findCycle(new Map())).toBeNull();
            const selfLoop: Graph = new Map();
            addToGraph(selfLoop, parseBlocks(':root { --a: var(--a); }'));
            expect(findCycle(selfLoop)).toEqual(['--a', '--a']);
        });
    });

    describe('AC: import order in entry.tsx', () => {
        const imports = [...fs.readFileSync(entryPath, 'utf8').matchAll(/^import\s+'([^']+)';/gm)].map((m) => m[1]);
        const bridgeIdx = imports.findIndex((s) => s.endsWith('tokens/_compass_bridge.scss'));

        test('the bridge is imported exactly once, after @mattermost/compass-ui/styles', () => {
            expect(imports.filter((s) => s.includes('_compass_bridge')).length).toBe(1);
            const compassIdx = imports.indexOf('@mattermost/compass-ui/styles');
            expect(compassIdx).toBeGreaterThan(-1);
            expect(bridgeIdx).toBeGreaterThan(compassIdx);
        });

        test('the bridge is imported after sass/styles.scss, whose unlayered :root also declares some bridged names', () => {
            expect(imports.indexOf('./sass/styles.scss')).toBeGreaterThan(-1);
            expect(bridgeIdx).toBeGreaterThan(imports.indexOf('./sass/styles.scss'));
        });

        test('no stylesheet imported after the bridge redefines a bridged name', () => {
            const resolveCss = (spec: string) => (spec.startsWith('.') ? path.resolve(channelsRoot, 'src', spec) : path.join(webappRoot, 'node_modules', spec));
            const later = imports.slice(bridgeIdx + 1).filter((s) => (/\.(s?css)$/).test(s));
            expect(later).toContain('@mattermost/components/dist/index.esm.css');
            const clashes: string[] = [];
            for (const spec of later) {
                const file = resolveCss(spec);
                expect(fs.existsSync(file)).toBe(true);
                const text = fs.readFileSync(file, 'utf8');
                bridgeNames.filter((n) => new RegExp(`${n}\\s*:`).test(text)).forEach((n) => clashes.push(`${spec} ${n}`));
            }
            expect(clashes).toEqual([]);
        });
    });

    describe('overlap with the app _css_variables.scss', () => {
        test('documents the app-wide names the bridge also overrides (elevation and radius live in both)', () => {
            const appNames = new Set(parseBlocks(cssVariablesCss).flatMap((b) => b.decls.map(([n]) => n)));
            expect(bridgeNames.filter((n) => appNames.has(n)).sort()).toEqual(
                ['--elevation-2', '--elevation-3', '--elevation-4', '--radius-m', '--radius-s', '--radius-xs'],
            );
        });

        test('bridged radius tokens keep the app values (2/4/8px), so the radius override is visually neutral', () => {
            const app = new Map(parseBlocks(cssVariablesCss).flatMap((b) => b.decls));
            const sp = spDefinedFor('light');
            for (const [name, value] of bridgeDecls.filter(([n]) => n.startsWith('--radius-'))) {
                expect([name, sp.get(varRefs(value)[0])]).toEqual([name, app.get(name)]);
            }
        });
    });

    describe('font fallback', () => {
        test.each(['--font-family-body', '--font-family-heading'])('%s resolves to var(--sp-font-sans)', (name) => {
            expect(new Map(bridgeDecls).get(name)).toBe('var(--sp-font-sans)');
        });

        test.each(Object.keys(THEME_SELECTORS))('--sp-font-sans ends with a generic family fallback (%s)', (theme) => {
            const value = spDefinedFor(theme).get('--sp-font-sans');
            expect(value).toBeDefined();
            const families = value!.split(',').map((f) => f.trim().replace(/^['"]|['"]$/g, ''));
            expect(families.length).toBeGreaterThan(1);
            expect(GENERIC_FAMILIES).toContain(families[families.length - 1]);
        });
    });
});
