// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

// 3b.3.5: no compass-icons font glyphs may remain in webapp/channels/src.
// Scans every .scss/.css/.ts/.tsx file (tests and the generated sp_icons are
// excluded) for a compass font-family or a CSS `content` codepoint that falls
// in compass's private-use ranges, taken from the compass CSS in node_modules.
// FontAwesome codepoints are allowed here (3b.3.8 owns them) and are listed as
// information only. Patterns are built at runtime so this file can't match
// itself.

import fs from 'fs';
import path from 'path';

const SRC_ROOT = path.resolve(__dirname, '..');
const COMPASS = ['compass', 'icons'].join('-');
const EXTENSIONS = new Set(['.scss', '.css', '.ts', '.tsx']);

// FontAwesome 4.x private-use block (f000-f2e0 in 4.7).
const FA_MIN = 0xf000;
const FA_MAX = 0xf2ff;

type Range = {min: number; max: number};
type Site = {file: string; line: number; codepoint: string};

function findCompassCss(): string {
    const candidates = [
        path.resolve(SRC_ROOT, '..', 'node_modules', '@mattermost', COMPASS, 'css', `${COMPASS}.css`),
        path.resolve(SRC_ROOT, '..', '..', 'node_modules', '@mattermost', COMPASS, 'css', `${COMPASS}.css`),
    ];
    const found = candidates.find((p) => fs.existsSync(p));
    if (!found) {
        throw new Error(`compass css not found in ${candidates.join(', ')}`);
    }
    return found;
}

// Decodes a CSS string body: `\hex` escapes (with an optional extra backslash
// for JS string sources) and literal characters.
function decodeCodepoints(body: string): number[] {
    const out: number[] = [];
    const re = new RegExp('\\\\{1,2}([0-9a-fA-F]{1,6})\\s?|([\\s\\S])', 'gu');
    let m: RegExpExecArray | null;
    while ((m = re.exec(body)) !== null) {
        out.push(m[1] ? parseInt(m[1], 16) : m[2].codePointAt(0)!);
    }
    return out;
}

const CONTENT_RE = () => new RegExp('content\\s*:\\s*([\'"`])((?:(?!\\1).)*)\\1', 'g');

function compassRanges(css: string): {set: Set<number>; ranges: Range[]} {
    const set = new Set<number>();
    const re = CONTENT_RE();
    let m: RegExpExecArray | null;
    while ((m = re.exec(css)) !== null) {
        for (const cp of decodeCodepoints(m[2])) {
            if ((cp >= 0xe000 && cp <= 0xf8ff) || cp >= 0xf0000) {
                set.add(cp);
            }
        }
    }
    const bmp = [...set].filter((cp) => cp < 0x10000);
    const supp = [...set].filter((cp) => cp >= 0x10000);
    const ranges: Range[] = [];
    if (bmp.length) {
        ranges.push({min: Math.min(...bmp), max: Math.max(...bmp)});
    }
    if (supp.length) {
        ranges.push({min: Math.min(...supp), max: Math.max(...supp)});
    }
    return {set, ranges};
}

function walk(dir: string, out: string[]) {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === 'node_modules' || entry.name === '__snapshots__') {
                continue;
            }
            if (path.relative(SRC_ROOT, full).split(path.sep)[0] === 'sp_icons') {
                continue;
            }
            walk(full, out);
        } else if (EXTENSIONS.has(path.extname(entry.name)) && !(/\.test\.[jt]sx?$/).test(entry.name)) {
            out.push(full);
        }
    }
}

// The rule a declaration sits in, plus its ancestors' own declarations, is the
// font context. A cheap approximation: the 40 lines above the match plus the
// rest of the block it sits in (the font may be declared after `content`).
function fontContext(text: string, index: number): string {
    const above = text.slice(0, index).split('\n').slice(-40).join('\n');
    const close = text.indexOf('}', index);
    return above + text.slice(index, close === -1 ? text.length : close);
}

const FA_RE = /fontawesome|font-awesome|%font-awesome/i;

type ScanResult = {fontFamily: Site[]; compass: Site[]; fontAwesome: Site[]};

function scanText(file: string, text: string, compass: {set: Set<number>; ranges: Range[]}, result: ScanResult) {
    const lineOf = (i: number) => text.slice(0, i).split('\n').length;
    const familyRes = [
        new RegExp(`font-family\\s*:[^;{}]*${COMPASS}`, 'gi'),
        new RegExp(`font\\s*:[^;{}]*${COMPASS}`, 'gi'),
        new RegExp(`fontFamily\\s*:\\s*['"\`][^'"\`]*${COMPASS}`, 'gi'),
    ];
    for (const re of familyRes) {
        let m: RegExpExecArray | null;
        while ((m = re.exec(text)) !== null) {
            result.fontFamily.push({file, line: lineOf(m.index), codepoint: m[0]});
        }
    }

    const re = CONTENT_RE();
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
        for (const cp of decodeCodepoints(m[2])) {
            const hex = cp.toString(16);
            const site = {file, line: lineOf(m.index), codepoint: hex};
            const inCompass = compass.set.has(cp) || compass.ranges.some((r) => cp >= r.min && cp <= r.max);
            const inFa = cp >= FA_MIN && cp <= FA_MAX;
            const faFont = FA_RE.test(fontContext(text, m.index));
            if (inFa && faFont && !compass.set.has(cp)) {
                result.fontAwesome.push(site);
            } else if (inCompass || (inFa && !faFont) || cp >= 0xf0000) {
                result.compass.push(site);
            }
        }
    }
}

describe('no compass-icons font glyphs in webapp/channels/src (3b.3.5)', () => {
    const compass = compassRanges(fs.readFileSync(findCompassCss(), 'utf8'));
    const files: string[] = [];
    walk(SRC_ROOT, files);
    const result: ScanResult = {fontFamily: [], compass: [], fontAwesome: []};
    for (const file of files) {
        scanText(path.relative(SRC_ROOT, file).split(path.sep).join('/'), fs.readFileSync(file, 'utf8'), compass, result);
    }

    test('compass css yields both its \\e... and 5-digit \\f0... ranges', () => {
        expect(compass.set.size).toBeGreaterThan(100);
        const [bmp, supp] = compass.ranges;
        expect(bmp.min).toBeGreaterThanOrEqual(0xe000);
        expect(bmp.max).toBeLessThan(0xf000);
        expect(supp.min).toBeGreaterThanOrEqual(0xf0000);
        expect(compass.set.has(0xf0349)).toBe(true); // the old magnify glyph
    });

    test('the scan covers the source tree and skips tests and sp_icons', () => {
        expect(files.length).toBeGreaterThan(1000);
        expect(files.some((f) => f.endsWith('test_modal.scss'))).toBe(true);
        expect(files.some((f) => f.endsWith('select_text_input.tsx'))).toBe(true);
        expect(files.some((f) => (/\.test\.[jt]sx?$/).test(f))).toBe(false);
        expect(files.some((f) => path.relative(SRC_ROOT, f).startsWith(`sp_icons${path.sep}`))).toBe(false);
    });

    test('no compass font-family / font / fontFamily remains', () => {
        expect(result.fontFamily).toEqual([]);
    });

    test('no CSS content codepoint in compass private-use ranges remains', () => {
        expect(result.compass).toEqual([]);
    });

    test('FontAwesome sites are information only (3b.3.8)', () => {
        console.log(`FontAwesome content sites left for 3b.3.8:\n${result.fontAwesome.map((s) => `  ${s.file}:${s.line} \\${s.codepoint}`).join('\n')}`);
        for (const s of result.fontAwesome) {
            const cp = parseInt(s.codepoint, 16);
            expect(cp >= FA_MIN && cp <= FA_MAX).toBe(true);
        }
    });

    describe('scanner self-check on synthetic input', () => {
        const scan = (text: string) => {
            const r: ScanResult = {fontFamily: [], compass: [], fontAwesome: []};
            scanText('x.scss', text, compass, r);
            return r;
        };
        const bs = '\\';

        test('flags the old 5-digit compass glyph with its font-family', () => {
            const r = scan(`a::before { content: "${bs}f0349"; font-family: "${COMPASS}"; }`);
            expect(r.compass.map((s) => s.codepoint)).toEqual(['f0349']);
            expect(r.fontFamily).toHaveLength(1);
        });

        test('flags a 4-digit \\e8.. compass glyph even without a font-family', () => {
            const r = scan(`a::before { content: '${bs}e800'; }`);
            expect(r.compass.map((s) => s.codepoint)).toEqual(['e800']);
        });

        test('flags compass codepoints at both ends of each range and a literal PUA char', () => {
            for (const range of compass.ranges) {
                for (const cp of [range.min, range.max]) {
                    expect(scan(`a::before { content: "${bs}${cp.toString(16)}"; }`).compass).toHaveLength(1);
                }
            }
            expect(scan(`a::before { content: "${String.fromCodePoint(0xf0349)}"; }`).compass).toHaveLength(1);
        });

        test('flags a JS style object (escaped backslash, fontFamily)', () => {
            const r = scan(`const s = {content: '${bs}${bs}f0349', fontFamily: '${COMPASS}'};`);
            expect(r.compass).toHaveLength(1);
            expect(r.fontFamily).toHaveLength(1);
        });

        test('flags the font shorthand', () => {
            expect(scan(`a { font: normal 18px/1 "${COMPASS}"; }`).fontFamily).toHaveLength(1);
        });

        test('allows FontAwesome codepoints when the rule uses FontAwesome', () => {
            const r = scan(`a { font: normal normal normal 14px/1 FontAwesome; &::before { content: '${bs}f0d7'; } }`);
            expect(r.compass).toEqual([]);
            expect(r.fontAwesome.map((s) => s.codepoint)).toEqual(['f0d7']);
        });

        test('allows FontAwesome when the font is declared after content in the same block', () => {
            const r = scan(`a::after { content: '${bs}F107'; font: normal 14px/1 FontAwesome; }`);
            expect(r.compass).toEqual([]);
            expect(r.fontAwesome.map((s) => s.codepoint)).toEqual(['f107']);
        });

        test('a FontAwesome font in a later sibling block does not excuse the codepoint', () => {
            expect(scan(`a::after { content: '${bs}f0d7'; } b { font: 14px FontAwesome; }`).compass).toHaveLength(1);
        });

        test('flags a FontAwesome-range codepoint with no FontAwesome font in context', () => {
            expect(scan(`a::before { content: '${bs}f0d7'; }`).compass).toHaveLength(1);
        });

        test('ignores empty content, plain text and non-PUA escapes', () => {
            const r = scan(`a::before { content: ""; } b::after { content: "→ x"; } c::after { content: "${bs}2014"; }`);
            expect(r.compass).toEqual([]);
            expect(r.fontAwesome).toEqual([]);
            expect(r.fontFamily).toEqual([]);
        });

        test('ignores compass-icons component imports (not a font use)', () => {
            const r = scan(`import {CloseIcon} from '@mattermost/${COMPASS}/components';`);
            expect(r.fontFamily).toEqual([]);
        });
    });
});
