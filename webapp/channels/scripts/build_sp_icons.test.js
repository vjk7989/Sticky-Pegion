// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

/**
 * @jest-environment node
 */

// build_sp_icons.mjs is an ESM CLI whose contract is its exit code and the files
// it writes, so these drive the real script in a subprocess.

const {spawnSync} = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPT = path.join(__dirname, 'build_sp_icons.mjs');
const REPO_ROOT = path.join(__dirname, '../src/sp_icons');

function run(...args) {
    const res = spawnSync(process.execPath, [SCRIPT, ...args], {encoding: 'utf8'});
    return {code: res.status, out: res.stdout + res.stderr};
}

// Every temp dir a test creates; removed in afterAll.
const tempDirs = [];
function makeTempDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-sp-icons-'));
    tempDirs.push(dir);
    return dir;
}

afterAll(() => {
    for (const dir of tempDirs) {
        fs.rmSync(dir, {recursive: true, force: true});
    }
});

// A throwaway copy of the inputs (maps and sources), so a case can break them.
function scratchRoot() {
    const dir = makeTempDir();
    fs.cpSync(REPO_ROOT, dir, {recursive: true, filter: (src) => !(/[\\/](components|icons\.css)$/).test(src)});
    return dir;
}

const compass = require('@mattermost/compass-icons/components');
const compassNames = Object.keys(compass).filter((k) => k !== 'default' && k !== '__esModule').sort();
const compassGlyphs = Object.keys(compass.default).sort();

describe('build_sp_icons', () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'icons.css'), 'utf8');
    const index = fs.readFileSync(path.join(REPO_ROOT, 'components/index.js'), 'utf8');

    test('has one mask rule per glyph', () => {
        const rules = css.match(/^\.icon-[a-z0-9-]+::before \{/gm);
        expect(rules).toHaveLength(355);
        expect(rules.map((r) => r.slice(6, -10)).sort()).toEqual(compassGlyphs);
    });

    test('writes one component file per glyph', () => {
        const files = fs.readdirSync(path.join(REPO_ROOT, 'components')).sort();
        expect(files).toEqual([...compassGlyphs.map((g) => g + '.js'), 'index.js', 'props.js'].sort());
    });

    test('index exports the compass names and a glyphMap', () => {
        const exported = [...index.matchAll(/^ {4}([A-Za-z0-9]+),$/gm)].map((m) => m[1]).sort();
        expect(exported).toEqual(compassNames);
        const mapped = [...index.matchAll(/^ {4}"([a-z0-9-]+)": [A-Za-z0-9]+,$/gm)].map((m) => m[1]).sort();
        expect(mapped).toEqual(compassGlyphs);
        expect(index).toContain('export default glyphMap;');
    });

    test('base rule carries forced-colors and print handling', () => {
        expect(css).toContain('@media (forced-colors: active)');
        expect(css).toContain('forced-color-adjust: none');
        expect(css).toContain('background-color: CanvasText');
        expect(css).toContain('print-color-adjust: exact');
        expect(css).toContain('-webkit-print-color-adjust: exact');
        expect(css).toContain('vertical-align: -0.125em');
        expect(css).not.toContain('font-family');
    });

    test('--check passes on committed output', () => {
        expect(run('--check').code).toBe(0);
    });

    test('--check fails on drift and writes nothing', () => {
        const root = scratchRoot();
        expect(run('--root', root).code).toBe(0);
        const file = path.join(root, 'components/close.js');
        fs.appendFileSync(file, '// drift\n');
        const before = fs.readFileSync(file, 'utf8');
        expect(run('--check', '--root', root).code).toBe(1);
        expect(fs.readFileSync(file, 'utf8')).toBe(before);
    });

    test('a bad map target fails', () => {
        const root = scratchRoot();
        const mapFile = path.join(root, 'map_a_l.json');
        const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
        map.bluetooth = 'lucide:no-such-icon';
        fs.writeFileSync(mapFile, JSON.stringify(map));
        const res = run('--root', root);
        expect(res.code).toBe(1);
        expect(res.out).toContain('bluetooth');
    });

    test('an unknown source kind fails', () => {
        const root = scratchRoot();
        const mapFile = path.join(root, 'map_a_l.json');
        const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
        map.bluetooth = 'feather:bluetooth';
        fs.writeFileSync(mapFile, JSON.stringify(map));
        expect(run('--root', root).code).toBe(1);
    });

    test('--preview writes a contact sheet', () => {
        const file = path.join(makeTempDir(), 'p.html');
        expect(run('--preview', file).code).toBe(0);
        const html = fs.readFileSync(file, 'utf8');
        expect(html.match(/<figure>/g)).toHaveLength(355);
    });
});

describe('build_sp_icons Font Awesome glyphs', () => {
    const css = fs.readFileSync(path.join(REPO_ROOT, 'icons.css'), 'utf8');
    const faNames = Object.keys(JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'map_fa.json'), 'utf8'))).filter((n) => n !== '_comment');

    test('every mapped name emits a .fa.fa-<name> mask rule', () => {
        expect(faNames.length).toBeGreaterThan(0);
        for (const name of faNames) {
            expect(css).toMatch(new RegExp(`^\\.fa\\.fa-${name}::before \\{\\n    -webkit-mask-image: url\\(`, 'm'));
        }
    });

    test('the base rule blanks the FA font glyph', () => {
        const base = css.slice(0, css.indexOf('}'));
        expect(base).toContain('.fa.fa-plus::before');
        expect(base).toContain("content: '';");
    });

    test('forced-colors rule covers FA glyphs', () => {
        const forced = css.slice(css.indexOf('@media (forced-colors: active)'), css.indexOf('@media print'));
        expect(forced).toContain('.fa.fa-plus::before');
        expect(forced).toContain('background-color: CanvasText');
    });

    test('an unknown FA name fails clearly', () => {
        const root = scratchRoot();
        const mapFile = path.join(root, 'map_fa.json');
        const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
        map.bogus = 'lucide:no-such-icon';
        fs.writeFileSync(mapFile, JSON.stringify(map));
        const res = run('--root', root);
        expect(res.code).toBe(1);
        expect(res.out).toContain('bogus: missing source');
    });
});
