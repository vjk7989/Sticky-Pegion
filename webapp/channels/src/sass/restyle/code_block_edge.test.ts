// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';
import type {AtRule, Rule} from 'postcss';

// Edge cases for 3b.7.34 (ADR-053): code blocks paint one surface (.post-code), and the two highlight.js
// webpack rules match Windows paths. The cascade checks run on the compiled CSS and match selectors with
// jsdom against the DOM CodeBlock renders (code_block.tsx: .post-code > div.hljs > code).

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const nodeModules = [path.join(channelsRoot, 'node_modules'), path.join(path.dirname(channelsRoot), 'node_modules')];

const read = (...p: string[]) => fs.readFileSync(path.join(...p), 'utf8');

function loadSass() {
    // Load the Node build explicitly: the jsdom environment would otherwise resolve the browser build.
    const entry = nodeModules.map((d) => path.join(d, 'sass', 'sass.node.js')).find((c) => fs.existsSync(c));
    if (!entry) {
        throw new Error('sass.node.js not found');
    }
    return require(entry);
}

function compile(source: string, file: string): string {
    const sass = loadSass();
    return sass.compileString(source, {
        loadPaths: [sassDir, srcDir],
        url: new URL(`file:///${file.replace(/\\/g, '/')}`),
        quietDeps: true,
        logger: sass.Logger.silent,
    }).css;
}

function walkScss(dir: string, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walkScss(full, out);
        } else if (entry.name.endsWith('.scss')) {
            out.push(full);
        }
    }
    return out;
}

function hljsModule(): string {
    const dir = nodeModules.map((d) => path.join(d, 'highlight.js')).find((d) => fs.existsSync(d));
    if (!dir) {
        throw new Error('highlight.js not found');
    }
    return dir;
}

// ---- specificity ----------------------------------------------------------------------------------------

type Specificity = [number, number, number];

function compareSpec(a: Specificity, b: Specificity): number {
    for (let i = 0; i < 3; i++) {
        if (a[i] !== b[i]) {
            return a[i] - b[i];
        }
    }
    return 0;
}

// Enough for the compiled selectors that reach a code block: ids, classes, attributes, pseudo-classes,
// :not/:is/:has (most specific argument), :where (zero), pseudo-elements and type selectors.
function specificity(sel: string): Specificity {
    const spec: Specificity = [0, 0, 0];
    let s = sel;
    s = s.replace(/:where\((?:[^()]|\([^()]*\))*\)/g, '');
    s = s.replace(/:(?:not|is|has)\(((?:[^()]|\([^()]*\))*)\)/g, (_, arg: string) => {
        const best = arg.split(',').map((p) => specificity(p.trim())).reduce((m, p) => (compareSpec(p, m) > 0 ? p : m), [0, 0, 0] as Specificity);
        spec[0] += best[0];
        spec[1] += best[1];
        spec[2] += best[2];
        return ' ';
    });
    s = s.replace(/\[[^\]]*\]/g, () => {
        spec[1]++;
        return ' ';
    });
    s = s.replace(/::[-a-zA-Z]+(\([^)]*\))?/g, () => {
        spec[2]++;
        return ' ';
    });
    s = s.replace(/#[-_a-zA-Z0-9]+/g, () => {
        spec[0]++;
        return ' ';
    });
    s = s.replace(/\.[-_a-zA-Z0-9]+/g, () => {
        spec[1]++;
        return ' ';
    });
    s = s.replace(/:[-a-zA-Z]+(\([^)]*\))?/g, () => {
        spec[1]++;
        return ' ';
    });
    s.replace(/(^|[\s>+~(])([a-zA-Z][-a-zA-Z0-9]*)/g, () => {
        spec[2]++;
        return ' ';
    });
    return spec;
}

// ---- compiled stylesheet ----------------------------------------------------------------------------------

type Decl = {prop: string; value: string; important: boolean; selector: string; spec: Specificity; order: number; file: string};

// Every source that styles hljs or a post code block: the app stylesheet (without the `~` vendor imports
// sass cannot resolve) plus each component stylesheet that mentions hljs or post-code.
const stylesPath = path.join(sassDir, 'styles.scss');
const componentScss = walkScss(path.join(srcDir, 'components')).filter((f) => (/hljs|post-code/).test(fs.readFileSync(f, 'utf8')));
const sources: Array<[string, string]> = [
    ['src/sass/styles.scss', compile(read(stylesPath).replace(/@import '~[^']+';/g, ''), stylesPath)],
    ...componentScss.map((f) => [path.relative(channelsRoot, f), compile(fs.readFileSync(f, 'utf8'), f)] as [string, string]),
];

const BACKGROUND_PROPS = ['background', 'background-color'];

function collectBackgroundDecls(): Decl[] {
    const out: Decl[] = [];
    const counter = {order: 0};
    for (const [file, css] of sources) {
        postcss.parse(css).walkRules((rule: Rule) => {
            // Keyframe steps are not selectors.
            if (rule.parent?.type === 'atrule' && (/keyframes$/).test((rule.parent as AtRule).name)) {
                return;
            }

            // Print styles do not apply on screen.
            for (let p = rule.parent; p; p = p.parent as typeof p) {
                if (p.type === 'atrule' && (p as AtRule).name === 'media' && (/\bprint\b/).test((p as AtRule).params) && !(/\bscreen\b/).test((p as AtRule).params)) {
                    return;
                }
            }
            rule.walkDecls((d) => {
                if (!BACKGROUND_PROPS.includes(d.prop)) {
                    return;
                }
                counter.order++;
                for (const selector of rule.selectors) {
                    out.push({prop: d.prop, value: d.value, important: Boolean(d.important), selector, spec: specificity(selector), order: counter.order, file});
                }
            });
        });
    }
    return out;
}

const decls = collectBackgroundDecls();

function matches(el: Element, selector: string): boolean {
    // Pseudo-elements never style the element itself; state pseudo-classes are tried without the state.
    if ((/::|:(before|after|placeholder|selection)\b/).test(selector)) {
        return false;
    }
    try {
        return el.matches(selector.replace(/:(hover|focus|focus-visible|focus-within|active)\b/g, ''));
    } catch {
        return false;
    }
}

function winner(el: Element): Decl | undefined {
    return decls.
        filter((d) => matches(el, d.selector)).
        sort((a, b) => (Number(a.important) - Number(b.important)) || compareSpec(a.spec, b.spec) || (a.order - b.order)).
        pop();
}

const SEE_THROUGH = /^(transparent|inherit|none|initial|unset|rgba\([^)]*,\s*0\))$/;

// A post code block as CodeBlock renders it, inside the given ancestors.
function mount(wrappers: string): {block: Element; hljs: Element; code: Element} {
    document.body.innerHTML = '';
    const host = document.createElement('div');
    host.innerHTML = wrappers.replace('%BLOCK%', '<div class="post-code"><div class="post-code__overlay"></div><div class="hljs"><div class="post-code__line-numbers"></div><code>x</code></div></div>');
    document.body.appendChild(host);
    return {
        block: host.querySelector('.post-code') as Element,
        hljs: host.querySelector('.post-code > .hljs') as Element,
        code: host.querySelector('.post-code > .hljs > code') as Element,
    };
}

const CONTEXTS: Array<[string, string]> = [
    ['centre channel post', '<div class="app__body"><div class="app__content"><div class="post"><div class="post__body"><div class="post-message__text-container"><div class="post-message__text">%BLOCK%</div></div></div></div></div></div>'],
    ['highlighted post', '<div class="app__body"><div class="app__content"><div class="post post--highlight"><div class="post__body"><div class="post-message__text">%BLOCK%</div></div></div></div></div>'],
    ['RHS thread', '<div class="app__body"><div class="sidebar--right"><div class="post"><div class="post__body"><div class="post-message__text">%BLOCK%</div></div></div></div></div>'],
    ['search result', '<div class="app__body"><div class="search-item__container"><div class="post"><div class="post__body"><div class="post-message__text">%BLOCK%</div></div></div></div></div>'],
    ['message preview', '<div class="app__body"><div class="textbox-preview-area"><div class="post-message__text">%BLOCK%</div></div></div>'],
    ['file preview modal', '<div class="app__body"><div class="modal"><div class="modal-image"><div class="modal-image__wrapper"><div class="code-preview">%BLOCK%</div></div></div></div></div>'],
    ['bare', '%BLOCK%'],
];

describe('3b.7.34 code block single surface', () => {
    describe('AC: .post-code .hljs declarations', () => {
        const markdown = compile(read(sassDir, 'layout', '_markdown.scss'), path.join(sassDir, 'layout', '_markdown.scss'));
        const rule = (() => {
            let found: Rule | undefined;
            postcss.parse(markdown).walkRules((r) => {
                if (r.selectors.includes('.post-code .hljs')) {
                    found = r;
                }
            });
            return found as Rule;
        })();
        const value = (prop: string) => rule.nodes.filter((n) => n.type === 'decl' && n.prop === prop).map((n) => (n as {value: string}).value);

        test('the compiled rule exists exactly once in _markdown.scss', () => {
            let count = 0;
            postcss.parse(markdown).walkRules((r) => {
                count += r.selectors.filter((s) => s === '.post-code .hljs').length;
            });
            expect(count).toBe(1);
        });

        test.each([
            ['background', 'transparent'],
            ['margin', '0'],
            ['border', '0'],
            ['border-radius', 'inherit'],
            ['padding', '8.5px'],
        ])('compiled %s is %s, set once', (prop, expected) => {
            expect(value(prop)).toEqual([expected]);
        });

        test('no background-color longhand re-paints it after the shorthand', () => {
            expect(value('background-color')).toEqual([]);
        });
    });

    describe('no later or more specific rule paints the code block surface', () => {
        test.each(CONTEXTS)('%s: div.hljs resolves to a see-through background', (_, wrappers) => {
            const {hljs} = mount(wrappers);
            const win = winner(hljs);
            expect(win).toBeDefined();
            expect({selector: win?.selector, value: win?.value}).toEqual({selector: expect.any(String), value: expect.stringMatching(SEE_THROUGH)});
        });

        test.each(CONTEXTS)('%s: the inner code resolves to a see-through background', (_, wrappers) => {
            const {code} = mount(wrappers);
            const win = winner(code);
            expect(win).toBeDefined();
            expect({selector: win?.selector, value: win?.value}).toEqual({selector: expect.any(String), value: expect.stringMatching(SEE_THROUGH)});
        });

        test.each(CONTEXTS.filter(([name]) => name !== 'file preview modal'))('%s: .post-code itself paints --sp-code-bg (the one surface)', (_, wrappers) => {
            const {block} = mount(wrappers);
            expect(winner(block)?.value).toBe('var(--sp-code-bg)');
        });

        test('centre channel post: the winners are the ADR-053 rules, not a generic reset', () => {
            const {hljs, code} = mount(CONTEXTS[0][1]);
            expect(winner(hljs)?.selector).toBe('.post-code .hljs');
            expect(winner(code)?.selector).toBe('.post-code .hljs code');
        });

        test('.post-message__text code (0,1,1) loses to .post-code .hljs code (0,2,1) for the inner code', () => {
            expect(compareSpec(specificity('.post-code .hljs code'), specificity('.post-message__text code'))).toBeGreaterThan(0);
        });

        // Finding (pre-existing, not in the diff): `.help .hljs { background: #f8f8f8 }` in _markdown.scss has
        // the same specificity as `.post-code .hljs` and comes later, so a code block inside `.help` would get
        // a second surface. No component renders a `help` class today, so it has no user impact.
        test('documented: inside a .help ancestor the later .help .hljs rule wins', () => {
            const {hljs} = mount('<div class="help">%BLOCK%</div>');
            expect(winner(hljs)?.selector).toBe('.help .hljs');
            expect(winner(hljs)?.value).toBe('#f8f8f8');
        });
    });

    describe('hljs theme stylesheets', () => {
        const themes = ['github', 'monokai', 'base16/solarized-dark', 'base16/solarized-light'];

        test('constants.tsx imports exactly these four theme files', () => {
            const constants = read(srcDir, 'utils', 'constants.tsx');
            const imported = [...constants.matchAll(/from 'highlight\.js\/styles\/([^']+)\.css'/g)].map((m) => m[1]).sort();
            expect(imported).toEqual([...themes].sort());
        });

        test.each(themes)('%s.css: every .hljs background rule is beaten by .post-code .hljs (0,2,0)', (theme) => {
            const css = read(hljsModule(), 'styles', `${theme}.css`);
            const ours = specificity('.post-code .hljs');
            expect(ours).toEqual([0, 2, 0]);
            const hits: Array<[string, Specificity]> = [];
            postcss.parse(css).walkRules((rule) => {
                const paints = rule.nodes.some((n) => n.type === 'decl' && BACKGROUND_PROPS.includes(n.prop));
                for (const sel of rule.selectors) {
                    // Selectors that land on the .hljs element itself (not tokens inside it, not ::selection).
                    if (paints && (/(^|\s|>)(\w+)?\.hljs$/).test(sel.trim())) {
                        hits.push([sel, specificity(sel)]);
                    }
                }
            });
            expect(hits.map(([s]) => s)).toContain('.hljs');
            for (const [sel, spec] of hits) {
                expect({sel, beaten: compareSpec(ours, spec) > 0}).toEqual({sel, beaten: true});
            }
        });

        test.each(themes)('%s.css: the .hljs rule is (0,1,0) with an opaque background', (theme) => {
            const css = read(hljsModule(), 'styles', `${theme}.css`);
            let bg: string | undefined;
            postcss.parse(css).walkRules((rule) => {
                if (rule.selectors.includes('.hljs')) {
                    rule.walkDecls(/^background/, (d) => {
                        bg = d.value;
                    });
                }
            });
            expect(specificity('.hljs')).toEqual([0, 1, 0]);
            expect(bg).toMatch(/^#[0-9a-fA-F]{3,6}$/);
        });
    });
});

// ---- webpack ------------------------------------------------------------------------------------------------

const webpackConfig = read(channelsRoot, 'webpack.config.js');

function highlightRegex(key: 'exclude' | 'test'): RegExp {
    const lines = webpackConfig.split('\n').filter((l) => l.includes('highlight') && l.trim().startsWith(`${key}:`));
    expect(lines).toHaveLength(1);
    const m = lines[0].match(/:\s*\/(.*)\/([a-z]*),\s*$/);
    expect(m).not.toBeNull();
    return new RegExp((m as RegExpMatchArray)[1], (m as RegExpMatchArray)[2]);
}

function walkFiles(dir: string, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walkFiles(full, out);
        } else {
            out.push(full);
        }
    }
    return out;
}

describe('3b.7.34 webpack highlight.js rules', () => {
    const exclude = highlightRegex('exclude');
    const resourceTest = highlightRegex('test');

    test('AC: both rules use the [\\\\/]highlight\\.js[\\\\/] separator class', () => {
        expect(exclude.source).toBe('[\\\\/]highlight\\.js[\\\\/]');
        expect(resourceTest.source).toBe('[\\\\/]highlight\\.js[\\\\/].*\\.css$');
    });

    test('the exclude belongs to the css/scss loader rule and the test rule emits asset/resource', () => {
        expect(webpackConfig).toMatch(/test: \/\\\.\(css\|scss\)\$\/,\s*\n\s*exclude: \/\[\\\\\/\]highlight\\\.js\[\\\\\/\]\/,/);
        expect(webpackConfig).toMatch(/test: \/\[\\\\\/\]highlight\\\.js\[\\\\\/\]\.\*\\\.css\$\/,\s*\n\s*type: 'asset\/resource',/);
    });

    test('no POSIX-only highlight.js regex is left in the config', () => {
        expect(webpackConfig).not.toMatch(/\/\\\/highlight\\\.js\\\//);
    });

    describe('the exclude and the test select the same highlight.js CSS paths', () => {
        const cssFiles = walkFiles(path.join(hljsModule(), 'styles')).filter((f) => f.endsWith('.css'));

        test('there are theme files to check', () => {
            expect(cssFiles.length).toBeGreaterThan(4);
        });

        test.each([
            ['native', (f: string) => f],
            ['POSIX', (f: string) => f.replace(/\\/g, '/')],
            ['Windows', (f: string) => f.replace(/\//g, '\\')],
        ])('every real highlight.js/styles css file, %s separators: excluded from css-loader and emitted as a resource', (_, form) => {
            const misses = cssFiles.map(form).filter((f) => !exclude.test(f) || !resourceTest.test(f));
            expect(misses).toEqual([]);
        });

        test('the four imported themes resolve to paths both rules match', () => {
            for (const name of ['github.css', 'monokai.css', 'base16/solarized-dark.css', 'base16/solarized-light.css']) {
                // path.join gives the platform separator, as webpack's resolver does (backslashes on Windows).
                const resolved = path.join(hljsModule(), 'styles', ...name.split('/'));
                expect(fs.existsSync(resolved)).toBe(true);
                expect({resolved, exclude: exclude.test(resolved), test: resourceTest.test(resolved)}).toEqual({resolved, exclude: true, test: true});
            }
        });

        test.each([
            'C:\\x\\node_modules/highlight.js\\styles/github.css',
            'C:/x/node_modules\\highlight.js/styles\\base16\\solarized-dark.css',
            '\\\\server\\share\\node_modules\\highlight.js\\styles\\monokai.css',
            'C:\\x\\node_modules\\highlight.js\\styles\\github.min.css',
        ])('mixed / UNC Windows path %s matches both', (p) => {
            expect(exclude.test(p)).toBe(true);
            expect(resourceTest.test(p)).toBe(true);
        });
    });

    describe('rejections', () => {
        test.each([
            '/x/node_modules/highlight.js-foo/styles/a.css',
            'C:\\x\\node_modules\\highlight.js-foo\\styles\\a.css',
            '/x/node_modules/myhighlight.js/styles/a.css',
            'C:\\x\\node_modules\\myhighlight.js\\a.css',
            '/x/node_modules/foo/highlight.js.map',
            'C:\\x\\node_modules\\foo\\highlight.js.map',
            '/x/node_modules/foo/highlight.js',
            '/x/node_modules/highlightXjs/styles/a.css',
            '/x/node_modules/other/styles/a.css',
            'highlight.js/styles/a.css',
        ])('%s matches neither', (p) => {
            expect(exclude.test(p)).toBe(false);
            expect(resourceTest.test(p)).toBe(false);
        });

        test.each([
            '/x/node_modules/highlight.js/styles/github.css.map',
            '/x/node_modules/highlight.js/styles/github.scss',
            '/x/node_modules/highlight.js/lib/index.js',
        ])('%s is not a highlight.js CSS file for the resource rule', (p) => {
            expect(resourceTest.test(p)).toBe(false);
        });

        // Documented, not a defect: the regexes are case-sensitive, and a directory named exactly
        // `highlight.js` anywhere in the path (a nested copy, or a user folder) is matched.
        test('documented: case-sensitive, and any directory named highlight.js matches', () => {
            expect(resourceTest.test('C:\\x\\node_modules\\Highlight.JS\\styles\\a.css')).toBe(false);
            expect(resourceTest.test('/x/node_modules/pkg/node_modules/highlight.js/styles/a.css')).toBe(true);
            expect(resourceTest.test('/home/u/highlight.js/src/a.css')).toBe(true);
        });

        // Finding (pre-existing asymmetry, unchanged by the diff): highlight.js ships scss/*.scss. The
        // exclude drops them from css-loader but the resource rule only takes .css, so importing one would
        // reach sass-loader with no css-loader after it. Nothing imports one today.
        test('documented: highlight.js .scss files are excluded but not emitted, and none is imported', () => {
            const scss = path.join(hljsModule(), 'scss', 'github.scss');
            expect(exclude.test(scss)).toBe(true);
            expect(resourceTest.test(scss)).toBe(false);
            const importers = walkFiles(srcDir).filter((f) => (/\.(tsx?|jsx?|scss)$/).test(f) && (/highlight\.js\/scss\//).test(fs.readFileSync(f, 'utf8')));
            expect(importers).toEqual([]);
        });
    });

    describe('updateCodeTheme consumes the asset/resource URL', () => {
        const constants = read(srcDir, 'utils', 'constants.tsx');
        const utils = read(srcDir, 'utils', 'utils.tsx');

        test('every highlight.js theme import is a default import (asset/resource exports the URL as default)', () => {
            const lines = constants.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.includes('highlight.js/styles/'));
            expect(lines.length).toBe(4);
            for (const line of lines) {
                expect(line).toMatch(/^import [A-Za-z]\w* from 'highlight\.js\/styles\/[^']+\.css';$/);
            }
        });

        test('each imported identifier is used as a theme cssURL', () => {
            const ids = [...constants.matchAll(/^import (\w+) from 'highlight\.js\/styles\//gm)].map((m) => m[1]);
            for (const id of ids) {
                expect(constants).toMatch(new RegExp(`cssURL: ${id},`));
            }
        });

        test('updateCodeTheme fetches and links cssURL as a plain URL string', () => {
            const start = utils.indexOf('function updateCodeTheme(');
            expect(start).toBeGreaterThan(-1);
            const body = utils.slice(start, utils.indexOf('\n}\n', start));
            expect(body).toMatch(/\?\.cssURL;/);
            expect(body).toMatch(/xhr\.open\('GET', cssPath, true\)/);
            expect(body).toMatch(/stylesheet\.href = cssPath;/);

            // A css-loader module object would need .default or toString(); the URL string needs neither.
            expect(body).not.toMatch(/cssPath\.(default|toString)/);
        });
    });
});
