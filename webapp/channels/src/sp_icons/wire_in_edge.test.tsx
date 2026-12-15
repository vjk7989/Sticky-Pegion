// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// Edge cases for wiring the sp_icons set into the app (3b.3.4, ADR-046):
// CSS cascade against the compass font, jest and webpack resolution, TS types.

import {spawnSync} from 'child_process';
import fs from 'fs';
import path from 'path';

import postcss from 'postcss';
import type {Rule} from 'postcss';
import selectorParser from 'postcss-selector-parser';
import React from 'react';

import {render} from 'tests/react_testing_utils';

const CHANNELS = path.join(__dirname, '..', '..');
const SP_COMPONENTS = path.join(__dirname, 'components');
const COMPASS_PKG = path.join(CHANNELS, '..', 'node_modules', '@mattermost', 'compass-icons');
const COMPASS_CSS = path.join(COMPASS_PKG, 'css', 'compass-icons.css');
const SP_CSS = path.join(__dirname, 'icons.css');

type Specificity = [number, number, number];

// Legacy single-colon pseudo-elements count as pseudo-elements, not pseudo-classes.
const LEGACY_PSEUDO_ELEMENTS = new Set([':before', ':after', ':first-line', ':first-letter']);

function specificity(selector: string): Specificity {
    const spec: Specificity = [0, 0, 0];
    selectorParser((root) => {
        root.walk((node) => {
            if (node.type === 'id') {
                spec[0]++;
            } else if (node.type === 'class' || node.type === 'attribute') {
                spec[1]++;
            } else if (node.type === 'tag') {
                spec[2]++;
            } else if (node.type === 'pseudo') {
                if (node.value.startsWith('::') || LEGACY_PSEUDO_ELEMENTS.has(node.value)) {
                    spec[2]++;
                } else {
                    spec[1]++;
                }
            }
        });
    }).processSync(selector);
    return spec;
}

function compare(a: Specificity, b: Specificity) {
    for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i]) {
            return a[i] - b[i];
        }
    }
    return 0;
}

const GLYPH_SELECTOR = /^\.icon-([a-z0-9-]+):{1,2}before$/;

function parseCss(file: string) {
    const root = postcss.parse(fs.readFileSync(file, 'utf8'), {from: file});
    const glyphRules = new Map<string, {rule: Rule; selector: string}>();
    const baseRules: Array<{rule: Rule; selector: string}> = [];
    root.walkRules((rule) => {
        if (rule.parent?.type !== 'root') {
            return; // @media / @font-face nested rules are not the cascade under test.
        }
        for (const selector of rule.selectors) {
            const glyph = GLYPH_SELECTOR.exec(selector);
            if (glyph) {
                glyphRules.set(glyph[1], {rule, selector});
            } else if ((/^\[class[\^*]="\s?icon-"\]:{1,2}before$/).test(selector)) {
                baseRules.push({rule, selector});
            }
        }
    });
    return {root, glyphRules, baseRules};
}

function declValue(rule: Rule, prop: string) {
    let value: string | undefined;
    rule.walkDecls(prop, (decl) => {
        value = decl.value;
    });
    return value;
}

const compass = parseCss(COMPASS_CSS);
const ours = parseCss(SP_CSS);
const compassGlyphs = [...compass.glyphRules.keys()];
const SAMPLE = [compassGlyphs[0], compassGlyphs[compassGlyphs.length - 1], 'globe', 'mattermost'];

describe('sp_icons wire-in: CSS cascade (AC 1)', () => {
    test('both stylesheets parse and the sample glyphs exist in compass', () => {
        expect(compassGlyphs.length).toBeGreaterThan(300);
        expect(ours.glyphRules.size).toBeGreaterThan(300);
        for (const glyph of SAMPLE) {
            expect(compass.glyphRules.has(glyph)).toBe(true);
        }
    });

    test('entry.tsx imports compass css once, then compass-ui, then the bridge, then icons.css', () => {
        const entry = fs.readFileSync(path.join(__dirname, '..', 'entry.tsx'), 'utf8');
        const imports = [...entry.matchAll(/^import\s+'([^']+)';/gm)].map((m) => m[1]);
        const at = (spec: string) => imports.indexOf(spec);

        expect(imports.filter((s) => s === '@mattermost/compass-icons/css/compass-icons.css')).toHaveLength(1);
        expect(imports.filter((s) => s === './sp_icons/icons.css')).toHaveLength(1);
        expect(at('@mattermost/compass-icons/css/compass-icons.css')).toBeGreaterThan(-1);
        expect(at('@mattermost/compass-ui/styles')).toBeGreaterThan(at('@mattermost/compass-icons/css/compass-icons.css'));
        expect(at('./sass/tokens/_compass_bridge.scss')).toBeGreaterThan(at('@mattermost/compass-ui/styles'));
        expect(at('./sp_icons/icons.css')).toBeGreaterThan(at('./sass/tokens/_compass_bridge.scss'));

        // Nothing after icons.css pulls in another copy of the compass glyph css.
        const after = imports.slice(at('./sp_icons/icons.css') + 1);
        expect(after.some((s) => s.includes('compass-icons'))).toBe(false);
    });

    test.each(SAMPLE)('glyph %s: our rule has equal specificity to compass and comes later', (glyph) => {
        const theirs = compass.glyphRules.get(glyph)!;
        const mine = ours.glyphRules.get(glyph);

        expect(mine).toBeDefined();
        expect(compare(specificity(mine!.selector), specificity(theirs.selector))).toBe(0);
        expect(specificity(theirs.selector)).toEqual([0, 1, 1]);

        // Compass sets the font glyph; our matching rule paints the mask.
        // (escaped like '\e805', or a literal astral-plane char for the newest glyphs).
        const glyphContent = declValue(theirs.rule, 'content');
        expect(glyphContent).toMatch(/^'.+'$/);
        expect(glyphContent).not.toBe("''");
        expect(declValue(mine!.rule, 'mask-image')).toMatch(/^url\("data:image\/svg\+xml,/);
        expect(declValue(mine!.rule, '-webkit-mask-image')).toBe(declValue(mine!.rule, 'mask-image'));
    });

    test.each(SAMPLE)('glyph %s: the font glyph is blanked by a later rule of equal specificity', (glyph) => {
        const theirs = specificity(compass.glyphRules.get(glyph)!.selector);
        const mine = ours.glyphRules.get(glyph)!.rule;

        // Our glyph rule either leaves content alone or blanks it; it never restores the font glyph.
        const own = declValue(mine, 'content');
        expect(own === undefined || own === "''").toBe(true);

        // The base rule blanks content and is at least as specific as the compass glyph rule,
        // so with the later source order it wins.
        expect(ours.baseRules.length).toBeGreaterThanOrEqual(2);
        for (const base of ours.baseRules) {
            expect(declValue(base.rule, 'content')).toBe("''");
            expect(compare(specificity(base.selector), theirs)).toBeGreaterThanOrEqual(0);
        }
    });

    test('the base rule covers both compass attribute selectors', () => {
        const ourSelectors = ours.baseRules.map((b) => b.selector.replace('::', ':'));
        for (const base of compass.baseRules) {
            expect(ourSelectors).toContain(base.selector.replace('::', ':'));
        }
    });

    test('icons.css uses no !important, so plugin rules can still override it', () => {
        const important: string[] = [];
        ours.root.walkDecls((decl) => {
            if (decl.important) {
                important.push(`${(decl.parent as Rule).selector} { ${decl.prop} }`);
            }
        });
        expect(important).toEqual([]);
    });

    test('icons.css rules stay at or below compass specificity (except .fa.fa-x, which must beat FA; no selector out-ranks a plugin .icon-x rule)', () => {
        const tooStrong: string[] = [];
        ours.root.walkRules((rule) => {
            for (const selector of rule.selectors) {
                if (!selector.startsWith('.fa.fa-') && compare(specificity(selector), [0, 1, 1]) > 0) {
                    tooStrong.push(selector);
                }
            }
        });
        expect(tooStrong).toEqual([]);
    });

    test('gap: every compass glyph class has a matching rule in icons.css', () => {
        const missing = compassGlyphs.filter((glyph) => !ours.glyphRules.has(glyph));
        expect(missing).toEqual([]);
    });

    test('our glyph classes are the compass ones (no stray names)', () => {
        const extra = [...ours.glyphRules.keys()].filter((glyph) => !compass.glyphRules.has(glyph));
        expect(extra).toEqual([]);
    });
});

describe('sp_icons wire-in: jest resolution matrix (AC 2)', () => {
    test.each([
        ['@mattermost/compass-icons/components', 'index.js'],
        ['@mattermost/compass-icons/components/close', 'close.js'],
        ['@mattermost/compass-icons/components/close.js', 'close.js'],
        ['@mattermost/compass-icons/components/props', 'props.js'],
        ['@mattermost/compass-icons/components/props.js', 'props.js'],
        ['@mattermost/compass-icons/components/close-circle.js', 'close-circle.js'],
    ])('%s -> src/sp_icons/components/%s', (request, file) => {
        expect(require.resolve(request)).toBe(path.join(SP_COMPONENTS, file));
    });

    test.each([
        '@mattermost/compass-icons/components/no-such-icon',
        '@mattermost/compass-icons/components/no-such-icon.js',
    ])('%s fails to resolve instead of mapping elsewhere', (request) => {
        expect(() => require.resolve(request)).toThrow();
    });

    test('a look-alike package path is not captured by the mapper', () => {
        expect(() => require.resolve('@mattermost/compass-icons/components-extra')).toThrow();
    });

    test('compass css still resolves inside node_modules, not to sp_icons', () => {
        const resolved = require.resolve('@mattermost/compass-icons/css/compass-icons.css');

        expect(resolved).toContain(`${path.sep}node_modules${path.sep}`);
        expect(resolved).not.toContain('sp_icons');
        expect(fs.existsSync(COMPASS_CSS)).toBe(true);
    });

    test('other compass-icons entries (IconGlyphs) still come from the real package', () => {
        const resolved = require.resolve('@mattermost/compass-icons/IconGlyphs');

        expect(resolved.startsWith(COMPASS_PKG)).toBe(true);
    });

    test('props stub is an empty default export', () => {
        expect(require('@mattermost/compass-icons/components/props').default).toEqual({});
    });

    test('the bare, named and .js forms are the same module instance', () => {
        const {CloseIcon} = require('@mattermost/compass-icons/components');

        expect(require('@mattermost/compass-icons/components/close').default).toBe(CloseIcon);
        expect(require('@mattermost/compass-icons/components/close.js').default).toBe(CloseIcon);
    });

    test('every icon compass-ui requires is in our set', () => {
        const dist = path.join(CHANNELS, '..', 'node_modules', '@mattermost', 'compass-ui', 'dist');
        const names = new Set<string>();
        const walk = (dir: string) => {
            for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    walk(full);
                } else if (entry.name.endsWith('.cjs')) {
                    for (const m of fs.readFileSync(full, 'utf8').matchAll(/compass-icons\/components\/([a-z0-9-]+)(?:\.js)?"/g)) {
                        names.add(m[1]);
                    }
                }
            }
        };
        walk(dist);

        expect(names.size).toBeGreaterThan(0);
        const missing = [...names].filter((name) => !fs.existsSync(path.join(SP_COMPONENTS, `${name}.js`)));
        expect(missing).toEqual([]);
    });

    test('compass-ui Checkbox renders our stroke check icon', () => {
        const {Checkbox} = require('@mattermost/compass-ui');
        const {CheckIcon} = require('@mattermost/compass-icons/components');
        const {container} = render(<Checkbox defaultChecked={true}/>);
        const svg = container.querySelector('svg');

        expect(svg).not.toBeNull();
        expect(svg!.getAttribute('stroke-width')).toBe('1.5');
        expect(svg!.getAttribute('fill')).toBe('none');

        const {container: ref} = render(<CheckIcon/>);
        const expected = [...ref.querySelectorAll('svg > *')].map((n) => n.outerHTML);
        expect([...svg!.children].map((n) => n.outerHTML)).toEqual(expected);
    });

    test('compass-ui Checkbox indeterminate renders our stroke minus icon', () => {
        const {Checkbox} = require('@mattermost/compass-ui');
        const {container} = render(<Checkbox indeterminate={true}/>);

        expect(container.innerHTML).toContain('stroke-width="1.5"');
    });
});

describe('sp_icons wire-in: webpack alias (AC 2)', () => {
    // Loads webpack.config.js in a child node (sync export: no npm_lifecycle_event) and resolves
    // with webpack's own enhanced-resolve against config.resolve.
    const probe = `
        const path = require('path');
        const cwd = process.argv[1];
        delete process.env.npm_lifecycle_event;
        const config = require(path.join(cwd, 'webpack.config.js'));
        const er = require(require.resolve('enhanced-resolve', {paths: [require.resolve('webpack', {paths: [cwd]})]}));
        const resolve = er.create.sync({...config.resolve, fallback: undefined, conditionNames: ['import', 'module', 'browser', 'default'], mainFields: ['browser', 'module', 'main']});
        const cui = path.join(cwd, '..', 'node_modules', '@mattermost', 'compass-ui', 'dist', 'components', 'chip');
        const cases = [
            [cwd, '@mattermost/compass-icons/components'],
            [cwd, '@mattermost/compass-icons/components/close'],
            [cwd, '@mattermost/compass-icons/components/close.js'],
            [cwd, '@mattermost/compass-icons/components/no-such-icon'],
            [cwd, '@mattermost/compass-icons/css/compass-icons.css'],
            [cui, '@mattermost/compass-icons/components/close-circle.js'],
        ];
        const out = cases.map(([from, req]) => { try { return resolve(from, req); } catch (e) { return null; } });
        process.stdout.write(JSON.stringify(out));
    `;

    let results: Array<string | null>;

    beforeAll(() => {
        // eslint-disable-next-line no-process-env
        const run = spawnSync(process.execPath, ['-e', probe, CHANNELS], {encoding: 'utf8', timeout: 60000, env: {...process.env, npm_lifecycle_event: ''}});
        if (run.status !== 0) {
            throw new Error(`webpack probe failed: ${run.stderr}`);
        }
        results = JSON.parse(run.stdout);
    });

    test('bare form resolves to src/sp_icons/components/index.js', () => {
        expect(results[0]).toBe(path.join(SP_COMPONENTS, 'index.js'));
    });

    test('/close and /close.js resolve to src/sp_icons/components/close.js', () => {
        expect(results[1]).toBe(path.join(SP_COMPONENTS, 'close.js'));
        expect(results[2]).toBe(path.join(SP_COMPONENTS, 'close.js'));
    });

    test('an unknown icon fails to resolve', () => {
        expect(results[3]).toBeNull();
    });

    test('compass css resolves to the real package', () => {
        expect(results[4]).toBe(COMPASS_CSS);
    });

    test('an import from inside node_modules/@mattermost/compass-ui is aliased too', () => {
        expect(results[5]).toBe(path.join(SP_COMPONENTS, 'close-circle.js'));
    });
});

describe('sp_icons wire-in: TypeScript types (AC 3)', () => {
    const tsconfig = fs.readFileSync(path.join(CHANNELS, 'tsconfig.json'), 'utf8');

    test('tsconfig does not path-map compass-icons to sp_icons', () => {
        expect(tsconfig).not.toMatch(/compass-icons/);
        expect(tsconfig).not.toMatch(/sp_icons/);
    });

    test('checkJs is off, so the generated .js components are not type-checked', () => {
        expect(tsconfig).toMatch(/"allowJs":\s*true/);
        expect(tsconfig).not.toMatch(/"checkJs":\s*true/);
    });

    test('the real package still ships the declarations TS resolves', () => {
        expect(fs.existsSync(path.join(COMPASS_PKG, 'components', 'index.d.ts'))).toBe(true);
        expect(fs.existsSync(path.join(COMPASS_PKG, 'components', 'close.d.ts'))).toBe(true);
        expect(fs.existsSync(path.join(COMPASS_PKG, 'components', 'props.d.ts'))).toBe(true);
    });

    test('sp_icons/components ships no .d.ts that could shadow the real types', () => {
        expect(fs.readdirSync(SP_COMPONENTS).filter((f) => f.endsWith('.d.ts'))).toEqual([]);
    });
});
