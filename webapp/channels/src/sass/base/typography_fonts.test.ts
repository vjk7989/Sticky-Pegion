// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// These tests check the bundled web fonts (DM Sans, Space Mono) against the stylesheet and the build config
// that reference them. They read files from disk; nothing is rendered.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const fontsDir = path.join(srcDir, 'fonts');
const typographyPath = path.join(sassDir, 'base', '_typography.scss');
const webpackConfigPath = path.join(channelsRoot, 'webpack.config.js');
const repoRoot = path.resolve(channelsRoot, '../..');

// _typography.scss is pulled into src/sass/styles.scss through meta.load-css. Sass does not rewrite url()s, so
// css-loader resolves them against the entry file's directory (src/sass), not the partial's.
const cssEntryDir = sassDir;

const LATIN_RANGE = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const LATIN_EXT_RANGE = 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';

const EXPECTED_FONT_FILES = [
    'dm-sans-latin-wght-normal.woff2',
    'dm-sans-latin-wght-italic.woff2',
    'dm-sans-latin-ext-wght-normal.woff2',
    'dm-sans-latin-ext-wght-italic.woff2',
    'space-mono-latin-400-normal.woff2',
    'space-mono-latin-700-normal.woff2',
    'space-mono-latin-ext-400-normal.woff2',
    'space-mono-latin-ext-700-normal.woff2',
];

const METROPOLIS_FILES = [
    'Metropolis-SemiBold.woff',
    'Metropolis-SemiBoldItalic.woff',
    'Metropolis-Regular.woff',
    'Metropolis-RegularItalic.woff',
    'Metropolis-Light.woff',
    'Metropolis-LightItalic.woff',
];

type FontFace = {
    raw: string;
    props: Record<string, string>;
    urls: string[];
};

function stripComments(css: string): string {
    return css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function parseFontFaces(css: string): FontFace[] {
    const faces: FontFace[] = [];
    const re = /@font-face\s*\{([^}]*)\}/g;
    let match;
    while ((match = re.exec(stripComments(css))) !== null) {
        const body = match[1];
        const props: Record<string, string> = {};
        for (const decl of body.split(';')) {
            const idx = decl.indexOf(':');
            if (idx === -1) {
                continue;
            }
            const name = decl.slice(0, idx).trim().toLowerCase();
            if (name) {
                props[name] = decl.slice(idx + 1).trim();
            }
        }
        faces.push({raw: body, props, urls: extractUrls(body)});
    }
    return faces;
}

function extractUrls(text: string): string[] {
    const urls: string[] = [];
    const re = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g;
    let match;
    while ((match = re.exec(text)) !== null) {
        urls.push(match[2].trim());
    }
    return urls;
}

function unquote(value: string): string {
    return value.replace(/^['"]|['"]$/g, '');
}

function normalizeRange(value: string): string {
    return value.replace(/\s+/g, '').toUpperCase();
}

function faceKey(face: FontFace): string {
    return [
        unquote(face.props['font-family'] ?? ''),
        face.props['font-style'] ?? '',
        face.props['font-weight'] ?? '',
    ].join('|');
}

function resolveFromEntry(url: string): string {
    return path.resolve(cssEntryDir, url);
}

function walk(dir: string, filter: (file: string) => boolean, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === 'node_modules' || entry.name === 'i18n') {
                continue;
            }
            walk(full, filter, out);
        } else if (filter(full)) {
            out.push(full);
        }
    }
    return out;
}

function gitDiffHead(...files: string[]): string {
    return execFileSync('git', ['diff', 'HEAD', '--', ...files], {cwd: repoRoot, encoding: 'utf8'});
}

const typography = fs.readFileSync(typographyPath, 'utf8');
const faces = parseFontFaces(typography);
const dmSansFaces = faces.filter((f) => unquote(f.props['font-family'] ?? '') === 'DM Sans');
const spaceMonoFaces = faces.filter((f) => unquote(f.props['font-family'] ?? '') === 'Space Mono');
const metropolisFaces = faces.filter((f) => unquote(f.props['font-family'] ?? '') === 'Metropolis');

describe('font files in src/fonts', () => {
    test.each(EXPECTED_FONT_FILES)('%s exists, is woff2 and larger than 10 KB', (file) => {
        const full = path.join(fontsDir, file);
        expect(fs.existsSync(full)).toBe(true);

        const buf = fs.readFileSync(full);
        expect(buf.subarray(0, 4).toString('latin1')).toBe('wOF2');
        expect(buf.length).toBeGreaterThan(10 * 1024);
    });

    test.each([
        ['OFL-DMSans.txt', 'DM Sans'],
        ['OFL-SpaceMono.txt', 'Space Mono'],
    ])('%s is the SIL Open Font License and names %s', (file, fontName) => {
        const full = path.join(fontsDir, file);
        expect(fs.existsSync(full)).toBe(true);

        const text = fs.readFileSync(full, 'utf8');
        expect(text).toContain('SIL OPEN FONT LICENSE');
        expect(text).toContain(fontName);
    });

    test('no Open Sans file remains', () => {
        const leftovers = fs.readdirSync(fontsDir).filter((f) => (/open-?sans/i).test(f));
        expect(leftovers).toEqual([]);
    });

    test('Metropolis files are still present', () => {
        for (const file of METROPOLIS_FILES) {
            expect(fs.existsSync(path.join(fontsDir, file))).toBe(true);
        }
    });

    test('every woff2 in src/fonts has the woff2 signature', () => {
        const woff2 = fs.readdirSync(fontsDir).filter((f) => f.endsWith('.woff2'));
        expect(woff2.length).toBeGreaterThan(0);
        for (const file of woff2) {
            const head = fs.readFileSync(path.join(fontsDir, file)).subarray(0, 4).toString('latin1');
            expect({file, head}).toEqual({file, head: 'wOF2'});
        }
    });
});

describe('_typography.scss', () => {
    test('has no Open Sans reference', () => {
        expect(typography).not.toMatch(/Open Sans/i);
        expect(typography).not.toMatch(/open-sans/i);
    });

    test('body uses DM Sans with a generic fallback', () => {
        const body = (/(^|\n)body\s*\{([^}]*)\}/).exec(stripComments(typography));
        expect(body).not.toBeNull();
        const family = (/font-family\s*:\s*([^;]+);/).exec(body![2]);
        expect(family).not.toBeNull();
        const stack = family![1].split(',').map((s) => unquote(s.trim()));
        expect(stack[0]).toBe('DM Sans');
        expect(stack[stack.length - 1]).toMatch(/^(sans-serif|system-ui|ui-sans-serif)$/);
    });

    test('every @font-face url() resolves to an existing file in src/fonts', () => {
        const urls = faces.flatMap((f) => f.urls);
        expect(urls.length).toBeGreaterThan(0);
        for (const url of urls) {
            const resolved = resolveFromEntry(url);
            expect({url, inFonts: path.dirname(resolved) === fontsDir, exists: fs.existsSync(resolved)}).
                toEqual({url, inFonts: true, exists: true});
        }
    });

    test('every @font-face has exactly one url, a family, style, weight and src', () => {
        for (const face of faces) {
            expect(face.urls).toHaveLength(1);
            expect(face.props['font-family']).toBeTruthy();
            expect(face.props['font-style']).toBeTruthy();
            expect(face.props['font-weight']).toBeTruthy();
            expect(face.props.src).toBeTruthy();
        }
    });

    test('no two @font-face rules are identical or cover the same family/style/weight/range', () => {
        const raws = faces.map((f) => f.raw.replace(/\s+/g, ' ').trim());
        expect(new Set(raws).size).toBe(raws.length);

        const keys = faces.map((f) => `${faceKey(f)}|${normalizeRange(f.props['unicode-range'] ?? '')}`);
        expect(new Set(keys).size).toBe(keys.length);

        const urls = faces.flatMap((f) => f.urls);
        expect(new Set(urls).size).toBe(urls.length);
    });

    test('DM Sans: normal and italic, variable weight 100 1000, latin and latin-ext', () => {
        expect(dmSansFaces).toHaveLength(4);
        for (const style of ['normal', 'italic']) {
            for (const [subset, range] of [['latin', LATIN_RANGE], ['latin-ext', LATIN_EXT_RANGE]]) {
                const file = `dm-sans-${subset}-wght-${style}.woff2`;
                const face = dmSansFaces.find((f) => f.urls[0] === `../fonts/${file}`);
                expect({file, found: Boolean(face)}).toEqual({file, found: true});
                expect(face!.props['font-style']).toBe(style);
                expect(face!.props['font-weight'].replace(/\s+/g, ' ')).toBe('100 1000');
                expect(normalizeRange(face!.props['unicode-range'] ?? '')).toBe(normalizeRange(range));
                expect(face!.props.src).toMatch(/format\(\s*['"]woff2(-variations)?['"]\s*\)/);
            }
        }
    });

    test('Space Mono: 400 and 700, normal style, latin and latin-ext', () => {
        expect(spaceMonoFaces).toHaveLength(4);
        for (const weight of ['400', '700']) {
            for (const [subset, range] of [['latin', LATIN_RANGE], ['latin-ext', LATIN_EXT_RANGE]]) {
                const file = `space-mono-${subset}-${weight}-normal.woff2`;
                const face = spaceMonoFaces.find((f) => f.urls[0] === `../fonts/${file}`);
                expect({file, found: Boolean(face)}).toEqual({file, found: true});
                expect(face!.props['font-style']).toBe('normal');
                expect(face!.props['font-weight']).toBe(weight);
                expect(normalizeRange(face!.props['unicode-range'] ?? '')).toBe(normalizeRange(range));
                expect(face!.props.src).toMatch(/format\(\s*['"]woff2['"]\s*\)/);
            }
        }
    });

    test('unicode-range is identical across each latin pair and latin/latin-ext do not overlap', () => {
        const byKey = new Map<string, Set<string>>();
        for (const face of [...dmSansFaces, ...spaceMonoFaces]) {
            const subset = (/-latin-ext-/).test(face.urls[0]) ? 'latin-ext' : 'latin';
            const k = `${subset}`;
            const set = byKey.get(k) ?? new Set<string>();
            set.add(normalizeRange(face.props['unicode-range'] ?? ''));
            byKey.set(k, set);
        }
        expect(byKey.get('latin')?.size).toBe(1);
        expect(byKey.get('latin-ext')?.size).toBe(1);

        // Parse ranges and confirm the subsets overlap only where the upstream Google Fonts subsets do: dotless i,
        // the OE ligatures, three combining marks, and the dagger inside latin's U+2000-206F.
        const toRanges = (r: string) => r.split(',').map((part) => {
            const [lo, hi] = part.replace(/^U\+/, '').split('-');
            return [parseInt(lo, 16), parseInt(hi ?? lo, 16)] as const;
        });
        const latin = toRanges(normalizeRange(LATIN_RANGE));
        const latinExt = toRanges(normalizeRange(LATIN_EXT_RANGE));
        const sharedMarks = new Set([0x0131, 0x0152, 0x0153, 0x0304, 0x0308, 0x0329, 0x2020]);
        for (const [alo, ahi] of latin) {
            for (const [blo, bhi] of latinExt) {
                const lo = Math.max(alo, blo);
                const hi = Math.min(ahi, bhi);
                if (lo <= hi) {
                    for (let cp = lo; cp <= hi; cp++) {
                        expect({cp: cp.toString(16), shared: sharedMarks.has(cp)}).toEqual({cp: cp.toString(16), shared: true});
                    }
                }
            }
        }

        // Basic Latin must be in the latin subset so ASCII text uses the smaller file.
        expect(latin.some(([lo, hi]) => lo <= 0x41 && hi >= 0x7A)).toBe(true);
    });

    test('every DM Sans and Space Mono @font-face sets font-display', () => {
        for (const face of [...dmSansFaces, ...spaceMonoFaces]) {
            expect(face.props['font-display']).toMatch(/^(swap|fallback|optional|block|auto)$/);
        }
    });

    test('Metropolis @font-face rules are unchanged', () => {
        expect(metropolisFaces).toHaveLength(6);
        expect(metropolisFaces.map((f) => f.urls[0]).sort()).toEqual(METROPOLIS_FILES.map((f) => `../fonts/${f}`).sort());
        for (const face of metropolisFaces) {
            expect(face.props.src).toMatch(/format\(\s*['"]woff['"]\s*\)/);
        }
    });

    test('compiles with sass and the compiled CSS keeps every @font-face', () => {
        // Load the Node build explicitly: the jsdom environment would otherwise resolve the browser build.
        const sassDirCandidates = [channelsRoot, path.dirname(channelsRoot)].map((d) => path.join(d, 'node_modules', 'sass', 'sass.node.js'));
        const sassEntry = sassDirCandidates.find((c) => fs.existsSync(c));
        expect(sassEntry).toBeDefined();
        const sass = require(sassEntry!);
        const result = sass.compileString(
            '@use "sass:meta";\n@include meta.load-css("base/typography");\n',
            {loadPaths: [sassDir], url: new URL(`file:///${path.join(sassDir, 'styles.scss').replace(/\\/g, '/')}`), quietDeps: true, logger: sass.Logger.silent},
        );
        const compiledFaces = parseFontFaces(result.css);
        expect(compiledFaces).toHaveLength(faces.length);
        expect(compiledFaces.filter((f) => unquote(f.props['font-family']) === 'DM Sans')).toHaveLength(4);
        expect(compiledFaces.filter((f) => unquote(f.props['font-family']) === 'Space Mono')).toHaveLength(4);
        for (const face of compiledFaces) {
            expect(fs.existsSync(resolveFromEntry(face.urls[0]))).toBe(true);
        }
        expect(result.css).toMatch(/body\s*\{[^}]*font-family:\s*["']DM Sans["'],\s*sans-serif/);
        expect(result.css).not.toMatch(/Open Sans/);
    });
});

describe('url() references to font files across src', () => {
    test('no scss/css/ts file points at a missing fonts/ file', () => {
        const files = walk(srcDir, (f) => (/\.(scss|css|ts|tsx|js|jsx)$/).test(f) && !(/\.test\.(ts|tsx|js|jsx)$/).test(f));
        const dangling: string[] = [];
        for (const file of files) {
            const text = fs.readFileSync(file, 'utf8');
            if (!text.includes('fonts/')) {
                continue;
            }
            for (const url of extractUrls(text)) {
                if (!(/(^|\/)fonts\/[^/]+\.(woff2?|ttf|otf|eot)$/i).test(url)) {
                    continue;
                }

                // Accept the url if any resolution webpack could apply finds the file: relative to the file, to
                // the scss entry directory, or as a module path from src.
                const candidates = [
                    path.resolve(path.dirname(file), url),
                    path.resolve(cssEntryDir, url),
                    path.resolve(srcDir, url.replace(/^~/, '')),
                ];
                if (!candidates.some((c) => fs.existsSync(c))) {
                    dangling.push(`${path.relative(srcDir, file)}: ${url}`);
                }
            }
        }
        expect(dangling).toEqual([]);
    });
});

describe('webpack.config.js CopyWebpackPlugin', () => {
    // The config requires plugins and reads env at load time, so parse it as text instead of requiring it.
    const webpackConfig = fs.readFileSync(webpackConfigPath, 'utf8');
    const patterns = [...webpackConfig.matchAll(/\{\s*from:\s*'([^']+)',\s*to:\s*'([^']+)'/g)].map((m) => ({from: m[1], to: m[2]}));

    test('copies DM Sans latin normal to fonts/', () => {
        expect(patterns).toContainEqual({from: 'src/fonts/dm-sans-latin-wght-normal.woff2', to: 'fonts'});
        expect(fs.existsSync(path.join(channelsRoot, 'src/fonts/dm-sans-latin-wght-normal.woff2'))).toBe(true);
    });

    test('has no open-sans entries', () => {
        expect(webpackConfig).not.toMatch(/open-?sans/i);
    });

    test('every literal copy source exists', () => {
        expect(patterns.length).toBeGreaterThan(0);
        const missing = patterns.filter((p) => !fs.existsSync(path.join(channelsRoot, p.from))).map((p) => p.from);
        expect(missing).toEqual([]);
    });

    test('every static/fonts/ file the server templates load is copied by webpack', () => {
        const templatesDir = path.join(repoRoot, 'server', 'templates');
        const copied = new Set(patterns.filter((p) => p.to === 'fonts').map((p) => path.basename(p.from)));
        const missing: string[] = [];
        for (const file of fs.readdirSync(templatesDir).filter((f) => f.endsWith('.html'))) {
            const text = fs.readFileSync(path.join(templatesDir, file), 'utf8');
            for (const url of extractUrls(text)) {
                const m = (/static\/fonts\/([^/]+)$/).exec(url);
                if (m && !copied.has(m[1])) {
                    missing.push(`${file}: ${m[1]}`);
                }
            }
        }
        expect(missing).toEqual([]);
    });
});

describe('dependencies', () => {
    test('no package.json or package-lock.json change (no new font dependency)', () => {
        expect(gitDiffHead('webapp/channels/package.json', 'webapp/package-lock.json')).toBe('');
    });

    test('package.json declares no @fontsource dependency', () => {
        const pkg = JSON.parse(fs.readFileSync(path.join(channelsRoot, 'package.json'), 'utf8'));
        const deps = {...pkg.dependencies, ...pkg.devDependencies};
        expect(Object.keys(deps).filter((d) => d.startsWith('@fontsource'))).toEqual([]);
    });
});
