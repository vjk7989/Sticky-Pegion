// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * @jest-environment node
 */

// Edge cases for scripts/sweep_font_literals.mjs (3b.2.8), run against fixture trees in temp directories.

const {spawnSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPT = path.join(__dirname, 'sweep_font_literals.mjs');

// Writes the fixtures (string or Buffer, nested paths allowed), runs the script, returns status, output and bytes.
function sweep(files, ...args) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-edge-'));
    try {
        for (const [name, content] of Object.entries(files)) {
            const full = path.join(dir, name);
            fs.mkdirSync(path.dirname(full), {recursive: true});
            fs.writeFileSync(full, content);
        }
        const res = spawnSync(process.execPath, [SCRIPT, ...args, dir], {encoding: 'utf8'});
        const bytes = Object.fromEntries(Object.keys(files).map((n) => [n, fs.readFileSync(path.join(dir, n))]));
        const after = Object.fromEntries(Object.entries(bytes).map(([n, b]) => [n, b.toString('utf8')]));
        return {status: res.status, stdout: res.stdout, stderr: res.stderr, after, bytes};
    } finally {
        fs.rmSync(dir, {recursive: true, force: true});
    }
}

const one = (name, text, ...args) => sweep({[name]: text}, ...args).after[name];

describe('sweep_font_literals edge cases', () => {
    describe('quote variants', () => {
        test.each([
            ['single quotes', "a { font-family: 'DM Sans'; }\n"],
            ['double quotes', 'a { font-family: "DM Sans"; }\n'],
            ['unquoted', 'a { font-family: DM Sans; }\n'],
            ['no space after colon', "a { font-family:'DM Sans'; }\n"],
            ['space before colon', "a { font-family : 'DM Sans'; }\n"],
        ])('%s', (_, text) => {
            expect(one('a.scss', text)).toMatch(/^a \{ font-family ?: ?var\(--sp-font-sans\); \}\n$/);
        });

        test('!important is kept after the swept stack, with or without a space', () => {
            const text = "a {\n    font-family: \"DM Sans\", sans-serif !important;\n    font-family: 'Space Mono'!important;\n}\n";
            expect(one('a.scss', text)).toBe('a {\n    font-family: var(--sp-font-sans) !important;\n    font-family: var(--sp-font-mono)!important;\n}\n');
        });

        // CSS family names match case-insensitively, so `dm sans` is the same DM Sans literal.
        test('mixed-case family names are swept (finding if not)', () => {
            const text = "a {\n    font-family: 'dm sans', sans-serif;\n    font-family: SPACE MONO;\n}\n";
            const out = one('a.scss', text);
            expect(out).not.toMatch(/dm sans|space mono/i);
            expect(out).toBe('a {\n    font-family: var(--sp-font-sans);\n    font-family: var(--sp-font-mono);\n}\n');
        });

        test('mismatched quotes are not treated as the family', () => {
            const text = "a { font-family: \"DM Sans', sans-serif; }\n";
            expect(one('a.scss', text)).toBe(text);
        });
    });

    describe('stack shapes', () => {
        test('multi-line stack with several quoted, unquoted and vendor families is replaced whole', () => {
            const text = "a {\n    font-family:\n        'DM Sans',\n        \"Segoe UI\",\n        Roboto,\n        -apple-system,\n        sans-serif;\n    color: red;\n}\n";
            expect(one('a.scss', text)).toBe('a {\n    font-family:\n        var(--sp-font-sans);\n    color: red;\n}\n');
        });

        test('several declarations on one minified line are each swept and braces survive', () => {
            const text = "a{font-family:'DM Sans',sans-serif}b{font-family:\"Space Mono\",monospace}\n";
            expect(one('a.css', text)).toBe('a{font-family:var(--sp-font-sans)}b{font-family:var(--sp-font-mono)}\n');
        });

        // An unquoted multi-word follower (Helvetica Neue) is valid CSS; leaving "Neue" behind yields an invalid value.
        test('unquoted multi-word follower family is consumed with the stack (finding if not)', () => {
            const text = "a { font-family: 'DM Sans', Helvetica Neue, Arial, sans-serif; }\n";
            expect(one('a.scss', text)).toBe('a { font-family: var(--sp-font-sans); }\n');
        });

        test('a var() fallback after DM Sans is not mangled into var(...)(...) (finding if it is)', () => {
            const out = one('a.scss', "a { font-family: 'DM Sans', var(--fallback-font); }\n");
            expect(out).not.toMatch(/\)\(/);
            expect(out).toMatch(/^a \{ font-family: var\(--sp-font-sans\)(, var\(--fallback-font\))?; \}\n$/);
        });

        test('a different family that starts with "DM Sans" is not rewritten into var(...) Display', () => {
            const text = "a { font-family: DM Sans Display, sans-serif; }\nb { font-family: 'DM Sans Display', sans-serif; }\n";
            const out = one('a.scss', text);
            expect(out).not.toMatch(/var\(--sp-font-sans\) Display/);
        });

        test('DM Sans that is not the first family is swept or flagged by --check (finding if neither)', () => {
            const text = "a { font-family: Inter, 'DM Sans', sans-serif; }\n";
            const checked = sweep({'a.scss': text}, '--check');
            const swept = one('a.scss', text);
            expect(checked.status === 1 || !(/DM Sans/).test(swept)).toBe(true);
        });

        test('scss interpolation and other families are left alone', () => {
            const text = "a { font-family: #{$family}; }\nb { font-family: 'IBM Plex Sans', sans-serif; }\nc { font-family: var(--sp-font-sans); }\n";
            const res = sweep({'a.scss': text});
            expect(res.after['a.scss']).toBe(text);
            expect(res.stdout).toMatch(/changed 0 file\(s\)/);
        });
    });

    describe('font shorthand', () => {
        // Expected: `font: 600 14px/20px var(--sp-font-sans);` or a non-zero --check. Leaving it silently is a finding.
        test('font shorthand naming DM Sans is swept to the token or flagged by --check', () => {
            const text = "a { font: 600 14px/20px 'DM Sans', sans-serif; }\n";
            const swept = one('a.scss', text);
            const checked = sweep({'a.scss': text}, '--check');
            expect(swept).toBe(text);
            expect(checked.status).toBe(1);
            expect(checked.stderr).toContain('a.scss:1 (manual)');
        });

        test('shorthand is never mangled (weight, size and line-height survive)', () => {
            const swept = one('a.scss', "a { font: 600 14px/20px 'DM Sans', sans-serif; }\n");
            expect(swept).toMatch(/^a \{ font: 600 14px\/20px /);
        });
    });

    describe('variables and custom properties', () => {
        test('scss variable holding a DM Sans stack is swept or flagged (finding if neither)', () => {
            const text = "$font: 'DM Sans', sans-serif;\na { font-family: $font; }\n";
            const checked = sweep({'a.scss': text}, '--check');
            const swept = one('a.scss', text);
            expect(swept).toBe(text);
            expect(checked.status).toBe(1);
            expect(checked.stderr).toContain('a.scss:1 (manual)');
        });

        test('css custom property defined as a DM Sans stack is swept or flagged (finding if neither)', () => {
            const text = ":root { --legacy-font: 'DM Sans', sans-serif; }\n";
            const checked = sweep({'a.css': text}, '--check');
            const swept = one('a.css', text);
            expect(swept).toBe(text);
            expect(checked.status).toBe(1);
            expect(checked.stderr).toContain('a.css:1 (manual)');
        });
    });

    describe('comments and non-family strings', () => {
        test('a comment that only mentions DM Sans is left byte-identical', () => {
            const text = '// Was DM Sans before 3b.2.8\n/* DM Sans and Space Mono */\na { color: red; }\n';
            expect(one('a.scss', text)).toBe(text);
        });

        // Characterization: the script does not parse comments, so a commented-out declaration is swept too.
        test('a commented-out declaration is swept like live code (documented behaviour)', () => {
            const text = "// font-family: 'DM Sans', sans-serif;\n";
            expect(one('a.scss', text)).toBe('// font-family: var(--sp-font-sans);\n');
        });

        test('TS strings that are not a font family are not replaced', () => {
            const text = [
                "const label = 'DM Sans font';",
                "const opt = {title: 'DM Sans', value: 'Space Mono'};",
                "const s = {fontFamily: 'DM Sans font'};",
                "const t = {fontFamilyLabel: 'DM Sans'};",
                'const el = <option value="DM Sans">{"DM Sans"}</option>;',
                '',
            ].join('\n');
            expect(one('a.tsx', text)).toBe(text);
        });

        test('quoted CSS value that is a longer name is left alone', () => {
            const text = "a { font-family: 'DM Sans font', sans-serif; }\n";
            expect(one('a.scss', text)).toBe(text);
        });
    });

    describe('TS/TSX fontFamily values', () => {
        test.each([
            ['single-quoted stack', "const s = {fontFamily: '\"DM Sans\", sans-serif'};\n", "const s = {fontFamily: 'var(--sp-font-sans)'};\n"],
            ['double-quoted', 'const s = {fontFamily: "Space Mono"};\n', 'const s = {fontFamily: "var(--sp-font-mono)"};\n'],
            ['template literal', "const s = {fontFamily: `'DM Sans', sans-serif`};\n", 'const s = {fontFamily: `var(--sp-font-sans)`};\n'],
            ['padded string', "const s = {fontFamily: ' DM Sans '};\n", "const s = {fontFamily: 'var(--sp-font-sans)'};\n"],
            ['multi-line object', "const s = {\n    fontFamily:\n        'DM Sans',\n    x: 1,\n};\n", "const s = {\n    fontFamily:\n        'var(--sp-font-sans)',\n    x: 1,\n};\n"],
        ])('%s yields a valid string literal', (_, text, expected) => {
            expect(one('a.tsx', text)).toBe(expected);
        });

        test('styled-components template is swept as css', () => {
            const text = "const A = styled.div`\n    font-family: 'DM Sans', sans-serif;\n    font-weight: 600;\n`;\n";
            expect(one('a.ts', text)).toBe('const A = styled.div`\n    font-family: var(--sp-font-sans);\n    font-weight: 600;\n`;\n');
        });
    });

    describe('bytes, line endings and encodings', () => {
        test('files that need no change stay byte-identical and are not rewritten (CRLF kept)', () => {
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-edge-'));
            try {
                const file = path.join(dir, 'clean.scss');
                const content = Buffer.from('a {\r\n    font-family: var(--sp-font-sans);\r\n}\r\n', 'utf8');
                fs.writeFileSync(file, content);
                const old = new Date('2001-01-01T00:00:00Z');
                fs.utimesSync(file, old, old);
                const res = spawnSync(process.execPath, [SCRIPT, dir], {encoding: 'utf8'});
                expect(res.status).toBe(0);
                expect(fs.readFileSync(file).equals(content)).toBe(true);
                expect(fs.statSync(file).mtimeMs).toBe(old.getTime());
            } finally {
                fs.rmSync(dir, {recursive: true, force: true});
            }
        });

        test('a swept CRLF file keeps CRLF everywhere, including a multi-line stack', () => {
            const text = "a {\r\n    font-family:\r\n        'DM Sans',\r\n        sans-serif;\r\n    color: red;\r\n}\r\n";
            const out = one('a.scss', text);
            expect(out).toBe('a {\r\n    font-family:\r\n        var(--sp-font-sans);\r\n    color: red;\r\n}\r\n');
            expect(out.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
        });

        test('a UTF-8 BOM is preserved on a swept file', () => {
            const out = sweep({'a.css': "﻿a { font-family: 'DM Sans'; }\n"}).bytes['a.css'];
            expect([...out.subarray(0, 3)]).toEqual([0xEF, 0xBB, 0xBF]);
            expect(out.toString('utf8')).toBe('﻿a { font-family: var(--sp-font-sans); }\n');
        });

        test('empty file and empty directory are fine', () => {
            const res = sweep({'empty.scss': ''});
            expect(res.status).toBe(0);
            expect(res.bytes['empty.scss'].length).toBe(0);
        });

        test('non-UTF-8 and binary files without a literal are skipped byte-identical, no crash', () => {
            const latin1 = Buffer.concat([Buffer.from('/* caf'), Buffer.from([0xE9]), Buffer.from(' */\na { color: red; }\n')]);
            const binary = Buffer.from([0x00, 0xFF, 0xFE, 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0xC3]);
            const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47]), Buffer.from("font-family: 'DM Sans';"), Buffer.from([0x00, 0xFF])]);
            for (const args of [[], ['--check']]) {
                const res = sweep({'latin1.scss': latin1, 'blob.js': binary, 'image.png': png}, ...args);
                expect(res.status).toBe(0);
                expect(res.bytes['latin1.scss'].equals(latin1)).toBe(true);
                expect(res.bytes['blob.js'].equals(binary)).toBe(true);
                expect(res.bytes['image.png'].equals(png)).toBe(true);
            }
        });

        // A swept file that is not UTF-8 must keep its other bytes; decoding as UTF-8 turns 0xE9 into U+FFFD.
        test('non-UTF-8 bytes in a swept file are preserved (finding if replaced by U+FFFD)', () => {
            const before = Buffer.concat([Buffer.from('/* caf'), Buffer.from([0xE9]), Buffer.from(" */\na { font-family: 'DM Sans'; }\n")]);
            const expected = Buffer.concat([Buffer.from('/* caf'), Buffer.from([0xE9]), Buffer.from(' */\na { font-family: var(--sp-font-sans); }\n')]);
            const res = sweep({'latin1.scss': before});
            expect(res.status).toBe(0);
            expect([...res.bytes['latin1.scss']]).toEqual([...expected]);
        });
    });

    describe('walk scope', () => {
        test('test files, snapshots, mocks, node_modules and other extensions are skipped; nested dirs are walked', () => {
            const dirty = "a { font-family: 'DM Sans'; }\n";
            const res = sweep({
                'x.test.tsx': dirty,
                'x.test.js': dirty,
                '__snapshots__/x.tsx.snap.js': dirty,
                '__mocks__/m.ts': dirty,
                'node_modules/pkg/a.css': dirty,
                'notes.md': dirty,
                'deep/er/nested/a.scss': dirty,
                'page.html': "<style>body { font-family: 'Space Mono', monospace; }</style>\n",
            });
            for (const skipped of ['x.test.tsx', 'x.test.js', '__snapshots__/x.tsx.snap.js', '__mocks__/m.ts', 'node_modules/pkg/a.css', 'notes.md']) {
                expect(res.after[skipped]).toBe(dirty);
            }
            expect(res.after['deep/er/nested/a.scss']).toBe('a { font-family: var(--sp-font-sans); }\n');
            expect(res.after['page.html']).toBe('<style>body { font-family: var(--sp-font-mono); }</style>\n');
            expect(res.stdout).toMatch(/changed 2 file\(s\)/);
        });
    });

    describe('--check and idempotency', () => {
        const fixture = {
            'a.scss': "a {\n    font-family: 'DM Sans', 'Helvetica Neue', sans-serif !important;\n}\n",
            'b.tsx': "const s = {fontFamily: '\"Space Mono\", monospace'};\n",
            'c.css': 'c { font-family: var(--sp-font-sans); }\n',
        };

        test('--check exits 1, names each dirty file on stderr and writes nothing', () => {
            const res = sweep(fixture, '--check');
            expect(res.status).toBe(1);
            expect(res.stderr).toMatch(/a\.scss/);
            expect(res.stderr).toMatch(/b\.tsx/);
            expect(res.stderr).not.toMatch(/c\.css/);
            expect(res.after).toEqual(fixture);
        });

        test('--check exits 0 on a clean tree and on an empty tree', () => {
            expect(sweep({'c.css': fixture['c.css']}, '--check').status).toBe(0);
            expect(sweep({}, '--check').status).toBe(0);
        });

        test('a write run exits 0 even when it changed files', () => {
            const res = sweep(fixture);
            expect(res.status).toBe(0);
            expect(res.stdout).toMatch(/changed 2 file\(s\)/);
        });

        test('running twice changes nothing the second time, and --check is then clean', () => {
            const once = sweep(fixture).after;
            const twice = sweep(once);
            expect(twice.after).toEqual(once);
            expect(twice.stdout).toMatch(/changed 0 file\(s\)/);
            expect(sweep(once, '--check').status).toBe(0);
        });

        test('a missing directory fails with a non-zero exit instead of reporting success', () => {
            const missing = path.join(os.tmpdir(), `sweep-edge-missing-${process.pid}-${Date.now()}`);
            const res = spawnSync(process.execPath, [SCRIPT, '--check', missing], {encoding: 'utf8'});
            expect(res.status).not.toBe(0);
        });
    });
});
