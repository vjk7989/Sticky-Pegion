// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * @jest-environment node
 */

// Edge cases for 3b.7.13 (ADR-070): the icon-class guard in used_classes_mapped.test.ts, the
// Documents icon and the four renamed classes. The guard's scanner is not exported, so its
// regex and exclusion lists are read from the guard's own source and run on fixtures here.

import fs from 'fs';
import path from 'path';

const GUARD = fs.readFileSync(path.join(__dirname, 'used_classes_mapped.test.ts'), 'utf8');

const maps: Record<string, unknown> = {
    ...JSON.parse(fs.readFileSync(path.join(__dirname, 'map_a_l.json'), 'utf8')),
    ...JSON.parse(fs.readFileSync(path.join(__dirname, 'map_m_z.json'), 'utf8')),
};
const mapped = new Set(Object.keys(maps).filter((k) => !k.startsWith('_')));

// The guard's regex literal, taken from its source so a later edit to the guard is tested too.
const guardRegex = (() => {
    const m = GUARD.match(/text\.matchAll\((\/.+\/g)\)/);
    if (!m) {
        throw new Error('guard regex not found in used_classes_mapped.test.ts');
    }
    const lit = m[1];
    return new RegExp(lit.slice(1, lit.lastIndexOf('/')), 'g');
})();

const stringsIn = (block: string) => [...block.matchAll(/'([^']*)'/g)].map((x) => x[1]);
const setLiteral = (name: string) => {
    const m = GUARD.match(new RegExp(`const ${name} = new Set(?:<string>)?\\(\\[([\\s\\S]*?)\\]\\)`));
    if (!m) {
        throw new Error(`${name} not found`);
    }
    return stringsIn(m[1].replace(/\/\/.*$/gm, ''));
};
const NOT_GLYPHS = setLiteral('NOT_GLYPHS');
const KNOWN_UNMAPPED = setLiteral('KNOWN_UNMAPPED');
const NOT_GLYPH_PREFIXES = stringsIn((GUARD.match(/const NOT_GLYPH_PREFIXES = \[([^\]]*)\]/) ?? ['', ''])[1]);

// Same decision the guard makes for one source text.
const unmappedIn = (text: string) => [...text.matchAll(guardRegex)].
    map((m) => m[1]).
    filter((c) => !NOT_GLYPHS.includes(c) && !NOT_GLYPH_PREFIXES.some((p) => c.startsWith(p)) && !mapped.has(c) && !KNOWN_UNMAPPED.includes(c));

// Fixture text uses #{...} for a template placeholder, turned into a dollar-brace here.
const tpl = (s: string) => s.replace(/#\{/g, String.fromCharCode(36, 123));

const read = (rel: string) => fs.readFileSync(path.join(__dirname, '../../..', rel), 'utf8');

describe('guard configuration', () => {
    test('KNOWN_UNMAPPED is empty', () => {
        expect(KNOWN_UNMAPPED).toEqual([]);
    });

    test('NOT_GLYPHS is an explicit, non-empty, duplicate-free list', () => {
        expect(NOT_GLYPHS.length).toBeGreaterThan(0);
        expect(new Set(NOT_GLYPHS).size).toBe(NOT_GLYPHS.length);
    });

    test('no NOT_GLYPHS entry is a map key (the exclusion would hide a real icon)', () => {
        expect(NOT_GLYPHS.filter((c) => mapped.has(c))).toEqual([]);
    });

    test('no map key starts with a NOT_GLYPH_PREFIXES prefix (the prefix would hide a real icon)', () => {
        expect(NOT_GLYPH_PREFIXES.sort()).toEqual(['button', 'container']);
        expect([...mapped].filter((k) => NOT_GLYPH_PREFIXES.some((p) => k.startsWith(p)))).toEqual([]);
    });

    test('the guard scans both channels and workbench sources and skips test files', () => {
        expect(GUARD).toContain("'../../../workbench/src'");
        expect(GUARD).toMatch(/\\\.\(test\|spec\)\\\.tsx\?\$/);
    });
});

describe('guard scanner on fixtures', () => {
    test('catches a planted unmapped class in JSX, a string and a template', () => {
        expect(unmappedIn("<i className='icon icon-not-a-real-glyph-xyz'/>")).toEqual(['not-a-real-glyph-xyz']);
        expect(unmappedIn('const c = "icon icon-zzz-missing";')).toEqual(['zzz-missing']);
        expect(unmappedIn(tpl('`icon icon-qqq-missing #{x}`'))).toEqual(['qqq-missing']);
    });

    test('catches the old names that 3b.7.13 renamed away', () => {
        const old = ['file-document-outline', 'page-first', 'url-outline', 'timer-outline', 'robot-outline'];
        expect(unmappedIn(old.map((c) => `<i className='icon icon-${c}'/>`).join('\n')).sort()).toEqual([...old].sort());
    });

    test('passes a mapped class', () => {
        expect(unmappedIn("<i className='icon icon-file-text-outline'/>")).toEqual([]);
    });

    test('does not flag icon-button*, icon-container*, icon__x or icon--x', () => {
        const fixture = [
            "<button className='icon-button'/>",
            "<button className='icon-button-primary'/>",
            "<div className='icon-container'/>",
            "<div className='icon-container-large'/>",
            "<span className='icon__x'/>",
            "<span className='icon--x'/>",
            "<span className='Foo__icon--large'/>",
        ].join('\n');
        expect(unmappedIn(fixture)).toEqual([]);
    });

    test('does not flag a class that is only a prefix of a longer BEM or hyphenated name', () => {
        expect(unmappedIn("<span className='sidebar-icon-unknownthing'/>")).toEqual([]);
        expect(unmappedIn("querySelector('.icon-unknownthing')")).toEqual([]);
    });

    test('skips dynamic classes built from a template', () => {
        expect(unmappedIn(tpl('`icon-#{name}`'))).toEqual([]);
        expect(unmappedIn(tpl('`icon-foo-#{size}`'))).toEqual([]);
    });

    test('an empty text has nothing to flag', () => {
        expect(unmappedIn('')).toEqual([]);
    });
});

describe('Documents icon and renamed classes', () => {
    const RENAMED: Array<[string, string, string]> = [
        ['workbench/src/index.tsx', 'file-document-outline', 'file-text-outline'],
        ['channels/src/components/admin_console/server_logs/plain_log_list.tsx', 'page-first', 'arrow-left'],
        ['channels/src/components/profile_popover/profile_popover_url.tsx', 'url-outline', 'link-variant'],
        ['channels/src/components/recaps/recap_usage_badge/recap_usage_badge.tsx', 'timer-outline', 'clock-outline'],
        ['channels/src/components/recaps/recaps.tsx', 'robot-outline', 'robot-happy'],
    ];

    test('DocsIcon uses icon-file-text-outline', () => {
        expect(read('workbench/src/index.tsx')).toMatch(/const DocsIcon = \(\) => <i className='icon icon-file-text-outline'\/>;/);
    });

    test.each(RENAMED)('%s: %s is gone, %s is used', (file, before, after) => {
        const src = read(file);
        expect(src).not.toMatch(new RegExp(`icon-${before}\\b`));
        expect(src).toContain(`icon-${after}`);
    });

    test.each(RENAMED.map(([, , after]) => after))('%s has a map entry with a non-empty source', (cls) => {
        expect(mapped.has(cls)).toBe(true);
        const v = maps[cls];
        const src = typeof v === 'string' ? v : (v as {src?: string} | undefined)?.src;
        expect(typeof src).toBe('string');
        expect((src as string).trim()).not.toBe('');
        expect(src).toMatch(/^(lucide|tabler):[a-z0-9-]+$|^compass$/);
    });

    test.each(RENAMED.map(([, before]) => before))('old class %s is not a map key (renamed, not re-mapped)', (cls) => {
        expect(mapped.has(cls)).toBe(false);
    });

    test.each(RENAMED.map(([, , after]) => after))('icons.css has a rule for icon-%s', (cls) => {
        const css = fs.readFileSync(path.join(__dirname, 'icons.css'), 'utf8');
        expect(css).toMatch(new RegExp(`\\.icon-${cls}::before`));
    });
});
