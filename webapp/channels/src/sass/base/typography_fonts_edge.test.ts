// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import {sharedTokens} from '../tokens/sp_tokens';

// Edge cases for the self-hosted IBM Plex fonts: orphaned files, unicode-range coverage, server template copies
// and token alignment. They read files from disk; nothing is rendered.

const channelsRoot = path.resolve(__dirname, '../../..');
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');
const fontsDir = path.join(srcDir, 'fonts');
const repoRoot = path.resolve(channelsRoot, '../..');
const templatesDir = path.join(repoRoot, 'server', 'templates');
const serverTemplates = ['unsupported_browser.html', 'unsupported_desktop_app.html'];

const typography = fs.readFileSync(path.join(sassDir, 'base', '_typography.scss'), 'utf8');
const webpackConfig = fs.readFileSync(path.join(channelsRoot, 'webpack.config.js'), 'utf8');

type Face = {props: Record<string, string>; urls: string[]};
type Interval = [number, number];

function stripComments(css: string): string {
    return css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function extractUrls(text: string): string[] {
    return [...text.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)].map((m) => m[2].trim());
}

function parseFaces(css: string): Face[] {
    return [...stripComments(css).matchAll(/@font-face\s*\{([^}]*)\}/g)].map((m) => {
        const props: Record<string, string> = {};
        for (const decl of m[1].split(';')) {
            const idx = decl.indexOf(':');
            if (idx > 0) {
                props[decl.slice(0, idx).trim().toLowerCase()] = decl.slice(idx + 1).trim();
            }
        }
        return {props, urls: extractUrls(m[1])};
    });
}

function unquote(value: string): string {
    return value.trim().replace(/^['"]|['"]$/g, '');
}

function family(face: Face): string {
    return unquote(face.props['font-family'] ?? '');
}

function parseRange(value: string): Interval[] {
    return value.split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
        const m = (/^U\+([0-9A-F?]+)(?:-([0-9A-F]+))?$/i).exec(part);
        if (!m) {
            throw new Error(`bad unicode-range part: ${part}`);
        }
        if (m[1].includes('?')) {
            return [parseInt(m[1].replace(/\?/g, '0'), 16), parseInt(m[1].replace(/\?/g, 'F'), 16)] as Interval;
        }
        const start = parseInt(m[1], 16);
        return [start, m[2] ? parseInt(m[2], 16) : start] as Interval;
    });
}

function covers(ranges: Interval[], cp: number): boolean {
    return ranges.some(([a, b]) => cp >= a && cp <= b);
}

function subsetOf(face: Face): string {
    const m = (/-(Latin[12])\.woff2$/).exec(face.urls[0] ?? '');
    return m ? m[1] : '';
}

const faces = parseFaces(typography);
const plexFaces = faces.filter((f) => family(f).startsWith('IBM Plex'));
const plexFilesOnDisk = fs.readdirSync(fontsDir).filter((f) => (/^IBMPlex.*\.woff2$/).test(f));
const ASCII_PRINTABLE = Array.from({length: (0x7E - 0x20) + 1}, (_, i) => 0x20 + i);

describe('IBM Plex @font-face rules and files', () => {
    test('there are Plex rules and Plex files to check', () => {
        expect(plexFaces.length).toBe(16);
        expect(plexFilesOnDisk.length).toBe(16);
    });

    test('every Plex file on disk is referenced by an @font-face url (no orphans)', () => {
        const referenced = new Set(plexFaces.flatMap((f) => f.urls).map((u) => path.basename(u)));
        expect(plexFilesOnDisk.filter((f) => !referenced.has(f))).toEqual([]);
    });

    test('every Plex url resolves to a file in src/fonts', () => {
        for (const url of plexFaces.flatMap((f) => f.urls)) {
            const resolved = path.resolve(sassDir, url);
            expect({url, dir: path.dirname(resolved), exists: fs.existsSync(resolved)}).toEqual({url, dir: fontsDir, exists: true});
        }
    });

    test.each(plexFilesOnDisk)('%s is a non-empty woff2 (wOF2 magic)', (file) => {
        const buf = fs.readFileSync(path.join(fontsDir, file));
        expect(buf.length).toBeGreaterThan(4);
        expect(buf.subarray(0, 4).toString('latin1')).toBe('wOF2');
    });

    test('every Plex rule has font-display: swap exactly', () => {
        for (const face of plexFaces) {
            expect({url: face.urls[0], display: face.props['font-display']}).toEqual({url: face.urls[0], display: 'swap'});
        }
    });

    test('every Plex rule has a woff2 format hint and a single url', () => {
        for (const face of plexFaces) {
            expect(face.urls).toHaveLength(1);
            expect(face.props.src).toMatch(/format\(\s*['"]woff2['"]\s*\)/);
        }
    });

    test('Plex Mono has no 700 face; 600 is its heaviest, so mono bold falls back to 600', () => {
        const monoWeights = plexFaces.filter((f) => family(f) === 'IBM Plex Mono').map((f) => Number(f.props['font-weight']));
        expect(monoWeights).not.toContain(700);
        expect(Math.max(...monoWeights)).toBe(600);
        expect(plexFilesOnDisk.filter((f) => (/^IBMPlexMono-Bold/).test(f))).toEqual([]);
    });

    test('no two Plex rules share family, weight, style and unicode-range', () => {
        const keys = plexFaces.map((f) => [family(f), f.props['font-weight'], f.props['font-style'], (f.props['unicode-range'] ?? '').replace(/\s+/g, '').toUpperCase()].join('|'));
        expect(keys.length - new Set(keys).size).toBe(0);
    });
});

describe('IBM Plex unicode-range subsets', () => {
    test('every unicode-range parses', () => {
        for (const face of plexFaces) {
            expect(() => parseRange(face.props['unicode-range'] ?? '')).not.toThrow();
            expect(parseRange(face.props['unicode-range'] ?? '').length).toBeGreaterThan(0);
        }
    });

    test('every family/weight/style pair has exactly one Latin1 and one Latin2 rule', () => {
        const groups = new Map<string, string[]>();
        for (const face of plexFaces) {
            const key = `${family(face)}|${face.props['font-weight']}|${face.props['font-style']}`;
            groups.set(key, [...(groups.get(key) ?? []), subsetOf(face)]);
        }
        expect(groups.size).toBe(8);
        for (const [key, subsets] of groups) {
            expect({key, subsets: subsets.sort()}).toEqual({key, subsets: ['Latin1', 'Latin2']});
        }
    });

    test('Latin1 covers all printable ASCII (U+0020 and U+007E boundaries included)', () => {
        for (const face of plexFaces.filter((f) => subsetOf(f) === 'Latin1')) {
            const ranges = parseRange(face.props['unicode-range']);
            expect({url: face.urls[0], missing: ASCII_PRINTABLE.filter((cp) => !covers(ranges, cp))}).toEqual({url: face.urls[0], missing: []});
        }
    });

    test('Latin2 does not cover any ASCII, so ASCII text never downloads the Latin2 file', () => {
        for (const face of plexFaces.filter((f) => subsetOf(f) === 'Latin2')) {
            const ranges = parseRange(face.props['unicode-range']);
            expect({url: face.urls[0], overlap: ASCII_PRINTABLE.filter((cp) => covers(ranges, cp))}).toEqual({url: face.urls[0], overlap: []});
        }
    });

    test('Latin1 and Latin2 of the same weight/style do not overlap', () => {
        const byKey = new Map<string, Record<string, Interval[]>>();
        for (const face of plexFaces) {
            const key = `${family(face)}|${face.props['font-weight']}|${face.props['font-style']}`;
            byKey.set(key, {...byKey.get(key), [subsetOf(face)]: parseRange(face.props['unicode-range'])});
        }
        for (const [key, {Latin1: l1, Latin2: l2}] of byKey) {
            const overlaps = l1.filter(([a, b]) => l2.some(([c, d]) => a <= d && c <= b));
            expect({key, overlaps}).toEqual({key, overlaps: []});
        }
    });

    test('Latin2 covers latin-ext letters (U+0100, U+017F) and Latin1 covers U+00FF', () => {
        for (const face of plexFaces) {
            const ranges = parseRange(face.props['unicode-range']);
            if (subsetOf(face) === 'Latin2') {
                expect(covers(ranges, 0x0100) && covers(ranges, 0x017F)).toBe(true);
            } else {
                expect(covers(ranges, 0x00FF)).toBe(true);
                expect(covers(ranges, 0x0100)).toBe(false);
            }
        }
    });
});

describe('DM Sans and Space Mono leftovers', () => {
    test.each([
        ['_typography.scss', typography],
        ['webpack.config.js', webpackConfig],
        ...serverTemplates.map((t): [string, string] => [t, fs.readFileSync(path.join(templatesDir, t), 'utf8')]),
    ])('%s has no DM Sans or Space Mono', (_name, text) => {
        expect(text).not.toMatch(/DM[\s_-]?Sans/i);
        expect(text).not.toMatch(/Space[\s_-]?Mono/i);
    });

    test('no DM Sans or Space Mono licence file remains', () => {
        expect(fs.readdirSync(fontsDir).filter((f) => (/^OFL-(DMSans|SpaceMono)/i).test(f))).toEqual([]);
    });
});

describe('server templates', () => {
    const copyToFonts = [...webpackConfig.matchAll(/\{\s*from:\s*'([^']+)',\s*to:\s*'fonts'/g)].map((m) => path.basename(m[1]));

    test.each(serverTemplates)('%s loads an IBM Plex Sans @font-face whose file webpack copies to fonts/', (file) => {
        const text = fs.readFileSync(path.join(templatesDir, file), 'utf8');
        const plex = parseFaces(text).filter((f) => family(f) === 'IBM Plex Sans');
        expect(plex).toHaveLength(1);
        expect(plex[0].props['font-display']).toBe('swap');
        expect(plex[0].props.src).toMatch(/format\(\s*['"]woff2['"]\s*\)/);
        const m = (/^static\/fonts\/([^/]+)$/).exec(plex[0].urls[0]);
        expect(m).not.toBeNull();
        expect(copyToFonts).toContain(m![1]);
        expect(fs.existsSync(path.join(fontsDir, m![1]))).toBe(true);
    });

    test.each(serverTemplates)('%s uses IBM Plex Sans first in a font-family stack', (file) => {
        const text = stripComments(fs.readFileSync(path.join(templatesDir, file), 'utf8')).replace(/@font-face\s*\{[^}]*\}/g, '');
        const stacks = [...text.matchAll(/font-family\s*:\s*([^;]+);/g)].map((m) => unquote(m[1].split(',')[0]));
        expect(stacks).toContain('IBM Plex Sans');
    });
});

describe('licence and README', () => {
    test('OFL-IBMPlex.txt names the SIL Open Font License, IBM Corp. and the Plex reserved name', () => {
        const text = fs.readFileSync(path.join(fontsDir, 'OFL-IBMPlex.txt'), 'utf8');
        expect(text.length).toBeGreaterThan(0);
        expect(text).toMatch(/SIL Open Font License/i);

        // Upstream IBM OFL text: the copyright holder is IBM Corp. and the reserved name is "Plex" (no literal "IBM Plex").
        expect(text).toContain('IBM Corp.');
        expect(text).toContain('Reserved Font Name "Plex"');
    });

    test('src/fonts/README.md names Plex and not DM Sans or Space Mono', () => {
        const text = fs.readFileSync(path.join(fontsDir, 'README.md'), 'utf8');
        expect(text).toContain('IBM Plex Sans');
        expect(text).toContain('IBM Plex Mono');
        expect(text).toContain('OFL-IBMPlex.txt');
        expect(text).not.toMatch(/DM Sans/i);
        expect(text).not.toMatch(/Space Mono/i);
    });
});

describe('token alignment', () => {
    const token = (name: string) => sharedTokens.find(([n]) => n === name)?.[1];
    const plexFamilies = new Set(plexFaces.map(family));

    test.each([
        ['--sp-font-sans', 'IBM Plex Sans'],
        ['--sp-font-mono', 'IBM Plex Mono'],
    ])('%s starts with the exact @font-face family %s', (name, expected) => {
        const value = token(name);
        expect(value).toBeDefined();
        const first = unquote(value!.split(',')[0]);
        expect(first).toBe(expected);
        expect(plexFamilies.has(first)).toBe(true);
    });
});
