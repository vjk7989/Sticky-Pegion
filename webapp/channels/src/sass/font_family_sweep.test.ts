// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import fs from 'node:fs';
import path from 'node:path';

// 3b.2.8: DM Sans / Space Mono literals are swept to var(--sp-font-sans) / var(--sp-font-mono).

const channelsRoot = path.resolve(__dirname, '../..');
const webappRoot = path.dirname(channelsRoot);
const srcDir = path.join(channelsRoot, 'src');
const typographyPath = path.join(srcDir, 'sass', 'base', '_typography.scss');

const SOURCE_EXT = /\.(scss|css|ts|tsx|js|jsx|html)$/;
const TEST_FILE = /\.test\.[jt]sx?$|[\\/]__snapshots__[\\/]|[\\/]__mocks__[\\/]/;

const GENERIC_FAMILIES = new Set([
    'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace',
    'emoji', 'math', 'fangsong', 'inherit', 'initial', 'unset', 'revert', 'revert-layer', '-apple-system', 'blinkmacsystemfont',
]);

// System families that may be named without an @font-face.
const SYSTEM_FAMILIES = new Set([
    'helvetica neue', 'helvetica', 'arial', 'segoe ui', 'roboto', 'sfmono-regular', 'menlo', 'monaco', 'consolas',
    'compass-icons', 'courier new', 'courier', 'georgia', 'times new roman', 'apple color emoji', 'segoe ui emoji', 'lucida grande',
    'ubuntu', 'oxygen', 'cantarell', 'droid sans', 'fira sans', 'tahoma', 'verdana', 'sf mono', 'liberation mono',
]);

function walk(dir: string, out: string[] = []): string[] {
    if (!fs.existsSync(dir)) {
        return out;
    }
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

const roots = [srcDir, path.join(webappRoot, 'platform', 'shared', 'src')];
const files = roots.flatMap((r) => walk(r));
const texts = files.map((f) => ({file: path.relative(webappRoot, f), text: fs.readFileSync(f, 'utf8')}));
const typography = fs.readFileSync(typographyPath, 'utf8');

const unquote = (s: string) => s.trim().replace(/^(['"])(.*)\1$/, '$2').trim();

function declaredFamilies(): Set<string> {
    const out = new Set<string>();
    for (const block of typography.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
        const fam = block[1].match(/font-family\s*:\s*([^;]+);/);
        if (fam) {
            out.add(unquote(fam[1]).toLowerCase());
        }
    }
    return out;
}

// Literal family names in font-family declarations (scss, css, css-in-js and fontFamily props), one line each;
// a declaration whose value starts on the next line is read from that line.
function literalFamilies(text: string): string[] {
    const names: string[] = [];
    const lines = text.split('\n');
    lines.forEach((line, i) => {
        const m = (/(?:font-family|fontFamily)\s*:(.*)$/).exec(line);
        if (!m) {
            return;
        }
        let value = m[1].trim() || (lines[i + 1] ?? '');
        value = value.replace(/\/\/.*$/, '').replace(/[;}].*$/, '').replace(/!important/, '');
        if ((/[$#(`{]/).test(value)) {
            return;
        }
        for (const part of value.split(',')) {
            const name = part.replace(/['"`]/g, '').trim();
            if (name && !(/[:=]/).test(name) && !GENERIC_FAMILIES.has(name.toLowerCase())) {
                names.push(name);
            }
        }
    });
    return names;
}

describe('font literal sweep', () => {
    test('no DM Sans or Space Mono literal remains in webapp source', () => {
        const hits = texts.filter(({text}) => (/DM Sans|Space Mono|DMSans|dm-sans|space-mono/i).test(text)).map((t) => t.file);
        expect(hits).toEqual([]);
    });

    test('swept declarations use the sp font tokens', () => {
        const all = texts.map((t) => t.text).join('\n');
        expect(all).toMatch(/font-family:\s*var\(--sp-font-sans\)/);
        expect(all).toMatch(/fontFamily:\s*'var\(--sp-font-sans\)'/);
        expect(all).not.toMatch(/var\(--sp-font-sans\)\s*,/);
    });

    test('every family named literally has an @font-face or is a system family', () => {
        const declared = declaredFamilies();
        const unknown: string[] = [];
        for (const {file, text} of texts) {
            for (const name of literalFamilies(text)) {
                if (!declared.has(name.toLowerCase()) && !SYSTEM_FAMILIES.has(name.toLowerCase())) {
                    unknown.push(`${file}: ${name}`);
                }
            }
        }
        expect(unknown).toEqual([]);
    });

    test('the preserved font preference class is still present', () => {
        expect(typography).toMatch(/\.app__body\.font--open_sans\s*\{/);
    });
});
