// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

import postcss from 'postcss';

// 3b.2.8 real-tree checks: swept var(--sp-font-*) values sit inside valid declarations and strings.

const channelsRoot = path.resolve(__dirname, '../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const sassDir = path.join(srcDir, 'sass');

const SOURCE_EXT = /\.(scss|css|ts|tsx|js|jsx|html)$/;
const TEST_FILE = /\.test\.[jt]sx?$|[\\/]__snapshots__[\\/]|[\\/]__mocks__[\\/]/;
const TOKEN = /var\(--sp-font-(sans|mono)\)/g;

function walk(dir: string, out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
        if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) {
            continue;
        }
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            walk(full, out);
        } else if (SOURCE_EXT.test(entry.name) && !TEST_FILE.test(full)) {
            out.push(full);
        }
    }
    return out;
}

const files = [srcDir, path.join(webappRoot, 'platform', 'shared', 'src')].flatMap((r) => walk(r));
const users = files.
    map((f) => ({file: path.relative(webappRoot, f).replace(/\\/g, '/'), text: fs.readFileSync(f, 'utf8')})).
    filter(({text}) => text.match(TOKEN));

// Blanks scss `//` line comments (not `://` in urls) and `#{}` interpolation so plain postcss (no scss parser
// dependency) can parse the file; offsets stay the same.
const toPlainCss = (text: string) => text.
    replace(/(^|[\s;{}])\/\/[^\n]*/g, (m, lead) => lead + ' '.repeat(m.length - lead.length)).
    replace(/#\{[^}]*\}/g, (m) => 'i'.repeat(m.length));

describe('font literal sweep: real tree', () => {
    test('the swept tree uses the tokens somewhere in both scss and tsx', () => {
        expect(users.some(({file}) => file.endsWith('.scss'))).toBe(true);
        expect(users.some(({file}) => file.endsWith('.tsx'))).toBe(true);
    });

    test('every var(--sp-font-*) use is a whole font-family value, a fontFamily string, or a font-family alias token', () => {
        const bad: string[] = [];
        for (const {file, text} of users) {
            for (const m of text.matchAll(TOKEN)) {
                const before = text.slice(0, m.index);
                const after = text.slice(m.index! + m[0].length);
                const cssDecl = (/(^|[\s;{])font-family\s*:\s*$/).test(before) && (/^\s*(!important\s*)?[;}\n]/).test(after);
                const jsString = (/fontFamily\s*:\s*(['"`])$/).exec(before);
                const jsOk = jsString && after.startsWith(jsString[1]);
                const alias = (/--font-family-[\w-]+\s*:\s*$/).test(before) && (/^\s*;/).test(after);
                if (!cssDecl && !jsOk && !alias) {
                    const line = before.split('\n').length;
                    bad.push(`${file}:${line}`);
                }
            }
        }
        expect(bad).toEqual([]);
    });

    test('swept scss/css files parse and each token is the full font-family value (postcss)', () => {
        const styles = users.filter(({file}) => (/\.(scss|css)$/).test(file));
        expect(styles.length).toBeGreaterThan(20);
        const problems: string[] = [];
        for (const {file, text} of styles) {
            let root;
            try {
                root = postcss.parse(toPlainCss(text), {from: file});
            } catch (e) {
                problems.push(`${file}: parse error ${(e as Error).message}`);
                continue;
            }
            root.walkDecls((decl) => {
                if (!decl.value.match(TOKEN)) {
                    return;
                }
                const ok = (decl.prop === 'font-family' || (/^--font-family-/).test(decl.prop)) && (/^var\(--sp-font-(sans|mono)\)$/).test(decl.value.trim());
                if (!ok) {
                    problems.push(`${file}:${decl.source?.start?.line}: ${decl.prop}: ${decl.value}`);
                }
            });
        }
        expect(problems).toEqual([]);
    });

    test('swept TSX fontFamily values are plain quoted strings', () => {
        const tsx = users.filter(({file}) => (/\.[jt]sx?$/).test(file));
        const values = tsx.flatMap(({text}) => [...text.matchAll(/fontFamily\s*:\s*([^,}\n]+)/g)].map((m) => m[1].trim()));
        expect(values.length).toBeGreaterThan(0);
        for (const value of values.filter((v) => v.includes('--sp-font-'))) {
            expect(value).toMatch(/^(['"`])var\(--sp-font-(sans|mono)\)\1$/);
        }
    });

    test('no swept value leaves a family behind the token', () => {
        const all = users.map((u) => u.text).join('\n');
        expect(all).not.toMatch(/var\(--sp-font-(sans|mono)\)\s*[,\w(]/);
    });

    test('both tokens are defined, so the swept var() resolves', () => {
        const tokens = fs.readFileSync(path.join(sassDir, 'base', '_sp_tokens.scss'), 'utf8');
        expect(tokens).toMatch(/--sp-font-sans\s*:\s*[^;]*\S[^;]*;/);
        expect(tokens).toMatch(/--sp-font-mono\s*:\s*[^;]*\S[^;]*;/);
    });

    test('the font--open_sans preference class still applies: root.html sets it and its rule names a declared family', () => {
        const root = fs.readFileSync(path.join(srcDir, 'root.html'), 'utf8');
        expect(root).toMatch(/<body[^>]*class=['"][^'"]*\bfont--open_sans\b/);

        const typography = fs.readFileSync(path.join(sassDir, 'base', '_typography.scss'), 'utf8');
        const rule = (/\.app__body\.font--open_sans\s*\{([^}]*)\}/).exec(typography);
        expect(rule).not.toBeNull();
        const family = (/font-family\s*:\s*([^;]+);/).exec(rule![1]);
        expect(family).not.toBeNull();

        const first = family![1].split(',')[0].trim().replace(/^(['"])(.*)\1$/, '$2');
        const declared = [...typography.matchAll(/@font-face\s*\{([^}]*)\}/g)].
            map((b) => (/font-family\s*:\s*['"]?([^'";]+)/).exec(b[1])?.[1].trim());
        expect(declared).toContain(first);
    });
});
