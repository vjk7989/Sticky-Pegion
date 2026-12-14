// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import {execSync} from 'child_process';
import fs from 'fs';
import path from 'path';

const BRAND = 'Sticky Pigeon';

const channelsDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(channelsDir, '..', '..');
const rootHtmlPath = path.join(channelsDir, 'src', 'root.html');
const webpackConfigPath = path.join(channelsDir, 'webpack.config.js');
const goConfigPath = path.join(repoRoot, 'server', 'public', 'model', 'config.go');
const staticGoPath = path.join(repoRoot, 'server', 'channels', 'web', 'static.go');

const normalize = (s: string) => s.replace(/\r\n/g, '\n');
const readText = (p: string) => normalize(fs.readFileSync(p, 'utf8'));
const gitShowHead = (relPath: string) => normalize(execSync(`git show HEAD:${relPath}`, {cwd: repoRoot, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024}));

// Returns the text between the balanced braces of the first object literal after `marker`,
// skipping braces inside string literals and comments.
function extractObjectLiteral(source: string, marker: string): string {
    const start = source.indexOf(marker);
    if (start < 0) {
        throw new Error(`marker not found: ${marker}`);
    }
    const open = source.indexOf('{', start + marker.length);
    let depth = 0;
    for (let i = open; i < source.length; i++) {
        const ch = source[i];
        if (ch === '\'' || ch === '"' || ch === '`') {
            i++;
            while (i < source.length && source[i] !== ch) {
                if (source[i] === '\\') {
                    i++;
                }
                i++;
            }
            continue;
        }
        if (ch === '/' && source[i + 1] === '/') {
            i = source.indexOf('\n', i);
            continue;
        }
        if (ch === '/' && source[i + 1] === '*') {
            i = source.indexOf('*/', i) + 1;
            continue;
        }
        if (ch === '{') {
            depth++;
        } else if (ch === '}') {
            depth--;
            if (depth === 0) {
                return source.slice(open, i + 1);
            }
        }
    }
    throw new Error(`unbalanced braces after ${marker}`);
}

// Top-level `key: 'string'` value of an object literal (depth 1 only).
function topLevelStringValue(objText: string, key: string): string | undefined {
    const lines = objText.split('\n');
    let depth = 0;
    for (const line of lines) {
        if (depth === 1) {
            const m = line.match(new RegExp(`^\\s*${key}\\s*:\\s*'((?:[^'\\\\]|\\\\.)*)'\\s*,?\\s*$`));
            if (m) {
                return m[1];
            }
        }
        for (const ch of line) {
            if (ch === '{' || ch === '[') {
                depth++;
            } else if (ch === '}' || ch === ']') {
                depth--;
            }
        }
    }
    return undefined;
}

const BRANDED_MANIFEST_KEYS = /^\s*(name|short_name|description)\s*:/;
const stripBrandedKeys = (objText: string) => objText.split('\n').filter((l) => !BRANDED_MANIFEST_KEYS.test(l)).join('\n');

function goStringConst(source: string, name: string): string | undefined {
    const m = source.match(new RegExp(`\\b${name}\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)"`));
    return m ? m[1] : undefined;
}

function htmlEscape(s: string) {
    // Mirrors Go html.EscapeString.
    return s.replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&#34;');
}

describe('root.html branding (AC1)', () => {
    const html = readText(rootHtmlPath);
    const doc = new DOMParser().parseFromString(html, 'text/html');

    test('title is Sticky Pigeon', () => {
        expect(doc.title).toBe(BRAND);
        expect(html).toContain(`<title>${BRAND}</title>`);
    });

    test('exactly one <title> element', () => {
        expect(html.match(/<title>/g)).toHaveLength(1);
    });

    test('application-name meta is Sticky Pigeon', () => {
        const metas = doc.querySelectorAll('meta[name="application-name"]');
        expect(metas).toHaveLength(1);
        expect(metas[0].getAttribute('content')).toBe(BRAND);
    });

    test('no "Mattermost" left (case-insensitive)', () => {
        expect(html).not.toMatch(/mattermost/i);
    });

    test('no empty or whitespace-padded brand values', () => {
        expect(doc.querySelector('title')!.textContent).toBe(doc.querySelector('title')!.textContent!.trim());
        expect(doc.querySelector('title')!.textContent).not.toBe('');
    });

    test('only the title and application-name lines differ from HEAD', () => {
        const head = gitShowHead('webapp/channels/src/root.html');
        const headLines = head.split('\n');
        const curLines = html.split('\n');
        expect(curLines).toHaveLength(headLines.length);

        const allowed = [/^\s*<title>[^<]*<\/title>\s*$/, /^\s*<meta name='application-name' content='[^']*'>\s*$/];
        const diffs = curLines.map((l, i) => ({l, h: headLines[i]})).filter(({l, h}) => l !== h);
        for (const {l, h} of diffs) {
            expect(allowed.some((re) => re.test(l) && re.test(h))).toBe(true);
        }
        expect(diffs.length).toBeLessThanOrEqual(2);
    });
});

describe('webpack PWA manifest branding (AC2)', () => {
    const current = readText(webpackConfigPath);
    const manifest = extractObjectLiteral(current, 'new WebpackPwaManifest(');

    test('extracted literal is the full manifest object', () => {
        expect(manifest.startsWith('{')).toBe(true);
        expect(manifest.endsWith('}')).toBe(true);
        expect(manifest).toContain('icons:');
        expect(manifest).toContain('filename:');
    });

    test('name is Sticky Pigeon', () => {
        expect(topLevelStringValue(manifest, 'name')).toBe(BRAND);
    });

    test('short_name is Sticky Pigeon (current value)', () => {
        expect(topLevelStringValue(manifest, 'short_name')).toBe(BRAND);
    });

    test('short_name fits the 15-char launcher truncation limit', () => {
        expect(topLevelStringValue(manifest, 'short_name')!.length).toBeLessThanOrEqual(15);
    });

    test('description mentions Sticky Pigeon and not Mattermost/Slack', () => {
        const description = topLevelStringValue(manifest, 'description')!;
        expect(description).toContain(BRAND);
        expect(description).not.toMatch(/mattermost/i);
        expect(description).not.toMatch(/slack/i);
    });

    test('manifest object contains no Mattermost anywhere', () => {
        expect(manifest).not.toMatch(/mattermost/i);
    });

    test('all other manifest options unchanged vs HEAD', () => {
        const headManifest = extractObjectLiteral(gitShowHead('webapp/channels/webpack.config.js'), 'new WebpackPwaManifest(');
        expect(stripBrandedKeys(manifest)).toBe(stripBrandedKeys(headManifest));
    });

    test('key non-brand options keep expected values', () => {
        expect(topLevelStringValue(manifest, 'start_url')).toBe('..');
        expect(topLevelStringValue(manifest, 'background_color')).toBe('#ffffff');
        expect(topLevelStringValue(manifest, 'orientation')).toBe('any');
        expect(topLevelStringValue(manifest, 'filename')).toBe('manifest.json');
        expect(manifest).toMatch(/^\s*inject: true,$/m);
        expect(manifest).toMatch(/^\s*ios: true,$/m);
        expect(manifest).toMatch(/^\s*fingerprints: false,$/m);
    });

    test('every icon src path exists', () => {
        const srcs = [...manifest.matchAll(/src:\s*path\.resolve\('([^']+)'\)/g)].map((m) => m[1]);
        expect(srcs.length).toBeGreaterThan(0);
        const icons = manifest.match(/\bsrc:/g) || [];
        expect(srcs).toHaveLength(icons.length);
        const missing = srcs.filter((s) => !fs.existsSync(path.join(channelsDir, s)));
        expect(missing).toEqual([]);
    });
});

describe('server title substitution matches root.html (AC3)', () => {
    const goSource = fs.readFileSync(goConfigPath, 'utf8');
    const siteName = goStringConst(goSource, 'TeamSettingsDefaultSiteName');
    const html = readText(rootHtmlPath);

    test('TeamSettingsDefaultSiteName is defined', () => {
        expect(siteName).toBeDefined();
        expect(siteName).not.toBe('');
    });

    test('root.html title equals TeamSettingsDefaultSiteName exactly', () => {
        const title = new DOMParser().parseFromString(html, 'text/html').title;
        expect(title).toBe(siteName);
    });

    test('root.html contains the literal string static.go replaces', () => {
        expect(html).toContain(`<title>${htmlEscape(siteName!)}</title>`);
    });

    test('static.go still substitutes <title> built from TeamSettingsDefaultSiteName', () => {
        const staticGo = fs.readFileSync(staticGoPath, 'utf8');
        expect(staticGo).toContain('"<title>%s</title>"');
        expect(staticGo).toMatch(/html\.EscapeString\(model\.TeamSettingsDefaultSiteName\)/);
    });
});
